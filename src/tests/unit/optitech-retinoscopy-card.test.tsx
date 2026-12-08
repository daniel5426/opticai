import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/localization/i18n';
import translations from '@/localization/optitech.json';
import { OptitechMigrationCard, retinoscopySlot } from '@/components/exam/OptitechMigrationCard';
import { inputSyncManager } from '@/components/exam/shared/OptimizedInputs';

afterEach(cleanup);

const record = (fields: Record<string, unknown>, slot?: number) => ({
  card_instance_id: 'optitech-prescription-retinoscopy-1', source_section: 'retinoscopy-record',
  ...(slot ? { source_provenance: { slot } } : {}), ...fields,
});

const renderCard = (data: Record<string, unknown>, onChange = vi.fn(), isEditing = false) => render(
  <OptitechMigrationCard type="optitech-prescription" data={data} isEditing={isEditing} onChange={onChange}
    readBinding={() => undefined} writeBinding={vi.fn()} />);

test.each(['he', 'en', 'fr'] as const)('a retinoscopy record shows as OptiTech\'s R/L by Sph/Cyl/Ax box in %s', async language => {
  await i18n.changeLanguage(language);
  renderCard(record({ RefSphR: '-2.00', RefSphL: '-3.00', RefCylR: '-1.75', RefCylL: '-0.75', RefAxR: '76', RefAxL: '117',
    RetinoscopyMethod: 'רטינו', RetinoscopyComments: 'אוטו' }, 1));
  const text = translations[language].retinoscopy;
  expect(screen.getByText(text.title1)).toBeTruthy();
  expect((screen.getByLabelText('Sph. R') as HTMLInputElement).value).toBe('-2.00');
  expect((screen.getByLabelText('Cyl. L') as HTMLInputElement).value).toBe('-0.75');
  expect((screen.getByLabelText('Ax. L') as HTMLInputElement).value).toBe('117');
  expect((screen.getByLabelText(text.method) as HTMLInputElement).value).toBe('רטינו');
  expect((screen.getByLabelText(text.distance) as HTMLInputElement).value).toBe('');
  expect((screen.getByLabelText(text.note) as HTMLInputElement).value).toBe('אוטו');
  // The raw source names no longer show as a list.
  expect(screen.queryByText('RefSphR')).toBeNull();
  expect(screen.queryByText(translations[language].sections['retinoscopy-record'])).toBeNull();
});

test('the second retinoscopy reads its own fields, and edits write back to them', async () => {
  await i18n.changeLanguage('he');
  const onChange = vi.fn();
  renderCard(record({ RefSphR2: '-0.25', RefAxL2: '145', ExtraSourceField: 'kept' }), onChange, true);
  expect(screen.getByText(translations.he.retinoscopy.title2)).toBeTruthy();
  expect((screen.getByLabelText('Sph. R') as HTMLInputElement).value).toBe('-0.25');
  expect((screen.getByLabelText('Ax. L') as HTMLInputElement).value).toBe('145');
  // Fields outside the box are still shown, so no value is hidden.
  expect(screen.getByDisplayValue('kept')).toBeTruthy();
  const cyl = screen.getByLabelText('Cyl. R');
  fireEvent.focus(cyl); fireEvent.input(cyl, { target: { value: '-0.50' } }); fireEvent.blur(cyl);
  inputSyncManager.flush();
  expect(onChange).toHaveBeenCalledWith('RefCylR2', '-0.50');
});

test('the slot comes from the record, else from its fields', () => {
  expect(retinoscopySlot(record({ RefSphR: '1' }, 2) as any)).toBe(2);
  expect(retinoscopySlot(record({ RefSphR2: '1' }) as any)).toBe(2);
  expect(retinoscopySlot(record({ RefSphR: '1' }) as any)).toBe(1);
});

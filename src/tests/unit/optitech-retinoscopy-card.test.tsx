import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/localization/i18n';
import translations from '@/localization/optitech.json';
import { OptitechMigrationCard, retinoscopySlot } from '@/components/exam/OptitechMigrationCard';
import { inputSyncManager } from '@/components/exam/shared/OptimizedInputs';

afterEach(cleanup);

const record = (n: number, fields: Record<string, unknown>, provenance?: Record<string, unknown>) => ({
  card_instance_id: `optitech-prescription-retinoscopy-${n}`, source_section: 'retinoscopy-record',
  ...(provenance ? { source_provenance: provenance } : {}), ...fields,
});

/** Renders one record's card; `others` are the exam's other OptiTech records, by card id. */
function renderCard(data: Record<string, any>, { others = {} as Record<string, Record<string, any>>, isEditing = false } = {}) {
  const onChange = vi.fn(), writeBinding = vi.fn();
  const result = render(<OptitechMigrationCard type="optitech-prescription" data={data} isEditing={isEditing} onChange={onChange}
    readBinding={(_component, field, id) => (id && others[id] ? others[id][field] : undefined)} writeBinding={writeBinding} />);
  return { ...result, onChange, writeBinding };
}

const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;
const edit = (label: string, next: string) => {
  const input = screen.getByLabelText(label);
  fireEvent.focus(input); fireEvent.input(input, { target: { value: next } }); fireEvent.blur(input);
  inputSyncManager.flush();
};

test.each(['he', 'en', 'fr'] as const)('a retinoscopy record shows OptiTech\'s two R/L by Sph/Cyl/Ax boxes in %s', async language => {
  await i18n.changeLanguage(language);
  renderCard(record(1, { RefSphR: '-2.00', RefSphL: '-3.00', RefCylR: '-1.75', RefCylL: '-0.75', RefAxR: '76', RefAxL: '117',
    RetinoscopyMethod: 'רטינו', RetinoscopyComments: 'אוטו' }, { slot: 1, PrevId: '7' }));
  const text = translations[language].retinoscopy;
  expect(screen.getByText(text.title1)).toBeTruthy();
  expect(screen.getByText(text.title2)).toBeTruthy();
  expect(value('Sph. R')).toBe('-2.00');
  expect(value('Cyl. L')).toBe('-0.75');
  expect(value('Ax. L')).toBe('117');
  expect(value(text.method)).toBe('רטינו');
  expect(value(text.distance)).toBe('');
  expect(value(text.note)).toBe('אוטו');
  // Set 2 has no record here: an empty box, with its own type and note.
  expect(value('Sph. R 2')).toBe('');
  expect(value(`${text.note} 2`)).toBe('');
  expect(screen.queryByText('RefSphR')).toBeNull();
  expect(screen.queryByText(translations[language].sections['retinoscopy-record'])).toBeNull();
});

test('set 2 of the same glasses row shows in set 1\'s card, and its own card shows nothing', async () => {
  await i18n.changeLanguage('he');
  const first = record(1, { RefSphR: '-2.00' }, { slot: 1, PrevId: '7' });
  const second = record(2, { RefSphR2: '-0.25', RefAxL2: '145', RetinoscopyComments: 'שני' }, { slot: 2, PrevId: '7' });
  const { writeBinding } = renderCard(first, { others: { [second.card_instance_id]: second }, isEditing: true });
  expect(value('Sph. R')).toBe('-2.00');
  expect(value('Sph. R 2')).toBe('-0.25');
  expect(value('Ax. L 2')).toBe('145');
  expect(value(`${translations.he.retinoscopy.note} 2`)).toBe('שני');
  edit('Cyl. R 2', '-0.50');
  expect(writeBinding).toHaveBeenCalledWith('optitech-prescription', 'RefCylR2', '-0.50', second.card_instance_id);
  cleanup();
  const { container } = renderCard(second, { others: { [first.card_instance_id]: first } });
  expect(container.innerHTML).toBe('');
});

test('a set-2 record of its own shows in box 2, keeps fields outside the boxes, and edits its own fields', async () => {
  await i18n.changeLanguage('he');
  const { onChange } = renderCard(record(3, { RefSphR2: '-0.25', ExtraSourceField: 'kept' }), { isEditing: true });
  expect(value('Sph. R 2')).toBe('-0.25');
  expect(value('Sph. R')).toBe('');
  expect(screen.getByDisplayValue('kept')).toBeTruthy();
  edit('Cyl. R 2', '-0.50');
  expect(onChange).toHaveBeenCalledWith('RefCylR2', '-0.50');
});

test('the slot comes from the record, else from its fields', () => {
  expect(retinoscopySlot(record(1, { RefSphR: '1' }, { slot: 2 }) as any)).toBe(2);
  expect(retinoscopySlot(record(1, { RefSphR2: '1' }) as any)).toBe(2);
  expect(retinoscopySlot(record(1, { RefSphR: '1' }) as any)).toBe(1);
});

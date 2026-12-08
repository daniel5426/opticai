import React from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/localization/i18n';
import translations from '@/localization/optitech.json';
import { OptitechMigrationCard } from '@/components/exam/OptitechMigrationCard';
import { inputSyncManager } from '@/components/exam/shared/OptimizedInputs';
import { applyOptitechGlassesCheckView } from '@/lib/optitech-glasses-check';

vi.mock('@/lib/api-client', () => ({ apiClient: {
  saveUnifiedExamData: vi.fn(), getUnifiedExamData: vi.fn(),
  getLookupTable: vi.fn(async () => ({ data: [] })),
} }));

afterEach(() => cleanup());

// OptiTech's "בדיקת משקפיים" box as the importer stores it (staging clinic 62, client 10265943).
const record = {
  card_instance_id: 'optitech-prescription-glasses-check', source_section: 'glasses-check',
  PFVR: '6', PFVL: '12-', PSphR: 'Plano', PSphL: '-0.25', PCylR: '-2.75', PCylL: '-2.75', PAxR: '105', PAxL: '88',
  PBaseR: 'UP', PVAR: '4G', PVAL: '4G', PVA: '4G', PPHR: '9', PIntR: '1', PJR: '1', PPDDistA: '59.0', PPDReadR: '30',
  SomethingElse: 'kept',
};

function renderCard(isEditing = false) {
  const onChange = vi.fn();
  render(<OptitechMigrationCard type="optitech-prescription" data={record} onChange={onChange} isEditing={isEditing}
    readBinding={() => undefined} writeBinding={vi.fn()} />);
  return onChange;
}

describe('OptiTech glasses-check box', () => {
  test.each(['he', 'en', 'fr'] as const)('shows both grids with the imported values (%s)', async (language) => {
    await i18n.changeLanguage(language);
    renderCard();
    // The card is named after the box, as on the OptiTech screen.
    expect(screen.getByRole('heading', { name: translations[language].glassesTest.title })).toBeTruthy();
    expect(screen.queryByText(translations[language].cards['optitech-prescription'])).toBeNull();
    // Empty cells read as OptiTech's: "6/" for an acuity, "[none]" for a base.
    expect((screen.getByLabelText('PH L') as HTMLInputElement).placeholder).toBe('6/');
    expect(screen.getAllByText(translations[language].glassesTest.noBase).length).toBeGreaterThan(0);
    for (const header of ['FV', 'Sph.', 'Cyl.', 'Ax.', 'VA', 'PH', 'Read', 'Int.', 'Bif.', 'Mul.', 'High', 'J', 'Pd-D', 'Pd-N']) {
      expect(screen.getByRole('columnheader', { name: header })).toBeTruthy();
    }
    expect((screen.getByLabelText('Sph. R') as HTMLInputElement).value).toBe('Plano');
    expect((screen.getByLabelText('Sph. L') as HTMLInputElement).value).toBe('-0.25');
    expect((screen.getByLabelText('Cyl. R') as HTMLInputElement).value).toBe('-2.75');
    expect((screen.getByLabelText('Ax. L') as HTMLInputElement).value).toBe('88');
    // Acuities store OptiTech's 6/x denominator.
    expect((screen.getByLabelText('FV L') as HTMLInputElement).value).toBe('6/12-');
    expect((screen.getByLabelText('PH R') as HTMLInputElement).value).toBe('6/9');
    expect((screen.getByLabelText('VA') as HTMLInputElement).value).toBe('6/4G');
    expect((screen.getByLabelText('Int. R') as HTMLInputElement).value).toBe('1.00');
    expect((screen.getByLabelText('Pd-D') as HTMLInputElement).value).toBe('59.0');
    expect((screen.getByLabelText('Pd-N R') as HTMLInputElement).value).toBe('30.0');
    // Fields outside the box still show, once.
    expect(screen.getByDisplayValue('kept')).toBeTruthy();
    expect(screen.queryByLabelText('PSphR')).toBeNull();
  });

  test('edits write back to the same OptiTech field', async () => {
    await i18n.changeLanguage('en');
    const onChange = renderCard(true);
    const input = screen.getByLabelText('Sph. R') as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.input(input, { target: { value: '-1.00' } });
    fireEvent.blur(input);
    const fv = screen.getByLabelText('FV R') as HTMLInputElement;
    fireEvent.focus(fv);
    fireEvent.input(fv, { target: { value: '6/9' } });
    fireEvent.blur(fv);
    inputSyncManager.flush();
    expect(onChange).toHaveBeenCalledWith('PSphR', '-1.00');
    expect(onChange).toHaveBeenCalledWith('PFVR', '9');
  });

  test('the glasses exam keeps the box card beside the OptiTech glasses card', () => {
    const data = {
      'final-prescription': { r_sph: -1 }, 'optitech-prescription': {},
      'optitech-prescription-optitech-prescription-glasses-check': record,
    };
    const cards = applyOptitechGlassesCheckView([
      { id: 'final-prescription-1', type: 'final-prescription' },
      { id: 'optitech-prescription-glasses-check', type: 'optitech-prescription' },
    ], data);
    expect(cards.map((card) => card.id)).toEqual(['optitech-glasses-check-1', 'optitech-prescription-glasses-check']);
  });
});

import React from 'react';
import { afterEach, describe, expect, test } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/localization/i18n';
import translations from '@/localization/optitech.json';
import { OptitechPreviousPrescriptions } from '@/components/exam/OptitechPreviousPrescriptions';
import { optitechPreviousPrescriptions } from '@/lib/optitech-previous-prescriptions';
import { applyOptitechGlassesCheckView } from '@/lib/optitech-glasses-check';

afterEach(() => cleanup());

const P = 'optitech-prescription-optitech-prescription-';
// One OptiTech previous-prescription row as the importer stores it (staging clinic 62).
const oneRow = {
  'final-prescription': { r_sph: -1 }, 'optitech-prescription': {},
  'old-refraction-old-refraction-1-optitech-1': { r_sph: -1.0, l_sph: 0, r_cyl: -0.5, l_cyl: -0.5, r_ax: 108, l_ax: 58, r_va: '9.5', l_va: '7.5', r_base: 'UP' },
  [`${P}previous-1`]: { card_instance_id: 'optitech-prescription-previous-1', RetTypeId1: '0', RetDistId1: '0', BaseR1: '0', BaseL1: '0', ExtBaseR1: '0', ExtBaseL1: '0', Comments1: 'עשתה 2 זוגות', PDDistA1: '62.0', PHR1: '6' },
  [`${P}previous-2`]: { card_instance_id: 'optitech-prescription-previous-2', RetTypeId2: '0', RetDistId2: '0' },
  [`${P}retinoscopy-1`]: {
    RefSphR: '-2.25', RefSphL: '-1.75', RefCylR: '-1.25', RefCylL: '-0.50', RefAxR: '180', RefAxL: '32', RetinoscopyMethod: 'רטינו רגיל',
    source_section: 'retinoscopy-record', source_provenance: { RetTypeId: 1, RetDistId: 0, slot: 1, PrevId: '37' },
  },
  [`${P}retinoscopy-2`]: {
    RefSphR2: '+0.25', RetinoscopyComments: 'שני',
    source_section: 'retinoscopy-record', source_provenance: { RetTypeId: 0, RetDistId: 0, slot: 2, PrevId: '37' },
  },
};

describe('OptiTech previous prescriptions', () => {
  test('groups a row\'s slots, retinoscopy sets and prescription tab', () => {
    expect(optitechPreviousPrescriptions(oneRow)).toEqual([{
      rx: 'old-refraction-old-refraction-1-optitech-1',
      slots: [`${P}previous-1`, `${P}previous-2`],
      retinoscopy: { 1: `${P}retinoscopy-1`, 2: `${P}retinoscopy-2` },
    }]);
  });

  test('the glasses-check box\'s tab comes first and is not a previous prescription', () => {
    const data = { ...oneRow, [`${P}glasses-check`]: { PSphR: '-4.75' }, 'old-refraction-old-refraction-1-optitech-2': { r_sph: -3 } };
    const rx = { ...data, 'old-refraction-old-refraction-1-optitech-1': { r_sph: -4.75 } };
    expect(optitechPreviousPrescriptions(rx)[0].rx).toBe('old-refraction-old-refraction-1-optitech-2');
  });

  test('pieces whose row is unsure stay unassigned', () => {
    const data = {
      ...oneRow,
      [`${P}previous-3`]: { BaseR1: '0', RetTypeId1: '0' },
      [`${P}previous-4`]: { RetTypeId2: '0' },
    };
    const rows = optitechPreviousPrescriptions(data);
    expect(rows).toHaveLength(2);
    // One tab and one retinoscopy PrevId for two rows: neither can be placed for sure.
    expect(rows.map((row) => row.rx)).toEqual([undefined, undefined]);
    expect(rows.map((row) => row.retinoscopy)).toEqual([{}, {}]);
  });

  test('newer imports place every piece by its row tag', () => {
    const tag = (PrevId: number, slot: number, old_refraction_tab?: string) => ({ source_provenance: { PrevId, slot, ...(old_refraction_tab ? { old_refraction_tab } : {}) } });
    const data = {
      'old-refraction-old-refraction-1-optitech-1': { r_sph: -4.75 },
      'old-refraction-old-refraction-1-optitech-2': { r_sph: -1 },
      [`${P}previous-1`]: { Comments1: 'first', ...tag(40, 1) }, [`${P}previous-2`]: tag(40, 2),
      [`${P}previous-3`]: { Comments1: 'second', ...tag(41, 1, 'optitech-2') }, [`${P}previous-4`]: tag(41, 2),
      [`${P}retinoscopy-1`]: { RefSphR2: '-1.00', source_provenance: { PrevId: '41', slot: 2 } },
    };
    // Two rows, one tab and one retinoscopy set: unsure without tags, exact with them.
    expect(optitechPreviousPrescriptions(data)).toEqual([
      { slots: [`${P}previous-1`, `${P}previous-2`], retinoscopy: {} },
      { rx: 'old-refraction-old-refraction-1-optitech-2', slots: [`${P}previous-3`, `${P}previous-4`], retinoscopy: { 2: `${P}retinoscopy-1` } },
    ]);
  });

  test('the glasses view drops the cards the section shows', () => {
    const cards = applyOptitechGlassesCheckView([
      { id: 'old-refraction-1', type: 'old-refraction' },
      { id: 'optitech-prescription-previous-1', type: 'optitech-prescription' },
      { id: 'optitech-prescription-previous-2', type: 'optitech-prescription' },
      { id: 'optitech-prescription-retinoscopy-1', type: 'optitech-prescription' },
    ], oneRow);
    // Its only tab is the row's prescription, which the section shows.
    expect(cards.map((card) => card.id)).toEqual(['optitech-glasses-check-1']);
  });

  test('old refraction stays while one of its tabs shows nowhere else', () => {
    const covered = (data: Record<string, unknown>) => applyOptitechGlassesCheckView([{ id: 'old-refraction-1', type: 'old-refraction' }], data).map((card) => card.id);
    // The glasses-check box shows the first tab, the row the second.
    const withBox = { ...oneRow, [`${P}glasses-check`]: { PSphR: '-4.75' }, 'old-refraction-old-refraction-1-optitech-2': { r_sph: -3 } };
    expect(covered(withBox)).toEqual(['optitech-glasses-check-1']);
    // Two tabs, one row and no glasses-check box: which tab is the row's is unsure.
    const unsure = { ...oneRow, 'old-refraction-old-refraction-1-optitech-2': { r_sph: -3 } };
    expect(covered(unsure)).toEqual(['optitech-glasses-check-1', 'old-refraction-1']);
  });

  test.each(['he', 'en', 'fr'] as const)('shows the row as OptiTech\'s window (%s)', async (language) => {
    await i18n.changeLanguage(language);
    render(<OptitechPreviousPrescriptions data={oneRow} />);
    const tr = translations[language].previousPrescriptions;
    for (const heading of [tr.title, tr.retinoscopy1, tr.retinoscopy2, tr.prescription]) expect(screen.getByText(heading)).toBeTruthy();
    expect(screen.getByText(tr.position.replace('{{current}}', '1').replace('{{total}}', '1'))).toBeTruthy();
    expect(screen.getByLabelText('Sph. R').textContent).toBe('-1.00');
    expect(screen.getByLabelText('Sph. L').textContent).toBe('Plano');
    expect(screen.getByLabelText('Ax. L').textContent).toBe('58');
    expect(screen.getByLabelText('Base R').textContent).toBe('UP');
    expect(screen.getByLabelText('Base L').textContent).toBe(translations[language].glassesTest.noBase);
    expect(screen.getByLabelText('VA').textContent).toBe('6/9.56/6/7.5');
    expect(screen.getByLabelText('PH R').textContent).toBe('6/6');
    expect(screen.getByLabelText('Pd-D').textContent).toBe('62.0');
    expect(screen.getByLabelText('Sph R 1').textContent).toBe('-2.25');
    expect(screen.getByLabelText('Ax L 1').textContent).toBe('32');
    expect(screen.getByLabelText('Sph R 2').textContent).toBe('+0.25');
    expect(screen.getByText('רטינו רגיל')).toBeTruthy();
    expect(screen.getByText('שני')).toBeTruthy();
    expect(screen.getByText('עשתה 2 זוגות')).toBeTruthy();
  });

  test('pages through several rows', async () => {
    await i18n.changeLanguage('en');
    const data = {
      [`${P}previous-1`]: { Comments1: 'first' }, [`${P}previous-2`]: { RetTypeId2: '0' },
      [`${P}previous-3`]: { Comments1: 'second' }, [`${P}previous-4`]: { RetTypeId2: '0' },
    };
    render(<OptitechPreviousPrescriptions data={data} />);
    expect(screen.getByText('first')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Next prescription'));
    expect(screen.getByText('second')).toBeTruthy();
    expect(screen.getByText('Prescription 2 of 2')).toBeTruthy();
  });
});

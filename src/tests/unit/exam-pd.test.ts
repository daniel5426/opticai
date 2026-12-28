import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ exams: [] as any[], orders: [] as any[], pages: {} as Record<number, any>, read: [] as number[] }));
vi.mock('@/lib/db/exams-db', () => ({ getExamsByClientId: async () => db.exams, getExamPageData: async (id: number) => { db.read.push(id); return db.pages[id]; } }));
vi.mock('@/lib/db/orders-db', () => ({ getOrdersByClientId: async () => db.orders }));
import { findLatestPd } from '@/lib/client-latest-pd';
import { fillPd, parsePdField, PD_CARDS, readPd, spreadPd } from '@/lib/exam-pd';
import { copyEyeRowFields } from '@/components/exam/shared/copyEyeRowFields';
import { ExamFieldMapper, fullExamsList } from '@/lib/exam-field-mappings';
import { IMPORTED_COPY_FLAG } from '@/lib/imported-exam-seed';

const card = (id: string, data: object) => ({ card_instance_id: id, ...data });
const exam = (id: number, exam_date: string, exam_data: any) => { db.exams.push({ id, exam_date }); db.pages[id] = { instances: [{ exam_data }] }; };
const order = (id: number, order_date: string, prescription: any, extra = {}) => db.orders.push({ id, order_date, order_data: { 'final-prescription': prescription }, ...extra });
beforeEach(() => Object.assign(db, { exams: [], orders: [], pages: {}, read: [] }));

it('knows every card that has PD fields', () => {
  const withPd = fullExamsList.filter(type => Object.keys(ExamFieldMapper.getFieldMapping(type, type)).some(parsePdField));
  expect(PD_CARDS.map(([type]) => type).sort()).toEqual(withPd.sort());
  for (const [type, endings] of PD_CARDS) {
    const fields = Object.keys(ExamFieldMapper.getFieldMapping(type, type)).filter(parsePdField).sort();
    expect(fields).toEqual(Object.values(endings).flatMap(ending => ['r', 'l', 'comb'].map(eye => `${eye}_${ending}`)).sort());
  }
});

describe('the latest PD of a client', () => {
  it('comes from the more recent of the latest exam and the latest order', async () => {
    exam(1, '2026-01-10', { 'subjective-a': card('a', { r_pd_far: 31, l_pd_far: 32 }) });
    order(9, '2026-02-10', { r_pd_far: '30', l_pd_far: '30.5', comb_pd_close: '58' });
    expect(await findLatestPd(2)).toEqual({ far: { r: '30', l: '30.5', comb: '60.5' }, near: { comb: '58' } });
    exam(2, '2026-03-10', { 'subjective-a': card('a', { r_pd_far: 33, l_pd_far: 33 }) });
    expect(await findLatestPd(2)).toEqual({ far: { r: '33', l: '33', comb: '66.0' } });
  });

  it('passes over records without a PD, products orders and zeros, and never uses far as near', async () => {
    exam(1, '2026-01-10', { 'compact-prescription-a': card('a', { r_pd: '31', l_pd: '31', comb_pd: '62' }) });
    exam(2, '2026-02-10', { 'subjective-a': card('a', { r_sph: '-1.00', r_pd_far: 0, l_pd_far: '0.0' }) });
    order(9, '2026-03-10', { r_sph: '-1.00' });
    expect(await findLatestPd(2)).toEqual({ far: { r: '31', l: '31', comb: '62' } });
  });

  it('prefers an exam\'s prescription over its measurements, and a measured PD over the old glasses\'', async () => {
    exam(1, '2026-01-10', { 'subjective-a': card('a', { comb_pd_far: 60 }), 'final-prescription-b': card('b', { comb_pd_far: 62 }) });
    exam(2, '2026-02-10', { 'old-refraction-extension-c-t': card('t', { card_id: 'c', comb_pd_far: 55 }) });
    expect(await findLatestPd(2)).toEqual({ far: { comb: '62' } });
    db.exams = db.exams.slice(1);
    expect(await findLatestPd(2)).toEqual({ far: { comb: '55' } });
  });

  it('reads no exam that is older than an order with a PD', async () => {
    exam(1, '2026-01-10', {});
    order(9, '2026-02-10', { comb_pd: 64 });
    expect(await findLatestPd(2)).toEqual({ far: { comb: '64' } });
    expect(db.read).toEqual([]);
  });

  it('is null for a client without one', async () => { expect(await findLatestPd(2)).toBeNull(); });
});

describe('filling and spreading', () => {
  it('fills only a kind the card has none of, and leaves imported copies', () => {
    const bucket = { 'subjective-a': card('a', { r_pd_far: '30' }), 'retinoscop-b': card('b', { [IMPORTED_COPY_FLAG]: true }), retinoscop: { layout_instance_id: 1 } };
    const filled = fillPd(bucket, { far: { r: '31', l: '31' }, near: { comb: '58' } });
    expect(filled['subjective-a']).toEqual(card('a', { r_pd_far: '30', comb_pd_close: '58' }));
    expect(filled['retinoscop-b']).toBe(bucket['retinoscop-b']);
    expect(filled.retinoscop).toBe(bucket.retinoscop);
  });

  it('moves both eyes and the combined PD together, and changes nothing the second time', () => {
    const source = card('a', { r_pd_far: '33', l_pd_far: '32', comb_pd_far: '65.0', r_pd_close: '20' });
    const bucket = { 'subjective-a': source, 'final-prescription-b': card('b', { r_pd_far: 30, l_pd_far: 30, comb_pd_far: 60 }), 'compact-prescription-c': card('c', { r_pd: '1' }) };
    const edits = [{ key: 'subjective-a', kind: 'far' as const, eye: 'r' as const }];
    const next = spreadPd(bucket, source, edits);
    expect(next['final-prescription-b']).toEqual(card('b', { r_pd_far: 33, l_pd_far: 32, comb_pd_far: 65 }));
    expect(next['compact-prescription-c']).toEqual(card('c', { r_pd: '33', l_pd: '32', comb_pd: '65.0' }));
    expect(spreadPd(next, source, edits)).toBe(next);
    expect(readPd([next]).near).toEqual({ r: '20' });
  });

  it('does not leave an older far PD showing after it is cleared', () => {
    const source = card('a', {});
    const next = spreadPd({ 'final-prescription-b': card('b', { r_pd: '30' }) }, source, [{ key: 'subjective-a', kind: 'far', eye: 'r' }]);
    expect(next['final-prescription-b']).toEqual(card('b', {}));
  });

  it('keeps the combined PD right when an eye is copied to the other', () => {
    const onChange = vi.fn();
    copyEyeRowFields({ r_pd_far: '32', l_pd_far: '30', comb_pd_far: '62' } as any, onChange, 'R');
    expect(onChange.mock.calls).toEqual([['l_pd_far', '32'], ['comb_pd_far', '64.0']]);
  });
});

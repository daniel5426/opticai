import { expect, it } from 'vitest';
import { attendanceReportHtml, hoursMinutes, workerTotals } from '@/lib/attendance-report';
import i18n from '@/localization/i18n';

const shift = (date: string, start: string, end: string | null, minutes: number) =>
  ({ user_id: 1, date, start_time: start, end_time: end, duration_minutes: minutes, status: end ? 'completed' : 'active' }) as any;

const yael = { name: 'אלבז יעל', nationalId: '345393839', shifts: [
  shift('2026-11-11', '09:00', '14:00', 300), shift('2026-11-24', '09:00', '14:03', 303),
  shift('2026-11-24', '16:00', '17:00', 60), shift('2026-11-30', '08:56', null, 0)] };
const report = (workers: any[], from = '2026-11-01', to = '2026-11-30') =>
  attendanceReportHtml({ from, to, clinicName: 'בדיקה חדש', workers, t: i18n.t.bind(i18n), locale: 'he', dir: 'rtl', printedAt: new Date(2026, 10, 30) });

it('adds up days and hours, leaving open shifts out of the total', async () => {
  await i18n.changeLanguage('he');
  expect(workerTotals(yael)).toEqual({ minutes: 663, days: 3, open: 1 });
  expect(hoursMinutes(2987)).toBe('49:47');
});

it('one employee: a page with every day of the month, their hours and the totals', async () => {
  await i18n.changeLanguage('he');
  const html = report([yael]);
  expect(html.match(/class="page"/g)).toHaveLength(1);
  expect(html).toContain('דוח נוכחות – נובמבר 2026');
  expect(html).toContain('345393839');
  // 30 days, plus a second row for the day with two shifts.
  expect(html.match(/<tr/g)!.length - 1).toBe(31);
  expect(html).toContain('פתוחה');
  expect(html).toContain('11:03');
});

it('several employees: a summary page first, then a page each; a long range lists only days worked', async () => {
  await i18n.changeLanguage('he');
  const dana = { name: 'כהן דנה', nationalId: null, shifts: [shift('2026-11-12', '10:00', '12:30', 150)] };
  const html = report([yael, dana], '2026-01-01', '2026-12-31');
  expect(html.match(/class="page"/g)).toHaveLength(3);
  expect(html).toContain('סה״כ 2 עובדים');
  expect(html).toContain('13:33');
  const danaPage = html.split('<section class="page">')[3];
  expect(danaPage.match(/<tr/g)!.length - 1).toBe(1);
});

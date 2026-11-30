import type { WorkShift } from "@/lib/db/schema-interface";

/** An employee in the attendance report: name, ID number and their shifts in the range. */
export interface AttendanceReportWorker {
  name: string;
  nationalId?: string | null;
  shifts: WorkShift[];
}

export interface AttendanceReportInput {
  from: string;
  to: string;
  clinicName?: string;
  workers: AttendanceReportWorker[];
  /** Translates the report's labels (attendanceReport* keys). */
  t: (key: string, options?: Record<string, unknown>) => string;
  locale: string;
  dir: "rtl" | "ltr";
  printedAt?: Date;
}

// A month or less lists every day, one under the other; a longer range lists only the days worked.
const ALL_DAYS_LIMIT = 31;

const escape = (value: unknown) =>
  String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Minutes as hours:minutes, e.g. 2987 → "49:47". */
export const hoursMinutes = (minutes: number) => {
  const total = Math.max(0, Math.round(minutes));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

const shiftMinutes = (shift: WorkShift) => (shift.end_time ? Math.max(0, Number(shift.duration_minutes) || 0) : 0);

function eachDay(from: string, to: string): string[] {
  const days: string[] = [];
  const day = new Date(`${from}T12:00:00Z`);
  const end = new Date(`${to}T12:00:00Z`);
  while (day <= end) {
    days.push(day.toISOString().slice(0, 10));
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return days;
}

/** Totals for one employee: days worked, minutes, and shifts still open. */
export function workerTotals(worker: AttendanceReportWorker) {
  const minutes = worker.shifts.reduce((sum, shift) => sum + shiftMinutes(shift), 0);
  const days = new Set(worker.shifts.map((shift) => shift.date)).size;
  return { minutes, days, open: worker.shifts.filter((shift) => !shift.end_time).length };
}

const CSS = `
  @page { size: A4; margin: 12mm 16mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, sans-serif; font-size: 11.5px; color: #111; margin: 0; }
  .page { break-after: page; }
  .page:last-child { break-after: auto; }
  .head { display: flex; justify-content: space-between; align-items: baseline; gap: 16px;
    border-bottom: 1.5px solid #111; padding-bottom: 6px; margin-bottom: 10px; }
  .title { font-size: 19px; font-weight: 700; }
  .meta { color: #666; font-size: 10.5px; }
  .who { display: flex; gap: 40px; margin-bottom: 10px; font-size: 13px; }
  .k { color: #666; font-size: 11px; margin-inline-end: 6px; }
  table { width: 100%; border-collapse: collapse; }
  th { background: #f3f3f3; color: #555; font-size: 10.5px; padding: 4px 6px; }
  td { padding: 3px 6px; border-bottom: 1px solid #e3e3e3; text-align: center; height: 19px; }
  td.h { font-weight: 700; }
  td.start { text-align: start; }
  tr.rest td { background: #fafafa; color: #999; }
  tr.total td { font-weight: 700; border-top: 1.5px solid #111; border-bottom: 0; }
  .sum { margin-top: 10px; background: #f3f3f3; display: flex; gap: 40px; padding: 7px 10px; font-weight: 700; font-size: 13px; }
  .sum .k { font-weight: 400; }
  .note { color: #666; font-size: 10px; margin-top: 6px; }
  .ltr { direction: ltr; unicode-bidi: isolate; }
`;

/**
 * The attendance report as a printable page: a summary of all employees when there are several,
 * then a page per employee with their days one under another, the hours of each, and their totals.
 */
export function attendanceReportHtml({ from, to, clinicName, workers, t, locale, dir, printedAt = new Date() }: AttendanceReportInput): string {
  const dateLocale = locale === "fr" ? "fr-FR" : locale === "en" ? "en-US" : "he-IL";
  const day = (value: string) => new Date(`${value}T12:00:00`);
  const shortDate = (value: string) => day(value).toLocaleDateString(dateLocale, { day: "2-digit", month: "2-digit" });
  const fullDate = (value: Date) => value.toLocaleDateString(dateLocale);
  const weekday = (value: string) => day(value).toLocaleDateString(dateLocale, { weekday: "long" });
  const isRestDay = (value: string) => day(value).getDay() === 6;

  const fromDate = day(from);
  const wholeMonth = from.slice(0, 7) === to.slice(0, 7) && from.endsWith("-01")
    && day(to).getMonth() !== new Date(day(to).getTime() + 86400000).getMonth();
  const period = wholeMonth
    ? fromDate.toLocaleDateString(dateLocale, { month: "long", year: "numeric" })
    : `${fullDate(fromDate)} – ${fullDate(day(to))}`;
  const head = `<div class="head"><span class="title">${escape(t("attendanceReportTitle"))} – ${escape(period)}</span>
    <span class="meta">${escape([clinicName, t("attendanceReportPrinted", { date: fullDate(printedAt) })].filter(Boolean).join(" · "))}</span></div>`;
  const time = (value?: string | null) => `<span class="ltr">${escape((value || "").slice(0, 5))}</span>`;
  const hours = (minutes: number) => `<span class="ltr">${hoursMinutes(minutes)}</span>`;
  const rangeDays = 1 + (Date.parse(to) - Date.parse(from)) / 86_400_000;
  const calendarDays = rangeDays > 0 && rangeDays <= ALL_DAYS_LIMIT ? eachDay(from, to) : undefined;

  const workerPage = (worker: AttendanceReportWorker) => {
    const byDay = new Map<string, WorkShift[]>();
    for (const shift of [...worker.shifts].sort((a, b) => `${a.date}${a.start_time}`.localeCompare(`${b.date}${b.start_time}`))) {
      byDay.set(shift.date, [...(byDay.get(shift.date) || []), shift]);
    }
    const days = calendarDays ?? [...byDay.keys()];
    const rows = days.flatMap((date) => {
      const shifts = byDay.get(date) || [];
      const rest = isRestDay(date) && !shifts.length ? ' class="rest"' : "";
      const cells = (shift?: WorkShift, first = true) => `<tr${rest}>
        <td>${first ? escape(shortDate(date)) : ""}</td><td>${first ? escape(weekday(date)) : ""}</td>
        <td>${shift ? time(shift.start_time) : ""}</td>
        <td>${shift ? (shift.end_time ? time(shift.end_time) : escape(t("attendanceReportOpen"))) : ""}</td>
        <td class="h">${shift?.end_time ? hours(shiftMinutes(shift)) : ""}</td></tr>`;
      return shifts.length ? shifts.map((shift, index) => cells(shift, index === 0)) : [cells()];
    });
    const totals = workerTotals(worker);
    return `<section class="page">${head}
      <div class="who"><span><span class="k">${escape(t("attendanceReportEmployee"))}</span>${escape(worker.name)}</span>
        <span><span class="k">${escape(t("attendanceReportNationalId"))}</span><span class="ltr">${escape(worker.nationalId || "")}</span></span></div>
      <table><tr><th>${escape(t("attendanceReportDate"))}</th><th>${escape(t("attendanceReportDay"))}</th><th>${escape(t("attendanceReportIn"))}</th>
        <th>${escape(t("attendanceReportOut"))}</th><th>${escape(t("attendanceReportHours"))}</th></tr>${rows.join("")}</table>
      <div class="sum"><span><span class="k">${escape(t("attendanceReportWorkDays"))}</span>${totals.days}</span>
        <span><span class="k">${escape(t("attendanceReportTotalHours"))}</span>${hours(totals.minutes)}</span>
        <span><span class="k">${escape(t("attendanceReportAverage"))}</span>${hours(totals.days ? totals.minutes / totals.days : 0)}</span></div>
      ${totals.open ? `<div class="note">${escape(t("attendanceReportOpenNote", { count: totals.open }))}</div>` : ""}
    </section>`;
  };

  const summaryPage = () => {
    const all = workers.map((worker) => ({ worker, totals: workerTotals(worker) }));
    const minutes = all.reduce((sum, row) => sum + row.totals.minutes, 0);
    const days = all.reduce((sum, row) => sum + row.totals.days, 0);
    return `<section class="page">${head}
      <table><tr><th>${escape(t("attendanceReportEmployee"))}</th><th>${escape(t("attendanceReportNationalId"))}</th>
        <th>${escape(t("attendanceReportWorkDays"))}</th><th>${escape(t("attendanceReportTotalHours"))}</th></tr>
        ${all.map(({ worker, totals }) => `<tr><td class="start">${escape(worker.name)}</td><td><span class="ltr">${escape(worker.nationalId || "")}</span></td>
          <td>${totals.days}</td><td class="h">${hours(totals.minutes)}</td></tr>`).join("")}
        <tr class="total"><td class="start">${escape(t("attendanceReportAllEmployees", { count: workers.length }))}</td><td></td><td>${days}</td><td>${hours(minutes)}</td></tr>
      </table></section>`;
  };

  return `<!doctype html><html dir="${dir}" lang="${escape(locale)}"><head><meta charset="utf-8"><title>${escape(t("attendanceReportTitle"))}</title><style>${CSS}</style></head>
    <body>${workers.length > 1 ? summaryPage() : ""}${workers.map(workerPage).join("")}</body></html>`;
}

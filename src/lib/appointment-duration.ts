import { Appointment, ExamLayout } from "@/lib/db/schema-interface";

export const MIN_APPOINTMENT_DURATION = 5;
export const MAX_APPOINTMENT_DURATION = 480;

/** The length an appointment of this exam type gets by default, in minutes. */
export function layoutDefaultDuration(
  layouts: ExamLayout[],
  layoutId: number | null | undefined,
  fallback: number,
): number {
  const layout = layoutId ? layouts.find((item) => item.id === layoutId) : undefined;
  return layout?.appointment_duration || fallback;
}

/**
 * The duration after the exam type changes: it follows the new type's default,
 * unless the user set it by hand (it no longer matches the previous type's default).
 */
export function durationAfterLayoutChange(
  currentDuration: number | null | undefined,
  previousLayoutId: number | null | undefined,
  nextLayoutId: number | null | undefined,
  layouts: ExamLayout[],
  fallback: number,
): number {
  const previousDefault = layoutDefaultDuration(layouts, previousLayoutId, fallback);
  const nextDefault = layoutDefaultDuration(layouts, nextLayoutId, fallback);
  return !currentDuration || currentDuration === previousDefault ? nextDefault : currentDuration;
}

function minutes(value?: string): number | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(value || "");
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** The examiner's other appointment that overlaps the chosen date, time and duration, if any. */
export function findAppointmentConflict(
  candidate: Pick<Appointment, "date" | "time" | "duration" | "user_id">,
  appointments: Appointment[],
  excludeId?: number,
  fallbackDuration = 30,
): Appointment | null {
  const start = minutes(candidate.time);
  if (start === null || !candidate.date || !candidate.user_id) return null;
  const end = start + (candidate.duration || fallbackDuration);
  return (
    appointments.find((other) => {
      if (other.id === excludeId || other.user_id !== candidate.user_id) return false;
      if ((other.date || "").slice(0, 10) !== candidate.date.slice(0, 10)) return false;
      const otherStart = minutes(other.time);
      if (otherStart === null) return false;
      return start < otherStart + (other.duration || fallbackDuration) && end > otherStart;
    }) || null
  );
}

/**
 * Where a new appointment starts when the user clicks a calendar cell: at the clicked
 * time, or, if the cell already holds appointments or events, right after them.
 */
export function startAfterBusy(
  time: string,
  cellMinutes: number,
  busy: Array<{ time?: string; duration?: number }>,
  fallbackDuration = 30,
): string {
  const start = minutes(time);
  if (start === null) return time;
  const ranges = busy
    .map((item) => {
      const from = minutes(item.time);
      return from === null ? null : [from, from + (item.duration || fallbackDuration)];
    })
    .filter((range): range is number[] => range !== null);
  const cellEnd = start + Math.max(1, cellMinutes);
  let next = start;
  for (const [from, to] of ranges) {
    if (from < cellEnd && to > start) next = Math.max(next, to);
  }
  // Skip past anything that begins exactly where the last one ends.
  for (let moved = true; moved; ) {
    moved = false;
    for (const [from, to] of ranges) {
      if (from <= next && to > next) {
        next = to;
        moved = true;
      }
    }
  }
  if (next >= 24 * 60) return time;
  return `${String(Math.floor(next / 60)).padStart(2, "0")}:${String(next % 60).padStart(2, "0")}`;
}

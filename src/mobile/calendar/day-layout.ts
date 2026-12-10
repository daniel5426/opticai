import type { Appointment, CalendarEvent } from "@/lib/db/schema-interface";

export type CalendarItem = {
  key: string;
  date: string;
  start: number;
  duration: number;
  title: string;
  subtitle: string;
  color: string;
} & ({ kind: "appointment"; source: Appointment } | { kind: "event"; source: CalendarEvent });

export type PlacedItem = { item: CalendarItem; column: number; columns: number };

export const HOUR_HEIGHT = 76;
const DAY = 24 * 60;
/** A short appointment still takes this many minutes of screen height, so it can be read and tapped. */
const MIN_VISIBLE = 22;

export const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

export function minutesOf(time?: string | null): number | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(time || "");
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes < DAY ? minutes : null;
}

/** Puts overlapping items side by side: each group that touches shares the width equally. */
export function placeItems(items: CalendarItem[]): PlacedItem[] {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.duration - a.duration || a.key.localeCompare(b.key));
  const placed: PlacedItem[] = [];
  let group: PlacedItem[] = [];
  let ends: number[] = [];
  const close = () => {
    for (const entry of group) entry.columns = ends.length;
    placed.push(...group);
    group = [];
    ends = [];
  };
  for (const item of sorted) {
    if (group.length && item.start >= Math.max(...ends)) close();
    const free = ends.findIndex((end) => end <= item.start);
    const column = free === -1 ? ends.length : free;
    ends[column] = item.start + Math.max(item.duration, MIN_VISIBLE);
    group.push({ item, column, columns: 1 });
  }
  close();
  return placed;
}

/** The hours to draw: the working day with a little room around it, stretched to fit every item. */
export function visibleHours(items: Pick<CalendarItem, "start" | "duration">[], workStart: number, workEnd: number) {
  const from = Math.min(workStart - 60, ...items.map((item) => item.start));
  const to = Math.max(workEnd + 60, ...items.map((item) => item.start + item.duration));
  return { from: Math.max(0, Math.floor(from / 60) * 60), to: Math.min(DAY, Math.ceil(to / 60) * 60) };
}

/** Finger steps that match the clinic's appointment length: 15 minutes, or 10 or 5 for lengths like 20 or 25. */
export function dragStep(defaultDuration: number): number {
  if (defaultDuration % 15 === 0) return 15;
  return defaultDuration % 10 === 0 ? 10 : 5;
}

export type DragMode = "move" | "start" | "end";

/** Where an item lands after the finger has moved by `delta` minutes. */
export function dragged(item: { start: number; duration: number }, mode: DragMode, delta: number, step: number) {
  const snap = (value: number) => Math.round(value / step) * step;
  const end = item.start + item.duration;
  if (Math.abs(delta) < step / 2) return { start: item.start, duration: item.duration };
  if (mode === "move") return { start: Math.min(Math.max(0, snap(item.start + delta)), DAY - item.duration), duration: item.duration };
  if (mode === "end") {
    const newEnd = Math.min(DAY, Math.max(item.start + step, snap(end + delta)));
    return { start: item.start, duration: newEnd - item.start };
  }
  const start = Math.max(0, Math.min(end - step, snap(item.start + delta)));
  return { start, duration: end - start };
}

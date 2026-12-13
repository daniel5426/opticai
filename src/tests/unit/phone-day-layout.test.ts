import { describe, expect, it } from "vitest";
import { chipStyle, dragStep, dragged, minutesOf, placeItems, visibleHours, type CalendarItem } from "@/mobile/calendar/day-layout";

const item = (key: string, start: number, duration: number) => ({ key, start, duration }) as CalendarItem;
const columns = (items: CalendarItem[]) =>
  Object.fromEntries(placeItems(items).map((entry) => [entry.item.key, `${entry.column + 1}/${entry.columns}`]));

describe("placeItems", () => {
  it("gives items that follow each other the full width", () => {
    expect(columns([item("a", 600, 30), item("b", 630, 30)])).toEqual({ a: "1/1", b: "1/1" });
  });
  it("puts overlapping items side by side and reuses a free column", () => {
    expect(columns([item("long", 600, 120), item("first", 600, 30), item("second", 660, 30), item("later", 800, 30)]))
      .toEqual({ long: "1/2", first: "2/2", second: "2/2", later: "1/1" });
  });
  it("keeps two very short neighbours apart, since each is drawn taller than its minutes", () => {
    expect(columns([item("a", 600, 5), item("b", 605, 30)])).toEqual({ a: "1/2", b: "2/2" });
  });
});

it("draws the working day with an hour around it, stretched to early and late items", () => {
  expect(visibleHours([], 540, 1020)).toEqual({ from: 480, to: 1080 });
  expect(visibleHours([item("a", 430, 30), item("b", 1190, 40)], 540, 1020)).toEqual({ from: 420, to: 1260 });
  expect(visibleHours([], 0, 1440)).toEqual({ from: 0, to: 1440 });
});

it("steps in a way that fits the clinic's appointment length", () => {
  expect([30, 20, 25].map((length) => dragStep(length))).toEqual([15, 10, 5]);
  expect(dragStep(30, 200)).toBe(5);
});

describe("dragged", () => {
  const at = { start: 610, duration: 25 };
  it("does not snap an item that was only touched", () => {
    for (const mode of ["move", "start", "end"] as const) expect(dragged(at, mode, 3, 15)).toEqual(at);
  });
  it("moves on the grid and keeps the length", () => {
    expect(dragged(at, "move", 60, 15)).toEqual({ start: 675, duration: 25 });
  });
  it("stays inside the day", () => {
    expect(dragged(at, "move", -2000, 15).start).toBe(0);
    expect(dragged(at, "move", 2000, 15)).toEqual({ start: 1415, duration: 25 });
    expect(dragged(at, "end", 2000, 15)).toEqual({ start: 610, duration: 830 });
  });
  it("changes only the edge that is held, and never shrinks to nothing", () => {
    expect(dragged({ start: 600, duration: 30 }, "end", 30, 15)).toEqual({ start: 600, duration: 60 });
    expect(dragged({ start: 600, duration: 30 }, "start", -30, 15)).toEqual({ start: 570, duration: 60 });
    expect(dragged({ start: 600, duration: 30 }, "end", -300, 15)).toEqual({ start: 600, duration: 15 });
    expect(dragged({ start: 600, duration: 30 }, "start", 300, 15)).toEqual({ start: 615, duration: 15 });
  });
});

it("reads clock times and rejects anything else", () => {
  expect(minutesOf("09:05")).toBe(545);
  expect(minutesOf("09:05:30")).toBe(545);
  expect([minutesOf(""), minutesOf(null), minutesOf("25:00")]).toEqual([null, null, null]);
});

it("writes in whichever of black and white reads better on the block's color", () => {
  expect(chipStyle("#1e3a8a")?.color).toBe("#fff");
  expect(chipStyle("#fde047")?.color).toBe("#111");
  expect(chipStyle("")).toBeUndefined();
});

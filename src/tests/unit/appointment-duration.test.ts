import { describe, expect, test } from "vitest";
import {
  durationAfterLayoutChange,
  findAppointmentConflict,
  layoutDefaultDuration,
  startAfterBusy,
} from "@/lib/appointment-duration";
import { Appointment, ExamLayout } from "@/lib/db/schema-interface";

const layouts: ExamLayout[] = [
  { id: 1, name: "Glasses", layout_data: "{}", appointment_duration: 20 },
  { id: 2, name: "Contact lenses", layout_data: "{}", appointment_duration: 45 },
  { id: 3, name: "No length set", layout_data: "{}" },
];

describe("appointment duration defaults", () => {
  test("uses the exam type's configured length, or the clinic default", () => {
    expect(layoutDefaultDuration(layouts, 2, 30)).toBe(45);
    expect(layoutDefaultDuration(layouts, 3, 30)).toBe(30);
    expect(layoutDefaultDuration(layouts, null, 30)).toBe(30);
  });

  test("follows the new exam type while the duration is still the default", () => {
    expect(durationAfterLayoutChange(30, null, 1, layouts, 30)).toBe(20);
    expect(durationAfterLayoutChange(20, 1, 2, layouts, 30)).toBe(45);
    expect(durationAfterLayoutChange(45, 2, 3, layouts, 30)).toBe(30);
    expect(durationAfterLayoutChange(undefined, 1, 2, layouts, 30)).toBe(45);
  });

  test("keeps a duration the user set by hand", () => {
    expect(durationAfterLayoutChange(60, 1, 2, layouts, 30)).toBe(60);
    expect(durationAfterLayoutChange(15, null, 2, layouts, 30)).toBe(15);
  });
});

describe("appointment time conflicts", () => {
  const booked: Appointment[] = [
    { id: 7, client_id: 1, user_id: 5, date: "2026-12-10", time: "10:00", duration: 45 },
    { id: 8, client_id: 2, user_id: 6, date: "2026-12-10", time: "11:00", duration: 30 },
  ];

  test("a longer duration runs into the examiner's next appointment", () => {
    const candidate = { date: "2026-12-10", time: "09:30", user_id: 5 };
    expect(findAppointmentConflict({ ...candidate, duration: 30 }, booked)).toBeNull();
    expect(findAppointmentConflict({ ...candidate, duration: 40 }, booked)?.id).toBe(7);
  });

  test("uses the booked appointment's saved duration for its end", () => {
    expect(
      findAppointmentConflict({ date: "2026-12-10", time: "10:40", duration: 20, user_id: 5 }, booked)?.id,
    ).toBe(7);
    expect(
      findAppointmentConflict({ date: "2026-12-10", time: "10:45", duration: 20, user_id: 5 }, booked),
    ).toBeNull();
  });

  test("ignores other examiners, other days and the appointment being edited", () => {
    const candidate = { date: "2026-12-10", time: "10:00", duration: 30 };
    expect(findAppointmentConflict({ ...candidate, user_id: 9 }, booked)).toBeNull();
    expect(findAppointmentConflict({ ...candidate, user_id: 5, date: "2026-12-11" }, booked)).toBeNull();
    expect(findAppointmentConflict({ ...candidate, user_id: 5 }, booked, 7)).toBeNull();
  });
});

describe("new appointment start when clicking a calendar cell", () => {
  const busy = [
    { time: "10:00", duration: 30 },
    { time: "11:15", duration: 30 },
    { time: "11:45", duration: 20 },
  ];

  test("an empty cell keeps the clicked time", () => {
    expect(startAfterBusy("09:00", 60, busy)).toBe("09:00");
  });

  test("a cell with an appointment starts when it ends", () => {
    expect(startAfterBusy("10:00", 60, busy)).toBe("10:30");
  });

  test("an appointment later in the cell, followed by back-to-back ones, is skipped past", () => {
    expect(startAfterBusy("11:00", 60, busy)).toBe("12:05");
  });

  test("a quarter cell only looks at its own fifteen minutes", () => {
    expect(startAfterBusy("11:00", 15, busy)).toBe("11:00");
    expect(startAfterBusy("10:15", 15, busy)).toBe("10:30");
  });
});

import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/api-client", () => ({ apiClient: {} }));

import type { Appointment } from "@/lib/db/schema-interface";
import { useDragAndResize } from "@/pages/HomePage/useDragAndResize";

const booked: Appointment = { id: 1, client_id: 5, date: "2026-12-17", time: "10:00", duration: 30, note: "x" };
const save = vi.fn();

// One hour is 60px and the grid starts 40px down at 08:00, so 10:30 is at 190px.
function Calendar() {
  const [appointments, setAppointments] = React.useState([booked]);
  const ref = React.useRef<HTMLDivElement>(null);
  const { handleResizeStart } = useDragAndResize({
    calendarRef: ref, workStartMinutes: 480, workEndMinutes: 1080, hourHeight: 60, visibleDates: [new Date()],
    getAppointmentDuration: (appointment) => appointment.duration || 30, isUserOnVacation: () => false,
    updateAppointment: save, setAppointments,
  });
  return (
    <div ref={ref}>
      <button onMouseDown={(event) => handleResizeStart(event, appointments[0], "bottom")}>edge</button>
      <output>{appointments[0].time} {appointments[0].duration}</output>
    </div>
  );
}
async function pull(positions: number[], release = positions.at(-1)!) {
  render(<Calendar />);
  fireEvent.mouseDown(screen.getByText("edge"));
  for (const clientY of positions) fireEvent.mouseMove(document, { clientY });
  await act(async () => { fireEvent.mouseUp(document, { clientY: release }); });
}

describe("pulling an appointment's edge", () => {
  beforeEach(() => vi.resetAllMocks());

  test.each([[[205]], [[205, 220]], [[200, 210, 220, 235, 250]]])("saves once and only the new length (%j)", async (positions) => {
    save.mockImplementation(async (base: Appointment, changes: Partial<Appointment>) => ({ ...base, ...changes }));
    await pull(positions);
    const duration = positions.at(-1)! - 160;
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(booked, { time: "10:00", duration });
    expect(screen.getByRole("status")).toHaveTextContent(`10:00 ${duration}`);
  });

  test("goes back on screen when the server refuses", async () => {
    save.mockResolvedValue(null);
    await pull([205, 220, 250]);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByRole("status")).toHaveTextContent("10:00 30");
    expect(toast.success).not.toHaveBeenCalled();
  });

  test("goes back without saving when it is released where nothing can be booked", async () => {
    await pull([205, 220], 60);
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("10:00 30");
  });
});

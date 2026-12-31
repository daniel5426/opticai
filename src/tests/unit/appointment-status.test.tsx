import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import i18n from "@/localization/i18n";
import appointmentStatus from "@/localization/appointment-status.json";
import {
  AppointmentStatusControl,
  appointmentStatusIcon,
} from "@/components/appointments/appointment-status";
import { apiClient } from "@/lib/api-client";
import { appointmentFormChanges, createAppointment, saveAppointmentStatus, updateAppointment } from "@/lib/db/appointments-db";

afterEach(async () => {
  await i18n.changeLanguage("en");
});

describe("appointment status icon", () => {
  it("shows nothing until a yes is recorded: no and unknown look the same", () => {
    expect(appointmentStatusIcon({})).toBeNull();
    expect(appointmentStatusIcon({ confirmed: null, arrived: null })).toBeNull();
    expect(appointmentStatusIcon({ confirmed: false, arrived: false })).toBeNull();
  });

  it("is one tick once confirmed and a double tick once arrived", () => {
    expect(appointmentStatusIcon({ confirmed: true })?.key).toBe("confirmed");
    expect(appointmentStatusIcon({ confirmed: true, arrived: false })?.key).toBe("confirmed");
    expect(appointmentStatusIcon({ confirmed: true, arrived: true })?.key).toBe("arrived");
    expect(appointmentStatusIcon({ arrived: true })?.key).toBe("arrived");
  });

  it("has every string in Hebrew, English and French", () => {
    const keys = Object.keys(appointmentStatus.he).sort();
    expect(Object.keys(appointmentStatus.en).sort()).toEqual(keys);
    expect(Object.keys(appointmentStatus.fr).sort()).toEqual(keys);
  });
});

describe("AppointmentStatusControl", () => {
  it("opens two Hebrew switches, marks unknown values, and saves a change without reaching the card", async () => {
    await i18n.changeLanguage("he");
    const onChange = vi.fn();
    const onCardClick = vi.fn();
    const onCardMouseDown = vi.fn();
    render(
      <div onClick={onCardClick} onMouseDown={onCardMouseDown}>
        <AppointmentStatusControl status={{ confirmed: true, arrived: null }} onChange={onChange} />
      </div>,
    );

    const trigger = screen.getByRole("button", { name: "סטטוס תור: אישר הגעה" });
    fireEvent.mouseDown(trigger);
    fireEvent.click(trigger);

    const confirmed = await screen.findByRole("switch", { name: "אישר הגעה?" });
    const arrived = screen.getByRole("switch", { name: "הגיע?" });
    expect(confirmed).toHaveAttribute("aria-checked", "true");
    expect(arrived).toHaveAttribute("aria-checked", "false");
    // Only the unrecorded value carries the question mark.
    expect(screen.getAllByTitle("עדיין לא סומן")).toHaveLength(1);

    fireEvent.click(arrived);
    expect(onChange).toHaveBeenCalledWith("arrived", true);
    expect(onCardClick).not.toHaveBeenCalled();
    expect(onCardMouseDown).not.toHaveBeenCalled();
  });

  it("hides on a phone while nothing is marked, and waits for a hover on a pointer", () => {
    const { container, rerender } = render(<AppointmentStatusControl status={{}} onChange={vi.fn()} reveal="never" />);
    expect(container).toBeEmptyDOMElement();
    rerender(<AppointmentStatusControl status={{ confirmed: false }} onChange={vi.fn()} />);
    expect(screen.getByRole("button")).toHaveClass("opacity-0", "group-hover:opacity-100");
    rerender(<AppointmentStatusControl status={{ confirmed: true, arrived: true }} onChange={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Appointment status: Confirmed · Arrived" })).not.toHaveClass("opacity-0");
  });
});

describe("saveAppointmentStatus", () => {
  it("sends one appointment's quick taps one after another, so the last one wins", async () => {
    const pending: Array<() => void> = [];
    const update = vi.fn(() => new Promise<{ data: object }>((resolve) => pending.push(() => resolve({ data: {} }))));
    (apiClient as any).updateAppointmentStatus = update;

    const first = saveAppointmentStatus(11, { confirmed: false });
    const second = saveAppointmentStatus(11, { confirmed: true });
    const other = saveAppointmentStatus(12, { arrived: true });
    // Appointment 11's second tap waits for its first; appointment 12 does not wait.
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(update.mock.calls).toEqual([[11, { confirmed: false }], [12, { arrived: true }]]);

    pending.shift()!();
    await first;
    await vi.waitFor(() => expect(update).toHaveBeenLastCalledWith(11, { confirmed: true }));
    pending.forEach((resolve) => resolve());
    await Promise.all([second, other]);
  });
});

it("sends a new appointment's recorded answers and leaves the rest unknown", async () => {
  const create = vi.fn(async (body: object) => ({ data: { ...body, id: 1 } }));
  (apiClient as any).createAppointment = create;
  await createAppointment({ client_id: 3, date: "2026-12-21", time: "10:00", confirmed: true, arrived: null });
  expect(create.mock.calls[0][0]).toMatchObject({ client_id: 3, confirmed: true });
  expect(create.mock.calls[0][0]).not.toHaveProperty("arrived");
});

it("saves only what the user changed, so a move or a status from another computer stays", async () => {
  const appointment = { id: 11, client_id: 3, date: "2026-12-21T00:00:00", time: "10:30:00", confirmed: false, arrived: true };
  const opened = { client_id: 3, user_id: 7, date: "2026-12-21", time: "10:30", note: "", confirmed: false, arrived: true };
  const update = vi.fn(async (_id: number, _body: object) => ({ data: appointment }));
  const client = apiClient as Partial<typeof apiClient>;
  client.updateAppointment = update as never;
  try {
    // The examiner the form filled in by itself, and another spelling of the same date, are not edits.
    await updateAppointment(appointment, appointmentFormChanges(opened, { ...opened }));
    expect(update).not.toHaveBeenCalled();

    await updateAppointment(appointment, appointmentFormChanges(opened, { ...opened, note: "Bring glasses", confirmed: true }));
    expect(update).toHaveBeenLastCalledWith(11, { note: "Bring glasses", confirmed: true, base_values: { note: null, confirmed: false } });
  } finally {
    delete client.updateAppointment;
  }
});

it("a click beside the open popover only closes it, and opening it tells the calendar", async () => {
  const onSlotClick = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <div>
      <button type="button" onClick={onSlotClick}>slot</button>
      <AppointmentStatusControl status={{ confirmed: true }} onChange={vi.fn()} onOpenChange={onOpenChange} />
    </div>,
  );
  fireEvent.click(screen.getByRole("button", { name: /Appointment status/ }));
  await screen.findByRole("switch", { name: "Confirmed?" });
  expect(onOpenChange).toHaveBeenLastCalledWith(true);

  const slot = screen.getByRole("button", { name: "slot" });
  fireEvent.pointerDown(slot);
  fireEvent.click(slot);
  expect(onSlotClick).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(screen.queryByRole("switch")).not.toBeInTheDocument());

  // The next click on the calendar works as usual.
  fireEvent.click(slot);
  expect(onSlotClick).toHaveBeenCalledTimes(1);
});

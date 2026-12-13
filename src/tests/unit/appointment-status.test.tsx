import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import i18n from "@/localization/i18n";
import appointmentStatus from "@/localization/appointment-status.json";
import {
  AppointmentStatusControl,
  appointmentStatusIcon,
} from "@/components/appointments/appointment-status";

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

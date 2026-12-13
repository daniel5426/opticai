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
  it("is unknown until something is recorded, and false is not unknown", () => {
    expect(appointmentStatusIcon({}).key).toBe("unknown");
    expect(appointmentStatusIcon({ confirmed: null, arrived: null }).key).toBe("unknown");
    expect(appointmentStatusIcon({ confirmed: true }).key).toBe("confirmed");
    expect(appointmentStatusIcon({ confirmed: false }).key).toBe("notConfirmed");
  });

  it("shows arrival once it is known, over the confirmation", () => {
    expect(appointmentStatusIcon({ confirmed: true, arrived: true }).key).toBe("arrived");
    expect(appointmentStatusIcon({ confirmed: true, arrived: false }).key).toBe("notArrived");
    expect(appointmentStatusIcon({ confirmed: null, arrived: true }).key).toBe("arrived");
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
    expect(screen.getAllByTitle("עדיין לא ידוע")).toHaveLength(1);

    fireEvent.click(arrived);
    expect(onChange).toHaveBeenCalledWith("arrived", true);
    expect(onCardClick).not.toHaveBeenCalled();
    expect(onCardMouseDown).not.toHaveBeenCalled();
  });
});

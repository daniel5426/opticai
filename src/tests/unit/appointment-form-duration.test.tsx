import React from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render as renderUi, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import i18n from "@/localization/i18n";
import {
  AppointmentFormFields,
  AppointmentFormValues,
} from "@/components/appointments/appointment-form-fields";

vi.mock("@/contexts/UserContext", () => ({
  useUser: () => ({ currentUser: { id: 5 }, currentClinic: { id: 1 } }),
}));
vi.mock("@/lib/db/lookup-db", () => ({ lookupTables: {} }));
vi.mock("@/lib/db/users-db", () => ({ getAllUsers: async () => [], getUsersByClinic: async () => [] }));

const render = (ui: React.ReactElement) => renderUi(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

afterEach(() => {
  cleanup();
});

const users = [{ id: 5, username: "dana", full_name: "Dana Levi", role_level: 1 }] as never[];
const formData: AppointmentFormValues = {
  date: "2026-12-10",
  time: "09:30",
  duration: 45,
  user_id: 5,
  exam_layout_id: null,
  exam_name: "",
  note: "",
};

describe.each(["he", "en", "fr"])("appointment form duration in %s", (locale) => {
  test("shows the saved duration and reports a changed value", async () => {
    await i18n.changeLanguage(locale);
    const onChange = vi.fn();
    render(<AppointmentFormFields formData={formData} users={users} examLayouts={[]} onChange={onChange} />);
    const input = screen.getByLabelText(i18n.t("appointmentDurationLabel")) as HTMLInputElement;
    expect(input.value).toBe("45");
    fireEvent.change(input, { target: { value: "60" } });
    expect(onChange).toHaveBeenCalledWith("duration", 60);
  });

  test("says when the chosen time is taken, naming the booked client", async () => {
    await i18n.changeLanguage(locale);
    render(
      <AppointmentFormFields
        formData={formData}
        users={users}
        examLayouts={[]}
        onChange={vi.fn()}
        conflict={{
          id: 7,
          client_id: 1,
          client_full_name: "Barak Tamar",
          user_id: 5,
          date: "2026-12-10",
          time: "10:00",
          duration: 45,
        }}
      />,
    );
    const text = screen.getByRole("alert").textContent;
    expect(text).toBe(i18n.t("appointmentSlotTaken", { client: "Barak Tamar", start: "10:00", end: "10:45" }));
    expect(text).toContain("Barak Tamar");
    expect(text).not.toContain("Dana Levi");
  });
});

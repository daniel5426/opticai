import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, render as renderUi, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import i18n from "@/localization/i18n";
import { AppointmentFormFields } from "@/components/appointments/appointment-form-fields";

const render = (ui: React.ReactElement) => renderUi(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

afterEach(async () => {
  await i18n.changeLanguage("en");
});

// Every dialog that creates or edits an appointment uses these fields.
it("puts the status switches in every appointment form, in Hebrew", async () => {
  await i18n.changeLanguage("he");
  const onChange = vi.fn();
  render(
    <AppointmentFormFields
      formData={{ duration: 30, confirmed: true, arrived: null }}
      users={[]}
      examLayouts={[]}
      onChange={onChange}
    />,
  );
  expect(screen.getByText("סטטוס תור")).toBeInTheDocument();
  expect(screen.getByRole("switch", { name: "אישר הגעה?" })).toHaveAttribute("aria-checked", "true");
  expect(screen.getByRole("switch", { name: "הגיע?" })).toHaveAttribute("aria-checked", "false");
  fireEvent.click(screen.getByRole("switch", { name: "הגיע?" }));
  expect(onChange).toHaveBeenCalledWith("arrived", true);
});

it("starts a new appointment as unknown", () => {
  render(<AppointmentFormFields formData={{ duration: 30 }} users={[]} examLayouts={[]} onChange={vi.fn()} />);
  expect(screen.getAllByRole("switch").map((item) => item.getAttribute("aria-checked"))).toEqual(["false", "false"]);
  expect(document.querySelector("[data-appointment-status-row] [aria-hidden] span")?.textContent).toBe("?");
});

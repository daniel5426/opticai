import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import i18n from "@/localization/i18n";
import { AppointmentModal } from "@/pages/HomePage/AppointmentModal";

vi.mock("@/components/GuardedRouterLink", () => ({ GuardedRouterLink: ({ children }: any) => <a>{children}</a> }));
vi.mock("@/components/appointments/appointment-form-fields", () => ({ AppointmentFormFields: () => null }));

afterEach(async () => {
  await i18n.changeLanguage("en");
});

const props = {
  isOpen: true,
  onClose: vi.fn(),
  selectedClient: null,
  formData: { client_id: 1 },
  users: [],
  examLayouts: [],
  saving: false,
  onFieldChange: vi.fn(),
  onSave: vi.fn(),
  onDelete: vi.fn(),
  onStartExam: vi.fn(),
};

it("shows the saved status in the edit dialog and saves a switch at once", async () => {
  await i18n.changeLanguage("he");
  const onStatusChange = vi.fn();
  render(
    <AppointmentModal
      {...props}
      editingAppointment={{ id: 5, client_id: 1 }}
      status={{ confirmed: true, arrived: null }}
      onStatusChange={onStatusChange}
    />,
  );
  expect(screen.getByText("סטטוס תור")).toBeInTheDocument();
  expect(screen.getByRole("switch", { name: "אישר הגעה?" })).toHaveAttribute("aria-checked", "true");
  fireEvent.click(screen.getByRole("switch", { name: "הגיע?" }));
  expect(onStatusChange).toHaveBeenCalledWith("arrived", true);
  expect(props.onSave).not.toHaveBeenCalled();
});

it("has no status for an appointment that isn't saved yet", () => {
  render(<AppointmentModal {...props} editingAppointment={null} onStatusChange={vi.fn()} />);
  expect(screen.queryByRole("switch")).not.toBeInTheDocument();
});

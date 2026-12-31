import { beforeEach, describe, expect, test, vi } from "vitest";

const createAppointmentApi = vi.fn();
vi.mock("@/lib/api-client", () => ({
  apiClient: { createAppointment: (...args: unknown[]) => createAppointmentApi(...args) },
}));

import i18n from "@/localization/i18n";
import { appointmentSaveErrorMessage, createAppointment } from "@/lib/db/appointments-db";

const book = () => createAppointment({ client_id: 1, date: "2026-11-09", time: "09:45" });

describe("appointment overlap message", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("he");
  });

  test("names the appointment already booked there", async () => {
    createAppointmentApi.mockResolvedValue({
      error: "agent.slotUnavailable",
      status: 409,
      errorDetail: {
        code: "agent.slotUnavailable",
        conflict: { time: "09:30", end_time: "10:15", client_name: "נועה לוי", user_name: "ישראל ישראלי" },
      },
    });
    expect(await book()).toBeNull();
    expect(appointmentSaveErrorMessage("שגיאה ביצירת התור")).toBe(
      "לא ניתן לקבוע את התור: כבר קיים תור של ישראל ישראלי בשעות 09:30–10:15 עם נועה לוי. בחרו שעה אחרת או בודק אחר.",
    );
  });

  test("adds the code to the caller's message for other failures", async () => {
    createAppointmentApi.mockResolvedValue({ error: "HTTP 500", status: 500 });
    await book();
    expect(appointmentSaveErrorMessage("שגיאה ביצירת התור")).toBe("שגיאה ביצירת התור (קוד 500)");
  });

  test("does not reuse a previous overlap after a network failure", async () => {
    createAppointmentApi.mockResolvedValueOnce({ error: "agent.slotUnavailable", errorDetail: "agent.slotUnavailable" });
    await book();
    createAppointmentApi.mockRejectedValueOnce(new Error("Network unavailable"));
    await book();
    expect(appointmentSaveErrorMessage("Save failed")).toBe("Save failed");
  });

  test.each([[401, "פג תוקף ההתחברות"], [403, "אין לך הרשאה"]])("explains a %i refusal", async (status, text) => {
    createAppointmentApi.mockResolvedValue({ error: `HTTP ${status}`, status });
    await book();
    expect(appointmentSaveErrorMessage("Save failed")).toContain(text);
  });

  test.each([{ time: "" }, { date: "" }, { date: "31/31/2026" }])("sends nothing without a usable date and time: %o", async (missing) => {
    createAppointmentApi.mockClear();
    expect(await createAppointment({ client_id: 1, date: "2026-11-09", time: "09:45", ...missing })).toBeNull();
    expect(createAppointmentApi).not.toHaveBeenCalled();
    expect(appointmentSaveErrorMessage("Save failed")).toBe("יש לבחור תאריך ושעה לתור.");
  });
});

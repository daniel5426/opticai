import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { format } from "date-fns";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useUser } from "@/contexts/UserContext";
import { SettingsContext } from "@/contexts/SettingsContext";
import { apiClient } from "@/lib/api-client";
import PhoneCalendarPage from "@/mobile/PhoneCalendarPage";
import i18n from "@/localization/i18n";
import { toast } from "sonner";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/lib/db/exam-layouts-db", () => ({ getAllExamLayouts: vi.fn(async () => []) }));
vi.mock("@/lib/api-client", () => ({
  apiClient: {
    getDashboardHome: vi.fn(),
    getDashboardCalendarRevision: vi.fn(),
    getClinicHolidays: vi.fn(async () => ({ data: [] })),
    updateAppointment: vi.fn(),
    updateAppointmentStatus: vi.fn(),
    createAppointment: vi.fn(),
    createAppointmentWithClient: vi.fn(),
    findClientDuplicates: vi.fn(),
    calendarEventRequest: vi.fn(),
    getRecentClients: vi.fn(),
    getClientsPaginated: vi.fn(),
  },
}));

const today = format(new Date(), "yyyy-MM-dd");
const manager = { id: 7, username: "dana", full_name: "Dana", role_level: 4 };
const appointment = { id: 11, client_id: 501, user_id: 7, date: today, time: "10:00", duration: 30, exam_name: "Eye exam", note: "Bring old glasses" };
const home = (changes = {}) => ({
  data: {
    calendar_revision: 1,
    appointments: [appointment],
    events: [{ id: 21, clinic_id: 1, user_id: 7, date: today, time: "13:00", duration: 60, text: "Staff meeting" }],
    clients: [{ id: 501, first_name: "Noa", last_name: "Levi", phone_mobile: "050-1234567" }],
    users: [manager],
    settings: { clinic_id: 1, work_start_time: "09:00", work_end_time: "17:00", appointment_duration: 30 },
    ...changes,
  },
});
const app = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <SettingsContext.Provider value={{ settings: null } as any}><PhoneCalendarPage /></SettingsContext.Provider>
  </QueryClientProvider>,
);
const touch = (type: "Down" | "Move" | "Up", element: Element, y: number) =>
  fireEvent[`pointer${type}`](element, { pointerId: 1, pointerType: "touch", button: 0, clientX: 100, clientY: y });
const hold = () => act(() => new Promise((resolve) => setTimeout(resolve, 400)));

beforeEach(async () => {
  await i18n.changeLanguage("en");
  vi.clearAllMocks();
  localStorage.clear();
  // jsdom has no PointerEvent; a mouse event carries the same coordinates.
  vi.stubGlobal("PointerEvent", class extends MouseEvent {
    pointerId: number;
    pointerType: string;
    constructor(type: string, init: any) { super(type, init); this.pointerId = init.pointerId; this.pointerType = init.pointerType; }
  });
  // The status switches measure themselves; jsdom has no ResizeObserver.
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.mocked(useUser).mockReturnValue({ currentUser: manager, currentClinic: { id: 1, name: "Tel Aviv" } } as any);
  vi.mocked(apiClient.getDashboardHome).mockResolvedValue(home() as any);
  vi.mocked(apiClient.getDashboardCalendarRevision).mockResolvedValue({ data: { calendar_revision: 1 } } as any);
  vi.mocked(apiClient.updateAppointment).mockImplementation(async (_id: number, body: any) => ({ data: body }) as any);
});
afterEach(() => vi.unstubAllGlobals());

it("shows the day's appointments and events", async () => {
  app();
  expect(await screen.findByRole("button", { name: "10:00–10:30 Levi Noa, Eye exam · Dana" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /13:00–14:00 Staff meeting/ })).toBeInTheDocument();
});
it("opens an appointment with a call button and its note", async () => {
  app();
  const block = await screen.findByRole("button", { name: /Levi Noa/ });
  touch("Down", block, 100);
  touch("Up", block, 100);
  const sheet = within(await screen.findByRole("dialog", { name: "Levi Noa" }));
  expect(sheet.getByRole("link", { name: "050-1234567" })).toHaveAttribute("href", "tel:0501234567");
  expect(sheet.getByText("Bring old glasses")).toBeInTheDocument();
  expect(apiClient.updateAppointment).not.toHaveBeenCalled();
});
it("shows no mark until a yes, takes it from the appointment's sheet, and undoes a refused save", async () => {
  vi.mocked(apiClient.updateAppointmentStatus).mockResolvedValueOnce({ data: { ...appointment, arrived: true } } as any);
  app();
  const block = await screen.findByRole("button", { name: /Levi Noa/ });
  expect(screen.queryByRole("button", { name: /Appointment status/ })).not.toBeInTheDocument();
  touch("Down", block, 100);
  touch("Up", block, 100);
  const sheet = within(await screen.findByRole("dialog", { name: "Levi Noa" }));
  fireEvent.click(sheet.getByRole("switch", { name: "Arrived?" }));
  await waitFor(() => expect(apiClient.updateAppointmentStatus).toHaveBeenCalledWith(11, { arrived: true }));
  expect(sheet.getByRole("switch", { name: "Arrived?" })).toHaveAttribute("aria-checked", "true");
  // The chip under the sheet now carries the green double tick.
  expect(await screen.findByRole("button", { name: "Appointment status: Arrived", hidden: true })).toHaveAttribute("data-appointment-status", "arrived");

  vi.mocked(apiClient.updateAppointmentStatus).mockResolvedValueOnce({ error: "failed" } as any);
  fireEvent.click(sheet.getByRole("switch", { name: "Confirmed?" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("The appointment status could not be saved"));
  expect(sheet.getByRole("switch", { name: "Confirmed?" })).toHaveAttribute("aria-checked", "false");
});
it("rolls back the refused field without undoing a newer tap on the other switch", async () => {
  let refuse!: () => void;
  vi.mocked(apiClient.updateAppointmentStatus)
    .mockImplementationOnce(() => new Promise((resolve) => {
      refuse = () => resolve({ error: "failed" });
    }))
    .mockResolvedValueOnce({ data: { ...appointment, arrived: true } });
  app();
  const block = await screen.findByRole("button", { name: /Levi Noa/ });
  touch("Down", block, 100);
  touch("Up", block, 100);
  const sheet = within(await screen.findByRole("dialog", { name: "Levi Noa" }));
  const confirmed = sheet.getByRole("switch", { name: "Confirmed?" });
  const arrived = sheet.getByRole("switch", { name: "Arrived?" });
  fireEvent.click(confirmed);
  await waitFor(() => expect(confirmed).toHaveAttribute("aria-checked", "true"));
  fireEvent.click(arrived);
  await waitFor(() => expect(arrived).toHaveAttribute("aria-checked", "true"));
  await act(async () => refuse());
  await waitFor(() => expect(confirmed).toHaveAttribute("aria-checked", "false"));
  expect(arrived).toHaveAttribute("aria-checked", "true");
  expect(apiClient.updateAppointmentStatus).toHaveBeenNthCalledWith(2, 11, { arrived: true });
});
it("moves an appointment after press and hold, and can undo it", async () => {
  app();
  const block = await screen.findByRole("button", { name: /Levi Noa/ });
  touch("Down", block, 100);
  await hold();
  touch("Move", block, 100 + 64);
  touch("Up", block, 100 + 64);
  expect(await screen.findByRole("button", { name: /^11:00–11:30 Levi Noa/ })).toBeInTheDocument();
  // Only the new time is sent, so a note changed on another computer stays.
  expect(apiClient.updateAppointment).toHaveBeenCalledWith(11, { time: "11:00", base_values: { time: "10:00" } });
  await waitFor(() => expect(toast.success).toHaveBeenCalled());
  await act(async () => (vi.mocked(toast.success).mock.calls[0][1] as any).action.onClick());
  expect(apiClient.updateAppointment).toHaveBeenLastCalledWith(11, expect.objectContaining({ time: "10:00" }));
});
it("scrolls instead of moving when the finger slides right away", async () => {
  app();
  const block = await screen.findByRole("button", { name: /Levi Noa/ });
  touch("Down", block, 100);
  touch("Move", block, 160);
  await hold();
  touch("Up", block, 200);
  expect(apiClient.updateAppointment).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
it("makes an appointment longer with its bottom handle", async () => {
  const view = app();
  const block = await screen.findByRole("button", { name: /Levi Noa/ });
  touch("Down", block, 100);
  await hold();
  touch("Up", block, 100);
  expect(apiClient.updateAppointment).not.toHaveBeenCalled();
  const handle = view.container.querySelector('[data-resize="end"]')!;
  touch("Down", handle, 120);
  touch("Move", handle, 120 + 32);
  touch("Up", handle, 120 + 32);
  await waitFor(() => expect(apiClient.updateAppointment).toHaveBeenCalledWith(11, { duration: 60, base_values: { duration: 30 } }));
});
it("puts an appointment back when the server refuses the new time", async () => {
  vi.mocked(apiClient.updateAppointment).mockResolvedValue({ error: "agent.slotUnavailable", errorDetail: { code: "agent.slotUnavailable" } } as any);
  app();
  const block = await screen.findByRole("button", { name: /Levi Noa/ });
  touch("Down", block, 100);
  await hold();
  touch("Move", block, 164);
  touch("Up", block, 164);
  await waitFor(() => expect(toast.error).toHaveBeenCalled());
  expect(screen.getByRole("button", { name: /^10:00–10:30 Levi Noa/ })).toBeInTheDocument();
  expect(toast.success).not.toHaveBeenCalled();
});
it("brings in a change made on another computer", async () => {
  app();
  await screen.findByRole("button", { name: /^10:00/ });
  vi.mocked(apiClient.getDashboardHome).mockResolvedValue(home({ calendar_revision: 2, appointments: [{ ...appointment, time: "15:00" }] }) as any);
  vi.mocked(apiClient.getDashboardCalendarRevision).mockResolvedValue({ data: { calendar_revision: 2 } } as any);
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(await screen.findByRole("button", { name: /^15:00–15:30 Levi Noa/ })).toBeInTheDocument();
});
it("adds an appointment for a recently seen client, by the client's own id", async () => {
  vi.mocked(apiClient.getRecentClients).mockResolvedValue({ data: [{ id: 9001, client_id: 502, client: { id: 502, first_name: "Avi", last_name: "Cohen" } }] } as any);
  vi.mocked(apiClient.createAppointment).mockImplementation(async (body: any) => ({ data: { ...body, id: 12 } }) as any);
  app();
  await screen.findByRole("button", { name: /Levi Noa/ });
  fireEvent.click(screen.getByRole("button", { name: "Add to calendar" }));
  expect(screen.getByRole("button", { name: "Save appointment" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Choose a client" }));
  fireEvent.click(await screen.findByRole("button", { name: /Cohen Avi/ }));
  fireEvent.change(screen.getByLabelText("Time"), { target: { value: "12:00" } });
  fireEvent.click(screen.getByRole("button", { name: "45" }));
  // A new appointment starts unknown; a status set here is saved with it.
  expect(screen.getByRole("switch", { name: "Arrived?" })).toHaveAttribute("aria-checked", "false");
  fireEvent.click(screen.getByRole("switch", { name: "Confirmed?" }));
  fireEvent.click(screen.getByRole("button", { name: "Save appointment" }));
  expect(await screen.findByRole("button", { name: /^12:00–12:45 Cohen Avi/ })).toBeInTheDocument();
  expect(apiClient.createAppointment).toHaveBeenCalledWith(expect.objectContaining({ client_id: 502, clinic_id: 1, user_id: 7, date: today, time: "12:00", duration: 45, confirmed: true }), expect.any(String));
});
it("asks for the phone before the ID number when choosing a client", async () => {
  vi.mocked(apiClient.getRecentClients).mockResolvedValue({ data: [] } as any);
  app();
  await screen.findByRole("button", { name: /Levi Noa/ });
  fireEvent.click(screen.getByRole("button", { name: "Add to calendar" }));
  fireEvent.click(screen.getByRole("button", { name: "Choose a client" }));
  const fields = within(await screen.findByRole("group", { name: "Search by client" })).getAllByRole("searchbox");
  expect(fields.map((field) => field.getAttribute("aria-label"))).toEqual(["Last name", "First name", "Phone", "ID number"]);
});

const newClient = async () => {
  app();
  await screen.findByRole("button", { name: /Levi Noa/ });
  fireEvent.click(screen.getByRole("button", { name: "Add to calendar" }));
  fireEvent.click(screen.getByRole("button", { name: "Choose a client" }));
  fireEvent.click(await screen.findByRole("button", { name: "New client" }));
  fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Dana" } });
  fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Cohen" } });
  fireEvent.change(screen.getByLabelText("Time"), { target: { value: "12:00" } });
  fireEvent.click(screen.getByRole("button", { name: "Save appointment" }));
};
it("books a new client in one request, and a refused time sends the same request again without another file", async () => {
  vi.mocked(apiClient.findClientDuplicates).mockResolvedValue({ data: { items: [] } });
  vi.mocked(apiClient.createAppointmentWithClient)
    .mockResolvedValueOnce({ error: "agent.slotUnavailable", status: 409, errorDetail: { code: "agent.slotUnavailable" } })
    .mockImplementationOnce(async (body: any) => ({ data: { client: { ...body.client, id: 503 }, appointment: { ...body.appointment, client_id: 503, id: 12 } } }) as any);
  await newClient();
  await waitFor(() => expect(toast.error).toHaveBeenCalled());
  expect(screen.getByLabelText("First name")).toHaveValue("Dana");
  fireEvent.change(screen.getByLabelText("Time"), { target: { value: "15:00" } });
  fireEvent.click(screen.getByRole("button", { name: "Save appointment" }));
  expect(await screen.findByRole("button", { name: /^15:00–15:30 Cohen Dana/ })).toBeInTheDocument();
  const [first, second] = vi.mocked(apiClient.createAppointmentWithClient).mock.calls;
  expect(first[1]).toBe(second[1]);
  expect(apiClient.findClientDuplicates).toHaveBeenCalledTimes(1);
});
it("shows a matching file before adding a client, and books it when it is the same person", async () => {
  vi.mocked(apiClient.findClientDuplicates).mockResolvedValue({ data: { items: [{ id: 77, first_name: "Dana", last_name: "Cohen", national_id: "123456782", matched_on: ["name"] }] } });
  vi.mocked(apiClient.createAppointment).mockImplementation(async (body: any) => ({ data: { ...body, id: 12 } }) as any);
  await newClient();
  const sheet = within(await screen.findByRole("dialog", { name: "This client may already have a file" }));
  expect(sheet.getByText("Same name")).toBeInTheDocument();
  fireEvent.click(sheet.getByRole("button", { name: /Use this client/ }));
  expect(await screen.findByRole("button", { name: /^12:00–12:30 Cohen Dana/ })).toBeInTheDocument();
  expect(apiClient.createAppointment).toHaveBeenCalledWith(expect.objectContaining({ client_id: 77 }), expect.any(String));
  expect(apiClient.createAppointmentWithClient).not.toHaveBeenCalled();
});
it("creates nothing when the check for an existing file fails", async () => {
  vi.mocked(apiClient.findClientDuplicates).mockResolvedValue({ error: "offline" } as any);
  await newClient();
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("nothing was created")));
  expect(apiClient.createAppointmentWithClient).not.toHaveBeenCalled();
  expect(screen.getByLabelText("First name")).toHaveValue("Dana");
});
it("warns when the examiner is already taken", async () => {
  app();
  await screen.findByRole("button", { name: /Levi Noa/ });
  fireEvent.click(screen.getByRole("button", { name: "Add to calendar" }));
  fireEvent.change(screen.getByLabelText("Time"), { target: { value: "10:15" } });
  expect(screen.getByRole("alert")).toHaveTextContent("Levi Noa");
});
it("adds a general event", async () => {
  vi.mocked(apiClient.calendarEventRequest).mockImplementation(async (_path: string, init: any) => ({ data: { ...JSON.parse(init.body), id: 22 } }) as any);
  app();
  await screen.findByRole("button", { name: /Levi Noa/ });
  fireEvent.click(screen.getByRole("button", { name: "Add to calendar" }));
  fireEvent.click(screen.getByRole("button", { name: "General event" }));
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: " Delivery " } });
  fireEvent.change(screen.getByLabelText("Time"), { target: { value: "15:00" } });
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  expect(await screen.findByRole("button", { name: /^15:00–15:30 Delivery/ })).toBeInTheDocument();
  expect(apiClient.calendarEventRequest).toHaveBeenCalledWith("", expect.objectContaining({ method: "POST" }));
});
it("says so when the calendar cannot be loaded, instead of showing a free day", async () => {
  vi.mocked(apiClient.getDashboardHome).mockResolvedValue({ error: "offline" } as any);
  app();
  expect(await screen.findByText("The calendar could not be loaded")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Add to calendar" })).not.toBeInTheDocument();
});

it("shows the month with every day's items and opens a day from it", async () => {
  app();
  await screen.findByRole("button", { name: /Levi Noa/ });
  fireEvent.click(screen.getByRole("button", { name: "Month" }));
  const day = await screen.findByRole("button", { current: "date" });
  await waitFor(() => expect(day).toHaveTextContent("Levi Noa"));
  expect(day).toHaveTextContent("Staff meeting");
  const month = (date: Date) => format(date, "yyyy-MM-dd");
  const [, from, to] = vi.mocked(apiClient.getDashboardHome).mock.lastCall!;
  expect(from! <= month(new Date(new Date().getFullYear(), new Date().getMonth(), 1))).toBe(true);
  expect(to! >= month(new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0))).toBe(true);
  fireEvent.click(day);
  expect(await screen.findByRole("button", { name: /^10:00–10:30 Levi Noa/ })).toBeInTheDocument();
});
it("stretches the hours by dragging them, remembers it, and resets on a double tap", async () => {
  const view = app();
  await screen.findByRole("button", { name: /Levi Noa/ });
  const hours = () => view.container.querySelector("[data-stretch]")!;
  expect(screen.queryByText("10:30")).not.toBeInTheDocument();
  touch("Down", hours(), 64);
  touch("Move", hours(), 128);
  touch("Up", hours(), 128);
  expect(localStorage.getItem("prysm:phone-hour-height")).toBe("128");
  expect(screen.getByText("10:30")).toBeInTheDocument();
  fireEvent.doubleClick(hours());
  expect(localStorage.getItem("prysm:phone-hour-height")).toBe("64");
  expect(apiClient.updateAppointment).not.toHaveBeenCalled();
});

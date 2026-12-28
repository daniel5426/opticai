import React from "react";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/localization/i18n";
import { AppointmentFormFields, type AppointmentFormValues } from "@/components/appointments/appointment-form-fields";
import { useActiveExamLayouts, useStartAppointmentExam } from "@/hooks/useAppointmentExamTypes";
import { examTypeName, examTypeOptions, layoutForExamType } from "@/lib/appointment-exam-type";
import { EXAM_TYPES_CHANGED, invalidateExamTypeQueries, notifyRecordWrite } from "@/lib/record-changes";
import type { ExamLayout } from "@/lib/db/schema-interface";

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(), layouts: vi.fn(), layoutById: vi.fn(), types: vi.fn(), create: vi.fn(),
  toast: { error: vi.fn(), success: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => mocks.navigate }));
vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ currentUser: { id: 5, role_level: 2 }, currentClinic: { id: 1 } }) }));
vi.mock("@/lib/db/users-db", () => ({ getAllUsers: async () => [], getUsersByClinic: async () => [] }));
vi.mock("@/lib/db/exam-layouts-db", () => ({ getAllExamLayouts: mocks.layouts, getExamLayoutById: mocks.layoutById }));
vi.mock("@/lib/db/lookup-db", () => ({ lookupTables: { appointmentExamType: { getAll: mocks.types, create: mocks.create } } }));

const layout = (id: number, name: string, changes = {}) => ({ id, name, layout_data: "[]", is_active: true, ...changes }) as ExamLayout;
const LENSES = layout(9, "עדשות מגע");
const GLASSES = layout(8, "משקפיים");
let queryClient: QueryClient;
const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;

beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = () => false;
});
beforeEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage("he");
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000 } } });
  mocks.layouts.mockResolvedValue([GLASSES, LENSES]);
  mocks.layoutById.mockResolvedValue(null);
  mocks.types.mockResolvedValue([{ id: -9, name: "עדשות מגע", layout_id: 9 }, { id: 3, name: "ביקורת", layout_id: null }]);
  mocks.create.mockImplementation(async (data: { name: string }) => ({ id: 4, ...data, layout_id: null }));
});
afterEach(cleanup);

/** The form as the calendar uses it: the shared layouts, and the calendar's rule for a chosen layout. */
function Form({ initial = {} }: { initial?: Partial<AppointmentFormValues> }) {
  const { layouts } = useActiveExamLayouts(1);
  const [form, setForm] = React.useState<AppointmentFormValues>({ duration: 30, exam_layout_id: null, exam_name: "", ...initial });
  return (
    <>
      <AppointmentFormFields idPrefix="t" formData={form} users={[]} examLayouts={layouts} onChange={(field, value) => setForm((previous) => {
        if (field !== "exam_layout_id") return { ...previous, [field]: value };
        const chosen = layouts.find((item) => item.id === value);
        return { ...previous, exam_layout_id: chosen?.id ?? null, exam_name: chosen?.name || previous.exam_name };
      })} />
      <output>{JSON.stringify([form.exam_layout_id, form.exam_name])}</output>
    </>
  );
}
const field = () => document.getElementById("t-exam-layout")!;
const stored = () => JSON.parse(document.querySelector("output")!.textContent!);
const choices = () => screen.queryAllByRole("option").map((option) => option.textContent);
const typeIn = (text: string) => fireEvent.change(document.querySelector("[cmdk-input]")!, { target: { value: text } });
const open = async () => {
  await waitFor(() => expect(mocks.types).toHaveBeenCalled());
  await act(async () => {});
  fireEvent.click(field());
};

// No SettingsContext here, so the branch's quick pick setting is off.
describe("the appointment's exam type field", () => {
  it("searches layouts and the clinic's own types with quick pick off, each name once", async () => {
    render(<Form />, { wrapper });
    await open();
    await waitFor(() => expect(choices()).toEqual(["משקפיים", "עדשות מגע", "ביקורת"]));
    typeIn("ביק");
    await waitFor(() => expect(choices()).toEqual(["ביקורת", "הוספת \"ביק\""]));
    fireEvent.click(screen.getAllByRole("option")[0]);
    expect(stored()).toEqual([null, "ביקורת"]);
    expect(field()).toHaveTextContent("ביקורת");
  });

  it("adds a typed name that does not exist and chooses it", async () => {
    render(<Form initial={{ exam_layout_id: 9, exam_name: "עדשות מגע" }} />, { wrapper });
    await open();
    typeIn(" בדיקת ילדים ");
    await waitFor(() => expect(choices()).toEqual(["הוספת \"בדיקת ילדים\""]));
    fireEvent.keyDown(document.querySelector("[cmdk-input]")!, { key: "Enter" });
    expect(stored()).toEqual([null, "בדיקת ילדים"]);
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith({ clinic_id: 1, name: "בדיקת ילדים" }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalled());
  });

  it("still offers to add the name when it is typed letter by letter", async () => {
    render(<Form />, { wrapper });
    await open();
    for (const text of ["י", "יל", "ילד", "ילדים"]) typeIn(text);
    await waitFor(() => expect(choices()).toEqual(["הוספת \"ילדים\""]));
  });

  it("does not offer to add a name that is already a layout or a type", async () => {
    render(<Form />, { wrapper });
    await open();
    typeIn("עדשות מגע");
    await waitFor(() => expect(choices()).toEqual(["עדשות מגע"]));
  });

  it("keeps the typed type on the appointment and says so when the list refuses it", async () => {
    mocks.create.mockResolvedValue(null);
    render(<Form />, { wrapper });
    await open();
    typeIn("חדש");
    await waitFor(() => expect(choices()).toEqual(["הוספת \"חדש\""]));
    fireEvent.click(screen.getByRole("option"));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith(i18n.t("appointmentExamType.addFailed", { name: "חדש" })));
    expect(stored()).toEqual([null, "חדש"]);
  });

  it("still shows a deleted type, and clearing removes it", async () => {
    render(<Form initial={{ exam_name: "סוג שנמחק" }} />, { wrapper });
    expect(field()).toHaveTextContent("סוג שנמחק");
    await open();
    fireEvent.click(await screen.findByRole("option", { name: i18n.t("clear") }));
    expect(stored()).toEqual([null, ""]);
    expect(field()).toHaveTextContent("בחר סוג בדיקה");
  });

  it("follows a layout that is added or deleted, without a reload", async () => {
    const refresh = () => invalidateExamTypeQueries(queryClient); // As App does.
    window.addEventListener(EXAM_TYPES_CHANGED, refresh);
    render(<Form />, { wrapper });
    await open();
    await waitFor(() => expect(choices()).toEqual(["משקפיים", "עדשות מגע", "ביקורת"]));
    mocks.layouts.mockResolvedValue([GLASSES, layout(10, "קרטוקונוס")]);
    mocks.types.mockResolvedValue([{ id: 3, name: "ביקורת", layout_id: null }]);
    act(() => notifyRecordWrite("/exam-layouts/bulk-delete", { method: "POST" }, []));
    await waitFor(() => expect(choices()).toEqual(["משקפיים", "קרטוקונוס", "ביקורת"]));
    window.removeEventListener(EXAM_TYPES_CHANGED, refresh);
  });
});

it("tells the lists about layout and type changes only", () => {
  const changed = vi.fn();
  window.addEventListener(EXAM_TYPES_CHANGED, changed);
  notifyRecordWrite("/exam-layouts/", { method: "POST" }, {});
  notifyRecordWrite("/exam-layouts/4/activation", { method: "PUT" }, {});
  notifyRecordWrite("/lookups/appointment-exam-types/4?clinic_id=1", { method: "DELETE" }, {});
  expect(changed).toHaveBeenCalledTimes(3);
  notifyRecordWrite("/exam-layouts/", { method: "GET" }, {});
  notifyRecordWrite("/exam-layouts/instances", { method: "POST" }, {});
  notifyRecordWrite("/lookups/colors", { method: "POST" }, {});
  expect(changed).toHaveBeenCalledTimes(3);
  window.removeEventListener(EXAM_TYPES_CHANGED, changed);
});

describe("starting an exam from an appointment", () => {
  const start = async (type: { exam_layout_id?: number | null; exam_name?: string }) => {
    const { result } = renderHook(() => useStartAppointmentExam(), { wrapper });
    let started = false;
    await act(async () => { started = await result.current({ client_id: 7, ...type }); });
    return started;
  };
  const opened = (layoutId: string) =>
    expect(mocks.navigate).toHaveBeenCalledWith({ to: "/clients/$clientId/exams/new", params: { clientId: "7" }, search: { layoutId } });

  it("opens the appointment's layout", async () => {
    expect(await start({ exam_layout_id: 9, exam_name: "שם ישן" })).toBe(true);
    opened("9");
  });

  it.each(["he", "en", "fr"])("is blocked with an explanation when the type has no layout, in %s", async (locale) => {
    await i18n.changeLanguage(locale);
    expect(await start({ exam_layout_id: null, exam_name: "ביקורת" })).toBe(false);
    expect(mocks.navigate).not.toHaveBeenCalled();
    const [message, options] = mocks.toast.error.mock.calls[0];
    expect(message).toContain("ביקורת");
    expect(options.description).not.toContain("appointmentExamType");
  });

  it("checks the layouts as they are now, not as they were when the calendar opened", async () => {
    queryClient.setQueryData(["exam-layouts", "active", 1], [GLASSES, LENSES]);
    mocks.layouts.mockResolvedValue([GLASSES, layout(9, "עדשות מגע", { is_active: false })]);
    expect(await start({ exam_layout_id: 9, exam_name: "עדשות מגע" })).toBe(false);
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("uses a layout created later under the type's name", async () => {
    mocks.layouts.mockResolvedValue([GLASSES, layout(12, "ביקורת")]);
    expect(await start({ exam_layout_id: null, exam_name: "ביקורת" })).toBe(true);
    opened("12");
  });

  it("follows the old id of a merged layout", async () => {
    mocks.layoutById.mockResolvedValue(LENSES);
    expect(await start({ exam_layout_id: 2, exam_name: "אחר" })).toBe(true);
    opened("9");
  });

  it("does not open anything when no type is chosen or the check fails", async () => {
    expect(await start({ exam_name: " " })).toBe(false);
    expect(mocks.toast.error).toHaveBeenLastCalledWith(i18n.t("appointmentExamType.chooseFirst"));
    mocks.layouts.mockRejectedValue(new Error("offline"));
    expect(await start({ exam_layout_id: 9 })).toBe(false);
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
});

describe("exam type rules", () => {
  it("prefers the layout over an own type of the same name", () => {
    const { options, value } = examTypeOptions([LENSES], ["עדשות מגע ", "ביקורת"], { exam_layout_id: null, exam_name: "עדשות מגע" });
    expect(options.map((option) => option.label)).toEqual(["עדשות מגע", "ביקורת"]);
    expect(value).toBe("layout:9");
    expect(layoutForExamType({ exam_layout_id: null, exam_name: "אין" }, [LENSES])).toBeUndefined();
  });

  it("shows a renamed layout's new name, and the kept name once the layout is gone", () => {
    const type = { exam_layout_id: 9, exam_name: "שם ישן" };
    expect(examTypeName(type, [LENSES])).toBe("עדשות מגע");
    expect(examTypeName(type, [])).toBe("שם ישן");
  });
});

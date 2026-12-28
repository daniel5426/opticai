import React from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { ExamsTable } from "@/components/exams-table"
import { ExamBreadcrumbFields } from "@/components/exam/ExamBreadcrumbFields"
import { ExamDetailsCard } from "@/components/exam/ExamDetailsCard"
import { examNameToStore, fullExamName, trashedExamLabel } from "@/lib/exam-names"
import { optitechExamKind } from "@/lib/optitech-exam-tabs"
import i18n from "@/localization/i18n"

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }))
const lookups = vi.hoisted(() => ({ all: vi.fn(), create: vi.fn() }))
vi.mock("@/lib/db/lookup-db", () => ({ lookupTables: { examName: { getAll: lookups.all, create: lookups.create } } }))
vi.mock("@/contexts/UserContext", () => {
  const user = { currentClinic: { id: 1, company_id: 1, name: "סניף" }, currentUser: { id: 1, company_id: 1, role_level: 2 } }
  return { useUser: () => user }
})
vi.mock("@/components/ClientSelectModal", () => ({ ClientSelectModal: () => null }))
vi.mock("@/components/recovery/RecoverWorkButton", () => ({ RecoverWorkButton: () => null }))
vi.mock("@/components/RecordClinicLabel", () => ({ useRecordClinicName: () => () => "סניף" }))
vi.mock("@/components/ui/user-select", () => ({ UserSelect: () => null }))
vi.mock("@/lib/db/exam-layouts-db", () => ({ getAllExamLayouts: async () => [{ id: 1, name: "משקפיים" }, { id: 2, name: "עדשות מגע" }] }))

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
Element.prototype.hasPointerCapture = () => false
Element.prototype.scrollIntoView = vi.fn()

const t = i18n.t.bind(i18n)
beforeEach(async () => {
  await i18n.changeLanguage("he")
  lookups.all.mockReset().mockResolvedValue([{ id: 3, name: "ביקורת", layout_id: null }, { id: -1, name: "משקפיים", layout_id: 1 }])
  lookups.create.mockReset().mockImplementation(async (data) => ({ id: 4, ...data }))
})
afterEach(cleanup)

// The backend's test_full_exam_name holds the same cases.
test.each([
  ["A", [], "A"], ["A", ["A"], "A"], ["Mine", ["A"], "Mine"], ["A", [null], "A"], ["A", undefined, "A"],
  ["A", ["A", "B"], "A + B"], ["A", ["B", "A", "C"], "A + B + C"], ["A", ["A", "A"], "A + A"],
  ["Mine", ["A", "B"], "Mine (A + B)"], ["Imported", [null, "B"], "Imported + B"], ["Imported", [null, null], "Imported"],
  [undefined, ["A", "B"], "A + B"], ["", [], ""],
])("the full name of %s holding %j is %s", (test_name, layout_names, expected) => {
  expect(fullExamName(t, { test_name, layout_names })).toBe(expected)
})

test("imported names are translated, and a name staff typed is not", () => {
  expect(fullExamName(t, { test_name: "softoptic.visit.exam", layout_names: [null, "ראייה ירודה"] })).toBe("בדיקה + ראייה ירודה")
  expect(fullExamName(t, { test_name: "התאמת עדשות מגע", type: "contact_fit" })).toBe("התאמה וביקורת")
  expect(fullExamName(t, { test_name: "התאמת עדשות מגע", type: "exam" })).toBe("התאמת עדשות מגע")
  expect(trashedExamLabel(t, "OptiTech Glasses Exam + ראייה ירודה")).toBe("בדיקת משקפיים + ראייה ירודה")
  expect(trashedExamLabel(t, "לפני ניתוח (משקפיים + עדשות)")).toBe("לפני ניתוח (משקפיים + עדשות)")
})

test("typing an imported exam's shown name back stores the import's own name", () => {
  const exam = { test_name: "OptiTech vision" }
  expect(examNameToStore(t, "תפקודי ראייה", exam)).toBe("OptiTech vision")
  expect(examNameToStore(t, "לפני ניתוח", exam)).toBe("לפני ניתוח")
})

test("a renamed OptiTech exam keeps its cards", () => {
  expect(optitechExamKind({ test_name: "לפני ניתוח", source_test_name: "OptiTech vision" })).toBe("vision")
  expect(optitechExamKind({ test_name: "לפני ניתוח" })).toBeNull()
})

const exams = [
  { id: 1, client_id: 7, exam_date: "2026-11-11", type: "exam" as const, test_name: "משקפיים", layout_names: ["משקפיים", "עדשות מגע", "ראייה ירודה"] },
  { id: 2, client_id: 7, exam_date: "2026-11-10", type: "exam" as const, test_name: "לפני ניתוח", layout_names: ["משקפיים"] },
  { id: 3, client_id: 7, exam_date: "2026-11-09", type: "exam" as const, test_name: "ישנה" },
]
const table = () => render(<QueryClientProvider client={new QueryClient()}>
  <ExamsTable data={exams} clientId={7} loading={false} onExamDeleted={() => {}} onExamDeleteFailed={() => {}} />
</QueryClientProvider>)
const bodyRows = () => screen.getAllByRole("row").slice(1)

test("a row shows the main name with a badge, and the badge gives every name on keyboard focus", async () => {
  table()
  const badge = await screen.findByRole("note")
  expect(badge).toHaveAccessibleName("משקפיים + עדשות מגע + ראייה ירודה")
  expect(badge).toHaveTextContent("עדשות מגע+1")
  expect(within(bodyRows()[1]).queryByRole("note")).toBeNull()
  expect(within(bodyRows()[2]).getByText("ישנה")).toBeInTheDocument()
  badge.focus()
  const tooltip = await screen.findByRole("tooltip")
  for (const name of exams[0].layout_names!) expect(tooltip).toHaveTextContent(name)
})

test.each([["עדשות", 1], ["ניתוח", 1], ["משקפיים", 1], ["אין כזה", 0]])("the client's table finds %s", async (query, count) => {
  table()
  await screen.findByRole("note")
  await userEvent.type(screen.getByPlaceholderText(i18n.t("examList.search")), String(query))
  await waitFor(() => expect(screen.queryAllByRole("button", { name: i18n.t("examPrescriptionPrint.button") })).toHaveLength(Number(count)))
})

test("the type filter finds a renamed exam by its own name and by its layout", async () => {
  table()
  await userEvent.click(await screen.findByRole("button", { name: i18n.t("columnFilters.filterColumn", { column: i18n.t("examList.kind") }) }))
  await userEvent.click(await screen.findByRole("checkbox", { name: "משקפיים" }))
  await waitFor(() => expect(screen.queryByText("ישנה", { selector: "td *" })).toBeNull())
  expect(screen.getByText("לפני ניתוח", { selector: "td *" })).toBeInTheDocument()
  await userEvent.click(screen.getByRole("checkbox", { name: "משקפיים" }))
  await userEvent.click(screen.getByRole("checkbox", { name: "לפני ניתוח" }))
  await waitFor(() => expect(screen.queryByRole("note")).toBeNull())
  expect(screen.getByText("לפני ניתוח", { selector: "td *" })).toBeInTheDocument()
})

function Header({ exam, onName }: { exam: any; onName?: (name: string) => void }) {
  const [isEditing, setIsEditing] = React.useState(false)
  const [formData, setFormData] = React.useState<any>(exam)
  React.useEffect(() => {
    const edit = () => setIsEditing(true)
    window.addEventListener("prysm:scan-edit-exam", edit)
    return () => window.removeEventListener("prysm:scan-edit-exam", edit)
  }, [])
  const change = (value: string, name: string) => { onName?.(value); setFormData((prev: any) => ({ ...prev, [name]: value })) }
  return <div data-header-scroll-row="" style={{ columnGap: 0, paddingLeft: 0, paddingRight: 0 }}><ExamBreadcrumbFields detailProps={{ exam, formData, isEditing, setFormData, handleInputChange: () => {}, handleSelectChange: change } as any} /></div>
}
const header = (exam: any, onName?: (name: string) => void) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <Header exam={{ type: "exam", exam_date: "2026-11-11", ...exam }} onName={onName} />
  </QueryClientProvider>,
)
const pencil = () => screen.getByRole("button", { name: i18n.t("examList.rename") })
const nameField = () => screen.getByRole("combobox", { name: i18n.t("examName"), hidden: true })
const choices = () => screen.queryAllByRole("option").map((option) => option.textContent)
const type = (text: string) => fireEvent.change(document.querySelector("[cmdk-input]")!, { target: { value: text } })

test("the pencil opens the clinic's names, and choosing one gives it to the exam", async () => {
  const onName = vi.fn()
  header({ test_name: "ישנה" }, onName)
  expect(screen.getByRole("textbox", { name: i18n.t("examName") })).toBeDisabled()
  await userEvent.click(pencil())
  await waitFor(() => expect(choices()).toEqual(["ישנה", "ביקורת", "משקפיים"]))
  expect(onName).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole("option", { name: "ביקורת" }))
  expect(onName).toHaveBeenCalledTimes(1)
  expect(onName).toHaveBeenCalledWith("ביקורת")
  expect(nameField()).toHaveTextContent("ביקורת")
  expect(lookups.create).not.toHaveBeenCalled()
  // The name it was loaded with can still be taken back.
  await userEvent.click(nameField())
  await waitFor(() => expect(choices()).toEqual(["ביקורת", "ישנה", "משקפיים"]))
})

test("a typed name goes to the exam at once and is added to the list", async () => {
  const onName = vi.fn()
  header({ test_name: "ישנה" }, onName)
  await userEvent.click(pencil())
  await waitFor(() => expect(choices()).toHaveLength(3))
  for (const text of ["ל", "לפ", "  לפני ניתוח "]) type(text)
  await waitFor(() => expect(choices()).toEqual([i18n.t("examList.names.add", { name: "לפני ניתוח" })]))
  fireEvent.keyDown(document.querySelector("[cmdk-input]")!, { key: "Enter" })
  expect(onName).toHaveBeenCalledWith("לפני ניתוח")
  await waitFor(() => expect(lookups.create).toHaveBeenCalledWith({ clinic_id: 1, name: "לפני ניתוח" }))
  expect(nameField()).toHaveTextContent("לפני ניתוח")
})

test("the exam keeps the typed name when the list refuses it or cannot be read", async () => {
  lookups.all.mockRejectedValue(new Error("offline"))
  lookups.create.mockResolvedValue(null)
  const onName = vi.fn()
  header({ test_name: "ישנה" }, onName)
  await userEvent.click(pencil())
  await waitFor(() => expect(choices()).toEqual(["ישנה"]))
  type("חדש")
  await userEvent.click(await screen.findByRole("option", { name: i18n.t("examList.names.add", { name: "חדש" }) }))
  expect(nameField()).toHaveTextContent("חדש")
  expect(onName).toHaveBeenCalledWith("חדש")
})

test("a name already in the list is not offered again, and an imported name is never stored translated", async () => {
  const onName = vi.fn()
  header({ test_name: "OptiTech vision" }, onName)
  await userEvent.click(pencil())
  await waitFor(() => expect(choices()).toEqual(["תפקודי ראייה", "ביקורת", "משקפיים"]))
  type(" ביקורת ")
  await waitFor(() => expect(choices()).toEqual(["ביקורת"]))
  await userEvent.click(screen.getByRole("option"))
  await userEvent.click(nameField())
  await userEvent.click(await screen.findByRole("option", { name: "תפקודי ראייה" }))
  expect(onName.mock.calls).toEqual([["ביקורת"], ["OptiTech vision"]])
})

test.each([[170, true], [140, false]])("a header %ipx wide moves the name into the menu, with a pencil beside it: %s", async (width, beside) => {
  // Only the header row, the menu button and the date as text have a size here; the name never fits.
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const measured = this.parentElement?.getAttribute("aria-hidden") === "true"
    return { width: measured ? (this.classList.contains("w-8") ? 32 : this.classList.contains("tabular-nums") ? 100 : 300) : this.getAttribute("aria-hidden") === "true" ? 500 : 0 } as DOMRect
  })
  const row = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(Number(width))
  try {
    header({ test_name: "ישנה" })
    expect(screen.queryByRole("textbox", { name: i18n.t("examName") })).toBeNull()
    expect(screen.queryAllByRole("button", { name: i18n.t("examList.rename") })).toHaveLength(beside ? 1 : 0)
    if (!beside) await userEvent.click(screen.getByRole("button", { name: i18n.t("examDetails") }))
    await userEvent.click(pencil())
    await waitFor(() => expect(choices()).toEqual(["ישנה", "ביקורת", "משקפיים"]))
  } finally {
    rect.mockRestore()
    row.mockRestore()
  }
})

test("the exam details card offers the same names", async () => {
  const change = vi.fn()
  const exam = { test_name: "ישנה", type: "exam", exam_date: "2026-11-11" }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ExamDetailsCard mode="detail" detailProps={{ exam, formData: exam, isEditing: true, setFormData: vi.fn(), handleInputChange: vi.fn(), handleSelectChange: change } as any} />
    </QueryClientProvider>,
  )
  await userEvent.click(nameField())
  await userEvent.click(await screen.findByRole("option", { name: "ביקורת" }))
  expect(change).toHaveBeenCalledWith("ביקורת", "test_name")
})

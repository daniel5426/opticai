import React from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, test, vi } from "vitest"
import AllExamsPage from "@/pages/AllExamsPage"
import { ExamsTable } from "@/components/exams-table"
import i18n from "@/localization/i18n"

const mocks = vi.hoisted(() => ({
  getExamTestNames: vi.fn(),
  getRecordClinics: vi.fn(),
  getPaginatedEnrichedExams: vi.fn(),
  navigate: vi.fn(),
  search: { page: 1, q: "", testName: "all", sort: "", filters: "" },
}))

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => mocks.navigate,
  useSearch: () => mocks.search,
}))
vi.mock("@/contexts/UserContext", () => {
  const currentClinic = { id: 1, company_id: 1, name: "מודיעין עילית" }
  const currentUser = { id: 1, company_id: 1 }
  return { useUser: () => ({ currentClinic, currentUser }) }
})
vi.mock("@/components/site-header", () => ({ SiteHeader: () => null }))
vi.mock("@/components/ClientSelectModal", () => ({ ClientSelectModal: () => null }))
vi.mock("@/lib/api-client", () => ({ apiClient: mocks }))
vi.mock("@/lib/db/exam-layouts-db", () => ({
  getAllExamLayouts: async () => [{ id: 1, name: "First clinic's layout" }],
}))
vi.mock("@/lib/db/exams-db", () => ({ getPaginatedEnrichedExams: mocks.getPaginatedEnrichedExams }))

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
Element.prototype.hasPointerCapture = () => false
Element.prototype.scrollIntoView = vi.fn()

afterEach(cleanup)

test("the exam type options clear when the selected clinic's request fails", async () => {
  await i18n.changeLanguage("en")
  mocks.getRecordClinics.mockResolvedValue({ data: [{ id: 2, name: "Second clinic" }] })
  mocks.getExamTestNames.mockImplementation(async (_type, clinicId) =>
    clinicId === 1 ? { data: ["First clinic's exam", "An exam off the first page"] } : { error: "Unavailable" },
  )
  mocks.getPaginatedEnrichedExams.mockImplementation(async (_type, clinicId) => {
    if (clinicId === 2) throw new Error("Unavailable")
    return { items: [{ id: 1, exam_date: "2026-11-11", test_name: "First clinic's exam" }], hasMore: false, total: 1 }
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const { rerender } = render(<QueryClientProvider client={client}><AllExamsPage /></QueryClientProvider>)

  const examFilter = i18n.t("columnFilters.filterColumn", { column: i18n.t("examList.kind") })
  const openExamFilter = async () => userEvent.click(await screen.findByRole("button", { name: examFilter }))
  await openExamFilter()
  expect(await screen.findByRole("checkbox", { name: "First clinic's exam" })).toBeInTheDocument()
  expect(screen.getByRole("checkbox", { name: "An exam off the first page" })).toBeInTheDocument()
  await userEvent.keyboard("{Escape}")

  const clinicFilter = i18n.t("columnFilters.filterColumn", { column: i18n.t("companyClients.clinic") })
  await userEvent.click(screen.getByRole("button", { name: clinicFilter }))
  const initialSearch = mocks.search
  const applyNavigation = () => {
    mocks.search = { ...initialSearch, ...mocks.navigate.mock.lastCall?.[0].search }
    rerender(<QueryClientProvider client={client}><AllExamsPage /></QueryClientProvider>)
  }
  try {
    await userEvent.click(await screen.findByRole("checkbox", { name: "Second clinic" }))
    applyNavigation()
    await userEvent.click(screen.getByRole("checkbox", { name: "מודיעין עילית" }))
    applyNavigation()
    await waitFor(() => expect(client.getQueryState(["exam-test-names", 1, 1, 2])?.status).toBe("error"))
    await userEvent.keyboard("{Escape}")
    await openExamFilter()
    expect(await screen.findByText(i18n.t("columnFilters.noOptions"))).toBeInTheDocument()
    expect(screen.queryByRole("checkbox", { name: "First clinic's exam" })).toBeNull()
    expect(screen.queryByRole("checkbox", { name: "First clinic's layout" })).toBeNull()
  } finally {
    mocks.search = initialSearch
  }
})

test("branch checkboxes show the default clinic and preserve all, none, and multi-clinic selections", async () => {
  await i18n.changeLanguage("he")
  mocks.navigate.mockClear()
  mocks.getRecordClinics.mockResolvedValue({ data: [
    { id: 1, name: "מודיעין עילית" },
    { id: 2, name: "קרית מלאכי" },
  ] })
  const exams = [
    { id: 1, clinic_id: 1, exam_date: "2026-11-11", test_name: "First branch exam" },
    { id: 2, clinic_id: 2, exam_date: "2026-11-11", test_name: "Second branch exam" },
  ]
  mocks.getExamTestNames.mockImplementation(async (_type, clinicId) =>
    ({ data: exams.filter(exam => clinicId == null || clinicId === exam.clinic_id).map(exam => exam.test_name) }),
  )
  mocks.getPaginatedEnrichedExams.mockImplementation(async (_type, clinicId, options) => {
    const branches = JSON.parse(options.columnFilters || "{}").clinic
    const items = exams.filter(exam =>
      (clinicId == null || clinicId === exam.clinic_id) && (!Array.isArray(branches) || branches.includes(String(exam.clinic_id))),
    )
    return { items, total: items.length, hasMore: false }
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = <QueryClientProvider client={client}><AllExamsPage /></QueryClientProvider>
  const { rerender } = render(view)
  const initialSearch = mocks.search
  const applyNavigation = () => {
    mocks.search = { ...initialSearch, ...mocks.navigate.mock.lastCall?.[0].search }
    rerender(<QueryClientProvider client={client}><AllExamsPage /></QueryClientProvider>)
  }
  try {
    expect(await screen.findByRole("cell", { name: "First branch exam" })).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: i18n.t("columnFilters.filterColumn", { column: i18n.t("companyClients.clinic") }) }))
    expect(screen.queryByRole("combobox", { name: i18n.t("companyClients.clinicFilter") })).toBeNull()
    const current = await screen.findByRole("checkbox", { name: "מודיעין עילית" })
    const other = screen.getByRole("checkbox", { name: "קרית מלאכי" })
    const all = screen.getByRole("checkbox", { name: i18n.t("companyClients.allClinics") })
    expect(current).toBeChecked()
    expect(other).not.toBeChecked()

    await userEvent.click(other)
    applyNavigation()
    expect(await screen.findByRole("cell", { name: "Second branch exam" })).toBeInTheDocument()
    expect(screen.getByRole("cell", { name: "First branch exam" })).toBeInTheDocument()

    await userEvent.click(current)
    applyNavigation()
    await waitFor(() => expect(screen.queryByRole("cell", { name: "First branch exam" })).toBeNull())
    expect(other).toBeChecked()

    await userEvent.click(all)
    applyNavigation()
    expect(await screen.findByRole("cell", { name: "First branch exam" })).toBeInTheDocument()
    expect(screen.getByRole("cell", { name: "Second branch exam" })).toBeInTheDocument()
    expect(all).toBeChecked()

    await userEvent.click(all)
    applyNavigation()
    await waitFor(() => expect(screen.queryByRole("cell", { name: "First branch exam" })).toBeNull())
    expect(current).not.toBeChecked()
    expect(other).not.toBeChecked()
    expect(all).not.toBeChecked()
  } finally {
    mocks.search = initialSearch
  }
})

test.each(["client", "all"])("finds a fitting by its displayed name in the %s exam list", async (list) => {
  await i18n.changeLanguage("he")
  const fittingName = "softoptic.visit.fitting"
  const otherExams = Array.from({ length: 9 }, (_, i) => ({ id: i + 2, exam_date: "2026-11-11", test_name: `Exam ${i}` }))
  const fitting = { id: 1, exam_date: "2009-08-17", test_name: fittingName }
  mocks.getRecordClinics.mockResolvedValue({ data: [] })
  mocks.getExamTestNames.mockResolvedValue({ data: [fittingName, ...otherExams.map((exam) => exam.test_name)] })
  mocks.getPaginatedEnrichedExams.mockResolvedValue({ items: otherExams, hasMore: true, total: 10 })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}>
    {list === "all" ? <AllExamsPage /> : <ExamsTable data={[fitting, ...otherExams]} clientId={1} loading={false} onExamDeleted={() => {}} onExamDeleteFailed={() => {}} />}
  </QueryClientProvider>)

  const examFilter = i18n.t("columnFilters.filterColumn", { column: i18n.t("examList.kind") })
  const label = i18n.t(fittingName)
  await userEvent.click(await screen.findByRole("button", { name: examFilter }))
  await userEvent.type(await screen.findByPlaceholderText(i18n.t("columnFilters.searchOptions")), label)
  await userEvent.click(screen.getByRole("checkbox", { name: label }))

  if (list === "all") {
    expect(mocks.navigate).toHaveBeenCalledWith(expect.objectContaining({
      search: expect.objectContaining({ filters: JSON.stringify({ test_name: [fittingName] }) }),
    }))
  } else {
    expect(screen.getByRole("cell", { name: label })).toBeInTheDocument()
    expect(screen.queryByRole("cell", { name: "Exam 0" })).not.toBeInTheDocument()
  }
})

test.each(["client", "all"])("finds a fitting by its displayed name in the %s exam list", async (list) => {
  await i18n.changeLanguage("he")
  const fittingName = "softoptic.visit.fitting"
  const otherExams = Array.from({ length: 9 }, (_, i) => ({ id: i + 2, exam_date: "2026-11-11", test_name: `Exam ${i}` }))
  const fitting = { id: 1, exam_date: "2009-08-17", test_name: fittingName }
  mocks.getRecordClinics.mockResolvedValue({ data: [] })
  mocks.getExamTestNames.mockResolvedValue({ data: [fittingName, ...otherExams.map((exam) => exam.test_name)] })
  mocks.getPaginatedEnrichedExams.mockResolvedValue({ items: otherExams, hasMore: true, total: 10 })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}>
    {list === "all" ? <AllExamsPage /> : <ExamsTable data={[fitting, ...otherExams]} clientId={1} loading={false} onExamDeleted={() => {}} onExamDeleteFailed={() => {}} />}
  </QueryClientProvider>)

  const examFilter = i18n.t("columnFilters.filterColumn", { column: i18n.t("examList.kind") })
  const label = i18n.t(fittingName)
  await userEvent.click(await screen.findByRole("button", { name: examFilter }))
  await userEvent.type(await screen.findByPlaceholderText(i18n.t("columnFilters.searchOptions")), label)
  await userEvent.click(screen.getByRole("checkbox", { name: label }))

  if (list === "all") {
    expect(mocks.navigate).toHaveBeenCalledWith(expect.objectContaining({
      search: expect.objectContaining({ filters: JSON.stringify({ test_name: [fittingName] }) }),
    }))
  } else {
    expect(screen.getByRole("cell", { name: label })).toBeInTheDocument()
    expect(screen.queryByRole("cell", { name: "Exam 0" })).not.toBeInTheDocument()
  }
})

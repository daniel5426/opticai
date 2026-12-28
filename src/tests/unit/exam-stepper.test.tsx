import React from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { ExamStepper } from "@/components/exam/ExamStepper"
import { examNeighbors } from "@/lib/exam-neighbors"
import i18n from "@/localization/i18n"

const db = vi.hoisted(() => ({ exams: vi.fn(), page: vi.fn() }))
vi.mock("@/lib/db/exams-db", () => ({
  getExamsByClientId: db.exams,
  getExamPageData: db.page,
  examPageDataQueryKey: (id: number) => ["exam-page-data", id],
}))
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })

const EXAMS = [
  { id: 4, exam_date: "2026-05-01" }, { id: 7, exam_date: "2026-05-01" }, { id: 9, exam_date: "2025-01-02" }, { id: 2, exam_date: null },
] as any[]
beforeEach(async () => {
  await i18n.changeLanguage("he")
  db.exams.mockReset().mockResolvedValue(EXAMS)
  db.page.mockReset().mockResolvedValue({})
})
afterEach(cleanup)

const show = (examId: number | undefined, onOpen = vi.fn()) => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ExamStepper clientId={5} examId={examId} onOpenExam={onOpen}>01/05/2026</ExamStepper>
    </QueryClientProvider>,
  )
  return onOpen
}
const older = () => document.querySelector<HTMLElement>("[data-step=older]")!
const newer = () => document.querySelector<HTMLElement>("[data-step=newer]")!

test("exams of one day keep one order both ways, whatever order the list came in", () => {
  const walk = (exams: any[]) => {
    const ids: number[] = []
    for (let id = examNeighbors(exams, undefined)!.older?.id; id; id = examNeighbors(exams, id)!.older?.id) ids.push(id)
    return ids
  }
  expect(walk(EXAMS)).toEqual([7, 4, 9, 2])
  expect(walk([...EXAMS].reverse())).toEqual([7, 4, 9, 2])
  expect(examNeighbors(EXAMS, 4)).toMatchObject({ older: { id: 9 }, newer: { id: 7 } })
  expect(examNeighbors([EXAMS[0]], 4)).toBeNull()
  expect(examNeighbors([], undefined)).toBeNull()
})

test("the arrows open the neighbours, name their dates and load them ahead", async () => {
  const onOpen = show(4)
  expect(await screen.findByRole("button", { name: "לבדיקה הקודמת · 02/01/2025" })).toBe(older())
  expect(newer()).toHaveAccessibleName("לבדיקה הבאה · 01/05/2026")
  await waitFor(() => expect(db.page.mock.calls.flat().sort()).toEqual([7, 9]))
  await userEvent.click(older())
  await userEvent.click(newer())
  expect(onOpen.mock.calls).toEqual([[9], [7]])
})

test("the last exam says so and leads nowhere", async () => {
  const onOpen = show(7)
  await waitFor(() => expect(newer()).toHaveAccessibleName("זו הבדיקה האחרונה של הלקוח"))
  expect(newer()).toHaveAttribute("aria-disabled", "true")
  await userEvent.click(newer())
  expect(onOpen).not.toHaveBeenCalled()
})

test("an unsaved exam steps back to the latest one, and a lone exam shows no arrows", async () => {
  const onOpen = show(undefined)
  await waitFor(() => expect(older()).toHaveAccessibleName("לבדיקה הקודמת · 01/05/2026"))
  await userEvent.click(older())
  expect(onOpen).toHaveBeenCalledWith(7)
  cleanup()
  db.exams.mockResolvedValue([EXAMS[0]])
  show(4)
  await waitFor(() => expect(db.exams).toHaveBeenCalledTimes(2))
  expect(older()).toBeNull()
})

test("an arrow pressed from the keyboard keeps the focus on the next exam's page", async () => {
  show(4)
  await waitFor(() => expect(older()).not.toBeNull())
  older().focus()
  await userEvent.keyboard("{Enter}")
  cleanup()
  show(9)
  await waitFor(() => expect(older()).toHaveFocus())
  // The header can mount again while the page opens.
  cleanup()
  show(9)
  await waitFor(() => expect(older()).toHaveFocus())
})

test("Hebrew points to older exams on the right, English on the left", async () => {
  show(4)
  await waitFor(() => expect(older().querySelector("svg")).toHaveClass("lucide-chevron-right"))
  cleanup()
  await i18n.changeLanguage("en")
  show(4)
  await waitFor(() => expect(older().querySelector("svg")).toHaveClass("lucide-chevron-left"))
})

const showDate = (examId: number | undefined, onOpen = vi.fn()) => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ExamStepper clientId={5} examId={examId} onOpenExam={onOpen} dateIsText><span>date</span></ExamStepper>
    </QueryClientProvider>,
  )
  return onOpen
}

test("pressing the date lists every exam, newest first by year, and opens the chosen one", async () => {
  const onOpen = showDate(4)
  await userEvent.click(await screen.findByRole("button", { name: "date" }))
  const list = screen.getByRole("list")
  expect(Array.from(list.children, (row) => row.querySelector("[dir=ltr]")?.textContent ?? row.textContent))
    .toEqual(["2026", "01/05/2026", "01/05/2026", "2025", "02/01/2025", "—", "—"])
  const current = list.querySelector<HTMLElement>("[aria-current]")!
  expect(current).toHaveFocus()
  expect(current).toHaveTextContent("מוצגת עכשיו")
  await userEvent.click(screen.getByRole("button", { name: "02/01/2025" }))
  expect(onOpen.mock.calls).toEqual([[9]])
  expect(screen.queryByRole("list")).toBeNull()
})

test("pressing the exam on screen only closes the list", async () => {
  const onOpen = showDate(4)
  await userEvent.click(await screen.findByRole("button", { name: "date" }))
  await userEvent.click(screen.getByRole("list").querySelector("[aria-current]")!)
  expect(onOpen).not.toHaveBeenCalled()
  expect(screen.queryByRole("list")).toBeNull()
})

test("the eye previews an exam without opening it, and closing goes back to the list", async () => {
  const onOpen = showDate(4)
  await userEvent.click(await screen.findByRole("button", { name: "date" }))
  expect(screen.getAllByRole("button", { name: /צפייה מהירה/ })).toHaveLength(3)
  await userEvent.click(screen.getByRole("button", { name: /צפייה מהירה · 02\/01\/2025/ }))
  expect(screen.getByRole("dialog", { name: "פרטי בדיקה" })).toBeInTheDocument()
  expect(onOpen).not.toHaveBeenCalled()
  await userEvent.keyboard("{Escape}")
  expect(await screen.findByRole("list")).toBeInTheDocument()
  await userEvent.click(screen.getByRole("button", { name: /צפייה מהירה · 02\/01\/2025/ }))
  await userEvent.click(screen.getByRole("button", { name: "מעבר לבדיקה" }))
  expect(onOpen.mock.calls).toEqual([[9]])
})

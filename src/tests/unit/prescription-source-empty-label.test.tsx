import React from "react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import i18n from "@/localization/i18n"

const db = vi.hoisted(() => ({ orders: [] as any[], exams: [] as any[], pages: {} as Record<number, any> }))
vi.mock("@/lib/db/orders-db", () => ({ getOrdersByClientId: async () => db.orders }))
vi.mock("@/lib/db/exams-db", () => ({ getExamsByClientId: async () => db.exams, getExamPageData: async (id: number) => db.pages[id] }))
import { PrescriptionSourceModal, rowHasNoPrescription } from "@/components/exam/PrescriptionSourceModal"
import { isEmptyPrescription, loadExamPrescriptions, prescriptionAsOrder } from "@/lib/prescription-sources"

afterEach(cleanup)

beforeEach(() => {
  db.orders = [
    { id: 1, order_date: "2026-01-01", order_data: { "final-prescription": { r_sph: -1.25 } } },
    { id: 2, order_date: "2026-02-01", order_data: { "final-prescription": { r_pd_far: 31 } } },
  ]
  db.exams = [{ id: 10, exam_date: "2026-05-01" }, { id: 9, exam_date: "2026-04-01" }, { id: 8, exam_date: "2026-03-01" }]
  db.pages = {
    10: { instances: [{ exam_data: { "final-prescription-a": { layout_instance_id: 1, r_va: "6/6" } } }] },
    9: { instances: [{ exam_data: { "final-prescription-c": { r_sph: -2, l_sph: -1.5 } } }] },
    8: { instances: [{ exam_data: { "objective-b": { r_sph: 1 } } }] },
  }
})

test("a prescription is empty without Sph, Cyl, Ax, ADD or Prism on either eye", () => {
  expect(isEmptyPrescription({}, "glasses")).toBe(true)
  expect(isEmptyPrescription({ r_pd_far: 31, r_va: "6/6", r_sph: "" }, "glasses")).toBe(true)
  for (const field of ["r_sph", "l_cyl", "r_ax", "l_ad", "r_pris"]) expect(isEmptyPrescription({ [field]: 0 }, "glasses")).toBe(false)
  expect(isEmptyPrescription({ r_bc: 8.6 }, "contact")).toBe(false)
})

test("an exam addition counts as a prescription to take", () => {
  const source = prescriptionAsOrder({}, "glasses")
  expect(rowHasNoPrescription("glasses", source)).toBe(true)
  expect(rowHasNoPrescription("glasses", source, { read: { r_ad: 2 } } as any)).toBe(false)
})

test("exams whose prescription card is empty are listed only when asked for", async () => {
  expect((await loadExamPrescriptions(5, "glasses")).map((row) => row.exam.id)).toEqual([9])
  expect((await loadExamPrescriptions(5, "glasses", { includeEmpty: true })).map((row) => row.exam.id)).toEqual([10, 9])
})

async function openExamsTab() {
  const tab = await screen.findByRole("tab", { name: new RegExp(i18n.t("prescriptionSourceExamsTab")) })
  fireEvent.mouseDown(tab)
  fireEvent.click(tab)
}

for (const [language, orderLabel, examLabel] of [
  ["he", "אין מרשם בהזמנה", "אין מרשם בבדיקה"],
  ["en", "No prescription in order", "No prescription in exam"],
  ["fr", "Aucune prescription dans la commande", "Aucune prescription dans l’examen"],
]) {
  test(`only empty rows are labelled (${language})`, async () => {
    const onSelect = vi.fn()
    await i18n.changeLanguage(language)
    render(<PrescriptionSourceModal isOpen onClose={() => {}} clientId={5} kind="glasses" onSelect={onSelect} />)
    expect(await screen.findAllByText(orderLabel)).toHaveLength(1)
    expect(screen.getByText("R −1.25")).toBeTruthy()
    expect(screen.queryByText(examLabel)).toBeNull()

    // The empty row stays selectable.
    fireEvent.click(screen.getByText(orderLabel).closest("button")!)
    expect(onSelect).toHaveBeenCalledTimes(1)

    await openExamsTab()
    expect(await screen.findAllByText(examLabel)).toHaveLength(1)
    expect(screen.getByText("R −2.00 · L −1.50")).toBeTruthy()
    expect(screen.queryByText(orderLabel)).toBeNull()
  })
}

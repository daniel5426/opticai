import React from "react"
import { afterEach, expect, test, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import i18n from "@/localization/i18n"

const db = vi.hoisted(() => ({ pages: {} as Record<number, any> }))
vi.mock("@/lib/db/orders-db", () => ({ getOrdersByClientId: async () => [] }))
vi.mock("@/lib/db/exams-db", () => ({
  getExamsByClientId: async () => [{ id: 9, exam_date: "2026-09-02", test_name: "OptiTech Glasses Exam" }],
  getExamPageData: async (id: number) => db.pages[id],
}))
import { PrescriptionSourceModal } from "@/components/exam/PrescriptionSourceModal"

afterEach(cleanup)

const page = (addition: Record<string, number>) => ({
  instances: [{
    exam_data: {
      "final-prescription": { r_sph: -5.25, l_sph: -4.25, r_ad: 1.75, l_ad: 1.75 },
      addition,
      "optitech-prescription-a": { source_section: "lens-specification", RoleId: "מולטיפוקל" },
    },
  }],
})

async function openExams() {
  await i18n.changeLanguage("he")
  const onSelect = vi.fn()
  render(<PrescriptionSourceModal isOpen onClose={() => {}} clientId={5} kind="glasses" onSelect={onSelect} />)
  const tab = await screen.findByRole("tab", { name: new RegExp(i18n.t("prescriptionSourceExamsTab")) })
  fireEvent.mouseDown(tab)
  fireEvent.click(tab)
  return { onSelect, row: await screen.findByRole("button", { name: /מולטיפוקל \/ קרוב/ }) }
}

test("a row with ADD for several glasses asks which to take before filling", async () => {
  db.pages[9] = page({ r_read: 1.75, l_read: 1.75, r_mul: 2, l_mul: 2 })
  const { onSelect, row } = await openExams()
  fireEvent.click(row)
  expect(onSelect).not.toHaveBeenCalled()
  const group = screen.getByRole("group", { name: i18n.t("prescriptionSourceAdditionTitle") })
  fireEvent.click(group.querySelectorAll("button")[1]) // מולטיפוקל
  const filled = onSelect.mock.calls[0][0].order_data["final-prescription"]
  expect(filled).toMatchObject({ add_type: "mul", r_ad: 2, l_ad: 2 })
})

test("a row with one ADD fills straight away", async () => {
  db.pages[9] = page({ r_mul: 2, l_mul: 2 })
  await i18n.changeLanguage("he")
  const onSelect = vi.fn()
  render(<PrescriptionSourceModal isOpen onClose={() => {}} clientId={5} kind="glasses" onSelect={onSelect} />)
  const tab = await screen.findByRole("tab", { name: new RegExp(i18n.t("prescriptionSourceExamsTab")) })
  fireEvent.mouseDown(tab)
  fireEvent.click(tab)
  fireEvent.click(await screen.findByRole("button", { name: /בדיקת משקפיים · מולטיפוקל/ }))
  await waitFor(() => expect(onSelect).toHaveBeenCalled())
  expect(onSelect.mock.calls[0][0].order_data["final-prescription"]).toMatchObject({ add_type: "mul", r_ad: 2 })
})

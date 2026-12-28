import React from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { OldRefractionStepper } from "@/components/exam/OldRefractionStepper"
import { RefractionTabsHeader } from "@/components/exam/shared/RefractionTabsHeader"
import { diffExamDraft, mergeExamChanges } from "@/lib/exam-draft"
import { ensureTabsMetadataForRows, getTabsForCard } from "@/lib/exam-ui-metadata"
import { examComponentRegistry } from "@/lib/exam-component-registry"
import { fillOldRefractionTab, hasTypedOldRefraction, loadOldPrescriptions, oldRefractionFill, oldRefractionFromOrder, oldRefractionSourceDate } from "@/lib/old-refraction-source"
import i18n from "@/localization/i18n"

const { orders, exams, page } = vi.hoisted(() => ({ orders: vi.fn(), exams: vi.fn(), page: vi.fn() }))
vi.mock("@/lib/db/orders-db", () => ({ getOrdersByClientId: orders }))
vi.mock("@/lib/db/exams-db", () => ({ getExamsByClientId: exams, getExamPageData: page }))
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })

const order = (id: number, date: string, prescription: Record<string, unknown>) => ({ id, order_date: date, order_data: { "final-prescription": prescription } }) as any
const pages: Record<number, any> = {
  5: { "final-prescription": { r_sph: -3, r_cyl: -0.5 }, addition: { r_read: 1.5, l_read: 1.75 } },
  6: { "final-prescription": { r_sph: -2.5 } },
  8: { "final-prescription": { r_sph: -9 } },
}
beforeEach(async () => {
  await i18n.changeLanguage("he")
  orders.mockResolvedValue([order(1, "2024-03-01", { r_sph: -2, add_type: "mul", r_ad: 2 }), order(2, "2025-06-01", { r_sph: "-2.50", add_type: "far" }), order(3, "2026-01-01", { r_sph: -8 })])
  exams.mockResolvedValue([{ id: 8, exam_date: "2026-02-01" }, { id: 7, exam_date: "2026-01-01" }, { id: 6, exam_date: "2025-06-01" }, { id: 5, exam_date: "2025-01-01" }])
  page.mockImplementation(async (id: number) => ({ instances: [{ exam_data: pages[id] || {} }] }))
})
afterEach(cleanup)

const KEY = "old-refraction-c1-t1"
const rows = [{ id: "r", cards: [{ id: "c1", type: "old-refraction" }] }] as any
const empty = () => ensureTabsMetadataForRows({ [KEY]: { card_id: "c1", card_instance_id: "t1", tab_index: 0, layout_instance_id: 1 } }, rows).examData

test("the history holds only what came before the exam, newest first, and one stop for an exam with its order", async () => {
  const entries = await loadOldPrescriptions(1, { id: 7, date: "2026-01-01" })
  expect(entries.map(({ key, date, fill }) => [key, date, fill.r_glasses_type])).toEqual([
    ["order-2", "2025-06-01", "רחוק"], ["exam-5", "2025-01-01", "קרוב"], ["order-1", "2024-03-01", "מולטיפוקל"],
  ])
  expect(entries[1].fill).toMatchObject({ r_sph: "-3", r_ad: "1.5", l_ad: "1.75" })
  // An exam still unsaved comes after the others of its day.
  expect((await loadOldPrescriptions(1, { date: "2026-01-01" }))[0].key).toBe("order-3")
})

test("a fill brings values, type and date together, and they survive saving", () => {
  const fill = oldRefractionFill(order(1, "", { r_sph: -2, add_type: "mul", r_ad: 2 }))!
  const data = fillOldRefractionTab(empty(), "c1", "t1", fill, { key: "order-1", date: "2024-03-01T00:00:00" })
  const stored = JSON.parse(JSON.stringify(examComponentRegistry.prepareData(1, data)))
  const loaded = ensureTabsMetadataForRows(stored, rows).examData
  expect(getTabsForCard(loaded, "old-refraction", "c1")).toEqual([{ id: "t1", index: 0, type: "מולטיפוקל" }])
  expect(loaded[KEY]).toMatchObject({ r_sph: "-2", r_ad: "2", r_glasses_type: "מולטיפוקל", l_glasses_type: "מולטיפוקל" })
  expect(oldRefractionSourceDate(loaded[KEY])).toBe("2024-03-01")
})

test("a type from the clinic's own list is carried as written, and an unnamed type is not called distance", () => {
  expect(oldRefractionFill(order(1, "", { r_sph: -2, add_type: "מייסייט" }))!.r_glasses_type).toBe("מייסייט")
  const data = fillOldRefractionTab(empty(), "c1", "t1", oldRefractionFill(order(1, "", { r_sph: -2 }))!, { key: "order-1", date: "2024-03-01" })
  const { examData, changed } = ensureTabsMetadataForRows(data, rows)
  expect(changed).toBe(false)
  expect(getTabsForCard(examData, "old-refraction", "c1")[0].type).toBeUndefined()
})

test("the date goes when a pulled value changes and stays when VA is added", () => {
  const tab = fillOldRefractionTab(empty(), "c1", "t1", oldRefractionFill(order(1, "", { r_sph: -2, add_type: "far" }))!, { key: "order-1", date: "2024-03-01" })[KEY]
  expect(oldRefractionSourceDate({ ...tab, r_sph: -2, r_va: "6/6" })).toBe("2024-03-01")
  expect(oldRefractionSourceDate({ ...tab, r_sph: -2.25 })).toBe("")
  expect(oldRefractionSourceDate({ ...tab, l_cyl: -0.5 })).toBe("")
  expect([hasTypedOldRefraction(tab), hasTypedOldRefraction({ ...tab, r_sph: 1 }), hasTypedOldRefraction({ ...tab, r_glasses_type: "קרוב" }), hasTypedOldRefraction({ r_sph: -1 }), hasTypedOldRefraction({ r_va: "6/6" })])
    .toEqual([false, true, true, true, false])
})

test("a contact lens order gives its powers without a glasses type", () => {
  expect(oldRefractionFromOrder({ __contact: true, order_data: { "contact-lens-exam": { r_sph: -4, r_read_ad: 1 } } } as any)).toMatchObject({ r_sph: "-4", r_ad: "1", r_glasses_type: "" })
  expect(oldRefractionFromOrder(order(1, "", {}))).toBeNull()
})

test("recovered work keeps the date of the prescription it holds", () => {
  const instance = { id: 1, layout_id: 1, order: 0, layout_data: JSON.stringify({ rows }) }
  const fill = (id: number, sph: number, date: string, on: any) => fillOldRefractionTab(on, "c1", "t1", oldRefractionFill(order(id, "", { r_sph: sph, add_type: "far" }))!, { key: `order-${id}`, date })
  const stored = fill(1, -2, "2024-03-01", empty())
  const latest = { exam: {}, instances: [{ instance, exam_data: stored }] } as any
  const tabs = [{ id: 1, layout_id: 1, name: "", layout_data: instance.layout_data, isActive: true }] as any
  const changes = diffExamDraft(latest, { fields: {}, buckets: { 1: fill(2, -3, "2025-06-01", stored) }, tabs })
  expect(oldRefractionSourceDate(mergeExamChanges(latest, changes).draft.buckets[1][KEY])).toBe("2025-06-01")
})

function Card({ initial }: { initial: Record<string, any> }) {
  const [data, setData] = React.useState<Record<string, any>>(() => ({ ...empty(), [KEY]: { ...empty()[KEY], ...initial } }))
  const tab = data[KEY]
  return (
    <div data-testid="card">
      <input aria-label="sph" value={tab.r_sph ?? ""} onChange={(event) => setData((prev: any) => ({ ...prev, [KEY]: { ...prev[KEY], r_sph: event.target.value } }))} />
      <RefractionTabsHeader title="Old Refraction" tabCount={1} activeTab={0} tabTypes={[tab.r_glasses_type]} emptyTabLabel={i18n.t("refractionSelectType")} isEditing
        onTabChange={() => {}} onAddTab={() => {}} sourceDate={oldRefractionSourceDate(tab)} />
      <OldRefractionStepper clientId={1} examId={7} examDate="2026-01-01" data={tab}
        onFill={(entry) => setData((prev: any) => fillOldRefractionTab(prev, "c1", "t1", entry.fill, entry))} />
    </div>
  )
}
const card = async (initial: Record<string, any> = {}) => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Card initial={initial} /></QueryClientProvider>)
  expect(orders).not.toHaveBeenCalled()
  fireEvent.pointerEnter(screen.getByTestId("card"))
}
const arrow = (toward: string) => document.querySelector<HTMLElement>(`[data-step=${toward}]`)!
const shown = () => [(screen.getByLabelText("sph") as HTMLInputElement).value, document.querySelector("[data-old-rx-date]")?.textContent ?? ""]

test("the arrows change values, type and date together and stop at both ends", async () => {
  orders.mockClear()
  await card()
  await waitFor(() => expect(arrow("older")).toHaveAccessibleName("למרשם ישן יותר · 01/06/2025"))
  await userEvent.click(arrow("older"))
  await waitFor(() => expect(shown()).toEqual(["-2.50", "01/06/2025"]))
  expect(screen.getByRole("button", { name: "רחוק" })).toBeInTheDocument()
  expect(arrow("newer")).toHaveAttribute("aria-disabled", "true")
  await userEvent.click(arrow("older"))
  await waitFor(() => expect(shown()).toEqual(["-3", "01/01/2025"]))
  expect(screen.getByRole("button", { name: "קרוב" })).toBeInTheDocument()
  await userEvent.click(arrow("older"))
  await waitFor(() => expect(shown()).toEqual(["-2", "01/03/2024"]))
  expect(arrow("older")).toHaveAccessibleName("אין מרשם ישן יותר")
  await userEvent.click(arrow("newer"))
  await waitFor(() => expect(shown()).toEqual(["-3", "01/01/2025"]))
})

test("typed values are replaced only after asking", async () => {
  orders.mockClear()
  await card({ r_sph: "-7" })
  await waitFor(() => expect(arrow("older")).toHaveAccessibleName("למרשם ישן יותר · 01/06/2025"))
  await userEvent.click(arrow("older"))
  await userEvent.click(await screen.findByRole("button", { name: i18n.t("examList.oldRx.keep") }))
  expect(shown()).toEqual(["-7", ""])
  await userEvent.click(arrow("older"))
  await userEvent.click(await screen.findByRole("button", { name: i18n.t("examList.oldRx.replace") }))
  await waitFor(() => expect(shown()).toEqual(["-2.50", "01/06/2025"]))
})

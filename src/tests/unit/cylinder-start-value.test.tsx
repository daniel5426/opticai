import React from "react"
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest"
import { cleanup, fireEvent, render } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import "@/localization/i18n"
import { ExamCardRenderer, type CardItem } from "@/components/exam/ExamCardRenderer"
import { ObjectiveTab } from "@/components/exam/ObjectiveTab"
import { OrderFinalPrescriptionTab } from "@/components/orders/OrderFinalPrescriptionTab"
import { inputSyncManager } from "@/components/exam/shared/OptimizedInputs"
import { SettingsContext } from "@/contexts/SettingsContext"
import type { Settings } from "@/lib/db/schema-interface"
import { fullExamsList } from "@/lib/exam-field-mappings"

const user = vi.hoisted(() => ({ cyl_format: "minus" as string | undefined }))
vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ currentUser: user }) }))
vi.mock("@/hooks/useLookupData", () => ({ useLookupData: () => ({ data: [], loading: false }) }))
vi.mock("@/lib/api-client", () => ({ apiClient: new Proxy({}, { get: () => async () => ({ data: [] }) }) }))

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  cleanup()
  user.cyl_format = "minus"
})

type Change = (field: string, value: string) => void
const quickPick = (enabled: boolean, card: React.ReactElement) => (
  <QueryClientProvider client={new QueryClient()}>
    <SettingsContext.Provider value={{ settings: { quick_pick_enabled: enabled } as Settings, company: null, updateSettings: vi.fn(), updateCompany: vi.fn() }}>
      {card}
    </SettingsContext.Provider>
  </QueryClientProvider>
)

function examCard(type: string, onChange: Change) {
  const item = { id: "card", type, showEyeLabels: true } as CardItem
  const anyKey = <T,>(value: T) => new Proxy({} as Record<string, T>, { get: () => value })
  const detailProps = {
    isEditing: true, isNewMode: false, exam: { id: 1 }, formData: {}, examFormData: {},
    fieldHandlers: anyKey(onChange),
    handleInputChange: vi.fn(), handleSelectChange: vi.fn(), setFormData: vi.fn(), handleNotesChange: vi.fn(),
    oldRefractionTabs: { card: ["tab"] }, oldRefractionExtensionTabs: { card: ["tab"] }, coverTestTabs: { card: ["tab"] },
  } as any
  return <ExamCardRenderer item={item} rowCards={[item]} isEditing mode="detail" detailProps={detailProps} />
}

const CARDS = [...new Set<string>([...fullExamsList, "optitech-glasses-check", "optitech-contact-check", "optitech-vision-check"]), "order"]
const CARDS_WITH_CYL = [
  "old-refraction", "old-refraction-extension", "objective", "subjective", "final-subjective", "final-prescription",
  "compact-prescription", "retinoscop", "retinoscop-dilation", "keratometer-contact-lens", "contact-lens-exam",
  "over-refraction", "old-contact-lenses", "new-contact-lenses", "order",
]

/** Presses an arrow once in every empty number field of a card and returns what the cylinder fields became. */
function firstSteps(type: string, key: string, quick: boolean) {
  const changes: [string, string][] = []
  const onChange: Change = (field, value) => { if (field !== "method") changes.push([field, value]) }
  const card = type === "order"
    ? <OrderFinalPrescriptionTab finalPrescriptionData={{} as any} onFinalPrescriptionChange={onChange as any} isEditing />
    : examCard(type, onChange)
  const { container, unmount } = render(quickPick(quick, card))
  // Showing a card, or passing through its fields, enters nothing.
  const inputs = Array.from(container.querySelectorAll<HTMLInputElement>('input[data-clinical-nav-kind="number"]'))
  inputs.forEach((input) => { fireEvent.focus(input); fireEvent.blur(input) })
  inputSyncManager.flush()
  expect(changes.filter(([field, value]) => /_cyl$/.test(field) && value !== "")).toEqual([])

  const cylinders: Record<string, number> = {}
  for (const input of inputs) {
    changes.length = 0
    fireEvent.focus(input)
    fireEvent.keyDown(input, { key })
    inputSyncManager.flush()
    // Later changes are calculated from this one (SE, the keratometer's own cylinder).
    const [field, value] = changes[0] ?? []
    if (field && /cyl/i.test(field)) cylinders[field] = Number(value)
  }
  unmount()
  return cylinders
}

describe.each([
  ["minus", -0.25],
  ["plus", 0.25],
  [undefined, -0.25],
])("with %s cylinder notation", (notation, start) => {
  test.each([
    ["ArrowUp", false],
    ["ArrowDown", false],
    ["ArrowUp", true],
  ])("every empty CYL field starts at 0.25 on %s (wheel setting: %s)", (key, quick) => {
    user.cyl_format = notation
    const started = Object.fromEntries(CARDS.map((type) => [type, firstSteps(type, key, quick)] as const).filter(([, fields]) => Object.keys(fields).length))
    expect(started).toEqual(Object.fromEntries(CARDS_WITH_CYL.map((type) => [type, { r_cyl: start, l_cyl: start }])))
  }, 60000)
})

describe("after the first step", () => {
  function setup(notation: string, initial: Record<string, string> = {}) {
    user.cyl_format = notation
    function Exam() {
      const [data, setData] = React.useState<Record<string, string>>(initial)
      return <ObjectiveTab objectiveData={data as any} onObjectiveChange={(field, value) => setData((previous) => ({ ...previous, [field]: value }))} isEditing />
    }
    const { container } = render(<Exam />)
    const input = container.querySelectorAll<HTMLInputElement>('input[data-clinical-nav-kind="number"]')[1]
    fireEvent.focus(input)
    return { input, press: (key: string) => { fireEvent.keyDown(input, { key }); return input.value } }
  }

  test.each([
    ["minus", ["-0.25", "0.00", "+0.25", "+0.50"], "ArrowUp"],
    ["minus", ["-0.25", "-0.50", "-0.75"], "ArrowDown"],
    ["plus", ["+0.25", "0.00", "-0.25", "-0.50"], "ArrowDown"],
    ["plus", ["+0.25", "+0.50", "+0.75"], "ArrowUp"],
  ])("%s: steps on through %j", (notation, values, key) => {
    const { press } = setup(notation)
    expect(values.map(() => press(key))).toEqual(values)
  })

  test("the mouse arrows start at the same value", () => {
    const { input } = setup("plus")
    const up = input.parentElement!.querySelector("button")!
    fireEvent.mouseDown(up)
    fireEvent.mouseUp(up)
    expect(input.value).toBe("+0.25")
  })

  test("typing either sign by hand and an existing value are left alone", () => {
    const { input, press } = setup("minus", { r_cyl: "-1.5" })
    expect(input.value).toBe("-1.50")
    expect(press("ArrowDown")).toBe("-1.75")
    fireEvent.input(input, { target: { value: "+2.25" } })
    fireEvent.blur(input)
    expect(input.value).toBe("+2.25")
  })

  test("other fields still start at 0", () => {
    const { input } = setup("minus")
    const axis = input.closest(".grid")!.querySelectorAll<HTMLInputElement>('input[data-clinical-nav-kind="number"]')[2]
    fireEvent.focus(axis)
    fireEvent.keyDown(axis, { key: "ArrowUp" })
    expect(axis.value).toBe("0")
  })
})

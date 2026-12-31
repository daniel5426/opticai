import React from "react"
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest"
import { act, cleanup, fireEvent, render, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import i18n from "@/localization/i18n"
import { ExamCardRenderer, type CardItem } from "@/components/exam/ExamCardRenderer"
import { OrderFinalPrescriptionTab } from "@/components/orders/OrderFinalPrescriptionTab"

const user = vi.hoisted(() => ({ cyl_format: "minus" as string | undefined }))
vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ currentUser: user }) }))
vi.mock("@/hooks/useLookupData", () => ({ useLookupData: () => ({ data: [], loading: false }) }))
vi.mock("@/lib/api-client", () => ({ apiClient: new Proxy({}, { get: () => async () => ({ data: [] }) }) }))

beforeAll(() => { Element.prototype.scrollIntoView = vi.fn() })
afterEach(() => { cleanup(); vi.useRealTimers(); user.cyl_format = "minus" })

const PRESCRIPTIONS = [
  "old-refraction", "old-refraction-extension", "objective", "subjective", "final-subjective", "final-prescription",
  "compact-prescription", "retinoscop", "retinoscop-dilation", "over-refraction", "order",
]
const CONTACT_LENSES = ["contact-lens-exam", "old-contact-lenses"]
const MEASUREMENT = "keratometer-contact-lens"

type Values = Record<string, string>

/** Shows a card with stored values and returns its two CYL fields, right eye first. */
function show(type: string, initial: Values, isEditing = true) {
  const changes: Array<[string, string]> = []
  let data = initial
  function Card() {
    const [values, setValues] = React.useState<Values>(initial)
    data = values
    const onChange = (field: string, value: string) => { changes.push([field, value]); setValues((previous) => ({ ...previous, [field]: value })) }
    if (type === "order") return <OrderFinalPrescriptionTab finalPrescriptionData={values as any} onFinalPrescriptionChange={onChange as any} isEditing={isEditing} />
    const item = { id: "card", type, showEyeLabels: true } as CardItem
    const any = <T,>(value: T) => new Proxy({} as Record<string, T>, { get: () => value })
    const detailProps = {
      isEditing, isNewMode: false, exam: { id: 1 }, formData: {}, examFormData: any(values), fieldHandlers: any(onChange),
      handleInputChange: vi.fn(), handleSelectChange: vi.fn(), setFormData: vi.fn(), handleNotesChange: vi.fn(),
      oldRefractionTabs: { card: ["tab"] }, oldRefractionExtensionTabs: { card: ["tab"] }, coverTestTabs: { card: ["tab"] },
      activeOldRefractionTabs: { card: "tab" }, activeOldRefractionExtensionTabs: { card: "tab" },
    } as any
    return <ExamCardRenderer item={item} rowCards={[item]} isEditing={isEditing} mode="detail" detailProps={detailProps} />
  }
  const { container } = render(<QueryClientProvider client={new QueryClient()}><Card /></QueryClientProvider>)
  const inputs = Array.from(container.querySelectorAll<HTMLInputElement>('input[data-clinical-nav-kind="number"]'))
  const find = (value: string) => inputs.find((input) => Number(input.value) === Number(value))!
  const transposeButtons = () => within(container).queryAllByRole("button", { name: i18n.t("examCylTransposeEye") })
  return { container, changes, find, transposeButtons, data: () => data }
}

const type = (input: HTMLInputElement, value: string) => { fireEvent.focus(input); fireEvent.input(input, { target: { value } }) }
const step = (input: HTMLInputElement, key: string, times = 1) => { for (let i = 0; i < times; i += 1) fireEvent.keyDown(input, { key }) }

describe.each([...PRESCRIPTIONS, ...CONTACT_LENSES])("%s with a minus setting", (card) => {
  test("arrows stop at 0", () => {
    const { find } = show(card, { r_cyl: "-0.35", l_cyl: "-0.45" })
    const input = find("-0.35")
    step(input, "ArrowUp", 4)
    expect(Number(input.value)).toBe(0)
    step(input, "ArrowDown")
    expect(Number(input.value)).toBe(-0.25)
  })

  test("a typed plus stays as typed, warns, and transposes that eye only when asked", () => {
    const { find, transposeButtons, data } = show(card, { r_sph: "-2.00", r_cyl: "-0.35", r_ax: "10", l_sph: "-3.00", l_cyl: "-0.45", l_ax: "20" })
    const input = find("-0.35")
    expect(transposeButtons()).toHaveLength(0)
    type(input, "+1.50")
    fireEvent.blur(input)
    expect(data()).toMatchObject({ r_sph: "-2.00", r_cyl: "+1.50", r_ax: "10" })
    expect(input).toHaveAttribute("aria-invalid", "true")
    expect(transposeButtons()).toHaveLength(1)
    fireEvent.click(transposeButtons()[0])
    expect(data()).toMatchObject({ r_sph: "-0.50", r_cyl: "-1.50", r_ax: "100", l_sph: "-3.00", l_cyl: "-0.45", l_ax: "20" })
    expect(transposeButtons()).toHaveLength(0)
    expect(input).not.toHaveAttribute("aria-invalid", "true")
  })

  test("an older plus value is not changed by showing it or passing through it", () => {
    const viewed = show(card, { r_sph: "-2.00", r_cyl: "1.35", r_ax: "10" }, false)
    expect(viewed.transposeButtons()).toHaveLength(0)
    expect(viewed.changes).toEqual([])
    cleanup()
    const edited = show(card, { r_sph: "-2.00", r_cyl: "1.35", r_ax: "10" })
    const input = edited.find("1.35")
    fireEvent.focus(input); fireEvent.blur(input)
    expect(edited.transposeButtons()).toHaveLength(1)
    expect(Number(edited.data().r_cyl)).toBe(1.35)
    expect(edited.data()).toMatchObject({ r_sph: "-2.00", r_ax: "10" })
  })
})

describe("with a plus setting", () => {
  test.each(PRESCRIPTIONS)("%s stops at 0 and warns about minus", (card) => {
    user.cyl_format = "plus"
    const { find, transposeButtons } = show(card, { r_cyl: "0.35", l_cyl: "0.45" })
    const input = find("0.35")
    step(input, "ArrowDown", 4)
    expect(Number(input.value)).toBe(0)
    type(input, "-1.50")
    expect(transposeButtons()).toHaveLength(1)
  })

  test.each(CONTACT_LENSES)("%s accepts minus, the only cylinder contact lenses are made in", (card) => {
    user.cyl_format = "plus"
    const { find, transposeButtons } = show(card, { r_cyl: "0.35", l_cyl: "-1.45" })
    expect(transposeButtons()).toHaveLength(0)
    const input = find("0.35")
    step(input, "ArrowDown", 2)
    expect(Number(input.value)).toBe(-0.15)
  })
})

test("the keratometer's cylinder is a measured difference and takes both signs", () => {
  const { find, transposeButtons } = show(MEASUREMENT, { r_cyl: "1.35", l_cyl: "-0.01" })
  expect(transposeButtons()).toHaveLength(0)
  const input = find("-0.01")
  step(input, "ArrowUp", 2)
  expect(Number(input.value)).toBe(0.01)
})

test("holding the mouse arrow stops at 0 too", () => {
  vi.useFakeTimers()
  const { find } = show("subjective", { r_cyl: "-0.75" })
  const input = find("-0.75")
  const up = input.parentElement!.querySelector("button")!
  fireEvent.mouseDown(up)
  act(() => { vi.advanceTimersByTime(1500) })
  fireEvent.mouseUp(up)
  expect(input.value).toBe("0.00")
})

test("the warning is spelled out while the field is being typed in, in every language", async () => {
  const { find } = show("subjective", { r_cyl: "-0.75" })
  const input = find("-0.75")
  type(input, "+1")
  expect(document.querySelector('[data-slot="tooltip-content"]')).toHaveTextContent(i18n.t("examCylPlusWarning"))
  for (const key of ["examCylPlusWarning", "examCylMinusWarning", "examCylTransposeEye"]) {
    expect(new Set(["he", "en", "fr"].map((lng) => i18n.getResource(lng, "translation", key))).size).toBe(3)
  }
})

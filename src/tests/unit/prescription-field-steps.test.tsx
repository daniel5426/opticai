import React from "react"
import { afterEach, describe, expect, test, vi } from "vitest"
import { cleanup, fireEvent, render } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import "@/localization/i18n"
import { CompactPrescriptionTab } from "@/components/exam/CompactPrescriptionTab"
import { ObjectiveTab } from "@/components/exam/ObjectiveTab"
import { OverRefractionTab } from "@/components/exam/OverRefractionTab"
import { RetinoscopDilationTab } from "@/components/exam/RetinoscopDilationTab"
import { RetinoscopTab } from "@/components/exam/RetinoscopTab"

vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ currentUser: { cyl_format: "minus" } }) }))

afterEach(cleanup)

type Data = Record<string, string>
const cards: [string, (data: Data, onChange: (field: any, value: string) => void) => React.ReactElement][] = [
  ["Objective", (data, onChange) => <ObjectiveTab objectiveData={data as any} onObjectiveChange={onChange} isEditing />],
  ["Retinoscopy", (data, onChange) => <RetinoscopTab retinoscopData={data as any} onRetinoscopChange={onChange} isEditing />],
  ["Retinoscopy + dilation / autorefractor", (data, onChange) => <RetinoscopDilationTab retinoscopDilationData={data as any} onRetinoscopDilationChange={onChange} isEditing />],
  ["Over refraction", (data, onChange) => <OverRefractionTab data={data as any} onChange={onChange} isEditing />],
  ["Compact prescription", (data, onChange) => <CompactPrescriptionTab data={data as any} onChange={onChange} isEditing />],
]

function setup(card: (typeof cards)[number][1]) {
  function Exam() {
    const [data, setData] = React.useState<Data>({ r_cyl: "6", r_ax: "90", l_cyl: "-1.5", l_ax: "80" })
    return card(data, (field, value) => setData((previous) => ({ ...previous, [field]: value })))
  }
  const { container } = render(<QueryClientProvider client={new QueryClient()}><Exam /></QueryClientProvider>)
  const cylinders = Array.from(container.querySelectorAll<HTMLInputElement>('input[data-clinical-nav-kind="number"]'))
    .filter((input) => ["+6.00", "+6", "6", "-1.50", "-1.5"].includes(input.value))
  return cylinders
}

describe.each(cards)("%s cylinder", (_name, card) => {
  test("shows two decimals and moves by 0.25 in both eyes", () => {
    const [right, left] = setup(card)
    expect([right.value, left.value]).toEqual(["+6.00", "-1.50"])
    fireEvent.focus(right)
    fireEvent.keyDown(right, { key: "ArrowUp" })
    expect(Number(right.value)).toBe(6.25)
    fireEvent.focus(left)
    fireEvent.keyDown(left, { key: "ArrowDown" })
    expect(Number(left.value)).toBe(-1.75)
  })
})

test("the compact prescription keeps each field's own step", () => {
  const data = { r_pris: "2", r_ad: "1.5", r_pd: "31" }
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <CompactPrescriptionTab data={data as any} onChange={() => {}} isEditing />
    </QueryClientProvider>,
  )
  const inputs = Array.from(container.querySelectorAll<HTMLInputElement>("input"))
  const press = (shown: string) => {
    const input = inputs.find((item) => item.value === shown)!
    fireEvent.focus(input)
    fireEvent.keyDown(input, { key: "ArrowUp" })
    return Number(input.value)
  }
  expect([press("2.00"), press("+1.50"), press("31.0")]).toEqual([2.25, 1.75, 31.5])
})

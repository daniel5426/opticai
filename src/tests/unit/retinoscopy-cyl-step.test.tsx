import React from "react"
import { afterEach, describe, expect, test, vi } from "vitest"
import { cleanup, fireEvent, render } from "@testing-library/react"
import { ObjectiveTab } from "@/components/exam/ObjectiveTab"
import { RetinoscopDilationTab } from "@/components/exam/RetinoscopDilationTab"
import { RetinoscopTab } from "@/components/exam/RetinoscopTab"

vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ currentUser: { cyl_format: "minus" } }) }))

afterEach(cleanup)

type Data = Record<string, string>
const cards: [string, (data: Data, onChange: (field: any, value: string) => void) => React.ReactElement][] = [
  ["Objective", (data, onChange) => <ObjectiveTab objectiveData={data as any} onObjectiveChange={onChange} isEditing />],
  ["Retinoscopy", (data, onChange) => <RetinoscopTab retinoscopData={data as any} onRetinoscopChange={onChange} isEditing />],
  ["Retinoscopy + dilation / autorefractor", (data, onChange) => <RetinoscopDilationTab retinoscopDilationData={data as any} onRetinoscopDilationChange={onChange} isEditing />],
]

function setup(card: (typeof cards)[number][1]) {
  function Exam() {
    const [data, setData] = React.useState<Data>({ r_cyl: "6", r_ax: "90", l_cyl: "-1.5", l_ax: "80" })
    return card(data, (field, value) => setData((previous) => ({ ...previous, [field]: value })))
  }
  const { container } = render(<Exam />)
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

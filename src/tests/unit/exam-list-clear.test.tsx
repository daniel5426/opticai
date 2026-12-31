// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import "@/localization/i18n"

let quickPick = false
vi.mock("@/lib/quick-pick-preference", () => ({ useQuickPick: () => quickPick }))
vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ currentUser: { va_format: "meter" } }) }))
vi.mock("@/hooks/useLookupData", () => ({ useLookupData: () => ({ data: [], loading: false }) }))

import { CoverTestTab } from "@/components/exam/CoverTestTab"
import { BaseSelect } from "@/components/exam/shared/BaseSelect"
import { FastInput, FastSelect } from "@/components/exam/shared/OptimizedInputs"
import { VAWheelField } from "@/components/exam/shared/VAWheelField"
import { SearchableSelect } from "@/components/ui/searchable-select"

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.hasPointerCapture = () => false
})
beforeEach(() => { quickPick = false })
afterEach(cleanup)

const clearButton = () => document.querySelector<HTMLElement>("[data-slot=clear-value], [data-slot=field-clear]")
const deleteKey = () => fireEvent.keyDown(screen.getByRole("combobox"), { key: "Delete" })

type FieldProps = { value: string; onChange: (value: string) => void; disabled?: boolean }
const Plain = (props: FieldProps) => <FastSelect {...props} options={["Red", "Green"]} />
const Imported = (props: FieldProps) => <BaseSelect {...props} />
const BioM = ({ onChange, ...props }: FieldProps) => (
  <SearchableSelect {...props} onValueChange={onChange} searchable center options={[{ value: "OUT", label: "Good" }]} />
)

describe.each([
  ["BASE as a list", Imported, false],
  ["BASE as a wheel", Imported, true],
  ["an exam list", Plain, false],
  ["the searched Bio. M. list", BioM, true],
] as const)("%s", (_name, Field, quick) => {
  const value = Field === Plain ? "Red" : "OUT"
  beforeEach(() => { quickPick = quick })

  test.each([["the X", () => fireEvent.click(clearButton()!)], ["the Delete key", deleteKey]])("%s empties it once", async (_how, act) => {
    const onChange = vi.fn()
    render(<Field value={value} onChange={onChange} />)
    act()
    await waitFor(() => expect(onChange.mock.calls).toEqual([[""]]), { timeout: 2000 })
  })

  test("has no X while empty or locked, and Delete does nothing there", () => {
    const onChange = vi.fn()
    const { rerender } = render(<Field value="" onChange={onChange} />)
    expect(clearButton()).toBeNull()
    deleteKey()
    rerender(<Field value={value} onChange={onChange} disabled />)
    expect(clearButton()).toBeNull()
    deleteKey()
    expect(onChange).not.toHaveBeenCalled()
  })

  test("Tab skips the X", () => {
    render(<Field value={value} onChange={vi.fn()} />)
    expect(clearButton()).toHaveAttribute("tabindex", "-1")
  })
})

test("a list that must keep a value has no X", () => {
  render(<FastSelect value="Red" options={["Red"]} clearable={false} onChange={vi.fn()} />)
  expect(clearButton()).toBeNull()
  expect(deleteKey()).toBe(true)
})

test("the cover test's direction and type each empty only themselves", () => {
  const onChange = vi.fn()
  render(<CoverTestTab
    {...({ coverTestData: { deviation_direction: "Eso", deviation_type: "Phoria" }, onCoverTestChange: onChange, isEditing: true, allTabsData: [{}], activeTab: 0 } as unknown as React.ComponentProps<typeof CoverTestTab>)}
  />)
  const buttons = document.querySelectorAll<HTMLElement>("[data-slot=clear-value]")
  expect(buttons).toHaveLength(2)
  fireEvent.click(buttons[1])
  expect(onChange).toHaveBeenCalledTimes(1)
  expect(onChange.mock.calls[0].slice(0, 2)).toEqual(["deviation_type", ""])
})

test("a typed VA cell with the wheel gets the X as soon as there is text, without opening the wheel", () => {
  quickPick = true
  render(<VAWheelField><FastInput value="" onChange={vi.fn()} aria-label="VA" /></VAWheelField>)
  expect(clearButton()).toBeNull()
  fireEvent.input(screen.getByLabelText("VA"), { target: { value: "6/9" } })
  fireEvent.click(clearButton()!)
  expect(screen.getByLabelText("VA")).toHaveValue("")
  expect(clearButton()).toBeNull()
  expect(document.querySelector("[data-slot=va-wheel-picker]")).toBeNull()
})

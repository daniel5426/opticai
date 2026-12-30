import React from "react"
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { BaseSelect } from "@/components/exam/shared/BaseSelect"
import { NVJSelect } from "@/components/exam/shared/NVJSelect"
import { VASelect } from "@/components/exam/shared/VASelect"
import { VAWheelField } from "@/components/exam/shared/VAWheelField"
import { SearchableSelect } from "@/components/ui/searchable-select"
import { SettingsContext } from "@/contexts/SettingsContext"
import type { Settings } from "@/lib/db/schema-interface"

vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ currentUser: { va_format: "meter" } }) }))
vi.mock("@/hooks/useLookupData", () => ({ useLookupData: () => ({ data: [], loading: false }) }))

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.hasPointerCapture = () => false
})
afterEach(cleanup)

const wheel = () => document.querySelector("[data-slot=va-wheel-picker]")
const open = () => fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" })

describe("quick pick off (the default)", () => {
  test.each([
    ["VA", <VASelect value="6/9" />, "6/9"],
    ["J", <NVJSelect value="J3" />, "J3"],
    ["Base", <BaseSelect value="UP" />, "UP"],
    ["a long list", <SearchableSelect value="1" options={[{ value: "1", label: "Noa" }]} onValueChange={vi.fn()} />, "Noa"],
  ])("%s is an ordinary list", (_name, field, shown) => {
    render(field)
    expect(screen.getByRole("combobox")).toHaveTextContent(shown)
    open()
    expect(document.querySelector("[data-slot=select-content]")).not.toBeNull()
    expect(wheel()).toBeNull()
    expect(document.querySelector("[cmdk-input]")).toBeNull()
  })

  test("VA keeps the separate + and − buttons and shows the letters by the value", () => {
    const onChange = vi.fn()
    const { rerender } = render(<VASelect value="6/9" onChange={onChange} />)
    expect(screen.queryByRole("button", { name: "±" })).toBeNull()
    const [plus, minus] = ["+", "−"].map(sign => screen.getByText(sign))
    fireEvent.click(minus)
    expect(onChange).toHaveBeenLastCalledWith("6/9-1")
    rerender(<VASelect value="6/9+2" onChange={onChange} />)
    expect(screen.getByRole("combobox")).toHaveTextContent("6/9+2")
    fireEvent.click(plus)
    expect(onChange).toHaveBeenLastCalledWith("6/9+3")
  })

  test("an empty VA list opens on 6/12 and stores nothing on its own", async () => {
    const onChange = vi.fn()
    render(<VASelect value="" onChange={onChange} />)
    open()
    await waitFor(() => expect(document.activeElement).toHaveTextContent(/^6\/12$/))
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    expect(onChange).not.toHaveBeenCalled()
  })

  test.each([["VA", VASelect, "6/9+2"], ["J", NVJSelect, "J3"]])("%s: the X and the Delete key empty the list field", async (_name, Field, value) => {
    const clearWith = async (act: () => void) => {
      const onChange = vi.fn()
      const { unmount } = render(<Field value={value} onChange={onChange} />)
      act()
      expect(screen.getByRole("combobox").textContent).toBe("")
      await waitFor(() => expect(onChange.mock.calls).toEqual([[""]]), { timeout: 2000 })
      unmount()
    }
    await clearWith(() => fireEvent.click(document.querySelector("[data-slot=clear-value]")!))
    await clearWith(() => fireEvent.keyDown(screen.getByRole("combobox"), { key: "Delete" }))
  })

  test("a free-text cell opens nothing", () => {
    render(<VAWheelField><input aria-label="VA R" /></VAWheelField>)
    fireEvent.click(screen.getByLabelText("VA R"))
    expect(wheel()).toBeNull()
  })
})

test("the branch setting turns the wheel on for everyone in the branch", () => {
  const field = (quick_pick_enabled?: boolean) => (
    <SettingsContext.Provider value={{ settings: { quick_pick_enabled } as Settings, company: null, updateSettings: vi.fn(), updateCompany: vi.fn() }}>
      <BaseSelect value="" />
    </SettingsContext.Provider>
  )
  const { rerender } = render(field())
  fireEvent.click(screen.getByRole("combobox"))
  expect(wheel()).toBeNull()
  rerender(field(true))
  fireEvent.click(screen.getByRole("combobox"))
  expect(wheel()).not.toBeNull()
})

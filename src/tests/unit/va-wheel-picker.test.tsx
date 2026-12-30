import React from "react"
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { VASelect } from "@/components/exam/shared/VASelect"
import { BaseSelect } from "@/components/exam/shared/BaseSelect"
import { NVJSelect } from "@/components/exam/shared/NVJSelect"
import { VAWheelField } from "@/components/exam/shared/VAWheelField"
import i18n from "@/localization/i18n"

vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ currentUser: { va_format: "meter" } }) }))
vi.mock("@/lib/quick-pick-preference", () => ({ useQuickPick: () => true }))
vi.mock("@/hooks/useLookupData", () => ({ useLookupData: () => ({ data: [], loading: false }) }))

beforeAll(async () => {
  await i18n.changeLanguage("en")
})
afterEach(cleanup)

function setup(value = "6/6", props: Partial<React.ComponentProps<typeof VASelect>> = {}) {
  const onChange = vi.fn()
  render(<VASelect value={value} onChange={onChange} {...props} />)
  const trigger = screen.getByRole("combobox")
  return { onChange, trigger }
}

function highlighted() {
  const trigger = screen.getByRole("combobox")
  const id = trigger.getAttribute("aria-activedescendant")
  return id ? document.getElementById(id)?.textContent : null
}

describe("VA wheel picker", () => {
  test("opens centred on the current value and selects a value by click", () => {
    const { onChange, trigger } = setup("6/6")
    fireEvent.click(trigger)
    expect(screen.getByRole("listbox", { name: "Visual acuity" })).toBeTruthy()
    expect(highlighted()).toBe("6/6")

    fireEvent.click(screen.getByRole("option", { name: "6/12" }))
    expect(onChange).toHaveBeenCalledWith("6/12")
    expect(screen.queryByRole("listbox")).toBeNull()
  })

  test("keyboard: arrows move one step, Enter confirms", () => {
    const { onChange, trigger } = setup("6/6")
    fireEvent.keyDown(trigger, { key: "ArrowDown" })
    expect(highlighted()).toBe("6/6")
    fireEvent.keyDown(trigger, { key: "ArrowUp" })
    expect(highlighted()).toBe("6/7.5")
    fireEvent.keyDown(trigger, { key: "ArrowUp" })
    fireEvent.keyDown(trigger, { key: "ArrowDown" })
    fireEvent.keyDown(trigger, { key: "ArrowUp" })
    fireEvent.keyDown(trigger, { key: "Enter" })
    expect(onChange).toHaveBeenCalledWith("6/9")
    expect(screen.queryByRole("listbox")).toBeNull()
  })

  test("Escape cancels without changing the value", () => {
    const { onChange, trigger } = setup("6/6")
    fireEvent.keyDown(trigger, { key: "Enter" })
    fireEvent.keyDown(trigger, { key: "ArrowUp" })
    fireEvent.keyDown(trigger, { key: "Escape" })
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.queryByRole("listbox")).toBeNull()
  })

  test("mouse wheel steps one value per notch", () => {
    const { onChange, trigger } = setup("6/6")
    fireEvent.click(trigger)
    const listbox = screen.getByRole("listbox")
    act(() => {
      fireEvent.wheel(listbox, { deltaY: -100 })
      fireEvent.wheel(listbox, { deltaY: -100 })
    })
    expect(highlighted()).toBe("6/9")
    act(() => {
      fireEvent.wheel(listbox, { deltaY: 100 })
    })
    expect(highlighted()).toBe("6/7.5")
    fireEvent.keyDown(trigger, { key: "Enter" })
    expect(onChange).toHaveBeenCalledWith("6/7.5")
  })

  test("typing jumps to the matching value and keeps the ± modifier", () => {
    const { onChange, trigger } = setup("6/6+1")
    fireEvent.keyDown(trigger, { key: "1" })
    fireEvent.keyDown(trigger, { key: "2" })
    expect(highlighted()).toBe("6/12")
    fireEvent.keyDown(trigger, { key: "Enter" })
    expect(onChange).toHaveBeenCalledWith("6/12+1")
  })

  test("pressing outside keeps the dialled value", () => {
    const { onChange, trigger } = setup("6/6")
    fireEvent.click(trigger)
    fireEvent.keyDown(trigger, { key: "ArrowUp" })
    fireEvent.pointerDown(document.body)
    expect(onChange).toHaveBeenCalledWith("6/7.5")
    expect(screen.queryByRole("listbox")).toBeNull()
  })

  test("a disabled field never opens", () => {
    const { trigger } = setup("6/6", { disabled: true })
    fireEvent.click(trigger)
    fireEvent.keyDown(trigger, { key: "ArrowDown" })
    expect(screen.queryByRole("listbox")).toBeNull()
  })

  test("labels are translated in Hebrew and French", async () => {
    await act(() => i18n.changeLanguage("he"))
    setup()
    expect(screen.getByRole("combobox", { name: "חדות ראייה" })).toBeTruthy()
    cleanup()
    await act(() => i18n.changeLanguage("fr"))
    setup()
    expect(screen.getByRole("combobox", { name: "Acuité visuelle" })).toBeTruthy()
    await act(() => i18n.changeLanguage("en"))
  })
})

describe("VA wheel on free-text OptiTech cells", () => {
  function renderField(initial = "6/9-1", disabled = false) {
    const onChange = vi.fn()
    function Cell() {
      const [value, setValue] = React.useState(initial)
      return (
        <VAWheelField disabled={disabled}>
          <input
            aria-label="VA R"
            value={value}
            disabled={disabled}
            onChange={(event) => { setValue(event.target.value); onChange(event.target.value) }}
          />
        </VAWheelField>
      )
    }
    render(<Cell />)
    return { onChange, input: screen.getByRole("textbox", { name: "VA R" }) as HTMLInputElement }
  }

  test("click opens on the typed value; arrows and Enter keep the letter modifier", () => {
    const { onChange, input } = renderField("6/9-1")
    fireEvent.click(input)
    expect(screen.getByRole("listbox")).toBeTruthy()
    expect(screen.getByRole("option", { selected: true }).textContent).toBe("6/9")
    fireEvent.keyDown(input, { key: "ArrowDown" })
    fireEvent.keyDown(input, { key: "Enter" })
    expect(onChange).toHaveBeenLastCalledWith("6/7.5-1")
    expect(input.value).toBe("6/7.5-1")
    expect(screen.queryByRole("listbox")).toBeNull()
  })

  test("wheel and click choose a value; bare OptiTech values are found", () => {
    const { onChange, input } = renderField("12")
    fireEvent.click(input)
    expect(screen.getByRole("option", { selected: true }).textContent).toBe("6/12")
    act(() => { fireEvent.wheel(screen.getByRole("listbox"), { deltaY: 100 }) })
    expect(screen.getByRole("option", { selected: true }).textContent).toBe("6/9")
    fireEvent.click(screen.getByRole("option", { name: "6/24" }))
    expect(onChange).toHaveBeenLastCalledWith("6/24")
  })

  test("typing closes the wheel and leaves the field free for text", () => {
    const { onChange, input } = renderField("")
    fireEvent.click(input)
    fireEvent.keyDown(input, { key: "C" })
    expect(screen.queryByRole("listbox")).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })

  test("an empty cell opens on 6/12 and stores nothing on its own", () => {
    const { onChange, input } = renderField("")
    fireEvent.click(input)
    expect(screen.getByRole("option", { selected: true }).textContent).toBe("6/12")
    fireEvent.keyDown(input, { key: "Tab" })
    expect(onChange).not.toHaveBeenCalled()
  })

  test("read-only cells never open", () => {
    const { input } = renderField("6/6", true)
    fireEvent.click(input)
    expect(screen.queryByRole("listbox")).toBeNull()
  })
})

test("an empty VA field opens on 6/12 and stores nothing on its own", () => {
  const { onChange, trigger } = setup("")
  fireEvent.click(trigger)
  expect(highlighted()).toBe("6/12")
  fireEvent.keyDown(trigger, { key: "Tab" })
  expect(onChange).not.toHaveBeenCalled()
})

describe("VA letter modifier buttons", () => {
  test("+ and − step the letters up and down from the current value", () => {
    const onChange = vi.fn()
    const { rerender } = render(<VASelect value="6/9" onChange={onChange} />)
    fireEvent.click(screen.getByRole("button", { name: "One more letter read (+)" }))
    expect(onChange).toHaveBeenLastCalledWith("6/9+1")
    rerender(<VASelect value="6/9+1" onChange={onChange} />)
    expect(screen.getByRole("combobox").textContent).toContain("+1")
    fireEvent.click(screen.getByRole("button", { name: "One letter missed (−)" }))
    expect(onChange).toHaveBeenLastCalledWith("6/9")
    rerender(<VASelect value="6/9-3" onChange={onChange} />)
    expect((screen.getByRole("button", { name: "One letter missed (−)" }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "One more letter read (+)" }))
    expect(onChange).toHaveBeenLastCalledWith("6/9-2")
  })

  test("buttons wait for a value", () => {
    render(<VASelect value="" onChange={vi.fn()} />)
    expect((screen.getByRole("button", { name: "One more letter read (+)" }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe("J wheel", () => {
  test("click, wheel, keyboard and typing choose a J value", () => {
    const onChange = vi.fn()
    render(<NVJSelect value="J3" onChange={onChange} />)
    const trigger = screen.getByRole("combobox", { name: "Near vision (J)" })
    fireEvent.click(trigger)
    expect(highlighted()).toBe("J3")
    fireEvent.click(screen.getByRole("option", { name: "J5" }))
    expect(onChange).toHaveBeenLastCalledWith("J5")

    fireEvent.click(trigger)
    act(() => { fireEvent.wheel(screen.getByRole("listbox"), { deltaY: 100 }) })
    fireEvent.keyDown(trigger, { key: "ArrowDown" })
    fireEvent.keyDown(trigger, { key: "Enter" })
    expect(onChange).toHaveBeenLastCalledWith("J3")

    fireEvent.keyDown(trigger, { key: "1" })
    fireEvent.keyDown(trigger, { key: "0" })
    fireEvent.keyDown(trigger, { key: "Enter" })
    expect(onChange).toHaveBeenLastCalledWith("J10")
  })

  test("an imported value stays visible and untouched", () => {
    const onChange = vi.fn()
    render(<NVJSelect value="J2-1" onChange={onChange} />)
    const trigger = screen.getByRole("combobox")
    expect(trigger.textContent).toBe("J2-1 (I)")
    fireEvent.click(trigger)
    fireEvent.pointerDown(document.body)
    expect(onChange).not.toHaveBeenCalled()
  })

  test.each([["3", "4"], ["J3", "J4"], ["", "J2"]])("free-text cell %j keeps its shape", (initial, expected) => {
    render(<VAWheelField kind="j"><input aria-label="J R" defaultValue={initial} /></VAWheelField>)
    const input = screen.getByRole("textbox") as HTMLInputElement
    fireEvent.click(input)
    fireEvent.keyDown(input, { key: "ArrowUp" })
    fireEvent.keyDown(input, { key: "Enter" })
    expect(input.value).toBe(expected)
  })
})

describe("opening a wheel without choosing stores nothing", () => {
  test.each([["VA", VASelect], ["J", NVJSelect]])("%s", (_name, Field) => {
    const onChange = vi.fn()
    render(<Field value="" onChange={onChange} />)
    const trigger = screen.getByRole("combobox")
    fireEvent.click(trigger)
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole("listbox")).toBeNull()
    fireEvent.click(trigger)
    fireEvent.keyDown(trigger, { key: "Tab" })
    fireEvent.click(trigger)
    fireEvent.click(trigger)
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.click(trigger)
    fireEvent.keyDown(trigger, { key: "Enter" })
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  test("free-text cell keeps an unknown value", () => {
    render(<VAWheelField><input aria-label="VA R" defaultValue="4G" /></VAWheelField>)
    const input = screen.getByRole("textbox") as HTMLInputElement
    fireEvent.click(input)
    fireEvent.pointerDown(document.body)
    expect(input.value).toBe("4G")
  })
})

test("a drag held still before release stays on the value it shows; a flick is limited", () => {
  const now = vi.spyOn(performance, "now").mockReturnValue(1000)
  const pointer = (type: string, clientY: number) => {
    const event = new MouseEvent(type, { bubbles: true, button: 0, clientY })
    Object.assign(event, { pointerId: 1, pointerType: "mouse" })
    fireEvent(screen.getByRole("listbox"), event)
  }
  render(<NVJSelect value="J2" onChange={vi.fn()} />)
  fireEvent.click(screen.getByRole("combobox"))
  pointer("pointerdown", 100)
  now.mockReturnValue(1010)
  pointer("pointermove", 156)
  now.mockReturnValue(1500)
  pointer("pointerup", 156)
  expect(highlighted()).toBe("J4")

  pointer("pointerdown", 100)
  now.mockReturnValue(1501)
  pointer("pointermove", 156)
  pointer("pointerup", 156)
  expect(highlighted()).toBe("J8")
  now.mockRestore()
})

describe("prism Base wheel", () => {
  const options = () => screen.getAllByRole("option").map(option => option.textContent)

  test("an empty field opens on IN and stores only a chosen direction", () => {
    const onChange = vi.fn()
    render(<BaseSelect value="" onChange={onChange} placeholder="[None]" />)
    const field = screen.getByRole("combobox")
    expect(field).toHaveTextContent("[None]")
    fireEvent.click(field)
    expect(options()).toEqual(["IN", "OUT", "UP", "DOWN"])
    fireEvent.keyDown(field, { key: "Tab" })
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.click(field)
    fireEvent.click(screen.getByRole("option", { name: "DOWN" }))
    expect(onChange).toHaveBeenCalledWith("DOWN")
    expect(field).toHaveTextContent("DOWN")
  })

  test("typing the first letter finds a direction and a filled field can be cleared", () => {
    const onChange = vi.fn()
    render(<BaseSelect value="UP" onChange={onChange} />)
    const field = screen.getByRole("combobox")
    fireEvent.keyDown(field, { key: "o" })
    fireEvent.keyDown(field, { key: "Enter" })
    expect(onChange).toHaveBeenLastCalledWith("OUT")
    fireEvent.click(field)
    fireEvent.click(screen.getAllByRole("option")[0])
    expect(onChange).toHaveBeenLastCalledWith("")
    expect(field).toHaveTextContent("")
  })

  test("an imported value stays until another is chosen", () => {
    const onChange = vi.fn()
    render(<BaseSelect value="SIDEWAYS" onChange={onChange} />)
    const field = screen.getByRole("combobox")
    expect(field).toHaveTextContent("SIDEWAYS (I)")
    fireEvent.click(field)
    fireEvent.keyDown(field, { key: "Tab" })
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe("clearing a filled field", () => {
  const fields = [["VA", VASelect, "6/9+2"], ["J", NVJSelect, "J3"]] as const

  test.each(fields)("%s: the X and the Delete key empty it, letters included", (_name, Field, value) => {
    const onChange = vi.fn()
    const { rerender } = render(<Field value={value} onChange={onChange} />)
    fireEvent.click(screen.getByRole("button", { name: "Clear" }))
    expect(onChange.mock.calls).toEqual([[""]])
    expect(screen.getByRole("combobox").textContent).toBe("")
    expect(screen.queryByRole("listbox")).toBeNull()

    rerender(<Field value="" onChange={onChange} />)
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull()
    rerender(<Field value={value} onChange={onChange} />)
    fireEvent.click(screen.getByRole("combobox"))
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Delete" })
    expect(onChange.mock.calls).toEqual([[""], [""]])
    expect(screen.queryByRole("listbox")).toBeNull()
  })

  test.each(fields)("%s: Backspace changes nothing and a read-only field has no X", (_name, Field, value) => {
    const onChange = vi.fn()
    const { rerender } = render(<Field value={value} onChange={onChange} />)
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Backspace" })
    rerender(<Field value={value} onChange={onChange} disabled />)
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull()
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Delete" })
    expect(onChange).not.toHaveBeenCalled()
  })
})

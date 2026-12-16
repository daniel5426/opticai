import React from "react"
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { VASelect } from "@/components/exam/shared/VASelect"
import i18n from "@/localization/i18n"

vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ currentUser: { va_format: "meter" } }) }))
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

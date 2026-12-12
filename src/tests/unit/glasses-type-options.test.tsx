import React from "react"
import { afterEach, describe, expect, it } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { glassesTypeLabel, glassesTypeOptions, glassesTypeSelectValue, glassesTypeValue } from "@/lib/glasses-type-options"
import { OrderFinalPrescriptionTab } from "@/components/orders/OrderFinalPrescriptionTab"
import i18n from "@/localization/i18n"

afterEach(cleanup)

const BUILT_IN = ["רחוק", "קרוב", "ביניים", "מולטיפוקל", "ביפוקל", "משרדיות", "My Slow"]

describe("glasses type options", () => {
  it("offers the built-in types while the clinic list is not loaded", () => {
    expect(glassesTypeOptions(undefined, undefined).map((option) => option.label)).toEqual(BUILT_IN)
    expect(glassesTypeOptions(undefined, undefined)[0]).toEqual({ value: "far", label: "רחוק" })
  })

  it("keeps built-in codes for built-in names and stores any other entry as its text", () => {
    expect(glassesTypeValue(" קרוב ")).toBe("read")
    expect(glassesTypeValue("מייסייט")).toBe("מייסייט")
    expect(glassesTypeOptions(["רחוק", "מייסייט"], undefined)).toEqual([
      { value: "far", label: "רחוק" },
      { value: "מייסייט", label: "מייסייט" },
    ])
  })

  it("still shows a deleted built-in type on an order that has it", () => {
    const list = BUILT_IN.filter((name) => name !== "משרדיות")
    const options = glassesTypeOptions(list, "office")
    expect(options.map((option) => option.label)).not.toContain(undefined)
    expect(options.at(-1)).toEqual({ value: "office", label: "משרדיות", notInList: true })
    expect(glassesTypeSelectValue("office")).toBe("office")
  })

  it("shows a value that was never in the list, or was renamed, as an extra choice", () => {
    expect(glassesTypeOptions(["רחוק", "קריאה"], "מרחק נוחות קריאה").at(-1)).toEqual({ value: "מרחק נוחות קריאה", label: "מרחק נוחות קריאה", notInList: true })
    expect(glassesTypeOptions([], "MUL")).toEqual([{ value: "mul", label: "מולטיפוקל", notInList: true }])
    expect(glassesTypeOptions(["רחוק"], "far")).toEqual([{ value: "far", label: "רחוק" }])
    expect(glassesTypeLabel("my_slow")).toBe("My Slow")
    expect(glassesTypeLabel(undefined)).toBe("")
  })
})

describe("order card glasses type", () => {
  const card = (add_type: string | undefined, glassesTypeNames?: string[]) =>
    render(<OrderFinalPrescriptionTab finalPrescriptionData={{ add_type } as any} onFinalPrescriptionChange={() => {}} isEditing={false} glassesTypeNames={glassesTypeNames} />)

  it("shows an order's saved type even when the clinic list no longer has it", async () => {
    await i18n.changeLanguage("he")
    card("office", ["רחוק", "קרוב"])
    expect(screen.getByRole("combobox", { name: "סוג משקפיים" }).textContent).toContain("משרדיות")
  })

  it("shows an imported value that was never in the list", async () => {
    await i18n.changeLanguage("he")
    card("מייסייט", ["רחוק"])
    expect(screen.getByRole("combobox", { name: "סוג משקפיים" }).textContent).toContain("מייסייט")
  })

  it("shows the placeholder when no type was chosen", async () => {
    await i18n.changeLanguage("en")
    card(undefined, [])
    expect(screen.getByRole("combobox", { name: "Glasses type" }).textContent).toContain("Glasses type")
  })
})

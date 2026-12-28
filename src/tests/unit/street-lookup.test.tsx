import React, { useState } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { StreetLookupInput } from "@/components/ui/street-lookup-input"
import { normalizePlaceName, searchStreets } from "@/lib/israel-streets"
import i18n from "@/localization/i18n"

const CITIES = [["1200", "מודיעין-מכבים-רעות "], ["696", "כפר חב\"ד"]]
const STREETS = [
  ["הרצל", "11", "official"], ["עמק  האלה", "12", "official"], ["ז'בוטינסקי זאב", "13", "official"],
  ["ז'בוטינסקי", 13, "synonym of 13"], ["ההרצליינים", "14", "official"], ["מודיעין", "9000", "official"],
]
const answer = (records: unknown) => ({ ok: true, json: async () => ({ success: true, result: { records } }) })
const request = vi.fn()

beforeEach(async () => {
  await i18n.changeLanguage("he")
  request.mockReset().mockImplementation(async (url: string) => answer(url.includes("city_code") ? STREETS : CITIES))
  vi.stubGlobal("fetch", request)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function show({ city = "מודיעין מכבים רעות", initial = "", disabled = false } = {}) {
  const onChange = vi.fn()
  function Form() {
    const [value, setValue] = useState(initial)
    return <><StreetLookupInput value={value} city={city} disabled={disabled} onChange={(next) => { onChange(next); setValue(next) }} /><input aria-label="next" /></>
  }
  render(<QueryClientProvider client={new QueryClient()}><Form /></QueryClientProvider>)
  return onChange
}
const field = () => screen.getByRole("combobox")
const names = async () => (await screen.findAllByRole("option")).map((option) => option.textContent)

test("a stored street stays as it is, and nothing is loaded until the field is used", async () => {
  const onChange = show({ initial: "הרצל פינת וייצמן, כניסה ב" })
  expect(request).not.toHaveBeenCalled()
  await userEvent.click(field())
  await names()
  await userEvent.tab()
  expect(field()).toHaveValue("הרצל פינת וייצמן, כניסה ב")
  expect(onChange).not.toHaveBeenCalled()
})

test("offers the city's streets, without the settlement itself, and fills the picked one", async () => {
  const onChange = show()
  await userEvent.click(field())
  expect(await names()).toEqual(["ההרצליינים", "הרצל", "ז'בוטינסקי זאב", "עמק האלה"])
  await userEvent.type(field(), "הרצל")
  expect(await names()).toEqual(["הרצל", "ההרצליינים"])
  await userEvent.keyboard("{ArrowDown}{Enter}")
  expect(onChange).toHaveBeenLastCalledWith("הרצל")
  expect(screen.queryByRole("listbox")).toBeNull()
})

test("free text is kept as typed, and Tab goes to the next field", async () => {
  const onChange = show()
  await userEvent.type(field(), "רחוב שלא קיים")
  expect(await screen.findByText(/יישמר כמו שהוקלד/)).toBeInTheDocument()
  // The X is skipped.
  await userEvent.tab()
  expect(screen.getByLabelText("next")).toHaveFocus()
  expect(onChange).toHaveBeenLastCalledWith("רחוב שלא קיים")
  expect(screen.queryByRole("status")).toBeNull()
})

test("typing still works without a city, in an unknown city and when the source is down", async () => {
  show({ city: "" })
  await userEvent.type(field(), "א")
  expect(screen.getByText(/בחרו עיר/)).toBeInTheDocument()
  expect(request).not.toHaveBeenCalled()
  cleanup()
  show({ city: "עיר דמיונית" })
  await userEvent.type(field(), "א")
  expect(await screen.findByText(/העיר לא נמצאה/)).toBeInTheDocument()
  cleanup()
  request.mockResolvedValue({ ok: false, status: 503 })
  const onChange = show()
  await userEvent.type(field(), "אלון")
  expect(await screen.findByText(/לא ניתן לטעון/, {}, { timeout: 4000 })).toBeInTheDocument()
  expect(onChange).toHaveBeenLastCalledWith("אלון")
})

test("only the city's code leaves the app", async () => {
  show({ initial: "כתובת פרטית 5" })
  await userEvent.click(field())
  await names()
  for (const [url] of request.mock.calls) {
    expect(new URL(url).origin).toBe("https://data.gov.il")
    expect(decodeURIComponent(url)).not.toContain("פרטית")
  }
})

test("names match whatever their quotes and hyphens, and by the names people use", () => {
  expect(normalizePlaceName("כפר חב\"ד")).toBe(normalizePlaceName("כפר חבד"))
  const streets = [{ name: "בן גוריון דוד", aliases: ["דוד בן-גוריון", "שד בן גוריון"] }, { name: "גוריון", aliases: [] }]
  expect(searchStreets(streets, "דוד בן גוריון").map((street) => street.name)).toEqual(["בן גוריון דוד"])
  expect(searchStreets(streets, "גוריון").map((street) => street.name)).toEqual(["גוריון", "בן גוריון דוד"])
})

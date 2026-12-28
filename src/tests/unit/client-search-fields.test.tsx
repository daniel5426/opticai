import React from "react"
import { act, fireEvent, render, renderHook, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import i18n from "@/localization/i18n"
import { ClientSearchFields } from "@/components/client-search-fields"
import { TableFiltersBar } from "@/components/table-filters-bar"
import {
  EMPTY_CLIENT_SEARCH,
  appendClientSearchParams,
  clientSearchExportFields,
  clientSearchUrlValues,
  parseClientSearchFields,
  tableSearchKey,
  useClientSearchFields,
} from "@/lib/client-search-fields"
import { TABLE_SEARCH_DEBOUNCE_MS } from "@/lib/list-page-search"

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

test("reads the URL fields and maps them to the backend params", () => {
  const fields = parseClientSearchFields({ firstName: "דנה", lastName: 7, idNumber: 12345674, phone: "  052-123  ", other: "x" })
  expect(fields).toEqual({ firstName: "דנה", lastName: "7", idNumber: "12345674", phone: "  052-123  " })
  const params = new URLSearchParams()
  appendClientSearchParams(params, fields)
  expect(Object.fromEntries(params)).toEqual({ client_first_name: "דנה", client_last_name: "7", client_national_id: "12345674", client_phone: "052-123" })
  expect(clientSearchExportFields(fields)).toEqual({ first_name: "דנה", last_name: "7", national_id: "12345674", phone: "052-123" })
  expect(clientSearchUrlValues(fields)).toEqual({ firstName: "דנה", lastName: "7", idNumber: "12345674", phone: "052-123" })
})

test("search keys tell apart free text and each field", () => {
  expect(tableSearchKey(" כהן ", EMPTY_CLIENT_SEARCH)).toBe("כהן")
  const byFirst = tableSearchKey("", { ...EMPTY_CLIENT_SEARCH, firstName: "דן" })
  const byLast = tableSearchKey("", { ...EMPTY_CLIENT_SEARCH, lastName: "דן" })
  expect(byFirst).not.toBe(byLast)
  expect(byFirst).not.toBe(tableSearchKey("דן", EMPTY_CLIENT_SEARCH))
})

test("commits the typed fields once after the debounce and follows outside changes", () => {
  const commit = vi.fn()
  const { result, rerender } = renderHook(({ committed }) => useClientSearchFields(committed, commit), {
    initialProps: { committed: EMPTY_CLIENT_SEARCH },
  })
  act(() => {
    result.current.setField("lastName", "כ")
    result.current.setField("lastName", "כהן ")
    result.current.setField("phone", "050")
  })
  act(() => { vi.advanceTimersByTime(TABLE_SEARCH_DEBOUNCE_MS - 1) })
  expect(commit).not.toHaveBeenCalled()
  act(() => { vi.advanceTimersByTime(1) })
  expect(commit).toHaveBeenCalledTimes(1)
  expect(commit).toHaveBeenCalledWith({ ...EMPTY_CLIENT_SEARCH, lastName: "כהן", phone: "050" })

  // Back button / link: the URL changes and the inputs follow without committing again.
  rerender({ committed: { ...EMPTY_CLIENT_SEARCH, firstName: "רון" } })
  expect(result.current.values).toEqual({ ...EMPTY_CLIENT_SEARCH, firstName: "רון" })
  act(() => { vi.advanceTimersByTime(TABLE_SEARCH_DEBOUNCE_MS) })
  expect(commit).toHaveBeenCalledTimes(1)
})

test.each([
  ["he", "rtl", ["שם משפחה", "שם פרטי", "טלפון", "ת\"ז"]],
  ["en", "ltr", ["Last name", "First name", "Phone", "ID number"]],
  ["fr", "ltr", ["Nom", "Prénom", "Téléphone", "N° d'identité"]],
])("shows four labelled fields in the toolbar in %s, each clearable", async (locale, direction, labels) => {
  vi.useRealTimers()
  await i18n.changeLanguage(locale)
  const onChange = vi.fn()
  const values = { firstName: "", lastName: "לוי", idNumber: "", phone: "" }
  const { container } = render(
    <TableFiltersBar searchFields={<ClientSearchFields values={values} onChange={onChange} />} onSearchChange={() => {}} searchPlaceholder="more" />,
  )
  const group = screen.getByRole("group", { name: i18n.t("clientSearch.groupLabel") })
  expect(group).toHaveAttribute("dir", direction)
  const inputs = within(group).getAllByRole("textbox")
  expect(inputs.map((input) => input.getAttribute("aria-label"))).toEqual(labels)
  expect(inputs[2]).toHaveAttribute("inputmode", "tel")
  // Tab follows the same order as the screen and the markup, and each field still edits its own key.
  act(() => inputs[0].focus())
  for (const next of inputs.slice(1)) {
    await userEvent.tab()
    expect(next).toHaveFocus()
  }
  fireEvent.change(inputs[2], { target: { value: "050" } })
  expect(onChange).toHaveBeenLastCalledWith("phone", "050")
  fireEvent.change(inputs[3], { target: { value: "123" } })
  expect(onChange).toHaveBeenLastCalledWith("idNumber", "123")
  // The fields come before the free-text search, so they sit at the reading start (right in Hebrew).
  const toolbarInputs = within(container.querySelector("[data-canvas-toolbar]") as HTMLElement).getAllByRole("textbox")
  expect(toolbarInputs).toHaveLength(5)
  expect(toolbarInputs[4]).toHaveAttribute("placeholder", "more")

  fireEvent.change(inputs[1], { target: { value: "דנה" } })
  expect(onChange).toHaveBeenLastCalledWith("firstName", "דנה")
  const clearButton = within(group).getByRole("button", { name: `${i18n.t("clear")} ${labels[0]}` })
  // Tab skips the X and goes on to the next field.
  expect(clearButton).toHaveAttribute("tabindex", "-1")
  fireEvent.click(clearButton)
  expect(onChange).toHaveBeenLastCalledWith("lastName", "")
  onChange.mockClear()
  fireEvent.keyDown(inputs[0], { key: "Escape" })
  expect(onChange).toHaveBeenCalledWith("lastName", "")
  await i18n.changeLanguage("he")
})

test("matches clients on screen like the backend: digits only, zeros and check digit optional", async () => {
  const { clientMatchesSearch } = await import("@/lib/client-search-fields")
  const dana = { first_name: "Dana", last_name: "Smithson", national_id: "012345674", phone_home: "03-555 1234", additional_phone: "+972-54-777-8888" }
  const levi = { first_name: "Johnny", last_name: "Levi", national_id: "3456789" }
  const by = (fields: Partial<typeof EMPTY_CLIENT_SEARCH>) => ({ ...EMPTY_CLIENT_SEARCH, ...fields })
  expect(clientMatchesSearch(dana, by({ firstName: "da", lastName: "SMITH" }))).toBe(true)
  expect(clientMatchesSearch(dana, by({ firstName: "da", lastName: "levi" }))).toBe(false)
  expect(clientMatchesSearch(dana, by({ idNumber: "12345674" }))).toBe(true)
  expect(clientMatchesSearch(dana, by({ phone: "054 777-8888" }))).toBe(true)
  expect(clientMatchesSearch(dana, by({ phone: "035551234" }))).toBe(true)
  expect(clientMatchesSearch(levi, by({ idNumber: "034567891" }))).toBe(true)
  expect(clientMatchesSearch(levi, by({ idNumber: "034567898" }))).toBe(false)
})

import React from "react"
import { act, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import i18n from "@/localization/i18n"
import { ClientSelectModal } from "@/components/ClientSelectModal"

// Stable objects: the dialog reloads whenever the clinic or filter changes.
const stable = vi.hoisted(() => ({
  user: { currentClinic: { id: 1 } },
  filter: { clinicId: 1 },
  select: { key: "clinic", value: "1", onChange: () => {}, placeholder: "", options: [], widthClassName: "" },
}))
vi.mock("@/contexts/UserContext", () => ({ useUser: () => stable.user }))
vi.mock("@/hooks/client/useCompanyClinicFilter", () => ({ useCompanyClinicFilter: () => stable.filter }))
vi.mock("@/components/CompanyClinicFilter", () => ({ useCompanyClinicSelect: () => stable.select }))
vi.mock("@/lib/db/clients-db", () => ({ getPaginatedClients: async () => ({ items: [], total: 0 }) }))

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

test("opens in the last name field and stays there when the menu behind it takes focus back", async () => {
  const modal = (isOpen: boolean) => <><button>menu</button><ClientSelectModal isOpen={isOpen} onClose={() => {}} onClientSelect={() => {}} /></>
  const { rerender } = render(modal(false))
  rerender(modal(true))
  const lastName = screen.getByRole("textbox", { name: i18n.t("clientSearch.lastName") })
  const firstName = screen.getByRole("textbox", { name: i18n.t("clientSearch.firstName") })
  expect(lastName).toHaveFocus()

  // The modal focuses itself after 100 ms, then the closing menu returns focus to its button.
  await act(async () => { await vi.advanceTimersByTimeAsync(150) })
  expect(lastName).toHaveFocus()
  act(() => { screen.getByText("menu").focus() })
  expect(lastName).toHaveFocus()

  // Moving to another field is never undone.
  act(() => { firstName.focus() })
  expect(firstName).toHaveFocus()
  await act(async () => { await vi.advanceTimersByTimeAsync(500) })
  act(() => { screen.getByText("menu").focus() })
  expect(screen.getByText("menu")).toHaveFocus()
})

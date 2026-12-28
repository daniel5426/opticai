import React from "react"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { RefractionTabsHeader } from "@/components/exam/shared/RefractionTabsHeader"
import { getTabsForCard, ensureTabsMetadataForRows } from "@/lib/exam-ui-metadata"
import i18n from "@/localization/i18n"

beforeEach(async () => { await i18n.changeLanguage("he") })
afterEach(cleanup)

const show = (tabTypes: string[], extra = {}) => {
  const props = { onTabChange: vi.fn(), onUpdateType: vi.fn(), onAddTab: vi.fn() }
  render(<RefractionTabsHeader title="Old Refraction" tabCount={tabTypes.length} activeTab={0} tabTypes={tabTypes} isEditing {...props} {...extra} />)
  return props
}

test("an unchosen tab says סוג, and a click offers the glasses types", async () => {
  const props = show([""])
  await userEvent.click(screen.getByRole("button", { name: "סוג" }))
  await userEvent.click(screen.getByRole("menuitem", { name: "רחוק" }))
  expect(props.onUpdateType).toHaveBeenCalledWith(0, "רחוק")
  expect(screen.queryByRole("menu")).toBeNull()
})

test("a click on the shown tab changes its type, and on another tab only shows it", async () => {
  const props = show(["קרוב", "ביפוקל"])
  await userEvent.click(screen.getByRole("button", { name: "ביפוקל" }))
  expect(props.onTabChange).toHaveBeenCalledWith(1)
  expect(screen.queryByRole("menu")).toBeNull()
  await userEvent.click(screen.getByRole("button", { name: "קרוב" }))
  await userEvent.click(screen.getByRole("menuitem", { name: "מולטיפוקל" }))
  expect(props.onUpdateType).toHaveBeenCalledWith(0, "מולטיפוקל")
})

test("nothing opens while the exam is not being edited", async () => {
  show([""], { isEditing: false })
  await userEvent.click(screen.getByRole("button", { name: "סוג" }))
  expect(screen.queryByRole("menu")).toBeNull()
})

test("a blank type stays blank, and a stored one is never changed", () => {
  const key = (tab: string) => `old-refraction-c1-${tab}`
  const tabs = (data: Record<string, unknown>) => getTabsForCard({ [key("t1")]: { card_instance_id: "t1", ...data } }, "old-refraction", "c1")
  expect(tabs({ r_glasses_type: "", l_glasses_type: "", r_sph: "-1" })[0].type).toBeUndefined()
  expect(tabs({ r_glasses_type: "רחוק", l_glasses_type: "רחוק" })[0].type).toBe("רחוק")
  // An old exam from before types were kept.
  expect(tabs({ r_sph: "-1" })[0].type).toBe("רחוק")
  const rows = [{ id: "row", cards: [{ id: "c1", type: "old-refraction" }] }] as any
  const stored = { [key("t1")]: { card_instance_id: "t1", r_glasses_type: "", l_glasses_type: "", r_sph: "-1" } }
  expect(ensureTabsMetadataForRows(stored, rows).examData[key("t1")]).toMatchObject({ r_glasses_type: "", l_glasses_type: "" })
})

import { expect, test } from "vitest"
import { getExamInputGridTemplate } from "@/components/exam/shared/examInputGrid"

test("REFLEX is no wider than an ordinary field but always fits its options", () => {
  const columns = [{ key: "sph" }, { key: "cyl" }, { key: "ax" }, { key: "reflex" }, { key: "pd_far", suffix: "mm" }]
  expect(getExamInputGridTemplate(columns, true)).toBe(
    "1fr 1.15fr minmax(2.5rem, 0.8fr) minmax(5rem, 1fr) minmax(3.5rem, 1.2fr)",
  )
  expect(getExamInputGridTemplate(columns, false)).toMatch(/^20px 1fr /)
})

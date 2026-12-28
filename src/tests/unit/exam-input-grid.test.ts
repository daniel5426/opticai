import { expect, test } from "vitest"
import { getExamInputGridTemplate } from "@/components/exam/shared/examInputGrid"

test("REFLEX is no wider than an ordinary field but always fits its options", () => {
  const columns = [{ key: "sph" }, { key: "cyl" }, { key: "ax" }, { key: "reflex" }, { key: "pd_far", suffix: "mm" }]
  expect(getExamInputGridTemplate(columns, true)).toBe(
    "1fr 1.15fr minmax(2.5rem, 0.8fr) minmax(5rem, 1fr) minmax(3.5rem, 1.2fr)",
  )
  expect(getExamInputGridTemplate(columns, false)).toMatch(/^20px 1fr /)
})

test("a lens model name gets more room than the lens type and the numbers", () => {
  const [type, model, bc] = getExamInputGridTemplate([{ key: "type" }, { key: "model" }, { key: "bc" }], true)
    .match(/[\d.]+(?=fr)/g)!.map(Number);
  expect(model).toBeGreaterThan(type);
  expect(type).toBeGreaterThan(bc);
});

test("VA is as wide as its longest value and does not grow with the card", () => {
  const [sph, va] = getExamInputGridTemplate([{ key: "sph" }, { key: "va" }], true).split(/ (?!\d+(?:\.\d+)?rem\))/);
  expect(sph).toContain("fr");
  expect(va).toBe("minmax(3.75rem, 5.25rem)");
});

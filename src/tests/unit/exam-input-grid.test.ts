import { expect, test } from "vitest"
import { getExamInputGridTemplate } from "@/components/exam/shared/examInputGrid"

test("REFLEX is no wider than an ordinary field but always fits its options", () => {
  const columns = [{ key: "sph" }, { key: "cyl" }, { key: "ax" }, { key: "reflex" }, { key: "pd_far", suffix: "mm" }]
  expect(getExamInputGridTemplate(columns, true)).toBe(
    "minmax(4.5rem, 1fr) minmax(3.5rem, 1.15fr) minmax(2.5rem, 0.8fr) minmax(5rem, 1fr) minmax(3.5rem, 1.2fr)",
  )
  expect(getExamInputGridTemplate(columns, false)).toMatch(/^20px minmax\(4\.5rem, 1fr\) /)
})

test("a lens model name gets more room than the lens type and the numbers", () => {
  const [type, model, bc] = getExamInputGridTemplate([{ key: "type" }, { key: "model" }, { key: "bc" }], true)
    .match(/[\d.]+(?=fr)/g)!.map(Number);
  expect(model).toBeGreaterThan(type);
  expect(type).toBeGreaterThan(bc);
});

test("every field keeps room for its longest value, and VA does not grow with the card", () => {
  const template = getExamInputGridTemplate(["sph", "cyl", "pris", "base", "ad", "j", "va"].map(key => ({ key })), true);
  expect(template.match(/minmax\([\d.]+rem, [\d.]+fr\)/g)).toHaveLength(6);
  expect(template).toMatch(/ 4\.5rem$/);
});

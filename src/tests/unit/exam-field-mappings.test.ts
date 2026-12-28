import { describe, expect, it, test } from "vitest";
import { ExamFieldMapper } from "@/lib/exam-field-mappings";

describe("ExamFieldMapper", () => {
  test("copies standardized PD fields into final prescription", () => {
    const copied = ExamFieldMapper.copyData(
      {
        r_pd_far: 31,
        l_pd_far: 30,
        comb_pd_far: 61,
        r_pd_close: 29,
        l_pd_close: 28,
        comb_pd_close: 57,
      },
      {},
      "subjective",
      "final-prescription",
    );

    expect(copied).toMatchObject({
      r_pd_far: 31,
      l_pd_far: 30,
      comb_pd_far: 61,
      r_pd_close: 29,
      l_pd_close: 28,
      comb_pd_close: 57,
    });
  });

  test("copies final prescription prism/base into final subjective", () => {
    const copied = ExamFieldMapper.copyData(
      {
        r_pris: 1.5,
        r_base: "UP",
        l_pris: 2,
        l_base: "OUT",
      },
      {
        r_pris: 9,
        r_base: "IN",
      },
      "final-prescription",
      "final-subjective",
    );

    expect(copied).toMatchObject({
      r_pris: 1.5,
      r_base: "UP",
      l_pris: 2,
      l_base: "OUT",
    });
  });

  test("clears final subjective combined J value", () => {
    expect(
      ExamFieldMapper.clearData({ comb_j: "J1" }, "final-subjective"),
    ).toMatchObject({
      comb_j: "",
    });
  });

  test("copies addition combined J value", () => {
    const copied = ExamFieldMapper.copyData(
      {
        r_j: "J1",
        l_j: "J2",
        comb_j: "J1+",
      },
      {},
      "addition",
      "addition",
    );

    expect(copied).toMatchObject({
      r_j: "J1",
      l_j: "J2",
      comb_j: "J1+",
    });
  });
});

describe("copying and clearing whole cards", () => {
  it("writes only what the copy changes, and never the imported source record", () => {
    const target = { r_sph: "-1.00", r_high: null, opticplus_source: { key: "4" }, card_instance_id: "f1" };
    const changes = ExamFieldMapper.copyChanges({ r_sph: "-2.00" }, target, "objective", "final-prescription");
    expect(changes).toContainEqual(["r_sph", "-2.00"]);
    expect(changes.map(([field]) => field)).not.toEqual(expect.arrayContaining(["r_high"]));
    expect(changes.map(([field]) => field)).not.toEqual(expect.arrayContaining(["opticplus_source"]));
  });

  it.each([
    ["anamnesis", { allergies: "Dust", contact_lens_wear: true }],
    ["keratometer", { r_k1: 7.8, r_k1_d: 43.25 }],
    ["subjective", { r_ph: "6/6", l_j: "J1" }],
    ["softoptic-details", { slit_lamp: "Clear" }],
  ] as const)("%s: every field is copied and cleared", (type, data) => {
    const source = { ...data, card_instance_id: "a", layout_instance_id: 1 };
    const pasted = Object.fromEntries(ExamFieldMapper.copyChanges(source, { card_instance_id: "b" }, type, type).filter(([, value]) => value as unknown !== ""));
    expect(pasted).toEqual(Object.fromEntries(Object.entries(data).map(([field, value]) => [field, typeof value === "boolean" ? value : String(value)])));
    const cleared = ExamFieldMapper.clearData(source, type);
    for (const field of Object.keys(data)) expect(cleared[field]).toBe("");
    expect(cleared).not.toHaveProperty("card_instance_id");
  });

  it("copies both names of the horizontal prism from a card that has one", () => {
    const target = { r_pris: "1", r_pr_h: "1", r_base: "BI", r_base_h: "BI" };
    expect(ExamFieldMapper.copyData({ r_pr_h: "3", r_base_h: "BO" }, target, "old-refraction-extension", "subjective"))
      .toMatchObject({ r_pris: "3", r_pr_h: "3", r_base: "BO", r_base_h: "BO" });
    expect(ExamFieldMapper.copyData({ r_sph: "-1.00" }, target, "final-prescription", "subjective"))
      .toMatchObject({ r_pris: "", r_pr_h: "", r_base: "", r_base_h: "" });
  });
});

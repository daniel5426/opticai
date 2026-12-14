import { describe, expect, it } from "vitest";
import i18n from "@/localization/i18n";
import { extractExamPrescription, examHasComponent, type ExamPrintPage } from "@/lib/exam-prescription-print/model";
import { renderPrescriptionHtml } from "@/lib/exam-prescription-print/render";
import { prescriptionPrintMessage } from "@/lib/exam-prescription-print";
import translations from "@/localization/exam-prescription-print.json";

const layout = (...types: string[]) => JSON.stringify({ version: 2, items: types.map((type, index) => ({ id: `${type}-${index}`, type })) });
const page = (exam: ExamPrintPage["exam"], exam_data: Record<string, any>, layoutData?: string | null): ExamPrintPage => ({
  exam,
  instances: [{ instance: { layout_data: layoutData ?? null }, layout: { layout_data: null }, exam_data }],
});
// A new exam keeps an empty plain entry for every component, whether or not its layout has the card.
const placeholders = { "final-prescription": { layout_instance_id: 1 }, "contact-lens-exam": { layout_instance_id: 1 } };
const strip = (value: string) => value.replace(/‎/g, "");
const he = i18n.getFixedT("he");

describe("extractExamPrescription", () => {
  it("reads a glasses exam's final prescription card, its PD and combined values", () => {
    const result = extractExamPrescription(
      page({ type: "exam" }, {
        ...placeholders,
        "final-prescription-final-prescription-17": { r_sph: -2.5, r_cyl: -0.75, r_ax: 90, l_sph: 1, r_ad: 2, l_ad: 2, r_pd_far: 31.5, l_pd: 32, r_va: "6/6", comb_va: "6/6", comb_pd_far: 63.5, add_type: "mul" },
      }, layout("final-prescription")),
    );
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    const column = (key: string) => result.data.columns.find((entry) => entry.key === key)!;
    expect(strip(column("sph").r)).toBe("-2.50");
    expect(strip(column("sph").l)).toBe("+1.00");
    expect(column("ax").r).toBe("90");
    expect(strip(column("add").l)).toBe("+2.00");
    expect([column("pd").r, column("pd").l]).toEqual(["31.5", "32"]);
    expect(result.data.columns.map((entry) => entry.key)).toEqual(["sph", "cyl", "ax", "add", "prism", "base", "va", "pd"]);
    expect(result.data.combined).toEqual([{ labelKey: "combinedVa", value: "6/6" }, { labelKey: "combinedPd", value: "63.5" }]);
    expect(result.data.glassesType).toBe("mul");
  });

  it("reads an imported OptiTech glasses exam's plain final-prescription entry", () => {
    const result = extractExamPrescription(
      page({ type: "exam", test_name: "OptiTech Glasses Exam" }, {
        "final-prescription": { r_sph: -4.5, l_sph: -4.5, r_cyl: -1.75, r_ax: 13, card_instance_id: "final-prescription-1" },
        "optitech-prescription": { PPDDistA: "51.0" },
      }, layout("old-refraction", "final-prescription", "optitech-prescription")),
    );
    expect(result.status).toBe("ok");
  });

  it("calls an OptiTech glasses exam without the entry empty, since its card shows the final prescription", () => {
    const result = extractExamPrescription(page({ type: "exam", test_name: "OptiTech Glasses Exam" }, { "optitech-prescription": { AddBaseR: "0" } }, layout("optitech-prescription")));
    expect(result).toEqual({ status: "empty", kind: "glasses" });
  });

  it("reads a contact-lens exam's lens prescription with the brand from the lens details", () => {
    const result = extractExamPrescription(
      page({ type: "opticlens", test_name: "OptiTech Contact Lens Exam" }, {
        "contact-lens-exam": { r_bc: 86, r_diam: 14.2, r_sph: -3, l_sph: -2.75, comb_va: "6/6" },
        "contact-lens-details": { r_model: "Acuvue Oasys", l_model: "Acuvue Oasys" },
      }, layout("contact-lens-exam")),
    );
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.kind).toBe("contact");
    const keys = result.data.columns.map((entry) => entry.key);
    expect(keys).toEqual(["bc", "dia", "sph", "cyl", "ax", "add", "va", "brand"]);
    expect(result.data.columns.find((entry) => entry.key === "brand")).toMatchObject({ r: "Acuvue Oasys", l: "Acuvue Oasys", text: true });
    // OptiTech keeps BC without its point.
    expect(result.data.columns.find((entry) => entry.key === "bc")!.r).toBe("8.6");
  });

  it("reads a SoftOptic contact-lens fit's fitted lenses, as OpticSoft shows them", () => {
    const result = extractExamPrescription(
      page({ type: "contact_fit" }, {
        "old-contact-lenses": { r_bc: 86, r_sph: -3, l_sph: -3.25, r_model: "DISPO AIR TORIC", r_lens_type: "רכות" },
      }, layout("old-contact-lenses", "over-refraction")),
    );
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data.columns.find((entry) => entry.key === "bc")!.r).toBe("8.6");
    expect(result.data.columns.find((entry) => entry.key === "brand")!.r).toBe("DISPO AIR TORIC");
  });

  it("is missing when the layout has no final prescription card, even with the empty plain entry", () => {
    expect(extractExamPrescription(page({ type: "exam" }, placeholders, layout("anamnesis", "subjective")))).toEqual({ status: "missing", kind: "glasses" });
    expect(extractExamPrescription(page({ type: "softoptic_contact_check" }, { "contact-lens-details": { r_lens_type: "0" } }))).toEqual({ status: "missing", kind: "contact" });
  });

  it("is empty when the card is in the layout but holds no prescription", () => {
    const empty = page({ type: "exam" }, { ...placeholders, "final-prescription-final-prescription-9": { card_instance_id: "x", r_sph: "" } }, layout("final-prescription"));
    expect(extractExamPrescription(empty)).toEqual({ status: "empty", kind: "glasses" });
  });

  it("prints the contact-lens card of a contact-lens layout saved as an exam", () => {
    const result = extractExamPrescription(page({ type: "exam" }, { ...placeholders, "contact-lens-exam-contact-lens-exam-1": { r_sph: -1 } }, layout("contact-lens-exam")));
    expect(result.status === "ok" && result.kind).toBe("contact");
  });

  it("finds a card in the rows-of-cards layout format", () => {
    const rows = JSON.stringify({ rows: [{ id: "row-1", cards: [{ id: "final-prescription-5", type: "final-prescription" }] }] });
    expect(examHasComponent(page({ type: "exam" }, placeholders, rows), "final-prescription")).toBe(true);
  });
});

describe("prescription print messages", () => {
  it("names the missing glasses card and points to the exam layouts", () => {
    expect(prescriptionPrintMessage(he, { status: "missing", kind: "glasses" })?.description).toBe(
      "הרכיב 'מרשם סופי' לא קיים בבדיקה זו — ניתן להוסיף אותו דרך פריסות בדיקה",
    );
  });

  it("says the contact-lens card is empty", () => {
    expect(prescriptionPrintMessage(he, { status: "empty", kind: "contact" })?.description).toBe("אין מידע ברכיב 'מרשם סופי עדשות מגע'");
    expect(prescriptionPrintMessage(he, { status: "empty", kind: "glasses" })?.description).toBe("אין מידע ברכיב 'מרשם סופי'");
  });

  it("ships every string in Hebrew, English and French", () => {
    const keys = (value: object, prefix = ""): string[] =>
      Object.entries(value).flatMap(([key, item]) => (typeof item === "object" ? keys(item, `${prefix}${key}.`) : [`${prefix}${key}`]));
    const hebrew = keys(translations.he).sort();
    expect(keys(translations.en).sort()).toEqual(hebrew);
    expect(keys(translations.fr).sort()).toEqual(hebrew);
  });
});

describe("renderPrescriptionHtml", () => {
  const data = extractExamPrescription(page({ type: "exam" }, { "final-prescription-final-prescription-1": { r_sph: -1, l_sph: -1.25 } }, layout("final-prescription")));
  if (data.status !== "ok") throw new Error("expected a prescription");
  const html = renderPrescriptionHtml(
    {
      data: data.data,
      branch: { name: "סניף <מרכז>", address: "הרצל 1, תל אביב", phone: "03-1234567", logo: "javascript:alert(1)" },
      clientName: "כהן דנה",
      clientIdNumber: "123456782",
      examDate: "01/12/2026",
      examiner: "ד\"ר לוי",
      printedDate: "14/12/2026",
    },
    he,
    "he",
    "rtl",
  );

  it("is a Hebrew RTL document with the branch, client and exam, without signature lines", () => {
    expect(html).toContain('<html dir="rtl" lang="he">');
    expect(html).toContain("סניף &lt;מרכז&gt;");
    expect(html).toContain("03-1234567");
    expect(html).toContain("123456782");
    expect(html).toContain("מרשם משקפיים");
    expect(html).toContain("תאריך הדפסה");
    expect(html).toContain("14/12/2026");
    expect(html).not.toContain("class=\"sign\"");
    expect(html).toContain("<th>SPH</th>");
  });

  it("keeps only a web or embedded logo", () => {
    expect(html).not.toContain("<img");
  });
});

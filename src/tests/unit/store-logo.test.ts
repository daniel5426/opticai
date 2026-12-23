import PizZip from "pizzip";
import { afterEach, describe, expect, it, vi } from "vitest";
import translations from "@/localization/store-logo.json";
import { buildReferralPrintModel, renderReferralPdfHtml, type LoadedReferralExportContext } from "@/lib/referral-docx";
import { buildReferralWord } from "@/lib/referral-docx/render-referral-word";
import { buildContactOrderPrintModel, buildRegularOrderPrintModel, renderOrderPdfHtml, type LoadedOrderExportContext } from "@/lib/order-docx";
import { buildOrderForm } from "@/lib/order-docx/order-form";
import { orderFormDocxBytes } from "@/lib/order-docx/render-order-word";
import { renderPrescriptionHtml } from "@/lib/exam-prescription-print";
import { contentBounds, loadPrintLogo, LogoFileError, logoSizeMm, prepareLogoFile, type PrintLogo } from "@/lib/print/print-logo";

const logo: PrintLogo = { src: "data:image/png;base64,iVBORw0KGgo=", width: 48, height: 12 };
const clinic = { id: 2, company_id: 1, name: "אופטיקה <דוגמה>", unique_id: "x", clinic_address: "הרצל 1", clinic_city: "חיפה", phone_number: "04-1234567", email: "shop@example.test" };

const referral = (withLogo: PrintLogo | null) => buildReferralPrintModel({
  referral: { id: 44, client_id: 7, clinic_id: 2, date: "2026-04-30", recipient: "רופא עיניים", referral_data: {} },
  clinic, company: null, logo: withLogo,
} as unknown as LoadedReferralExportContext);

const order = (kind: "regular" | "contact", withLogo: PrintLogo | null) => {
  const context = {
    kind, order: { id: 5, clinic_id: 2, order_data: {} }, lineItems: [], clinicsById: { 2: clinic }, logo: withLogo,
  } as unknown as LoadedOrderExportContext;
  return kind === "contact" ? buildContactOrderPrintModel(context) : buildRegularOrderPrintModel(context);
};

const wordFiles = {
  referral: (withLogo: PrintLogo | null) => buildReferralWord(referral(withLogo)),
  regular: (withLogo: PrintLogo | null) => new PizZip(orderFormDocxBytes(buildOrderForm("regular", order("regular", withLogo)))),
  contact: (withLogo: PrintLogo | null) => new PizZip(orderFormDocxBytes(buildOrderForm("contact", order("contact", withLogo)))),
};
const prints = {
  referral: (withLogo: PrintLogo | null) => renderReferralPdfHtml(referral(withLogo)),
  regular: (withLogo: PrintLogo | null) => renderOrderPdfHtml({ kind: "regular", data: order("regular", withLogo) }),
  contact: (withLogo: PrintLogo | null) => renderOrderPdfHtml({ kind: "contact", data: order("contact", withLogo) }),
  prescription: (withLogo: PrintLogo | null) => renderPrescriptionHtml({
    data: { kind: "glasses", columns: [], combined: [] }, branch: { name: clinic.name, logo: withLogo },
    clientName: "", clientIdNumber: "", examDate: "", examiner: "", printedDate: "",
  }, (key) => key, "he", "rtl"),
};

describe("printouts", () => {
  it.each(Object.entries(prints))("%s carries the logo in its own proportions", (_, render) => {
    const page = new DOMParser().parseFromString(render(logo), "text/html");
    const image = page.querySelector("img")!;
    expect(image.getAttribute("src")).toBe(logo.src);
    expect(image.getAttribute("style")).toBe("width:48mm;height:12mm");
    expect(page.body.textContent).toContain("אופטיקה <דוגמה>");
  });

  it.each(Object.entries(prints))("%s keeps its plain heading without a logo", (_, render) => {
    const page = new DOMParser().parseFromString(render(null), "text/html");
    expect(page.querySelector("img, .letterhead")).toBeNull();
  });

  it.each(Object.entries(wordFiles))("the %s Word file holds the logo and stays valid", (_, build) => {
    const zip = build(logo);
    const xml = zip.file("word/document.xml")!.asText();
    const relations = zip.file("word/_rels/document.xml.rels")!.asText();
    const id = xml.match(/r:embed="([^"]+)"/)![1];
    expect(relations).toContain(`Id="${id}"`);
    expect(relations).toContain('Target="media/logo.png"');
    expect(zip.file("[Content_Types].xml")!.asText()).toContain('Extension="png"');
    expect(zip.file("word/media/logo.png")!.asUint8Array().slice(1, 4)).toEqual(new Uint8Array([0x50, 0x4e, 0x47]));
    // 48 × 12 mm, in the units Word counts pictures in.
    expect(xml).toContain('<wp:extent cx="1728000" cy="432000"/>');
    for (const part of [xml, relations]) {
      expect(new DOMParser().parseFromString(part, "application/xml").querySelector("parsererror")).toBeNull();
    }
  });

  it.each(Object.entries(wordFiles))("the %s Word file has no picture without a logo", (_, build) => {
    const zip = build(null);
    expect(zip.file("word/media/logo.png")).toBeNull();
    expect(zip.file("word/document.xml")!.asText()).not.toContain("<w:drawing>");
    expect(zip.file("[Content_Types].xml")!.asText()).not.toContain("png");
  });
});

describe("logo picture", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("fits wide, square and tall logos without stretching them", () => {
    expect(logoSizeMm(1200, 300)).toEqual({ width: 48, height: 12 });
    expect(logoSizeMm(500, 500)).toEqual({ width: 18, height: 18 });
    expect(logoSizeMm(300, 600)).toEqual({ width: 9, height: 18 });
  });

  it("never stops a printout: a logo that cannot be read is left out, and tried again next time", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const request = vi.fn().mockRejectedValueOnce(new TypeError("offline")).mockResolvedValue({ ok: false, status: 400 });
    vi.stubGlobal("fetch", request);
    expect(await loadPrintLogo("https://files.test/a.png?token=1")).toBeNull();
    expect(await loadPrintLogo("https://files.test/a.png?token=2")).toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
    expect(await loadPrintLogo(null)).toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("finds the drawing inside white and transparent margins", () => {
    const data = new Uint8ClampedArray(5 * 4 * 4).fill(255);
    data.fill(0, 0, 4); // a transparent corner
    data.set([10, 20, 30, 255], (1 * 5 + 2) * 4);
    data.set([10, 20, 30, 255], (2 * 5 + 3) * 4);
    expect(contentBounds({ data, width: 5, height: 4 })).toEqual({ x: 2, y: 1, width: 2, height: 2 });
    // A logo that is all white is kept whole.
    expect(contentBounds({ data: new Uint8ClampedArray(16).fill(255), width: 2, height: 2 })).toEqual({ x: 0, y: 0, width: 2, height: 2 });
  });

  it("refuses files that are not pictures, too large, or damaged", async () => {
    const problem = (file: File) => prepareLogoFile(file).then(() => null, (reason) => reason instanceof LogoFileError && reason.problem);
    expect(await problem(new File(["x"], "a.pdf", { type: "application/pdf" }))).toBe("type");
    const large = new File(["x"], "a.png", { type: "image/png" });
    Object.defineProperty(large, "size", { value: 11 * 1024 * 1024 });
    expect(await problem(large)).toBe("size");
    vi.stubGlobal("URL", { createObjectURL: () => "blob:x", revokeObjectURL: () => {} });
    vi.stubGlobal("Image", class { naturalWidth = 0; naturalHeight = 0; decode = () => Promise.reject(new Error("damaged")); });
    expect(await problem(new File(["x"], "a.png", { type: "image/png" }))).toBe("unreadable");
  });

  it("ships every string in Hebrew, English and French", () => {
    const keys = Object.keys(translations.he).sort();
    expect(Object.keys(translations.en).sort()).toEqual(keys);
    expect(Object.keys(translations.fr).sort()).toEqual(keys);
  });
});

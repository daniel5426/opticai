import { findExamComponentData } from "@/lib/exam-component-data";
import { optitechExamKind } from "@/lib/optitech-exam-tabs";
import { softopticContactLensExam } from "@/lib/softoptic-contact-lens";
import { normalizeOrderGlassesType, type OrderGlassesType } from "@/lib/addition-add-sources";
import { formatAxis, formatOpticalNumber, formatPlainNumber, toDisplayString } from "@/lib/order-docx/formatters";

/**
 * The final prescription of one exam, read from its page data for printing.
 * A glasses exam prints its "מרשם סופי" card (final-prescription), a contact-lens exam its
 * "מרשם סופי עדשות מגע" card (contact-lens-exam). Imported exams keep these cards under the
 * plain component key; SoftOptic contact-lens fits keep the fitted lenses on old-contact-lenses.
 */

export type PrescriptionPrintKind = "glasses" | "contact";

type Bucket = Record<string, any>;
type PageInstance = {
  instance?: { layout_data?: unknown } | null;
  layout?: { layout_data?: unknown } | null;
  exam_data?: Bucket | null;
};
export type ExamPrintPage = {
  exam?: { type?: string | null; test_name?: string | null } | null;
  instances?: PageInstance[] | null;
};

export const PRESCRIPTION_COMPONENT: Record<PrescriptionPrintKind, string> = {
  glasses: "final-prescription",
  contact: "contact-lens-exam",
};

const CONTACT_EXAM_TYPES = new Set(["opticlens", "contact_fit", "softoptic_contact_check", "softoptic_contact_order"]);
// SoftOptic's fit screen keeps the lenses being fitted on this card.
const SOFTOPTIC_FIT_LENSES = "old-contact-lenses";

/** A cell of the printed table: the column key and its value per eye. */
export interface PrescriptionColumn {
  key: string;
  /** Printed as is (SPH, CYL…) unless `labelKey` names a translated label. */
  label?: string;
  labelKey?: string;
  r: string;
  l: string;
  /** Text columns (lens brand, type) read in the document's direction. */
  text?: boolean;
}

export interface PrescriptionPrintData {
  kind: PrescriptionPrintKind;
  columns: PrescriptionColumn[];
  /** Values for both eyes together (combined VA, total PD), by translated label key. */
  combined: Array<{ labelKey: string; value: string }>;
  glassesType?: OrderGlassesType;
}

export type ExamPrescriptionResult =
  | { status: "missing"; kind: PrescriptionPrintKind }
  | { status: "empty"; kind: PrescriptionPrintKind }
  | { status: "ok"; kind: PrescriptionPrintKind; data: PrescriptionPrintData };

const filled = (value: unknown) => value !== undefined && value !== null && String(value).trim() !== "";

/** The prescription an exam is for, by its type: contact-lens exams (own or imported) print the lens prescription. */
export function examPrescriptionKind(exam?: ExamPrintPage["exam"]): PrescriptionPrintKind {
  if (CONTACT_EXAM_TYPES.has(exam?.type || "")) return "contact";
  return optitechExamKind(exam) === "contact" ? "contact" : "glasses";
}

function parseLayout(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/** Every card type a layout places, in either layout format (rows of cards, or grid items). */
function layoutCardTypes(layout: unknown): Set<string> {
  const types = new Set<string>();
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    if (typeof record.type === "string") types.add(record.type);
    for (const child of [record.rows, record.cards, record.items, record.children, record.tabs]) walk(child);
  };
  walk(parseLayout(layout));
  return types;
}

/**
 * Whether the exam has the card at all. New exams keep an empty plain entry for every component,
 * so for them only the layout, or a card-specific entry, counts. An imported exam has no layout
 * and keeps the cards it has under their plain key.
 */
export function examHasComponent(page: ExamPrintPage, type: string): boolean {
  const kind = optitechExamKind(page.exam);
  // The OptiTech glasses and contact-lens cards show these components inside them.
  if (kind === "glasses" && type === PRESCRIPTION_COMPONENT.glasses) return true;
  if (kind === "contact" && type === PRESCRIPTION_COMPONENT.contact) return true;
  return (page.instances || []).some((entry) => {
    const data = entry?.exam_data || {};
    if (Object.keys(data).some((key) => key.startsWith(`${type}-`))) return true;
    const layouts = [entry?.instance?.layout_data, entry?.layout?.layout_data].filter(Boolean);
    if (layouts.some((layout) => layoutCardTypes(layout).has(type))) return true;
    return layouts.length === 0 && Boolean(data[type]) && typeof data[type] === "object";
  });
}

const eyeValues = (block: Bucket, field: string | string[], format: (value: any) => string) => {
  const fields = Array.isArray(field) ? field : [field];
  const read = (eye: "r" | "l") => {
    const name = fields.find((candidate) => filled(block[`${eye}_${candidate}`]));
    return name ? format(block[`${eye}_${name}`]) : "";
  };
  return { r: read("r"), l: read("l") };
};

function glassesColumns(block: Bucket): PrescriptionColumn[] {
  const columns: PrescriptionColumn[] = [
    { key: "sph", label: "SPH", ...eyeValues(block, "sph", formatOpticalNumber) },
    { key: "cyl", label: "CYL", ...eyeValues(block, "cyl", formatOpticalNumber) },
    { key: "ax", label: "AX", ...eyeValues(block, "ax", formatAxis) },
    { key: "add", label: "ADD", ...eyeValues(block, "ad", formatOpticalNumber) },
    { key: "prism", label: "PRISM", ...eyeValues(block, "pris", formatPlainNumber) },
    { key: "base", label: "BASE", ...eyeValues(block, "base", toDisplayString) },
    { key: "va", label: "VA", ...eyeValues(block, "va", toDisplayString) },
    // Older prescriptions kept the far PD as r_pd / l_pd.
    { key: "pd", label: "PD", ...eyeValues(block, ["pd_far", "pd"], formatPlainNumber) },
  ];
  // Shown only when measured, so a plain prescription keeps the familiar columns.
  const optional: PrescriptionColumn[] = [
    { key: "pd_near", labelKey: "pdNear", ...eyeValues(block, "pd_close", formatPlainNumber) },
    { key: "high", labelKey: "height", ...eyeValues(block, "high", formatPlainNumber) },
  ];
  return [...columns, ...optional.filter((column) => column.r || column.l)];
}

function contactColumns(block: Bucket, details: Bucket): PrescriptionColumn[] {
  const lens = (field: string[]) => {
    const values = eyeValues(details, field, toDisplayString);
    const own = eyeValues(block, field, toDisplayString);
    // What the prescription card itself names wins over the lens details card.
    return { r: own.r || values.r, l: own.l || values.l };
  };
  const columns: PrescriptionColumn[] = [
    { key: "bc", label: "BC", ...eyeValues(block, "bc", formatPlainNumber) },
    { key: "dia", label: "DIA", ...eyeValues(block, "diam", formatPlainNumber) },
    { key: "sph", label: "SPH", ...eyeValues(block, "sph", formatOpticalNumber) },
    { key: "cyl", label: "CYL", ...eyeValues(block, "cyl", formatOpticalNumber) },
    { key: "ax", label: "AX", ...eyeValues(block, "ax", formatAxis) },
    { key: "add", label: "ADD", ...eyeValues(block, "read_ad", formatOpticalNumber) },
    { key: "va", label: "VA", ...eyeValues(block, "va", toDisplayString) },
  ];
  const optional: PrescriptionColumn[] = [
    { key: "brand", labelKey: "brand", text: true, ...lens(["model", "brand"]) },
    { key: "type", labelKey: "lensType", text: true, ...lens(["lens_type", "type"]) },
    { key: "supplier", labelKey: "manufacturer", text: true, ...lens(["supplier", "manufacturer"]) },
  ];
  return [...columns, ...optional.filter((column) => column.r || column.l)];
}

/** The exam's prescription for printing, or why there is none: no such card, or a card left empty. */
export function extractExamPrescription(page: ExamPrintPage): ExamPrescriptionResult {
  let kind = examPrescriptionKind(page.exam);
  const softopticFit = page.exam?.type === "contact_fit";
  const has = (which: PrescriptionPrintKind) =>
    examHasComponent(page, PRESCRIPTION_COMPONENT[which]) || (which === "contact" && softopticFit && examHasComponent(page, SOFTOPTIC_FIT_LENSES));

  if (!has(kind)) {
    // A layout made for the other prescription (a contact-lens layout saved as an exam) prints that one.
    const other: PrescriptionPrintKind = kind === "glasses" ? "contact" : "glasses";
    if (!has(other)) return { status: "missing", kind };
    kind = other;
  }

  const read = (type: string) => findExamComponentData({ instances: (page.instances || []) as any }, type) as Bucket | undefined;
  let block = read(PRESCRIPTION_COMPONENT[kind]);
  if (!block && kind === "contact" && softopticFit) block = read(SOFTOPTIC_FIT_LENSES);
  // Imported lenses keep OptiTech/OpticSoft's raw values (BC 86 for 8.6, VA without its "6/"); print them as read.
  const imported = softopticFit || optitechExamKind(page.exam) === "contact";
  if (kind === "contact" && block && imported) block = softopticContactLensExam(block) as Bucket;

  const columns = block
    ? kind === "glasses"
      ? glassesColumns(block)
      : contactColumns(block, read("contact-lens-details") || {})
    : [];
  const powers = columns.filter((column) => !column.text);
  if (!block || !powers.some((column) => column.r || column.l)) return { status: "empty", kind };

  const combined =
    kind === "glasses"
      ? [
          { labelKey: "combinedVa", value: toDisplayString(block.comb_va) },
          { labelKey: "combinedPd", value: formatPlainNumber(block.comb_pd_far ?? block.comb_pd) },
          { labelKey: "combinedPdNear", value: formatPlainNumber(block.comb_pd_close) },
        ]
      : [{ labelKey: "combinedVa", value: toDisplayString(block.comb_va) }];

  return {
    status: "ok",
    kind,
    data: {
      kind,
      columns,
      combined: combined.filter((entry) => entry.value),
      glassesType: kind === "glasses" ? normalizeOrderGlassesType(block.add_type) : undefined,
    },
  };
}

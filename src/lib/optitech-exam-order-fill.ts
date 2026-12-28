import type { OrderGlassesType } from "@/lib/addition-add-sources";
import { findExamComponentData } from "@/lib/exam-component-data";
import { optitechExamKind } from "@/lib/optitech-exam-tabs";
import { optitechRoleGlassesType } from "@/lib/optitech-order-glasses-type";
import { deriveKeratometerAvgAndCyl } from "@/utils/keratometer-utils";

/**
 * What a new order takes from an imported OptiTech exam beyond its system cards
 * (final-prescription, contact-lens-exam, …), which the order already reads.
 *
 * OptiTech keeps some order-relevant values in its own blocks: the glasses it prescribed
 * (lens-specification rows: role, model, material, …), contact-lens keratometry and
 * Schirmer (optitech-contact-measurements), and the contact lenses (contact-lens-details,
 * a card the order reads only from another order). Read-time only: the exam is not changed.
 */

type Bucket = Record<string, any>;
type PageData = { exam?: { test_name?: string | null } | null; instances?: { exam_data?: Bucket | null }[] } | null | undefined;

export interface OptitechExamOrderFill {
  /** The glasses type the exam's glasses stand for, when they all stand for one. */
  glassesType?: OrderGlassesType;
  /** The order's lens section, from the exam's glasses row. */
  lens?: Bucket;
  /** The lens row's comment, for the order's lens notes. */
  lensNotes?: string;
  keratometer?: Bucket;
  schirmer?: Bucket;
  contactDetails?: Bucket;
}

const present = (value: unknown) => value != null && String(value).trim() !== "" && String(value).trim() !== "0";
const text = (value: unknown) => (present(value) ? String(value).trim() : undefined);
const number = (value: unknown) => {
  const parsed = Number(String(value ?? "").trim().replace(",", "."));
  return present(value) && Number.isFinite(parsed) ? parsed : undefined;
};

function blocks(page: PageData): Array<[string, Bucket]> {
  return (page?.instances || []).flatMap((instance) =>
    Object.entries(instance?.exam_data || {}).filter((entry): entry is [string, Bucket] => Boolean(entry[1]) && typeof entry[1] === "object"),
  );
}

/** The exam's glasses row for the order: the only one, or the only one of the order's glasses type. */
function lensRow(rows: Bucket[], type?: OrderGlassesType): Bucket | undefined {
  if (rows.length === 1) return rows[0];
  const ofType = type ? rows.filter((row) => optitechRoleGlassesType(row.RoleId) === type) : [];
  return ofType.length === 1 ? ofType[0] : undefined;
}

function lensFromRow(row: Bucket): Bucket | undefined {
  const lens: Bucket = {};
  const both = (field: string, value: unknown) => {
    const v = text(value);
    if (v) Object.assign(lens, { [`right_${field}`]: v, [`left_${field}`]: v });
  };
  both("model", row.ModelId);
  both("material", row.MaterId);
  both("coating", row.CoatId);
  both("color", row.ColorId);
  both("diameter", row.Diam);
  const brand = text(row.BrandId);
  if (brand) lens.manufacturer = brand;
  return Object.keys(lens).length ? lens : undefined;
}

// AVG and CYL as the contact-lens keratometer card derives them from the two readings (in mm).
function keratometerFrom(measurements: Bucket): Bucket | undefined {
  const card: Bucket = {};
  for (const eye of ["R", "L"] as const) {
    const side = eye.toLowerCase();
    const h = number(measurements[`rH${eye}`]);
    const v = number(measurements[`rV${eye}`]);
    const ax = number(measurements[`AxH${eye}`]);
    if (h !== undefined) card[`${side}_rh`] = h;
    if (v !== undefined) card[`${side}_rv`] = v;
    if (ax !== undefined) card[`${side}_ax`] = ax;
    const derived = deriveKeratometerAvgAndCyl(h, v, "mm");
    if (derived) {
      card[`${side}_avg`] = derived.avg;
      card[`${side}_cyl`] = derived.cyl;
    }
  }
  return Object.keys(card).length ? card : undefined;
}

function schirmerFrom(measurements: Bucket): Bucket | undefined {
  const card: Bucket = {};
  const r = number(measurements.ShirR);
  const l = number(measurements.ShirL);
  if (r !== undefined) card.r_mm = r;
  if (l !== undefined) card.l_mm = l;
  return Object.keys(card).length ? card : undefined;
}

// The exam's contact lenses, without prices (a new order prices its own lenses).
function contactDetailsFrom(details: Bucket): Bucket | undefined {
  const lenses = Object.fromEntries(
    Object.entries(details).filter(([key, value]) =>
      /^[rl]_/.test(key) && !/price|cost|discount|total/.test(key) && value != null && value !== ""),
  );
  return Object.keys(lenses).length ? lenses : undefined;
}

/** The lens type and model the exam's contact lens prescription names; an order keeps them in its lens details. */
function prescribedLens(page: PageData): Bucket | undefined {
  const card: Bucket = (page && findExamComponentData(page as any, "contact-lens-exam")) || {};
  const lens = Object.fromEntries(
    ["r_type", "l_type", "r_model", "l_model"].filter((field) => present(card[field])).map((field) => [field, card[field]]),
  );
  return Object.keys(lens).length ? lens : undefined;
}

/** What a new order takes from an exam beyond its system cards: the prescribed lens, and an OptiTech exam's own blocks. */
export function optitechExamOrderFill(page: PageData, chosenType?: OrderGlassesType): OptitechExamOrderFill {
  const prescribed = prescribedLens(page);
  if (!optitechExamKind(page?.exam)) return prescribed ? { contactDetails: prescribed } : {};
  const all = blocks(page);
  const fill: OptitechExamOrderFill = {};

  const rows = all.map(([, block]) => block).filter((block) => block.source_section === "lens-specification");
  const types = new Set(rows.map((row) => optitechRoleGlassesType(row.RoleId)).filter(Boolean));
  if (types.size === 1) fill.glassesType = [...types][0];
  const row = lensRow(rows, chosenType ?? fill.glassesType);
  if (row) {
    fill.lens = lensFromRow(row);
    fill.lensNotes = text(row.Com);
  }

  const measurements = all.find(([key]) => key === "optitech-contact-measurements")?.[1];
  if (measurements) {
    fill.keratometer = keratometerFrom(measurements);
    fill.schirmer = schirmerFrom(measurements);
  }
  const details = all.find(([key]) => key === "contact-lens-details" || key.startsWith("contact-lens-details-"))?.[1];
  if (details || prescribed) {
    const lenses = { ...(details && contactDetailsFrom(details)), ...prescribed };
    if (Object.keys(lenses).length) fill.contactDetails = lenses;
  }
  return fill;
}

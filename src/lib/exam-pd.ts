import { v4 as uuidv4 } from "uuid";
import type { ExamComponentType } from "@/lib/exam-field-mappings";
import { IMPORTED_COPY_FLAG } from "@/lib/imported-exam-seed";
import { normalizeFieldValue } from "@/pages/exam-detail/utils";
import { getTabDataKey, getTabsForCard, setTabsForCard } from "@/lib/exam-ui-metadata";

type Data = Record<string, any>;
export type PdKind = "far" | "near";
export type PdEye = "r" | "l" | "comb";
export type PdValues = Partial<Record<PdKind, Partial<Record<PdEye, string>>>>;
export interface PdEdit { key: string; kind: PdKind; eye: PdEye }

const KINDS: PdKind[] = ["far", "near"];
const EYES: PdEye[] = ["r", "l", "comb"];
const OLD_GLASSES = "old-refraction-extension";

/**
 * The cards that hold a PD, with the ending of each kind's fields. When cards disagree, the first in this order is
 * the exam's PD: the prescription, then the measurements, and the old glasses last.
 */
export const PD_CARDS: Array<[ExamComponentType, Partial<Record<PdKind, string>>]> = [
  ["final-prescription", { far: "pd_far", near: "pd_close" }],
  ["final-subjective", { far: "pd_far", near: "pd_close" }],
  ["compact-prescription", { far: "pd" }],
  ["subjective", { far: "pd_far", near: "pd_close" }],
  ["retinoscop-dilation", { far: "pd_far", near: "pd_close" }],
  ["retinoscop", { far: "pd_far", near: "pd_close" }],
  [OLD_GLASSES, { far: "pd_far", near: "pd_close" }],
];

const cardOf = (key: string) => PD_CARDS.find(([type]) => key === type || key.startsWith(`${type}-`));
const blank = (value: unknown) => value === undefined || value === null || String(value).trim() === "";
// Imports store a PD that was never measured as 0.
const measured = (value: unknown) => !blank(value) && Number(value) !== 0;

/** The PD a field holds, or null when it is another field. */
export function parsePdField(field: string): { kind: PdKind; eye: PdEye } | null {
  const match = /^(r|l|comb)_pd(?:_(far|close))?$/.exec(field);
  return match ? { eye: match[1] as PdEye, kind: match[2] === "close" ? "near" : "far" } : null;
}

export const isOldGlassesCard = (key: string) => cardOf(key)?.[0] === OLD_GLASSES;

/** The blocks of an exam's data that are PD cards on a layout, not the empty blocks kept for every card type. */
function pdBlocks(bucket: Data | null | undefined) {
  return Object.entries(bucket || {}).flatMap(([key, block]) => {
    const card = cardOf(key);
    if (!card || !block || typeof block !== "object" || block.__deleted) return [];
    // The old glasses keep their values in tabs; a tab names the card it belongs to.
    if (card[0] === OLD_GLASSES ? !block.card_id : key === card[0] && !block.card_instance_id) return [];
    return [{ key, block: block as Data, type: card[0], fields: card[1] }];
  });
}

export const hasPdCard = (bucket: Data | null | undefined) => pdBlocks(bucket).length > 0;

function readKind(block: Data, ending: string | undefined): Partial<Record<PdEye, string>> | null {
  if (!ending) return null;
  const read = (eye: PdEye) => {
    // Older prescriptions kept the far PD without "_far".
    const value = [block[`${eye}_${ending}`], ending === "pd_far" ? block[`${eye}_pd`] : undefined].find(measured);
    return value === undefined ? undefined : String(value).trim();
  };
  const values: Partial<Record<PdEye, string>> = {};
  for (const eye of EYES) {
    const value = read(eye);
    if (value !== undefined) values[eye] = value;
  }
  if (!Object.keys(values).length) return null;
  const sum = Number(values.r) + Number(values.l);
  if (!values.comb && Number.isFinite(sum)) values.comb = sum.toFixed(1);
  return values;
}

/** The PD recorded in an exam's (or an order's) data: far and near apart, each from the first card that has it. */
export function readPd(buckets: Array<Data | null | undefined>, { oldGlasses = true, stored = false } = {}): PdValues {
  const pd: PdValues = {};
  // Stored records may keep a card under its bare type.
  const blocks = buckets.flatMap((bucket) => stored
    ? Object.entries(bucket || {}).flatMap(([key, block]) => {
        const card = cardOf(key);
        return card && block && typeof block === "object" ? [{ block: block as Data, type: card[0], fields: card[1] }] : [];
      })
    : pdBlocks(bucket));
  for (const [type] of PD_CARDS) {
    if (type === OLD_GLASSES && !oldGlasses) continue;
    for (const { block, fields } of blocks.filter((item) => item.type === type)) {
      for (const kind of KINDS) {
        const values = pd[kind] ? null : readKind(block, fields[kind]);
        if (values) pd[kind] = values;
      }
    }
  }
  return pd;
}

export const hasPd = (pd: PdValues | null | undefined): pd is PdValues => Boolean(pd?.far || pd?.near);

/** Fills the PD into every card that has none of that kind. Cards showing imported data keep it as it was. */
export function fillPd(bucket: Data, pd: PdValues | null | undefined, only: (key: string) => boolean = () => true): Data {
  if (!hasPd(pd)) return bucket;
  const next = { ...bucket };
  let changed = false;
  for (const { key, block, fields } of pdBlocks(bucket)) {
    if (block[IMPORTED_COPY_FLAG] || !only(key)) continue;
    const filled: Data = {};
    for (const kind of KINDS) {
      const ending = fields[kind], values = pd[kind];
      if (!ending || !values || readKind(block, ending)) continue;
      for (const eye of EYES) if (values[eye]) filled[`${eye}_${ending}`] = values[eye];
    }
    if (!Object.keys(filled).length) continue;
    next[key] = { ...block, ...filled };
    changed = true;
  }
  return changed ? next : bucket;
}

/**
 * Writes the edited card's PD of that kind into the other cards. Both eyes and the combined PD go together, so a card
 * that held another PD does not end up mixing the two; an eye the edited card has no value for is left alone unless
 * clearing it was the edit.
 */
export function spreadPd(bucket: Data, source: Data | undefined, edits: PdEdit[], accepts: (block: Data) => boolean = () => true): Data {
  const next = { ...bucket };
  let changed = false;
  for (const kind of KINDS) {
    const edited = edits.filter((edit) => edit.kind === kind);
    if (!edited.length || !source) continue;
    const sourceEnding = cardOf(edited[0].key)?.[1][kind];
    if (!sourceEnding) continue;
    const clearedEyes = new Set(edited.map((edit) => edit.eye));
    for (const { key, fields } of pdBlocks(bucket)) {
      const ending = fields[kind], block = next[key];
      if (!ending || block === source || block[IMPORTED_COPY_FLAG] || !accepts(block)) continue;
      const updated = { ...block };
      for (const eye of EYES) {
        const value = source[`${eye}_${sourceEnding}`];
        if (blank(value) && !clearedEyes.has(eye)) continue;
        const names = [`${eye}_${ending}`];
        // An older far PD under its former name would show again once the current one is empty.
        if (blank(value) && ending === "pd_far" && !blank(block[`${eye}_pd`])) names.push(`${eye}_pd`);
        for (const name of names) {
          const normalized = normalizeFieldValue(block[name], String(value ?? ""));
          if (normalized === undefined) delete updated[name];
          else updated[name] = normalized;
        }
      }
      if (EYES.every((eye) => updated[`${eye}_${ending}`] === block[`${eye}_${ending}`] && updated[`${eye}_pd`] === block[`${eye}_pd`])) continue;
      next[key] = updated;
      changed = true;
    }
  }
  return changed ? next : bucket;
}

/** Whether removing these cards loses nothing but a PD that the exam's other cards also have. */
export function withoutSharedPd(bucket: Data, others: Array<Data | undefined>): Data {
  const shared = readPd(others);
  return Object.fromEntries(Object.entries(bucket).map(([key, block]) => {
    const card = cardOf(key);
    if (!card || !block || typeof block !== "object") return [key, block];
    return [key, Object.fromEntries(Object.entries(block).filter(([field, value]) => {
      const pd = parsePdField(field);
      return !pd || String(shared[pd.kind]?.[pd.eye] ?? "") !== String(value ?? "");
    }))];
  }));
}

/** Gives a new layout's old-glasses card its first tab, as opening the card does, so a PD can be filled into it. */
export function withOldGlassesTab(bucket: Data, cards: Array<{ id: string; type: string }>, instanceId: number): Data {
  let next = bucket;
  for (const card of cards) {
    if (card.type !== OLD_GLASSES || getTabsForCard(next, OLD_GLASSES, card.id).length) continue;
    const tabId = uuidv4();
    next = setTabsForCard({
      ...next,
      [getTabDataKey(OLD_GLASSES, card.id, tabId)]: {
        card_instance_id: tabId, card_id: card.id, tab_index: 0, layout_instance_id: instanceId,
        r_glasses_type: "רחוק", l_glasses_type: "רחוק",
      },
    }, OLD_GLASSES, card.id, [{ id: tabId, index: 0, type: "רחוק" }]);
  }
  return next;
}

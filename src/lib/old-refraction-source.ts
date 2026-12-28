import type { OldRefractionExam, OpticalExam, Order } from "@/lib/db/schema-interface";
import { getAdditionAddTypeOptions, normalizeAdditionAddType, sphWithoutAddition, type AdditionAddSourceMap, type AdditionAddType } from "@/lib/addition-add-sources";
import { byExamDateDesc } from "@/lib/exam-neighbors";
import { getTabDataKey, getTabsForCard, OLD_REFRACTION_SOURCE, setTabsForCard } from "@/lib/exam-ui-metadata";
import { glassesTypeLabel } from "@/lib/glasses-type-options";
import { isContactOrder, loadExamPrescriptions, loadOrders, orderPrescription, prescriptionAsOrder, prescriptionSummary, withAddition } from "@/lib/prescription-sources";

export type OldPrescription = Partial<OldRefractionExam>;

// A glasses prescription shows no VA or J, so a fill leaves them as they are.
const FIELDS = ["sph", "cyl", "ax", "pris", "base", "ad"].flatMap((field) => [`r_${field}`, `l_${field}`]);

/** A glasses prescription as Old Refraction fields, empty where it has none; null when it has no prescription. */
export function oldRefractionFill(source: Order): OldPrescription | null {
  const block = orderPrescription(source, "glasses");
  // Near and intermediate glasses may carry ADD inside SPH; beside an ADD, SPH is the far one.
  const prescription: Record<string, unknown> = { ...block, ...(sphWithoutAddition(block) || {}) };
  const values = Object.fromEntries(
    FIELDS.map((field) => [field, prescription[field] === undefined || prescription[field] === null ? "" : String(prescription[field])]),
  );
  if (!Object.values(values).some(Boolean)) return null;
  // A type from the clinic's own list is stored as its text.
  const label = glassesTypeLabel(block.add_type);
  return { ...values, r_glasses_type: label, l_glasses_type: label } as OldPrescription;
}

/** The client's latest glasses prescription, from an order or an exam; an exam wins the same day. */
export async function latestOldPrescription(clientId: number): Promise<OldPrescription | null> {
  const [orders, exams] = await Promise.all([loadOrders(clientId, "glasses"), loadExamPrescriptions(clientId, "glasses")]);
  const order = orders.find((candidate) => prescriptionSummary(orderPrescription(candidate, "glasses")));
  const exam = [...exams].sort((a, b) => String(b.exam.exam_date || "").localeCompare(String(a.exam.exam_date || "")))[0];
  if (exam && (!order || String(exam.exam.exam_date || "") >= String(order.order_date || ""))) {
    return oldRefractionFill(prescriptionAsOrder(exam.prescription, "glasses"));
  }
  return order ? oldRefractionFill(order) : null;
}

/** Where a card's values came from, stored beside them in the exam's data. */
export interface OldRefractionSource {
  /** "order-12" or "exam-5". */
  key: string;
  date: string;
  /** What was pulled. Once the card holds something else, it no longer comes from there. */
  values: Record<string, string>;
  type: string;
}

type Tab = Record<string, any>;

const text = (value: unknown) => (value === undefined || value === null ? "" : String(value).trim());
// "-2", "-2.00" and -2 are one power.
const sameValue = (a: unknown, b: unknown) => {
  const [first, second] = [text(a), text(b)];
  return first === second || (first !== "" && second !== "" && Number(first) === Number(second));
};
const sourceOf = (tab: Tab | null | undefined): OldRefractionSource | undefined => tab?.[OLD_REFRACTION_SOURCE] || undefined;
const holdsSource = (tab: Tab, source: OldRefractionSource) => FIELDS.every((field) => sameValue(tab[field], source.values?.[field]));

/** The date of the prescription a card shows, or "" when its values were typed or changed. VA and J are not part of it. */
export function oldRefractionSourceDate(tab: Tab | null | undefined): string {
  const source = sourceOf(tab);
  return source && holdsSource(tab!, source) ? source.date : "";
}

/** Whether another prescription would replace something the user entered. */
export function hasTypedOldRefraction(tab: Tab | null | undefined): boolean {
  if (!tab || !FIELDS.some((field) => text(tab[field]))) return false;
  const source = sourceOf(tab);
  return !source || !holdsSource(tab, source) || text(tab.r_glasses_type) !== text(source.type);
}

/** Puts a prescription in one tab of an Old Refraction card: its values, glasses type and date together. */
export function fillOldRefractionTab(
  examData: Record<string, any>,
  cardId: string,
  tabId: string,
  fill: OldPrescription,
  from: Pick<OldRefractionSource, "key" | "date">,
  layoutInstanceId?: number | null,
): Record<string, any> {
  const key = getTabDataKey("old-refraction", cardId, tabId);
  const tabs = getTabsForCard(examData, "old-refraction", cardId);
  const previous = examData[key] || {};
  const type = fill.r_glasses_type || "";
  const source: OldRefractionSource = {
    key: from.key,
    date: text(from.date).slice(0, 10),
    type,
    values: Object.fromEntries(FIELDS.map((field) => [field, text((fill as Tab)[field])])),
  };
  return {
    ...setTabsForCard(examData, "old-refraction", cardId, tabs.map((tab) => (tab.id === tabId ? { ...tab, type: type || undefined } : tab))),
    [key]: {
      ...previous,
      ...fill,
      card_id: cardId,
      card_instance_id: tabId,
      tab_index: Math.max(0, tabs.findIndex((tab) => tab.id === tabId)),
      layout_instance_id: previous.layout_instance_id ?? layoutInstanceId,
      [OLD_REFRACTION_SOURCE]: source,
    },
  };
}

/** The fields an order of any kind gives Old Refraction: its glasses prescription, else its lenses' powers. */
export function oldRefractionFromOrder(order: Order): OldPrescription | null {
  if (!isContactOrder(order) && order.type !== "עדשות מגע") {
    const fill = oldRefractionFill(order);
    if (fill) return fill;
  }
  const lenses = orderPrescription(order, "contact");
  const data = (typeof order.order_data === "object" && order.order_data) || {};
  const block: Record<string, any> = [lenses, orderPrescription(order, "glasses")].find((card) => Object.keys(card).length)
    // Old orders kept the powers beside their cards.
    ?? data;
  return oldRefractionFill(prescriptionAsOrder({ ...block, r_ad: block.r_read_ad ?? block.r_ad, l_ad: block.l_read_ad ?? block.l_ad }, "glasses"));
}

/** The addition an exam's prescription takes: the one for the glasses it prescribed, or the only one it measured. */
export function oldRefractionAddition(prescription: Record<string, any>, additions: AdditionAddSourceMap): AdditionAddType | undefined {
  const options = getAdditionAddTypeOptions(additions);
  if (text(prescription.add_type)) return options.find((type) => type === normalizeAdditionAddType(prescription.add_type));
  return options.length === 1 ? options[0] : undefined;
}

export interface OldPrescriptionEntry {
  key: string;
  date: string;
  fill: OldPrescription;
}

const sameFill = (a: OldPrescription, b: OldPrescription) => FIELDS.every((field) => sameValue((a as Tab)[field], (b as Tab)[field]));

/**
 * The client's glasses prescriptions that came before an exam, newest first, from orders and exams alike.
 * An order of the exam's own day usually came out of that exam, so it counts only while the exam is still new.
 */
export async function loadOldPrescriptions(clientId: number, exam: { id?: number; date: string }): Promise<OldPrescriptionEntry[]> {
  const day = text(exam.date).slice(0, 10);
  const earlierExam = (other: OpticalExam) => exam.id
    ? other.id !== exam.id && byExamDateDesc(other, { id: exam.id, exam_date: day }) > 0
    : text(other.exam_date).slice(0, 10) <= day;
  const earlierOrder = (order: Order) => {
    const date = text(order.order_date).slice(0, 10);
    return exam.id ? date < day : date <= day;
  };
  const [orders, exams] = await Promise.all([
    loadOrders(clientId, "glasses"),
    loadExamPrescriptions(clientId, "glasses", { only: earlierExam }),
  ]);
  const entries = [
    // On one day the order comes after the exam it was made from.
    ...orders.filter(earlierOrder).map((order) => ({ key: `order-${order.id}`, date: order.order_date, rank: 1, id: order.id || 0, fill: oldRefractionFill(order) })),
    ...exams.map(({ exam: source, prescription, additions }) => {
      const type = oldRefractionAddition(prescription, additions);
      const order = prescriptionAsOrder(prescription, "glasses");
      return { key: `exam-${source.id}`, date: source.exam_date, rank: 0, id: source.id || 0, fill: oldRefractionFill(type ? withAddition(order, type, additions) : order) };
    }),
  ].flatMap((entry) => (entry.fill ? [{ ...entry, date: text(entry.date).slice(0, 10), fill: entry.fill }] : []))
    .sort((a, b) => b.date.localeCompare(a.date) || b.rank - a.rank || b.id - a.id);
  // An exam and the order made from it are one prescription: one stop, by the one that names its glasses type.
  const stops: typeof entries = [];
  for (const entry of entries) {
    const twin = stops.findIndex((other) => other.date === entry.date && sameFill(other.fill, entry.fill) &&
      (!other.fill.r_glasses_type || !entry.fill.r_glasses_type || other.fill.r_glasses_type === entry.fill.r_glasses_type));
    if (twin < 0) stops.push(entry);
    else if (!stops[twin].fill.r_glasses_type) stops[twin] = entry;
  }
  return stops.map(({ key, date, fill }) => ({ key, date, fill }));
}

/** The prescriptions one step older and newer than what a card shows. A card with typed values starts at the newest. */
export function oldPrescriptionNeighbors(entries: OldPrescriptionEntry[], tab: Tab | null | undefined): { older?: OldPrescriptionEntry; newer?: OldPrescriptionEntry } {
  const source = tab && FIELDS.some((field) => text(tab[field])) ? sourceOf(tab) : undefined;
  if (!source) return { older: entries[0] };
  const position = entries.findIndex((entry) => entry.key === source.key);
  if (position >= 0) return { older: entries[position + 1], newer: entries[position - 1] };
  return { older: entries.find((entry) => entry.date < source.date), newer: entries.filter((entry) => entry.date > source.date).at(-1) };
}

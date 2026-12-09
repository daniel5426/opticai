import { getExamPageData, getExamsByClientId } from "@/lib/db/exams-db";
import { getContactLensOrderById, getOrderById, getOrdersByClientId } from "@/lib/db/orders-db";
import type { ClientOrdersContext, OpticalExam, Order } from "@/lib/db/schema-interface";
import { findExamComponentData } from "@/lib/exam-component-data";
import {
  extractAdditionAddSourcesFromExamPageData,
  getAdditionAddTypeOptions,
  isSphAddType,
  sphWithAddition,
  type AdditionAddSourceMap,
  type AdditionAddType,
  normalizeOrderGlassesType,
  ORDER_GLASSES_TYPE_LABELS,
} from "@/lib/addition-add-sources";
import {
  glassesTypeName,
  optitechExamGlassesRoles,
  optitechRoleGlassesType,
  withOptitechOrderGlassesType,
} from "@/lib/optitech-order-glasses-type";

export type PrescriptionKind = "glasses" | "contact";

// An exam's prescription card: the final prescription for glasses, the contact lens prescription for contact lenses.
const EXAM_CARD: Record<PrescriptionKind, string> = { glasses: "final-prescription", contact: "contact-lens-exam" };
// The newest exams are read for their prescription; older ones are not listed.
const EXAMS_TO_READ = 12;

const filled = (value: unknown) => value !== undefined && value !== null && String(value).trim() !== "";

const parse = (value: unknown): Record<string, any> => {
  if (typeof value !== "string") return (value as Record<string, any>) || {};
  try {
    return JSON.parse(value) || {};
  } catch {
    return {};
  }
};

const eyes = (fields: string[]) => fields.flatMap((field) => [`r_${field}`, `l_${field}`]);

const hasPowers = (block: Record<string, any>) => ["r_sph", "l_sph", "r_cyl", "l_cyl", "r_bc", "l_bc"].some((field) => filled(block[field]));

export const isContactOrder = (order: Order) => Boolean((order as any).__contact);

/** The prescription an order carries, for its kind. An OptiTech order's glasses type comes from its lens role. */
export function orderPrescription(order: Order, kind: PrescriptionKind): Record<string, any> {
  const data = parse(order.order_data);
  const block = data[EXAM_CARD[kind]] || {};
  return kind === "glasses" ? withOptitechOrderGlassesType(block, data) || {} : block;
}

/** The name of the glasses type an order's prescription is for ("רחוק", "מולטיפוקל"…), or "". */
export function orderGlassesTypeName(order: Order): string {
  const type = normalizeOrderGlassesType(orderPrescription(order, "glasses").add_type);
  return type ? ORDER_GLASSES_TYPE_LABELS[type] : "";
}

/** The filled prescription card of an exam's data, if it has one. */
export function examPrescription(examData: Record<string, any>, kind: PrescriptionKind): Record<string, any> | null {
  for (const [key, block] of Object.entries(examData || {})) {
    if (key.startsWith(EXAM_CARD[kind]) && block && typeof block === "object" && hasPowers(block)) return block;
  }
  return null;
}

const power = (value: unknown) => {
  const number = Number(value);
  if (!filled(value) || Number.isNaN(number)) return filled(value) ? String(value) : "";
  return `${number > 0 ? "+" : number < 0 ? "−" : ""}${Math.abs(number).toFixed(2)}`;
};

/** "R −2.00 −0.50×90 · L −1.75": a prescription at a glance. */
export function prescriptionSummary(block: Record<string, any>): string {
  const eye = (side: "r" | "l") => {
    const sph = power(block[`${side}_sph`]);
    const cyl = power(block[`${side}_cyl`]);
    const axis = filled(block[`${side}_ax`]) && cyl ? `×${block[`${side}_ax`]}` : "";
    const text = [sph, cyl && `${cyl}${axis}`].filter(Boolean).join(" ");
    return text ? `${side.toUpperCase()} ${text}` : "";
  };
  return [eye("r"), eye("l")].filter(Boolean).join(" · ");
}

/** The client's orders of a kind, newest first. */
export async function loadOrders(clientId: number, kind: PrescriptionKind): Promise<Order[]> {
  return (await getOrdersByClientId(clientId))
    .filter((order) => isContactOrder(order) === (kind === "contact"))
    .sort((a, b) => String(b.order_date || "").localeCompare(String(a.order_date || "")) || (b.id || 0) - (a.id || 0));
}

export interface ExamPrescription {
  exam: OpticalExam;
  prescription: Record<string, any>;
  /** The exam's Addition card, by the glasses each addition is for. */
  additions: AdditionAddSourceMap;
  /** The glasses the exam prescribed, by type name (imported OptiTech exams name them), or "". */
  typeName: string;
}

/**
 * An imported OptiTech exam keeps the glasses it prescribed as lens rows with a role (מרחק, קריאה…).
 * When they all stand for one glasses type, the prescription takes it, so a fill carries the type.
 */
function withExamGlassesType(prescription: Record<string, any>, roles: string[]): Record<string, any> {
  const types = new Set(roles.map(optitechRoleGlassesType));
  const [type] = [...types];
  return types.size === 1 && type && !filled(prescription.add_type) ? { ...prescription, add_type: type } : prescription;
}

// The fields that make a prescription: without any of them on either eye, it is empty.
const PRESCRIPTION_FIELDS: Record<PrescriptionKind, string[]> = {
  glasses: eyes(["sph", "cyl", "ax", "ad", "pris"]),
  contact: eyes(["bc", "diam", "sph", "cyl", "ax", "read_ad"]),
};

/** Whether a prescription card has none of its powers (Sph, Cyl, Ax, ADD, Prism…) on either eye. */
export const isEmptyPrescription = (block: Record<string, any> | null | undefined, kind: PrescriptionKind) =>
  !PRESCRIPTION_FIELDS[kind].some((field) => filled(block?.[field]));

// An exam's prescription card when it has one but left it empty.
const emptyExamPrescription = (examData: Record<string, any>, kind: PrescriptionKind): Record<string, any> | null => {
  const key = Object.keys(examData || {}).find((name) => name.startsWith(EXAM_CARD[kind]) && examData[name] && typeof examData[name] === "object");
  return key ? examData[key] : null;
};

/**
 * The client's recent exams that filled the prescription card of a kind, newest first.
 * With `includeEmpty`, exams whose card was left empty are listed too, with that empty card.
 */
export async function loadExamPrescriptions(clientId: number, kind: PrescriptionKind, { includeEmpty = false } = {}): Promise<ExamPrescription[]> {
  const exams = (await getExamsByClientId(clientId)).filter((exam) => exam.id).slice(0, EXAMS_TO_READ);
  const pages = await Promise.all(exams.map((exam) => getExamPageData(exam.id!)));
  return exams.flatMap((exam, index) => {
    const instances: any[] = pages[index]?.instances || [];
    const card = (read: typeof examPrescription) => instances.map((row) => read(row?.exam_data || {}, kind)).find(Boolean);
    const prescription = card(examPrescription) || (includeEmpty ? card(emptyExamPrescription) : null);
    if (!prescription) return [];
    const roles: string[] = kind === "glasses" ? instances.flatMap((entry: any) => optitechExamGlassesRoles(entry?.exam_data)) : [];
    return [{
      exam,
      prescription: withExamGlassesType(prescription, roles),
      additions: extractAdditionAddSourcesFromExamPageData(pages[index]),
      typeName: glassesTypeName([...new Set(roles)]),
    }];
  });
}

/** An exam's prescription in an order's shape, so a card fills from it the way it fills from an order. */
export function prescriptionAsOrder(prescription: Record<string, any>, kind: PrescriptionKind): Order {
  return { order_data: { [EXAM_CARD[kind]]: prescription }, ...(kind === "contact" ? { __contact: true } : {}) } as unknown as Order;
}

/** A glasses prescription taking an exam addition: its ADD for both eyes, and the glasses type it is for. */
export function withAddition(source: Order, type: AdditionAddType, additions: AdditionAddSourceMap): Order {
  const addition = additions[type] || {};
  const prescription = orderPrescription(source, "glasses");
  return {
    ...source,
    order_data: {
      [EXAM_CARD.glasses]: {
        ...prescription,
        add_type: type,
        r_ad: addition.r_ad ?? prescription.r_ad,
        l_ad: addition.l_ad ?? prescription.l_ad,
        addition_add_sources: additions,
        __addition_from_exam: true,
      },
    },
  } as unknown as Order;
}

// The fields an order's prescription card holds, so a fill replaces the whole card.
const ORDER_CARD_FIELDS: Record<PrescriptionKind, string[]> = {
  glasses: [...eyes(["sph", "cyl", "ax", "pris", "base", "ad", "pd_far", "pd_close", "high"]), "comb_pd_far", "comb_pd_close", "comb_high"],
  contact: [...eyes(["bc", "oz", "diam", "sph", "cyl", "ax", "read_ad", "va", "j"]), "comb_va", "comb_j"],
};
// Older prescriptions kept the far PD under these names.
const LEGACY_FIELDS: Record<string, string> = { r_pd_far: "r_pd", l_pd_far: "l_pd", comb_pd_far: "comb_pd" };

/** The values an order's prescription card takes from a source: every card field, empty where the source has none; null when it has no prescription. */
export function orderCardFill(source: Order, kind: PrescriptionKind): Record<string, string> | null {
  const block = orderPrescription(source, kind);
  const values = Object.fromEntries(
    ORDER_CARD_FIELDS[kind].map((field) => {
      const value = block[field] ?? block[LEGACY_FIELDS[field]];
      return [field, filled(value) ? String(value) : ""];
    }),
  );
  if (!Object.values(values).some(Boolean)) return null;
  if (kind === "glasses" && filled(block.add_type)) values.add_type = String(block.add_type);
  // Near and intermediate glasses from an exam addition carry it in SPH, as an order opened from the exam does.
  if (kind === "glasses" && block.__addition_from_exam && isSphAddType(block.add_type)) {
    const add = (eye: "r" | "l") => (filled(block[`${eye}_ad`]) ? Number(block[`${eye}_ad`]) : undefined);
    Object.assign(values, sphWithAddition(values, block.add_type, { r_ad: add("r"), l_ad: add("l") }, true) || {});
  }
  return values;
}

export type LatestSource = "order" | "exam";

/**
 * Which of a client's latest order and latest exam, per kind of order, has no prescription to start a new order from.
 * A source the client does not have is left out: the menu already offers it disabled.
 */
export async function latestSourcesWithoutPrescription(
  context: ClientOrdersContext,
): Promise<Record<PrescriptionKind, Partial<Record<LatestSource, boolean>>>> {
  const [regularOrder, contactOrder, examPage] = await Promise.all([
    context.latest_regular_order_id ? getOrderById(context.latest_regular_order_id) : null,
    context.latest_contact_order_id ? getContactLensOrderById(context.latest_contact_order_id) : null,
    context.latest_exam_id ? getExamPageData(context.latest_exam_id) : null,
  ]);
  const examAddition = getAdditionAddTypeOptions((context.latest_exam_add_sources || {}) as AdditionAddSourceMap).length > 0;
  const examCard = (kind: PrescriptionKind) => (examPage ? findExamComponentData(examPage, EXAM_CARD[kind]) : undefined);
  const result: Record<PrescriptionKind, Partial<Record<LatestSource, boolean>>> = { glasses: {}, contact: {} };
  if (regularOrder) result.glasses.order = isEmptyPrescription(orderPrescription(regularOrder, "glasses"), "glasses");
  if (contactOrder) result.contact.order = isEmptyPrescription(orderPrescription(contactOrder as unknown as Order, "contact"), "contact");
  if (examPage) {
    result.glasses.exam = isEmptyPrescription(examCard("glasses"), "glasses") && !examAddition;
    result.contact.exam = isEmptyPrescription(examCard("contact"), "contact");
  }
  return result;
}

import { beforeEach, expect, test, vi } from "vitest";

const db = vi.hoisted(() => ({ orders: [] as any[], exams: [] as any[], pages: {} as Record<number, any> }));
vi.mock("@/lib/db/orders-db", () => ({ getOrdersByClientId: async () => db.orders }));
vi.mock("@/lib/db/exams-db", () => ({ getExamsByClientId: async () => db.exams, getExamPageData: async (id: number) => db.pages[id] }));
import { examPrescription, loadExamPrescriptions, loadOrders, prescriptionAsOrder, prescriptionSummary } from "@/lib/prescription-sources";

beforeEach(() => {
  db.orders = [
    { id: 1, order_date: "2025-01-01" },
    { id: 2, order_date: "2026-01-01", __contact: true },
    { id: 3, order_date: "2026-03-01" },
  ];
  db.exams = [{ id: 10, exam_date: "2026-05-01" }, { id: 9, exam_date: "2026-04-01" }];
  db.pages = {
    10: { instances: [{ exam_data: { "final-prescription-a": { layout_instance_id: 1 }, "objective-b": { r_sph: 1 } } }] },
    9: { instances: [{ exam_data: { "final-prescription-c": { r_sph: -2, r_cyl: -0.5, r_ax: 90, l_sph: 0 } } }] },
  };
});

test("orders of the card's kind, newest first", async () => {
  expect((await loadOrders(5, "glasses")).map((order) => order.id)).toEqual([3, 1]);
  expect((await loadOrders(5, "contact")).map((order) => order.id)).toEqual([2]);
});

test("exams that filled the prescription card of the kind", async () => {
  const rows = await loadExamPrescriptions(5, "glasses");
  expect(rows.map((row) => row.exam.id)).toEqual([9]);
  expect(await loadExamPrescriptions(5, "contact")).toEqual([]);
  expect(examPrescription({ "contact-lens-exam-x": { r_bc: 8.6 } }, "contact")).toEqual({ r_bc: 8.6 });
});

test("a prescription at a glance, and in an order's shape", () => {
  expect(prescriptionSummary({ r_sph: -2, r_cyl: -0.5, r_ax: 90, l_sph: 0 })).toBe("R −2.00 −0.50×90 · L 0.00");
  expect(prescriptionAsOrder({ r_bc: 8.6 }, "contact")).toEqual({ order_data: { "contact-lens-exam": { r_bc: 8.6 } }, __contact: true });
  expect(prescriptionAsOrder({ r_sph: 1 }, "glasses")).toEqual({ order_data: { "final-prescription": { r_sph: 1 } } });
});

test("an order's card takes every field from the source, clearing what it lacks", async () => {
  const { orderCardFill } = await import("@/lib/prescription-sources");
  const glasses = orderCardFill({ order_data: { "final-prescription": { r_sph: -2, l_cyl: -0.5, r_pd: 31, comb_pd: 62, add_type: "רב מוקדי" } } } as any, "glasses")!;
  expect(glasses).toMatchObject({ r_sph: "-2", l_cyl: "-0.5", r_pd_far: "31", comb_pd_far: "62", r_cyl: "", l_high: "", add_type: "רב מוקדי" });
  const contact = orderCardFill(prescriptionAsOrder({ r_bc: 8.6, l_read_ad: 1.5 }, "contact"), "contact")!;
  expect(contact).toMatchObject({ r_bc: "8.6", l_read_ad: "1.5", r_sph: "", comb_va: "" });
  expect(orderCardFill({ order_data: { "final-prescription": {} } } as any, "glasses")).toBeNull();
});

test("an exam's additions come with its prescription, and a chosen glasses type fills ADD and its SPH", async () => {
  const { orderCardFill, withAddition } = await import("@/lib/prescription-sources");
  db.pages[9].instances[0].exam_data["addition-x"] = { r_read: 1, l_read: 1.25, r_int: 0.75 };
  const [row] = await loadExamPrescriptions(5, "glasses");
  expect(row.additions).toEqual({ read: { r_ad: 1, l_ad: 1.25 }, int: { r_ad: 0.75 } });

  const near = withAddition(prescriptionAsOrder(row.prescription, "glasses"), "read", row.additions);
  expect(orderCardFill(near, "glasses")).toMatchObject({ add_type: "read", r_ad: "1", l_ad: "1.25", r_sph: "-1", l_sph: "1.25", sph_add_type: "read", sph_add_source: "exam" });
  // Bifocals keep the far SPH and only take the ADD.
  const bifocal = withAddition(prescriptionAsOrder({ r_sph: -2 }, "glasses"), "bif", { bif: { r_ad: 2 } });
  expect(orderCardFill(bifocal, "glasses")).toMatchObject({ add_type: "bif", r_ad: "2", r_sph: "-2" });
});

const optitechOrder = (role: string, prescription: Record<string, unknown> = { r_sph: -1.5 }) => ({
  id: 7, order_date: "2026-02-01",
  order_data: {
    "final-prescription": prescription,
    legacy_source: { source_system: "optitech", resolved_lookups: { glass_role: role } },
  },
}) as any;

test("an OptiTech order carries its glasses type, named, into what it fills", async () => {
  const { orderCardFill, orderGlassesTypeName, orderPrescription } = await import("@/lib/prescription-sources");
  const { oldRefractionFill } = await import("@/lib/old-refraction-source");
  const order = optitechOrder("קריאה");
  expect(orderGlassesTypeName(order)).toBe("קרוב");
  expect(orderPrescription(order, "glasses")).toEqual({ r_sph: -1.5, add_type: "read" });
  expect(orderCardFill(order, "glasses")).toMatchObject({ r_sph: "-1.5", add_type: "read" });
  expect(oldRefractionFill(order)).toMatchObject({ r_sph: "-1.5", r_glasses_type: "קרוב", l_glasses_type: "קרוב" });
  // A type chosen on the order wins; a role with no matching type names nothing.
  expect(orderGlassesTypeName(optitechOrder("קריאה", { r_sph: 1, add_type: "office" }))).toBe("משרדיות");
  expect(orderGlassesTypeName(optitechOrder("מייסייט"))).toBe("");
  expect(orderGlassesTypeName({ order_data: { "final-prescription": { add_type: "mul" } } } as any)).toBe("מולטיפוקל");
});

const lensRow = (RoleId: string) => ({ source_section: "lens-specification", source_table: "tblCrdGlassChecksGlasses", RoleId });

test("an OptiTech exam is named by the glasses it prescribed, and one type fills with it", async () => {
  db.pages[9].instances[0].exam_data["optitech-prescription-a1"] = lensRow("מרחק");
  let [row] = await loadExamPrescriptions(5, "glasses");
  expect(row.typeName).toBe("רחוק");
  expect(row.prescription).toMatchObject({ r_sph: -2, add_type: "far" });

  // Two glasses of different types: both are named, and no single type is guessed.
  db.pages[9].instances[0].exam_data["optitech-prescription-a2"] = lensRow("מייסייט");
  [row] = await loadExamPrescriptions(5, "glasses");
  expect(row.typeName).toBe("רחוק / מייסייט");
  expect(row.prescription.add_type).toBeUndefined();
});

test("exams with no lens rows are unnamed and unchanged", async () => {
  const [row] = await loadExamPrescriptions(5, "glasses");
  expect(row.typeName).toBe("");
  expect(row.prescription).toEqual({ r_sph: -2, r_cyl: -0.5, r_ax: 90, l_sph: 0 });
});

test("an OptiTech exam's glasses type picks its own ADD from the Addition card", async () => {
  const { defaultAdditionFor } = await import("@/components/exam/PrescriptionSourceModal");
  const { orderCardFill, withAddition } = await import("@/lib/prescription-sources");
  // Measured for reading (1.75) and multifocal (2.00); the glasses prescribed are multifocal.
  Object.assign(db.pages[9].instances[0].exam_data, {
    "final-prescription-c": { r_sph: -5.25, l_sph: -4.25, r_ad: 1.75, l_ad: 1.75 },
    addition: { r_read: 1.75, l_read: 1.75, r_mul: 2, l_mul: 2 },
    "optitech-prescription-a1": lensRow("מולטיפוקל"),
  });
  const [row] = await loadExamPrescriptions(5, "glasses");
  const type = defaultAdditionFor(row.prescription, row.additions);
  expect(type).toBe("mul");
  expect(orderCardFill(withAddition(prescriptionAsOrder(row.prescription, "glasses"), type!, row.additions), "glasses"))
    .toMatchObject({ add_type: "mul", r_ad: "2", l_ad: "2", r_sph: "-5.25" });
  // No type, or one the Addition card has no ADD for: nothing is preselected.
  expect(defaultAdditionFor({ r_sph: 1 }, row.additions)).toBeUndefined();
  expect(defaultAdditionFor({ add_type: "bif" }, row.additions)).toBeUndefined();
});

test("an exam row is named by its glasses type, then the types its Addition card has an ADD for", async () => {
  const { examTypesName } = await import("@/components/exam/PrescriptionSourceModal");
  const additions = { read: { r_ad: 1.75 }, mul: { r_ad: 2 } };
  expect(examTypesName("מולטיפוקל", additions)).toBe("מולטיפוקל / קרוב");
  expect(examTypesName("", additions)).toBe("קרוב / מולטיפוקל");
  expect(examTypesName("רחוק", {})).toBe("רחוק");
  expect(examTypesName("", {})).toBe("");
});

test("filling an order from one whose SPH took the addition keeps the record of it", async () => {
  const { orderCardFill } = await import("@/lib/prescription-sources");
  const near = { r_sph: 3, r_ad: 2, add_type: "read", sph_add_type: "read", r_sph_far: "1", r_sph_add: "2" };
  expect(orderCardFill(prescriptionAsOrder(near, "glasses"), "glasses")).toMatchObject({ r_sph: "3", r_ad: "2", sph_add_type: "read", r_sph_far: "1", r_sph_add: "2" });
  // A source without one clears what the card held.
  expect(orderCardFill(prescriptionAsOrder({ r_sph: 3 }, "glasses"), "glasses")).toMatchObject({ sph_add_type: "", r_sph_far: "" });
});

test("a picked source starts a new order as it is, with an exam's near addition inside SPH", async () => {
  const { asNewOrderSource, orderPrescription, withAddition } = await import("@/lib/prescription-sources");
  const saved = { r_sph: 3, r_ad: 2, add_type: "read", sph_add_type: "read", r_sph_far: "1", r_sph_add: "2" };
  expect(orderPrescription(asNewOrderSource(prescriptionAsOrder(saved, "glasses"), "glasses"), "glasses")).toEqual(saved);
  const picked = withAddition(prescriptionAsOrder({ r_sph: -2, l_sph: -1 }, "glasses"), "read", { read: { r_ad: 1.5, l_ad: 1.5 } });
  const taken = orderPrescription(asNewOrderSource(picked, "glasses"), "glasses");
  expect(taken).toMatchObject({ r_sph: -0.5, l_sph: 0.5, r_ad: 1.5, sph_add_type: "read", r_sph_far: "-2" });
  expect(taken).not.toHaveProperty("__addition_from_exam");
});

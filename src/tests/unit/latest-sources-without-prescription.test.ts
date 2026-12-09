import { expect, test, vi } from "vitest";

const db = vi.hoisted(() => ({ orders: {} as Record<number, any>, contact: {} as Record<number, any>, pages: {} as Record<number, any> }));
vi.mock("@/lib/db/orders-db", () => ({
  getOrdersByClientId: async () => [],
  getOrderById: async (id: number) => db.orders[id] ?? null,
  getContactLensOrderById: async (id: number) => db.contact[id] ?? null,
}));
vi.mock("@/lib/db/exams-db", () => ({ getExamsByClientId: async () => [], getExamPageData: async (id: number) => db.pages[id] }));
import { latestSourcesWithoutPrescription } from "@/lib/prescription-sources";

const context = (overrides = {}) => ({ latest_regular_order_id: 1, latest_contact_order_id: 2, latest_exam_id: 3, latest_exam_add_sources: {}, ...overrides });

test("marks each latest source by whether it has a prescription", async () => {
  db.orders[1] = { id: 1, order_data: { "final-prescription": { r_pd_far: 31 } } };
  db.contact[2] = { id: 2, order_data: { "contact-lens-exam": { r_bc: 8.6 } } };
  db.pages[3] = { instances: [{ exam_data: { "final-prescription-a": { r_cyl: -0.5 }, "contact-lens-exam-b": { r_va: "6/6" } } }] };
  expect(await latestSourcesWithoutPrescription(context())).toEqual({ glasses: { order: true, exam: false }, contact: { order: false, exam: true } });
});

test("an exam's addition counts as a prescription for glasses; missing sources are left out", async () => {
  db.pages[3] = { instances: [{ exam_data: { "final-prescription-a": {} } }] };
  const result = await latestSourcesWithoutPrescription(context({ latest_regular_order_id: null, latest_contact_order_id: null, latest_exam_add_sources: { read: { r_ad: 2 } } }));
  expect(result).toEqual({ glasses: { exam: false }, contact: { exam: true } });
});

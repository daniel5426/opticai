import { getExamPageData, getExamsByClientId } from "@/lib/db/exams-db";
import { getOrdersByClientId } from "@/lib/db/orders-db";
import { hasPd, readPd, type PdValues } from "@/lib/exam-pd";
import { isProductsOrder } from "@/lib/products-order";

// Exams are read one by one for their PD, a few at a time; a PD older than this many exams is not looked for.
const EXAMS_TO_READ = 12;
const EXAMS_AT_ONCE = 3;

const parse = (value: unknown): Record<string, any> => {
  if (typeof value !== "string") return (value as Record<string, any>) || {};
  try {
    return JSON.parse(value) || {};
  } catch {
    return {};
  }
};

/**
 * The PD of the client's most recent exam or order that has one, or null. On the same day the order counts as the later.
 * Far and near come from the same record, so two measurements are never combined into one PD.
 */
export async function findLatestPd(clientId: number): Promise<PdValues | null> {
  const [exams, orders] = await Promise.all([getExamsByClientId(clientId), getOrdersByClientId(clientId)]);
  const day = (date: unknown) => String(date || "").slice(0, 10);
  const newestFirst = (a: { date: string; id: number }, b: { date: string; id: number }) => b.date.localeCompare(a.date) || b.id - a.id;
  const orderRecords = orders.filter((order) => !isProductsOrder(order)).map((order) => ({
    date: day(order.order_date), id: order.id || 0,
    read: async () => {
      const pd = readPd([parse(order.order_data)], { stored: true });
      return hasPd(pd) || !Number(order.comb_pd) ? pd : { far: { comb: String(order.comb_pd) } };
    },
  }));
  const pages = new Map<number, Promise<any>>();
  const examIds = exams.filter((exam) => exam.id).map((exam) => ({ date: day(exam.exam_date), id: exam.id! })).sort(newestFirst).slice(0, EXAMS_TO_READ);
  const page = (index: number) => {
    if (!pages.has(index)) {
      for (let i = index; i < Math.min(index + EXAMS_AT_ONCE, examIds.length); i += 1) {
        const request = getExamPageData(examIds[i].id);
        // One read ahead of need must not fail on its own.
        request.catch(() => undefined);
        pages.set(i, request);
      }
    }
    return pages.get(index)!;
  };
  // The PD of the glasses a client came with is used only when nothing else recorded one.
  let oldGlasses: PdValues | null = null;
  const examRecords = examIds.map((exam, index) => ({
    ...exam,
    read: async () => {
      const buckets = ((await page(index))?.instances || []).map((row: any) => row?.exam_data);
      const pd = readPd(buckets, { stored: true, oldGlasses: false });
      if (!hasPd(pd) && !oldGlasses) {
        const old = readPd(buckets, { stored: true });
        if (hasPd(old)) oldGlasses = old;
      }
      return pd;
    },
  }));
  const records = [
    ...orderRecords.map((record) => ({ ...record, isExam: 0 })),
    ...examRecords.map((record) => ({ ...record, isExam: 1 })),
  ].sort((a, b) => b.date.localeCompare(a.date) || a.isExam - b.isExam || b.id - a.id);
  for (const record of records) {
    const pd = await record.read();
    if (hasPd(pd)) return pd;
  }
  return oldGlasses;
}

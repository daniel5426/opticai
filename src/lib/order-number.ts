import type { Order } from "@/lib/db/schema-interface";

const parse = (value: unknown): Record<string, any> => {
  if (typeof value !== "string") return (value as Record<string, any>) || {};
  try {
    return JSON.parse(value) || {};
  } catch {
    return {};
  }
};

/**
 * The number an order goes by: the one it was given in its clinic's numbering (which carries
 * on an old system's numbers after an import), else the number it had in the old system, else its id.
 */
export function orderNumber(order: Partial<Order> & { order_number?: unknown } | null | undefined): string {
  if (!order) return "";
  const data = parse(order.order_data);
  const number = order.order_number ?? data.details?.order_number ?? data.legacy_source?.legacy_order_id ?? order.id;
  return number === undefined || number === null ? "" : String(number);
}

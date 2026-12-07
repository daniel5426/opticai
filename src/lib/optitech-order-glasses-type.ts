import type { OrderGlassesType } from "@/lib/addition-add-sources";

/**
 * OptiTech lens roles (tblCrdGlassRole) that match one of the order's glasses types.
 * Roles with no matching type (e.g. מייסייט, אופטימי) stay as written in the order's
 * legacy_source and lens/frame tab, and the prescription's type is left empty.
 */
export const OPTITECH_ROLE_ORDER_GLASSES_TYPES: Record<string, OrderGlassesType> = {
  "מרחק": "far",
  "קריאה": "read",
  "מחשב": "int",
  "מולטיפוקל": "mul",
  "ביפוקל": "bif",
  "משרדיות": "office",
  "מיסלאו": "my_slow",
};

type Bucket = Record<string, any>;

/** The prescription's glasses type for an order imported from OptiTech, from its lens role. */
export function optitechOrderGlassesType(orderData: Bucket | null | undefined): OrderGlassesType | undefined {
  const source = orderData?.legacy_source;
  if (source?.source_system !== "optitech") return undefined;
  const role = source.resolved_lookups?.glass_role;
  return typeof role === "string" ? OPTITECH_ROLE_ORDER_GLASSES_TYPES[role.trim()] : undefined;
}

/**
 * The order's final prescription with the OptiTech glasses type in its type field (add_type).
 * Read-time only: the stored order is not changed, and a type already chosen is kept.
 */
export function withOptitechOrderGlassesType<T extends Bucket>(
  prescription: T | null | undefined,
  orderData: Bucket | null | undefined,
): T | null | undefined {
  const type = optitechOrderGlassesType(orderData);
  if (!type || prescription?.add_type) return prescription;
  return { ...(prescription || {}), add_type: type } as unknown as T;
}

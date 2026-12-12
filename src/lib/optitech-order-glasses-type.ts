import { ORDER_GLASSES_TYPE_LABELS, type OrderGlassesType } from "@/lib/addition-add-sources";

/**
 * OptiTech lens roles (tblCrdGlassRole) that match one of the order's glasses types.
 * Roles with no matching type (e.g. מייסייט, אופטימי) are shown in the prescription's type as
 * written; migration 0081 added them to the clinic's glasses type list.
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

/** The OptiTech lens role as written, when it has no matching glasses type (e.g. מייסייט). */
function optitechUnmatchedRole(orderData: Bucket | null | undefined): string | undefined {
  const source = orderData?.legacy_source;
  if (source?.source_system !== "optitech") return undefined;
  const role = source.resolved_lookups?.glass_role;
  const name = typeof role === "string" ? role.trim() : "";
  return name && name !== "[ללא]" && !OPTITECH_ROLE_ORDER_GLASSES_TYPES[name] ? name : undefined;
}

/**
 * The order's final prescription with the OptiTech glasses type in its type field (add_type): the
 * matching built-in type, or the lens role as written (the clinic's glasses type list has it).
 * Read-time only: the stored order is not changed, and a type already chosen is kept.
 */
export function withOptitechOrderGlassesType<T extends Bucket>(
  prescription: T | null | undefined,
  orderData: Bucket | null | undefined,
): T | null | undefined {
  const type = optitechOrderGlassesType(orderData) ?? optitechUnmatchedRole(orderData);
  if (!type || prescription?.add_type) return prescription;
  return { ...(prescription || {}), add_type: type } as unknown as T;
}

/** The order glasses type an OptiTech lens role stands for, if any. */
export const optitechRoleGlassesType = (role: unknown): OrderGlassesType | undefined =>
  OPTITECH_ROLE_ORDER_GLASSES_TYPES[String(role ?? "").trim()];

/** The lens roles of the glasses an imported OptiTech exam prescribed (its lens-specification rows), in order. */
export function optitechExamGlassesRoles(examData: Bucket | null | undefined): string[] {
  const roles: string[] = [];
  for (const block of Object.values(examData || {})) {
    if (!block || typeof block !== "object" || block.source_section !== "lens-specification") continue;
    const role = String(block.RoleId ?? "").trim();
    if (role && role !== "[ללא]" && !roles.includes(role)) roles.push(role);
  }
  return roles;
}

/** "רחוק", or "רחוק / מייסייט" for several glasses: each role by its glasses type name, or as written. */
export function glassesTypeName(roles: string[]): string {
  const names = roles.map((role) => {
    const type = optitechRoleGlassesType(role);
    return type ? ORDER_GLASSES_TYPE_LABELS[type] : role;
  });
  return [...new Set(names)].join(" / ");
}

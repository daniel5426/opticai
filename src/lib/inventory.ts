import i18n from "@/localization/i18n";
export type InventoryCategory = "frame" | "contact_lens" | "spectacle_lens";
export type FulfillmentSource = "inventory" | "supplier_ordered";
export type InventoryComponent = "frame" | "contact_right" | "contact_left" | "lens_right" | "lens_left";
/** A catalogue line of a products order; there is one per line. */
export type ProductLineComponent = `product_${string}`;

export interface CatalogProduct {
  id: number;
  company_id: number;
  category: InventoryCategory;
  brand?: string | null;
  model: string;
  product_type?: string | null;
  material?: string | null;
  preferred_supplier?: string | null;
  replacement_schedule?: string | null;
  archived_at?: string | null;
}

export interface InventoryBalance {
  id?: number;
  clinic_id: number;
  variant_id: number;
  on_hand: number;
  reserved: number;
  available: number;
  reorder_point: number;
  target_quantity: number;
  version: number;
  updated_at?: string | null;
}

export interface CatalogVariant {
  id: number;
  company_id: number;
  product_id: number;
  product: CatalogProduct;
  display_name: string;
  attributes: Record<string, string | number | boolean | null | undefined>;
  sku?: string | null;
  barcode?: string | null;
  default_cost?: number | null;
  default_retail?: number | null;
  currency: "ILS" | "USD" | "EUR";
  is_stockable: boolean;
  archived_at?: string | null;
  balance?: InventoryBalance;
}

export interface InventorySelection {
  component: InventoryComponent | ProductLineComponent;
  variant_id: number;
  quantity: number;
  fulfillment_source: FulfillmentSource;
  variant?: CatalogVariant;
  lifecycle_state?: "reserved" | "supplier_ordered" | "consumed" | "released" | "detached";
}

export interface InventoryMovement {
  id: number;
  clinic_id: number;
  variant_id: number;
  movement_type: string;
  on_hand_delta: number;
  reserved_delta: number;
  reason: string;
  actor_user_id?: number | null;
  order_id?: number | null;
  contact_lens_order_id?: number | null;
  created_at: string;
  variant: CatalogVariant;
}

export interface DiscoveryCandidate {
  id?: number;
  normalized_fingerprint: string;
  category: InventoryCategory;
  product: Partial<CatalogProduct>;
  attributes: Record<string, unknown>;
  needs_details: boolean;
  missing_fields: string[];
  occurrence_count: number;
  sources?: Array<{
    kind: "regular" | "contact";
    order_id: number;
    component: InventoryComponent | string;
    clinic_id: number;
    date?: string | null;
    quantity: number;
  }>;
  clinic_ids: number[];
  first_seen?: string | null;
  last_seen?: string | null;
  suggested_variant?: { id: number; display_name: string; similarity: number } | null;
  selected?: boolean;
}

export interface DiscoveryRun {
  id: number;
  status: "queued" | "running" | "ready" | "confirm_queued" | "confirming" | "confirmed" | "failed";
  step: string;
  progress: number;
  total_orders: number;
  scanned_orders: number;
  candidate_count: number;
  selected_count: number;
  summary: Record<string, number>;
  error?: string | null;
  created_at?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  confirmed_at?: string | null;
}

export interface DiscoveryCandidatePage {
  items: DiscoveryCandidate[];
  page: number;
  limit: number;
  total: number;
  run: DiscoveryRun;
}

export const UNASSIGNED_INVENTORY_SUPPLIER_KEY = "__unassigned__";

export type InventorySupplierGroup = {
  key: string;
  label: string;
  variants: CatalogVariant[];
  isUnassigned: boolean;
};

export const inventorySupplierKey = (supplier?: string | null) => {
  const normalized = supplier?.trim().toLocaleLowerCase();
  return normalized || UNASSIGNED_INVENTORY_SUPPLIER_KEY;
};

export function groupInventoryVariantsBySupplier(
  variants: CatalogVariant[],
): InventorySupplierGroup[] {
  const groups = new Map<string, InventorySupplierGroup>();

  variants.forEach((variant) => {
    const supplier = variant.product.preferred_supplier?.trim();
    const key = inventorySupplierKey(supplier);
    const existing = groups.get(key);
    if (existing) {
      existing.variants.push(variant);
      return;
    }
    groups.set(key, {
      key,
      label: supplier || "ללא ספק",
      variants: [variant],
      isUnassigned: !supplier,
    });
  });

  return [...groups.values()].sort((left, right) => {
    if (left.isUnassigned) return 1;
    if (right.isUnassigned) return -1;
    return left.label.localeCompare(right.label, "he");
  });
}

export function filterInventoryVariantsBySupplier(
  variants: CatalogVariant[],
  supplierKey?: string | null,
) {
  if (!supplierKey) return variants;
  return variants.filter(
    (variant) =>
      inventorySupplierKey(variant.product.preferred_supplier) === supplierKey,
  );
}

export const inventoryCategoryLabel = (category: InventoryCategory) =>
  category === "frame" ? "מסגרות" : category === "spectacle_lens" ? i18n.t("orderWorkspace.spectacleLenses") : "עדשות מגע";

export const inventoryVariantDescription = (variant: CatalogVariant) => {
  const attributes = variant.attributes || {};
  if (variant.product.category === "frame") {
    return [attributes.color, attributes.eye_size, attributes.bridge && "גשר " + attributes.bridge]
      .filter(Boolean)
      .join(" · ");
  }
  if (variant.product.category === "spectacle_lens") {
    return [variant.product.material, attributes.coating, attributes.color, attributes.diameter].filter(Boolean).join(" · ");
  }
  const contactParameters = [
    attributes.sph != null && `SPH ${attributes.sph}`,
    attributes.bc != null && `BC ${attributes.bc}`,
    attributes.dia != null && `DIA ${attributes.dia}`,
    attributes.pack_size != null && `BOX ${attributes.pack_size}`,
    attributes.cyl != null && `CYL ${attributes.cyl}`,
    attributes.axis != null && `AX ${attributes.axis}`,
    attributes.add != null && `ADD ${attributes.add}`,
    attributes.design,
  ];
  return [
    variant.product.product_type,
    variant.product.material,
    attributes.color,
    ...contactParameters,
  ]
    .filter(Boolean)
    .join(" · ");
};

const FRAME_SIZES = ["eye_size", "bridge", "temple_length", "height"] as const;

/** A frame's attributes as edited. An imported size such as "54/18" is no number and stays as stored, like fields the form does not show. */
export function frameAttributes(form: Record<"color" | (typeof FRAME_SIZES)[number], string>, stored: Record<string, unknown> = {}): Record<string, unknown> {
  const size = (value: string) => value && Number.isFinite(Number(value)) ? Number(value) : value || undefined;
  return { ...stored, color: form.color, ...Object.fromEntries(FRAME_SIZES.map(field => [field, size(form[field])])) };
}

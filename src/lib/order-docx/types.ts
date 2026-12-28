import type {
  Billing,
  BillingPayment,
  Client,
  Clinic,
  ContactLensOrderEntity,
  Order,
  OrderLineItem,
  User,
} from "@/lib/db/schema-interface";

import type { PrintLogo } from "@/lib/print/print-logo";

export type OrderExportKind = "regular" | "contact";

export interface LoadedOrderExportContext {
  kind: OrderExportKind;
  order: Order | ContactLensOrderEntity;
  client?: Client;
  user?: User | null;
  billing?: Billing | null;
  lineItems: OrderLineItem[];
  /** Loaded for a products order, whose form lists them. */
  payments?: BillingPayment[];
  /** The order's entry in its group, when a group is printed: it tells the order's own products. */
  entryId?: number;
  clinicsById: Record<number, Clinic>;
  logo?: PrintLogo | null;
}

export interface RegularOrderPrintLineItem {
  line_index: string;
  line_description: string;
  line_sku: string;
  line_quantity: string;
  line_price: string;
  line_total: string;
}

/** What the form of a products order shows instead of a prescription, lenses and a frame. */
export interface ProductsPrintModel {
  /** Description, quantity, price, discount and total of the order's own products. */
  rows: string[][];
  /** The same for the whole invoice, which a group's last page shows. */
  invoice_rows: string[][];
  /** Date, kind and amount. */
  payments: string[][];
  subtotal: string;
  discount: string;
}

export interface RegularOrderPrintModel {
  products?: ProductsPrintModel;
  clinic_name: string;
  clinic_info: string;
  /** The store's address and contact details, printed beside its logo. */
  clinic_lines?: string[];
  logo?: PrintLogo | null;
  delivery_clinic_name: string;
  order_number: string;
  bag_number: string;
  order_date: string;
  approval_date: string;
  order_status: string;
  priority: string;
  client_name: string;
  client_id: string;
  client_address: string;
  phone_mobile: string;
  phone_home: string;
  phone_work: string;
  optician_name: string;
  advisor_name: string;
  delivered_by: string;
  delivered_date: string;
  manufacturing_lab: string;
  r_sph: string;
  /** The glasses SPH took an addition for ("קרוב"), or "". Such an eye prints an ADD only when it disagrees with the one in SPH. */
  sph_add_label?: string;
  r_sph_with_add?: boolean;
  l_sph_with_add?: boolean;
  r_cyl: string;
  r_ax: string;
  r_pris: string;
  r_base: string;
  r_add: string;
  r_diam: string;
  r_high: string;
  r_pd: string;
  r_pd_close?: string;
  l_sph: string;
  l_cyl: string;
  l_ax: string;
  l_pris: string;
  l_base: string;
  l_add: string;
  l_diam: string;
  l_high: string;
  l_pd: string;
  l_pd_close?: string;
  comb_pd: string;
  comb_pd_close?: string;
  multifocal_block: string;
  lens_tab_type: string;
  r_lens_model: string;
  r_lens_supplier: string;
  r_lens_material: string;
  r_lens_coating: string;
  r_lens_color: string;
  r_lens_diameter: string;
  l_lens_model: string;
  l_lens_supplier: string;
  l_lens_material: string;
  l_lens_coating: string;
  l_lens_color: string;
  l_lens_diameter: string;
  frame_supplier: string;
  frame_brand: string;
  frame_model: string;
  frame_color: string;
  frame_width: string;
  frame_bridge: string;
  frame_height: string;
  frame_length: string;
  frame_supplied_by: string;
  promised_date: string;
  line_items_block: string;
  line_items_rows: RegularOrderPrintLineItem[];
  total_price: string;
  amount_paid: string;
  balance_due: string;
  payment_status: string;
  clinic_notes: string;
  supplier_notes: string;
  /** Tells a client who receives offers how their details are used; empty for everyone else. */
  offers_notice: string;
}

export interface ContactOrderPrintModel {
  clinic_name: string;
  clinic_info: string;
  /** The store's address and contact details, printed beside its logo. */
  clinic_lines?: string[];
  logo?: PrintLogo | null;
  supply_clinic_name: string;
  order_number: string;
  order_date: string;
  order_status: string;
  priority: string;
  guaranteed_date: string;
  approval_date: string;
  delivery_date: string;
  client_name: string;
  client_id: string;
  client_address: string;
  phone_mobile: string;
  phone_home: string;
  phone_work: string;
  optician_name: string;
  advisor_name: string;
  deliverer_name: string;
  r_lens_type: string;
  r_model: string;
  r_supplier: string;
  r_material: string;
  r_color: string;
  r_quantity: string;
  l_lens_type: string;
  l_model: string;
  l_supplier: string;
  l_material: string;
  l_color: string;
  l_quantity: string;
  r_bc: string;
  r_oz: string;
  r_diam: string;
  r_sph: string;
  r_cyl: string;
  r_ax: string;
  r_read_add: string;
  l_bc: string;
  l_oz: string;
  l_diam: string;
  l_sph: string;
  l_cyl: string;
  l_ax: string;
  l_read_add: string;
  r_va?: string;
  l_va?: string;
  r_j?: string;
  l_j?: string;
  cleaning_solution: string;
  disinfection_solution: string;
  rinsing_solution: string;
  line_items_rows?: RegularOrderPrintLineItem[];
  total_price: string;
  amount_paid: string;
  balance_due: string;
  payment_status: string;
  clinic_notes: string;
  supplier_notes: string;
  /** Tells a client who receives offers how their details are used; empty for everyone else. */
  offers_notice: string;
}

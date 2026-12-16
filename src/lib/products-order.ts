import type { InventorySelection, CatalogVariant, ProductLineComponent } from './inventory';
import { groupLineTotal, nextDraftLineId, type GroupLineItem, type OrderKind } from './order-groups';

// An order that holds only products. It is saved as a regular order of this type (the server keeps the
// same name in products_orders.py): its products are the invoice's lines, and it has no prescription.
export const PRODUCTS_ORDER_TYPE = 'products';
export const isProductsOrder = (order?: { type?: string | null } | null) => order?.type === PRODUCTS_ORDER_TYPE;

/** What the "add order" menus offer. */
export type NewOrderKind = OrderKind | 'products';
export const newOrderKind = (value?: string): NewOrderKind =>
  value === 'contact' || value === 'products' ? value : 'regular';

/** The statuses a products order goes through; nothing in it is sent to a lab. */
export const PRODUCTS_ORDER_STATUSES = ['ממתין לאיסוף לקוח', 'נמסר ללקוח'] as const;

const newSlot = (): ProductLineComponent => `product_${crypto.randomUUID().replaceAll('-', '').slice(0, 20)}`;
const money = (value: number) => Math.round(value * 100) / 100;

/** A product typed by hand: billed, but it moves no stock. */
export function addFreeProduct(lines: GroupLineItem[], key: string, description: string, currency: GroupLineItem['currency']): GroupLineItem[] {
  return [...lines, { id: nextDraftLineId(lines), billings_id: 0, source_client_key: key, source_slot: newSlot(), manually_edited: true,
    description, sku: '', price: 0, quantity: 1, discount: 0, line_total: 0, currency, supplied: false }];
}

/** A catalogue product with its stock. Picking one that is already in the order adds to its quantity. */
export function addCatalogProduct(lines: GroupLineItem[], selections: InventorySelection[], key: string, variant: CatalogVariant) {
  const same = selections.find(item => item.variant_id === variant.id && item.lifecycle_state !== 'consumed');
  const line = same && lines.find(item => item.source_client_key === key && item.source_slot === same.component);
  if (line) {
    const quantity = (line.quantity || 0) + 1;
    const price = line.price || 0;
    const discount = line.discount_percent ? money(price * quantity * line.discount_percent / 100) : line.discount || 0;
    return { selections, lines: lines.map(item => item === line
      ? { ...item, quantity, discount, line_total: money(groupLineTotal(price, quantity, discount)) } : item) };
  }
  const slot = newSlot();
  const price = variant.default_retail || 0;
  return {
    lines: [...lines, { id: nextDraftLineId(lines), billings_id: 0, source_client_key: key, source_slot: slot, manually_edited: true,
      description: variant.display_name, sku: variant.sku || '', price, quantity: 1, discount: 0, line_total: price, currency: variant.currency, supplied: false }],
    selections: [...selections, { component: slot, variant_id: variant.id, quantity: 1, variant,
      fulfillment_source: (variant.balance?.available || 0) > 0 ? 'inventory' as const : 'supplier_ordered' as const }],
  };
}

/** The stock to reserve: one selection per catalogue line still in the order, with the line's quantity. */
export function productSelections(lines: GroupLineItem[], selections: InventorySelection[], key: string): InventorySelection[] {
  return selections.flatMap(({ component, variant_id, quantity, fulfillment_source, lifecycle_state }) => {
    const line = lines.find(item => item.source_client_key === key && item.source_slot === component);
    if (!line) return [];
    return [{ component, variant_id, fulfillment_source,
      quantity: lifecycle_state === 'consumed' ? quantity : Math.max(1, Math.ceil(line.quantity || 0)) }];
  });
}

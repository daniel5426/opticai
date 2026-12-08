import { apiClient } from './api-client';
import type { Billing, BillingPayment, Client, OrderLineItem } from './db/schema-interface';
import type { InventorySelection, CatalogVariant, InventoryComponent } from './inventory';

export type OrderKind = 'regular' | 'contact';
export interface GroupEntry { id?: number; client_key?: string; position: number; kind: OrderKind; order: Record<string, any>; inventory_selections?: InventorySelection[] }
export interface OrderGroup { legacy_order?: {kind: OrderKind; id: number}; id: number; clinic_id: number; payer_client_id: number; revision: number; opened_date?: string; entries: GroupEntry[]; clients: Client[]; billing: Billing | null; line_items: GroupLineItem[]; client_keys?: Record<string, number> }
export type GroupLineItem = OrderLineItem & { source_entry_id?: number | null; source_client_key?: string; source_slot?: string | null; manually_edited?: boolean };
export interface EntryHandle { serialize: () => GroupEntry; setMetadata: (patch: Record<string, unknown>) => void; ready: boolean; applySaved?: (entry: GroupEntry) => void }
export type BillingSourceSlot = InventoryComponent | 'lens_both';
export interface EntryWorkspace { key: string; kind: OrderKind; client: Client; record: Record<string, any>; active?: boolean; editing: boolean; register: (key: string, handle: EntryHandle | null) => void; onChange: (key: string, snapshot: string) => void; lines?: GroupLineItem[]; currency?: Billing['currency']; setPrice?: (key: string, slot: BillingSourceSlot, value: number, description: string) => void; suggest: (key: string, slot: BillingSourceSlot, variant: CatalogVariant | null, quantity: number) => void; setLensBillingLayout?: (key: string, split: boolean) => void }

export async function groupRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await apiClient.orderGroupRequest<T>(path, options);
  if (response.error) {
    const detail = typeof response.error === 'string' ? response.error : JSON.stringify(response.error);
    throw new Error(detail);
  }
  return response.data as T;
}

export function serializeEntry(workspace: EntryWorkspace, state: Record<string, any>): GroupEntry {
  const base = workspace.kind === 'regular' ? state.formData : state.contactFormData;
  const original = workspace.record.order_data || {};
  let orderData;
  if (workspace.kind === 'regular') {
    const tab = state.lensFrameTab;
    const existing = Array.isArray(original.lens_frame_tabs) ? original.lens_frame_tabs : [];
    const tabs = existing.length ? existing.map((item: any, index: number) => index === 0 ? tab : item) : [tab];
    orderData = { ...original, 'final-prescription': state.finalPrescriptionFormData, lens_frame_tabs: tabs, active_lens_frame_tab_id: tab.id, details: state.orderDetailsFormData };
  } else {
    orderData = { ...original, 'contact-lens-exam': state.contactLensExamData, 'contact-lens-details': state.contactLensDetailsData, 'keratometer-contact-lens': state.keratoCLData, 'schirmer-test': state.schirmerData, 'contact-lens-diameters': state.diametersData };
  }
  return { client_key: workspace.key, position: 0, kind: workspace.kind, order: { ...workspace.record, ...base, client_id: workspace.client.id, order_data: orderData }, ...(state.inventorySelectionsLoaded ? {inventory_selections: state.inventorySelections.map(({component,variant_id,quantity,fulfillment_source}: InventorySelection) => ({component,variant_id,quantity,fulfillment_source}))} : {}) };
}

const nextDraftLineId = (lines: OrderLineItem[]) => -(Math.max(0, ...lines.map(item => Math.abs(item.id || 0))) + 1);

export function applySuggestion(lines: GroupLineItem[], key: string, slot: string, variant: CatalogVariant | null, quantity: number, currency: string): GroupLineItem[] {
  const index = lines.findIndex(item => item.source_client_key === key && item.source_slot === slot);
  if (index >= 0 && lines[index].manually_edited !== false) return lines;
  if (!variant || variant.default_retail == null) return lines; // Removing a selection never silently removes a charge.
  if (variant.currency !== currency) throw new Error('cannotMixCurrencies');
  const suggestion: GroupLineItem = { id: index >= 0 ? lines[index].id : nextDraftLineId(lines), billings_id: index >= 0 ? lines[index].billings_id : 0, source_client_key: key, source_slot: slot, manually_edited: false, sku: variant.sku || '', description: variant.display_name, price: variant.default_retail, quantity, discount: 0, line_total: Math.round(variant.default_retail * quantity * 100)/100, currency: variant.currency, supplied: false };
  return index < 0 ? [...lines, suggestion] : lines.map((item,i) => i === index ? suggestion : item);
}

// A line without a price is a discount line: its discount lowers the deal total.
export const groupLineTotal = (price: number, quantity: number, discount: number) =>
  price * quantity ? Math.max(0, price * quantity - discount) : 0 - discount;

const money = (value: number) => Math.round(value * 100) / 100;

export function billingLineDisplayPrice(item: OrderLineItem) {
  return item.source_slot === 'lens_both' && item.price != null
    ? money(item.price * (item.quantity ?? 2))
    : item.price;
}

export function applyBillingLinePrice<T extends OrderLineItem>(item: T, displayPrice: number): T {
  const pair = item.source_slot === 'lens_both';
  const quantity = pair ? item.quantity || 2 : item.quantity ?? 1;
  const price = pair ? displayPrice / quantity : displayPrice;
  const discount = item.discount_percent ? money(displayPrice * (pair ? 1 : quantity) * item.discount_percent / 100) : item.discount || 0;
  return { ...item, ...(pair ? { quantity } : {}), price, discount,
    line_total: money(groupLineTotal(price, quantity, discount)), manually_edited: true };
}

// An explicit order-card price edits the same line shown by the billing sidebar.
export function applySourcePrice(lines: GroupLineItem[], key: string | undefined, slot: string, price: number, description: string, currency: OrderLineItem['currency']): GroupLineItem[] {
  const index = lines.findIndex(item => item.source_client_key === key && item.source_slot === slot);
  const original = index >= 0 ? lines[index] : { id: nextDraftLineId(lines), billings_id: 0, source_client_key: key, source_slot: slot, description, currency, quantity: slot === 'lens_both' ? 2 : 1 };
  const item = applyBillingLinePrice(original, price);
  return index < 0 ? [...lines, item] : lines.map((line, i) => i === index ? item : line);
}

const lensLineTotal = (item: GroupLineItem) => item.line_total ?? money(groupLineTotal(item.price ?? 0, item.quantity ?? 1, item.discount ?? 0));

export function mergeLensLines(right?: GroupLineItem, left?: GroupLineItem, allowRoundingDifference = false): GroupLineItem | undefined {
  if (!right || !left || right.price == null || left.price == null || right.currency !== left.currency ||
      (right.sku || '') !== (left.sku || '') || Boolean(right.supplied) !== Boolean(left.supplied) ||
      (right.supplied_by || '') !== (left.supplied_by || '')) return undefined;

  const rightQuantity = right.quantity ?? 1;
  const leftQuantity = left.quantity ?? 1;
  const roundedHalves = allowRoundingDifference && rightQuantity === 1 && leftQuantity === 1 &&
    Math.abs(Math.round(right.price * 100) - Math.round(left.price * 100)) === 1;
  if (right.price !== left.price && !roundedHalves) return undefined;
  const quantity = rightQuantity + leftQuantity;
  const price = roundedHalves ? money(right.price + left.price) / quantity : right.price;
  const discount = money((right.discount || 0) + (left.discount || 0));
  const line_total = money(lensLineTotal(right) + lensLineTotal(left));
  if (money(groupLineTotal(price, quantity, discount)) !== line_total) return undefined;

  const rate = right.discount_percent;
  const discount_percent = rate === left.discount_percent && (!rate || money(price * quantity * rate / 100) === discount) ? rate : null;
  const description = [right.description, left.description].filter(Boolean);
  return { ...right, source_slot: 'lens_both', price, quantity, discount, discount_percent, line_total,
    description: [...new Set(description)].join(' / '), manually_edited: right.manually_edited !== false || left.manually_edited !== false };
}

export function setLensBillingLayout(lines: GroupLineItem[], key: string | undefined, split: boolean, allowRoundingDifference = false): GroupLineItem[] {
  const belongsToEntry = (item: GroupLineItem) => item.source_client_key === key;
  const combined = lines.find(item => belongsToEntry(item) && item.source_slot === 'lens_both');
  if (!split) {
    if (combined) return lines;
    const right = lines.find(item => belongsToEntry(item) && item.source_slot === 'lens_right');
    const left = lines.find(item => belongsToEntry(item) && item.source_slot === 'lens_left');
    const merged = mergeLensLines(right, left, allowRoundingDifference);
    return merged ? lines.filter(item => item !== left).map(item => item === right ? merged : item) : lines;
  }

  if (!combined) return lines;
  const totalQuantity = combined.quantity ?? 2;
  const quantity = Math.min(totalQuantity, Math.ceil(totalQuantity / 2));
  const otherQuantity = totalQuantity - quantity;
  const price = combined.price ?? 0;
  // Allocate cents once so an odd pair price does not round up twice when split.
  const gross = billingLineDisplayPrice(combined) ?? 0;
  const rightGross = totalQuantity ? Math.round(Math.round(gross * 100) * quantity / totalQuantity) / 100 : 0;
  const leftGross = money(gross - rightGross);
  const rightPrice = quantity ? rightGross / quantity : price;
  const leftPrice = otherQuantity ? leftGross / otherQuantity : price;
  const totalDiscount = combined.discount || 0;
  const discount = money(totalDiscount * (totalQuantity ? quantity / totalQuantity : 0.5));
  const otherDiscount = money(totalDiscount - discount);
  const rate = combined.discount_percent;
  const discount_percent = !rate || (discount === money(rightGross * rate / 100) &&
    otherDiscount === money(leftGross * rate / 100)) ? rate : null;
  const right = { ...combined, source_slot: 'lens_right', price: rightPrice, quantity, discount, discount_percent,
    line_total: money(groupLineTotal(rightPrice, quantity, discount)) };
  const left = { ...combined, id: nextDraftLineId(lines), source_slot: 'lens_left', price: leftPrice, quantity: otherQuantity, discount: otherDiscount, discount_percent,
    line_total: money(groupLineTotal(leftPrice, otherQuantity, otherDiscount)) };
  return lines.flatMap(item => item === combined ? [right, left] : [item]);
}

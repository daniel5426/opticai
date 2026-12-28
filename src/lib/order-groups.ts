import { apiClient } from './api-client';
import { ApiError } from './api-error';
import type { Billing, BillingPayment, Client, Order, OrderLineItem } from './db/schema-interface';
import type { InventorySelection, CatalogVariant, InventoryComponent } from './inventory';

export type OrderKind = 'regular' | 'contact';
export interface GroupEntry { id?: number; client_key?: string; /** The user left the suggested bag number as it was; the server gives the order its own. */ bag_number_suggested?: boolean; position: number; kind: OrderKind; order: Record<string, any>; inventory_selections?: InventorySelection[] }
export interface OrderGroup { legacy_order?: {kind: OrderKind; id: number}; id: number; clinic_id: number; payer_client_id: number; revision: number; opened_date?: string; entries: GroupEntry[]; clients: Client[]; billing: Billing | null; line_items: GroupLineItem[]; client_keys?: Record<string, number> }
export type GroupLineItem = OrderLineItem & { source_entry_id?: number | null; source_client_key?: string; source_slot?: string | null; manually_edited?: boolean };
export interface EntryHandle { serialize: () => GroupEntry; setMetadata: (patch: Record<string, unknown>) => void; ready: boolean; applySaved?: (entry: GroupEntry) => void; /** The user picked other stock than the order holds. */ stockChanged?: () => boolean }
export type BillingSourceSlot = InventoryComponent | 'lens_both';
/** Where an order added to the group takes its prescription from: an exam by id, or an order as given. */
export interface EntrySource { type: 'exam' | 'order-prescription'; id?: number; order?: Order }
export interface EntryWorkspace { source?: EntrySource; key: string; kind: OrderKind; client: Client; record: Record<string, any>; active?: boolean; editing: boolean; register: (key: string, handle: EntryHandle | null) => void; onChange: (key: string, snapshot: string) => void; lines?: GroupLineItem[]; currency?: Billing['currency']; setPrice?: (key: string, slot: BillingSourceSlot, value: number, description: string) => void; suggest: (key: string, slot: BillingSourceSlot, variant: CatalogVariant | null, quantity: number) => void; setLensBillingLayout?: (key: string, split: boolean) => void }

export async function groupRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await apiClient.orderGroupRequest<T>(path, options);
  if (response.error) throw new ApiError(response);
  return response.data as T;
}

/** Only a server without this route is an older one. Any other failure is reported, never taken for an answer. */
export async function loadOrderGroupCapabilities(): Promise<{ available: boolean }> {
  const result = await apiClient.orderGroupRequest<{ available: boolean }>('/capabilities');
  if (result.status === 404 || result.status === 405) return { available: false };
  if (result.error || !result.data) throw new ApiError({ ...result, error: result.error || 'orderGroupLoadError' });
  return result.data;
}

/** A write that may have been stored although it ended in an error. */
export const maybeStored = (reason: unknown) => reason instanceof ApiError && (reason.outcomeUnknown || (reason.status ?? 0) >= 500);
export const hasCode = (reason: unknown, code: string) => reason instanceof Error && reason.message.includes(code);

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
  return { client_key: workspace.key, position: 0, kind: workspace.kind, ...(state.bagNumberSuggested ? { bag_number_suggested: true } : {}), order: { ...workspace.record, ...base, client_id: workspace.client.id, order_data: orderData }, ...(state.inventorySelectionsLoaded ? {inventory_selections: state.inventorySelections.map(({component,variant_id,quantity,fulfillment_source}: InventorySelection) => ({component,variant_id,quantity,fulfillment_source}))} : {}) };
}

export const nextDraftLineId = (lines: OrderLineItem[]) => -(Math.max(0, ...lines.map(item => Math.abs(item.id || 0))) + 1);

export function applySuggestion(lines: GroupLineItem[], key: string, slot: string, variant: CatalogVariant | null, quantity: number, currency: string): GroupLineItem[] {
  const index = lines.findIndex(item => item.source_client_key === key && item.source_slot === slot);
  if (index >= 0 && lines[index].manually_edited !== false) return lines;
  if (!variant || variant.default_retail == null) return lines; // Removing a selection never silently removes a charge.
  if (variant.currency !== currency) throw new Error('cannotMixCurrencies');
  const suggestion: GroupLineItem = { id: index >= 0 ? lines[index].id : nextDraftLineId(lines), billings_id: index >= 0 ? lines[index].billings_id : 0, source_client_key: key, source_slot: slot, manually_edited: false, sku: variant.sku || '', description: variant.display_name, price: variant.default_retail, quantity, discount: 0, line_total: Math.round(variant.default_retail * quantity * 100)/100, currency: variant.currency, supplied: false };
  return index < 0 ? [...lines, suggestion] : lines.map((item,i) => i === index ? suggestion : item);
}

// A line without a price is a discount line: its discount lowers the deal total. A negative price is money off too.
export const groupLineTotal = (price: number, quantity: number, discount: number) =>
  price * quantity > 0 ? Math.max(0, price * quantity - discount) : price * quantity - discount;

const money = (value: number) => Math.round(value * 100) / 100;

const LINE_AMOUNTS = ['price', 'quantity', 'discount', 'discount_percent'] as const;

/** The lines as they are saved: a typed negative price becomes a discount line, and amounts nobody changed go back as stored. */
export function settleLineAmounts(items: GroupLineItem[], stored: GroupLineItem[] = []): GroupLineItem[] {
  const before = new Map(stored.map(item => [item.id, item]));
  return items.map(item => {
    const saved = before.get(item.id);
    if (saved && LINE_AMOUNTS.every(field => (item[field] || 0) === (saved[field] || 0)))
      return { ...item, ...Object.fromEntries([...LINE_AMOUNTS, 'line_total' as const].filter(field => field in saved).map(field => [field, saved[field]])) };
    const price = item.price || 0;
    const ownDiscount = item.discount_percent ? 0 : item.discount || 0;
    if (price >= 0 || (item.quantity || 0) < 0 || ownDiscount < 0) return item;
    const discount = money(ownDiscount - price * (item.quantity || 1));
    return { ...item, price: 0, discount, discount_percent: null, line_total: -discount };
  });
}

/**
 * The lines a billing-only save stores. A line that an unsaved order change added or altered keeps its stored version,
 * because that order change can still be discarded.
 */
export function billingOnlyLines(items: GroupLineItem[], current: GroupLineItem[], stored: GroupLineItem[], fromOrder: (item: GroupLineItem) => boolean): GroupLineItem[] {
  const before = new Map(stored.map(item => [item.id, item]));
  const lines = items.flatMap(item => fromOrder(item) ? before.get(item.id) ?? [] : [item]);
  // Joining the two eyes' prices on the order drops one stored line.
  const joined = stored.filter(item => !current.some(line => line.id === item.id) &&
    items.some(line => line.source_slot === 'lens_both' && line.source_client_key === item.source_client_key && fromOrder(line)));
  return [...lines, ...joined];
}

/** The content of a value: empty fields and the order of the keys do not count. */
export const plain = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.length ? value.map(plain) : null;
  if (!value || typeof value !== 'object') return value === '' ? null : value ?? null;
  const filled = Object.entries(value).map(([key, item]) => [key, plain(item)] as const).filter(([, item]) => item !== null);
  return filled.length ? Object.fromEntries(filled.sort(([a], [b]) => a.localeCompare(b))) : null;
};

/** True when the refreshed order differs from the one on screen only by its payments. */
export function onlyPaymentsChanged(shown: OrderGroup, latest: OrderGroup): boolean {
  const content = (group: OrderGroup) => JSON.stringify(plain({
    payer: group.payer_client_id, lines: group.line_items, billing: { ...group.billing, prepayment_amount: undefined },
    entries: group.entries.map(({ id, kind, position, order }) => ({ id, kind, position, order })),
  }));
  return content(shown) === content(latest);
}

/** Which of the sent lines the server refused: its place in the list on screen, and its description. */
export function refusedLine(reason: unknown, sent: GroupLineItem[], shown: GroupLineItem[]): { line: number; description: string } | null {
  if (!(reason instanceof ApiError) || reason.status !== 422) return null;
  const detail = reason.detail as { code?: string; line?: number } | { type?: string; loc?: unknown[] }[] | undefined;
  const named = Array.isArray(detail)
    ? detail.find(error => error.type === 'greater_than_equal' && error.loc?.includes('line_items'))?.loc
    : undefined;
  const line = Array.isArray(detail) ? (named ? Number(named[named.indexOf('line_items') + 1]) + 1 : 0)
    : detail?.code === 'billing.line_amount_negative' ? detail.line ?? 0 : 0;
  if (!(line > 0)) return null;
  const refused = sent[line - 1];
  const position = refused?.id ? shown.findIndex(item => item.id === refused.id) : -1;
  return { line: position < 0 ? line : position + 1, description: refused?.description?.trim() || '' };
}

export function billingLineDisplayPrice(item: OrderLineItem) {
  return item.source_slot === 'lens_both' && item.price != null
    ? money(item.price * (item.quantity ?? 2))
    : item.price;
}

export function applyBillingLinePrice<T extends OrderLineItem>(item: T, displayPrice: number): T {
  const pair = item.source_slot === 'lens_both';
  const quantity = pair ? item.quantity || 2 : item.quantity ?? 1;
  const price = pair ? displayPrice / quantity : displayPrice;
  const discount = item.discount_percent ? Math.max(0, money(displayPrice * (pair ? 1 : quantity) * item.discount_percent / 100)) : item.discount || 0;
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

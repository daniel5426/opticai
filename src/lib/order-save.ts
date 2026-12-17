import { ApiError } from './api-error';
import { groupRequest, hasCode, maybeStored, onlyPaymentsChanged, plain, type GroupEntry, type GroupLineItem, type OrderGroup } from './order-groups';
import type { Billing } from './db/schema-interface';

interface SentSave { path: string; method: string; body: string }
/** A save the server has not confirmed: the key it keeps, and the requests whose answer was lost. */
export interface UnconfirmedSave { key: string; lost: SentSave[] }
type Unconfirmed = { current: UnconfirmedSave | null };

export interface GroupSave {
  clinic_id?: number;
  payer_client_id: number;
  revision?: number;
  entries: GroupEntry[];
  removed_entry_ids: number[];
  billing?: Billing;
  line_items?: GroupLineItem[];
}

/** Asks once more when no answer arrived. The request must carry a key, so the server recognises it. */
export const resendLost = <T>(send: () => Promise<T>): Promise<T> =>
  send().catch(reason => { if (reason instanceof ApiError && reason.outcomeUnknown && !reason.aborted) return send(); throw reason; });

const refusedByRevision = (reason: unknown) => hasCode(reason, 'request_key_reused') || hasCode(reason, 'order_group_conflict');

/** Sends a save under the key it keeps until the server confirms it, so it is neither stored twice nor taken for a conflict. */
export async function sendSave<T>(unconfirmed: Unconfirmed, path: string, method: string, payload: unknown): Promise<T> {
  const save = unconfirmed.current ??= { key: crypto.randomUUID(), lost: [] };
  const body = JSON.stringify(payload);
  try {
    const value = await resendLost(() => groupRequest<T>(path, { method, headers: { 'Idempotency-Key': save.key }, body }));
    unconfirmed.current = null;
    return value;
  } catch (reason) {
    const others = save.lost.filter(item => item.path !== path || item.body !== body);
    if (maybeStored(reason)) save.lost = [...others, { path, method, body }];
    else if (!refusedByRevision(reason)) save.lost = others;
    throw reason;
  }
}

/** True when a refused save may be refused only because an earlier one, whose answer was lost, was stored. */
export const mayFollowLostSave = (unconfirmed: Unconfirmed, reason: unknown) =>
  refusedByRevision(reason) && Boolean(unconfirmed.current?.lost.length);

/**
 * The answer to the earlier save whose reply was lost, so the form can continue from it. When somebody changed the order
 * since, it is a real conflict.
 */
export async function recoverSave<T extends { revision: number }>(unconfirmed: Unconfirmed): Promise<T> {
  const { key, lost } = unconfirmed.current!;
  for (const { path, method, body } of lost) {
    const value = await groupRequest<T>(path, { method, headers: { 'Idempotency-Key': key }, body })
      .catch(reason => { if (refusedByRevision(reason)) return null; throw reason; });
    if (!value) continue;
    if (value.revision !== (JSON.parse(body).revision ?? 0) + 1) break;
    unconfirmed.current = null;
    return value;
  }
  throw new ApiError({ error: 'order_group_conflict', status: 409 });
}

/** Lines the stored invoice no longer holds are sent as new ones. */
export function linesFor(items: GroupLineItem[], stored: GroupLineItem[]): GroupLineItem[] {
  const ids = new Set(stored.map(item => item.id));
  return items.map(item => (item.id ?? 0) > 0 && !ids.has(item.id) ? { ...item, id: undefined } : item);
}

/** The draft on screen as an update of what its earlier, unanswered save stored. */
export function continueSave(payload: GroupSave, stored: OrderGroup, billing: Billing, lines: GroupLineItem[]): GroupSave {
  const entries = payload.entries.map(entry => {
    if (entry.id) return entry;
    const id = entry.client_key ? stored.client_keys?.[entry.client_key] : undefined;
    const given = stored.entries.find(item => item.id === id)?.order.order_data?.details?.bag_number;
    const details = entry.order.order_data?.details;
    // The server already numbered this order, unless the user chose the number.
    if (given == null || !(entry.bag_number_suggested || details?.bag_number == null)) return { ...entry, id };
    return { ...entry, id, order: { ...entry.order, order_data: { ...entry.order.order_data, details: { ...details, bag_number: given } } } };
  });
  return {
    ...payload, entries, revision: stored.revision,
    removed_entry_ids: stored.entries.filter(item => !entries.some(entry => entry.id === item.id)).map(item => item.id!),
    ...(payload.billing || stored.billing ? { billing: { ...billing, id: stored.billing?.id }, line_items: linesFor(lines, stored.line_items) } : {}),
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(plain(a)) === JSON.stringify(plain(b));
const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
class SameValueChanged extends Error {}

/** What the user changed since the form opened, and what was stored meanwhile. The two are compared each in its own shape. */
function mergeValue(opened: unknown, mine: unknown, before: unknown, after: unknown): unknown {
  if (same(before, after) || same(mine, after)) return mine;
  if (same(opened, mine)) return after;
  // An order saved for the first time since its form has this section stores it whole.
  if (Array.isArray(mine) && [opened, before ?? mine, after].every(list => Array.isArray(list) && list.length === mine.length))
    return mine.map((item, index) => mergeValue((opened as unknown[])[index], item, (before as unknown[] | undefined)?.[index], (after as unknown[])[index]));
  before ??= {};
  if (![opened, mine, before, after].every(isObject)) throw new SameValueChanged();
  const [o, m, b, a] = [opened, mine, before, after] as Record<string, unknown>[];
  return Object.fromEntries([...new Set([...Object.keys(m), ...Object.keys(a)])].map(key => [key, mergeValue(o[key], m[key], b[key], a[key])]));
}

/**
 * The refused save, carried over what somebody else stored since the order was opened. Null when both changed the same
 * value, the invoice, the stock or the list of orders: then the user decides.
 */
export function mergeOrderSave(payload: GroupSave, opened: { group: OrderGroup; entries: GroupEntry[] }, latest: OrderGroup, stockChanged: (entry: GroupEntry) => boolean): GroupSave | null {
  const before = opened.group;
  const invoice = (group: OrderGroup) => ({ lines: group.line_items, billing: { ...group.billing, prepayment_amount: undefined } });
  const paymentsOnly = onlyPaymentsChanged(before, latest);
  if (before.payer_client_id !== latest.payer_client_id || !same(before.entries.map(entry => entry.id), latest.entries.map(entry => entry.id))) return null;
  if (payload.billing && !same(invoice(before), invoice(latest))) return null;
  const stored = (entries: GroupEntry[], id?: number) => entries.find(entry => entry.id === id)?.order;
  if (payload.removed_entry_ids.some(id => !same(stored(before.entries, id), stored(latest.entries, id)))) return null;
  const paid = (Number(latest.billing?.prepayment_amount) || 0) - (Number(before.billing?.prepayment_amount) || 0);
  try {
    return {
      ...payload, revision: latest.revision,
      entries: payload.entries.map(entry => {
        if (!entry.id || paymentsOnly) return entry;
        // Stock picked by the other person is not part of the order's text, so only an untouched choice can be left out.
        if (stockChanged(entry)) throw new SameValueChanged();
        return { ...entry, inventory_selections: undefined, order: mergeValue(stored(opened.entries, entry.id), entry.order, stored(before.entries, entry.id), stored(latest.entries, entry.id)) as GroupEntry['order'] };
      }),
      ...(payload.billing && paid ? { billing: { ...payload.billing, prepayment_amount: Math.round(((Number(payload.billing.prepayment_amount) || 0) + paid) * 100) / 100 } } : {}),
    };
  } catch (reason) {
    if (reason instanceof SameValueChanged) return null;
    throw reason;
  }
}

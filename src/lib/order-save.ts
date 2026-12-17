import { ApiError } from './api-error';
import { groupRequest, hasCode, maybeStored, type GroupEntry, type GroupLineItem, type OrderGroup } from './order-groups';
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

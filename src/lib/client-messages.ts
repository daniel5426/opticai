import { useQuery } from '@tanstack/react-query';
import i18n from '@/localization/i18n';
import { apiClient } from './api-client';
import type { OrderKind } from './order-groups';

export type MessageChannel = 'sms' | 'email';
export type MessageState = 'sent' | 'queued' | 'failed' | 'unknown' | 'cancelled' | 'scheduled' | 'unavailable';
export type MessageSummary = { id?: string; channel?: MessageChannel; state: MessageState; error?: string | null; at: string };
export type MessageContact = { channel: MessageChannel; destination: string; own: boolean; name: string };
export type OrderMessageContext = { client_name: string; contacts: MessageContact[]; text: string; language: 'he' | 'en' | 'fr';
  history: (MessageSummary & { destination: string; content: string; sent_by: string | null })[] };
export type MessageQuote = { cost: number; allowance: number; billing_units: number; errors: string[] };
export type LatestOrderMessages = { orders: Record<string, MessageSummary>; contact_lens_orders: Record<string, MessageSummary> };
type MessageTexts = { reminder_text: string; order_ready_text: string };
export type ClientMessageSettings = { language: 'he' | 'en' | 'fr'; reminder_enabled: boolean; reminder_channel: 'sms' | 'email' | 'sms_or_email';
  reminder_days: 1 | 2; reminder_time: string; reminder_text: string | null; order_ready_text: string | null; reminder_error?: string | null;
  defaults?: Record<'he' | 'en' | 'fr', MessageTexts> };

export const clientMessages = <T,>(path: string, body?: unknown, method?: string) =>
  apiClient.campaignRequest<T>(`/client-messages${path}`, body, method);

/** The server turns order updates and reminders on; older servers do not have the endpoint at all. */
export function useClientMessagesEnabled() {
  const query = useQuery({ queryKey: ['client-messages-status'], staleTime: 5 * 60_000, retry: false,
    queryFn: () => clientMessages<{ enabled: boolean }>('/status').catch(() => ({ enabled: false })) });
  return Boolean(query.data?.enabled);
}

export function messageError(code: unknown) {
  const key = `clientMessages.errors.${code instanceof Error ? code.message : String(code)}`;
  return i18n.t(i18n.exists(key) ? key : 'clientMessages.errors.generic');
}

export const latestOrderMessagesKey = ['client-messages-orders'];

/** Last update sent for each order on the current page, so staff do not notify a client twice. */
export function useLatestOrderMessages(entries: { kind: OrderKind; id?: number }[]) {
  const enabled = useClientMessagesEnabled();
  const ids = (kind: OrderKind) => entries.filter((entry) => entry.kind === kind && entry.id).map((entry) => entry.id as number).sort((a, b) => a - b);
  const payload = { orders: ids('regular'), contact_lens_orders: ids('contact') };
  const query = useQuery({ queryKey: [...latestOrderMessagesKey, payload], enabled: enabled && payload.orders.length + payload.contact_lens_orders.length > 0,
    queryFn: () => clientMessages<LatestOrderMessages>('/orders/latest', payload),
    refetchInterval: (state) => [...Object.values(state.state.data?.orders ?? {}), ...Object.values(state.state.data?.contact_lens_orders ?? {})].some((row) => row.state === 'queued') ? 15_000 : false });
  return (kind: OrderKind, id?: number) => id ? query.data?.[kind === 'contact' ? 'contact_lens_orders' : 'orders'][String(id)] : undefined;
}

type Slot = { id?: number; date?: string; time?: string };

/** The reminder of each appointment. A moved appointment is asked about again, since it gets its own reminder. */
export function useReminderStates(appointments: Slot[]) {
  const enabled = useClientMessagesEnabled();
  const slots = appointments.filter((row) => row.id).slice(0, 500);
  const query = useQuery({ queryKey: ['client-messages-reminders', slots.map((row) => `${row.id}:${row.date}:${row.time}`).join()], staleTime: 0,
    enabled: enabled && slots.length > 0, queryFn: () => clientMessages<Record<string, MessageSummary>>('/appointments', { ids: slots.map((row) => row.id) }) });
  return query.data ?? {};
}

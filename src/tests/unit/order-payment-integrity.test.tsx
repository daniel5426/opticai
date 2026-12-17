import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/localization/i18n';
import { OrderGroupPaymentCell } from '@/components/order-groups/OrderGroupPaymentCell';
import { BillingTab } from '@/components/BillingTab';
import { groupRequest, type OrderGroup } from '@/lib/order-groups';
import { apiClient } from '@/lib/api-client';
import { ApiError } from '@/lib/api-error';
import { useUser } from '@/contexts/UserContext';
import { toast } from 'sonner';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/order-groups', async original => ({ ...await original<object>(), groupRequest: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ apiClient: { getBilling: vi.fn(), getBillingPayments: vi.fn(), createBillingPayment: vi.fn() } }));
vi.mock('@/components/billing/TerminalPaymentPanel', () => ({ TerminalPaymentPanel: () => null }));

const group = {
  id: 10, clinic_id: 1, payer_client_id: 1, revision: 2, clients: [{ id: 1, first_name: 'Test', last_name: 'Client' }],
  entries: [{ id: 1, kind: 'regular', position: 0, order: { id: 7, client_id: 1, type: 'Distance' } }],
  billing: { id: 50, total_after_discount: 100, prepayment_amount: 30, currency: 'ILS' }, line_items: [],
} as unknown as OrderGroup;

/** Records payments like the server: a request key seen before returns the stored payment. */
function fakeServer() {
  const server = { group: structuredClone(group), payments: [] as any[], posts: [] as { key?: string; revision: number; amount: number }[],
    reply: 'ok' as 'ok' | 'lost' | 'lost before saving', history: 'ok' as 'ok' | 'failed' };
  const claims = new Map<string, { body: string; payment: any }>();
  vi.mocked(groupRequest).mockImplementation(async (path: string, options?: RequestInit) => {
    if (options?.method !== 'POST') {
      if (path === '/10') return structuredClone(server.group);
      if (server.history === 'failed') throw new ApiError({ error: 'Unavailable', status: 503 });
      return structuredClone(server.payments);
    }
    const body = options.body as string;
    const key = (options.headers as any)?.['Idempotency-Key'];
    const revision = Number(path.split('revision=')[1]);
    server.posts.push({ key, revision, amount: JSON.parse(body).amount });
    if (server.reply === 'lost before saving') throw new ApiError({ error: 'timeout', outcomeUnknown: true });
    const claim = key && claims.get(key);
    if (claim && claim.body !== body) throw new ApiError({ error: 'request_key_reused', status: 409 });
    const payment = claim ? claim.payment : { id: server.payments.length + 1, billing_id: 50, currency: 'ILS', ...JSON.parse(body) };
    if (!claim) {
      if (revision !== server.group.revision) throw new ApiError({ error: 'order_group_conflict', status: 409 });
      server.payments = [payment, ...server.payments];
      server.group = { ...server.group, revision: revision + 1, billing: { ...server.group.billing!, prepayment_amount: server.group.billing!.prepayment_amount! + payment.amount } };
      if (key) claims.set(key, { body, payment });
    }
    if (server.reply === 'lost') throw new ApiError({ error: 'timeout', outcomeUnknown: true });
    return structuredClone({ payment, group: server.group });
  });
  return server;
}
const wrap = (child: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{child}</QueryClientProvider>);
const amountField = () => screen.findByRole('textbox', { name: i18n.t('orderGroupAmount') });
const add = () => within(screen.getByRole('menu')).getByRole('button', { name: i18n.t('orderGroupAddPayment') });
async function openCell() {
  wrap(<OrderGroupPaymentCell group={group} />);
  await userEvent.click(screen.getByRole('button', { name: new RegExp(i18n.t('orderGroupPartiallyPaid')) }));
  await enter('20');
}
async function enter(value: string) {
  fireEvent.change(await amountField(), { target: { value } });
  await waitFor(() => expect(add()).toBeEnabled());
}

beforeEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.mocked(useUser).mockReturnValue({ currentUser: { id: 1, role_level: 2 }, currentClinic: { id: 1 } } as any);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('B8: a payment from the orders table', () => {
  test('whose reply was lost is recognised in the refreshed order and not offered again', async () => {
    const server = fakeServer(); server.reply = 'lost';
    await openCell();
    await userEvent.click(add());
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(i18n.t('orderGroupPaymentSaved')));
    expect(server.payments).toHaveLength(1);
    expect(server.posts).toHaveLength(1);
    expect(await amountField()).toHaveValue('');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('that never arrived keeps its key for the next attempt', async () => {
    const server = fakeServer(); server.reply = 'lost before saving';
    await openCell();
    await userEvent.click(add());
    expect(await screen.findByRole('alert')).toHaveTextContent(i18n.t('orderGroupPaymentUnknown'));
    expect(Number((await amountField() as HTMLInputElement).value)).toBe(20);
    server.reply = 'ok';
    await userEvent.click(add());
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(server.payments).toHaveLength(1);
    expect(server.posts[0].key).toEqual(expect.any(String));
    expect(server.posts[1].key).toBe(server.posts[0].key);
  });

  test('cannot be repeated until the order was read again, and then is not recorded twice', async () => {
    const server = fakeServer(); server.reply = 'lost';
    await openCell();
    server.history = 'failed';
    await userEvent.click(add());
    await screen.findByRole('alert');
    expect(add()).toBeDisabled();
    expect(toast.success).not.toHaveBeenCalled();
    server.history = 'ok';
    await userEvent.click(screen.getByRole('button', { name: i18n.t('orderGroupReload') }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(i18n.t('orderGroupPaymentSaved')));
    expect(server.payments).toHaveLength(1);
  });

  test('reads the order again after a conflict, so the next attempt can succeed', async () => {
    const server = fakeServer();
    await openCell();
    server.group = { ...server.group, revision: 5 };
    await userEvent.click(add());
    expect(await screen.findByRole('alert')).toHaveTextContent(i18n.t('orderGroupConflict'));
    await waitFor(() => expect(add()).toBeEnabled());
    await userEvent.click(add());
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(server.posts.map(post => post.revision)).toEqual([2, 5]);
    expect(server.payments).toHaveLength(1);
  });

  test.each(['he', 'en', 'fr'] as const)('says the earlier amount is already recorded when another is tried in its place (%s)', async locale => {
    await i18n.changeLanguage(locale);
    const server = fakeServer(); server.reply = 'lost before saving';
    await openCell();
    await userEvent.click(add());
    await screen.findByRole('alert');
    // The first request reaches the server only now.
    const request = vi.mocked(groupRequest).getMockImplementation()!;
    const { key, revision } = server.posts[0];
    server.reply = 'ok';
    const body = vi.mocked(groupRequest).mock.calls.find(([, options]) => options?.method === 'POST')![1]!.body;
    await request(`/10/payments?revision=${revision}`, { method: 'POST', headers: { 'Idempotency-Key': key! }, body });
    await enter('35');
    await userEvent.click(add());
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(i18n.t('orderGroupPaymentAlreadyRecorded')));
    expect(i18n.t('orderGroupPaymentAlreadyRecorded')).not.toBe('orderGroupPaymentAlreadyRecorded');
    expect(server.payments.map(item => item.amount)).toEqual([20]);
  });
});

function Invoice() {
  const [billing, setBilling] = useState<any>({ id: 50, total_before_discount: 100, total_after_discount: 100, prepayment_amount: 0, currency: 'ILS' });
  const [lines, setLines] = useState<any[]>([]);
  return <BillingTab compact billingFormData={billing} setBillingFormData={setBilling} orderLineItems={lines} setOrderLineItems={setLines} isEditing={false} handleDeleteOrderLineItem={vi.fn()} />;
}

describe('B8 and D1: payments of an invoice', () => {
  beforeEach(() => { vi.mocked(apiClient.getBilling).mockResolvedValue({ data: { id: 50, prepayment_amount: 0 } } as any); });

  test('a payment whose reply was lost is sent again under the same key', async () => {
    vi.mocked(apiClient.getBillingPayments).mockResolvedValue({ data: [] });
    vi.mocked(apiClient.createBillingPayment).mockResolvedValueOnce({ error: 'timeout', outcomeUnknown: true } as any)
      .mockResolvedValue({ data: { id: 1, billing_id: 50, amount: 20, paid_at: '2026-10-18', currency: 'ILS', kind: 'payment' } });
    wrap(<Invoice />);
    await userEvent.click(screen.getByRole('button', { name: i18n.t('orderGroupAddPayment') }));
    await enter('20');
    await userEvent.click(add());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(i18n.t('orderGroupPaymentUnknown')));
    await enter('20');
    await userEvent.click(add());
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(i18n.t('orderGroupPaymentSaved')));
    const keys = vi.mocked(apiClient.createBillingPayment).mock.calls.map(call => call[2]);
    expect(keys).toEqual([expect.any(String), keys[0]]);
    // The next payment is a new one.
    if (!screen.queryByRole('menu')) await userEvent.click(screen.getByRole('button', { name: i18n.t('orderGroupAddPayment') }));
    await enter('5');
    await userEvent.click(add());
    await waitFor(() => expect(apiClient.createBillingPayment).toHaveBeenCalledTimes(3));
    expect(vi.mocked(apiClient.createBillingPayment).mock.calls[2][2]).not.toBe(keys[0]);
  });

  test('a payment that is found in the history after its reply was lost is done, and the next one is new', async () => {
    vi.mocked(apiClient.getBillingPayments).mockResolvedValue({ data: [] });
    vi.mocked(apiClient.createBillingPayment).mockImplementation(async (_billing, sent) => {
      vi.mocked(apiClient.getBillingPayments).mockResolvedValue({ data: [{ ...sent, id: 1, billing_id: 50, currency: 'ILS' }] } as any);
      return { error: 'timeout', outcomeUnknown: true } as any;
    });
    wrap(<Invoice />);
    await userEvent.click(screen.getByRole('button', { name: i18n.t('orderGroupAddPayment') }));
    await enter('20');
    await userEvent.click(add());
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(i18n.t('orderGroupPaymentSaved')));
    expect(toast.error).not.toHaveBeenCalled();
    if (!screen.queryByRole('menu')) await userEvent.click(screen.getByRole('button', { name: i18n.t('orderGroupAddPayment') }));
    await enter('20');
    await userEvent.click(add());
    await waitFor(() => expect(apiClient.createBillingPayment).toHaveBeenCalledTimes(2));
    const keys = vi.mocked(apiClient.createBillingPayment).mock.calls.map(call => call[2]);
    expect(keys[1]).not.toBe(keys[0]);
  });

  test.each(['he', 'en', 'fr'] as const)('a history that cannot be read is an error with Retry, not an unpaid invoice (%s)', async locale => {
    await i18n.changeLanguage(locale);
    vi.mocked(apiClient.getBillingPayments).mockResolvedValue({ error: 'Unavailable', status: 503 });
    wrap(<Invoice />);
    await userEvent.click(screen.getByRole('button', { name: i18n.t('orderGroupPaymentHistory') }));
    expect(await screen.findByRole('alert')).toHaveTextContent(i18n.t('orderGroupPaymentHistoryError'));
    expect(screen.queryByText(i18n.t('orderGroupNoPayments'))).toBeNull();
    vi.mocked(apiClient.getBillingPayments).mockResolvedValue({ data: [{ id: 1, billing_id: 50, amount: 20, paid_at: '2026-10-18', currency: 'ILS', kind: 'payment' }] });
    await userEvent.click(screen.getByRole('button', { name: i18n.t('saveStatus.retry') }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(await screen.findByRole('table')).toHaveTextContent('20');
  });
});

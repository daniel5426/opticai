import React from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/localization/i18n';
import { OrderGroupGate, OrderGroupWorkspace } from '@/components/order-groups/OrderGroupWorkspace';
import { groupRequest } from '@/lib/order-groups';
import { apiClient } from '@/lib/api-client';
import { ApiError } from '@/lib/api-error';
import { toast } from 'sonner';

const fixture = vi.hoisted(() => ({ host: null as HTMLElement | null, orderId: 'group-1' }));
const client = vi.hoisted(() => ({ id: 1, clinic_id: 1, first_name: 'Test', last_name: 'Client' }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ clientId: '1', orderId: fixture.orderId }), useSearch: () => ({}),
  useNavigate: () => async () => undefined, useBlocker: () => ({ status: 'idle' }),
}));
vi.mock('@/contexts/NavigationGuardContext', () => ({ useNavigationGuard: () => ({ registerGuard: () => {} }) }));
vi.mock('@/hooks/useSettings', () => ({ useSettings: () => ({ company: { default_currency: 'ILS' } }) }));
vi.mock('@/contexts/ClientSidebarContext', () => ({ useClientSidebar: () => ({
  currentClient: client, isOpen: true, panelMode: 'billing', panelHost: fixture.host, resetPanelMode: () => {},
}) }));
vi.mock('@/components/site-header', () => ({ SiteHeader: ({ hasUnsavedChanges }: any) => <output data-testid="dirty">{String(hasUnsavedChanges)}</output> }));
vi.mock('@/layouts/ClientSpaceLayout', () => ({ ClientSpaceLayout: ({ children }: any) => children }));
vi.mock('@/components/ClientSelectModal', () => ({ ClientSelectModal: () => null }));
vi.mock('@/components/client-messages/OffersQuestion', () => ({ OffersQuestion: () => null }));
vi.mock('@/lib/client-messages', () => ({ useClientMessagesEnabled: () => false, useLatestOrderMessages: () => () => undefined }));
vi.mock('@/components/client-messages/NotifyClientButton', () => ({ NotifyClientButton: () => null }));
vi.mock('@/components/client-messages/NotifyClientDialog', () => ({ NotifyClientDialog: () => null }));
vi.mock('@/lib/api-client', () => ({ apiClient: { orderGroupRequest: vi.fn(), getBilling: vi.fn(), getBillingPayments: vi.fn() } }));
vi.mock('@/lib/order-groups', async original => ({ ...await original<object>(), groupRequest: vi.fn() }));
vi.mock('@/pages/OrderDetailPage', () => ({ LegacyOrderDetailPage: ({ workspace }: any) => {
  const [notes, setNotes] = React.useState('');
  React.useEffect(() => {
    if (!workspace) return;
    workspace.register(workspace.key, { ready: true, serialize: () => ({ client_key: workspace.key, kind: workspace.kind, order: { ...workspace.record, notes } }) });
    workspace.onChange(workspace.key, JSON.stringify({ formData: { ...workspace.record, notes } }));
    return () => workspace.register(workspace.key, null);
  }, [workspace?.key, workspace?.register, workspace?.onChange, notes]);
  if (!workspace) return <p>Older editor</p>;
  return <>
    <input aria-label="Order notes" value={notes} onChange={event => setNotes(event.target.value)} />
    <button onClick={() => workspace.suggest(workspace.key, 'frame', { currency: 'ILS', default_retail: 300, display_name: 'New frame', sku: 'F1' }, 1)}>Choose frame</button>
  </>;
} }));

type Call = { path: string; method: string; key?: string; body: any };
/** Stores like the server: one group, a revision, and request keys that recognise a repeated write. */
function fakeServer(start: any) {
  const claims = new Map<string, { body: string; reply: () => any }>();
  let id = 100;
  const server = { group: start, calls: [] as Call[], lose: 0, refuse: null as null | (() => void) };
  const withIds = (items: any[]) => items.map(item => item.id > 0 ? item : { ...item, id: id++ });
  vi.mocked(groupRequest).mockReset().mockImplementation(async (path: string, options?: RequestInit) => {
    const method = options?.method || 'GET';
    if (method === 'GET') return structuredClone(server.group);
    const text = options!.body as string;
    const body = text ? JSON.parse(text) : undefined;
    const key = (options!.headers as any)?.['Idempotency-Key'];
    server.calls.push({ path, method, key, body });
    const claim = key && claims.get(`${method} ${key}`);
    if (claim && claim.body !== text) throw new ApiError({ error: 'request_key_reused', status: 409 });
    if (!claim) {
      server.refuse?.();
      const revision = method === 'DELETE' || path.includes('/payments') ? Number(path.split('revision=')[1]) : body.revision;
      if (method !== 'POST' || path.includes('/payments')) if (revision !== server.group.revision) throw new ApiError({ error: 'order_group_conflict', status: 409 });
      let client_keys: Record<string, number> = {};
      if (path.includes('/payments')) {
        server.group = { ...server.group, revision: server.group.revision + 1, billing: { ...server.group.billing, prepayment_amount: server.group.billing.prepayment_amount + body.amount } };
      } else {
        const entries = body.entries && withIds(body.entries).map((entry: any, position: number) => {
          if (entry.client_key) client_keys[entry.client_key] = entry.id;
          return { id: entry.id, position, kind: entry.kind, order: { ...entry.order, id: entry.order.id ?? entry.id } };
        });
        server.group = { line_items: [], ...server.group, id: server.group?.id ?? 7, clinic_id: 1, payer_client_id: body.payer_client_id ?? server.group.payer_client_id, clients: [client],
          revision: (server.group?.revision ?? 0) + 1,
          ...(entries ? { entries } : {}),
          ...(body.billing ? { billing: { id: 5, currency: 'ILS', prepayment_amount: 0, ...server.group?.billing, ...body.billing } } : {}),
          ...(body.line_items ? { line_items: withIds(body.line_items.map(({ source_client_key, ...line }: any) => ({ ...line, source_entry_id: client_keys[source_client_key] ?? line.source_entry_id ?? null }))) } : {}) };
      }
      const reply = () => structuredClone(path.includes('/payments') ? { payment: { id: 9 }, group: server.group } : { ...server.group, client_keys });
      if (key) claims.set(`${method} ${key}`, { body: text, reply });
      if (!key) claims.set(`${method} none`, { body: text, reply });
    }
    if (server.lose > 0) { server.lose--; throw new ApiError({ error: 'timeout', outcomeUnknown: true }); }
    return (claims.get(`${method} ${key ?? 'none'}`)!).reply();
  });
  return server;
}
const stored = (lines: any[] = []) => ({ id: 1, clinic_id: 1, payer_client_id: 1, revision: 1, clients: [client],
  entries: [{ id: 1, position: 0, kind: 'regular', order: { id: 1, client_id: 1, type: 'Distance' } }],
  billing: { id: 5, currency: 'ILS', prepayment_amount: 0, installment_count: 1, total_before_discount: lines.reduce((sum, line) => sum + line.line_total, 0), total_after_discount: lines.reduce((sum, line) => sum + line.line_total, 0) },
  line_items: lines });
const exam = { id: 11, billings_id: 5, description: 'Eye exam', sku: '', price: 200, quantity: 1, discount: 0, discount_percent: null, line_total: 200, currency: 'ILS', supplied: false };
const writes = (server: { calls: Call[] }, method: string) => server.calls.filter(call => call.method === method);

async function open(locale: 'he' | 'en' | 'fr' = 'en', child: React.ReactNode = <OrderGroupWorkspace mode="view" />) {
  await i18n.changeLanguage(locale);
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{child}</QueryClientProvider>);
}
async function edit() {
  const button = await screen.findByRole('button', { name: i18n.t('orderGroupEdit') });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  await waitFor(() => expect(screen.getByTestId('dirty')).toHaveTextContent('false'));
}
const note = (value: string) => fireEvent.change(screen.getByLabelText('Order notes'), { target: { value } });
const saveOrder = () => fireEvent.click(screen.getByRole('button', { name: i18n.t('orderGroupSave') }));
async function openLine(description: string) {
  const row = (await within(fixture.host!).findByText(description)).closest('li')!;
  fireEvent.click(within(row).getByRole('button', { name: i18n.t('orderWorkspace.editItem') }));
}
const field = (name: string) => within(fixture.host!).getByRole('textbox', { name });
const type = (name: string, ...steps: string[]) => { for (const value of steps) fireEvent.change(field(name), { target: { value } }); };
const closeLine = () => fireEvent.click(within(fixture.host!).getByRole('button', { name: i18n.t('orderWorkspace.doneEditing') }));

beforeEach(async () => {
  vi.clearAllMocks();
  fixture.orderId = 'group-1';
  fixture.host = document.createElement('div'); document.body.append(fixture.host);
  const { useUser } = await import('@/contexts/UserContext');
  vi.mocked(useUser).mockReturnValue({ currentUser: { id: 1, role_level: 2 }, currentClinic: { id: 1 } } as any);
});
afterEach(() => { cleanup(); fixture.host?.remove(); });

describe('B1: a cleared amount', () => {
  test.each([['orderGroupPrice', 'price'], ['orderGroupQuantity', 'quantity'], ['orderGroupDiscount', 'discount']])('%s is sent as zero', async (label, name) => {
    const server = fakeServer(stored([{ ...exam, discount: 20, line_total: 180 }]));
    await open(); await openLine('Eye exam');
    type(i18n.t(label), '');
    closeLine();
    await waitFor(() => expect(writes(server, 'PATCH')).toHaveLength(1));
    expect(writes(server, 'PATCH')[0].body.line_items[0]).toHaveProperty(name, 0);
  });
});

describe('B2: negative amounts', () => {
  test('a typed negative price is saved as a discount line', async () => {
    const server = fakeServer(stored([exam, { ...exam, id: 12, description: 'Voucher', price: 0, line_total: 0 }]));
    await open(); await openLine('Voucher');
    type(i18n.t('orderGroupPrice'), '-', '-5', '-50');
    closeLine();
    await waitFor(() => expect(writes(server, 'PATCH')).toHaveLength(1));
    expect(writes(server, 'PATCH')[0].body.line_items[1]).toMatchObject({ price: 0, discount: 50, discount_percent: null, line_total: -50 });
  });

  test('negative lines from an import go back unchanged when another line is edited', async () => {
    const imported = { ...exam, id: 12, description: 'Old credit', price: -80, quantity: 1, discount: null, line_total: -80 };
    const server = fakeServer(stored([exam, imported]));
    await open(); await openLine('Eye exam');
    type(i18n.t('orderGroupPrice'), '210');
    closeLine();
    await waitFor(() => expect(writes(server, 'PATCH')).toHaveLength(1));
    expect(writes(server, 'PATCH')[0].body.line_items[1]).toMatchObject({ price: -80, quantity: 1, discount: null, line_total: -80 });
  });

  test.each(['he', 'en', 'fr'] as const)('a refusal names the line in %s', async locale => {
    const server = fakeServer(stored([exam, { ...exam, id: 12, description: 'Case', price: 30, line_total: 30 }]));
    server.refuse = () => { throw new ApiError({ status: 422, error: 'billing.line_amount_negative', errorDetail: { code: 'billing.line_amount_negative', line: 2, description: 'Case', fields: { discount: -5 } } }); };
    await open(locale); await openLine('Case');
    type(i18n.t('orderGroupDiscount'), '-5');
    closeLine();
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    const message = vi.mocked(toast.error).mock.calls[0][0] as string;
    expect(message).toBe(i18n.t('orderGroupLineRefused', { line: 2, description: 'Case' }));
    expect(message).toContain('2'); expect(message).toContain('Case');
  });
});

describe('B3: a new order whose reply was lost', () => {
  async function newOrder(server: any) {
    fixture.orderId = 'new';
    await open('en', <OrderGroupWorkspace mode="new" />);
    note('first'); server.lose = 2; saveOrder();
    expect((await screen.findAllByText(i18n.t('saveStatus.unknown'))).length).toBeGreaterThan(0);
  }

  test('keeps what was typed afterwards, in the same order', async () => {
    const server = fakeServer(null);
    await newOrder(server);
    expect(writes(server, 'POST')).toHaveLength(2);
    note('typed later'); saveOrder();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(i18n.t('orderGroupSaved')));
    expect(server.group).toMatchObject({ id: 7, revision: 2, entries: [{ order: { notes: 'typed later' } }] });
    expect(server.group.entries).toHaveLength(1);
    expect(new Set(writes(server, 'POST').map(call => call.key)).size).toBe(1);
    expect(writes(server, 'PUT').at(-1)!.path).toBe('/7');
  });

  test('is returned, not created again, when nothing changed', async () => {
    const server = fakeServer(null);
    await newOrder(server);
    saveOrder();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(i18n.t('orderGroupSaved')));
    expect(server.group).toMatchObject({ id: 7, revision: 1 });
    expect(writes(server, 'PUT')).toHaveLength(0);
  });

  test('reports a conflict when somebody changed it meanwhile', async () => {
    const server = fakeServer(null);
    await newOrder(server);
    server.group = { ...server.group, revision: 4 };
    note('typed later'); saveOrder();
    expect((await screen.findAllByText(i18n.t('orderGroupConflict'))).length).toBeGreaterThan(0);
    expect(server.group.entries[0].order.notes).toBe('first');
  });

  test('a refused creation can be corrected and saved again', async () => {
    const server = fakeServer(null);
    fixture.orderId = 'new';
    await open('en', <OrderGroupWorkspace mode="new" />);
    note('first');
    server.refuse = () => { throw new ApiError({ error: 'refused', status: 422 }); };
    saveOrder();
    await screen.findAllByText(i18n.t('orderGroupSaveError'));
    server.refuse = null;
    note('corrected'); saveOrder();
    await waitFor(() => expect(server.group?.entries[0].order.notes).toBe('corrected'));
  });
});

describe('E8: a lost reply when saving an order', () => {
  test('is asked for again instead of being taken for a conflict', async () => {
    const server = fakeServer(stored());
    await open(); await edit();
    note('changed'); server.lose = 1; saveOrder();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(i18n.t('orderGroupSaved')));
    expect(server.group).toMatchObject({ revision: 2, entries: [{ order: { notes: 'changed' } }] });
    expect(toast.error).not.toHaveBeenCalled();
    expect(writes(server, 'PUT').map(call => call.key)).toEqual([expect.any(String), writes(server, 'PUT')[0].key]);
  });

  test('keeps later edits when the first save turns out to be stored', async () => {
    const server = fakeServer(stored());
    await open(); await edit();
    note('changed'); server.lose = 2; saveOrder();
    await screen.findAllByText(i18n.t('saveStatus.unknown'));
    note('changed again'); saveOrder();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(i18n.t('orderGroupSaved')));
    expect(server.group).toMatchObject({ revision: 3, entries: [{ id: 1, order: { notes: 'changed again' } }] });
    expect(screen.queryByText(i18n.t('orderGroupConflict'))).toBeNull();
  });

  test('a lost billing save does not turn the next order save into a conflict', async () => {
    const server = fakeServer(stored([exam]));
    await open(); await edit(); await openLine('Eye exam');
    type(i18n.t('orderGroupPrice'), '250'); server.lose = 2;
    closeLine();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(i18n.t('saveStatus.unknown')));
    note('changed'); saveOrder();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(i18n.t('orderGroupSaved')));
    expect(server.group).toMatchObject({ revision: 3, entries: [{ order: { notes: 'changed' } }], line_items: [{ id: 11, price: 250 }] });
  });

  test('a real change elsewhere is still a conflict', async () => {
    const server = fakeServer(stored());
    await open(); await edit();
    server.group = { ...server.group, revision: 2 };
    note('changed'); saveOrder();
    expect((await screen.findAllByText(i18n.t('orderGroupConflict'))).length).toBeGreaterThan(0);
  });
});

describe('B5: the check for order groups', () => {
  beforeEach(() => fakeServer(stored()));
  test.each([404, 405])('opens the older editor on %s', async status => {
    vi.mocked(apiClient.orderGroupRequest).mockResolvedValue({ error: 'Not Found', status });
    await open('en', <OrderGroupGate mode="view" />);
    expect(await screen.findByText('Older editor')).toBeInTheDocument();
  });

  test.each(['he', 'en', 'fr'] as const)('shows any other failure with Retry in %s', async locale => {
    vi.mocked(apiClient.orderGroupRequest).mockResolvedValueOnce({ error: 'Unavailable', status: 503 }).mockResolvedValue({ data: { available: true } });
    await open(locale, <OrderGroupGate mode="view" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(i18n.t('orderGroupLoadError'));
    expect(screen.queryByText('Older editor')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('saveStatus.retry') }));
    await waitFor(() => expect(screen.getByRole('button', { name: i18n.t('orderGroupEdit') })).toBeEnabled());
  });
});

describe('B7: billing saved while the order has unsaved changes', () => {
  test('leaves out the charge of a frame that is not saved yet, and saves it with the order', async () => {
    const server = fakeServer(stored([exam]));
    await open(); await edit();
    fireEvent.click(screen.getByRole('button', { name: 'Choose frame' }));
    await within(fixture.host!).findByText('New frame');
    await openLine('Eye exam'); type(i18n.t('orderGroupPrice'), '250'); closeLine();
    await waitFor(() => expect(server.group.revision).toBe(2));
    expect(server.group.line_items.map((line: any) => [line.description, line.price])).toEqual([['Eye exam', 250]]);
    // The draft still shows the new frame and stays unsaved.
    expect(within(fixture.host!).getByText('New frame')).toBeInTheDocument();
    expect(screen.getByTestId('dirty')).toHaveTextContent('true');
    saveOrder();
    await waitFor(() => expect(server.group.revision).toBe(3));
    expect(server.group.line_items.map((line: any) => [line.description, line.price])).toEqual([['Eye exam', 250], ['New frame', 300]]);
  });

  test('keeps the stored charge when the frame it belongs to is changed but not saved', async () => {
    const oldFrame = { ...exam, id: 12, description: 'Old frame', price: 100, line_total: 100, source_entry_id: 1, source_slot: 'frame', manually_edited: false };
    const server = fakeServer(stored([exam, oldFrame]));
    await open(); await edit();
    fireEvent.click(screen.getByRole('button', { name: 'Choose frame' }));
    await within(fixture.host!).findByText('New frame');
    await openLine('Eye exam'); type(i18n.t('orderGroupPrice'), '250'); closeLine();
    await waitFor(() => expect(server.group.revision).toBe(2));
    expect(server.group.line_items.map((line: any) => [line.id, line.description, line.price])).toEqual([[11, 'Eye exam', 250], [12, 'Old frame', 100]]);
  });
});

describe('B10: a payment saved while the order is open', () => {
  const pay = async () => {
    vi.mocked(apiClient.getBillingPayments).mockResolvedValue({ data: [] });
    vi.mocked(apiClient.getBilling).mockResolvedValue({ data: { id: 5 } } as any);
    await userEvent.click(within(fixture.host!).getByRole('button', { name: i18n.t('orderGroupAddPayment') }));
    fireEvent.change(await screen.findByRole('textbox', { name: i18n.t('orderGroupAmount') }), { target: { value: '20' } });
    fireEvent.click(within(screen.getByRole('menu')).getByRole('button', { name: i18n.t('orderGroupAddPayment') }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(i18n.t('orderGroupPaymentSaved')));
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  };
  test('lets the next save continue from it', async () => {
    const server = fakeServer(stored([exam]));
    await open(); await edit(); note('mine'); await pay(); saveOrder();
    await waitFor(() => expect(server.group.entries[0].order.notes).toBe('mine'));
    expect(writes(server, 'PUT')[0].body.revision).toBe(2);
  });

  test('does not hide a change somebody else made to the order', async () => {
    const server = fakeServer(stored([exam]));
    await open(); await edit(); note('mine');
    const request = vi.mocked(groupRequest).getMockImplementation()!;
    vi.mocked(groupRequest).mockImplementation(async (path, options) => {
      const reply: any = await request(path, options);
      if (!path.includes('/payments')) return reply;
      // The answer carries a note another computer saved.
      server.group = { ...server.group, revision: 3, entries: [{ ...server.group.entries[0], order: { ...server.group.entries[0].order, notes: 'theirs' } }] };
      return { ...reply, group: structuredClone(server.group) };
    });
    await pay(); saveOrder();
    expect((await screen.findAllByText(i18n.t('orderGroupConflict'))).length).toBeGreaterThan(0);
    expect(server.group.entries[0].order.notes).toBe('theirs');
  });
});

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/localization/i18n';
import { OrderGroupWorkspace } from '@/components/order-groups/OrderGroupWorkspace';
import { groupRequest } from '@/lib/order-groups';
import { buildRegularOrderPrintModel } from '@/lib/order-docx/build-print-models';
import { renderRegularOrderPdfHtml } from '@/lib/order-docx/render-order-pdf';
import { buildOrderForm, orderFileLabel } from '@/lib/order-docx/order-form';

const fixture = vi.hoisted(() => ({ search: {} as any, params: {} as any, variants: vi.fn(), allocations: vi.fn(), error: vi.fn(), navigate: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  useParams: () => fixture.params, useSearch: () => fixture.search, useNavigate: () => fixture.navigate, useBlocker: () => ({ status: 'idle' }),
}));
vi.mock('@/contexts/NavigationGuardContext', () => ({ useNavigationGuard: () => ({ registerGuard: () => {} }) }));
vi.mock('@/hooks/useSettings', () => ({ useSettings: () => ({ company: { default_currency: 'ILS' } }) }));
vi.mock('@/contexts/ClientSidebarContext', () => ({ useClientSidebar: () => ({ isOpen: false, panelMode: 'client', panelHost: null, resetPanelMode: () => {} }) }));
vi.mock('@/components/site-header', () => ({ SiteHeader: ({ hasUnsavedChanges }: any) => <output data-testid="dirty">{String(hasUnsavedChanges)}</output> }));
vi.mock('@/layouts/ClientSpaceLayout', () => ({ ClientSpaceLayout: ({ children }: any) => children }));
vi.mock('@/components/ClientSelectModal', () => ({ ClientSelectModal: () => null }));
vi.mock('@/components/inventory/BarcodeScanButton', () => ({ ProductBarcodeScan: () => null }));
vi.mock('@/pages/OrderDetailPage', () => ({ LegacyOrderDetailPage: () => <div data-testid="prescription-order" /> }));
vi.mock('@/lib/order-groups', async original => ({ ...await original<object>(), groupRequest: vi.fn() }));
vi.mock('@/lib/db/clients-db', () => ({ getClientById: async () => ({ id: 1, first_name: 'Test', last_name: 'Client' }) }));
vi.mock('@/lib/api-client', () => ({ apiClient: { getInventoryVariants: fixture.variants, getOrderInventoryAllocations: fixture.allocations } }));
vi.mock('sonner', () => ({ toast: { error: fixture.error, success: vi.fn(), info: vi.fn() } }));

const variant = { id: 5, display_name: 'Solution 360', currency: 'ILS', default_retail: 50, barcode: '729001', sku: 'S-1', attributes: {}, product: { model: 'Solution 360', category: 'contact_lens' }, balance: { available: 3 } };
const mount = () => render(<QueryClientProvider client={new QueryClient()}><OrderGroupWorkspace mode={fixture.params.orderId ? 'view' : 'new'} /></QueryClientProvider>);
const name = (key: string) => i18n.t(key);
const body = () => JSON.parse(vi.mocked(groupRequest).mock.calls.at(-1)![1]!.body as string);
const save = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: name('orderGroupSave') }));

/** Answers a save as the server does: with ids, the entry's key and its allocations. */
const answerSaves = () => vi.mocked(groupRequest).mockReset().mockImplementation(async (_path, options) => {
  const sent = JSON.parse(options!.body as string);
  const entry = sent.entries[0];
  return { id: 9, clinic_id: 1, payer_client_id: 1, revision: (sent.revision || 0) + 1, clients: [{ id: 1, first_name: 'Test', last_name: 'Client' }],
    client_keys: { [entry.client_key]: 4 },
    entries: [{ id: 4, position: 0, kind: 'regular', order: { ...entry.order, id: 3 },
      inventory_selections: entry.inventory_selections.map((item: any) => ({ ...item, lifecycle_state: 'reserved' })) }],
    billing: { ...sent.billing, id: 7 }, line_items: sent.line_items.map((line: any, index: number) => ({ ...line, id: 100 + index, source_entry_id: 4 })) } as any;
});

beforeEach(async () => {
  vi.clearAllMocks();
  fixture.params = { clientId: '1' }; fixture.search = { type: 'products' };
  fixture.variants.mockImplementation(async (_clinic, options) => ({ data: { items: options.barcode && options.barcode !== variant.barcode ? [] : [variant] } }));
  fixture.allocations.mockResolvedValue({ data: { items: [] } });
  const { useUser } = await import('@/contexts/UserContext');
  vi.mocked(useUser).mockReturnValue({ currentUser: { id: 1, role_level: 2 }, currentClinic: { id: 1 } } as any);
  answerSaves();
});
afterEach(cleanup);

describe.each(['he', 'en', 'fr'])('products order in %s', locale => {
  beforeEach(async () => { await i18n.changeLanguage(locale); });

  it('keeps a cleared catalogue quantity in the draft until a whole quantity is entered', async () => {
    const user = userEvent.setup();
    mount();
    await user.type(await screen.findByRole('combobox', { name: name('productsOrder.add') }), '729001{Enter}');
    const quantity = await screen.findByRole('textbox', { name: name('orderGroupQuantity') });
    await user.clear(quantity);
    await user.keyboard('{Control>}s{/Control}');
    await waitFor(() => expect(fixture.error).toHaveBeenCalledWith(name('productsOrder.invalidQuantity')));
    expect(groupRequest).not.toHaveBeenCalled();
    await user.type(quantity, '2');
    await save(user);
    await waitFor(() => expect(groupRequest).toHaveBeenCalled());
    expect(body().entries[0].inventory_selections[0].quantity).toBe(2);
    expect(body().line_items[0].quantity).toBe(2);
  });

  it('saves catalogue and typed products with their discounts and stock, and nothing clinical', async () => {
    const user = userEvent.setup();
    mount();
    const picker = await screen.findByRole('combobox', { name: name('productsOrder.add') });
    expect(screen.queryByTestId('prescription-order')).toBeNull();
    expect(screen.queryByRole('button', { name: name('orderGroupBilling') })).toBeNull();

    await user.type(picker, 'Cloth{Enter}');
    const price = await screen.findByRole('textbox', { name: name('orderGroupPrice') });
    expect(price).toHaveFocus();
    await user.type(price, '20');
    // A code and Enter adds the product; the same product again adds to its quantity.
    await user.type(picker, '729001{Enter}');
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(2));
    await user.type(picker, '729001{Enter}');
    const stockRow = screen.getAllByRole('listitem')[1];
    await waitFor(() => expect(within(stockRow).getByRole('textbox', { name: name('orderGroupQuantity') })).toHaveValue('2'));
    await user.click(within(stockRow).getByRole('radio', { name: '%' }));
    await user.type(within(stockRow).getByRole('textbox', { name: name('orderWorkspace.discountPercent') }), '10');
    expect(screen.getByTestId('dirty')).toHaveTextContent('true');

    await user.keyboard('{Control>}s{/Control}');
    await waitFor(() => expect(groupRequest).toHaveBeenCalled());
    const sent = body();
    expect(sent.entries[0].order).toMatchObject({ type: 'products', client_id: 1 });
    expect(Object.keys(sent.entries[0].order.order_data)).toEqual(['details']);
    expect(sent.line_items.map((line: any) => [line.description, line.price, line.quantity, line.line_total])).toEqual([['Cloth', 20, 1, 20], ['Solution 360', 50, 2, 90]]);
    expect(sent.entries[0].inventory_selections).toEqual([{ component: sent.line_items[1].source_slot, variant_id: 5, quantity: 2, fulfillment_source: 'inventory' }]);
    expect(sent.billing.total_after_discount).toBe(110);
    await waitFor(() => expect(screen.getByTestId('dirty')).toHaveTextContent('false'));
  });

  it('keeps a percentage off the whole order while products change, and shows the balance', async () => {
    const user = userEvent.setup();
    mount();
    const picker = await screen.findByRole('combobox', { name: name('productsOrder.add') });
    await user.type(picker, '729001{Enter}');
    await screen.findAllByRole('listitem');
    const modes = screen.getAllByRole('group', { name: name('orderWorkspace.discountMode') });
    await user.click(within(modes.at(-1)!).getByRole('radio', { name: '%' }));
    await user.type(screen.getByLabelText(name('productsOrder.orderDiscount')), '10');
    await user.type(picker, '729001{Enter}');
    await user.type(screen.getByLabelText(name('orderGroupPaid')), '30');
    await save(user);
    await waitFor(() => expect(groupRequest).toHaveBeenCalled());
    expect(body().billing).toMatchObject({ total_before_discount: 100, discount_amount: 10, total_after_discount: 90, prepayment_amount: 30 });
  });

  it('does not save an order without products', async () => {
    const user = userEvent.setup();
    mount();
    await screen.findByRole('combobox', { name: name('productsOrder.add') });
    await save(user);
    expect(fixture.error).toHaveBeenCalledWith(name('productsOrder.needsProduct'));
    expect(groupRequest).not.toHaveBeenCalled();
  });
});

it('warns about short stock and can order the product from the supplier instead', async () => {
  await i18n.changeLanguage('en');
  fixture.params = { clientId: '1', orderId: 'group-9' }; fixture.search = {};
  fixture.allocations.mockResolvedValue({ data: { items: [{ component: 'product_a', variant_id: 5, quantity: 1, fulfillment_source: 'inventory', lifecycle_state: 'reserved', variant }] } });
  const group = { id: 9, clinic_id: 1, payer_client_id: 1, revision: 1, clients: [{ id: 1, first_name: 'Test', last_name: 'Client' }],
    entries: [{ id: 4, position: 0, kind: 'regular', order: { id: 3, client_id: 1, type: 'products', order_data: { details: {} } } }],
    billing: { id: 7, currency: 'ILS', total_before_discount: 50, total_after_discount: 50 },
    line_items: [{ id: 1, billings_id: 7, source_entry_id: 4, source_slot: 'product_a', description: 'Solution 360', price: 50, quantity: 1, line_total: 50, currency: 'ILS' }] };
  vi.mocked(groupRequest).mockResolvedValue(group as any);
  const user = userEvent.setup();
  mount();
  await screen.findByText('Solution 360');
  expect(screen.queryByRole('combobox', { name: name('productsOrder.add') })).toBeNull();
  await user.click(screen.getByRole('button', { name: name('orderGroupEdit') }));
  const quantity = await screen.findByRole('textbox', { name: name('orderGroupQuantity') });
  await user.clear(quantity); await user.type(quantity, '5');
  // Three are free and one is already held by this order.
  expect(await screen.findByRole('alert')).toHaveTextContent('Only 4 in stock');
  await user.click(screen.getByRole('button', { name: name('productsOrder.orderFromSupplier') }));
  answerSaves();
  await save(user);
  await waitFor(() => expect(groupRequest).toHaveBeenCalled());
  expect(body().entries[0].inventory_selections).toEqual([{ component: 'product_a', variant_id: 5, quantity: 5, fulfillment_source: 'supplier_ordered' }]);
});

describe('printed products order', () => {
  const context = { kind: 'regular', order: { id: 3, clinic_id: 1, client_id: 1, type: 'products', order_date: '2026-12-01', order_data: { details: { notes: 'Gift wrap' } } },
    client: { id: 1, first_name: 'Dana', last_name: 'Levi' }, clinicsById: { 1: { id: 1, name: 'Main branch' } },
    billing: { id: 7, currency: 'ILS', total_before_discount: 110, total_after_discount: 100, prepayment_amount: 30 },
    payments: [{ amount: 30, paid_at: '2026-12-02', kind: 'payment' }],
    lineItems: [{ id: 1, billings_id: 7, source_entry_id: 4, description: 'Solution', price: 60, quantity: 2, discount: 10, line_total: 110 },
      { id: 2, billings_id: 7, source_entry_id: 8, description: 'Other order', price: 5, quantity: 1, line_total: 5 }] } as any;

  it('lists products, discounts, payments and the balance, with no empty clinical sections', async () => {
    await i18n.changeLanguage('he');
    const data = buildRegularOrderPrintModel(context);
    const html = renderRegularOrderPdfHtml(data);
    for (const text of ['הזמנת מוצרים', 'Main branch', 'Levi Dana', 'Solution', 'תשלומים', 'סכום ביניים', 'יתרה', 'Gift wrap']) expect(html).toContain(text);
    for (const text of ['מרשם', 'SPH', 'עדשות', 'מסגרת', 'שם הבודק']) expect(html).not.toContain(text);
    expect(orderFileLabel('regular', data)).toBe('הזמנת_מוצרים');
  });

  it("shows only the order's own products on a group's earlier page", () => {
    const form = buildOrderForm('regular', buildRegularOrderPrintModel({ ...context, entryId: 4 }), false);
    const grids = form.blocks.filter(block => block.type === 'grid');
    expect(grids).toHaveLength(1);
    expect(grids[0].rows.map(row => row[0])).toEqual(['Solution']);
    expect(form.blocks.some(block => block.type === 'charges')).toBe(false);
  });
});

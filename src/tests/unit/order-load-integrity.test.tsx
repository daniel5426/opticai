import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/localization/i18n';
import { LegacyOrderDetailPage } from '@/pages/OrderDetailPage';
import { OrderItemSourceModal } from '@/components/orders/OrderItemSourceButton';
import { serializeEntry } from '@/lib/order-groups';
import { getAllOrders, getNextBagNumber, getOrderById, getOrdersByClientId } from '@/lib/db/orders-db';
import { getBillingByOrderId, getBillingPayments, getOrderLineItemsByBillingId } from '@/lib/db/billing-db';
import { getExamPageData } from '@/lib/db/exams-db';

const fixture = vi.hoisted(() => ({
  search: {} as Record<string, string>, client: { id: 1, first_name: 'Synthetic', last_name: 'Patient' },
  api: {
    getOrderInventoryAllocations: vi.fn(), getNextBagNumber: vi.fn(), getOrder: vi.fn(), getOrders: vi.fn(), getOrdersByClient: vi.fn(),
    getContactLensOrder: vi.fn(), getContactLensOrders: vi.fn(), getContactLensOrdersByClient: vi.fn(),
    getBillingByOrder: vi.fn(), getBillingPayments: vi.fn(), getOrderLineItems: vi.fn(), getMigrationSourceDataSummary: vi.fn(async () => ({ data: null })),
  },
}));
const toastSpy = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn(), success: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastSpy, Toaster: () => null }));
vi.mock('@/components/order-groups/OrderGroupWorkspace', () => ({ OrderGroupGate: () => null }));
vi.mock('@tanstack/react-router', () => ({ useParams: () => ({ clientId: '1' }), useSearch: () => fixture.search, useNavigate: () => vi.fn(), useBlocker: () => ({ status: 'idle' }) }));
vi.mock('@/components/site-header', () => ({ SiteHeader: () => null }));
vi.mock('@/layouts/ClientSpaceLayout', () => ({ ClientSpaceLayout: ({ children }: any) => children }));
vi.mock('@/contexts/PrysmAgentContext', () => ({ usePrysmAgent: () => null }));
vi.mock('@/components/agent/AgentLinks', () => ({ AgentLink: () => null }));
vi.mock('@/services/agent-client', () => ({ agentJson: vi.fn(), downloadAgentReport: vi.fn() }));
vi.mock('@/contexts/ClientSidebarContext', () => ({ useClientSidebar: () => ({ currentClient: fixture.client }) }));
vi.mock('@/hooks/useSettings', () => ({ useSettings: () => ({ company: { default_currency: 'ILS' } }) }));
vi.mock('@/hooks/shared/useUnsavedChanges', () => ({ useUnsavedChanges: () => ({ baselineInitializedRef: { current: true }, allowNavigationRef: { current: false }, setBaseline: vi.fn() }) }));
vi.mock('@/components/exam/ExamToolbox', () => ({ ExamToolbox: () => null, createToolboxActions: () => ({}) }));
vi.mock('@/lib/db/exams-db', () => ({ getExamPageData: vi.fn(), getExamById: vi.fn() }));
vi.mock('@/lib/db/users-db', () => ({ getAllUsers: async () => [] }));
vi.mock('@/lib/api-client', () => ({ apiClient: fixture.api }));
vi.mock('@/components/orders/RegularOrderTab', () => ({ default: ({ lensFrameTab, onLensFieldChange, onFrameFieldChange, onFrameInventoryClear, orderDetailsFormData, setOrderDetailsFormData }: any) => <>
  <output data-testid="frame">{lensFrameTab.frame.model}</output>
  <output data-testid="lens">{lensFrameTab.lens.right_model}</output>
  <output data-testid="bag">{JSON.stringify(orderDetailsFormData.bag_number ?? null)}</output>
  <button onClick={() => onFrameFieldChange('model', 'Other frame')}>Change frame</button>
  <button onClick={() => onFrameInventoryClear()}>Clear frame</button>
  <button onClick={() => onLensFieldChange('right_model', 'Other lens')}>Change lens</button>
  <button onClick={() => setOrderDetailsFormData((previous: any) => ({ ...previous, bag_number: '77' }))}>Type bag number</button>
</> }));
vi.mock('@/components/orders/ContactOrderTab', () => ({ default: () => null }));

const failed = { error: 'Unavailable', status: 503 };
const frameStock = { component: 'frame', quantity: 1, fulfillment_source: 'inventory', lifecycle_state: 'reserved', variant: { id: 5, display_name: 'Frame', attributes: {} } };
const lensStock = { ...frameStock, component: 'lens_right', variant: { id: 6, display_name: 'Lens', attributes: {} } };
const entryFor = (record: any) => ({ key: 'initial', kind: 'regular', record, client: fixture.client, editing: true, active: true, register: vi.fn(), onChange: vi.fn(), suggest: vi.fn(), setPrice: vi.fn(), setLensBillingLayout: vi.fn(), lines: [], currency: 'ILS' }) as any;
const open = (workspace: any, mode: 'new' | 'view') => render(<QueryClientProvider client={new QueryClient()}><LegacyOrderDetailPage mode={mode} clientId="1" orderId={workspace.record.id ? String(workspace.record.id) : undefined} workspace={workspace} /></QueryClientProvider>);
const isReady = (workspace: any) => Boolean(workspace.register.mock.calls.at(-1)?.[1]?.ready);
const handleOf = async (workspace: any) => { await waitFor(() => expect(isReady(workspace)).toBe(true)); return workspace.register.mock.calls.at(-1)[1]; };
const retry = () => fireEvent.click(screen.getByRole('button', { name: i18n.t('saveStatus.retry') }));

beforeEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
  fixture.search = {};
  for (const read of [fixture.api.getOrders, fixture.api.getOrdersByClient, fixture.api.getContactLensOrders, fixture.api.getContactLensOrdersByClient]) read.mockResolvedValue({ data: [] });
  fixture.api.getOrderInventoryAllocations.mockResolvedValue({ data: { items: [] } });
  fixture.api.getNextBagNumber.mockResolvedValue({ data: { next_bag_number: '12' } });
});
afterEach(cleanup);

describe('B4: the exam a new order takes its prescription from', () => {
  it.each(['he', 'en', 'fr'])('shows an error with Retry when it cannot be loaded, not "no prescription" (%s)', async locale => {
    await i18n.changeLanguage(locale);
    fixture.search = { importSourceId: '99', importSourceType: 'exam' };
    vi.mocked(getExamPageData).mockRejectedValueOnce(new Error('timeout'));
    const entry = entryFor({ client_id: 1 });
    open(entry, 'new');
    expect(await screen.findByRole('alert')).toHaveTextContent(i18n.t('orderGroupLoadError'));
    expect(screen.queryByTestId('frame')).toBeNull();
    expect(isReady(entry)).toBe(false);
    expect(toastSpy.info).not.toHaveBeenCalled();

    vi.mocked(getExamPageData).mockResolvedValue({ exam: { id: 99 }, instances: [{ instance: { id: 1 }, exam_data: { 'final-prescription': { r_sph: -2.25 } } }], chosen_active_instance_id: 1 } as any);
    retry();
    const handle = await handleOf(entry);
    expect(handle.serialize().order.order_data['final-prescription'].r_sph).toBe(-2.25);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('treats an unanswered read that returned nothing as a failure too', async () => {
    fixture.search = { importSourceId: '99', importSourceType: 'exam' };
    vi.mocked(getExamPageData).mockResolvedValue(null as any);
    open(entryFor({ client_id: 1 }), 'new');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(toastSpy.info).not.toHaveBeenCalled();
  });
});

describe('B6: the stock reserved for an order', () => {
  const saved = () => entryFor({ id: 100, client_id: 1, order_data: { lens_frame_tabs: [{ id: 'tab', lens: { right_model: 'Lens' }, frame: { model: 'Frame' } }] } });

  it.each(['he', 'en', 'fr'])('cannot be changed while it is unknown, and the save leaves it alone (%s)', async locale => {
    await i18n.changeLanguage(locale);
    fixture.api.getOrderInventoryAllocations.mockResolvedValue(failed);
    const entry = saved(); open(entry, 'view');
    const handle = await handleOf(entry);
    expect(screen.getByRole('alert')).toHaveTextContent(i18n.t('orderWorkspace.stockLoadError'));
    for (const change of ['Change frame', 'Clear frame', 'Change lens']) fireEvent.click(screen.getByText(change));
    expect(screen.getByTestId('frame')).toHaveTextContent('Frame');
    expect(screen.getByTestId('lens')).toHaveTextContent(/^Lens$/);
    expect(toastSpy.error).toHaveBeenCalledWith(i18n.t('orderWorkspace.stockLoadError'), expect.anything());
    expect(handle.serialize()).not.toHaveProperty('inventory_selections');
  });

  it('is loaded by Retry without an unsaved change, and a change then keeps the other reservations', async () => {
    fixture.api.getOrderInventoryAllocations.mockResolvedValueOnce(failed).mockResolvedValue({ data: { items: [frameStock, lensStock] } });
    const entry = saved(); open(entry, 'view');
    await handleOf(entry);
    const before = entry.onChange.mock.calls.at(-1)[1];
    retry();
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(entry.onChange.mock.calls.at(-1)[1]).toBe(before);
    fireEvent.click(screen.getByText('Clear frame'));
    await waitFor(() => expect(entry.onChange.mock.calls.at(-1)[1]).not.toBe(before));
    const selections = (await handleOf(entry)).serialize().inventory_selections;
    expect(selections.map((item: any) => item.component)).toEqual(['lens_right']);
  });

  it('does not block an order on a server without stock', async () => {
    fixture.api.getOrderInventoryAllocations.mockResolvedValue({ error: 'Not Found', status: 404 });
    const entry = saved(); open(entry, 'view');
    await handleOf(entry);
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByText('Change frame'));
    expect(screen.getByTestId('frame')).toHaveTextContent('Other frame');
  });
});

describe('B9: the bag number of a new order', () => {
  const bag = () => JSON.parse(screen.getByTestId('bag').textContent!);

  it('stays blank when the next number cannot be read', async () => {
    fixture.api.getNextBagNumber.mockResolvedValue(failed);
    const entry = entryFor({ client_id: 1 }); open(entry, 'new');
    const payload = (await handleOf(entry)).serialize();
    expect(bag()).toBeNull();
    expect(payload.order.order_data.details.bag_number ?? null).toBeNull();
  });

  it('is marked as a suggestion until the user types one', async () => {
    const entry = entryFor({ client_id: 1 }); open(entry, 'new');
    const handle = await handleOf(entry);
    expect(bag()).toBe('12');
    expect(handle.serialize()).toMatchObject({ bag_number_suggested: true, order: { order_data: { details: { bag_number: '12' } } } });
    fireEvent.click(screen.getByText('Type bag number'));
    await waitFor(() => expect(bag()).toBe('77'));
    const typed = (await handleOf(entry)).serialize();
    expect(typed).not.toHaveProperty('bag_number_suggested');
    expect(typed.order.order_data.details.bag_number).toBe('77');
  });

  it.each(['he', 'en', 'fr'])('tells the user when the server gave another number (%s)', async locale => {
    await i18n.changeLanguage(locale);
    const entry = entryFor({ client_id: 1 }); open(entry, 'new');
    const handle = await handleOf(entry);
    act(() => handle.applySaved({ order: { id: 100, client_id: 1, order_data: { details: { bag_number: '13' } } } }));
    const message = i18n.t('orderWorkspace.bagNumberAssigned', { number: '13' });
    expect(message).toContain('13');
    expect(toastSpy.info).toHaveBeenCalledWith(message);
    await waitFor(() => expect(bag()).toBe('13'));
  });

  it('is not flagged for an order that is already saved', () => {
    const state = { formData: {}, lensFrameTab: { id: 'tab' }, finalPrescriptionFormData: {}, orderDetailsFormData: { bag_number: '12' }, bagNumberSuggested: false };
    expect(serializeEntry(entryFor({ id: 100, client_id: 1 }), state)).not.toHaveProperty('bag_number_suggested');
  });
});

describe('D1: a failed read is not "no records"', () => {
  it('orders and billing reads report the failure', async () => {
    fixture.api.getOrdersByClient.mockResolvedValue(failed);
    fixture.api.getContactLensOrdersByClient.mockResolvedValue({ data: [] });
    fixture.api.getOrders.mockResolvedValue(failed);
    fixture.api.getOrder.mockResolvedValue(failed);
    fixture.api.getBillingByOrder.mockResolvedValue(failed);
    fixture.api.getBillingPayments.mockResolvedValue(failed);
    fixture.api.getOrderLineItems.mockResolvedValue(failed);
    await expect(getOrdersByClientId(1)).rejects.toMatchObject({ status: 503 });
    await expect(getAllOrders()).rejects.toMatchObject({ status: 503 });
    await expect(getOrderById(1)).rejects.toMatchObject({ status: 503 });
    await expect(getBillingByOrderId(1)).rejects.toMatchObject({ status: 503 });
    await expect(getBillingPayments(1)).rejects.toMatchObject({ status: 503 });
    await expect(getOrderLineItemsByBillingId(1)).rejects.toMatchObject({ status: 503 });
  });

  it('an order or invoice that does not exist is still "none", and an unknown bag number is undefined', async () => {
    fixture.api.getOrder.mockResolvedValue({ error: 'Not Found', status: 404 });
    fixture.api.getBillingByOrder.mockResolvedValue({ error: 'Not Found', status: 404 });
    fixture.api.getNextBagNumber.mockResolvedValue(failed);
    expect(await getOrderById(1)).toBeNull();
    expect(await getBillingByOrderId(1)).toBeNull();
    expect(await getNextBagNumber(1)).toBeUndefined();
  });

  it('a saved order that cannot be loaded shows Retry instead of an empty form', async () => {
    fixture.api.getOrder.mockResolvedValueOnce(failed).mockResolvedValue({ data: { id: 100, client_id: 1, order_data: { lens_frame_tabs: [{ id: 'tab', lens: {}, frame: { model: 'Frame' } }] } } });
    fixture.api.getBillingByOrder.mockResolvedValue({ error: 'Not Found', status: 404 });
    render(<QueryClientProvider client={new QueryClient()}><LegacyOrderDetailPage mode="view" clientId="1" orderId="100" /></QueryClientProvider>);
    expect(await screen.findByRole('alert')).toHaveTextContent(i18n.t('orderGroupLoadError'));
    expect(screen.queryByTestId('frame')).toBeNull();
    retry();
    expect(await screen.findByTestId('frame')).toHaveTextContent('Frame');
  });

  it.each(['he', 'en', 'fr'])('earlier orders that cannot be read are an error with Retry, not an empty list (%s)', async locale => {
    await i18n.changeLanguage(locale);
    fixture.api.getOrdersByClient.mockResolvedValueOnce(failed).mockResolvedValue({ data: [{ id: 5, client_id: 1, type: 'Distance', order_date: '2026-01-02', order_data: { lens_frame_tabs: [{ lens: {}, frame: { model: 'Earlier frame' } }] } }] });
    render(<OrderItemSourceModal isOpen onClose={vi.fn()} source={{ clientId: 1 }} kind="frame" onSelect={vi.fn()} />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText(i18n.t('prescriptionSourceNoOrders'))).toBeNull();
    retry();
    expect(await screen.findByText(/Earlier frame/)).toBeInTheDocument();
  });
});

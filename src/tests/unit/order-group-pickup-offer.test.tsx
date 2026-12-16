import React from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/localization/i18n';
import { OrderGroupWorkspace } from '@/components/order-groups/OrderGroupWorkspace';
import { groupRequest } from '@/lib/order-groups';

const mocks = vi.hoisted(() => ({ enabled: true, success: vi.fn(), target: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ clientId: '1', orderId: 'group-1' }), useSearch: () => ({}), useNavigate: () => vi.fn(), useBlocker: () => ({ status: 'idle' }),
}));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: vi.fn() } }));
vi.mock('@/contexts/NavigationGuardContext', () => ({ useNavigationGuard: () => ({ registerGuard: () => {} }) }));
vi.mock('@/hooks/useSettings', () => ({ useSettings: () => ({ company: { default_currency: 'ILS' } }) }));
vi.mock('@/contexts/ClientSidebarContext', () => ({ useClientSidebar: () => ({ isOpen: false, panelMode: 'client', panelHost: null, resetPanelMode: () => {} }) }));
vi.mock('@/components/site-header', () => ({ SiteHeader: () => null }));
vi.mock('@/layouts/ClientSpaceLayout', () => ({ ClientSpaceLayout: ({ children }: any) => children }));
vi.mock('@/components/ClientSelectModal', () => ({ ClientSelectModal: () => null }));
vi.mock('@/components/BillingTab', () => ({ BillingTab: () => null }));
vi.mock('@/lib/order-groups', async (original) => ({ ...await original<object>(), groupRequest: vi.fn() }));
vi.mock('@/lib/client-messages', async (original) => ({ ...await original<object>(), useClientMessagesEnabled: () => mocks.enabled, useLatestOrderMessages: () => () => undefined }));
vi.mock('@/components/client-messages/NotifyClientButton', () => ({ NotifyClientButton: () => null }));
vi.mock('@/components/client-messages/OffersQuestion', () => ({ OffersQuestion: () => null }));
vi.mock('@/components/client-messages/NotifyClientDialog', () => ({ NotifyClientDialog: ({ target }: any) => { mocks.target(target); return null; } }));
vi.mock('@/pages/OrderDetailPage', () => ({ LegacyOrderDetailPage: ({ workspace }: any) => {
  const [notes, setNotes] = React.useState('');
  React.useEffect(() => {
    workspace.register(workspace.key, { ready: true, serialize: () => ({ order: { ...workspace.record, notes } }) });
    workspace.onChange(workspace.key, JSON.stringify({ formData: { ...workspace.record, notes } }));
    return () => workspace.register(workspace.key, null);
  }, [workspace.key, workspace.register, workspace.onChange, notes]);
  return <input aria-label="Order notes" value={notes} onChange={(event) => setNotes(event.target.value)} />;
} }));
const READY = 'ממתין לאיסוף לקוח';
beforeEach(() => { mocks.enabled = true; mocks.success.mockReset(); mocks.target.mockReset(); });
afterEach(cleanup);

/** Saves an order whose status goes from `before` to `after`. */
async function save(before: string, after: string) {
  const { useUser } = await import('@/contexts/UserContext');
  vi.mocked(useUser).mockReturnValue({ currentUser: { id: 1, role_level: 2 }, currentClinic: { id: 1 } } as any);
  const group = (status: string, revision: number): any => ({ id: 1, clinic_id: 1, payer_client_id: 1, revision, clients: [{ id: 1, first_name: 'Dana', last_name: 'Levi' }],
    entries: [{ id: 1, position: 0, kind: 'regular', order: { id: 7, client_id: 1, type: 'Distance', order_data: { details: { order_status: status } } } }], billing: null, line_items: [] });
  vi.mocked(groupRequest).mockReset().mockImplementation(async (_path, options) => options?.method === 'PUT' ? group(after, 2) : group(before, 1));
  render(<QueryClientProvider client={new QueryClient()}><OrderGroupWorkspace mode="view" /></QueryClientProvider>);
  const edit = await screen.findByRole('button', { name: i18n.t('orderGroupEdit') });
  await waitFor(() => expect(edit).toBeEnabled()); fireEvent.click(edit);
  fireEvent.change(await screen.findByLabelText('Order notes'), { target: { value: 'done' } });
  fireEvent.click(screen.getByRole('button', { name: i18n.t('orderGroupSave') }));
  await waitFor(() => expect(mocks.success).toHaveBeenCalled());
  return mocks.success.mock.lastCall!;
}

test('saving an order that became ready offers to notify that client', async () => {
  const [, options] = await save('נשלח לייצור', READY);
  expect(options.action.label).toBe(i18n.t('clientMessages.notify'));
  act(() => options.action.onClick());
  expect(mocks.target).toHaveBeenLastCalledWith({ kind: 'regular', orderId: 7 });
});

test.each([['it was already ready', READY, READY, true], ['it is not ready', 'נשלח לייצור', 'ממתין לעדשות', true], ['messages are off', 'נשלח לייצור', READY, false]])(
  'saving stays quiet when %s', async (_, before, after, enabled) => {
    mocks.enabled = enabled;
    expect(await save(before, after)).toEqual([i18n.t('orderGroupSaved')]);
  });

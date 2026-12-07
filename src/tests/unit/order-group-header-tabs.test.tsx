import React from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/localization/i18n';
import { OrderGroupWorkspace } from '@/components/order-groups/OrderGroupWorkspace';
import { groupRequest } from '@/lib/order-groups';

const router = vi.hoisted(() => ({
  navigate: vi.fn(),
  location: { pathname: '/clients/1/orders/group-1', state: {} },
  history: { subscribe: () => () => {}, back: () => {}, forward: () => {} },
}));
const guardState = vi.hoisted(() => ({ guard: null as null | ((next: () => void) => void) }));

vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ clientId: '1', orderId: 'group-1' }),
  useSearch: () => ({}),
  useNavigate: () => router.navigate,
  useBlocker: () => ({ status: 'idle' }),
  useLocation: () => router.location,
  useRouter: () => ({ history: router.history }),
  useCanGoBack: () => false,
  Link: ({ children }: any) => <a>{children}</a>,
}));
vi.mock('@/contexts/NavigationGuardContext', () => ({
  useNavigationGuard: () => ({
    registerGuard: (guard: (next: () => void) => void) => { guardState.guard = guard; },
    runGuard: (next: () => void) => (guardState.guard ? guardState.guard(next) : next()),
  }),
}));
vi.mock('@/hooks/useSettings', () => ({ useSettings: () => ({ company: { default_currency: 'ILS' } }) }));
vi.mock('@/contexts/ClientSidebarContext', () => ({ useClientSidebar: () => ({
  currentClient: { id: 1, first_name: 'Test', last_name: 'Client' }, toggleSidebar: () => {},
  isOpen: false, panelMode: 'client', panelHost: null, resetPanelMode: () => {}, closeSidebar: () => {},
}) }));
vi.mock('@/hooks/client/useClientTabQueries', () => ({ useClientExamDatesQuery: () => ({}) }));
vi.mock('@/components/agent/AgentVoice', () => ({ AgentEntryButtons: () => null }));
vi.mock('@/layouts/ClientSpaceLayout', () => ({ ClientSpaceLayout: ({ children }: any) => children }));
vi.mock('@/components/ClientSelectModal', () => ({ ClientSelectModal: () => null }));
vi.mock('@/lib/order-groups', async original => ({ ...await original<object>(), groupRequest: vi.fn() }));
vi.mock('@/pages/OrderDetailPage', () => ({ LegacyOrderDetailPage: ({ workspace }: any) => {
  const [notes, setNotes] = React.useState('');
  React.useEffect(() => {
    workspace.register(workspace.key, { ready: true, serialize: () => ({ order: { ...workspace.record, notes } }) });
    workspace.onChange(workspace.key, JSON.stringify({ formData: { ...workspace.record, notes } }));
    return () => workspace.register(workspace.key, null);
  }, [workspace.key, workspace.register, workspace.onChange, notes]);
  return <input aria-label="Order notes" value={notes} onChange={event => setNotes(event.target.value)} />;
} }));

const activeTabName = () => screen.getAllByRole('tab').find(tab => tab.getAttribute('data-state') === 'active')?.textContent;

async function openDirtyOrderAndClickReferrals() {
  await i18n.changeLanguage('he');
  const { useUser } = await import('@/contexts/UserContext');
  vi.mocked(useUser).mockReturnValue({ currentUser: { id: 1, role_level: 2 }, currentClinic: { id: 1 } } as any);
  vi.mocked(groupRequest).mockReset().mockResolvedValue({ id: 1, clinic_id: 1, payer_client_id: 1, revision: 1,
    clients: [{ id: 1, first_name: 'Test', last_name: 'Client' }],
    entries: [{ id: 1, position: 0, kind: 'regular', order: { id: 1, client_id: 1, type: 'Distance' } }],
    billing: { id: 5, currency: 'ILS', total_after_discount: 0 }, line_items: [] } as any);
  render(<QueryClientProvider client={new QueryClient()}><OrderGroupWorkspace mode="view" /></QueryClientProvider>);
  const edit = await screen.findByRole('button', { name: i18n.t('orderGroupEdit') });
  await waitFor(() => expect(edit).toBeEnabled());
  fireEvent.click(edit);
  fireEvent.change(await screen.findByLabelText('Order notes'), { target: { value: 'changed' } });
  expect(activeTabName()).toBe(i18n.t('orders'));

  const referrals = screen.getByRole('tab', { name: i18n.t('referrals') });
  fireEvent.mouseDown(referrals);
  fireEvent.click(referrals);
  return await screen.findByRole('button', { name: 'המשך עריכה' });
}

beforeEach(() => { router.navigate.mockReset(); guardState.guard = null; });
afterEach(cleanup);

describe('order group header tabs behind the unsaved-changes prompt', () => {
  test('cancelling keeps the highlight on the current tab', async () => {
    const keepEditing = await openDirtyOrderAndClickReferrals();
    expect(activeTabName()).toBe(i18n.t('orders'));

    fireEvent.click(keepEditing);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'המשך עריכה' })).not.toBeInTheDocument());
    expect(activeTabName()).toBe(i18n.t('orders'));
    expect(screen.getByLabelText('Order notes')).toHaveValue('changed');
    expect(router.navigate).not.toHaveBeenCalled();
  });

  test('confirming opens the clicked client tab', async () => {
    await openDirtyOrderAndClickReferrals();
    fireEvent.click(screen.getByRole('button', { name: 'עזיבה ללא שמירה' }));
    expect(router.navigate).toHaveBeenCalledTimes(1);
    expect(router.navigate).toHaveBeenCalledWith({ to: '/clients/$clientId', params: { clientId: '1' }, search: { tab: 'referrals' } });
  });
});

import React from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/localization/i18n';
import { LookupSelect } from '@/components/ui/lookup-select';
import { ClientSidebarProvider, useClientSidebar } from '@/contexts/ClientSidebarContext';
import { ClientSidebar } from '@/components/ClientSidebar';
import { groupRequest } from '@/lib/order-groups';
import { OrderGroupWorkspace } from '@/components/order-groups/OrderGroupWorkspace';

const fixtures = vi.hoisted(() => ({
  client: { id: 1, clinic_id: 1, first_name: 'Test', last_name: 'Client' },
  group: { id: 1, clinic_id: 1, payer_client_id: 1, revision: 1, entries: [
    { id: 1, position: 0, kind: 'regular', order: { id: 1, client_id: 1, type: 'Distance' } },
    { id: 2, position: 1, kind: 'contact', order: { id: 2, client_id: 1, type: 'Contact' } },
  ], clients: [{ id: 1, clinic_id: 1, first_name: 'Test', last_name: 'Client' }], billing: null, line_items: [] },
}));
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ clientId: '1', orderId: 'group-1' }),
  useSearch: () => ({}), useLocation: () => ({ pathname: '/clients/1/orders/group-1' }),
  useNavigate: () => vi.fn(), useBlocker: () => ({ status: 'idle' }),
}));
vi.mock('@/contexts/NavigationGuardContext', () => ({ useNavigationGuard: () => ({ registerGuard: () => () => {} }) }));
vi.mock('@/hooks/useSettings', () => ({ useSettings: () => ({ company: { default_currency: 'ILS' } }) }));
vi.mock('@/hooks/useLookupData', () => ({ useLookupData: () => ({ data: [{ id: 1, name: 'Distance' }, { id: 2, name: 'Reading' }], loading: false, createItem: vi.fn(), isCreating: false }) }));
vi.mock('@/lib/api-client', () => ({ apiClient: {
  getClient: async () => ({ data: fixtures.client }),
  getClientById: async () => ({ data: fixtures.client }),
  markClientVisited: async () => ({ data: { success: true } }),
  getExamsByClient: async () => ({ data: [{ dominant_eye: 'L' }] }),
} }));
vi.mock('@/lib/order-groups', async importOriginal => ({ ...await importOriginal<object>(), groupRequest: vi.fn(async (_path: string, options?: RequestInit) => {
  if (!options) return fixtures.group;
  const payload = JSON.parse(options.body as string);
  return { ...fixtures.group, revision: 2, payer_client_id: payload.payer_client_id || 1, billing: { ...payload.billing, id: 5 }, line_items: payload.line_items };
}) }));
vi.mock('@/contexts/PrysmAgentContext', () => ({ usePrysmAgent: () => null }));
vi.mock('@/components/site-header', () => ({ SiteHeader: () => null }));
vi.mock('@/components/ClientSelectModal', () => ({ ClientSelectModal: () => null }));
vi.mock('@/components/agent/AgentChatPanel', () => ({ AgentChatPanel: () => null }));
vi.mock('@/pages/OrderDetailPage', () => ({ LegacyOrderDetailPage: ({ workspace }: any) => {
  const [type, setType] = React.useState(workspace.record.type);
  React.useEffect(() => {
    workspace.register(workspace.key, { ready: true, serialize: () => ({ ...workspace.record, type }), setMetadata: (patch: any) => setType(patch.type) });
    workspace.onChange(workspace.key, JSON.stringify({ formData: { ...workspace.record, type }, contactFormData: { ...workspace.record, type } }));
    return () => workspace.register(workspace.key, null);
  }, [workspace.register, workspace.onChange, workspace.key, type]);
  return <div>{type}</div>;
} }));

function InfoSwitch() {
  const { toggleSidebar } = useClientSidebar();
  return <button onClick={toggleSidebar}>Client info</button>;
}
function renderWorkspace() {
  localStorage.clear();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}><ClientSidebarProvider><InfoSwitch /><OrderGroupWorkspace mode="view" /><ClientSidebar /></ClientSidebarProvider></QueryClientProvider>);
}
afterEach(cleanup);

describe.each([
  ['he', 'מהבדיקה האחרונה של הלקוח', 'עין דומיננטית: שמאל'],
  ['en', "From the client's latest exam", 'Dominant eye: Left'],
  ['fr', 'Du dernier examen du client', 'Œil dominant: Gauche'],
] as const)('order workspace in %s', (locale, eyeTitle, eyeLabel) => {
  test('billing uses the existing panel and survives switching to client info', async () => {
    await i18n.changeLanguage(locale);
    const { useUser } = await import('@/contexts/UserContext');
    vi.mocked(useUser).mockReturnValue({ currentUser: { id: 1, role_level: 2 }, currentClinic: { id: 1 } } as any);
    const view = renderWorkspace();
    const billingButton = await screen.findByRole('button', { name: i18n.t('orderGroupBilling') });
    await waitFor(() => expect(billingButton).toBeEnabled());
    fireEvent.click(billingButton);
    const payer = await screen.findByText(i18n.t('orderGroupPayer'));
    const panel = payer.closest('[data-slot="card"]');
    expect(panel).not.toBeNull();
    expect(view.container.querySelectorAll('[aria-valuenow]')).toHaveLength(1);
    expect(payer.closest('[dir]')).toHaveAttribute('dir', locale === 'he' ? 'rtl' : 'ltr');
    expect(screen.getByRole('button', { name: i18n.t('orderGroupEdit') })).toBeEnabled();
    expect(screen.queryByRole('button', { name: i18n.t('agent.returnInfo') })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: i18n.t('orderGroupAddItem') })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('orderWorkspace.editValue', { value: i18n.t('orderGroupInstallments') }) }));
    const installments = view.container.querySelector('input[name="installment_count"]') as HTMLInputElement;
    fireEvent.change(installments, { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('orderGroupSave') }));
    await waitFor(() => expect(view.container.querySelector('input[name="installment_count"]')).toBeNull());
    const payload = JSON.parse(vi.mocked(groupRequest).mock.calls.filter(([, options]) => options?.method === 'PATCH').at(-1)![1]!.body as string);
    expect(payload.billing.installment_count).toBe(3);
    expect(payload).not.toHaveProperty('entries');
    fireEvent.click(screen.getByRole('button', { name: i18n.t('orderGroupAddItem') }));
    fireEvent.change(screen.getByLabelText(i18n.t('orderGroupDescription')), { target: { value: 'Test charge' } });
    fireEvent.change(screen.getByLabelText(i18n.t('orderGroupPrice')), { target: { value: '25' } });
    fireEvent.change(screen.getByRole('textbox', { name: i18n.t('orderWorkspace.editValue', { value: i18n.t('orderGroupTotal') }) }), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('orderWorkspace.doneEditing') }));
    await waitFor(() => expect(screen.queryByLabelText(i18n.t('orderGroupDescription'))).not.toBeInTheDocument());
    const itemPayload = JSON.parse(vi.mocked(groupRequest).mock.calls.filter(([, options]) => options?.method === 'PATCH').at(-1)![1]!.body as string);
    expect(itemPayload.line_items[0]).toMatchObject({ description: 'Test charge', price: 25, discount: 5, line_total: 20 });
    expect(itemPayload).not.toHaveProperty('entries');
    fireEvent.click(screen.getByRole('button', { name: 'Client info' }));
    expect(screen.queryByText(i18n.t('orderGroupPayer'))).not.toBeInTheDocument();
    const eye = await screen.findByTitle(eyeTitle);
    expect(eye).toHaveTextContent(eyeLabel);
    expect(eye.closest('[dir]')).toHaveAttribute('dir', locale === 'he' ? 'rtl' : 'ltr');
    fireEvent.click(billingButton);
    expect((await screen.findByText(i18n.t('orderGroupPayer'))).closest('[data-slot="card"]')).toBe(panel);
    expect(screen.getByRole('button', { name: i18n.t('orderWorkspace.editValue', { value: i18n.t('orderGroupInstallments') }) })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('orderGroupClosePanel') }));
    expect(billingButton).toHaveAttribute('aria-pressed', 'false');
  });

  test('text lookup supports editing, reopening, and a portalled menu in the active direction', async () => {
    await i18n.changeLanguage(locale);
    const changed = vi.fn();
    render(<LookupSelect variant="text" value="" placeholder="Type" ariaLabel="Order type" lookupType="orderType" dir={locale === 'he' ? 'rtl' : 'ltr'} onChange={changed} />);
    const input = screen.getByRole('textbox', { name: 'Order type' });
    fireEvent.focus(input);
    const choice = await screen.findByText('Reading');
    expect(choice.closest('[dir]')).toHaveAttribute('dir', locale === 'he' ? 'rtl' : 'ltr');
    fireEvent.mouseDown(choice);
    expect(changed).toHaveBeenCalledWith('Reading');
    expect(screen.queryByText('Distance')).not.toBeInTheDocument();
    fireEvent.click(input);
    expect(await screen.findByText('Reading', { selector: 'span:not([aria-hidden])' })).toBeInTheDocument();
    fireEvent.change(input, { target: { value: 'Dist' } });
    const distance = await screen.findByText('Distance');
    expect(distance).toBeInTheDocument();
    fireEvent.mouseDown(distance);
  });
});

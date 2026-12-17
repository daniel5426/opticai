import React from 'react';
import i18n from '@/localization/i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AllAppointmentsPage from '@/pages/AllAppointmentsPage';
import AllReferralsPage from '@/pages/AllReferralsPage';
import ClientsPage from '@/pages/ClientsPage';
import ClientsMergePage from '@/pages/ClientsMergePage';
import InventoryPage from '@/pages/InventoryPage';
import { ClientFilesTab } from '@/components/client/ClientFilesTab';
import { ClientReferralTab } from '@/components/client/ClientReferralTab';

const api = vi.hoisted(() => ({
  getAppointmentsPaginated: vi.fn(), getReferralsPaginated: vi.fn(), getFamiliesPaginated: vi.fn(),
  getClientsPaginated: vi.fn(), getReferralsByClient: vi.fn(), getFilesByClient: vi.fn(), getRecordClinics: vi.fn(), getClientDuplicateGroups: vi.fn(),
  getInventoryVariants: vi.fn(), getInventorySettings: vi.fn(async () => ({ data: {} })),
}));
const search = vi.hoisted(() => ({ q: '', page: 1, sort: '', filters: '', dateScope: 'all', examName: 'all', urgency: 'all', referralType: 'all', gender: 'all', mode: 'clients' }));
const clinic = vi.hoisted(() => ({ id: 65, company_id: 7 }));
const navigate = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', () => ({ apiClient: api }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate, useSearch: () => search, useParams: () => ({ clientId: '1' }), Link: () => null }));
vi.mock('@/contexts/UserContext', () => ({ useUser: () => ({ currentClinic: clinic, currentUser: { id: 1, company_id: 7 } }) }));
vi.mock('@/components/site-header', () => ({ SiteHeader: () => null }));
vi.mock('@/components/GuardedRouterLink', () => ({ GuardedRouterLink: ({ children }: React.PropsWithChildren) => <a>{children}</a> }));
vi.mock('@/components/table-export/context', async original => ({ ...await original<object>(), TableExportProvider: ({ children }: React.PropsWithChildren) => <>{children}</> }));
vi.mock('@/components/table-filters-bar', async original => ({ ...await original<object>(), TableFiltersBar: () => null }));
vi.mock('@/hooks/useSettings', () => ({ useSettings: () => ({ settings: null }) }));
vi.mock('@/components/ClientSelectModal', () => ({ ClientSelectModal: () => null }));
vi.mock('@/components/migration/ImportedSourceDataDialog', () => ({ ImportedSourceDataDialog: () => null }));
vi.mock('@/lib/db/settings-db', () => ({ getSettings: vi.fn(async () => null) }));
vi.mock('@/lib/db/exam-layouts-db', () => ({ getAllExamLayouts: vi.fn(async () => []) }));
vi.mock('@/lib/db/users-db', () => ({ getAllUsers: vi.fn(async () => []), getUsersByClinic: vi.fn(async () => []) }));

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });

const failure = { error: 'offline', status: 503 };
const empty = { data: { items: [], total: 0, has_more: false } };
const open = (node: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>,
);
const retry = () => screen.findByRole('button', { name: i18n.t('saveStatus.retry') });

beforeEach(async () => { await i18n.changeLanguage('he'); Element.prototype.scrollIntoView = vi.fn(); api.getRecordClinics.mockResolvedValue({ data: [] }); api.getInventorySettings.mockResolvedValue({ data: {} }); });
afterEach(() => { cleanup(); vi.resetAllMocks(); });

describe('a list that could not be read is an error, never "no records"', () => {
  it.each([
    ['appointments', api.getAppointmentsPaginated, <AllAppointmentsPage />, 'לא נמצאו תורים'],
    ['referrals', api.getReferralsPaginated, <AllReferralsPage />, 'לא נמצאו הפניות'],
    ['clients', api.getClientsPaginated, <ClientsPage />, 'לא נמצאו לקוחות'],
    ['stock', api.getInventoryVariants, <InventoryPage />, 'אין ספקים התואמים'],
  ])('%s', async (_name, request, page, emptyText) => {
    request.mockResolvedValue(failure);
    open(page);
    const button = await retry();
    expect(screen.queryByText(emptyText, { exact: false })).toBeNull();
    request.mockResolvedValue(empty);
    await act(async () => { fireEvent.click(button); });
    expect(await screen.findByText(emptyText, { exact: false })).toBeInTheDocument();
  });

  it('families in the clients page', async () => {
    search.mode = 'families';
    api.getFamiliesPaginated.mockResolvedValueOnce(failure).mockResolvedValue(empty);
    open(<ClientsPage />);
    fireEvent.click(await retry());
    expect(await screen.findByText('לא נמצאו משפחות')).toBeInTheDocument();
    search.mode = 'clients';
  });

  it('inside a client file', async () => {
    api.getReferralsByClient.mockResolvedValueOnce(failure).mockResolvedValue({ data: [] });
    open(<ClientReferralTab />);
    fireEvent.click(await retry());
    expect(await screen.findByText('לא נמצאו הפניות')).toBeInTheDocument();

    api.getFilesByClient.mockResolvedValue(failure);
    cleanup();
    open(<ClientFilesTab />);
    await retry();
    expect(screen.queryByText('לא נמצאו מסמכים.')).toBeNull();
  });
});

it('the page of likely duplicates does not call a failed search "no duplicates"', async () => {
  api.getClientDuplicateGroups.mockResolvedValueOnce(failure).mockResolvedValue(empty);
  open(<ClientsMergePage />);
  const button = await retry();
  expect(screen.queryByText(i18n.t('clientRecords.merge.noneFound'))).toBeNull();
  fireEvent.click(button);
  expect(await screen.findByText(i18n.t('clientRecords.merge.noneFound'))).toBeInTheDocument();
});

it('a failed refresh in the background keeps the rows that are shown', async () => {
  api.getReferralsPaginated.mockResolvedValue({ data: { items: [{ id: 1, client_id: 1, type: 'עיניים', date: '2026-12-01' }], total: 1, has_more: false } });
  open(<AllReferralsPage />);
  expect(await screen.findByText('עיניים')).toBeInTheDocument();
  api.getReferralsPaginated.mockResolvedValue(failure);
  await act(async () => { window.dispatchEvent(new CustomEvent('prysm:client-records-changed', { detail: { family: 'referrals' } })); });
  await waitFor(() => expect(api.getReferralsPaginated.mock.calls.length).toBeGreaterThan(2));
  expect(screen.getByText('עיניים')).toBeInTheDocument();
});

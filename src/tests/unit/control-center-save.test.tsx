import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/localization/i18n';
import { NavigationGuardProvider, useNavigationGuard } from '@/contexts/NavigationGuardContext';

const api = vi.hoisted(() => ({
  getCompany: vi.fn(), getCompanies: vi.fn(), getUser: vi.fn(), getUsersByCompany: vi.fn(), saveAll: vi.fn(),
  getControlCenterClinics: vi.fn(), getControlCenterUsers: vi.fn(), getClinic: vi.fn(), updateClinic: vi.fn(), createClinic: vi.fn(),
}));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/lib/api-client', () => ({ apiClient: api }));
vi.mock('@/lib/auth/AuthService', () => ({ authService: {} }));
const session = vi.hoisted(() => ({ current: {} as any }));
vi.mock('@/contexts/UserContext', () => ({ useUser: () => session.current }));
vi.mock('@tanstack/react-router', async importOriginal => ({
  ...await importOriginal<typeof import('@tanstack/react-router')>(),
  useNavigate: () => vi.fn(), useRouter: () => ({ navigate: vi.fn() }), useSearch: () => ({}), useBlocker: () => ({ status: 'idle' }),
}));
vi.mock('@/components/site-header', () => ({ SiteHeader: () => null }));
vi.mock('@/components/settings/GoogleCalendarIntegration', () => ({ GoogleCalendarIntegration: () => null }));
vi.mock('@/components/settings/WhatsAppTab', () => ({ WhatsAppTab: () => null }));
vi.mock('@/components/settings/SubscriptionTab', () => ({ SubscriptionTab: () => null }));
vi.mock('@/components/settings/AboutTab', () => ({ AboutTab: () => null }));
vi.mock('@/components/UserModal', () => ({ UserModal: () => null }));
import ControlCenterSettingsPage from '@/pages/ControlCenterSettingsPage';
import ControlCenterClinicsPage from '@/pages/ControlCenterClinicsPage';
import ControlCenterUsersPage from '@/pages/ControlCenterUsersPage';

const user = { id: 7, full_name: 'Dana', username: 'dana', email: 'dana@example.com', role_level: 4 };
const company = { id: 1, name: 'Optic', owner_full_name: 'Dana', contact_phone: '031234567', address: 'new address', default_currency: 'ILS' };
const listed = { id: 3, name: 'Branch', clinic_address: 'old address', phone_number: '031111111', is_active: true, unique_id: 'branch', company_id: 1 };
const leave = vi.fn();
function LeaveButton() {
  const { runGuard } = useNavigationGuard();
  return <button onClick={() => runGuard(leave)}>leave</button>;
}
const show = (page: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient()}><NavigationGuardProvider>{page}<LeaveButton /></NavigationGuardProvider></QueryClientProvider>,
);
const field = (id: string) => document.getElementById(id) as HTMLInputElement;
const type = (id: string, value: string) => fireEvent.change(field(id), { target: { value } });
const retry = () => screen.findByRole('button', { name: i18n.t('saveStatus.retry') });

beforeEach(async () => {
  vi.resetAllMocks();
  window.matchMedia = (() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as any;
  await i18n.changeLanguage('he');
  session.current = { currentUser: user, setCurrentUser: vi.fn(), refreshClinics: vi.fn() };
  // The copy kept on this computer is older than the stored company.
  localStorage.setItem('controlCenterCompany', JSON.stringify({ ...company, address: 'old address' }));
  localStorage.setItem('currentUser', JSON.stringify(user));
  api.getCompany.mockResolvedValue({ data: company, status: 200 });
  api.getUser.mockResolvedValue({ data: user, status: 200 });
  api.getUsersByCompany.mockResolvedValue({ data: [user], status: 200 });
  api.getControlCenterClinics.mockResolvedValue({ data: { clinics: [listed] }, status: 200 });
  api.getClinic.mockResolvedValue({ data: { ...listed, clinic_address: 'new address' }, status: 200 });
  api.updateClinic.mockImplementation(async (_id: number, changes: object) => ({ data: { ...listed, ...changes }, status: 200 }));
  api.saveAll.mockImplementation(async ({ company: changes }: any) => ({ data: { company: { ...company, ...changes } }, status: 200 }));
});
afterEach(() => { cleanup(); localStorage.clear(); });

describe('control center settings', () => {
  const save = () => fireEvent.click(screen.getByRole('button', { name: 'שמור הכל' }));

  it('saves only the changed company field, and a cleared one as empty', async () => {
    show(<ControlCenterSettingsPage />);
    await waitFor(() => expect(field('address')).toHaveValue('new address'));
    type('contact_phone', '');
    save();
    await waitFor(() => expect(api.saveAll).toHaveBeenCalledWith({
      company_id: 1, company: { contact_phone: null, base_values: { contact_phone: '031234567' } },
    }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(i18n.t('settingsSave.saved')));
  });

  it('shows the error on a missing company name and asks before leaving', async () => {
    show(<ControlCenterSettingsPage />);
    await waitFor(() => expect(field('company_name')).toHaveValue('Optic'));
    type('company_name', '');
    save();
    expect(await screen.findByText(i18n.t('settingsSave.requiredField'))).toBeVisible();
    expect(api.saveAll).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('leave'));
    expect(leave).not.toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: 'עזיבה ללא שמירה' })).toBeVisible();
  });

  it('cannot save over a company it could not load', async () => {
    api.getCompany.mockResolvedValueOnce({ error: 'offline', status: 503 });
    show(<ControlCenterSettingsPage />);
    const button = await retry();
    expect(screen.queryByRole('button', { name: 'שמור הכל' })).toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(field('address')).toHaveValue('new address'));
  });
});

describe('control center clinics', () => {
  const edit = async () => fireEvent.click((await screen.findByTitle(i18n.t('clinicReports.openReports'))).nextElementSibling!);

  it('edits the stored clinic and sends only what changed', async () => {
    show(<ControlCenterClinicsPage />);
    await edit();
    await waitFor(() => expect(field('clinic_address')).toHaveValue('new address'));
    type('phone', '');
    fireEvent.click(screen.getByRole('button', { name: 'שמירה' }));
    await waitFor(() => expect(api.updateClinic).toHaveBeenCalledTimes(1));
    expect(api.updateClinic).toHaveBeenCalledWith(3, { phone_number: null, base_values: { phone_number: '031111111' } });
  });

  it('asks before closing a changed clinic', async () => {
    show(<ControlCenterClinicsPage />);
    await edit();
    await waitFor(() => expect(field('clinic_address')).toHaveValue('new address'));
    type('clinic_address', 'typed');
    fireEvent.click(screen.getByRole('button', { name: 'ביטול' }));
    expect(await screen.findByRole('button', { name: 'עזיבה ללא שמירה' })).toBeVisible();
    expect(field('clinic_address')).toHaveValue('typed');
  });

  it('cannot save a clinic it could not load', async () => {
    api.getClinic.mockResolvedValueOnce({ error: 'offline', status: 503 });
    show(<ControlCenterClinicsPage />);
    await edit();
    const button = await retry();
    expect(screen.queryByRole('button', { name: 'שמירה' })).toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(field('clinic_address')).toHaveValue('new address'));
  });

  it('keeps a new clinic on screen and reloads the list when the answer was lost', async () => {
    api.createClinic.mockResolvedValue({ error: 'network', outcomeUnknown: true });
    show(<ControlCenterClinicsPage />);
    fireEvent.click((await screen.findAllByRole('button', { name: /מרפאה חדשה|הוסף מרפאה/ }))[0]);
    type('name', 'Second');
    fireEvent.click(screen.getByRole('button', { name: 'שמירה' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(i18n.t('settingsSave.checkList')));
    await waitFor(() => expect(api.getControlCenterClinics).toHaveBeenCalledTimes(2));
    expect(api.createClinic).toHaveBeenCalledWith(expect.objectContaining({ name: 'Second', is_active: true, company_id: 1 }));
    expect(field('name')).toHaveValue('Second');
  });

  it('turns a clinic off without sending the rest of it', async () => {
    show(<ControlCenterClinicsPage />);
    fireEvent.click(await screen.findByRole('switch'));
    await waitFor(() => expect(api.updateClinic).toHaveBeenCalledWith(3, { is_active: false }));
  });

  it('does not show a failed list as a company without clinics or staff', async () => {
    api.getControlCenterClinics.mockResolvedValue({ error: 'offline', status: 503 });
    api.getControlCenterUsers.mockResolvedValue({ error: 'offline', status: 503 });
    show(<ControlCenterClinicsPage />);
    await retry();
    expect(screen.queryByText(/אין מרפאות/)).toBeNull();
    cleanup();
    show(<ControlCenterUsersPage />);
    await retry();
  });
});

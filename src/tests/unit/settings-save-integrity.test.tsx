import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/localization/i18n';
import { NavigationGuardProvider, useNavigationGuard } from '@/contexts/NavigationGuardContext';
import { SettingsContext } from '@/contexts/SettingsContext';
import { registerConflictDialog } from '@/lib/save-conflicts';
import { notifyRecordWrite } from '@/lib/record-changes';

// What this computer still holds from sign-in. Both records have changed on the server since.
const atSignIn = {
  user: { id: 7, full_name: 'Dana', username: 'dana', email: 'dana@example.com', phone: 'old phone', role_level: 4, clinic_id: 3 },
  clinic: { id: 3, name: 'Branch', clinic_address: 'old address', company_id: 1, unique_id: 'branch' },
};
const stored = {
  user: { ...atSignIn.user, phone: 'new phone' },
  clinic: { ...atSignIn.clinic, clinic_address: 'new address', phone_number: '031234567', has_entry_pin: false },
  settings: { id: 5, clinic_id: 3, work_start_time: '08:00', work_end_time: '17:00', appointment_duration: 30, working_days: 'Sunday' },
};
const api = vi.hoisted(() => ({
  getSettings: vi.fn(), createSettings: vi.fn(), getClinic: vi.fn(), getUser: vi.fn(), getUsersByClinic: vi.fn(), saveAll: vi.fn(),
}));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), dismiss: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/lib/api-client', () => ({ apiClient: api }));
const session = vi.hoisted(() => ({ current: {} as any }));
vi.mock('@/contexts/UserContext', () => ({ useUser: () => session.current }));
vi.mock('@tanstack/react-router', async importOriginal => ({
  ...await importOriginal<typeof import('@tanstack/react-router')>(),
  useNavigate: () => vi.fn(), useSearch: () => ({}), useBlocker: () => ({ status: 'idle' }),
}));
vi.mock('@/components/site-header', () => ({ SiteHeader: () => null }));
vi.mock('@/components/settings/GoogleCalendarIntegration', () => ({ GoogleCalendarIntegration: () => null }));
vi.mock('@/components/settings/BarcodeScannerPreferences', () => ({ BarcodeScannerPreferences: () => null }));
vi.mock('@/components/settings/PrintingPreferences', () => ({ PrintingPreferences: () => null }));
vi.mock('@/components/settings/AboutTab', () => ({ AboutTab: () => null }));
vi.mock('@/components/UserModal', () => ({ UserModal: () => null }));
const logoFile = vi.hoisted(() => ({ prepare: vi.fn() }));
vi.mock('@/lib/print/print-logo', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/print/print-logo')>(), prepareLogoFile: logoFile.prepare,
}));
import { LogoFileError } from '@/lib/print/print-logo';
import SettingsPage from '@/pages/SettingsPage';

const leave = vi.fn();
function LeaveButton() {
  const { runGuard } = useNavigationGuard();
  return <button onClick={() => runGuard(leave)}>leave</button>;
}
const field = (id: string) => document.getElementById(id) as HTMLInputElement;
const type = (id: string, value: string) => fireEvent.change(field(id), { target: { value } });
const openTab = (key: string) => fireEvent.mouseDown(screen.getByRole('tab', { name: i18n.t(key) }), { button: 0, ctrlKey: false });
const save = () => fireEvent.click(screen.getByRole('button', { name: i18n.t('saveAll') }));
const renderPage = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <NavigationGuardProvider>
      <SettingsContext.Provider value={{ settings: null, company: null, updateSettings: vi.fn(), updateCompany: vi.fn() }}>
        <SettingsPage /><LeaveButton />
      </SettingsContext.Provider>
    </NavigationGuardProvider>
  </QueryClientProvider>,
);

beforeEach(async () => {
  vi.clearAllMocks();
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as any;
  await i18n.changeLanguage('he');
  session.current = { currentUser: atSignIn.user, currentClinic: atSignIn.clinic, setCurrentUser: vi.fn(), setCurrentClinic: vi.fn() };
  api.getSettings.mockResolvedValue({ data: stored.settings, status: 200 });
  api.getClinic.mockResolvedValue({ data: stored.clinic, status: 200 });
  api.getUser.mockResolvedValue({ data: stored.user, status: 200 });
  api.getUsersByClinic.mockResolvedValue({ data: [stored.user], status: 200 });
  api.saveAll.mockImplementation(async (payload: any) => ({
    data: Object.fromEntries((['user', 'clinic', 'settings'] as const).filter(section => payload[section]).map(section => {
      const { base_values: _, ...changes } = payload[section];
      return [section, { ...stored[section], ...changes }];
    })),
    status: 200,
  }));
});
afterEach(cleanup);

describe('clinic settings page', () => {
  it('saves a personal profile without touching the clinic or anything that was not edited', async () => {
    renderPage();
    await waitFor(() => expect(field('personal_full_name')).toHaveValue('Dana'));
    expect(field('personal_phone')).toHaveValue('new phone');
    type('personal_full_name', 'Dana Levi');
    save();
    await waitFor(() => expect(api.saveAll).toHaveBeenCalledTimes(1));
    expect(api.saveAll).toHaveBeenCalledWith({ user_id: 7, user: { full_name: 'Dana Levi', base_values: { full_name: 'Dana' } } });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(i18n.t('settingsSave.saved')));
    // Nothing is left to save, so a second press sends nothing.
    save();
    await act(async () => {});
    expect(api.saveAll).toHaveBeenCalledTimes(1);
  });

  it('sends a cleared clinic field as empty instead of dropping it', async () => {
    renderPage();
    await screen.findByRole('tab', { name: i18n.t('clinicProfile') });
    openTab('clinicProfile');
    type('clinic_phone', '');
    save();
    await waitFor(() => expect(api.saveAll).toHaveBeenCalledWith({
      clinic_id: 3, clinic: { phone_number: null, base_values: { phone_number: '031234567' } },
    }));
  });

  it('keeps a chosen logo in the form when its upload fails, then saves and removes it', async () => {
    const picture = 'data:image/png;base64,iVBORw0KGgo=';
    logoFile.prepare.mockResolvedValue(picture);
    renderPage();
    await screen.findByRole('tab', { name: i18n.t('clinicProfile') });
    openTab('clinicProfile');
    fireEvent.change(screen.getByLabelText(i18n.t('storeLogo.upload'), { selector: 'input' }), { target: { files: [new File(['x'], 'logo.png', { type: 'image/png' })] } });
    expect(await screen.findByAltText(i18n.t('storeLogo.alt'))).toHaveAttribute('src', picture);

    api.saveAll.mockResolvedValueOnce({ error: 'HTTP 502', status: 502, errorDetail: { code: 'image_upload_failed' } });
    save();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(i18n.t('storeLogo.uploadFailed')));
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.getByAltText(i18n.t('storeLogo.alt'))).toHaveAttribute('src', picture);

    const address = 'https://files.test/logo.png?token=1';
    api.saveAll.mockResolvedValueOnce({ data: { settings: { ...stored.settings, clinic_logo_path: address } }, status: 200 });
    save();
    await waitFor(() => expect(api.saveAll).toHaveBeenLastCalledWith({
      settings_id: 5, settings: { clinic_logo_path: picture, base_values: { clinic_logo_path: null } },
    }));
    await waitFor(() => expect(screen.getByAltText(i18n.t('storeLogo.alt'))).toHaveAttribute('src', address));

    fireEvent.click(screen.getByRole('button', { name: i18n.t('storeLogo.remove') }));
    save();
    await waitFor(() => expect(api.saveAll).toHaveBeenLastCalledWith({
      settings_id: 5, settings: { clinic_logo_path: null, base_values: { clinic_logo_path: address } },
    }));
  });

  it('explains why a file cannot be used as a logo', async () => {
    logoFile.prepare.mockRejectedValue(new LogoFileError('size'));
    renderPage();
    await screen.findByRole('tab', { name: i18n.t('clinicProfile') });
    openTab('clinicProfile');
    fireEvent.change(screen.getByLabelText(i18n.t('storeLogo.upload'), { selector: 'input' }), { target: { files: [new File(['x'], 'logo.png', { type: 'image/png' })] } });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(i18n.t('storeLogo.size')));
    expect(screen.queryByAltText(i18n.t('storeLogo.alt'))).toBeNull();
  });

  it('shows the error on a required field and sends nothing', async () => {
    renderPage();
    await waitFor(() => expect(field('personal_full_name')).toHaveValue('Dana'));
    type('personal_full_name', ' ');
    save();
    expect(await screen.findByText(i18n.t('settingsSave.requiredField'))).toBeVisible();
    expect(field('personal_full_name')).toHaveAttribute('aria-invalid', 'true');
    expect(api.saveAll).not.toHaveBeenCalled();
  });

  it('keeps every typed character of the clinic PIN', async () => {
    renderPage();
    await screen.findByRole('tab', { name: i18n.t('clinicProfile') });
    openTab('clinicProfile');
    for (const value of ['1', '12', '123', '1234']) type('clinic_entry_pin', value);
    expect(field('clinic_entry_pin')).toHaveValue('1234');
    save();
    await waitFor(() => expect(api.saveAll).toHaveBeenCalledTimes(1));
    expect(api.saveAll.mock.calls[0][0].clinic).toMatchObject({ entry_pin: '1234' });
  });

  it('asks before leaving with unsaved settings', async () => {
    renderPage();
    await waitFor(() => expect(field('personal_full_name')).toHaveValue('Dana'));
    fireEvent.click(screen.getByText('leave'));
    expect(leave).toHaveBeenCalledTimes(1);
    type('personal_full_name', 'Dana Levi');
    fireEvent.click(screen.getByText('leave'));
    expect(leave).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('button', { name: 'עזיבה ללא שמירה' })).toBeVisible();
  });

  it('asks which value to keep when somebody else changed the same field', async () => {
    const asked = vi.fn(async () => ({ 'user.full_name': 'mine' as const }));
    const unregister = registerConflictDialog(asked);
    const conflict = { code: 'field_conflict', fields: { 'user.full_name': 'Dana Cohen' } };
    api.saveAll.mockResolvedValueOnce({ error: 'field_conflict', errorDetail: conflict, status: 409 });
    renderPage();
    await waitFor(() => expect(field('personal_full_name')).toHaveValue('Dana'));
    type('personal_full_name', 'Dana Levi');
    save();
    await waitFor(() => expect(api.saveAll).toHaveBeenCalledTimes(2));
    expect(asked).toHaveBeenCalledWith([expect.objectContaining({
      label: i18n.t('settingsSave.fields.user.full_name'), mine: 'Dana Levi', theirs: 'Dana Cohen',
    })], 'saved');
    expect(api.saveAll.mock.calls[1][0]).toEqual({ user_id: 7, user: { full_name: 'Dana Levi', base_values: { full_name: 'Dana Cohen' } } });
    // Keeping the other value sends nothing more and puts it in the form.
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    asked.mockResolvedValueOnce({ 'user.full_name': 'theirs' as any });
    api.saveAll.mockResolvedValueOnce({ error: 'field_conflict', errorDetail: conflict, status: 409 });
    type('personal_full_name', 'Dana');
    save();
    await waitFor(() => expect(field('personal_full_name')).toHaveValue('Dana Cohen'));
    expect(api.saveAll).toHaveBeenCalledTimes(3);
    unregister();
  });

  it('never saves over settings it could not read, and loads them again on request', async () => {
    api.getSettings.mockResolvedValueOnce({ error: 'offline', status: 503 });
    renderPage();
    const retry = await screen.findByRole('button', { name: i18n.t('saveStatus.retry') });
    expect(api.createSettings).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: i18n.t('saveAll') })).toBeNull();
    fireEvent.click(retry);
    await waitFor(() => expect(field('personal_full_name')).toHaveValue('Dana'));
  });

  it('opens another clinic without carrying over a late answer', async () => {
    let answer!: (value: unknown) => void;
    api.getSettings.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
    const view = renderPage();
    session.current = { ...session.current, currentClinic: { ...atSignIn.clinic, id: 4, name: 'Second' } };
    api.getClinic.mockResolvedValue({ data: { ...stored.clinic, id: 4, clinic_address: 'second address' }, status: 200 });
    view.rerender(
      <QueryClientProvider client={new QueryClient()}><NavigationGuardProvider>
        <SettingsContext.Provider value={{ settings: null, company: null, updateSettings: vi.fn(), updateCompany: vi.fn() }}><SettingsPage /><LeaveButton /></SettingsContext.Provider>
      </NavigationGuardProvider></QueryClientProvider>,
    );
    await waitFor(() => expect(field('personal_full_name')).toHaveValue('Dana'));
    openTab('clinicProfile');
    expect(field('clinic_address')).toHaveValue('second address');
    await act(async () => { answer({ data: stored.settings, status: 200 }); });
    expect(field('clinic_address')).toHaveValue('second address');
  });
});

it.each([['appointmentExamType.listTitle', 'appointment-exam-types'], ['examList.names.title', 'exam-names']])('the list %s follows layout changes without a reload, and locks the layout names', async (title, endpoint) => {
  const own = { id: 4, clinic_id: 3, name: 'ביקורת', layout_id: null };
  const fromLayout = { id: -9, clinic_id: 3, name: 'עדשות מגע', layout_id: 9 };
  const getLookupTable = vi.fn().mockResolvedValue({ data: [own, fromLayout], status: 200 });
  Object.assign(api, { getLookupTable });
  renderPage();
  await screen.findByRole('tab', { name: i18n.t('fieldData') });
  openTab('fieldData');
  fireEvent.click(await screen.findByText(i18n.t(title)));
  const row = async (name: string) => (await screen.findByText(name)).closest('tr')!;
  expect((await row('ביקורת')).querySelectorAll('button')).toHaveLength(2);
  expect((await row('עדשות מגע')).querySelectorAll('button')).toHaveLength(0);
  expect(screen.getAllByLabelText(i18n.t('appointmentExamType.fromLayout'))).toHaveLength(1);
  expect(getLookupTable).toHaveBeenCalledWith(endpoint, 3);

  getLookupTable.mockResolvedValue({ data: [own], status: 200 });
  act(() => notifyRecordWrite('/exam-layouts/9', { method: 'DELETE' }, {}));
  await waitFor(() => expect(screen.queryByText('עדשות מגע')).toBeNull());
  expect(screen.getByText('ביקורת')).toBeInTheDocument();
});

import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/localization/i18n';

const api = vi.hoisted(() => new Proxy({} as Record<string, any>, {
  // Every request of the data modules goes through a mock that fails until a test says otherwise.
  get: (target, name: string) => name === 'then' ? undefined : target[name] ??= vi.fn(),
}));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/lib/api-client', () => ({ apiClient: api }));
vi.mock('@/components/site-header', () => ({ SiteHeader: () => null }));
vi.mock('@/contexts/UserContext', () => ({ useUser: () => ({ currentUser: { id: 1, role_level: 4 }, currentClinic: { id: 3 } }) }));
import { getSettings } from '@/lib/db/settings-db';
import { getAllUsers, getUserById, getUsersByClinic, getUsersByCompanyId } from '@/lib/db/users-db';
import { getAllExamLayouts, getExamLayoutById } from '@/lib/db/exam-layouts-db';
import { getActiveWorkShiftByUserId } from '@/lib/db/work-shifts-db';
import { getAllCampaigns } from '@/lib/db/campaigns-db';
import { lookupTables } from '@/lib/db/lookup-db';
import { LookupSelect } from '@/components/ui/lookup-select';
import { InventoryCatalogCombobox } from '@/components/inventory/InventoryCatalogCombobox';
import { ClinicHolidaysTab } from '@/components/settings/ClinicHolidaysTab';
import WorkerStatsPage from '@/pages/WorkerStatsPage';

const offline = { error: 'offline', status: 503 };
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const retryButton = () => screen.findByRole('button', { name: i18n.t('saveStatus.retry') });

beforeEach(async () => {
  for (const name of Object.keys(api)) delete api[name];
  vi.clearAllMocks();
  await i18n.changeLanguage('he');
});
afterEach(cleanup);

describe('data modules', () => {
  it.each([
    ['getSettings', () => getSettings(3)],
    ['getUsers', () => getAllUsers()],
    ['getUsersByClinic', () => getUsersByClinic(3)],
    ['getUsersByCompany', () => getUsersByCompanyId(1)],
    ['getUser', () => getUserById(1)],
    ['getExamLayouts', () => getAllExamLayouts(3)],
    ['getExamLayout', () => getExamLayoutById(1)],
    ['getActiveWorkShift', () => getActiveWorkShiftByUserId(1)],
    ['getCampaigns', () => getAllCampaigns(3)],
    ['getLookupTable', () => lookupTables.supplier.getAll(3)],
  ])('%s reports a failed read instead of "no records"', async (request, read) => {
    api[request].mockResolvedValue(offline);
    await expect(read()).rejects.toMatchObject({ status: 503 });
  });

  it('creates default settings only when the server has none for the clinic', async () => {
    api.createSettings.mockResolvedValue({ data: { id: 9, clinic_id: 3 }, status: 200 });
    api.getSettings.mockResolvedValue(offline);
    await expect(getSettings(3)).rejects.toThrow();
    expect(api.createSettings).not.toHaveBeenCalled();
    api.getSettings.mockResolvedValue({ error: 'Settings not found', status: 404 });
    await expect(getSettings(3)).resolves.toMatchObject({ id: 9 });
    expect(api.createSettings).toHaveBeenCalledTimes(1);
  });
});

describe('lookup menus', () => {
  it.each(['he', 'en', 'fr'])('offer a retry in %s instead of an empty list, and load once it works', async locale => {
    await i18n.changeLanguage(locale);
    api.getLookupTable.mockResolvedValueOnce(offline).mockResolvedValue({ data: [{ id: 1, name: 'Synthetic supplier' }], status: 200 });
    const queries = client();
    render(<QueryClientProvider client={queries}><LookupSelect lookupType="supplier" value="Typed" onChange={vi.fn()} /></QueryClientProvider>);
    fireEvent.focus(screen.getByRole('textbox'));
    const retry = await retryButton();
    expect(retry.closest('[dir]')).toHaveAttribute('dir', locale === 'he' ? 'rtl' : 'ltr');
    expect(screen.queryByText(i18n.t('lookupSelectNoResults'))).toBeNull();
    // A name cannot be added to a list nobody can see.
    expect(screen.queryByText(i18n.t('lookupSelectCreate', { value: 'Typed' }))).toBeNull();
    expect(queries.getQueryData(['lookup', 3, 'supplier'])).toBeUndefined();
    fireEvent.click(retry);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '' } });
    expect(await screen.findByText('Synthetic supplier')).toBeInTheDocument();
  });

  it('offer the same retry in the order product menu', async () => {
    api.getLookupTable.mockResolvedValueOnce(offline).mockResolvedValue({ data: [{ id: 1, name: 'Synthetic supplier' }], status: 200 });
    render(<QueryClientProvider client={client()}><InventoryCatalogCombobox
      value="" lookupType="supplier" lookupLabel="Supplier" ariaLabel="Supplier" catalogOptions={[]} suggestions={[]} onChange={vi.fn()} onSelectProduct={vi.fn()}
    /></QueryClientProvider>);
    fireEvent.click(screen.getByRole('button'));
    fireEvent.click(await retryButton());
    expect(await screen.findByText('Synthetic supplier')).toBeInTheDocument();
  });
});

describe('attendance log', () => {
  it('does not say the clinic has no staff when the list could not be loaded', async () => {
    api.getUsersByClinic.mockResolvedValue(offline);
    render(<QueryClientProvider client={client()}><WorkerStatsPage /></QueryClientProvider>);
    await retryButton();
    expect(screen.queryByText('אין עובדים במערכת')).toBeNull();
  });
});

describe('clinic holidays', () => {
  const custom = { id: 5, date: '2026-03-01', name: 'Closed', source: 'clinic' };

  it('confirms a deleted holiday when the server answers without content', async () => {
    api.getClinicHolidays.mockResolvedValueOnce({ data: [custom], status: 200 }).mockResolvedValue({ data: [], status: 200 });
    api.deleteClinicHoliday.mockResolvedValue({ data: undefined, status: 204 });
    render(<ClinicHolidaysTab clinicId={3} />);
    fireEvent.click(await screen.findByRole('button', { name: 'מחיקת Closed' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('החג המותאם נמחק'));
    expect(toast.error).not.toHaveBeenCalled();
    expect(screen.queryByText('Closed')).toBeNull();
  });

  it('offers a retry when the year could not be loaded', async () => {
    api.getClinicHolidays.mockResolvedValueOnce(offline).mockResolvedValue({ data: [custom], status: 200 });
    render(<ClinicHolidaysTab clinicId={3} />);
    const retry = await retryButton();
    expect(screen.queryByText('לא נמצאו חגים לשנה זו')).toBeNull();
    fireEvent.click(retry);
    expect(await screen.findByText('Closed')).toBeInTheDocument();
  });
});

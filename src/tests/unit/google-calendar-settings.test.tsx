import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/localization/i18n';
import { GoogleCalendarIntegration, type CalendarStatus } from '@/components/settings/GoogleCalendarIntegration';
const mocks = vi.hoisted(() => ({ request: vi.fn(), setUser: vi.fn(), authenticate: vi.fn() }));
const routing = { clinics: [{ id: 1, name: 'Synthetic branch', synced: false }], workers: [], routes: {}, can_include_workers: false, per_branch: true };
// Branch routing has its own requests; status requests go to the per-test mock.
vi.mock('@/lib/api-client', () => ({ apiClient: { googleCalendarRequest: (action: string, ...rest: unknown[]) =>
  action === 'routing' ? Promise.resolve(routing) : action === 'calendars' ? Promise.resolve([]) : mocks.request(action, ...rest) } }));
vi.mock('@/contexts/UserContext', () => ({ useUser: () => ({ currentUser: { id: 1 }, setCurrentUser: mocks.setUser }) }));
const disconnected: CalendarStatus = { connected: false, email: null, enabled: false, pending: 0, failed: 0, reconnect: 0 };
const connected: CalendarStatus = { ...disconnected, connected: true, email: 'synthetic@example.com' };
// What the API returns for a new connection: both directions on, no branch synced yet.
const newConnection: CalendarStatus = { ...connected, enabled: true, import_enabled: true, per_branch: true, synced_branches: 0 };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.request.mockResolvedValue(disconnected);
  window.electronAPI = { googleOAuthAuthenticate: mocks.authenticate } as any;
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

for (const locale of ['he', 'en', 'fr']) {
  describe(locale, () => {
    beforeEach(async () => { await i18n.changeLanguage(locale); });
    it('enables connection and saves only OAuth tokens through the authenticated API', async () => {
      mocks.authenticate.mockResolvedValue({ tokens: { access_token: 'marker', refresh_token: 'refresh-marker' } });
      mocks.request.mockResolvedValueOnce(disconnected).mockResolvedValueOnce(newConnection);
      const { container } = render(<GoogleCalendarIntegration />);
      const button = await screen.findByRole('button', { name: i18n.t('googleCalendar.connect') });
      expect(button).toBeEnabled();
      expect(container.querySelector('[dir]')).toHaveAttribute('dir', locale === 'he' ? 'rtl' : 'ltr');
      fireEvent.click(button);
      await screen.findByText('synthetic@example.com');
      expect(mocks.request).toHaveBeenLastCalledWith('connect', { access_token: 'marker', refresh_token: 'refresh-marker' });
      expect(mocks.setUser).not.toHaveBeenCalled();
      expect(screen.getByText(i18n.t('googleCalendar.dataHint'))).toBeVisible();
      expect(screen.getByRole('switch', { name: i18n.t('googleCalendar.autoSync') })).toBeChecked();
      expect(screen.getByRole('switch', { name: i18n.t('googleCalendar.importEdits') })).toBeChecked();
      expect(screen.getByText(i18n.t('googleCalendar.pickBranch'))).toBeVisible();
      expect(await screen.findByRole('combobox', { name: 'Synthetic branch' })).toHaveTextContent(i18n.t('googleCalendar.notSynced'));
    });
    it('offers older connections a move to one calendar per branch', async () => {
      const legacy = { ...connected, enabled: true, per_branch: false, synced_branches: 1 };
      mocks.request.mockResolvedValueOnce(legacy).mockResolvedValueOnce({ ...legacy, per_branch: true, synced_branches: 0 });
      render(<GoogleCalendarIntegration />);
      expect(await screen.findByText(i18n.t('googleCalendar.legacyAllBranches'))).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: i18n.t('googleCalendar.switchToBranches') }));
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: i18n.t('googleCalendar.switchToBranches') }));
      await screen.findByText(i18n.t('googleCalendar.pickBranch'));
      expect(mocks.request).toHaveBeenLastCalledWith('preferences', { per_branch: true });
    });
    it('offers manual sync, automatic sync and a visible reconnect state', async () => {
      mocks.request.mockResolvedValue({ ...connected, enabled: true, reconnect: 1 });
      render(<GoogleCalendarIntegration />);
      expect(await screen.findByRole('button', { name: i18n.t('googleCalendar.reconnectButton') })).toBeEnabled();
      expect(screen.queryByRole('button', { name: i18n.t('googleCalendar.sync') })).not.toBeInTheDocument();
      expect(screen.getByRole('switch')).toHaveAccessibleName(i18n.t('googleCalendar.autoSync'));
      expect(screen.getByRole('switch')).toBeDisabled();
      expect(screen.getByText(i18n.t('googleCalendar.reconnect'))).toBeVisible();
    });
    it('explains when Google is not configured', async () => {
      mocks.authenticate.mockResolvedValue({ success: false, error: 'authLogin.google.google_not_configured' });
      render(<GoogleCalendarIntegration />);
      fireEvent.click(await screen.findByRole('button', { name: i18n.t('googleCalendar.connect') }));
      expect(await screen.findByRole('alert')).toHaveTextContent(i18n.t('authLogin.google.google_not_configured'));
      expect(mocks.request).toHaveBeenCalledTimes(1);
    });
    it('enables Google rescheduling without changing the export preference', async () => {
      const status = { ...connected, enabled: true, import_enabled: false };
      mocks.request.mockResolvedValueOnce(status).mockResolvedValueOnce({ ...status, import_enabled: true });
      render(<GoogleCalendarIntegration />);
      const control = await screen.findByRole('switch', { name: i18n.t('googleCalendar.importEdits') });
      expect(control).not.toBeChecked();
      fireEvent.click(control);
      await waitFor(() => expect(control).toBeChecked());
      expect(mocks.request).toHaveBeenLastCalledWith('preferences', { import_enabled: true });
      expect(mocks.setUser).not.toHaveBeenCalled();
    });
  });
}

it('queues manual sync and reports pending work instead of claiming completion', async () => {
  mocks.request.mockResolvedValueOnce(connected).mockResolvedValueOnce({ ...connected, pending: 2 });
  render(<GoogleCalendarIntegration />);
  fireEvent.click(await screen.findByRole('button', { name: i18n.t('googleCalendar.sync') }));
  await screen.findByText(i18n.t('googleCalendar.pending', { count: 2 }));
  expect(mocks.request).toHaveBeenLastCalledWith('sync', {});
});

it('shows a safe error when connection is cancelled and does not save tokens', async () => {
  mocks.authenticate.mockResolvedValue({ success: false, error: 'provider-secret-marker' });
  render(<GoogleCalendarIntegration />);
  fireEvent.click(await screen.findByRole('button', { name: i18n.t('googleCalendar.connect') }));
  expect(await screen.findByRole('alert')).toHaveTextContent(i18n.t('googleCalendar.connectionFailed'));
  expect(mocks.request).toHaveBeenCalledTimes(1);
});

it('prevents overlapping requests and keeps disconnect mappings on the API', async () => {
  let finish: (value: CalendarStatus) => void = () => {};
  mocks.request.mockResolvedValueOnce(connected).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<GoogleCalendarIntegration />);
  const disconnect = await screen.findByRole('button', { name: i18n.t('googleCalendar.disconnect') });
  fireEvent.click(disconnect);
  const dialog = await screen.findByRole('dialog');
  expect(mocks.request).toHaveBeenCalledTimes(1);
  const confirm = within(dialog).getByRole('button', { name: i18n.t('googleCalendar.disconnect') });
  fireEvent.click(confirm); fireEvent.click(confirm);
  expect(mocks.request).toHaveBeenCalledTimes(2);
  await act(async () => { finish(disconnected); });
  await waitFor(() => expect(screen.getByRole('button', { name: i18n.t('googleCalendar.connect') })).toBeEnabled());
});

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUser } from '@/contexts/UserContext';
import { apiClient, type SubscriptionSummary } from '@/lib/api-client';
import BaseLayout from '@/layouts/BaseLayout';
import i18n from '@/localization/i18n';
import { toast } from 'sonner';
import { getSettings } from '@/lib/db/settings-db';
import { applyCompanyThemeColors } from '@/helpers/theme_helpers';
vi.mock('@/lib/auth/sign-in-navigation', () => ({ replaceBrowserSignInRoute: () => false }));

const route = vi.hoisted(() => ({ pathname: '/inventory', latestPathname: '/inventory', navigate: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  useLocation: () => ({ pathname: route.pathname }),
  useRouterState: () => ({ pathname: route.pathname }),
  useNavigate: () => route.navigate,
  useRouter: () => ({ latestLocation: { pathname: route.latestPathname } }),
}));
vi.mock('@/components/agent/GlobalAgentPanel', () => ({ GlobalAgentPanel: () => null }));
vi.mock('@/components/app-update-watcher', () => ({ AppUpdateWatcher: () => null }));
vi.mock('@/mobile/PhoneShell', () => ({ PhoneShell: ({ children }: any) => <div data-testid="phone-shell">{children}</div> }));
vi.mock('@/components/ClientSidebar', () => ({ ClientSidebar: () => null }));
vi.mock('@/contexts/PrysmAgentContext', () => ({ PrysmAgentProvider: ({ children }: any) => children }));
vi.mock('@/contexts/ClientSidebarContext', () => ({ ClientSidebarProvider: ({ children }: any) => children }));
vi.mock('@/contexts/NavigationGuardContext', () => ({ NavigationGuardProvider: ({ children }: any) => children }));
vi.mock('@/components/ui/sidebar', () => ({
  SidebarProvider: ({ children }: any) => <div data-testid="shell">{children}</div>,
  SidebarInset: ({ children }: any) => <div>{children}</div>,
}));
vi.mock('@/components/app-sidebar', () => ({ AppSidebar: () => <nav>Clinic navigation</nav> }));
vi.mock('@/components/control-center-sidebar', () => ({ ControlCenterSidebar: () => <nav>Company navigation</nav> }));
vi.mock('@/components/ui/sonner', () => ({ Toaster: () => null }));
vi.mock('@/components/kokonutui/loader', () => ({ default: () => <div role="status">Loading</div> }));
vi.mock('@/lib/db/settings-db', () => ({ getSettings: vi.fn(async () => null) }));
vi.mock('@/helpers/theme_helpers', () => ({ applyCompanyThemeColors: vi.fn(), cacheCompanyThemeColors: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ apiClient: { getCompany: vi.fn(async () => ({})), getSubscriptionSummary: vi.fn(async () => ({})) } }));

const staff = { currentUser: { id: 7, role_level: 4 }, currentClinic: { id: 33 }, isLoading: false };
const paid = { status: 'active', access_mode: 'full', can_manage_billing: true } as SubscriptionSummary;
const session = (value: object) => vi.mocked(useUser).mockReturnValue(value as any);
const app = () => <QueryClientProvider client={new QueryClient()}><BaseLayout><div>Protected page</div></BaseLayout></QueryClientProvider>;
beforeEach(() => {
  route.pathname = '/inventory';
  route.latestPathname = '/inventory';
  route.navigate.mockReset();
  vi.mocked(apiClient.getSubscriptionSummary).mockResolvedValue({ data: paid });
  session(staff);
});

it('waits for workspace access and then renders the authenticated clinic shell', async () => {
  render(app());
  expect(screen.queryByText('Protected page')).not.toBeInTheDocument();
  expect(await screen.findByTestId('shell')).toContainElement(screen.getByText('Protected page'));
  expect(screen.getByRole('navigation')).toHaveTextContent('Clinic navigation');
  expect(document.getElementById('header-container')).toBeInTheDocument();
});
it('says when the clinic settings could not be loaded, and drops the answer for a clinic that is no longer open', async () => {
  const notify = vi.spyOn(toast, 'error').mockReturnValue('clinic-settings');
  const applied = vi.mocked(applyCompanyThemeColors);
  let late!: (value: any) => void;
  vi.mocked(getSettings).mockReturnValueOnce(new Promise(resolve => { late = resolve; })).mockRejectedValueOnce(new Error('offline'));
  const view = render(app());
  await waitFor(() => expect(getSettings).toHaveBeenLastCalledWith(33));
  session({ ...staff, currentClinic: { id: 34 } });
  view.rerender(app());
  await waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
  applied.mockClear();
  late({ id: 1, clinic_id: 33 });
  await Promise.resolve();
  expect(applied).not.toHaveBeenCalled();
  // Retry loads the settings of the clinic that is open now.
  vi.mocked(getSettings).mockResolvedValueOnce({ id: 2, clinic_id: 34 } as any);
  (notify.mock.calls[0][1]!.action as any).onClick();
  await waitFor(() => expect(applied).toHaveBeenCalled());
  expect(getSettings).toHaveBeenLastCalledWith(34);
  notify.mockRestore();
});
it.each(['/dashboard', '/inventory', '/clients/7', '/control-center/dashboard'])('does not expose a bare %s page after staff sign-out', async pathname => {
  route.pathname = pathname;
  session({ ...staff, currentUser: null });
  render(app());
  expect(screen.queryByText('Protected page')).not.toBeInTheDocument();
  await waitFor(() => expect(route.navigate).toHaveBeenCalledWith({ to: '/user-selection', replace: true }));
});
it('redirects a direct protected link without a clinic to sign-in', async () => {
  session({ currentUser: null, currentClinic: null, isLoading: false });
  render(app());
  expect(screen.queryByText('Protected page')).not.toBeInTheDocument();
  await waitFor(() => expect(route.navigate).toHaveBeenCalledWith({ to: '/control-center', replace: true }));
});
it('waits for session hydration without redirecting or mounting protected content', () => {
  session({ currentUser: null, currentClinic: null, isLoading: true });
  render(app());
  expect(screen.queryByText('Protected page')).not.toBeInTheDocument();
  expect(route.navigate).not.toHaveBeenCalled();
});
it.each(['/user-selection', '/control-center'])('does not restart a pending %s sign-in transition', target => {
  route.pathname = '/ai-assistant';
  route.latestPathname = target;
  session({ currentUser: null, currentClinic: target === '/user-selection' ? {id:33} : null, isLoading: false });
  const view = render(app());
  view.rerender(app());
  expect(screen.queryByText('Protected page')).not.toBeInTheDocument();
  expect(route.navigate).not.toHaveBeenCalled();
});
it('removes mounted protected content immediately when the staff session disappears', async () => {
  const view = render(app());
  await screen.findByText('Protected page');
  session({ ...staff, currentUser: null });
  view.rerender(app());
  expect(screen.queryByText('Protected page')).not.toBeInTheDocument();
  await waitFor(() => expect(route.navigate).toHaveBeenCalledWith({ to: '/user-selection', replace: true }));
});
it('keeps a pending non-owner out of the dashboard and does not offer checkout', async () => {
  await i18n.changeLanguage('en');
  vi.mocked(apiClient.getSubscriptionSummary).mockResolvedValue({
    data: { ...paid, status: 'pending_checkout', access_mode: 'billing_only', can_manage_billing: false },
  });
  render(app());
  await screen.findByText('Ask your workspace owner to check the subscription or contact Prysm.');
  expect(screen.queryByText('Protected page')).not.toBeInTheDocument();
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
});
it('respects a suspension even when the raw subscription status is pending payment', async () => {
  await i18n.changeLanguage('en');
  vi.mocked(apiClient.getSubscriptionSummary).mockResolvedValue({
    data: { ...paid, status: 'pending_checkout', access_mode: 'suspended' },
  });
  render(app());
  await screen.findByText('This workspace is suspended. Contact Prysm for help restoring access.');
  expect(screen.queryByText('Protected page')).not.toBeInTheDocument();
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
});
it('keeps expired workspaces readable under the existing API policy', async () => {
  await i18n.changeLanguage('en');
  vi.mocked(apiClient.getSubscriptionSummary).mockResolvedValue({
    data: { ...paid, status: 'past_due', access_mode: 'read_only' },
  });
  render(app());
  await screen.findByText('Protected page');
  expect(screen.getByRole('link', { name: 'Manage billing' })).toBeInTheDocument();
});
it.each(['/user-selection', '/control-center', '/auth/callback', '/oauth/callback'])('keeps the public %s route available', pathname => {
  route.pathname = pathname;
  session({ currentUser: null, currentClinic: null, isLoading: false });
  render(app());
  expect(screen.getByText('Protected page')).toBeInTheDocument();
  expect(screen.queryByTestId('shell')).not.toBeInTheDocument();
  expect(route.navigate).not.toHaveBeenCalled();
});

describe('on a phone', () => {
  const screenSize = (width: number, height: number) =>
    vi.stubGlobal('screen', { width, height });
  beforeEach(() => {
    screenSize(390, 844);
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { maxTouchPoints: 5 }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    document.querySelector('meta[name="viewport"]')?.remove();
  });

  it('gives managers the phone layout, fitted to the screen', async () => {
    render(app());
    expect(await screen.findByTestId('phone-shell')).toContainElement(screen.getByText('Protected page'));
    expect(screen.queryByTestId('shell')).not.toBeInTheDocument();
    expect(document.querySelector('meta[name="viewport"]')).toHaveAttribute('content', expect.stringContaining('width=device-width'));
  });
  it('keeps the desktop layout for other staff', async () => {
    session({ ...staff, currentUser: { id: 8, role_level: 3 } });
    render(app());
    expect(await screen.findByTestId('shell')).toBeInTheDocument();
    expect(screen.queryByTestId('phone-shell')).not.toBeInTheDocument();
    expect(document.querySelector('meta[name="viewport"]')).toBeNull();
  });
  it('keeps the desktop layout for a manager who asked for it, with a way back', async () => {
    await i18n.changeLanguage('en');
    localStorage.setItem('prysm:desktop-site', '1');
    render(app());
    expect(await screen.findByTestId('shell')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to the phone view' })).toBeInTheDocument();
  });
  it('keeps the desktop layout on a touch computer', async () => {
    screenSize(1366, 768);
    render(app());
    expect(await screen.findByTestId('shell')).toBeInTheDocument();
  });
});

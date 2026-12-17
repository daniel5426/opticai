import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/localization/i18n';
import { NavigationGuardProvider } from '@/contexts/NavigationGuardContext';
import { SidebarProvider } from '@/components/ui/sidebar';

const api = vi.hoisted(() => ({
  getUser: vi.fn(), getNationalIds: vi.fn(), updateUser: vi.fn(), createUser: vi.fn(), getUsersByClinic: vi.fn(),
  createWorkShift: vi.fn(), updateWorkShift: vi.fn(), getActiveWorkShift: vi.fn(),
}));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
const session = vi.hoisted(() => ({ current: {} as any }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/lib/api-client', () => ({ apiClient: api }));
vi.mock('@/lib/auth/AuthService', () => ({ authService: {}, ClinicTrustRequiredError: class extends Error {} }));
vi.mock('@/contexts/UserContext', () => ({ useUser: () => session.current }));
vi.mock('@tanstack/react-router', async importOriginal => ({
  ...await importOriginal<typeof import('@tanstack/react-router')>(),
  useBlocker: () => ({ status: 'idle' }), useNavigate: () => vi.fn(), useLocation: () => ({ pathname: '/' }),
  Link: ({ children, ref }: any) => <a ref={ref}>{children}</a>,
}));
import { UserModal } from '@/components/UserModal';
import { UsersTable } from '@/components/users-table';
import { UserSelect } from '@/components/ui/user-select';
import { NavUser } from '@/components/nav-user';

const owner = { id: 1, username: 'owner', full_name: 'Owner', role_level: 4 as const, is_active: true };
// The staff list still shows a colleague as active, with an old phone number.
const listed = { id: 2, username: 'noa', full_name: 'Noa', email: 'noa@example.com', phone: 'old phone', role_level: 2 as const, clinic_id: 3, is_active: true };
const stored = { ...listed, phone: 'new phone', is_active: false, has_password: true };
const lost = { error: 'network', outcomeUnknown: true };
const wrap = (children: React.ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <NavigationGuardProvider>{children}</NavigationGuardProvider>
  </QueryClientProvider>
);
const field = (id: string) => document.getElementById(id) as HTMLInputElement;
const type = (id: string, value: string) => fireEvent.change(field(id), { target: { value } });

beforeEach(async () => {
  vi.resetAllMocks();
  localStorage.clear();
  window.matchMedia = (() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as any;
  await i18n.changeLanguage('he');
  session.current = { currentUser: owner, currentClinic: { id: 3 }, setCurrentUser: vi.fn() };
  api.getUser.mockResolvedValue({ data: stored, status: 200 });
  api.getNationalIds.mockResolvedValue({ data: { 2: '123456789' }, status: 200 });
  api.updateUser.mockImplementation(async (_id: number, changes: object) => ({ data: { ...stored, ...changes }, status: 200 }));
});
afterEach(cleanup);

describe('staff form', () => {
  const open = (onUserUpdated = vi.fn(), onClose = vi.fn()) => {
    render(wrap(<UserModal isOpen onClose={onClose} editingUser={listed} currentUser={owner} onUserSaved={vi.fn()} onUserUpdated={onUserUpdated} />));
    return { onUserUpdated, onClose };
  };
  const save = () => fireEvent.click(screen.getByRole('button', { name: /עדכן|שמור|שמירה/ }));

  it('edits the stored employee and sends only what changed, never the active switch', async () => {
    const { onUserUpdated, onClose } = open();
    await waitFor(() => expect(field('phone')).toHaveValue('new phone'));
    type('full_name', 'Noa Levi');
    type('email', '');
    save();
    await waitFor(() => expect(api.updateUser).toHaveBeenCalledTimes(1));
    expect(api.updateUser).toHaveBeenCalledWith(2, {
      full_name: 'Noa Levi', email: null, base_values: { full_name: 'Noa', email: 'noa@example.com' },
    });
    expect(onUserUpdated).toHaveBeenCalledWith(expect.objectContaining({ is_active: false, full_name: 'Noa Levi' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('cannot be saved when the employee could not be loaded', async () => {
    api.getUser.mockResolvedValueOnce({ error: 'offline', status: 503 });
    open();
    const retry = await screen.findByRole('button', { name: i18n.t('saveStatus.retry') });
    expect(field('full_name')).toBeNull();
    fireEvent.click(retry);
    await waitFor(() => expect(field('phone')).toHaveValue('new phone'));
  });

  it('asks before closing a changed form', async () => {
    const { onClose } = open();
    await waitFor(() => expect(field('phone')).toHaveValue('new phone'));
    type('phone', '0500000000');
    fireEvent.click(screen.getByRole('button', { name: 'ביטול' }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'עזיבה ללא שמירה' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('marks a new employee active', async () => {
    api.createUser.mockResolvedValue({ data: { ...stored, id: 9 }, status: 200 });
    render(wrap(<UserModal isOpen onClose={vi.fn()} editingUser={null} currentUser={owner} onUserSaved={vi.fn()} onUserUpdated={vi.fn()} />));
    type('full_name', 'New');
    type('username', 'new');
    fireEvent.click(screen.getByRole('button', { name: /הוסף|צור|שמור/ }));
    await waitFor(() => expect(api.createUser).toHaveBeenCalledWith(expect.objectContaining({ username: 'new', is_active: true })));
  });
});

describe('staff lists', () => {
  it('changes only the active state from the staff table', async () => {
    render(wrap(<UsersTable data={[listed]} onUserUpdated={vi.fn()} />));
    fireEvent.click(await screen.findByTitle('השבתה'));
    await waitFor(() => expect(api.updateUser).toHaveBeenCalledWith(2, { is_active: false }));
  });

  it('offers a retry in the staff picker and does not remember a failed load as an empty team', async () => {
    api.getUsersByClinic.mockResolvedValueOnce({ error: 'offline', status: 503 }).mockResolvedValue({ data: [listed], status: 200 });
    HTMLElement.prototype.scrollIntoView = vi.fn();
    HTMLElement.prototype.hasPointerCapture = vi.fn();
    globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
    render(wrap(<UserSelect value={2} onValueChange={vi.fn()} />));
    await waitFor(() => expect(screen.getByRole('combobox')).toBeEnabled());
    expect(localStorage.getItem('users_cache_3')).toBeNull();
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    fireEvent.click(await screen.findByText(i18n.t('saveStatus.retry')));
    await waitFor(() => expect(localStorage.getItem('users_cache_3')).toContain('Noa'));
  });
});

describe('clock in and out', () => {
  const shift = { id: 40, user_id: 1, start_time: '08:00:00', date: '2026-12-17', status: 'active' };
  const open = async () => {
    render(wrap(<SidebarProvider><NavUser currentUser={owner} /></SidebarProvider>));
    await act(async () => {});
    fireEvent.keyDown(screen.getAllByRole('button').find(button => button.getAttribute('aria-haspopup') === 'menu')!, { key: 'Enter' });
  };

  it('finds the shift that was opened when the answer to clock-in was lost', async () => {
    api.getActiveWorkShift.mockResolvedValueOnce({ data: null, status: 200 }).mockResolvedValue({ data: shift, status: 200 });
    api.createWorkShift.mockResolvedValue(lost);
    await open();
    fireEvent.click(await screen.findByText('התחל משמרת'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(i18n.t('settingsSave.shift.started')));
    expect(toast.error).not.toHaveBeenCalled();
    expect(await screen.findByText(/משמרת פעילה/)).toBeInTheDocument();
    expect(api.createWorkShift).toHaveBeenCalledTimes(1);
  });

  it('says the shift was not started when the server has none', async () => {
    api.getActiveWorkShift.mockResolvedValue({ data: null, status: 200 });
    api.createWorkShift.mockResolvedValue(lost);
    await open();
    fireEvent.click(await screen.findByText('התחל משמרת'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(i18n.t('settingsSave.shift.startFailed')));
  });

  it('ends a shift by sending only its end', async () => {
    api.getActiveWorkShift.mockResolvedValue({ data: shift, status: 200 });
    api.updateWorkShift.mockResolvedValue({ data: { ...shift, status: 'completed' }, status: 200 });
    await open();
    fireEvent.click(await screen.findByTitle('סיים משמרת'));
    await waitFor(() => expect(api.updateWorkShift).toHaveBeenCalledTimes(1));
    expect(api.updateWorkShift).toHaveBeenCalledWith(40, { status: 'completed', end_time: expect.any(String), duration_minutes: expect.any(Number) });
  });

  it('cancels a shift by sending only its status, and says so when that failed', async () => {
    api.getActiveWorkShift.mockResolvedValue({ data: shift, status: 200 });
    api.updateWorkShift.mockResolvedValue({ error: 'server', status: 500 });
    await open();
    fireEvent.click(await screen.findByTitle('בטל משמרת'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(i18n.t('settingsSave.shift.cancelFailed')));
    expect(api.updateWorkShift).toHaveBeenCalledWith(40, { status: 'cancelled' });
    expect(toast.success).not.toHaveBeenCalled();
  });
});

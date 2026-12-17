import React from 'react';
import i18n from '@/localization/i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ClientMergeDialog } from '@/components/client/ClientMergeDialog';
import { DuplicateClientList } from '@/components/client/DuplicateClientList';

const api = vi.hoisted(() => ({ previewClientMerge: vi.fn(), mergeClients: vi.fn(), getClientDuplicateGroups: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/lib/api-client', () => ({ apiClient: api }));
vi.mock('@/components/GuardedRouterLink', () => ({ GuardedRouterLink: ({ children }: React.PropsWithChildren) => <a>{children}</a> }));

const first = { id: 1, first_name: 'Dana', last_name: 'Levi', phone_mobile: '0501111111' } as any;
const second = { id: 2, first_name: 'Dana', last_name: 'Levi', phone_mobile: '0502222222' } as any;
const preview = {
  canonical_client_id: 1,
  counts: { optical_exams: 3, appointments: 0, orders: 1 },
  filled: [{ field: 'email', client_id: 2, value: 'dana@example.com' }],
  conflicts: [
    { field: 'phone_mobile', both: true, options: [{ client_id: 1, value: '0501111111' }, { client_id: 2, value: '0502222222' }] },
    { field: 'send_notifications', both: false, options: [{ client_id: 1, value: false, asked_at: '2026-01-05T10:00:00' }, { client_id: 2, value: true, asked_at: '2026-03-06T10:00:00' }] },
  ],
  families: {},
};
const text = (key: string) => i18n.t(`clientRecords.${key}`);
const confirm = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: text('merge.title') })); });
const group = (field: string) => within(screen.getByRole('group', { name: text(`fields.${field}`) }));

beforeEach(async () => { await i18n.changeLanguage('he'); api.previewClientMerge.mockResolvedValue({ data: preview }); });
afterEach(() => { cleanup(); vi.resetAllMocks(); });

describe('merging two files', () => {
  it('shows what moves and what is filled in, and does not merge before every difference is answered', async () => {
    const onMerged = vi.fn();
    render(<ClientMergeDialog clients={[first, second]} onClose={vi.fn()} onMerged={onMerged} />);
    expect(await screen.findByText(/dana@example.com/)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(text('merge.counts.optical_exams'))).textContent).toContain('3');
    expect(screen.queryByText(new RegExp(text('merge.counts.appointments')))).toBeNull();

    await confirm();
    expect(api.mergeClients).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(text('merge.chooseMissing'));

    fireEvent.click(group('phone_mobile').getByLabelText(text('merge.keepAll')));
    // Neither answer about marketing is chosen in advance.
    group('send_notifications').getAllByRole('radio').forEach(radio => expect(radio).not.toBeChecked());
    fireEvent.click(group('send_notifications').getAllByRole('radio')[0]);
    api.mergeClients.mockResolvedValue({ data: {} });
    await confirm();
    expect(api.mergeClients).toHaveBeenCalledWith(1, [2], { phone_mobile: 'both', send_notifications: 1 });
    expect(onMerged).toHaveBeenCalledWith(1);
  });

  it('asks again when another file is chosen to stay', async () => {
    render(<ClientMergeDialog clients={[first, second]} onClose={vi.fn()} onMerged={vi.fn()} />);
    fireEvent.click(await screen.findByLabelText(text('merge.keepAll')));
    await act(async () => { fireEvent.click(screen.getAllByRole('radio', { name: /Levi Dana/ })[1]); });
    expect(api.previewClientMerge).toHaveBeenLastCalledWith(2, [1]);
    expect(await screen.findByLabelText(text('merge.keepAll'))).not.toBeChecked();
  });

  it('merges nothing and asks again when a file changed after it was shown', async () => {
    api.previewClientMerge.mockResolvedValueOnce({ data: { ...preview, conflicts: [] } });
    api.mergeClients.mockResolvedValue({ error: 'choices', status: 409, errorDetail: { code: 'merge_choices_required', fields: { phone_mobile: null } } });
    const onMerged = vi.fn();
    render(<ClientMergeDialog clients={[first, second]} onClose={vi.fn()} onMerged={onMerged} />);
    await screen.findByText(/dana@example.com/);
    await confirm();
    expect(onMerged).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(text('merge.changed'));
    expect(await screen.findByRole('group', { name: text('fields.phone_mobile') })).toBeInTheDocument();
  });

  it('recognises a merge whose answer was lost', async () => {
    api.previewClientMerge.mockResolvedValueOnce({ data: { ...preview, conflicts: [] } })
      .mockResolvedValueOnce({ error: 'merged', status: 409, errorDetail: { code: 'client_merged', client_id: 1 } });
    api.mergeClients.mockResolvedValue({ error: 'network', outcomeUnknown: true });
    const onMerged = vi.fn();
    render(<ClientMergeDialog clients={[first, second]} onClose={vi.fn()} onMerged={onMerged} />);
    await screen.findByText(/dana@example.com/);
    await confirm();
    expect(onMerged).toHaveBeenCalledWith(1);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('cannot merge files whose details did not load', async () => {
    api.previewClientMerge.mockResolvedValueOnce({ error: 'down', status: 500 });
    render(<ClientMergeDialog clients={[first, second]} onClose={vi.fn()} onMerged={vi.fn()} />);
    const retry = await screen.findByRole('button', { name: i18n.t('saveStatus.retry') });
    expect(screen.queryByRole('button', { name: text('merge.title') })).toBeNull();
    fireEvent.click(retry);
    expect(await screen.findByText(/dana@example.com/)).toBeInTheDocument();
  });
});

describe('likely duplicate files', () => {
  const open = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><DuplicateClientList companyId={7} /></QueryClientProvider>);

  it('lists them for review and merges nothing by itself', async () => {
    api.getClientDuplicateGroups.mockResolvedValue({ data: { items: [{ matched_on: ['name'], clients: [first, second] }], total: 1, has_more: false } });
    open();
    expect((await screen.findAllByText(text('duplicates.reason.name'))).length).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: text('merge.review') }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await waitFor(() => expect(api.previewClientMerge).toHaveBeenCalledWith(1, [2]));
    expect(api.mergeClients).not.toHaveBeenCalled();
  });

  it('shows a failed search as an error, not as "no duplicates"', async () => {
    api.getClientDuplicateGroups.mockResolvedValueOnce({ error: 'down', status: 500 });
    open();
    expect(await screen.findByRole('button', { name: i18n.t('saveStatus.retry') })).toBeInTheDocument();
    expect(screen.queryByText(text('merge.noneFound'))).toBeNull();
  });
});

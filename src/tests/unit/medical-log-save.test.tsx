import React from 'react';
import i18n from '@/localization/i18n';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ClientMedicalRecordTab } from '@/components/client/ClientMedicalRecordTab';
import { ApiError } from '@/lib/api-error';
import { registerConflictDialog } from '@/lib/save-conflicts';
import * as logs from '@/lib/db/medical-logs-db';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/lib/db/medical-logs-db', () => ({
  getMedicalLogsByClientId: vi.fn(), updateMedicalLog: vi.fn(), createMedicalLog: vi.fn(), deleteMedicalLog: vi.fn(),
}));
vi.mock('@tanstack/react-router', () => ({ useParams: () => ({ clientId: '1' }) }));
vi.mock('@/contexts/UserContext', () => ({ useUser: () => ({ currentClinic: { id: 65 } }) }));
vi.mock('@/components/migration/ImportedSourceDataDialog', () => ({ ImportedSourceDataDialog: () => null }));
vi.mock('@/components/client/ClientMergedNotice', () => ({ ClientMergedNotice: ({ clientId }: { clientId: number }) => <p>merged into {clientId}</p> }));

const PLACEHOLDER = 'הזן את תוכן הרשומה הרפואית...';
const note = { id: 1, client_id: 1, log: 'Saved note', log_date: '2026-11-01' };
const read = vi.mocked(logs.getMedicalLogsByClientId);
const create = vi.mocked(logs.createMedicalLog);
const update = vi.mocked(logs.updateMedicalLog);

const open = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ClientMedicalRecordTab /></QueryClientProvider>,
);
const click = (view: ReturnType<typeof open>, icon: string) => act(async () => {
  fireEvent.click(view.container.querySelector(`svg.lucide-${icon}`)!.closest('button')!);
});

beforeEach(async () => { await i18n.changeLanguage('he'); read.mockResolvedValue([note]); });
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('sends only the text that was changed, with the text it replaces', async () => {
  update.mockResolvedValue({ ...note, log: 'Saved note, more', log_date: '2026-11-05' });
  const view = open();
  await screen.findByText('Saved note');
  await click(view, 'pencil');
  fireEvent.change(screen.getByPlaceholderText(PLACEHOLDER), { target: { value: 'Saved note, more' } });
  await click(view, 'save');
  expect(update).toHaveBeenCalledWith(1, { log: 'Saved note, more', base_values: { log: 'Saved note' } });
  // The date another person changed meanwhile is shown, not put back.
  expect(view.container.querySelector<HTMLInputElement>('[name="medical-log-date-1"]')!.value).toBe('05/11/2026');
});

it('asks when another person changed the same note, and keeps the typed text until it is answered', async () => {
  update.mockRejectedValueOnce(new ApiError({ error: 'conflict', status: 409, errorDetail: { code: 'field_conflict', fields: { log: 'Their text' } } }));
  const ask = vi.fn().mockResolvedValue(null);
  const release = registerConflictDialog(ask);
  const view = open();
  await screen.findByText('Saved note');
  await click(view, 'pencil');
  fireEvent.change(screen.getByPlaceholderText(PLACEHOLDER), { target: { value: 'My text' } });
  await click(view, 'save');
  expect(ask.mock.calls[0][0]).toEqual([expect.objectContaining({ key: 'log', mine: 'My text', theirs: 'Their text' })]);
  expect(screen.getByPlaceholderText(PLACEHOLDER)).toHaveValue('My text');
  expect(toast.success).not.toHaveBeenCalled();
  release();
});

it('repeats a new note with the same request key after a lost answer', async () => {
  create.mockRejectedValueOnce(new ApiError({ error: 'network', outcomeUnknown: true })).mockResolvedValueOnce({ ...note, id: 9, log: 'New note' });
  const view = open();
  await screen.findByText('Saved note');
  await click(view, 'plus');
  fireEvent.change(screen.getByPlaceholderText(PLACEHOLDER), { target: { value: 'New note' } });
  await click(view, 'save');
  expect(screen.getByPlaceholderText(PLACEHOLDER)).toHaveValue('New note');
  await click(view, 'save');
  expect(create).toHaveBeenCalledTimes(2);
  expect(create.mock.calls[0][1]).toEqual(expect.any(String));
  expect(create.mock.calls[1][1]).toBe(create.mock.calls[0][1]);
  // From here on it is an existing note.
  update.mockResolvedValue({ ...note, id: 9, log: 'New note 2' });
  fireEvent.change(screen.getByPlaceholderText(PLACEHOLDER), { target: { value: 'New note 2' } });
  await click(view, 'save');
  expect(update).toHaveBeenCalledWith(9, { log: 'New note 2', base_values: { log: 'New note' } });
});

it('explains that the client was merged and keeps the note on screen', async () => {
  create.mockRejectedValue(new ApiError({ error: 'merged', status: 409, errorDetail: { code: 'client_merged', client_id: 44 } }));
  const view = open();
  await screen.findByText('Saved note');
  await click(view, 'plus');
  fireEvent.change(screen.getByPlaceholderText(PLACEHOLDER), { target: { value: 'New note' } });
  await click(view, 'save');
  expect(await screen.findByText('merged into 44')).toBeInTheDocument();
  expect(screen.getByPlaceholderText(PLACEHOLDER)).toHaveValue('New note');
});

it('shows a failed load as an error with Retry, not as an empty record', async () => {
  read.mockRejectedValueOnce(new ApiError({ error: 'down', status: 500 }));
  open();
  fireEvent.click(await screen.findByRole('button', { name: i18n.t('saveStatus.retry') }));
  expect(screen.queryByText(/אין רשומות רפואיות להצגה/)).toBeNull();
  await waitFor(() => expect(screen.getByText('Saved note')).toBeInTheDocument());
});

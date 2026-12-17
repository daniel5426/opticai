import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import i18n from '@/localization/i18n';
import { NavigationGuardProvider, useNavigationGuard } from '@/contexts/NavigationGuardContext';
import { registerConflictDialog } from '@/lib/save-conflicts';

const api = vi.hoisted(() => ({ getExamLayout: vi.fn(), updateExamLayout: vi.fn(), createExamLayout: vi.fn() }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
const params = vi.hoisted(() => ({ layoutId: '12' }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/lib/api-client', () => ({ apiClient: api }));
vi.mock('@tanstack/react-router', async importOriginal => ({
  ...await importOriginal<typeof import('@tanstack/react-router')>(),
  useNavigate: () => vi.fn(), useParams: () => params, useSearch: () => ({}), useBlocker: () => ({ status: 'idle' }),
}));
vi.mock('@/contexts/UserContext', () => ({ useUser: () => ({ currentClinic: { id: 1 } }) }));
vi.mock('@/components/site-header', () => ({ SiteHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock('@/components/exam/ExamCardRenderer', () => ({ ExamCardRenderer: () => <div>Card preview</div>, getColumnCount: () => 4 }));
import ExamLayoutEditorPage from '@/pages/ExamLayoutEditorPage';

// An older layout: the editor writes the same cards in another form, which alone is not a change.
const content = JSON.stringify({ version: 2, grid: { columns: 24 }, items: [{ id: 'notes', type: 'notes', x: 0, y: 0, w: 8 }] });
const layout = { id: 12, name: 'Fixture', layout_data: content, is_default: false, type: 'global', clinic_id: 1 };
const leave = vi.fn();
function LeaveButton() {
  const { runGuard } = useNavigationGuard();
  return <button onClick={() => runGuard(leave)}>leave</button>;
}
const page = () => (
  <QueryClientProvider client={new QueryClient()}><NavigationGuardProvider><ExamLayoutEditorPage /><LeaveButton /></NavigationGuardProvider></QueryClientProvider>
);
const rename = async (name: string) => {
  const title = await screen.findByRole('heading', { level: 2, name: 'Fixture' });
  fireEvent.click(title.parentElement!.querySelector('button')!);
  fireEvent.change(screen.getByDisplayValue('Fixture'), { target: { value: name } });
};
const save = () => fireEvent.click(screen.getByRole('button', { name: /שמור|שמירה/ }));

beforeEach(async () => {
  vi.clearAllMocks();
  params.layoutId = '12';
  window.matchMedia = (() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as any;
  await i18n.changeLanguage('he');
  api.getExamLayout.mockResolvedValue({ data: layout, status: 200 });
  api.updateExamLayout.mockImplementation(async (_id: number, { base_values: _, ...changes }: any) => ({ data: { ...layout, ...changes }, status: 200 }));
});
afterEach(cleanup);

it('saves only the changed name and leaves the stored cards alone', async () => {
  render(page());
  await rename('Renamed');
  save();
  await waitFor(() => expect(api.updateExamLayout).toHaveBeenCalledWith(12, { name: 'Renamed', base_values: { name: 'Fixture' } }));
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith(i18n.t('settingsSave.layoutUpdated')));
  fireEvent.click(screen.getByText('leave'));
  expect(leave).toHaveBeenCalledTimes(1);
});

it('asks before leaving a changed layout', async () => {
  render(page());
  await rename('Renamed');
  fireEvent.click(screen.getByText('leave'));
  expect(leave).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: 'עזיבה ללא שמירה' }));
  expect(leave).toHaveBeenCalledTimes(1);
});

it('cannot be saved when the layout could not be loaded', async () => {
  api.getExamLayout.mockResolvedValueOnce({ error: 'offline', status: 503 });
  render(page());
  const retry = await screen.findByRole('button', { name: i18n.t('saveStatus.retry') });
  expect(screen.queryByRole('button', { name: /שמור|שמירה/ })).toBeNull();
  fireEvent.keyDown(window, { key: 's', ctrlKey: true, metaKey: true });
  await act(async () => {});
  expect(api.updateExamLayout).not.toHaveBeenCalled();
  expect(api.createExamLayout).not.toHaveBeenCalled();
  fireEvent.click(retry);
  expect((await screen.findAllByText('Fixture')).length).toBeGreaterThan(0);
});

it('asks when somebody else changed the same layout, and can keep their version', async () => {
  const asked = vi.fn(async () => ({ name: 'theirs' as const }));
  const unregister = registerConflictDialog(asked);
  api.updateExamLayout.mockResolvedValueOnce({ error: 'field_conflict', errorDetail: { code: 'field_conflict', fields: { name: 'Theirs' } }, status: 409 });
  render(page());
  await rename('Mine');
  save();
  await waitFor(() => expect(asked).toHaveBeenCalledWith([{ key: 'name', label: i18n.t('settingsSave.fields.layout.name'), mine: 'Mine', theirs: 'Theirs' }], 'saved'));
  expect((await screen.findAllByText('Theirs')).length).toBeGreaterThan(0);
  expect(api.updateExamLayout).toHaveBeenCalledTimes(1);
  unregister();
});

it('keeps the layout on screen when an earlier one answers late', async () => {
  let answer!: (value: unknown) => void;
  api.getExamLayout.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }))
    .mockResolvedValue({ data: { ...layout, id: 13, name: 'Second' }, status: 200 });
  const view = render(page());
  params.layoutId = '13';
  view.rerender(page());
  expect((await screen.findAllByText('Second')).length).toBeGreaterThan(0);
  await act(async () => { answer({ data: layout, status: 200 }); });
  expect(screen.queryByText('Fixture')).toBeNull();
});

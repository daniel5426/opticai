import React, { useState } from 'react';
import i18n from '@/localization/i18n';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ExamLayoutsTable } from '@/components/exam-layouts-table';
import * as db from '@/lib/db/exam-layouts-db';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/components/table-filters-bar', () => ({ TableFiltersBar: ({ actions }: any) => <div data-testid="actions">{actions}</div> }));
vi.mock('@/components/RecordClinicColumn', () => ({ ClinicTableHead: () => <th /> }));
vi.mock('@/components/column-filter', () => ({ ActiveColumnFilters: () => null, ColumnFiltersProvider: ({ children }: React.PropsWithChildren) => <>{children}</> }));
vi.mock('@/lib/db/exam-layouts-db', () => ({
  bulkDeleteExamLayouts: vi.fn(), createExamLayoutGroup: vi.fn(), deleteExamLayout: vi.fn(), reorderExamLayouts: vi.fn(),
}));

const api = vi.mocked(db);
const layout = (id: number) => ({ id, name: `Layout ${id}`, layout_data: '{}', type: 'glass', is_group: false, children: [] }) as any;
/** What the server holds; the page reads it again on every refresh. */
let stored: any[];
const refresh = vi.fn();

function Page() {
  const [data, setData] = useState(stored);
  return <ExamLayoutsTable data={data} clinicId={1} clinics={[]} clinicOptions={[]} onActivationChange={vi.fn()}
    columnFilters={{}} onColumnFiltersChange={vi.fn()} onRefresh={() => { refresh(); setData([...stored]); }} searchQuery="" onSearchChange={vi.fn()} />;
}
const row = (id: number) => screen.getByText(`Layout ${id}`).closest('tr')!;
const select = (id: number) => fireEvent.click(within(row(id)).getByRole('checkbox'));
const confirm = () => act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: i18n.t('delete') })); });
const openBulk = () => fireEvent.click(screen.getByTestId('actions').querySelector('svg.lucide-trash-2')!.closest('button')!);
const deleteOne = async (id: number) => { fireEvent.click(row(id).querySelector('svg.lucide-trash-2')!.closest('button')!); await confirm(); };

beforeEach(async () => { await i18n.changeLanguage('he'); stored = [layout(1), layout(2), layout(3)]; });
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('a layout deleted on its own leaves the selection, so the next bulk delete names only existing ones', async () => {
  api.deleteExamLayout.mockImplementation(async id => { stored = stored.filter(item => item.id !== id); return true; });
  api.bulkDeleteExamLayouts.mockResolvedValue([]);
  render(<Page />);
  select(1);
  select(2);
  await deleteOne(1);
  await waitFor(() => expect(screen.queryByText('Layout 1')).toBeNull());
  openBulk();
  await confirm();
  expect(api.bulkDeleteExamLayouts).toHaveBeenCalledWith({ clinic_id: 1, layout_ids: [2] });
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('a refused bulk delete says so, closes, reads the list again and keeps the selection', async () => {
  api.bulkDeleteExamLayouts.mockRejectedValue(new Error('timeout'));
  render(<Page />);
  select(1);
  select(2);
  openBulk();
  await confirm();
  expect(toast.error).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(within(row(1)).getByRole('checkbox')).toBeChecked();
  expect(within(row(3)).getByRole('checkbox')).not.toBeChecked();
});

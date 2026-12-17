import React from 'react';
import i18n from '@/localization/i18n';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FamilyManagementModal } from '@/components/FamilyManagementModal';
import { getPaginatedClients } from '@/lib/db/clients-db';
import * as families from '@/lib/db/family-db';
import { ApiError } from '@/lib/api-error';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const clinic = vi.hoisted(() => ({ id: 65, company_id: 7 }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/contexts/UserContext', () => ({ useUser: () => ({ currentClinic: clinic }) }));
vi.mock('@/lib/db/clients-db', () => ({ getPaginatedClients: vi.fn() }));
vi.mock('@/lib/db/family-db', () => ({ createFamily: vi.fn(), updateFamily: vi.fn(), getFamilyById: vi.fn(), addClientToFamily: vi.fn(), removeClientFromFamily: vi.fn() }));
vi.mock('@/components/client-search-fields', () => ({ ClientSearchFields: () => null }));

const person = (id: number, first_name: string, extra = {}) => ({ id, first_name, last_name: 'Levi', ...extra }) as any;
const clients = vi.mocked(getPaginatedClients);
const db = vi.mocked(families);
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });

beforeEach(async () => {
  await i18n.changeLanguage('he');
  clients.mockResolvedValue({ items: [person(1, 'Dana'), person(2, 'Noa')], total: 2, hasMore: false });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('names the member that was refused, stays open, and repeats only that member', async () => {
  db.createFamily.mockResolvedValue({ id: 5, name: 'Levi' } as any);
  db.addClientToFamily.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new ApiError({ error: 'refused', status: 500 }));
  const onClose = vi.fn();
  render(<FamilyManagementModal isOpen onClose={onClose} />);
  await screen.findByText('Levi Dana');
  fireEvent.change(document.getElementById('family-name')!, { target: { value: 'Levi' } });
  screen.getAllByRole('checkbox').forEach(box => fireEvent.click(box));
  await press('צור משפחה');
  expect(toast.success).not.toHaveBeenCalled();
  expect(toast.error).toHaveBeenCalledWith(i18n.t('clientRecords.familyMembersFailed', { names: 'Levi Noa' }));
  expect(onClose).not.toHaveBeenCalled();

  db.addClientToFamily.mockResolvedValue(undefined);
  await press('צור משפחה');
  expect(db.createFamily).toHaveBeenCalledTimes(1);
  expect(db.addClientToFamily.mock.calls.map(([id]) => id)).toEqual([1, 2, 2]);
  expect(onClose).toHaveBeenCalled();
});

it('reports a member that could not be removed, and leaves the untouched name alone', async () => {
  db.removeClientFromFamily.mockRejectedValue(new ApiError({ error: 'refused', status: 500 }));
  const family = { id: 5, name: 'Levi', clients: [person(1, 'Dana', { family_role: 'אם' })] } as any;
  render(<FamilyManagementModal isOpen onClose={vi.fn()} family={family} />);
  await screen.findByText('Levi Dana');
  fireEvent.click(screen.getAllByRole('checkbox')[0]);
  await press('עדכן משפחה');
  expect(db.updateFamily).not.toHaveBeenCalled();
  expect(toast.error).toHaveBeenCalledWith(i18n.t('clientRecords.familyMembersFailed', { names: 'Levi Dana' }));
});

it("does not carry one family's selection into the next family that is opened", async () => {
  const one = { id: 5, name: 'One', clients: [person(1, 'Dana', { family_role: 'אם' })] } as any;
  const two = { id: 6, name: 'Two', clients: [] } as any;
  const view = render(<FamilyManagementModal isOpen onClose={vi.fn()} family={one} />);
  await screen.findByText('Levi Dana');
  view.rerender(<FamilyManagementModal isOpen={false} onClose={vi.fn()} family={null} />);
  view.rerender(<FamilyManagementModal isOpen onClose={vi.fn()} family={two} />);
  await screen.findByText('Levi Dana');
  screen.getAllByRole('checkbox').forEach(box => expect(box).not.toBeChecked());
});

it('shows a failed client search as an error, not as "no clients"', async () => {
  clients.mockRejectedValueOnce(new ApiError({ error: 'down', status: 500 }));
  render(<FamilyManagementModal isOpen onClose={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: i18n.t('saveStatus.retry') }));
  expect(await screen.findByText('Levi Dana')).toBeInTheDocument();
});

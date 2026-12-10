import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/localization/i18n';
import { GoogleCalendarRouting, NOT_SYNCED, branchDestination, routeBody, type Routing } from '@/components/settings/GoogleCalendarRouting';
const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ apiClient: { googleCalendarRequest: mocks.request } }));

const data: Routing = {
  clinics: [{ id: 1, name: 'Synthetic branch north', synced: false }, { id: 2, name: 'Synthetic branch south', synced: true }],
  workers: [{ id: 7, name: 'Synthetic examiner' }],
  routes: { '2': { calendar_id: 'south@group.calendar.google.com', enabled: true } },
  can_include_workers: true,
  per_branch: true,
};
const calendars = [{ id: 'primary@example.com', name: 'Me', primary: true }, { id: 'south@group.calendar.google.com', name: 'Prysm — South' }];
beforeEach(() => {
  vi.clearAllMocks();
  mocks.request.mockImplementation(async (action: string) => action === 'calendars' ? calendars : data);
});
afterEach(cleanup);

describe('per-branch destination logic', () => {
  it('shows unconfigured branches as not synced and configured ones on their calendar', () => {
    expect(branchDestination(data.clinics[0], undefined)).toBe(NOT_SYNCED);
    expect(branchDestination(data.clinics[1], data.routes['2'])).toBe('south@group.calendar.google.com');
    // Older connections send unrouted branches to the primary calendar.
    expect(branchDestination({ id: 3, name: 'Legacy', synced: true }, undefined)).toBe('primary');
    expect(branchDestination({ id: 3, name: 'Legacy' }, { enabled: false })).toBe(NOT_SYNCED);
  });
  it('saves a branch on its own calendar and keeps its team selection', () => {
    const route = { calendar_id: 'old', workers: [7, 99], all_workers: false };
    expect(routeBody(1, 'north@group', route, data)).toEqual({ clinic_id: 1, enabled: true, calendar_id: 'north@group', all_workers: false, workers: [7] });
    expect(routeBody(1, NOT_SYNCED, route, data)).toEqual({ clinic_id: 1, enabled: false, calendar_id: 'old', all_workers: false, workers: [7] });
    expect(routeBody(1, 'primary', route, { ...data, can_include_workers: false })).toEqual({ clinic_id: 1, enabled: true, calendar_id: 'primary', all_workers: false, workers: [] });
  });
});

for (const locale of ['he', 'en', 'fr']) {
  it(`lists every branch with its own calendar in ${locale}`, async () => {
    await i18n.changeLanguage(locale);
    render(<GoogleCalendarRouting />);
    const north = await screen.findByRole('combobox', { name: 'Synthetic branch north' });
    expect(north).toHaveTextContent(i18n.t('googleCalendar.notSynced'));
    expect(screen.getByRole('combobox', { name: 'Synthetic branch south' })).toHaveTextContent('Prysm — South');
    expect(screen.getAllByRole('button', { name: i18n.t('googleCalendar.createBranchCalendar') })).toHaveLength(1);
  });
}

it('creates a calendar for one branch after confirmation', async () => {
  await i18n.changeLanguage('he');
  const changed = vi.fn();
  render(<GoogleCalendarRouting onChanged={changed} />);
  fireEvent.click(await screen.findByRole('button', { name: i18n.t('googleCalendar.createBranchCalendar') }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('Synthetic branch north');
  fireEvent.click(within(dialog).getByRole('button', { name: i18n.t('googleCalendar.createCalendar') }));
  await waitFor(() => expect(mocks.request).toHaveBeenCalledWith('calendars', { clinic_id: 1 }));
  await waitFor(() => expect(changed).toHaveBeenCalled());
});

it('hides team controls from workers', async () => {
  mocks.request.mockImplementation(async (action: string) => action === 'calendars' ? calendars : { ...data, can_include_workers: false });
  render(<GoogleCalendarRouting />);
  await screen.findByRole('combobox', { name: 'Synthetic branch south' });
  expect(screen.queryByRole('button', { name: i18n.t('googleCalendar.teamOnlyMine') })).not.toBeInTheDocument();
});

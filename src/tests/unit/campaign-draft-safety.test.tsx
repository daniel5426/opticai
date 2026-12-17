import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import i18n from '@/localization/i18n';
import { NavigationGuardProvider } from '@/contexts/NavigationGuardContext';

const mocks = vi.hoisted(() => ({ request: vi.fn(), navigate: vi.fn(), search: {} as { campaign?: number }, clinic: { id: 1 } }));
vi.mock('@/lib/api-client', () => ({ apiClient: { campaignRequest: mocks.request } }));
vi.mock('@/contexts/UserContext', () => ({ useUser: () => ({ currentClinic: mocks.clinic, currentUser: { id: 1, role_level: 4 } }) }));
vi.mock('@/contexts/PrysmAgentContext', () => ({ usePrysmAgent: () => ({ available: true, pending: false, runtime: { controller: {} }, openCampaignDraft: vi.fn() }) }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mocks.navigate, useSearch: () => mocks.search, useBlocker: () => ({ status: 'idle' }) }));
vi.mock('@/components/site-header', () => ({ SiteHeader: () => null }));
import CampaignsPage from '@/pages/CampaignsPage';

const campaign = {
  id: 1, revision: 1, name: 'Recall', clinic_id: 1, subject: 'Recall', filters: '[]', email_enabled: true, email_content: 'Hello', sms_enabled: false,
  sms_content: '', locale: 'en', all_clients: true, execute_once_per_client: true, status: 'draft',
};
const page = () => <NavigationGuardProvider><CampaignsPage /></NavigationGuardProvider>;
const nameInput = () => screen.getByRole('textbox', { name: i18n.t('campaign.name') });
const open = async () => fireEvent.click(await screen.findByRole('button', { name: 'Recall' }));
const back = () => fireEvent.click(screen.getByRole('button', { name: i18n.t('campaign.previous') }));

beforeEach(async () => {
  mocks.search = {};
  mocks.clinic = { id: 1 };
  mocks.navigate.mockReset();
  mocks.request.mockReset();
  mocks.request.mockImplementation(async (path: string, body?: object) => {
    if (path === '/campaigns/catalog') return { fields: {}, operators: {}, placeholders: [] };
    if (path.startsWith('/campaigns/?')) return [campaign];
    if (path.endsWith('/runs')) return [];
    if (path === '/campaigns/1') return { ...campaign, ...body };
    throw new Error('Unexpected ' + path);
  });
  await i18n.changeLanguage('en');
});
afterEach(cleanup);

it('keeps an unsaved campaign when the interface language changes', async () => {
  render(page());
  await open();
  fireEvent.change(nameInput(), { target: { value: 'Half written' } });
  await act(async () => { await i18n.changeLanguage('he'); });
  expect(nameInput()).toHaveValue('Half written');
  expect(mocks.request).toHaveBeenCalledWith('/campaigns/?clinic_id=1&locale=he', undefined, undefined);
});

it.each(['he', 'en', 'fr'])('asks before leaving a changed campaign in %s', async locale => {
  await i18n.changeLanguage(locale);
  render(page());
  await open();
  mocks.navigate.mockClear();
  fireEvent.change(nameInput(), { target: { value: 'Half written' } });
  back();
  expect(mocks.navigate).not.toHaveBeenCalled();
  expect(nameInput()).toHaveValue('Half written');
  fireEvent.click(await screen.findByRole('button', { name: 'עזיבה ללא שמירה' }));
  expect(mocks.navigate).toHaveBeenCalledWith({ to: '/campaigns', search: {} });
});

it('leaves a new campaign nobody wrote in without asking', async () => {
  render(page());
  await screen.findByRole('button', { name: 'Recall' });
  fireEvent.click(screen.getByRole('button', { name: i18n.t('campaign.new') }));
  back();
  expect(mocks.navigate).toHaveBeenCalledWith({ to: '/campaigns', search: {} });
});

it('closes the open campaign when another clinic is chosen', async () => {
  const view = render(page());
  await open();
  mocks.clinic = { id: 2 };
  view.rerender(page());
  expect(screen.queryByRole('textbox', { name: i18n.t('campaign.name') })).toBeNull();
});

it('keeps what was typed while the stored campaign was still loading', async () => {
  const fallback = mocks.request.getMockImplementation()!;
  let answer!: (value: unknown) => void;
  mocks.request.mockImplementation((path: string, body?: object) =>
    path === '/campaigns/1' && !body ? new Promise(resolve => { answer = resolve; }) : fallback(path, body));
  const view = render(page());
  await open();
  mocks.search = { campaign: 1 };
  view.rerender(page());
  fireEvent.change(nameInput(), { target: { value: 'Half written' } });
  await act(async () => { answer({ ...campaign, revision: 4, email_content: 'Newer text' }); });
  expect(nameInput()).toHaveValue('Half written');
  fireEvent.click(screen.getByRole('button', { name: i18n.t('campaign.save') }));
  await waitFor(() => expect(mocks.request).toHaveBeenCalledWith('/campaigns/1', expect.objectContaining({ name: 'Half written', revision: 4, email_content: 'Newer text' }), 'PUT'));
});

it('offers a retry instead of saying the clinic has no campaigns', async () => {
  const fallback = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation(async (path: string, body?: object) => {
    if (path.startsWith('/campaigns/?')) throw new Error('offline');
    return fallback(path, body);
  });
  render(page());
  const retry = await screen.findByRole('button', { name: i18n.t('saveStatus.retry') });
  expect(screen.queryByText(i18n.t('campaign.empty'))).toBeNull();
  mocks.request.mockImplementation(fallback);
  fireEvent.click(retry);
  await open();
});

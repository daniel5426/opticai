import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/localization/i18n';

const mocks = vi.hoisted(() => ({ request: vi.fn(), getClient: vi.fn(), saveAnswer: vi.fn(), role: 2, success: vi.fn(), error: vi.fn(), navigate: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('@/lib/api-client', () => ({ apiClient: { campaignRequest: mocks.request, getClient: mocks.getClient, saveOffersAnswer: mocks.saveAnswer } }));
vi.mock('@/contexts/UserContext', () => ({ useUser: () => ({ currentUser: { id: 1, role_level: mocks.role } }) }));
vi.mock('@/contexts/ClientSidebarContext', () => ({ useClientSidebar: () => ({ currentClient: null, updateCurrentClient: vi.fn() }) }));
vi.mock('@/lib/feature-flags', async (original) => ({ ...(await original<object>()), campaignsEnabled: true }));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));
import { AppointmentReminder } from '@/components/client-messages/AppointmentReminder';
import { NotifyClientButton } from '@/components/client-messages/NotifyClientButton';
import { OffersQuestion } from '@/components/client-messages/OffersQuestion';
import { ClientMessagesTab } from '@/components/settings/ClientMessagesTab';

const context = { client_name: 'Dana Levi', language: 'he', text: 'Ready', history: [],
  contacts: [{ channel: 'sms', destination: '+972501234567', own: true, name: 'Dana Levi' }, { channel: 'email', destination: 'dana@example.com', own: true, name: 'Dana Levi' }] };
const settings = { language: 'he', reminder_enabled: false, reminder_channel: 'sms_or_email', reminder_days: 1, reminder_time: '10:00', reminder_text: null, order_ready_text: null,
  defaults: Object.fromEntries(['he', 'en', 'fr'].map((key) => [key, { reminder_text: 'See you {date}', order_ready_text: `Ready ${key}` }])) };
let answers: Record<string, unknown>;
const show = (node: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>);
const sends = () => mocks.request.mock.calls.filter(([path]) => String(path).endsWith('/send'));

beforeEach(async () => {
  await i18n.changeLanguage('he');
  mocks.role = 2;
  for (const mock of [mocks.request, mocks.getClient, mocks.saveAnswer, mocks.success, mocks.error, mocks.navigate]) mock.mockReset();
  answers = { '/status': { enabled: true }, '/orders/regular/7': context, '/orders/regular/7/quote': { cost: 100000, allowance: 0, billing_units: 1, errors: [] },
    '/orders/regular/7/send': { state: 'queued', at: '2026-12-17T08:00:00Z' }, '/settings?clinic_id=1': settings, '/settings/preview': { text: 'See you Sunday', sms_units: 1 } };
  mocks.request.mockImplementation(async (path: string, body: unknown, method?: string) => {
    const key = path.replace('/client-messages', '');
    if (method === 'PUT') return { ...settings, ...(body as object) };
    if (!(key in answers)) throw new Error('not_found');
    if (answers[key] instanceof Error) throw answers[key];
    return answers[key];
  });
});
afterEach(cleanup);

describe('notify client', () => {
  const open = async () => fireEvent.click(await screen.findByRole('button', { name: new RegExp(i18n.t('clientMessages.notify')) }));
  const sendButton = () => screen.getByRole('button', { name: i18n.t('clientMessages.send') });

  it.each(['he', 'en', 'fr'])('shows the cost and sends exactly what is on screen in %s', async (locale) => {
    await i18n.changeLanguage(locale);
    show(<NotifyClientButton kind="regular" orderId={7} />);
    await open();
    const message = await screen.findByLabelText(i18n.t('clientMessages.message'));
    expect(message).toHaveValue('Ready');
    fireEvent.change(message, { target: { value: 'Ready now' } });
    expect(sendButton()).toBeDisabled();  // The price on screen still belongs to the previous text.
    await waitFor(() => expect(sendButton()).toBeEnabled());
    fireEvent.click(sendButton());
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sends()).toHaveLength(1);
    expect(sends()[0][1]).toMatchObject({ channel: 'sms', destination: '+972501234567', content: 'Ready now', expected_cost: 100000 });
    expect(mocks.success).toHaveBeenCalledWith(i18n.t('clientMessages.sent'));
  });

  it('keeps the same request key when a failed send is tried again', async () => {
    answers['/orders/regular/7/send'] = new Error('insufficient_balance');
    show(<NotifyClientButton kind="regular" orderId={7} />);
    await open();
    await screen.findByLabelText(i18n.t('clientMessages.message'));
    for (const attempt of [1, 2]) {
      await waitFor(() => expect(sendButton()).toBeEnabled());
      fireEvent.click(sendButton());
      await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(attempt));
    }
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect((sends()[0][1] as { request_key: string }).request_key).toBe((sends()[1][1] as { request_key: string }).request_key);
  });

  it.each(['he', 'en', 'fr'])('offers a top-up instead of an error when the balance is short in %s', async (locale) => {
    await i18n.changeLanguage(locale);
    mocks.role = 4;
    answers['/orders/regular/7/quote'] = { cost: 50000, allowance: 0, billing_units: 1, errors: ['insufficient_balance'] };
    show(<NotifyClientButton kind="regular" orderId={7} />);
    await open();
    const card = await screen.findByRole('button', { name: new RegExp(i18n.t('campaign.balanceNeeded')) });
    expect(card).toHaveTextContent(i18n.t('campaign.topup'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(sendButton()).toBeDisabled();
    fireEvent.click(card);
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/settings', search: { messaging_topup: 'new' } });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('sends staff who cannot pay to the owner', async () => {
    mocks.role = 3;
    answers['/orders/regular/7/quote'] = { cost: 50000, allowance: 0, billing_units: 1, errors: ['insufficient_balance'] };
    show(<NotifyClientButton kind="regular" orderId={7} />);
    await open();
    expect(await screen.findByText(i18n.t('campaign.balanceNeededStaff'))).toBeInTheDocument();
    expect(screen.queryByText(i18n.t('campaign.topup'))).not.toBeInTheDocument();
  });

  it('shows only the card when the balance runs out between the price and the send', async () => {
    show(<NotifyClientButton kind="regular" orderId={7} />);
    await open();
    await waitFor(() => expect(sendButton()).toBeEnabled());
    answers['/orders/regular/7/send'] = new Error('insufficient_balance');
    answers['/orders/regular/7/quote'] = { cost: 50000, allowance: 0, billing_units: 1, errors: ['insufficient_balance'] };
    fireEvent.click(sendButton());
    expect(await screen.findByText(i18n.t('campaign.balanceNeeded'))).toBeInTheDocument();
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it('explains a client without contact details and offers nothing to send', async () => {
    answers['/orders/regular/7'] = { ...context, contacts: [] };
    show(<NotifyClientButton kind="regular" orderId={7} />);
    await open();
    expect(await screen.findByText(i18n.t('clientMessages.noContact'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: i18n.t('clientMessages.send') })).not.toBeInTheDocument();
  });

  it('stays hidden on servers without client messages and for staff who may not send', async () => {
    delete answers['/status'];
    const first = show(<NotifyClientButton kind="regular" orderId={7} />);
    await waitFor(() => expect(mocks.request).toHaveBeenCalled());
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    first.unmount();
    answers['/status'] = { enabled: true }; mocks.role = 1;
    show(<NotifyClientButton kind="regular" orderId={7} />);
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('says when the last update failed', async () => {
    show(<NotifyClientButton kind="regular" orderId={7} latest={{ state: 'failed', error: 'insufficient_balance', at: '2026-12-17T08:00:00Z' }} />);
    expect(await screen.findByRole('button', { name: new RegExp(i18n.t('clientMessages.state.failed')) })).toBeInTheDocument();
  });
});

it('shows one reminder line per appointment, and nothing when there is no reminder', async () => {
  answers['/appointments'] = { 3: { state: 'unavailable', at: '2026-12-17T08:00:00Z' } };
  show(<><AppointmentReminder appointment={{ id: 3, date: '2026-12-18', time: '10:30' }} /><AppointmentReminder appointment={null} /></>);
  expect(await screen.findAllByText(i18n.t('clientMessages.reminderStatus.unavailable'))).toHaveLength(1);
});

it('replaces an unpaid reminder reason with the top-up card', async () => {
  mocks.role = 4;
  answers['/appointments'] = { 3: { state: 'failed', error: 'insufficient_balance', at: '2026-12-17T08:00:00Z' } };
  answers['/settings?clinic_id=1'] = { ...settings, reminder_error: 'insufficient_balance' };
  show(<><AppointmentReminder appointment={{ id: 3, date: '2026-12-18', time: '10:30' }} /><ClientMessagesTab clinicId={1} canManage /></>);
  expect(await screen.findByText(i18n.t('campaign.balanceNeeded'))).toBeInTheDocument();
  expect(await screen.findByText(i18n.t('clientMessages.settings.problemBalance'))).toBeInTheDocument();
  expect(screen.queryByText(new RegExp(i18n.t('clientMessages.errors.insufficient_balance')))).not.toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

describe('offers question', () => {
  const person = { id: 5, first_name: 'Dana', last_name: 'Levi', send_notifications: false, marketing_asked_at: null };

  it.each([[true, 'yes'], [false, 'no']])('records the answer %s and goes away', async (accepts, button) => {
    mocks.getClient.mockResolvedValue({ data: person });
    mocks.saveAnswer.mockResolvedValue({ data: { ...person, send_notifications: accepts, marketing_asked_at: '2026-12-17T08:00:00Z' } });
    show(<OffersQuestion clientId={5} />);
    fireEvent.click(await screen.findByRole('button', { name: i18n.t(`clientMessages.offers.${button}`) }));
    await waitFor(() => expect(screen.queryByRole('button')).not.toBeInTheDocument());
    expect(mocks.saveAnswer).toHaveBeenCalledWith(5, accepts);
  });

  it.each([
    ['already agreed', { send_notifications: true }],
    ['already asked', { marketing_asked_at: '2026-12-01T08:00:00Z' }],
    ['an older server', { marketing_asked_at: undefined }],
  ])('does not ask: %s', async (_, patch) => {
    mocks.getClient.mockResolvedValue({ data: { ...person, ...patch } });
    show(<OffersQuestion clientId={5} />);
    await waitFor(() => expect(mocks.getClient).toHaveBeenCalled());
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('reminder settings', () => {
  it('turns reminders on without freezing the built-in text', async () => {
    show(<ClientMessagesTab clinicId={1} canManage />);
    const toggle = await screen.findByRole('switch');
    const save = screen.getByRole('button', { name: i18n.t('clientMessages.settings.save') });
    expect(save).toBeDisabled();
    fireEvent.click(toggle);
    expect(screen.getByLabelText(i18n.t('clientMessages.settings.text'))).toHaveValue('See you {date}');
    fireEvent.click(save);
    await waitFor(() => expect(mocks.success).toHaveBeenCalled());
    const [path, body] = mocks.request.mock.calls.find(([, , method]) => method === 'PUT')!;
    expect(path).toBe('/client-messages/settings?clinic_id=1');
    expect(body).toMatchObject({ reminder_enabled: true, reminder_text: null, order_ready_text: null });
    expect(body).not.toHaveProperty('defaults');
  });

  it('is read-only for staff who do not manage the clinic', async () => {
    show(<ClientMessagesTab clinicId={1} canManage={false} />);
    expect(await screen.findByRole('switch')).toBeDisabled();
    expect(screen.queryByRole('button', { name: i18n.t('clientMessages.settings.save') })).not.toBeInTheDocument();
  });
});

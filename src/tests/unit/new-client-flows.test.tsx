import React from 'react';
import i18n from '@/localization/i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import NewClientPage from '@/pages/NewClientPage';
import { ClientWarningModal } from '@/components/ClientWarningModal';
import { useNewClientAppointment } from '@/hooks/client/useNewClientAppointment';

const api = vi.hoisted(() => ({ findClientDuplicates: vi.fn(), createClient: vi.fn(), createAppointmentWithClient: vi.fn(), createAppointment: vi.fn(), updateClient: vi.fn() }));
const navigate = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/lib/api-client', () => ({ apiClient: api }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate, useBlocker: () => ({ status: 'idle' }) }));
vi.mock('@/contexts/UserContext', () => ({ useUser: () => ({ currentClinic: { id: 65, company_id: 7 } }) }));
vi.mock('@/contexts/NavigationGuardContext', () => ({ useNavigationGuard: () => ({ registerGuard: vi.fn() }) }));
vi.mock('@/components/site-header', () => ({ SiteHeader: () => null }));
vi.mock('@/components/client', () => ({
  ClientDetailsTab: ({ draft, onFieldChange }: any) => <>{['first_name', 'last_name', 'phone_mobile', 'discount_percent'].map(field =>
    <input key={field} aria-label={field} value={draft[field] ?? ''} onChange={event => onFieldChange(field, event.target.value)} />)}</>,
}));

const existing = { id: 3, first_name: 'Dana', last_name: 'Levi', phone_mobile: '0501234567', matched_on: ['phone'] };
const text = (key: string) => i18n.t(`clientRecords.${key}`);
const type = (field: string, value: string) => fireEvent.change(screen.getByLabelText(field), { target: { value } });
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });

beforeEach(async () => { await i18n.changeLanguage('he'); api.findClientDuplicates.mockResolvedValue({ data: { items: [] } }); });
afterEach(() => { cleanup(); vi.resetAllMocks(); });

describe('new client page', () => {
  const fill = () => { type('first_name', 'Dana'); type('last_name', 'Levi'); type('phone_mobile', '050-1234567'); };

  it('asks before opening a second file, and opens the existing one when it is the same person', async () => {
    api.findClientDuplicates.mockResolvedValue({ data: { items: [existing] } });
    render(<NewClientPage />);
    fill();
    await press('שמירה');
    expect(screen.getByRole('dialog')).toHaveTextContent(text('duplicates.reason.phone'));
    expect(api.createClient).not.toHaveBeenCalled();
    await press(text('duplicates.open'));
    expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ params: { clientId: '3' } }));
    expect(api.createClient).not.toHaveBeenCalled();
  });

  it('creates nothing when the check itself fails', async () => {
    api.findClientDuplicates.mockResolvedValue({ error: 'down', status: 500 });
    render(<NewClientPage />);
    fill();
    await press('שמירה');
    expect(api.createClient).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(text('duplicates.checkFailed'));
    expect(screen.getByLabelText('first_name')).toHaveValue('Dana');
  });

  it('repeats a lost save with the same key and does not warn about its own file', async () => {
    api.createClient.mockResolvedValueOnce({ error: 'network', outcomeUnknown: true }).mockResolvedValueOnce({ data: { id: 8 } });
    render(<NewClientPage />);
    fill();
    await press('שמירה');
    api.findClientDuplicates.mockResolvedValue({ data: { items: [existing] } });
    await press('שמירה');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.createClient).toHaveBeenCalledTimes(2);
    expect(api.createClient.mock.calls[1][1]).toBe(api.createClient.mock.calls[0][1]);
    expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ params: { clientId: '8' } }));
  });

  it('a double click creates one client', async () => {
    api.createClient.mockResolvedValue({ data: { id: 8 } });
    render(<NewClientPage />);
    fill();
    const save = screen.getByRole('button', { name: 'שמירה' });
    await act(async () => { fireEvent.click(save); fireEvent.click(save); });
    expect(api.createClient).toHaveBeenCalledTimes(1);
  });

  it('names the discount field instead of refusing the whole form, and sends an empty discount as none', async () => {
    api.createClient.mockResolvedValue({ data: { id: 8 } });
    render(<NewClientPage />);
    fill();
    type('discount_percent', '7.5');
    await press('שמירה');
    expect(api.createClient).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(text('wholeDiscount'));
    type('discount_percent', '');
    await press('שמירה');
    expect(api.createClient.mock.calls[0][0].discount_percent ?? null).toBeNull();
  });
});

describe('new client with an appointment', () => {
  const onSaved = vi.fn();
  const typed = { first_name: 'Dana ', last_name: 'Levi', phone_mobile: '0501234567', email: '' };
  const appointment = { clinic_id: 65, date: '2026-12-20', time: '10:00', duration: 30 } as any;
  const Form = () => {
    const { save, question } = useNewClientAppointment({ open: true, clinicId: 65, onSaved });
    return <><button onClick={() => void save(typed, appointment)}>save</button><ClientWarningModal question={question} /></>;
  };

  it('a refused time leaves no client behind, and the next try creates one client with its appointment', async () => {
    api.createAppointmentWithClient.mockResolvedValueOnce({ error: 'overlap', status: 409, errorDetail: { code: 'appointment_overlap' } })
      .mockResolvedValueOnce({ data: { client: { id: 8 }, appointment: { id: 9 } } });
    render(<Form />);
    await press('save');
    expect(onSaved).not.toHaveBeenCalled();
    await press('save');
    expect(api.createClient).not.toHaveBeenCalled();
    expect(api.createAppointmentWithClient).toHaveBeenCalledTimes(2);
    expect(onSaved).toHaveBeenCalledWith({ client: { id: 8 }, appointment: { id: 9 } });
  });

  it('books the existing client when staff recognise them', async () => {
    api.findClientDuplicates.mockResolvedValue({ data: { items: [existing] } });
    api.createAppointment.mockResolvedValue({ data: { id: 9, client_id: 3 } });
    render(<Form />);
    await press('save');
    await press(text('duplicates.use'));
    await waitFor(() => expect(api.createAppointment).toHaveBeenCalledWith(expect.objectContaining({ client_id: 3 }), expect.any(String)));
    expect(api.createAppointmentWithClient).not.toHaveBeenCalled();
  });

  it('repeats a save that got no answer with the same key, without asking again', async () => {
    api.createAppointmentWithClient.mockResolvedValueOnce({ error: 'network', outcomeUnknown: true })
      .mockResolvedValueOnce({ data: { client: { id: 8 }, appointment: { id: 9 } } });
    render(<Form />);
    await press('save');
    api.findClientDuplicates.mockResolvedValue({ data: { items: [existing] } });
    await press('save');
    const calls = api.createAppointmentWithClient.mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[1].at(-1)).toBe(calls[0].at(-1));
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
});

import type { ClientSearchFields } from "@/lib/client-search-fields";
import { Appointment, Client } from './schema-interface';
import { apiClient } from '../api-client';
import { ApiError, expectData, expectRecord } from '../api-error';
import { createOnce } from '../create-once';
import { saveRecordChanges } from '../client-records';
import { SaveStopped, saveErrorMessage } from '../save-error-message';
import i18n from '@/localization/i18n';

interface AppointmentConflict {
  time?: string;
  end_time?: string;
  client_name?: string | null;
  user_name?: string | null;
}

let lastSaveError: unknown = null;

/** A refusal we have no words for still shows its code, so a screenshot is enough to find the reason. */
function refusalMessage(reason: unknown, fallback: string): string {
  const message = saveErrorMessage(reason, fallback);
  if (message !== fallback || !(reason instanceof ApiError) || !reason.status) return message;
  if (reason.status === 401) return i18n.t('clientRecords.appointmentErrors.signedOut');
  if (reason.status === 403) return i18n.t('clientRecords.appointmentErrors.notAllowed');
  return i18n.t('clientRecords.appointmentErrors.withCode', { message, code: reason.status });
}

/** Why an appointment save failed, by default the last one, in words the user can act on. */
export function appointmentSaveErrorMessage(fallback: string, reason: unknown = lastSaveError): string {
  const detail = (reason instanceof ApiError ? reason.detail ?? reason.message : reason) as { code?: string; conflict?: AppointmentConflict } | string | null;
  const code = typeof detail === 'string' ? detail : detail?.code;
  if (code !== 'agent.slotUnavailable') return refusalMessage(reason, fallback);
  const conflict = typeof detail === 'object' ? detail?.conflict : undefined;
  if (!conflict?.time) return i18n.t('appointmentOverlap');
  const values = {
    user: conflict.user_name || i18n.t('appointmentOverlapExaminer'),
    start: conflict.time,
    end: conflict.end_time,
    client: conflict.client_name,
  };
  return conflict.client_name
    ? i18n.t('appointmentOverlapWith', values)
    : i18n.t('appointmentOverlapAt', values);
}

export async function getAppointmentsByClient(clientId: number): Promise<Appointment[]> {
  return expectData(await apiClient.getAppointmentsByClient(clientId)) || [];
}

export async function getAllAppointments(clinicId?: number): Promise<Appointment[]> {
  return expectData(await apiClient.getAppointments(clinicId)) || [];
}

export async function getAppointmentsByDateRange(
  clinicId?: number,
  startDate?: string,
  endDate?: string
): Promise<Appointment[]> {
  // Prefer aggregated dashboard endpoint for performance when possible
  if (clinicId) {
    const data = expectData(await apiClient.getDashboardHome(clinicId, startDate, endDate)) as { appointments?: Appointment[] };
    return data?.appointments || [];
  }
  // Fallback: fetch all and filter (should not happen in normal flow)
  const allAppointments = await getAllAppointments(clinicId);
  if (!startDate || !endDate) return allAppointments;
  return allAppointments.filter(a => a.date && a.date >= startDate && a.date <= endDate);
}

export async function getPaginatedAppointments(
  clinicId?: number,
  options?: { limit?: number; offset?: number; order?: string; q?: string; dateScope?: string; examName?: string; columnFilters?: string; includeTotal?: boolean; countOnly?: boolean; clientFields?: ClientSearchFields }
): Promise<{ items: Appointment[]; total: number | null; hasMore: boolean }> {
  const effectiveOptions = options ?? { limit: 25, offset: 0, order: 'date_desc' as const };
  const payload = expectData(await apiClient.getAppointmentsPaginated(clinicId, effectiveOptions));
  return { items: payload?.items || [], total: payload?.total ?? null, hasMore: payload?.has_more ?? false };
}

export async function getAppointmentById(id: number): Promise<Appointment | null> {
  return expectRecord(await apiClient.getAppointment(id)) || null;
}

function newAppointmentPayload(appointment: Omit<Appointment, 'id'>): Record<string, unknown> {
  // Without a date and a time it would be stored but never appear on the calendar.
  if (!appointment.time || !appointment.date || Number.isNaN(new Date(appointment.date).getTime())) {
    throw new SaveStopped('clientRecords.appointmentErrors.appointmentTimeRequired');
  }
  // Build appointment data, only including fields that have values
  const appointmentData: any = {
    client_id: appointment.client_id,
  };
  
  if (appointment.clinic_id) {
    appointmentData.clinic_id = appointment.clinic_id;
  }
  
  if (appointment.user_id && appointment.user_id > 0) {
    appointmentData.user_id = appointment.user_id;
  }
  
  if (appointment.date && appointment.date !== '') {
    appointmentData.date = new Date(appointment.date).toISOString().split('T')[0];
  }
  
  if (appointment.time && appointment.time !== '') {
    appointmentData.time = appointment.time;
  }
  
  if (appointment.duration) {
    appointmentData.duration = appointment.duration;
  }
  
  if (appointment.exam_name && appointment.exam_name !== '') {
    appointmentData.exam_name = appointment.exam_name;
  }

  if (appointment.exam_layout_id) {
    appointmentData.exam_layout_id = appointment.exam_layout_id;
  }

  // Only a recorded answer is sent; a new appointment is otherwise unknown.
  for (const field of ['confirmed', 'arrived'] as const) {
    if (typeof appointment[field] === 'boolean') appointmentData[field] = appointment[field];
  }
  
  if (appointment.note && appointment.note !== '') {
    appointmentData.note = appointment.note;
  }
  
  if (appointment.google_calendar_event_id && appointment.google_calendar_event_id !== '') {
    appointmentData.google_calendar_event_id = appointment.google_calendar_event_id;
  }
  return appointmentData;
}

/** The same details as an update, where a field left empty is emptied. */
function appointmentChanges(payload: Record<string, unknown>) {
  const fields = ['user_id', 'date', 'time', 'duration', 'exam_name', 'exam_layout_id', 'note', 'confirmed', 'arrived'];
  return Object.fromEntries(fields.map(field => [field, payload[field] ?? null]));
}

/** Books an appointment. With a request key, a retry after a lost answer never books a second one. Throws when refused. */
export async function bookAppointment(appointment: Omit<Appointment, 'id'>, requestKey?: string): Promise<Appointment> {
  const payload = newAppointmentPayload(appointment);
  return createOnce(async () => expectData(await apiClient.createAppointment(payload, requestKey)),
    async id => expectData(await apiClient.updateAppointment(id, { client_id: payload.client_id, ...appointmentChanges(payload) })));
}

/** Creates a client with their first appointment, together or not at all: a refused time leaves no client file behind. */
export async function bookForNewClient(
  client: Partial<Client>, appointment: Omit<Appointment, 'id' | 'client_id'>, requestKey: string,
): Promise<{ client: Client; appointment: Appointment }> {
  const { client_id: _none, ...details } = newAppointmentPayload({ ...appointment, client_id: 0 });
  return createOnce(async () => expectData(await apiClient.createAppointmentWithClient({ client, appointment: details }, requestKey)),
    async id => {
      const booked = expectData(await apiClient.getAppointment(id)) as Appointment;
      return {
        client: expectData(await apiClient.updateClient(booked.client_id, client)),
        appointment: expectData(await apiClient.updateAppointment(id, appointmentChanges(details))),
      };
    });
}

/** Null when the save failed; `appointmentSaveErrorMessage` then says why. */
export async function createAppointment(appointment: Omit<Appointment, 'id'>, requestKey?: string): Promise<Appointment | null> {
  lastSaveError = null;
  if (!appointment.client_id || appointment.client_id <= 0) return null;
  try {
    return await bookAppointment(appointment, requestKey) || null;
  } catch (error) {
    lastSaveError = error;
    return null;
  }
}

const statusSaves = new Map<number, Promise<unknown>>();
type AppointmentStatus = Pick<Appointment, 'confirmed' | 'arrived'>;
type StatusField = keyof AppointmentStatus;

/**
 * Saves whether the client confirmed or arrived. One appointment's saves go out one after
 * another, so quick taps reach the server in order and the last one wins.
 */
export function saveAppointmentStatus(id: number, status: AppointmentStatus) {
  const next = (statusSaves.get(id) ?? Promise.resolve())
    .catch(() => undefined)
    .then(() => apiClient.updateAppointmentStatus(id, status));
  statusSaves.set(id, next);
  void next.finally(() => {
    if (statusSaves.get(id) === next) statusSaves.delete(id);
  }).catch(() => undefined);
  return next;
}

const pendingStatusFields = new Map<string, { saved: boolean | null; latest: Promise<unknown> }>();

/** Roll back each field to its last confirmed value if its latest queued save fails. */
export async function saveAppointmentStatusField(
  id: number,
  field: StatusField,
  previous: boolean | null,
  value: boolean,
  renderValue: (next: boolean | null) => void,
): Promise<boolean> {
  const key = `${id}:${field}`;
  const request = saveAppointmentStatus(id, { [field]: value });
  const pending = pendingStatusFields.get(key) ?? { saved: previous, latest: request };
  pending.latest = request;
  pendingStatusFields.set(key, pending);
  renderValue(value);
  try {
    const response = await request;
    if (response.error) return false;
    pending.saved = response.data?.[field] ?? value;
    return true;
  } catch {
    return false;
  } finally {
    if (pending.latest === request) {
      pendingStatusFields.delete(key);
      renderValue(pending.saved);
    }
  }
}

const shown = (field: string, value: unknown) => {
  if (value === undefined || value === null) return '';
  // The server may answer with seconds or a midnight time; that is not an edit.
  return field === 'date' ? String(value).slice(0, 10) : field === 'time' ? String(value).slice(0, 5) : String(value);
};

/** What the user changed in an appointment form. Defaults the form filled in when it opened are not an edit. */
export function appointmentFormChanges(opened: Partial<Appointment>, form: Partial<Appointment>): Partial<Appointment> {
  return Object.fromEntries(Object.entries(form)
    .filter(([field, value]) => shown(field, opened[field as keyof Appointment]) !== shown(field, value)));
}

/**
 * Saves only what differs from `base`, the appointment as it was opened, so a change made on another computer stays in
 * place. Returns the stored appointment, or null when the save failed; `appointmentSaveErrorMessage` then says why.
 */
export async function updateAppointment(base: Appointment, changes: Partial<Appointment>): Promise<Appointment | null> {
  lastSaveError = null;
  const id = base.id;
  if (!id) return null;
  try {
    return await saveRecordChanges<Appointment>({
      base,
      draft: { ...base, ...changes },
      fields: Object.keys(changes).filter(field => shown(field, base[field as keyof Appointment]) !== shown(field, changes[field as keyof Appointment])),
      send: async body => expectData(await apiClient.updateAppointment(id, body)),
      load: () => getAppointmentById(id),
    });
  } catch (error) {
    lastSaveError = error;
    return null;
  }
}

export async function deleteAppointment(id: number): Promise<boolean> {
  try {
    const response = await apiClient.deleteAppointment(id);
    if (response.error) {
      console.error('Error deleting appointment:', response.error);
      return false;
    }
    
    return true;
  } catch (error) {
    console.error('Error deleting appointment:', error);
    return false;
  }
} 

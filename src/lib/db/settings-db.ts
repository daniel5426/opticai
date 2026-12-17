import { Settings } from "./schema-interface";
import { apiClient } from '../api-client';
import { expectData, expectRecord } from '../api-error';

/** A failed read throws. Defaults are created only when the server says the clinic has no settings yet. */
export async function getSettings(clinicId?: number): Promise<Settings | null> {
  if (!clinicId) return null;
  const data: any = expectRecord(await apiClient.getSettings(clinicId));
  const stored = (Array.isArray(data) ? data[0] : data) as Settings | undefined;
  if (stored) return stored;
  return expectData(await apiClient.createSettings({
    clinic_id: clinicId,
    clinic_logo_path: '',
    primary_theme_color: '#3f3f46',
    secondary_theme_color: '#f4f4f5',
    work_start_time: '08:00',
    work_end_time: '17:00',
    appointment_duration: 30,
    working_days: 'Sunday,Monday,Tuesday,Wednesday,Thursday',
    break_start_time: '12:00',
    break_end_time: '13:00',
    max_appointments_per_day: 20,
    va_test_distance: 6
  })) ?? null;
}

export async function updateSettings(settings: Settings): Promise<Settings | null> {
  try {
    const response = await apiClient.updateSettings(settings);
    if (response.error) {
      console.error('Error updating settings:', response.error);
      return null;
    }
    return response.data || null;
  } catch (error) {
    console.error('Error updating settings:', error);
    return null;
  }
}

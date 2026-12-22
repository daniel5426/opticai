import type { TFunction } from 'i18next';
import { ApiError } from '@/lib/api-error';
import { fieldConflicts, saveChangedFields } from '@/lib/field-changes';

const IMAGES = new Set(['logo_path', 'clinic_logo_path', 'profile_picture']);

/** Name and value of a settings field (`section.field`) for the question shown when two people changed it. */
export const settingsFieldText = (t: TFunction) => ({
  label: (key: string) => t(`settingsSave.fields.${key}`),
  format: (key: string, value: unknown) =>
    IMAGES.has(key.split('.')[1]) ? t('settingsSave.image')
      : typeof value === 'boolean' ? t(value ? 'settingsSave.on' : 'settingsSave.off')
      : Array.isArray(value) ? value.join(', ') : String(value),
});

/**
 * `saveChangedFields` for a form that stays open. `theirs` holds the other person's values from a conflict: when the
 * user kept only those, nothing was sent (`saved` is undefined) and the form still has to show them.
 */
export async function saveOpenForm<T>(options: Parameters<typeof saveChangedFields<T>>[0]) {
  let theirs: Record<string, unknown> = {};
  const saved = await saveChangedFields<T>({
    ...options,
    send: async changes => {
      try {
        return await options.send(changes);
      } catch (reason) {
        theirs = { ...theirs, ...fieldConflicts(reason) };
        throw reason;
      }
    },
  });
  return { saved, theirs };
}

/** Why a settings, staff, clinic or layout save did not go through, as a translation key. */
export function settingsSaveError(reason: unknown): string {
  if (reason instanceof ApiError) {
    if (reason.outcomeUnknown) return 'saveStatus.unknown';
    if (reason.code === 'field_conflict') return 'saveStatus.conflict';
    if (reason.code === 'field_required') return 'saveStatus.required';
    if (reason.code === 'image_upload_failed') return 'storeLogo.uploadFailed';
    if (reason.code === 'EMAIL_ALREADY_REGISTERED') return 'settingsSave.emailInUse';
  }
  return 'saveStatus.error';
}

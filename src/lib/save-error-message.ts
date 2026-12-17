import i18n from '@/localization/i18n';
import { ApiError } from './api-error';

/** Nothing was sent: the message names the value to correct, or what to do next. */
export class SaveStopped extends Error {
  constructor(readonly messageKey: string) {
    super(messageKey);
  }
}

/**
 * Text that is not a date stays in its field, marked. Saving around it would look as if it was stored.
 * Checks the dialog on top, or the page when none is open.
 */
export function requireValidDates() {
  const dialogs = document.querySelectorAll('[role="dialog"]');
  const form = dialogs[dialogs.length - 1] ?? document;
  if (form.querySelector('[data-slot="date-input"] [aria-invalid="true"]')) throw new SaveStopped('clientRecords.fixDate');
}

/** Why a client, appointment, referral, medical log or family save was refused. `fallback` covers everything else. */
export function saveErrorMessage(reason: unknown, fallback: string): string {
  if (reason instanceof SaveStopped) return i18n.t(reason.messageKey);
  if (!(reason instanceof ApiError)) return fallback;
  if (reason.outcomeUnknown) return i18n.t('saveStatus.unknown');
  if (reason.code === 'field_conflict') return i18n.t('saveStatus.conflict');
  if (reason.code === 'client_merged') return i18n.t('clientRecords.merged');
  if (reason.status === 422 && Array.isArray(reason.detail)) {
    const field = String(reason.detail[0]?.loc?.at(-1));
    const key = `clientRecords.fields.${field}`;
    if (i18n.exists(key)) return i18n.t('clientRecords.invalidField', { field: i18n.t(key) });
  }
  return fallback;
}

/** The file that stayed after a merge, when a save was refused because it named the file that is gone. */
export function mergedIntoClient(reason: unknown): number | null {
  return reason instanceof ApiError && reason.code === 'client_merged'
    ? (reason.detail as { client_id?: number | null }).client_id ?? null : null;
}

import i18n from '@/localization/i18n';
import { apiClient } from './api-client';
import { fieldConflicts, saveChangedFields } from './field-changes';
import { getClientGenderLabel } from './client-details-editor';
import type { AppLocale } from '@/localization/locale';

type Fields = Record<string, any>;

/** Name of a client, appointment, referral, medical log or family field, as shown to the user. */
export const recordFieldLabel = (field: string): string => i18n.t(`clientRecords.fields.${field}`);

/** Display text for a stored value of one of those fields. */
export function recordFieldText(field: string, value: unknown): string {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'boolean') return i18n.t(value ? 'clientRecords.yes' : 'clientRecords.no');
  if (field === 'profile_picture') return i18n.t('clientRecords.picture');
  if (field === 'urgency_level' && i18n.exists(`clientRecords.urgency.${value}`)) return i18n.t(`clientRecords.urgency.${value}`);
  if (field === 'gender') return getClientGenderLabel(String(value), i18n.language as AppLocale);
  const date = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  return date ? `${date[3]}/${date[2]}/${date[1]}` : String(value);
}

/** The conflict question shows names, not ids. Without them it still works. */
async function addNames(names: Map<string, string>, conflict: Fields | null, draft: Fields) {
  try {
    if (conflict && 'family_id' in conflict) {
      for (const id of [conflict.family_id, draft.family_id].filter(Boolean)) {
        const family = (await apiClient.getFamily(id)).data;
        if (family?.name) names.set(`family_id:${id}`, family.name);
      }
    }
    if (conflict && 'user_id' in conflict) {
      for (const user of (await apiClient.getRecordStaff()).data ?? []) names.set(`user_id:${user.id}`, user.full_name || user.username);
    }
  } catch { /* The ids are shown instead. */ }
}

/**
 * Saves the changed fields of a record opened for editing and answers with the record as it is now stored, also when
 * the user kept the values another person saved meanwhile.
 */
export async function saveRecordChanges<T extends object>({ base, draft, fields, send, load, label = recordFieldLabel }: {
  /** The record as it was loaded into the form. */
  base: T;
  draft: Fields;
  fields: readonly string[];
  send: (body: Fields & { base_values: Fields }) => Promise<T>;
  load: () => Promise<T | null | undefined>;
  label?: (field: string) => string;
}): Promise<T> {
  const names = new Map<string, string>();
  let sent = false;
  const saved = await saveChangedFields<T>({
    base,
    draft,
    fields,
    label,
    format: (field, value) => names.get(`${field}:${value}`) ?? recordFieldText(field, value),
    send: async body => {
      sent = true;
      try {
        return await send(body);
      } catch (reason) {
        await addNames(names, fieldConflicts(reason), draft);
        throw reason;
      }
    },
  });
  return saved ?? (sent ? await load() : undefined) ?? base;
}

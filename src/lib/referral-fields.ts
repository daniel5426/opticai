import i18n from '@/localization/i18n';
import { recordFieldLabel, saveRecordChanges } from './client-records';
import { getReferralById, updateReferral } from './db/referral-db';
import type { Referral } from './db/schema-interface';
import { cardName } from './exam-draft-labels';

const COLUMNS = ['date', 'type', 'urgency_level', 'recipient', 'referral_notes', 'prescription_notes'];

/** Where a value lives inside `referral_data`: a measurement on a card, or a card that is one plain value. */
interface Place { card: string; name?: string }

function label(field: string, place: Place | undefined): string {
  if (!place) return recordFieldLabel(field);
  const own = `clientRecords.fields.${place.name ?? place.card}`;
  const name = i18n.exists(own) ? i18n.t(own) : (place.name ?? place.card).replace(/_/g, ' ').toUpperCase();
  return place.name === undefined || place.card === 'clinical-findings' ? name : `${cardName(place.card, i18n.language)} · ${name}`;
}

/**
 * Saves what changed since `loaded` was opened. Each measurement is its own field, so two people filling in different
 * parts of a referral both keep their work.
 */
export async function saveReferral(loaded: Referral, draft: Referral): Promise<Referral> {
  const places = new Map<string, Place>();
  const flat = (referral: Referral) => {
    const values: Record<string, unknown> = { ...referral };
    const put = (path: string, place: Place, value: unknown) => { places.set(path, place); values[path] = value; };
    for (const [card, content] of Object.entries(referral.referral_data ?? {})) {
      if (content && typeof content === 'object' && !Array.isArray(content)) {
        for (const [name, value] of Object.entries(content)) put(`referral_data.${card}.${name}`, { card, name }, value);
      } else put(`referral_data.${card}`, { card }, content);
    }
    return values;
  };
  const base = flat(loaded);
  places.clear();
  const mine = flat(draft);
  return await saveRecordChanges<Record<string, any>>({
    base,
    draft: mine,
    fields: [...COLUMNS, ...places.keys()],
    label: field => label(field, places.get(field)),
    load: () => getReferralById(loaded.id!),
    send: ({ base_values, ...changes }) => {
      const body: Record<string, unknown> = {};
      const data: Record<string, any> = {};
      for (const [field, value] of Object.entries(changes)) {
        const place = places.get(field);
        if (!place) body[field] = value;
        // A cleared measurement is stored as empty text, as printing and published desktops expect.
        else if (place.name === undefined) data[place.card] = value ?? '';
        else data[place.card] = { ...data[place.card], [place.name]: value ?? '' };
      }
      if (Object.keys(data).length) body.referral_data = data;
      return updateReferral(loaded.id!, { ...body, base_values });
    },
  }) as Referral;
}

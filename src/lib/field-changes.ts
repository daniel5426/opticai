import { ApiError } from './api-error';
import { askSaveConflicts } from './save-conflicts';

type Fields = Record<string, any>;

const blank = (value: unknown) => value === undefined || value === '' ? null : value;
const same = (a: unknown, b: unknown) => JSON.stringify(blank(a)) === JSON.stringify(blank(b));

/** The fields the user changed, with the values those fields had when editing began. A cleared field is sent as null. */
export function changedFields(base: Fields, draft: Fields, fields: readonly string[]) {
  const changes: Fields = {};
  const base_values: Fields = {};
  for (const field of fields) {
    if (same(base[field], draft[field])) continue;
    changes[field] = blank(draft[field]);
    base_values[field] = blank(base[field]);
  }
  return Object.keys(changes).length ? { changes, base_values } : null;
}

/** The current server values of the clashing fields, when a save was refused because somebody else changed them. */
export function fieldConflicts(reason: unknown): Fields | null {
  return reason instanceof ApiError && reason.status === 409 && reason.code === 'field_conflict'
    ? (reason.detail as { fields: Fields }).fields : null;
}

interface SaveFieldsOptions<T> {
  /** The record as it was when editing began. */
  base: Fields;
  draft: Fields;
  fields: readonly string[];
  send: (body: Fields & { base_values: Fields }) => Promise<T>;
  label: (field: string) => string;
  /** Display text for a value; plain text is used when omitted. */
  format?: (field: string, value: unknown) => string;
}

/**
 * Saves only what changed. Edits by other people to other fields stay in place. When both changed the same field the
 * user chooses; cancelling keeps the form as it is and rethrows the conflict.
 * Returns undefined when nothing was changed.
 */
export async function saveChangedFields<T>({ base, draft, fields, send, label, format }: SaveFieldsOptions<T>): Promise<T | undefined> {
  const display = (field: string, value: unknown) => blank(value) == null ? '' : format ? format(field, value) : String(value);
  let currentBase = { ...base };
  let currentDraft = { ...draft };
  for (;;) {
    const changed = changedFields(currentBase, currentDraft, fields);
    if (!changed) return undefined;
    try {
      return await send({ ...changed.changes, base_values: changed.base_values });
    } catch (reason) {
      const latest = fieldConflicts(reason);
      if (!latest) throw reason;
      const choices = await askSaveConflicts(Object.keys(latest).map(field => ({ key: field, label: label(field),
        mine: display(field, currentDraft[field]), theirs: display(field, latest[field]) })));
      if (!choices) throw reason;
      currentBase = { ...currentBase, ...latest };
      currentDraft = { ...currentDraft, ...Object.fromEntries(Object.keys(latest)
        .filter(field => choices[field] === 'theirs').map(field => [field, latest[field]])) };
    }
  }
}

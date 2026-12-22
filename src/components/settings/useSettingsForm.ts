import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api-client';
import { getAppearanceStore } from '@/lib/appearance';
import { ApiError, expectData } from '@/lib/api-error';
import { changedFields } from '@/lib/field-changes';
import { saveOpenForm, settingsFieldText, settingsSaveError } from '@/lib/settings-save';
import { useUnsavedChanges } from '@/hooks/shared/useUnsavedChanges';

type Section = 'company' | 'clinic' | 'settings' | 'user';
type Records = Partial<Record<Section, Record<string, any>>>;
type Form = { key: string; base: Records; draft: Records; themeMode: string };

const REQUIRED = new Set(['company.name', 'company.owner_full_name', 'user.full_name']);
const split = (key: string) => key.split('.') as [Section, string];

/** One flat record, with fields named `section.field` as the server names them in a conflict. */
function flatten(records: Records, keys: readonly string[]) {
  return Object.fromEntries(keys.map(key => {
    const [section, field] = split(key);
    const value = records[section]?.[field];
    // An untouched code and an unticked "remove code" are not changes.
    if (field === 'entry_pin') return [key, value?.trim()];
    return [key, field === 'remove_entry_pin' ? value || null : value];
  }));
}

function nest(values: Record<string, unknown>) {
  const records: Records = {};
  for (const [key, value] of Object.entries(values)) {
    const [section, field] = split(key);
    (records[section] ??= {})[field] = value;
  }
  return records;
}

/** The form on top of the stored `saved` records, keeping what was typed since it looked like `before`. */
function adopted(form: Form, saved: Records, before: Records): Form {
  const next = { ...form, base: { ...form.base }, draft: { ...form.draft } };
  for (const [section, record] of Object.entries(saved) as [Section, Record<string, any> | null][]) {
    if (!record) continue;
    const typed = Object.entries(form.draft[section] ?? {}).filter(([field, value]) => value !== before[section]?.[field]);
    next.base[section] = record;
    next.draft[section] = { ...record, ...Object.fromEntries(typed) };
  }
  return next;
}

/**
 * A settings page edits several records behind one Save. The page owns the copies it loaded when it opened, sends only
 * what the user changed, and asks before replacing a value somebody else saved meanwhile.
 * `keys` is a constant list of `section.field`; `load` runs again when `recordKey` changes.
 */
export function useSettingsForm(recordKey: string | null, load: () => Promise<Records>, keys: readonly string[]) {
  const { t } = useTranslation();
  const [form, setForm] = useState<Form>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const loadRef = useRef(load);
  loadRef.current = load;
  const openKey = useRef(recordKey);
  openKey.current = recordKey;

  useEffect(() => {
    setForm(undefined);
    setLoadFailed(false);
    setErrors({});
    if (!recordKey) return;
    let active = true;
    loadRef.current().then(
      base => { if (active) setForm({ key: recordKey, base, draft: base, themeMode: getAppearanceStore().getSnapshot().mode }); },
      () => { if (active) setLoadFailed(true); },
    );
    return () => { active = false; };
  }, [recordKey, attempt]);

  const changed = form ? changedFields(flatten(form.base, keys), flatten(form.draft, keys), keys) : null;
  const serialized = JSON.stringify(changed && nest(changed.changes));
  const guard = useUnsavedChanges({ getSerializedState: () => serialized, isEditing: changed !== null, isNewMode: false });
  // A form without changes always reads as `null`, before and after a save, so one baseline is enough.
  useEffect(() => guard.setBaseline(), []);

  const change = useCallback((section: Section, field: string, value: unknown) => {
    setForm(current => current && { ...current, draft: { ...current.draft, [section]: { ...current.draft[section], [field]: value } } });
    setErrors(current => `${section}.${field}` in current ? { ...current, [`${section}.${field}`]: '' } : current);
  }, []);

  /** Records saved elsewhere on this page, such as the user's own row in the staff list. Unsaved edits stay. */
  const adopt = useCallback((saved: Records) => setForm(current => current && adopted(current, saved, current.base)), []);

  /** The saved records, `{}` when there was nothing to save, or undefined when the save did not go through. */
  const save = async (): Promise<Records | undefined> => {
    if (!form || saving) return undefined;
    const sent = form;
    const base = flatten(sent.base, keys);
    const draft = flatten(sent.draft, keys);
    // The appearance menu applies at once; only a choice made since the page opened is stored with it.
    const themeMode = getAppearanceStore().getSnapshot().mode;
    if (sent.base.user && themeMode !== sent.themeMode) {
      base['user.theme_preference'] = sent.base.user.theme_preference;
      draft['user.theme_preference'] = themeMode;
    }
    const { label, format } = settingsFieldText(t);
    const edited = changedFields(base, draft, keys)?.changes ?? {};
    const missing = Object.keys(edited).filter(key => REQUIRED.has(key) && !edited[key]?.trim());
    if (missing.length) {
      setErrors(Object.fromEntries(missing.map(key => [key, t('settingsSave.requiredField')])));
      toast.error(`${t('saveStatus.required')} ${missing.map(label).join(', ')}`);
      return undefined;
    }
    setSaving(true);
    setErrors({});
    try {
      const { saved: answer, theirs } = await saveOpenForm<Records>({
        base, draft, fields: [...keys, 'user.theme_preference'], label, format,
        send: async ({ base_values, ...changes }) => {
          const before = nest(base_values);
          const payload: Record<string, any> = {};
          for (const [section, values] of Object.entries(nest(changes)) as [Section, Record<string, unknown>][]) {
            payload[`${section}_id`] = sent.base[section]?.id;
            payload[section] = { ...values, base_values: before[section] };
          }
          return expectData(await apiClient.saveAll(payload)) as Records;
        },
      });
      const saved = answer ?? Object.fromEntries(Object.entries(nest(theirs))
        .map(([section, values]) => [section, { ...sent.base[section as Section], ...values }]));
      // Another clinic or user was opened while this was being saved: their form and settings stay as they are.
      if (openKey.current !== sent.key) return {};
      setForm(current => current?.key === sent.key ? { ...adopted(current, saved, sent.draft), themeMode } : current);
      return saved;
    } catch (reason) {
      const message = t(settingsSaveError(reason));
      if (reason instanceof ApiError && reason.code === 'EMAIL_ALREADY_REGISTERED') setErrors({ 'user.email': message });
      toast.error(message);
      return undefined;
    } finally {
      setSaving(false);
    }
  };

  return {
    records: form?.draft, savedSettings: form?.base.settings, loadFailed, retry: () => setAttempt(current => current + 1),
    change, adopt, errors, dirty: changed !== null, saving, save, guard,
  };
}

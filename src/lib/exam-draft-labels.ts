import type { TFunction } from 'i18next';
import { examComponentRegistry } from '@/lib/exam-component-registry';
import type { ExamChanges, ExamClash } from '@/lib/exam-draft';
import type { SaveConflict } from '@/lib/save-conflicts';
import { legacyStaticCopy } from '@/localization/legacy-static-copy';

const copy = legacyStaticCopy as Record<string, { en: string; fr: string }>;

/** The card's name as the layout editor shows it. */
export function cardName(key: string, language: string): string {
  const type = examComponentRegistry.matchExamComponentType?.(key) ?? null;
  const name = (type && examComponentRegistry.get(type)?.name) || key;
  return language.startsWith('he') ? name : copy[name]?.[language.startsWith('fr') ? 'fr' : 'en'] ?? name;
}

const isBlank = (value: unknown) => value == null || value === '';

/** Lens powers as they are written in a prescription: +3.75, -0.50. */
const written = (field: string, value: unknown) => typeof value === 'number' && /(^|_)(sph|cyl|ad|add)(_|$)/.test(field)
  ? `${value > 0 ? '+' : ''}${value.toFixed(2)}` : value;

/** Measurements as text, one line per eye: "R: SPH -1.25, CYL -0.50". A card with a single free text shows just the text. */
export function measurementText(data: Record<string, any> | string | null | undefined): string {
  if (data == null) return '';
  if (typeof data === 'string') return data;
  const entries = Object.entries(data).filter(([field, value]) => value != null && value !== '' && typeof value !== 'object' &&
    !/^(layout_instance_id|source_layout_instance_id|card_instance_id|card_id|tab_index|title|id|schema_version|__.*)$/.test(field));
  if (entries.length === 1 && String(entries[0][1]).length > 12) return String(entries[0][1]);
  const line = (prefix: RegExp) => entries.filter(([field]) => prefix.test(field))
    .map(([field, value]) => `${field.replace(/^[rl]_/, '').replace(/_(?=\d)/g, '').replace(/_/g, ' ').toUpperCase()} ${written(field, value)}`).join(', ');
  return [['R: ', line(/^r_/)], ['L: ', line(/^l_/)], ['', line(/^(?![rl]_)/)]].filter(([, text]) => text).map(([eye, text]) => eye + text).join('\n');
}

export function clashToConflict(clash: ExamClash, t: TFunction, language: string): SaveConflict {
  if (clash.kind === 'field') return { key: clash.id, label: String(t(`saveStatus.examFields.${clash.key}`, { defaultValue: clash.key })),
    mine: String(clash.mine ?? ''), theirs: String(clash.theirs ?? '') };
  const eye = clash.eye && t(clash.eye === 'r' ? 'rightEye' : 'leftEye');
  const text = (value: ExamClash['mine']) => clash.eye ? measurementText(value).replace(/^[RL]: /, '') : measurementText(value);
  return { key: clash.id, label: [cardName(clash.key, language), eye].filter(Boolean).join(' · '),
    mine: clash.kind === 'removed' ? String(t('saveStatus.layoutRemoved')) : text(clash.mine), theirs: text(clash.theirs) };
}

/** What a kept draft contains, one entry per field or card, for the recovery preview. `base` is what it was before. */
export function describeExamChanges(changes: ExamChanges, t: TFunction, language: string): Array<{ label: string; value: string; base: string }> {
  const lines = Object.entries(changes.fields).filter(([field]) => !['client_id', 'clinic_id', 'type'].includes(field))
    .map(([field, { base, mine }]) => ({ label: String(t(`saveStatus.examFields.${field}`, { defaultValue: field })), value: String(mine ?? '—'), base: String(base ?? '') }));
  const seen = new Set<string>();
  const add = (key: string, data: Record<string, any> | null, before: Record<string, any> | null, scope: string | number) => {
    const type = examComponentRegistry.matchExamComponentType(key);
    // A value that was cleared is a change too.
    const cleared = Object.keys(before || {}).filter(field => !isBlank(before![field]) && isBlank(data?.[field])).map(field => [field, '—']);
    const value = measurementText({ ...data, ...Object.fromEntries(cleared) });
    const id = `${scope}:${type}:${value}`;
    if (!type || !value || seen.has(id)) return;
    seen.add(id);
    lines.push({ label: cardName(key, language), value, base: measurementText(before) });
  };
  for (const { key, mine, base, instanceId } of changes.components) add(key, mine, base, instanceId);
  for (const { tab, data } of changes.added) for (const [key, value] of Object.entries(data)) add(key, value, null, tab.id);
  return lines;
}

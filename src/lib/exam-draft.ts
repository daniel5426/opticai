import { hasOpticPlusLayout } from '@/lib/opticplus-cards';
import { examComponentRegistry } from '@/lib/exam-component-registry';
import { CARD_BOOKKEEPING } from '@/lib/exam-field-mappings';
import { ensureLayoutDataForRows, EXAM_DATA_UI_KEY, OLD_REFRACTION_SOURCE } from '@/lib/exam-ui-metadata';
import { IMPORTED_COPY_FLAG } from '@/lib/imported-exam-seed';
import { stableSaveJson, type ExamWorkspacePayload } from '@/lib/exam-workspace';
import type { ConflictChoices } from '@/lib/save-conflicts';
import { isPersistableLayoutTab, isVirtualFullDataTabId, parseLayoutData } from '@/pages/exam-detail/utils';
import type { LayoutTab } from '@/pages/exam-detail/types';

type Data = Record<string, any>;

export interface ExamPage {
  exam: Data;
  instances: Array<{ instance: Data; layout?: Data | null; exam_data?: Data }>;
  save_token?: string;
  [key: string]: any;
}

/** What the open form holds, whichever tab is on screen. New layout tabs have negative ids. */
export interface ExamDraft {
  fields: Data;
  buckets: Record<number | string, Data>;
  tabs: LayoutTab[];
}

/** What the user changed, with the values the form was loaded with. Plain JSON, so it can be kept for recovery. */
export interface ExamChanges {
  fields: Record<string, { base: any; mine: any }>;
  components: Array<{ instanceId: number; layoutId: number | null; layoutName: string; layoutData: string; key: string; base: Data | null; mine: Data | null }>;
  added: Array<{ tab: LayoutTab; data: Data }>;
  removed: Array<{ instanceId: number; base: Data }>;
  order: string[] | null;
}

/** One thing two people changed: an exam field, or one eye of one card. */
export interface ExamClash {
  id: string;
  kind: 'field' | 'card' | 'removed';
  /** Field name, or the card's data key. */
  key: string;
  eye?: 'r' | 'l';
  mine: Data | string | null;
  theirs: Data | string | null;
}

export const EXAM_FIELDS = ['client_id', 'clinic_id', 'user_id', 'exam_date', 'test_name', 'dominant_eye', 'type'] as const;

const blank = (value: unknown) => value === undefined || value === '' ? null : value;
const same = (a: unknown, b: unknown) => stableSaveJson(blank(a)) === stableSaveJson(blank(b));
const layoutDataOf = (row: ExamPage['instances'][number]) => row.layout?.layout_data || row.instance.layout_data || '[]';

const measured = (data: Data | null | undefined) =>
  Object.fromEntries(Object.entries(data || {}).filter(([field, value]) => !CARD_BOOKKEEPING.has(field) && blank(value) !== null));
const sameCard = (a: Data | null | undefined, b: Data | null | undefined) => stableSaveJson(measured(a)) === stableSaveJson(measured(b));

/** An instance's data in the shape the form edits it. */
function formData(row: ExamPage['instances'][number]): Data {
  const normalized = ensureLayoutDataForRows(row.exam_data || {}, parseLayoutData(layoutDataOf(row)).rows, row.instance.id);
  return examComponentRegistry.prepareData(row.instance.id, normalized.examData) as Data;
}

const isLayoutInstance = (row: ExamPage['instances'][number]) => row.instance.layout_id != null || hasOpticPlusLayout(row as any);

const byOrder = (rows: ExamPage['instances']) =>
  [...rows].sort((a, b) => (a.instance.order || 0) - (b.instance.order || 0) || a.instance.id - b.instance.id);

/** Instances whose layout tab the user closed. Imported instances without a tab are never removed. */
function removedInstances(page: ExamPage | undefined, tabs: LayoutTab[]) {
  const open = new Set(tabs.map(tab => Number(tab.id)));
  return (page?.instances || []).filter(row => isLayoutInstance(row) && !open.has(Number(row.instance.id)));
}

function orderedIds(page: ExamPage | undefined, tabs: LayoutTab[], removed: Set<number>) {
  const open = new Set(tabs.map(tab => Number(tab.id)));
  return [...tabs.map(tab => String(tab.id)), ...(page?.instances || []).map(row => Number(row.instance.id))
    .filter(id => !removed.has(id) && !open.has(id)).map(String)];
}

interface SubmissionContext {
  isNew: boolean;
  activeInstanceId: number | null;
}

/** The save request: only the instances and fields that differ from the loaded exam. Returns null when nothing does. */
export function buildExamSubmission(page: ExamPage | undefined, draft: ExamDraft, { isNew, activeInstanceId }: SubmissionContext): ExamWorkspacePayload | null {
  const tabs = draft.tabs.filter(isPersistableLayoutTab);
  const originals = new Map((page?.instances || []).map(row => [Number(row.instance.id), row]));
  const exam: Data = {};
  for (const field of EXAM_FIELDS) {
    const value = draft.fields[field] ?? null;
    if (isNew || stableSaveJson(value) !== stableSaveJson(page?.exam?.[field] ?? null)) exam[field] = value;
  }
  const removed = new Set(removedInstances(page, tabs).map(row => Number(row.instance.id)));
  const instances: ExamWorkspacePayload['instances'] = [];
  for (const id of new Set([...tabs.map(tab => Number(tab.id)), ...Object.keys(draft.buckets).map(Number)])) {
    if (!Number.isFinite(id) || isVirtualFullDataTabId(id) || removed.has(id)) continue;
    const tab = tabs.find(item => Number(item.id) === id);
    const original = originals.get(id);
    if (id > 0 && !original) continue;
    // A new instance exists only as a tab; data left from an earlier load of the page has none.
    if (id < 0 && !tab) continue;
    // A bucket the form never loaded has nothing to say about the stored data.
    if (id > 0 && !draft.buckets[id]) continue;
    const data = examComponentRegistry.prepareData(id, draft.buckets[id] || {}) as Data;
    if (original && stableSaveJson(data) === stableSaveJson(examComponentRegistry.prepareData(id, original.exam_data || {}))
      && (!tab || tab.layout_data === (original.instance.layout_data || original.layout?.layout_data))) continue;
    instances.push({ ...(id > 0 ? { id } : {}), client_key: String(id),
      ...(tab?.layout_id ? { layout_id: tab.layout_id } : {}),
      ...(tab?.layout_data ? { layout_data: tab.layout_data } : {}), exam_data: data });
  }
  const order = orderedIds(page, tabs, removed);
  const orderChanged = stableSaveJson(order) !== stableSaveJson(byOrder(page?.instances || []).map(row => String(row.instance.id)));
  if (!isNew && !Object.keys(exam).length && !instances.length && !removed.size && !orderChanged) return null;
  const active = activeInstanceId != null && !isVirtualFullDataTabId(activeInstanceId) && order.includes(String(activeInstanceId));
  return {
    exam, instances, removed_instance_ids: [...removed],
    ...(page?.save_token ? { save_token: page.save_token } : {}),
    ...(isNew || orderChanged ? { instance_order: order } : {}),
    ...(active ? { active_client_key: String(activeInstanceId) } : {}),
  };
}

/**
 * When the stored exam already contains everything a request asked for, the request was carried out and only its reply
 * was lost. Returns the ids given to new tabs, or null when it was not carried out.
 */
export function submissionStored(latest: ExamPage, payload: ExamWorkspacePayload): Record<string, number> | null {
  const rows = new Map(latest.instances.map(row => [Number(row.instance.id), row]));
  const keys: Record<string, number> = Object.fromEntries([...rows.keys()].map(id => [String(id), id]));
  for (const [field, value] of Object.entries(payload.exam)) if (!same(latest.exam[field], value)) return null;
  if (payload.removed_instance_ids.some(id => rows.has(id))) return null;
  const claimed = new Set(payload.instances.map(item => item.id).filter(Boolean));
  const holds = (row: ExamPage['instances'][number], data: Data) =>
    stableSaveJson(examComponentRegistry.prepareData(row.instance.id, row.exam_data || {})) ===
    stableSaveJson(examComponentRegistry.prepareData(row.instance.id, data));
  for (const item of payload.instances) {
    const row = item.id ? rows.get(item.id)
      : latest.instances.find(candidate => !claimed.has(candidate.instance.id) && candidate.instance.layout_id === item.layout_id && holds(candidate, item.exam_data));
    if (!row || !holds(row, item.exam_data)) return null;
    claimed.add(row.instance.id);
    keys[item.client_key] = row.instance.id;
  }
  if (payload.instance_order && !same(byOrder(latest.instances).map(row => row.instance.id), payload.instance_order.map(key => keys[key]))) return null;
  return keys;
}

export function diffExamDraft(page: ExamPage | undefined, draft: ExamDraft): ExamChanges {
  const tabs = draft.tabs.filter(isPersistableLayoutTab);
  const changes: ExamChanges = { fields: {}, components: [], added: [], removed: [], order: null };
  for (const field of EXAM_FIELDS) {
    const base = page?.exam?.[field] ?? null;
    if (!same(base, draft.fields[field])) changes.fields[field] = { base, mine: blank(draft.fields[field]) };
  }
  const removed = removedInstances(page, tabs);
  const removedIds = new Set(removed.map(row => Number(row.instance.id)));
  changes.removed = removed.map(row => ({ instanceId: Number(row.instance.id), base: formData(row) }));
  for (const row of page?.instances || []) {
    const instanceId = Number(row.instance.id);
    const bucket = draft.buckets[instanceId];
    if (!bucket || removedIds.has(instanceId)) continue;
    const base = formData(row);
    const mine = examComponentRegistry.prepareData(instanceId, bucket) as Data;
    for (const key of new Set([...Object.keys(base), ...Object.keys(mine)])) {
      if (mine[key]?.[IMPORTED_COPY_FLAG] || (key === EXAM_DATA_UI_KEY ? same(base[key], mine[key]) : sameCard(base[key], mine[key]))) continue;
      changes.components.push({ instanceId, layoutId: row.instance.layout_id ?? null, layoutName: row.layout?.name || '',
        layoutData: layoutDataOf(row), key, base: base[key] ?? null, mine: mine[key] ?? null });
    }
  }
  changes.added = tabs.filter(tab => Number(tab.id) < 0).map(tab => ({ tab, data: draft.buckets[tab.id] || {} }));
  const order = orderedIds(page, tabs, removedIds);
  const untouched = byOrder(page?.instances || []).map(row => String(row.instance.id)).filter(id => !removedIds.has(Number(id)));
  if (stableSaveJson(order.filter(id => Number(id) > 0)) !== stableSaveJson(untouched)) changes.order = order;
  return changes;
}

export const hasExamChanges = (changes: ExamChanges) => Boolean(Object.keys(changes.fields).length || changes.components.length
  || changes.added.length || changes.removed.length || changes.order);

/** A draft in the shape of a loaded exam, so the page can open it the way it opens any exam. */
export function draftAsPage(page: ExamPage | undefined, draft: ExamDraft, activeInstanceId?: number | null): ExamPage {
  const rows = new Map((page?.instances || []).map(row => [Number(row.instance.id), row]));
  const open = new Set(draft.tabs.map(tab => Number(tab.id)));
  const instances: ExamPage['instances'] = draft.tabs.map((tab, order) => {
    const row = rows.get(Number(tab.id));
    return { ...row, instance: { ...row?.instance, id: tab.id, layout_id: tab.layout_id, layout_data: row?.instance.layout_data ?? tab.layout_data, order },
      layout: row?.layout ?? { id: tab.layout_id, name: tab.name, layout_data: tab.layout_data }, exam_data: draft.buckets[tab.id] ?? row?.exam_data ?? {} };
  });
  for (const row of page?.instances || []) {
    if (!isLayoutInstance(row) && !open.has(Number(row.instance.id))) instances.push({ ...row, exam_data: draft.buckets[row.instance.id] ?? row.exam_data });
  }
  return { ...page, exam: { ...page?.exam, ...draft.fields }, instances,
    chosen_active_instance_id: activeInstanceId ?? page?.chosen_active_instance_id ?? draft.tabs[0]?.id };
}

const eyeOf = (field: string) => /^[rl]_/.test(field) ? field[0] as 'r' | 'l' : undefined;

/**
 * A card is kept under its type and under its own name. Both copies are one card to the user, so they share one
 * question. Older exams do not store the card's id; there the copies are recognised by holding the same values.
 */
function cardId({ key, base, mine }: ExamChanges['components'][number], changed: ExamChanges['components']) {
  const own = (mine || base)?.card_instance_id;
  return (changed.find(other => own && other.key === `${key}-${own}`) ?? changed.find(other => other.key !== key &&
    other.key.startsWith(`${key}-`) && examComponentRegistry.matchExamComponentType(other.key) === key && sameCard(other.mine, mine)))?.key ?? key;
}

/** Tab names and order inside cards: each card keeps the newest edit, and never needs a question. */
function mergeUi(base: Data | null, mine: Data | null, theirs: Data | undefined): Data {
  const result: Data = { ...theirs, tabsByCard: { ...theirs?.tabsByCard } };
  for (const [card, tabs] of Object.entries(mine?.tabsByCard || {})) if (!same(base?.tabsByCard?.[card], tabs)) result.tabsByCard[card] = tabs;
  return result;
}

/**
 * Puts the user's changes on top of the latest stored exam. One eye of one card is never mixed from two people: when
 * both changed it, it is returned as a clash and keeps the user's values unless `choices` says otherwise.
 */
export function mergeExamChanges(latest: ExamPage | undefined, changes: ExamChanges, choices: ConflictChoices = {}): { draft: ExamDraft; clashes: ExamClash[] } {
  const clashes = new Map<string, ExamClash>();
  const clash = (item: ExamClash) => { if (!clashes.has(item.id)) clashes.set(item.id, item); return choices[item.id] === 'theirs'; };
  const fields: Data = {};
  for (const field of EXAM_FIELDS) fields[field] = latest?.exam?.[field] ?? null;
  for (const [field, { base, mine }] of Object.entries(changes.fields)) {
    const theirs = fields[field];
    if (!same(theirs, base) && !same(theirs, mine) &&
      clash({ id: `field:${field}`, kind: 'field', key: field, mine, theirs })) continue;
    fields[field] = mine;
  }

  const rows = byOrder(latest?.instances || []);
  const removed = new Set<number>();
  for (const { instanceId, base } of changes.removed) {
    const row = rows.find(item => Number(item.instance.id) === instanceId);
    if (!row) continue;
    const theirs = formData(row);
    const changed = [...new Set([...Object.keys(base), ...Object.keys(theirs)])].filter(key => key !== EXAM_DATA_UI_KEY && !sameCard(base[key], theirs[key]));
    if (changed.length && clash({ id: `removed:${instanceId}`, kind: 'removed', key: changed[0], mine: null, theirs: measured(theirs[changed[0]]) })) continue;
    removed.add(instanceId);
  }

  const buckets: ExamDraft['buckets'] = {};
  for (const row of rows) if (!removed.has(Number(row.instance.id))) buckets[row.instance.id] = formData(row);
  const restored = new Map<number, LayoutTab>();
  for (const change of changes.components) {
    const { instanceId, key, base, mine, layoutId, layoutName, layoutData } = change;
    let bucket = buckets[instanceId];
    if (!bucket) {
      // The other person closed this layout; the values typed into it stay, in a new tab.
      if (layoutId == null && layoutData === '[]') continue;
      const tabId = restored.get(instanceId)?.id ?? -Date.now() - 1000 - restored.size;
      restored.set(instanceId, { id: tabId, layout_id: layoutId, name: layoutName, layout_data: layoutData, isActive: false });
      bucket = buckets[tabId] ||= {};
    }
    const theirs: Data | undefined = bucket[key];
    if (key === EXAM_DATA_UI_KEY) { bucket[key] = mergeUi(base, mine, theirs); continue; }
    const id = `card:${instanceId}:${cardId(change, changes.components.filter(other => other.instanceId === instanceId))}`;
    if (!mine) {
      if (theirs && !sameCard(theirs, base) && clash({ id, kind: 'card', key, mine: null, theirs: measured(theirs) })) continue;
      delete bucket[key];
      continue;
    }
    const result: Data = { ...mine, ...theirs };
    const names = [...new Set([...Object.keys(base || {}), ...Object.keys(mine), ...Object.keys(theirs || {})])].filter(name => !CARD_BOOKKEEPING.has(name));
    const groups = new Map<string, string[]>();
    for (const name of names) { const group = eyeOf(name) ?? name; groups.set(group, [...(groups.get(group) || []), name]); }
    for (const [group, members] of groups) {
      if (members.every(name => same(base?.[name], mine[name]))) {
        for (const name of members) if (theirs && blank(theirs[name]) === null) delete result[name];
        continue;
      }
      const pick = (data: Data | null | undefined) => Object.fromEntries(members.map(name => [name, data?.[name]]).filter(([, value]) => blank(value) !== null));
      const contested = members.some(name => !same(base?.[name], theirs?.[name])) && !same(pick(theirs), pick(mine));
      if (contested && clash({ id: `${id}:${group}`, kind: 'card', key, eye: eyeOf(members[0]), mine: pick(mine), theirs: pick(theirs) })) continue;
      for (const name of members) if (blank(mine[name]) === null) delete result[name]; else result[name] = mine[name];
    }
    // It says which prescription the values came from and stops counting once they differ, so the user's own can stay.
    if (mine[OLD_REFRACTION_SOURCE]) result[OLD_REFRACTION_SOURCE] = mine[OLD_REFRACTION_SOURCE];
    bucket[key] = result;
  }

  const tabs: LayoutTab[] = rows.filter(row => isLayoutInstance(row) && !removed.has(Number(row.instance.id))).map(row => ({
    id: row.instance.id, layout_id: row.instance.layout_id, name: row.layout?.name || '', layout_data: layoutDataOf(row),
    isActive: false, instance_layout: hasOpticPlusLayout(row as any) }));
  tabs.push(...restored.values());
  for (const { tab, data } of changes.added) { tabs.push({ ...tab, isActive: false }); buckets[tab.id] = data; }
  if (changes.order) {
    const position = new Map(changes.order.map((id, index) => [id, index]));
    const rank = (tab: LayoutTab) => position.get(String(tab.id)) ?? changes.order!.length;
    tabs.sort((a, b) => rank(a) - rank(b));
  }
  return { draft: { fields, buckets, tabs }, clashes: [...clashes.values()] };
}

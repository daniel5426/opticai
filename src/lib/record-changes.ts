import type { QueryClient, QueryKey } from '@tanstack/react-query';

export const RECORDS_CHANGED = 'prysm:client-records-changed';
/** An exam layout, or a clinic's own appointment type or exam name, was added, changed or deleted. */
export const EXAM_TYPES_CHANGED = 'prysm:exam-types-changed';
const changesExamTypes = (endpoint: string) =>
  endpoint.startsWith('/lookups/appointment-exam-types') || endpoint.startsWith('/lookups/exam-names') || (endpoint.startsWith('/exam-layouts') && !endpoint.includes('/instances'));
export type RecordFamily = 'clients' | 'exams' | 'orders' | 'medical-logs' | 'referrals' | 'appointments' | 'files' | 'trash';
export interface RecordChange {
  family: RecordFamily; ids: number[]; clientIds: number[];
  /** A merge moved records between these clients, so every section of both files is out of date. */
  merged?: boolean;
}
const families: Record<string, RecordFamily> = { clients: 'clients', families: 'clients', exams: 'exams',
  'unified-exam-data': 'exams', 'exam-layouts': 'exams', orders: 'orders', 'contact-lens-orders': 'orders',
  'order-groups': 'orders', 'medical-logs': 'medical-logs', referrals: 'referrals', appointments: 'appointments', files: 'files', trash: 'trash' };
const pending = new Map<RecordFamily, RecordChange>();
let timer: ReturnType<typeof setTimeout> | undefined;

export function notifyRecordWrite(endpoint: string, options: RequestInit, data: any) {
  if (typeof window === 'undefined' || !options.method || options.method.toUpperCase() === 'GET' || endpoint.includes('recent-visit')) return;
  if (changesExamTypes(endpoint)) window.dispatchEvent(new Event(EXAM_TYPES_CHANGED));
  const root = endpoint.split('/')[1];
  const family = families[root];
  if (!family) return;
  // Template edits are not patient writes. Instance routes still refresh exam views.
  if (root === 'exam-layouts' && !endpoint.includes('/instances')) return;
  // Looking for an existing file is a POST that changes nothing.
  if (endpoint.startsWith('/clients/duplicates')) return;
  let body: any = {};
  try { if (typeof options.body === 'string') body = JSON.parse(options.body); } catch { /* Non-JSON write. */ }
  const value = data?.group || data || {};
  const merged = endpoint.startsWith('/clients/merge');
  const ids = [value.id, value.exam?.id, ...(root === 'unified-exam-data' ? [] : [Number(endpoint.split('/')[2])])].filter(id => Number.isFinite(id) && id > 0);
  const clientIds = [value.client_id, value.exam?.client_id, value.payer_client_id, body.client_id, body.exam?.client_id,
    ...(merged ? [body.canonical_client_id, ...(body.duplicate_client_ids || [])] : []), ...(value.clients || []).map((client: any) => client.id), ...(value.entries || []).map((entry: any) => entry.order?.client_id),
    ...(body.entries || []).map((entry: any) => entry.order?.client_id), ...(root === 'clients' ? ids : [])]
    .filter(id => Number.isFinite(id) && id > 0);
  const previous = pending.get(family);
  pending.set(family, { family, ...((merged || previous?.merged) && { merged: true }), ids: [...new Set([...(previous?.ids || []), ...ids])],
    clientIds: [...new Set([...(previous?.clientIds || []), ...clientIds])] });
  if (timer === undefined) timer = setTimeout(() => {
    const changes = [...pending.values()]; pending.clear(); timer = undefined;
    for (const change of changes) window.dispatchEvent(new CustomEvent<RecordChange>(RECORDS_CHANGED, { detail: change }));
  }, 0);
}

export function affectsFamily(event: Event, family: RecordFamily) {
  const detail = (event as CustomEvent<RecordChange>).detail;
  // Old import/restore notifications have no detail; keep their refresh behavior.
  return !detail || detail.merged || detail.family === family || detail.family === 'trash' || (family === 'clients' && detail.family !== 'files');
}

export function affectedQuery(key: QueryKey, change: RecordChange, companyId?: number) {
  const root = String(key[0]);
  if (root === 'client') {
    if (companyId && typeof key[2] === 'number' && key[2] !== companyId) return false;
    if (change.clientIds.length && !change.clientIds.includes(Number(key[1]))) return false;
    const section = key.slice(2).find(part => typeof part === 'string');
    if (change.family === 'trash' || change.merged) return true;
    if (change.family === 'clients') return !section;
    if (!section) return false;
    return change.family === 'orders' ? ['orders', 'orders-context'].includes(String(section))
      : change.family === 'exams' ? ['exams', 'exam-dates', 'orders-context'].includes(String(section))
      : section === change.family;
  }
  if (change.family === 'trash' || change.merged) return ['clients', 'orders', 'order-groups', 'exams', 'exam-page-data', 'referrals', 'appointments', 'files', 'trash'].includes(root);
  if (root === 'exam-page-data') return change.family === 'exams' && (!change.ids.length || change.ids.includes(Number(key[1])));
  if (change.family === 'orders') {
    if (root === 'order-groups' && companyId && typeof key[1] === 'number' && key[1] !== companyId) return false;
    return ['orders', 'order-groups', 'order-group-count', 'inventory', 'inventory-allocations'].includes(root);
  }
  return root === change.family || (root === 'clients' && change.family !== 'files');
}

/** The lookup lists that also show the names of the exam layouts. */
export const LAYOUT_NAME_TABLES = ['appointmentExamType', 'examName'];

/** Every list of appointment types and exam names is read again, so none is left behind. */
export function invalidateExamTypeQueries(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: ['exam-layouts'] });
  void queryClient.invalidateQueries({ predicate: query => query.queryKey[0] === 'lookup' && LAYOUT_NAME_TABLES.includes(String(query.queryKey[2])) });
}

export function invalidateRecordQueries(queryClient: QueryClient, event: Event, companyId?: number) {
  const change = (event as CustomEvent<RecordChange>).detail;
  if (!change) {
    void queryClient.invalidateQueries({ predicate: query => ['client', 'clients', 'orders', 'order-groups', 'exams', 'exam-page-data', 'referrals', 'appointments', 'files', 'trash'].includes(String(query.queryKey[0])) });
    return;
  }
  void queryClient.invalidateQueries({ predicate: query => affectedQuery(query.queryKey, change, companyId) });
}

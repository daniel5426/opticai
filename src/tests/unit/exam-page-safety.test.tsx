import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from '@tanstack/react-router';

// A server with the real save rules: one token per stored version, a repeated request key returns the first exam.
const api = vi.hoisted(() => ({ exams: {} as Record<number, any>, keys: {} as Record<string, number>, saves: [] as any[], version: 0,
  loads: [] as number[], failLoads: false, reply: 'ok' as 'ok' | 'lost' | 'offline' | 'refused', hold: null as null | Promise<void>, holdLoad: null as null | Promise<void>, props: null as any, layoutMenu: null as any, layouts: [] as any[], contactOrders: [] as any[], orders: [] as any[], history: [] as any[], failHistory: false }));

vi.mock('@/lib/api-client', () => {
  const answer = (exam: any, extra: object) => ({ data: structuredClone({ exam: exam.exam, instances: exam.instances, save_token: exam.save_token, ...extra }) });
  const calls: any = {
    getExamPageData: async (id: number) => {
      api.loads.push(id);
      if (api.failLoads) return { error: 'HTTP 500', status: 500 };
      const exam = api.exams[id] && structuredClone({ ...api.exams[id], available_layouts: api.layouts });
      await api.holdLoad;
      return exam ? { data: exam } : { error: 'not found', status: 404 };
    },
    saveExamWorkspace: async (id: number | undefined, request: any, key: string) => {
      const payload = structuredClone(request);
      api.saves.push({ id, payload, key });
      await api.hold;
      if (api.reply === 'offline') return { error: 'Failed to fetch', outcomeUnknown: true };
      if (api.reply === 'refused') return { error: 'invalid', status: 422 };
      let examId = id ?? api.keys[key];
      const repeated = id == null && examId != null;
      if (id == null && !repeated) {
        examId = 100 + Object.keys(api.keys).length;
        api.keys[key] = examId;
        api.exams[examId] = { exam: { id: examId }, instances: [], save_token: '' };
      }
      const stored = api.exams[examId!];
      if (id != null && payload.save_token !== stored.save_token) return { error: 'exam_save_conflict', status: 409 };
      const keys: Record<string, number> = {};
      if (!repeated) {
        Object.assign(stored.exam, payload.exam);
        stored.instances = stored.instances.filter((row: any) => !payload.removed_instance_ids.includes(row.instance.id));
        for (const item of payload.instances) {
          const instanceId = item.id ?? examId! * 10 + stored.instances.length;
          keys[item.client_key] = instanceId;
          const row = stored.instances.find((candidate: any) => candidate.instance.id === instanceId);
          if (row) row.exam_data = item.exam_data;
          else stored.instances.push({ instance: { id: instanceId, layout_id: item.layout_id, layout_data: item.layout_data, order: stored.instances.length, is_active: true },
            layout: { id: item.layout_id, name: 'Layout', layout_data: item.layout_data }, exam_data: item.exam_data });
        }
        stored.save_token = `v${++api.version}`.padEnd(64, '0');
      } else stored.instances.forEach((row: any, index: number) => { if (payload.instances[index]) keys[payload.instances[index].client_key] = row.instance.id; });
      if (api.reply === 'lost') return { error: 'Failed to fetch', outcomeUnknown: true };
      return answer(stored, { removed_instance_ids: payload.removed_instance_ids, client_keys: keys });
    },
    getOrdersByClient: async () => ({ data: api.orders }),
    getExamsByClient: async () => api.failHistory ? { error: 'HTTP 500', status: 500 } : { data: api.history },
    getContactLensOrdersByClient: async () => ({ data: api.contactOrders }),
    getExamLayouts: async () => ({ data: api.layouts }),
    getExamLayout: async (id: number) => ({ data: api.layouts.find(layout => layout.id === id) }),
  };
  return { apiClient: new Proxy(calls, { get: (target, name: string) => target[name] ?? (async () => ({ data: [] })) }) };
});
const user = vi.hoisted(() => ({ currentUser: { id: 1, role_level: 4 }, currentClinic: { id: 3 } }));
vi.mock('@/contexts/UserContext', () => ({ useUser: () => user }));
vi.mock('@/contexts/ClientSidebarContext', () => ({ useClientSidebar: () => ({ currentClient: { id: 2 }, setActiveTab: () => {} }) }));
vi.mock('@/components/site-header', () => ({ SiteHeader: () => null }));
vi.mock('@/layouts/ClientSpaceLayout', () => ({ ClientSpaceLayout: ({ children }: any) => <div>{children}</div> }));
vi.mock('@/components/exam/ExamOrderMenu', () => ({ ExamOrderMenu: () => null }));
vi.mock('@/components/exam/LayoutSelectorDropdown', () => ({ LayoutSelectorDropdown: (props: any) => { api.layoutMenu = props; return null; } }));
vi.mock('@/components/exam/ExamLayoutRenderer', () => ({ ExamLayoutRenderer: (props: any) => {
  api.props = props;
  return <output data-testid="cards">{['objective-o1', 'notes-n1'].map(key => JSON.stringify(measured(props.examFormData[key]))).join('')}</output>;
} }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }) }));
import { toast } from 'sonner';
import { NavigationGuardProvider } from '@/contexts/NavigationGuardContext';
import { createDesktopHistory } from '@/lib/desktop-history';
import { SaveConflictHost } from '@/components/SaveConflictHost';
import ExamDetailPage from '@/pages/ExamDetailPage';
import { fullExamsList } from '@/lib/exam-field-mappings';
import { copyToClipboard } from '@/lib/exam-clipboard';

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
const measured = (data: any) => Object.fromEntries(Object.entries(data || {}).filter(([key, value]) => value !== '' && value != null && !/_id$|^title$/.test(key)));
const MINUTE = 60_000;
const layoutData = JSON.stringify({ version: 2, grid: { columns: 24 }, items: [{ id: 'o1', type: 'objective', x: 0, y: 0, w: 12 }, { id: 'n1', type: 'notes', x: 0, y: 1, w: 12 }] });
const stored = (id: number, clientId: number, data: any) => ({ save_token: `start${id}`.padEnd(64, '0'),
  exam: { id, client_id: clientId, clinic_id: 3, user_id: 1, exam_date: '2026-01-05', test_name: 'Layout', dominant_eye: 'R', type: 'exam' },
  instances: [{ instance: { id: id * 10, layout_id: 5, layout_data: layoutData, order: 0, is_active: true }, layout: { id: 5, name: 'Layout', layout_data: layoutData },
    exam_data: { 'objective-o1': { card_instance_id: 'o1', layout_instance_id: id * 10, ...data }, 'notes-n1': { card_instance_id: 'n1', layout_instance_id: id * 10, note: '' } } }] });
const serverCard = (id: number, key = 'objective-o1') => measured(api.exams[id].instances[0].exam_data[key]);
/** Another computer stores a change through its own, separately loaded form. */
const otherComputer = (id: number, key: string, data: any) => {
  const exam = api.exams[id];
  exam.instances[0].exam_data[key] = { ...exam.instances[0].exam_data[key], ...data };
  exam.save_token = `other${++api.version}`.padEnd(64, '0');
};

/** The desktop app's store, which outlives the page. */
const kept = new Map<string, { info: any; data: string }>();
const recovery = { available: async () => true, save: async (info: any, data: string) => { kept.set(info.id, { info, data }); return true; },
  list: async (clinicId: number) => [...kept.values()].map(item => item.info).filter(info => info.clinicId === clinicId).sort((a, b) => b.savedAt - a.savedAt),
  read: async (_clinicId: number, id: string) => kept.get(id) ?? null, remove: async (_clinicId: number, id: string) => kept.delete(id) };
/** The window is gone without a question: a crash, a power cut, a killed process. */
const crash = async () => { cleanup(); await wait(1_000); };

let router: any;
const wait = (ms = 60) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function open(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 5 * MINUTE, gcTime: 30 * MINUTE, retry: false } } });
  const root = createRootRoute({ component: () => <NavigationGuardProvider><Outlet /><SaveConflictHost /></NavigationGuardProvider> });
  router = createRouter({ history: createDesktopHistory([path]), routeTree: root.addChildren([
    createRoute({ getParentRoute: () => root, path: '/clients/$clientId', component: () => <p>client page</p> }),
    createRoute({ getParentRoute: () => root, path: '/clients/$clientId/exams/$examId', component: ExamDetailPage as any })]) });
  render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
  await wait(300);
}
const go = async (path: string) => { await act(async () => { void router.navigate({ to: path.split('?')[0], search: path.includes('?') ? { layoutId: '5' } : {} }); }); await wait(300); };
const path = () => router.state.location.pathname;
const press = async (name: RegExp, all = screen.getAllByRole('button')) => {
  const button = all.find(item => name.test(`${item.getAttribute('aria-label') || ''} ${item.textContent}`));
  if (!button) throw new Error(`No button ${name}: ${all.map(item => item.getAttribute('aria-label') || item.textContent).join(' | ')}`);
  await act(async () => { fireEvent.click(button); }); await wait();
};
const edit = () => press(/עריכת בדיקה/);
const save = () => press(/שמירת בדיקה|שמור בדיקה|שמור/);
const change = async (key: string, field: string, value: string) => { fireEvent.keyDown(document.body, { key: value }); await act(async () => { api.props.detailProps.fieldHandlers[key](field, value); }); await wait(); };
const shown = () => screen.getByTestId('cards').textContent;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-17T09:00:00'));
  Object.assign(api, { exams: { 7: stored(7, 2, { r_sph: '-1.00', l_sph: '-1.50' }), 8: stored(8, 2, { r_sph: '-8.00' }), 9: stored(9, 4, { r_sph: '-9.00' }) },
    keys: {}, saves: [], loads: [], version: 0, failLoads: false, reply: 'ok', hold: null, holdLoad: null, contactOrders: [], orders: [], history: [], failHistory: false, props: null, layouts: [{ id: 5, name: 'Layout', layout_data: layoutData, is_group: false, children: [] }] });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); kept.clear(); delete (window as any).electronAPI; });

describe('an exam left open', () => {
  it.each([31, 8 * 60])('saves after %s minutes, again and again', async minutes => {
    await open('/clients/2/exams/7'); await edit();
    await wait(minutes * MINUTE);
    await change('objective-o1', 'r_sph', '-2.00'); await save();
    expect(serverCard(7)).toMatchObject({ r_sph: '-2.00', l_sph: '-1.50' });
    await wait(minutes * MINUTE);
    await change('notes-n1', 'note', 'Second'); await save();
    expect(serverCard(7, 'notes-n1')).toEqual({ note: 'Second' });
    expect(serverCard(7)).toMatchObject({ r_sph: '-2.00' });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('saves a new exam that stayed open for hours, then keeps saving it', async () => {
    await open('/clients/2/exams/new?layoutId=5');
    await change('objective-o1', 'r_sph', '+1.00');
    await wait(3 * 60 * MINUTE); await save();
    expect(path()).toBe('/clients/2/exams/100');
    await wait(45 * MINUTE);
    await change('objective-o1', 'r_sph', '+1.25'); await save();
    expect(serverCard(100)).toMatchObject({ r_sph: '+1.25' });
    expect(Object.keys(api.keys)).toHaveLength(1);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('saves when reopened just before its cached copy expires', async () => {
    await open('/clients/2/exams/7');
    await go('/clients/2'); await wait(28 * MINUTE);
    await go('/clients/2/exams/7'); await edit(); await wait(3 * MINUTE);
    await change('objective-o1', 'r_sph', '-2.25'); await save();
    expect(serverCard(7)).toMatchObject({ r_sph: '-2.25' });
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe('two computers', () => {
  it('shows the newest stored exam when it is reopened', async () => {
    await open('/clients/2/exams/7'); await go('/clients/2');
    otherComputer(7, 'objective-o1', { r_sph: '-5.00' });
    await wait(2 * MINUTE);
    await go('/clients/2/exams/7');
    expect(shown()).toContain('-5.00');
    await edit(); await change('objective-o1', 'l_sph', '-5.50'); await save();
    expect(serverCard(7)).toEqual({ r_sph: '-5.00', l_sph: '-5.50' });
  });

  it('does not go back to the older exam when the check for a newer one answers after a save', async () => {
    await open('/clients/2/exams/7'); await go('/clients/2'); await wait(2 * MINUTE);
    let finish!: () => void;
    api.holdLoad = new Promise(resolve => { finish = resolve; });
    await go('/clients/2/exams/7');
    await edit(); await change('objective-o1', 'r_sph', '-4.00');
    api.holdLoad = null; await save();
    await act(async () => finish()); await wait(500);
    expect(serverCard(7)).toMatchObject({ r_sph: '-4.00' });
    expect(shown()).toContain('-4.00');
  });

  it('stores both changes when they touch different cards', async () => {
    await open('/clients/2/exams/7'); await edit();
    otherComputer(7, 'notes-n1', { note: 'Written by the other computer' });
    await change('objective-o1', 'r_sph', '-3.00'); await save();
    expect(serverCard(7)).toMatchObject({ r_sph: '-3.00' });
    expect(serverCard(7, 'notes-n1')).toEqual({ note: 'Written by the other computer' });
    expect(shown()).toContain('Written by the other computer');
    expect(shown()).toContain('-3.00');
    expect(screen.queryByRole('radio')).toBeNull();
    await change('objective-o1', 'r_sph', '-3.25'); await save();
    expect(serverCard(7)).toMatchObject({ r_sph: '-3.25' });
    expect(serverCard(7, 'notes-n1')).toEqual({ note: 'Written by the other computer' });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each([['mine', '-3.00'], ['theirs', '-9.00']])('asks when the same eye differs and stores "%s"', async (choice, expected) => {
    await open('/clients/2/exams/7'); await edit();
    otherComputer(7, 'objective-o1', { r_sph: '-9.00', l_sph: '-9.50' });
    await change('objective-o1', 'r_sph', '-3.00'); await save();
    expect(api.saves).toHaveLength(1);
    expect(serverCard(7)).toEqual({ r_sph: '-9.00', l_sph: '-9.50' });
    const options = screen.getAllByRole('radio');
    expect(options).toHaveLength(2);
    await act(async () => { fireEvent.click(options[choice === 'mine' ? 0 : 1]); });
    await press(/שמירת הבחירה/); await wait(300);
    expect(serverCard(7)).toEqual({ r_sph: expected, l_sph: '-9.50' });
    expect(shown()).toContain(expected);
  });

  it('asks once about a card whose stored data does not carry its id', async () => {
    for (const card of Object.values<any>(api.exams[7].instances[0].exam_data)) delete card.card_instance_id;
    await open('/clients/2/exams/7'); await edit();
    otherComputer(7, 'objective-o1', { r_sph: '-9.00' });
    await change('objective-o1', 'r_sph', '-3.00'); await save();
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    await act(async () => { fireEvent.click(screen.getAllByRole('radio')[1]); });
    await press(/שמירת הבחירה/); await wait(300);
    expect(serverCard(7)).toMatchObject({ r_sph: '-9.00' });
    expect(shown()).toContain('-9.00');
    expect(shown()).not.toContain('-3.00');
  });

  it('keeps the typed value when the question is closed', async () => {
    await open('/clients/2/exams/7'); await edit();
    otherComputer(7, 'objective-o1', { r_sph: '-9.00' });
    await change('objective-o1', 'r_sph', '-3.00'); await save();
    await press(/חזרה לעריכה/);
    expect(shown()).toContain('-3.00');
    expect(serverCard(7)).toMatchObject({ r_sph: '-9.00' });
  });
});

describe('one form per exam', () => {
  it('starts a new exam for another patient without touching the open one', async () => {
    await open('/clients/2/exams/7');
    await go('/clients/4/exams/new?layoutId=5');
    expect(shown()).not.toContain('-1.00');
    await change('objective-o1', 'r_sph', '+4.00'); await save();
    expect(api.saves.map(item => [item.id, item.payload.exam.client_id])).toEqual([[undefined, 4]]);
    expect(serverCard(7)).toMatchObject({ r_sph: '-1.00' });
    expect(serverCard(100)).toEqual({ r_sph: '+4.00' });
  });

  it('creates a second exam after the first was just created', async () => {
    await open('/clients/2/exams/new?layoutId=5');
    await change('objective-o1', 'r_sph', '+1.00'); await save();
    await go('/clients/4/exams/new?layoutId=5');
    expect(shown()).not.toContain('+1.00');
    await change('objective-o1', 'r_sph', '+4.00'); await save();
    expect(api.exams[100].exam.client_id).toBe(2);
    expect(serverCard(100)).toEqual({ r_sph: '+1.00' });
    expect(api.exams[101].exam.client_id).toBe(4);
    expect(serverCard(101)).toEqual({ r_sph: '+4.00' });
  });

  it('keeps a late reply out of the exam opened meanwhile', async () => {
    await open('/clients/2/exams/7'); await edit();
    await change('objective-o1', 'r_sph', '-1.25');
    let finish!: () => void;
    api.hold = new Promise(resolve => { finish = resolve; });
    await save();
    await go('/clients/2/exams/8');
    await press(/עזיבה ללא שמירה/); await wait(300);
    expect(path()).toBe('/clients/2/exams/8');
    api.hold = null; await act(async () => finish()); await wait(300);
    expect(path()).toBe('/clients/2/exams/8');
    expect(shown()).toContain('-8.00');
    await edit(); await change('objective-o1', 'r_sph', '-8.25'); await save();
    expect(serverCard(7)).toMatchObject({ r_sph: '-1.25' });
    expect(serverCard(8)).toMatchObject({ r_sph: '-8.25' });
  });
});

describe('leaving with unsaved work', () => {
  it.each([['another page', () => go('/clients/2')], ['Back', async () => { act(() => router.history.back()); await wait(300); }]])('asks before %s', async (_name, leave) => {
    await open('/clients/2'); await go('/clients/2/exams/7'); await edit();
    await change('objective-o1', 'r_sph', '-1.25');
    await leave();
    expect(path()).toBe('/clients/2/exams/7');
    await press(/המשך עריכה/);
    expect(shown()).toContain('-1.25');
    await leave(); await press(/עזיבה ללא שמירה/); await wait(300);
    expect(path()).toBe('/clients/2');
  });

  it('does not ask after a save', async () => {
    await open('/clients/2'); await go('/clients/2/exams/7'); await edit();
    await change('objective-o1', 'r_sph', '-1.25'); await save();
    act(() => router.history.back()); await wait(300);
    expect(path()).toBe('/clients/2');
  });
});

describe('the "all data" view', () => {
  it('keeps storing edits after the save that created the exam', async () => {
    await open('/clients/2/exams/new?layoutId=5');
    await change('objective-o1', 'r_sph', '+1.00');
    await press(/כל הנתונים/); await save();
    await change('objective-o1', 'r_sph', '+7.00'); await save();
    expect(serverCard(100)).toMatchObject({ r_sph: '+7.00' });
  });

  it('keeps storing edits to a layout that was just added, and to the others', async () => {
    api.layouts.push({ id: 6, name: 'Second', is_group: false, children: [],
      layout_data: JSON.stringify({ version: 2, grid: { columns: 24 }, items: [{ id: 's1', type: 'subjective', x: 0, y: 0, w: 12 }] }) });
    await open('/clients/2/exams/7'); await edit();
    await act(async () => { await api.layoutMenu.onSelectLayout(6); }); await wait(300);
    await change('subjective-s1', 'r_sph', '+2.00');
    await press(/כל הנתונים/); await save();
    await change('subjective-s1', 'r_sph', '+9.00'); await change('objective-o1', 'l_sph', '-7.00'); await save();
    expect(api.exams[7].instances.map((row: any) => [measured(row.exam_data['objective-o1']).l_sph, measured(row.exam_data['subjective-s1']).r_sph]))
      .toEqual([['-7.00', undefined], [undefined, '+9.00']]);
  });
});

describe('adding a layout to an exam that is not saved yet', () => {
  const card = (type: string, id: string) => JSON.stringify({ version: 2, grid: { columns: 24 }, items: [{ id, type, x: 0, y: 0, w: 12 }] });
  const add = async (...ids: number[]) => { await act(async () => { await Promise.all(ids.map(id => api.layoutMenu.onSelectLayout(id))); }); await wait(300); };
  const saved = (id = 100) => api.exams[id].instances.map((row: any) => [row.instance.layout_id, measured(row.exam_data['objective-o1']).r_sph, measured(row.exam_data['subjective-s1']).r_sph]);
  const tabs = () => screen.getAllByRole('button').filter(item => item.getAttribute('aria-label') === 'מחק לשונית פריסה').length;
  beforeEach(() => {
    api.layoutMenu = null;
    api.layouts.push({ id: 6, name: 'Second', is_group: false, children: [], layout_data: card('subjective', 's1') });
  });

  it('keeps what was typed before and after it, in one exam, also after a reload', async () => {
    await open('/clients/2/exams/new?layoutId=5');
    await change('objective-o1', 'r_sph', '+1.00');
    await add(6);
    await change('subjective-s1', 'r_sph', '+2.00');
    expect(api.saves).toHaveLength(0);
    await save();
    expect(api.saves).toHaveLength(1);
    expect(saved()).toEqual([[5, '+1.00', undefined], [6, undefined, '+2.00']]);
    expect(api.exams[100].exam.test_name).toBe('Layout');
    cleanup(); await wait(1_000);
    await open('/clients/2/exams/100');
    expect(tabs()).toBe(2);
    expect(shown()).toContain('+1.00');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('adds a layout once, however often it is chosen', async () => {
    await open('/clients/2/exams/new?layoutId=5');
    await add(6, 6); await add(6); await add(5);
    expect(tabs()).toBe(2);
    await save();
    expect(saved().map(([layout]: any) => layout)).toEqual([5, 6]);
  });

  it('asks before leaving, and stores nothing when the exam is cancelled', async () => {
    await open('/clients/2'); await go('/clients/2/exams/new?layoutId=5');
    await add(6);
    await go('/clients/2');
    expect(path()).toBe('/clients/2/exams/new');
    await press(/עזיבה ללא שמירה/); await wait(300);
    expect(path()).toBe('/clients/2');
    expect(api.saves).toHaveLength(0);
  });

  it('leaves no trace of a layout that was removed again', async () => {
    await open('/clients/2/exams/new?layoutId=5');
    await change('objective-o1', 'r_sph', '+1.00');
    await add(6);
    await press(/מחק לשונית פריסה/, screen.getAllByRole('button').filter(item => item.getAttribute('aria-label') === 'מחק לשונית פריסה').slice(-1));
    expect(tabs()).toBe(1);
    expect(shown()).toContain('+1.00');
    await save();
    expect(saved()).toEqual([[5, '+1.00', undefined]]);
  });

  it.each(['offline', 'refused', 'lost'] as const)('stores one exam with every layout after a failed save (%s), even one added before the retry', async reply => {
    api.layouts.push({ id: 7, name: 'Third', is_group: false, children: [], layout_data: card('addition', 'a1') });
    await open('/clients/2/exams/new?layoutId=5');
    await change('objective-o1', 'r_sph', '+1.00'); await add(6); await change('subjective-s1', 'r_sph', '+2.00');
    api.reply = reply; await save();
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(tabs()).toBe(2);
    await add(7);
    api.reply = 'ok'; await save();
    expect(Object.keys(api.exams)).toHaveLength(4);
    expect(saved()).toEqual([[5, '+1.00', undefined], [6, undefined, '+2.00'], [7, undefined, undefined]]);
  });

  it('comes back with its data after a crash', async () => {
    (window as any).electronAPI = { recovery };
    await open('/clients/2/exams/new?layoutId=5');
    await change('objective-o1', 'r_sph', '+1.00'); await add(6); await change('subjective-s1', 'r_sph', '+2.00'); await wait(1_500);
    await crash();
    await open('/clients/2/exams/new?layoutId=5');
    await press(/^\s*שחזור$/); await wait(300);
    expect(tabs()).toBe(2);
    await add(6);
    expect(tabs()).toBe(2);
    await save();
    expect(saved()).toEqual([[5, '+1.00', undefined], [6, undefined, '+2.00']]);
  });

  it('fills the last ordered lenses into an added layout, next to what was typed', async () => {
    api.contactOrders = [{ id: 1, client_id: 2, order_date: '2026-01-01', order_data: { 'contact-lens-exam': { r_sph: '-3.00', l_sph: '-3.50' } } }];
    api.layouts.push({ id: 8, name: 'Lenses', is_group: false, children: [], layout_data: card('old-contact-lenses', 'c1') });
    await open('/clients/2/exams/new?layoutId=5');
    await change('objective-o1', 'r_sph', '+1.00'); await add(8); await save();
    expect(measured(api.exams[100].instances[1].exam_data['old-contact-lenses-c1'])).toMatchObject({ r_sph: '-3.00', l_sph: '-3.50' });
    expect(saved()[0]).toEqual([5, '+1.00', undefined]);
  });

  it('is unavailable while the exam is being saved', async () => {
    await open('/clients/2/exams/new?layoutId=5');
    let finish!: () => void;
    api.hold = new Promise(resolve => { finish = resolve; });
    await save();
    expect(api.layoutMenu.disabled).toBe(true);
    await add(6);
    expect(tabs()).toBe(1);
    api.hold = null; await act(async () => finish()); await wait(300);
    expect(api.layoutMenu.disabled).toBe(false);
    await add(6); await save();
    expect(saved().map(([layout]: any) => layout)).toEqual([5, 6]);
  });

  it('works from view mode, and is not offered for an OptiTech exam', async () => {
    await open('/clients/2/exams/7');
    await add(6); await change('subjective-s1', 'r_sph', '+2.00'); await save();
    expect(saved(7)).toEqual([[5, '-1.00', undefined], [6, undefined, '+2.00']]);
    api.layoutMenu = null; api.exams[8].exam.test_name = 'OptiTech Glasses Exam';
    await go('/clients/2/exams/8');
    expect(api.layoutMenu).toBeNull();
  });
});

describe('a save that gets no answer', () => {
  it('creates one exam even when the reply is lost', async () => {
    await open('/clients/2/exams/new?layoutId=5');
    await change('objective-o1', 'r_sph', '+1.00');
    api.reply = 'lost'; await save();
    expect(toast.error).toHaveBeenCalledTimes(1);
    api.reply = 'ok'; await save();
    expect(Object.keys(api.keys)).toHaveLength(1);
    expect(path()).toBe('/clients/2/exams/100');
    expect(serverCard(100)).toEqual({ r_sph: '+1.00' });
  });

  it('stores what was typed between a failed create and its retry', async () => {
    await open('/clients/2/exams/new?layoutId=5');
    await change('objective-o1', 'r_sph', '+1.00');
    api.reply = 'lost'; await save();
    await act(async () => { api.props.detailProps.handleSelectChange('2026-05-05', 'exam_date'); });
    await change('objective-o1', 'l_sph', '+2.00');
    api.reply = 'ok'; await save();
    expect(Object.keys(api.keys)).toHaveLength(1);
    expect(api.exams[100].exam.exam_date).toBe('2026-05-05');
    expect(serverCard(100)).toEqual({ r_sph: '+1.00', l_sph: '+2.00' });
  });

  it('recognizes an update that was stored although the reply was lost', async () => {
    await open('/clients/2/exams/7'); await edit();
    await change('objective-o1', 'r_sph', '-1.25');
    api.reply = 'lost'; await save(); api.reply = 'ok';
    expect(serverCard(7)).toMatchObject({ r_sph: '-1.25' });
    expect(toast.error).not.toHaveBeenCalled();
    await change('objective-o1', 'r_sph', '-1.50'); await save();
    expect(serverCard(7)).toMatchObject({ r_sph: '-1.50' });
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('continues over its own earlier save when checking it also failed', async () => {
    await open('/clients/2/exams/7'); await edit();
    await change('objective-o1', 'r_sph', '-1.25');
    api.reply = 'lost'; api.failLoads = true; await save();
    expect(toast.error).toHaveBeenCalledTimes(1);
    api.reply = 'ok'; api.failLoads = false;
    await change('objective-o1', 'r_sph', '-1.75'); await save();
    expect(serverCard(7)).toMatchObject({ r_sph: '-1.75' });
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('keeps the work and stores it once the connection is back', async () => {
    await open('/clients/2/exams/7'); await edit();
    await change('objective-o1', 'r_sph', '-1.25');
    api.reply = 'offline'; api.failLoads = true; await save(); await save();
    expect(shown()).toContain('-1.25');
    api.reply = 'ok'; api.failLoads = false; await save();
    expect(serverCard(7)).toMatchObject({ r_sph: '-1.25' });
  });
});

it('tries again after a refused create', async () => {
  await open('/clients/2/exams/new?layoutId=5');
  await change('objective-o1', 'r_sph', '+1.00');
  api.reply = 'refused'; await save(); api.reply = 'ok';
  await change('objective-o1', 'r_sph', '+1.50'); await save();
  expect(serverCard(100)).toEqual({ r_sph: '+1.50' });
});

it('shows a failed load as a failure, with nothing to save over', async () => {
  api.failLoads = true;
  await open('/clients/2/exams/7');
  expect(screen.getByRole('alert')).toBeInTheDocument();
  expect(screen.queryByTestId('cards')).toBeNull();
  api.failLoads = false;
  await press(/נסה שוב/); await wait(300);
  expect(shown()).toContain('-1.00');
});

it('sends one request for a double click', async () => {
  await open('/clients/2/exams/new?layoutId=5');
  await change('objective-o1', 'r_sph', '+1.00');
  const button = screen.getAllByRole('button').find(item => /שמירת בדיקה|שמור/.test(`${item.getAttribute('aria-label') || ''} ${item.textContent}`))!;
  await act(async () => { fireEvent.click(button); fireEvent.click(button); }); await wait();
  expect(api.saves).toHaveLength(1);
});

describe('work that was never saved', () => {
  beforeEach(() => { (window as any).electronAPI = { recovery }; });
  const offer = () => screen.queryByText(/נמצאו שינויים שלא נשמרו/);

  it('is offered after a crash, and stored only when the user restores and saves it', async () => {
    await open('/clients/2/exams/7'); await edit();
    await change('objective-o1', 'r_sph', '-2.50'); await change('notes-n1', 'note', 'Half an hour of work'); await wait(1_500);
    await crash();
    await open('/clients/2/exams/7');
    expect(offer()).toBeInTheDocument();
    expect(shown()).toContain('-1.00');
    expect(api.saves).toHaveLength(0);
    await press(/^\s*הצגה$/);
    expect(document.body.textContent).toContain('Half an hour of work');
    await press(/^\s*סגירה$/);
    expect(shown()).toContain('-1.00');
    await press(/^\s*שחזור$/); await wait(300);
    expect(shown()).toContain('-2.50'); expect(shown()).toContain('Half an hour of work');
    expect(api.saves).toHaveLength(0);
    await save();
    expect(serverCard(7)).toEqual({ r_sph: '-2.50', l_sph: '-1.50' });
    expect(serverCard(7, 'notes-n1')).toEqual({ note: 'Half an hour of work' });
    expect(offer()).toBeNull();
    expect([...kept.values()].map(item => item.info.closed)).toEqual(['saved']);
    await crash(); await open('/clients/2/exams/7');
    expect(offer()).toBeNull();
  });

  it('can be recovered for an exam that was never created', async () => {
    await open('/clients/2/exams/new?layoutId=5');
    await change('objective-o1', 'r_sph', '+1.00'); await wait(1_500);
    await crash();
    await open('/clients/2/exams/new?layoutId=5');
    await press(/^\s*שחזור$/); await wait(300);
    expect(shown()).toContain('+1.00');
    await change('objective-o1', 'l_sph', '+2.00'); await save();
    expect(Object.keys(api.exams)).toHaveLength(4);
    expect(serverCard(100)).toEqual({ r_sph: '+1.00', l_sph: '+2.00' });
    expect(path()).toBe('/clients/2/exams/100');
  });

  it('does not create the exam twice when the app died while saving it', async () => {
    await open('/clients/2/exams/new?layoutId=5');
    await change('objective-o1', 'r_sph', '+1.00');
    api.reply = 'lost'; await save(); await crash();
    api.reply = 'ok';
    await open('/clients/2/exams/new?layoutId=5');
    await press(/^\s*שחזור$/); await wait(300);
    await change('objective-o1', 'l_sph', '+2.00'); await save();
    expect(Object.keys(api.keys)).toHaveLength(1);
    expect(serverCard(100)).toEqual({ r_sph: '+1.00', l_sph: '+2.00' });
  });

  it('asks before replacing what somebody stored meanwhile', async () => {
    await open('/clients/2/exams/7'); await edit();
    await change('objective-o1', 'r_sph', '-2.50'); await wait(1_500); await crash();
    otherComputer(7, 'objective-o1', { r_sph: '-6.00' }); otherComputer(7, 'notes-n1', { note: 'Newer note' });
    await open('/clients/2/exams/7');
    await press(/^\s*שחזור$/);
    expect(document.body.textContent).toContain('הבדיקה השתנתה מאז');
    await press(/שמירת הבחירה/); await wait(300);
    expect(shown()).toContain('-2.50'); expect(shown()).toContain('Newer note');
    await save();
    expect(serverCard(7)).toEqual({ r_sph: '-2.50', l_sph: '-1.50' });
    expect(serverCard(7, 'notes-n1')).toEqual({ note: 'Newer note' });
  });

  it('is not offered again after leaving without saving, but stays in the list', async () => {
    await open('/clients/2/exams/7'); await edit();
    await change('objective-o1', 'r_sph', '-2.50');
    await go('/clients/2'); await press(/עזיבה ללא שמירה/); await wait(300);
    window.dispatchEvent(new Event('beforeunload'));
    await go('/clients/2/exams/7');
    expect(offer()).toBeNull();
    expect([...kept.values()].map(item => item.info.closed)).toEqual(['discarded']);
    expect(JSON.parse([...kept.values()][0].data).changes.components[0].mine.r_sph).toBe('-2.50');
  });

  it('keeps the last keystrokes when the page reloads', async () => {
    await open('/clients/2/exams/7'); await edit();
    await act(async () => { fireEvent.keyDown(document.body, { key: '5' }); api.props.detailProps.fieldHandlers['objective-o1']('r_sph', '-5.25'); });
    window.dispatchEvent(new Event('beforeunload'));
    expect([...kept.values()].some(item => item.data.includes('-5.25'))).toBe(true);
  });

  it('keeps nothing for an exam that was only read', async () => {
    await open('/clients/2/exams/7'); await edit(); await wait(10 * MINUTE);
    expect(kept.size).toBe(0);
  });
});

describe('an imported OptiTech exam', () => {
  const card = (type: string) => ({ card_instance_id: `${type}-1`, layout_instance_id: 70 });
  const measured70 = (key: string) => measured(api.exams[7].instances[0].exam_data[key]);
  const value = (key: string, field: string) => api.props.examFormData[key]?.[field];
  beforeEach(() => {
    (window as any).electronAPI = { recovery };
    const imported = JSON.stringify({ version: 2, grid: { columns: 24 }, items: [{ id: 'final-prescription-1', type: 'final-prescription', x: 0, y: 0, w: 12 }, { id: 'optitech-examination-1', type: 'optitech-examination', x: 0, y: 1, w: 12 }] });
    api.exams[7] = { ...stored(7, 2, {}), instances: [{ instance: { id: 70, layout_id: null, layout_data: imported, order: 0, is_active: true }, layout: { id: null, name: null, layout_data: null },
      exam_data: { 'final-prescription': { ...card('final-prescription'), r_sph: '-1.00' }, 'optitech-examination': { ...card('optitech-examination'), NPCR: '5' } } }] };
    api.exams[7].exam.test_name = 'OptiTech Glasses Exam';
  });

  it('stores a value typed into a card the import left empty', async () => {
    await open('/clients/2/exams/7'); await edit();
    await change('notes-notes-1', 'note', 'allergic to drops'); await save();
    expect(measured70('notes-notes-1')).toEqual({ note: 'allergic to drops' });
    expect(measured70('final-prescription')).toEqual({ r_sph: '-1.00' });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('changes the same stored card it shows', async () => {
    await open('/clients/2/exams/7'); await edit();
    const key = 'final-prescription-final-prescription-1';
    await change(key, 'r_sph', '-2.00');
    expect(value(key, 'r_sph')).toBe('-2.00');
    await save();
    expect(measured70(key)).toMatchObject({ r_sph: '-2.00' });
    await crash(); await open('/clients/2/exams/7');
    expect(value(key, 'r_sph')).toBe('-2.00');
  });

  it('merges with another computer and recovers after a crash', async () => {
    await open('/clients/2/exams/7'); await edit();
    otherComputer(7, 'optitech-examination', { NPCR: '9' });
    await change('notes-notes-1', 'note', 'first'); await save();
    expect(measured70('optitech-examination')).toEqual({ NPCR: '9' });
    expect(measured70('notes-notes-1')).toEqual({ note: 'first' });
    await change('notes-notes-1', 'note', 'second'); await wait(1_500); await crash();
    await open('/clients/2/exams/7');
    expect(value('notes-notes-1', 'note')).toBe('first');
    await press(/^\s*שחזור$/); await wait(300);
    expect(value('notes-notes-1', 'note')).toBe('second');
    await save();
    expect(measured70('notes-notes-1')).toEqual({ note: 'second' });
    expect(measured70('optitech-examination')).toEqual({ NPCR: '9' });
  });
});

describe('every card type reaches the server', () => {
  const layoutOf = (...cards: Array<[string, string]>) => JSON.stringify({ version: 2, grid: { columns: 24 },
    items: cards.map(([type, id], y) => ({ id, type, x: 0, y, w: 12 })) });
  const useLayout = (data: string) => {
    api.layouts = [{ id: 5, name: 'Layout', layout_data: data, is_group: false, children: [] }];
    Object.assign(api.exams[7].instances[0], { layout: { id: 5, name: 'Layout', layout_data: data } });
    api.exams[7].instances[0].instance.layout_data = data;
  };
  const reopen = async (id: number) => { cleanup(); await open(`/clients/2/exams/${id}`); };
  // Cover tests and old refractions keep a card per tab, so their handler is named after the tab.
  const handlerOf = (type: string) => Object.keys(api.props.detailProps.fieldHandlers).filter(key => key.startsWith(`${type}-c1`)).sort((a, b) => b.length - a.length)[0];

  it.each(fullExamsList)('%s: typed in a new exam, still there after a reload', async type => {
    useLayout(layoutOf([type, 'c1']));
    const field = type === 'cover-test' ? 'fv_1' : 'r_sph';
    await open('/clients/2/exams/new?layoutId=5');
    const key = handlerOf(type);
    await change(key, field, '1.25'); await save();
    expect(api.saves[0].payload.instances[0].exam_data[key]).toMatchObject({ [field]: '1.25' });
    await reopen(100);
    expect(api.props.examFormData[key]).toMatchObject({ [field]: '1.25' });
  });

  it.each(['compact-prescription', 'old-ref'])('%s: typed in an existing exam, then cleared', async type => {
    useLayout(layoutOf(['objective', 'o1'], [type, 'c1']));
    await open('/clients/2/exams/7'); await edit();
    await change(`${type}-c1`, 'r_sph', '-2.00'); await save();
    expect(serverCard(7, `${type}-c1`)).toEqual({ r_sph: '-2.00' });
    await reopen(7); await edit();
    expect(measured(api.props.examFormData[`${type}-c1`])).toEqual({ r_sph: '-2.00' });
    await change(`${type}-c1`, 'r_sph', ''); await save();
    expect(serverCard(7, `${type}-c1`)).toEqual({});
  });

  it.each(['compact-prescription', 'old-ref'])('%s: stored values survive an edit of another card', async type => {
    useLayout(layoutOf(['objective', 'o1'], [type, 'c1']));
    api.exams[7].instances[0].exam_data[`${type}-c1`] = { card_instance_id: 'c1', layout_instance_id: 70, r_sph: -3 };
    await open('/clients/2/exams/7'); await edit();
    await change('objective-o1', 'r_sph', '-2.00'); await save();
    expect(serverCard(7)).toMatchObject({ r_sph: '-2.00' });
    expect(serverCard(7, `${type}-c1`)).toEqual({ r_sph: -3 });
  });

  it('keeps a compact prescription typed in one layout tab when another tab is added', async () => {
    const compact = layoutOf(['compact-prescription', 'c1']);
    useLayout(compact);
    api.layouts.push({ id: 6, name: 'Second', layout_data: layoutOf(['compact-prescription', 'c2']), is_group: false, children: [] });
    await open('/clients/2/exams/7'); await edit();
    await change('compact-prescription-c1', 'r_sph', '-1.00');
    await act(async () => { await api.layoutMenu.onSelectLayout(6); }); await wait(300);
    await change('compact-prescription-c2', 'r_sph', '-2.00'); await save();
    const [first, second] = api.exams[7].instances.map((row: any) => row.exam_data);
    expect(measured(first['compact-prescription-c1'])).toEqual({ r_sph: '-1.00' });
    expect(measured(second['compact-prescription-c2'])).toEqual({ r_sph: '-2.00' });
  });

  it('shows a typed compact prescription in "all data"', async () => {
    useLayout(layoutOf(['compact-prescription', 'c1']));
    await open('/clients/2/exams/7'); await edit();
    await change('compact-prescription-c1', 'r_sph', '-2.00'); await press(/כל הנתונים/);
    expect(measured(api.props.examFormData['compact-prescription-c1'])).toEqual({ r_sph: '-2.00' });
  });

  it('saves a prescription pasted into the compact card', async () => {
    useLayout(layoutOf(['final-prescription', 'f1'], ['compact-prescription', 'c1']));
    await open('/clients/2/exams/7'); await edit();
    await change('final-prescription-f1', 'r_sph', '-4.00');
    await act(async () => { api.props.onCopy({ id: 'f1', type: 'final-prescription' }); });
    await act(async () => { api.props.onPaste({ id: 'c1', type: 'compact-prescription' }); }); await wait(); await save();
    expect(serverCard(7, 'compact-prescription-c1')).toMatchObject({ r_sph: '-4.00' });
  });

  it.each([['old-refraction', { r_pd_far: 31, r_high: 20 }], ['cover-test', { note: 'Imported' }]])('%s: imported values the card does not show survive an edit of another card', async (type, values) => {
    useLayout(layoutOf(['objective', 'o1'], [type, 'c1']));
    api.exams[7].instances[0].exam_data[`${type}-c1-t1`] = { card_id: 'c1', card_instance_id: 't1', tab_index: 0, layout_instance_id: 70, ...values };
    await open('/clients/2/exams/7'); await edit();
    await change('objective-o1', 'r_sph', '-2.00'); await save();
    expect(serverCard(7, `${type}-c1-t1`)).toMatchObject(values);
  });

  it('keeps an old refraction tab without measurements out of the save', async () => {
    useLayout(layoutOf(['objective', 'o1'], ['old-refraction', 'c1']));
    await open('/clients/2/exams/7'); await edit();
    await change('objective-o1', 'r_sph', '-2.00'); await save();
    expect(Object.keys(api.saves[0].payload.instances[0].exam_data).filter(key => key.startsWith('old-refraction-'))).toEqual([]);
  });

  it('saves a pasted prism over the one that was in the card, and a paste without prism removes it', async () => {
    useLayout(layoutOf(['old-refraction-extension', 'e1'], ['final-prescription', 'f1'], ['subjective', 's1']));
    api.exams[7].instances[0].exam_data['subjective-s1'] = { card_instance_id: 's1', layout_instance_id: 70, r_pris: 1, r_pr_h: 1 };
    await open('/clients/2/exams/7'); await edit();
    const source = Object.keys(api.props.detailProps.fieldHandlers).find(key => key.startsWith('old-refraction-extension-e1-'))!;
    await change(source, 'r_pr_h', '3');
    await act(async () => { api.props.onCopy({ id: 'e1', type: 'old-refraction-extension' }); });
    await act(async () => { api.props.onPaste({ id: 's1', type: 'subjective' }); }); await wait(); await save();
    expect(serverCard(7, 'subjective-s1')).toMatchObject({ r_pris: 3, r_pr_h: 3 });
    await change('final-prescription-f1', 'r_sph', '-4.00');
    await act(async () => { api.props.onCopy({ id: 'f1', type: 'final-prescription' }); });
    await act(async () => { api.props.onPaste({ id: 's1', type: 'subjective' }); }); await wait(); await save();
    expect(serverCard(7, 'subjective-s1')).toEqual({ r_sph: '-4.00' });
  });

  it('removes a prism cleared under one of its two names', async () => {
    useLayout(layoutOf(['final-subjective', 'c1']));
    api.exams[7].instances[0].exam_data['final-subjective-c1'] = { card_instance_id: 'c1', layout_instance_id: 70, r_sph: -1, r_pris: 2, r_pr_h: 2 };
    await open('/clients/2/exams/7'); await edit();
    await change('final-subjective-c1', 'r_pris', ''); await save();
    expect(serverCard(7, 'final-subjective-c1')).toEqual({ r_sph: -1 });
  });

  it('pastes and clears a whole anamnesis', async () => {
    useLayout(layoutOf(['anamnesis', 'a1'], ['anamnesis', 'a2']));
    await open('/clients/2/exams/7'); await edit();
    await change('anamnesis-a1', 'allergies', 'Dust');
    await act(async () => { api.props.onCopy({ id: 'a1', type: 'anamnesis' }); });
    await act(async () => { api.props.onPaste({ id: 'a2', type: 'anamnesis' }); }); await wait(); await save();
    expect(serverCard(7, 'anamnesis-a2')).toEqual({ allergies: 'Dust' });
    await act(async () => { api.props.toolboxActions.clearData('anamnesis', 'anamnesis-a2'); }); await wait(); await save();
    expect(serverCard(7, 'anamnesis-a2')).toEqual({});
  });

  it('keeps the source record of an imported card that is pasted over', async () => {
    useLayout(layoutOf(['objective', 'o1'], ['final-prescription', 'f1']));
    const opticplus_source = { table: 'checks', key: '4' };
    api.exams[7].instances[0].exam_data['final-prescription-f1'] = { card_instance_id: 'f1', layout_instance_id: 70, r_high: 20, opticplus_source };
    await open('/clients/2/exams/7'); await edit();
    await act(async () => { api.props.onCopy({ id: 'o1', type: 'objective' }); });
    await act(async () => { api.props.onPaste({ id: 'f1', type: 'final-prescription' }); }); await wait(); await save();
    expect(serverCard(7, 'final-prescription-f1')).toEqual({ r_sph: '-1.00', l_sph: '-1.50', r_high: 20, opticplus_source });
  });
});

describe('the PD of an exam', () => {
  const grid = (...cards: Array<[string, string]>) => JSON.stringify({ version: 2, grid: { columns: 24 }, items: cards.map(([type, id], y) => ({ id, type, x: 0, y, w: 12 })) });
  const pd = (data: any) => Object.fromEntries(Object.entries(data || {}).filter(([field]) => /_pd(_|$)/.test(field)));
  const onScreen = (key: string) => pd(api.props.examFormData[key]);
  const oldGlasses = () => Object.keys(api.props.examFormData).filter(key => key.startsWith('old-refraction-extension-e1-'));
  const add = async (id: number) => { await act(async () => { await api.layoutMenu.onSelectLayout(id); }); await wait(300); };
  const storedPd = (id: number, index: number, key: string) => pd(api.exams[id].instances[index].exam_data[key]);
  const far = { r_pd_far: '31', l_pd_far: '32', comb_pd_far: '63' };
  const near = { r_pd_close: '29', l_pd_close: '30', comb_pd_close: '59' };
  const past = (id: number, date: string, exam_data: any) => {
    api.history.push({ id, client_id: 2, exam_date: date, type: 'exam' });
    api.exams[id] = { save_token: `past${id}`, exam: { id, exam_date: date }, instances: [{ instance: { id: id * 10, layout_id: 5 }, exam_data }] };
  };
  /** Types a PD the way its card does: the eye, then the combined PD. */
  const typePd = async (key: string, kind: 'far' | 'close', r: string, comb: string) => { await change(key, `r_pd_${kind}`, r); await change(key, `comb_pd_${kind}`, comb); };

  beforeEach(() => {
    user.currentUser = { id: 1, role_level: 4 } as any;
    api.layouts = [
      { id: 5, name: 'Layout', is_group: false, children: [], layout_data: grid(['subjective', 's1'], ['final-prescription', 'f1'], ['compact-prescription', 'c1'], ['old-refraction-extension', 'e1'], ['objective', 'o1']) },
      { id: 6, name: 'Second', is_group: false, children: [], layout_data: grid(['final-subjective', 'fs1'], ['retinoscop', 'r1']) },
      { id: 7, name: 'No PD', is_group: false, children: [], layout_data: grid(['objective', 'o2']) },
    ];
  });

  it('starts a new exam with the PD of the latest record, in every PD card, and is not unsaved work', async () => {
    past(20, '2026-03-01', { 'final-subjective-x': { card_instance_id: 'x', ...far, ...near } });
    api.orders = [{ id: 1, client_id: 2, order_date: '2026-02-01', order_data: { 'final-prescription': { r_pd_far: '20', l_pd_far: '20' } } }];
    await open('/clients/2'); await go('/clients/2/exams/new?layoutId=5');
    expect(onScreen('subjective-s1')).toEqual({ ...far, ...near });
    expect(onScreen('final-prescription-f1')).toEqual({ ...far, ...near });
    expect(onScreen('compact-prescription-c1')).toEqual({ r_pd: '31', l_pd: '32', comb_pd: '63' });
    expect(oldGlasses()).toHaveLength(1);
    expect(onScreen(oldGlasses()[0])).toEqual({ ...far, ...near });
    expect(onScreen('retinoscop')).toEqual({});
    expect(onScreen('objective-o1')).toEqual({});
    await go('/clients/2');
    expect(path()).toBe('/clients/2');
    expect(api.saves).toHaveLength(0);
  });

  it('starts empty, and still opens, when the history cannot be read', async () => {
    api.failHistory = true;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await open('/clients/2/exams/new?layoutId=5');
    expect(onScreen('subjective-s1')).toEqual({});
    log.mockRestore();
  });

  it('updates the PD in every card and every layout tab while it is typed, and nothing in older exams', async () => {
    past(20, '2026-03-01', { 'final-subjective-x': { card_instance_id: 'x', ...far, ...near } });
    const before = structuredClone(api.exams[20]);
    await open('/clients/2/exams/new?layoutId=5'); await add(6);
    expect(onScreen('final-subjective-fs1')).toEqual({ ...far, ...near });
    await typePd('final-subjective-fs1', 'far', '33', '65');
    expect(onScreen('retinoscop-r1')).toMatchObject({ r_pd_far: '33', l_pd_far: '32', comb_pd_far: '65', ...near });
    await save();
    const now = { r_pd_far: '33', l_pd_far: '32', comb_pd_far: '65', ...near };
    expect(storedPd(100, 0, 'subjective-s1')).toEqual(now);
    expect(storedPd(100, 0, 'final-prescription-f1')).toEqual(now);
    expect(storedPd(100, 0, 'compact-prescription-c1')).toEqual({ r_pd: '33', l_pd: '32', comb_pd: '65' });
    expect(storedPd(100, 1, 'final-subjective-fs1')).toEqual(now);
    expect(api.exams[20]).toEqual(before);
    expect(api.saves).toHaveLength(1);
  });

  it('gives a layout added later the PD the exam has now, or the client\'s last one when the exam had no PD card', async () => {
    past(20, '2026-03-01', { 'final-subjective-x': { card_instance_id: 'x', ...far } });
    await open('/clients/2/exams/new?layoutId=5');
    for (const [field, value] of [['comb_pd_far', ''], ['r_pd_far', ''], ['l_pd_far', '']]) await change('subjective-s1', field, value);
    expect(onScreen('final-prescription-f1')).toEqual({});
    await add(6);
    expect(onScreen('final-subjective-fs1')).toEqual({});
    api.layouts[0].layout_data = grid(['objective', 'o1']);
    await go('/clients/4/exams/new?layoutId=5'); await press(/עזיבה ללא שמירה/); await wait(300);
    await add(6);
    expect(onScreen('final-subjective-fs1')).toEqual(far);
  });

  it('opens an existing exam as it was stored, and then syncs an edit of it, from the all-data view too', async () => {
    past(20, '2026-03-01', { 'final-subjective-x': { card_instance_id: 'x', ...far } });
    api.exams[7].instances = [
      { instance: { id: 70, layout_id: 5, order: 0, is_active: true }, layout: api.layouts[0], exam_data: { 'subjective-s1': { card_instance_id: 's1', layout_instance_id: 70, r_sph: '-1.00' }, 'final-prescription-f1': { card_instance_id: 'f1', layout_instance_id: 70, r_sph: '-1.00' } } },
      { instance: { id: 71, layout_id: 6, order: 1, is_active: false }, layout: api.layouts[1], exam_data: { 'final-subjective-fs1': { card_instance_id: 'fs1', layout_instance_id: 71, r_sph: '-1.00' } } }];
    await open('/clients/2/exams/7'); await edit();
    expect(onScreen('subjective-s1')).toEqual({});
    await typePd('subjective-s1', 'close', '30', '30');
    await press(/כל הנתונים/);
    await change('final-prescription-f1', 'r_pd_close', '28');
    expect(onScreen('final-subjective-fs1')).toEqual({ r_pd_close: '28', comb_pd_close: '30' });
    await save();
    expect(storedPd(7, 0, 'subjective-s1')).toEqual({ r_pd_close: '28', comb_pd_close: '30' });
    expect(storedPd(7, 1, 'final-subjective-fs1')).toEqual({ r_pd_close: '28', comb_pd_close: '30' });
    expect(storedPd(7, 1, 'retinoscop-r1')).toEqual({ r_pd_close: '28', comb_pd_close: '30' });
  });

  it('clears one card without emptying the others, and keeps an old PD pasted into the old glasses there', async () => {
    past(20, '2026-03-01', { 'final-subjective-x': { card_instance_id: 'x', ...far } });
    await open('/clients/2/exams/new?layoutId=5');
    await act(async () => { api.props.toolboxActions.clearData('subjective', 'subjective-s1'); }); await wait();
    expect(onScreen('subjective-s1')).toEqual({});
    expect(onScreen('final-prescription-f1')).toEqual(far);
    copyToClipboard('final-prescription', { r_pd_far: '28', l_pd_far: '28', comb_pd_far: '56', r_sph: '-3.00' } as any);
    await act(async () => { api.props.onPaste({ id: 'e1', type: 'old-refraction-extension' }); }); await wait();
    expect(onScreen(oldGlasses()[0])).toMatchObject({ r_pd_far: '28', comb_pd_far: '56' });
    expect(onScreen('final-prescription-f1')).toEqual(far);
    await act(async () => { api.props.onPaste({ id: 's1', type: 'subjective' }); }); await wait();
    expect(onScreen('final-prescription-f1')).toMatchObject({ r_pd_far: '28', l_pd_far: '28', comb_pd_far: '56' });
  });

  it('works together with the subjective to final prescription setting', async () => {
    user.currentUser = { id: 1, role_level: 4, sync_subjective_to_final_subjective: true } as any;
    await open('/clients/2/exams/new?layoutId=5'); await add(6);
    await act(async () => { fireEvent.click(screen.getByText('Layout')); }); await wait();
    await change('subjective-s1', 'r_sph', '-2.00');
    await typePd('subjective-s1', 'far', '31.5', '31.5');
    await save();
    expect(api.exams[100].instances[0].exam_data['final-prescription-f1']).toMatchObject({ r_sph: '-2.00', r_pd_far: '31.5', comb_pd_far: '31.5' });
    expect(measured(api.exams[100].instances[1].exam_data['final-subjective-fs1'])).toEqual({ r_pd_far: '31.5', comb_pd_far: '31.5' });
  });

  it('never changes imported values', async () => {
    api.exams[7].instances = [{ instance: { id: 70, layout_id: null, layout_data: '[]', order: 0, is_active: true }, exam_data: {
      'subjective': { card_instance_id: 's1', layout_instance_id: 70, r_pd_far: 31 },
      'final-prescription': { card_instance_id: 'f1', layout_instance_id: 70, r_pd_far: 30 } } }];
    await open('/clients/2/exams/7'); await edit();
    const keys = Object.keys(api.props.examFormData).filter(key => /^(subjective|final-prescription)/.test(key));
    await change(keys.find(key => key.startsWith('subjective'))!, 'r_pd_far', '35');
    await save();
    expect(storedPd(7, 0, 'subjective')).toEqual({ r_pd_far: 35 });
    expect(storedPd(7, 0, 'final-prescription')).toEqual({ r_pd_far: 30 });
  });
});

describe('copying the subjective to the final prescription', () => {
  const grid = (...cards: Array<[string, string]>) => JSON.stringify({ version: 2, grid: { columns: 24 }, items: cards.map(([type, id], y) => ({ id, type, x: 0, y, w: 12 })) });
  const FINAL = 'final-prescription-f1';
  const onScreen = (key: string) => measured(api.props.examFormData[key]);
  const block = (id: string, values: object, layout = 70) => ({ card_instance_id: id, layout_instance_id: layout, ...values });
  const typed = { r_sph: '-2.00', r_cyl: '-0.50', r_ax: '90', r_pris: '1.00', r_base: 'IN', r_va: '6/6', comb_va: '6/5', l_sph: '+1.00' };

  beforeEach(() => {
    user.currentUser = { id: 1, role_level: 4, sync_subjective_to_final_subjective: true } as any;
    api.layouts = [
      { id: 5, name: 'Layout', is_group: false, children: [], layout_data: grid(['subjective', 's1'], ['final-prescription', 'f1'], ['final-subjective', 'fs1']) },
      { id: 6, name: 'Second', is_group: false, children: [], layout_data: grid(['final-prescription', 'f2']) },
    ];
    api.exams[7].instances = [{ instance: { id: 70, layout_id: 5, order: 0, is_active: true }, layout: api.layouts[0], exam_data: {
      'subjective-s1': block('s1', { r_sph: '-1.00', r_cyl: '-1.5' }), [FINAL]: block('f1', { r_sph: '-1.25', r_cyl: '-1.75', r_ad: '2.00' }) } }];
  });

  it('writes the fields that card has, and leaves the final subjective card alone', async () => {
    await open('/clients/2/exams/new?layoutId=5');
    for (const [field, value] of Object.entries(typed)) await change('subjective-s1', field, value);
    await change('subjective-s1', 'r_pr_v', '2.00'); await change('subjective-s1', 'r_base_v', 'UP');
    await save();
    expect(serverCard(100, FINAL)).toEqual(typed);
    expect(serverCard(100, 'final-subjective-fs1')).toEqual({});
  });

  it('writes nothing while the setting is off', async () => {
    user.currentUser = { id: 1, role_level: 4 } as any;
    await open('/clients/2/exams/new?layoutId=5');
    await change('subjective-s1', 'r_sph', '-2.00');
    expect(onScreen(FINAL)).toEqual({});
  });

  it('replaces a value typed by hand only when that subjective field changes', async () => {
    await open('/clients/2/exams/7'); await edit();
    await change('subjective-s1', 'l_sph', '-3.00');
    await change('subjective-s1', 'r_cyl', '-1.50'); // Leaving the field reports its value again.
    expect(onScreen(FINAL)).toEqual({ r_sph: '-1.25', r_cyl: '-1.75', r_ad: '2.00', l_sph: '-3.00' });
    await change('subjective-s1', 'r_sph', '-1.50'); await save();
    expect(serverCard(7, FINAL)).toEqual({ r_sph: '-1.50', r_cyl: '-1.75', r_ad: '2.00', l_sph: '-3.00' });
  });

  it('reaches the other layout tabs of the exam, and no other exam', async () => {
    api.exams[8].instances = structuredClone(api.exams[7].instances);
    api.exams[8].instances[0].instance.id = 80;
    const other = structuredClone(api.exams[8]);
    api.exams[7].instances.push({ instance: { id: 71, layout_id: 6, order: 1, is_active: false }, layout: api.layouts[1], exam_data: { 'final-prescription-f2': block('f2', {}, 71) } });
    await open('/clients/2/exams/8'); await go('/clients/2'); await go('/clients/2/exams/7'); await edit();
    await change('subjective-s1', 'r_sph', '-1.50'); await save();
    expect(serverCard(7, FINAL)).toMatchObject({ r_sph: '-1.50' });
    expect(measured(api.exams[7].instances[1].exam_data['final-prescription-f2'])).toEqual({ r_sph: '-1.50' });
    expect(api.exams[8]).toEqual(other);
    expect(api.saves.map(item => item.id)).toEqual([7]);
  });

  it('works from the all-data view', async () => {
    await open('/clients/2/exams/7'); await edit(); await press(/כל הנתונים/);
    await change('subjective-s1', 'r_sph', '-1.50'); await save();
    expect(serverCard(7, FINAL)).toMatchObject({ r_sph: '-1.50', r_cyl: '-1.75' });
  });

  it('never changes an imported final prescription', async () => {
    api.exams[7].instances = [{ instance: { id: 70, layout_id: null, layout_data: '[]', order: 0, is_active: true }, exam_data: {
      subjective: block('s1', { r_sph: -1 }), 'final-prescription': block('f1', { r_sph: -1.25 }) } }];
    await open('/clients/2/exams/7'); await edit();
    await change(Object.keys(api.props.examFormData).find(key => key.startsWith('subjective'))!, 'r_sph', '-3.00'); await save();
    expect(serverCard(7, 'subjective')).toMatchObject({ r_sph: -3 });
    expect(serverCard(7, 'final-prescription')).toMatchObject({ r_sph: -1.25 });
  });
});

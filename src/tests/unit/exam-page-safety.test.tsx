import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from '@tanstack/react-router';

// A server with the real save rules: one token per stored version, a repeated request key returns the first exam.
const api = vi.hoisted(() => ({ exams: {} as Record<number, any>, keys: {} as Record<string, number>, saves: [] as any[], version: 0,
  loads: [] as number[], failLoads: false, reply: 'ok' as 'ok' | 'lost' | 'offline' | 'refused', hold: null as null | Promise<void>, holdLoad: null as null | Promise<void>, props: null as any, layoutMenu: null as any, layouts: [] as any[], contactOrders: [] as any[] }));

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
    keys: {}, saves: [], loads: [], version: 0, failLoads: false, reply: 'ok', hold: null, holdLoad: null, contactOrders: [], props: null, layouts: [{ id: 5, name: 'Layout', layout_data: layoutData, is_group: false, children: [] }] });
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

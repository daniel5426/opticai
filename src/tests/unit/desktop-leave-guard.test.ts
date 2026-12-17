import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { askBeforeReload, askToLeave, CONFIRM_LEAVE_ANSWER_CHANNEL, CONFIRM_LEAVE_CHANNEL } from '@/lib/desktop-leave-guard';

const ipc = new EventEmitter();
const makeWindow = () => {
  const webContents = Object.assign(new EventEmitter(), { send: vi.fn(), reload: vi.fn(), isDestroyed: () => false, isCrashed: () => false });
  return Object.assign(new EventEmitter(), { webContents, isDestroyed: () => false, isMinimized: () => false, focus: vi.fn(), restore: vi.fn() });
};
const reply = (window: ReturnType<typeof makeWindow>, state: string) =>
  ipc.emit(CONFIRM_LEAVE_ANSWER_CHANNEL, {}, { id: window.webContents.send.mock.calls.at(-1)![1], state });
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => { vi.useFakeTimers(); ipc.removeAllListeners(); });
afterEach(() => vi.useRealTimers());

it('closes at once when nothing is unsaved', async () => {
  const window = makeWindow();
  const answer = askToLeave(window as any, ipc as any);
  expect(window.webContents.send).toHaveBeenCalledWith(CONFIRM_LEAVE_CHANNEL, expect.any(String));
  reply(window, 'leave');
  await expect(answer).resolves.toBe(true);
  expect(ipc.listenerCount(CONFIRM_LEAVE_ANSWER_CHANNEL)).toBe(0);
});

it('waits for the user as long as they need, and asks once', async () => {
  const window = makeWindow();
  const first = askToLeave(window as any, ipc as any);
  reply(window, 'asking');
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  const second = askToLeave(window as any, ipc as any);
  expect(window.webContents.send).toHaveBeenCalledTimes(1);
  expect(window.focus).toHaveBeenCalled();
  reply(window, 'stay');
  await expect(Promise.all([first, second])).resolves.toEqual([false, false]);
});

it('does not trap the user when the page is frozen', async () => {
  const answer = askToLeave(makeWindow() as any, ipc as any);
  await vi.advanceTimersByTimeAsync(3_000);
  await expect(answer).resolves.toBe(true);
});

it('asks before a reload that Electron cancelled, then reloads only after a yes', async () => {
  const window = makeWindow();
  askBeforeReload(window as any, ipc as any, () => false);
  const unload = () => { const event = { preventDefault: vi.fn() }; window.webContents.emit('will-prevent-unload', event); return event; };
  unload(); reply(window, 'asking'); reply(window, 'stay'); await settle();
  expect(window.webContents.reload).not.toHaveBeenCalled();
  expect(unload().preventDefault).not.toHaveBeenCalled();
  reply(window, 'leave'); await settle();
  expect(window.webContents.reload).toHaveBeenCalledTimes(1);
  expect(unload().preventDefault).toHaveBeenCalled();
  window.webContents.emit('did-finish-load');
  expect(unload().preventDefault).not.toHaveBeenCalled();
});

it('never blocks a window that was allowed to close', () => {
  const window = makeWindow();
  askBeforeReload(window as any, ipc as any, () => true);
  const event = { preventDefault: vi.fn() };
  window.webContents.emit('will-prevent-unload', event);
  expect(event.preventDefault).toHaveBeenCalled();
  expect(window.webContents.send).not.toHaveBeenCalled();
});

import { randomUUID } from 'node:crypto';
import type { BrowserWindow, IpcMain, IpcMainEvent } from 'electron';

export const CONFIRM_LEAVE_CHANNEL = 'app:confirm-leave';
export const CONFIRM_LEAVE_ANSWER_CHANNEL = 'app:confirm-leave:answer';

/** A page that does not answer is frozen or gone; it must not keep the window open forever. */
const FIRST_ANSWER_MS = 3_000;

type Ipc = Pick<IpcMain, 'on' | 'removeListener'>;

const pending = new WeakMap<BrowserWindow, Promise<boolean>>();

/** Resolves true when the window may close: nothing is unsaved, or the user chose to leave without saving. */
export function askToLeave(window: BrowserWindow | null, ipc: Ipc): Promise<boolean> {
  if (!window || window.isDestroyed() || window.webContents.isDestroyed() || window.webContents.isCrashed()) return Promise.resolve(true);
  const asking = pending.get(window);
  if (asking) return asking;
  const id = randomUUID();
  const question = new Promise<boolean>(resolve => {
    const finish = (leave: boolean) => {
      clearTimeout(timer);
      ipc.removeListener(CONFIRM_LEAVE_ANSWER_CHANNEL, answer);
      window.removeListener('closed', closed);
      pending.delete(window);
      resolve(leave);
    };
    const answer = (_event: IpcMainEvent, reply: { id: string; state: 'asking' | 'leave' | 'stay' }) => {
      if (reply?.id !== id) return;
      if (reply.state !== 'asking') return finish(reply.state === 'leave');
      // The question is on screen; from here the user decides how long it takes.
      clearTimeout(timer);
      if (window.isMinimized()) window.restore();
      window.focus();
    };
    const closed = () => finish(true);
    const timer = setTimeout(() => finish(true), FIRST_ANSWER_MS);
    ipc.on(CONFIRM_LEAVE_ANSWER_CHANNEL, answer);
    window.once('closed', closed);
    window.webContents.send(CONFIRM_LEAVE_CHANNEL, id);
  });
  pending.set(window, question);
  return question;
}

/**
 * Electron silently cancels a reload when a page has unsaved work, and shows nothing. Ask the same question as for
 * closing, then reload. `closing` is true once the window was allowed to close.
 */
export function askBeforeReload(window: BrowserWindow, ipc: Ipc, closing: () => boolean) {
  let reloading = false;
  window.webContents.on('will-prevent-unload', event => {
    // Here preventDefault means: leave the page in spite of its objection.
    if (closing() || reloading) { event.preventDefault(); return; }
    void askToLeave(window, ipc).then(leave => {
      if (!leave || window.isDestroyed() || closing()) return;
      reloading = true;
      window.webContents.once('did-finish-load', () => { reloading = false; });
      window.webContents.reload();
    });
  });
}

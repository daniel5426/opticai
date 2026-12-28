import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createStabilityStore, installStability, recoveryPrompt, reloadAfterPageCrash } from '@/lib/desktop-stability';

let dir: string;
let time: number;
const now = () => time;
const events = () => fs.readFileSync(path.join(dir, 'logs', 'desktop.log'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
const tick = () => new Promise(resolve => setImmediate(resolve));

it.each([['he', 'טען מחדש', 'סגור'], ['en', 'Reload', 'Close'], ['fr', 'Recharger', 'Fermer']])(
  'keeps reload first and cancel second in %s', (locale, reload, close) => {
    expect(recoveryPrompt(locale).buttons).toEqual([reload, close]);
    expect(recoveryPrompt('unknown')).toEqual(recoveryPrompt('he'));
  },
);

it('records failures without exception text, stack traces or helper names', () => {
  const app = Object.assign(new EventEmitter(), { whenReady: () => new Promise(() => {}) });
  const on = vi.spyOn(process, 'on').mockReturnValue(process);
  const stderr = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    installStability(app as any, createStabilityStore(dir, now));
    for (const event of ['uncaughtException', 'unhandledRejection']) {
      const handler = on.mock.calls.find(([name]) => name === event)![1] as Function;
      handler(event === 'uncaughtException' ? new Error('SYNTHETIC_CLIENT') : 'SYNTHETIC_CLIENT');
    }
    app.emit('child-process-gone', {}, { name: 'SYNTHETIC_CLIENT', type: 'GPU', reason: 'crashed', exitCode: 5 });
    expect(events().map(entry => entry.event)).toEqual(['uncaught-exception', 'unhandled-rejection', 'child-process-gone']);
    expect(JSON.stringify(events())).not.toContain('SYNTHETIC_CLIENT');
    expect(stderr).not.toHaveBeenCalled();
  } finally { on.mockRestore(); stderr.mockRestore(); }
});

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prysm-stability-')); time = Date.UTC(2026, 11, 28); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

it('records a run that ended without a normal close, and stays quiet after a normal one', () => {
  createStabilityStore(dir, now).start('1.0.120');
  const second = createStabilityStore(dir, now);
  expect(second.start('1.0.121')).toMatchObject({ version: '1.0.120' });
  expect(events()).toEqual([expect.objectContaining({ event: 'previous-run-ended-unexpectedly', version: '1.0.120' })]);
  second.stop();
  expect(createStabilityStore(dir, now).start('1.0.121')).toBeNull();
});

it('leaves the graphics card alone for a week after repeated graphics crashes', () => {
  const store = createStabilityStore(dir, now);
  store.graphicsCrashed();
  expect(store.graphicsShouldBeOff()).toBe(false);
  store.graphicsCrashed();
  expect(createStabilityStore(dir, now).graphicsShouldBeOff()).toBe(true);
  time += 8 * 24 * 60 * 60 * 1000;
  expect(createStabilityStore(dir, now).graphicsShouldBeOff()).toBe(false);
});

it('never throws when the log cannot be written', () => {
  const file = path.join(dir, 'not-a-folder');
  fs.writeFileSync(file, '');
  const store = createStabilityStore(file, now);
  expect(() => { store.start('1'); store.log('x'); store.graphicsCrashed(); store.graphicsCrashed(); store.beat(); store.stop(); }).not.toThrow();
});

it('starts with graphics off before the app is ready, and ignores helpers that closed normally', () => {
  const store = { graphicsShouldBeOff: () => true, log: vi.fn(), graphicsCrashed: vi.fn(), start: vi.fn(), stop: vi.fn(), beat: vi.fn() };
  const app = Object.assign(new EventEmitter(), { disableHardwareAcceleration: vi.fn(), whenReady: () => new Promise(() => {}), getVersion: () => '1' });
  const on = vi.spyOn(process, 'on').mockReturnValue(process);
  installStability(app as any, store as any);
  on.mockRestore();
  expect(app.disableHardwareAcceleration).toHaveBeenCalled();
  app.emit('child-process-gone', {}, { type: 'GPU', reason: 'clean-exit' });
  expect(store.graphicsCrashed).not.toHaveBeenCalled();
  app.emit('child-process-gone', {}, { type: 'GPU', reason: 'crashed', exitCode: 5 });
  app.emit('child-process-gone', {}, { type: 'Utility', reason: 'crashed', exitCode: 5 });
  expect(store.graphicsCrashed).toHaveBeenCalledTimes(1);
});

it('reloads a crashed page, and asks instead of reloading forever', async () => {
  const window = Object.assign(new EventEmitter(), { webContents: new EventEmitter(), isDestroyed: () => false });
  const load = vi.fn();
  const ask = vi.fn(async () => false);
  reloadAfterPageCrash(window as any, { log: vi.fn(), stop: vi.fn() }, load, ask, now);
  const crash = async (reason = 'crashed') => { window.webContents.emit('render-process-gone', {}, { reason, exitCode: 1 }); await tick(); };
  await crash('clean-exit');
  expect(load).not.toHaveBeenCalled();
  for (let i = 0; i < 4; i++) await crash(i === 0 ? 'oom' : 'crashed');
  expect(load).toHaveBeenCalledTimes(3);
  expect(ask).toHaveBeenCalledTimes(1);
  time += 6 * 60_000;
  await crash();
  expect(load).toHaveBeenCalledTimes(4);
});

import fs from 'node:fs';
import path from 'node:path';
import type { App, BrowserWindow } from 'electron';

/** After this many graphics crashes in one run, the next start leaves the graphics card alone for a while. */
const GRAPHICS_CRASHES_BEFORE_SAFE_START = 2;
const SAFE_GRAPHICS_MS = 7 * 24 * 60 * 60 * 1000;
const HEARTBEAT_MS = 60_000;
const MAX_LOG_BYTES = 200_000;
const MAX_RELOADS = 3;
const RELOAD_WINDOW_MS = 5 * 60_000;

type Run = { version: string; startedAt: string; lastSeenAt: string };

function readJson<T>(file: string): T | null {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) as T; } catch { return null; }
}

/**
 * Records why the desktop app stopped, in `<userData>/logs/desktop.log`. The log holds only process names, reasons and
 * error text: no client data. Every write is best effort, since a full disk must not become another reason to stop.
 */
export function createStabilityStore(userData: string, now: () => number = Date.now) {
  const logs = path.join(userData, 'logs');
  const logFile = path.join(logs, 'desktop.log');
  const runFile = path.join(logs, 'running.json');
  const graphicsFile = path.join(logs, 'graphics-off.json');
  let run: Run | null = null;
  let graphicsCrashes = 0;

  const write = (file: string, text: string) => {
    try { fs.mkdirSync(logs, { recursive: true }); fs.writeFileSync(file, text); } catch { /* best effort */ }
  };
  const log = (event: string, details: Record<string, unknown> = {}) => {
    try {
      fs.mkdirSync(logs, { recursive: true });
      if (fs.existsSync(logFile) && fs.statSync(logFile).size > MAX_LOG_BYTES) fs.renameSync(logFile, `${logFile}.old`);
      fs.appendFileSync(logFile, `${JSON.stringify({ at: new Date(now()).toISOString(), event, ...details })}\n`);
    } catch { /* best effort */ }
  };
  const beat = () => {
    if (!run) return;
    run.lastSeenAt = new Date(now()).toISOString();
    write(runFile, JSON.stringify(run));
  };

  return {
    log,
    beat,
    /** A run that is still marked as running when the next one starts did not close in the normal way. */
    start(version: string) {
      const previous = readJson<Run>(runFile);
      if (previous) log('previous-run-ended-unexpectedly', { ...previous });
      const startedAt = new Date(now()).toISOString();
      run = { version, startedAt, lastSeenAt: startedAt };
      beat();
      return previous;
    },
    stop() {
      run = null;
      try { fs.rmSync(runFile, { force: true }); } catch { /* best effort */ }
    },
    graphicsCrashed() {
      graphicsCrashes += 1;
      if (graphicsCrashes === GRAPHICS_CRASHES_BEFORE_SAFE_START) {
        write(graphicsFile, JSON.stringify({ until: now() + SAFE_GRAPHICS_MS }));
        log('graphics-off-from-next-start');
      }
    },
    graphicsShouldBeOff() {
      return (readJson<{ until?: number }>(graphicsFile)?.until ?? 0) > now();
    },
  };
}

export type StabilityStore = ReturnType<typeof createStabilityStore>;

/** Call before the app is ready: hardware acceleration can only be turned off that early. */
export function installStability(app: App, store: StabilityStore) {
  if (store.graphicsShouldBeOff()) {
    app.disableHardwareAcceleration();
    store.log('started-with-graphics-off');
  }
  app.on('child-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return;
    store.log('child-process-gone', { type: details.type, name: details.name, reason: details.reason, exitCode: details.exitCode });
    if (details.type === 'GPU') store.graphicsCrashed();
  });
  const describe = (error: unknown) => (error instanceof Error ? error.stack || error.message : String(error)).slice(0, 4000);
  process.on('uncaughtException', error => { console.error(error); store.log('uncaught-exception', { error: describe(error) }); });
  process.on('unhandledRejection', error => { console.error(error); store.log('unhandled-rejection', { error: describe(error) }); });

  void app.whenReady().then(() => {
    store.start(app.getVersion());
    setInterval(store.beat, HEARTBEAT_MS).unref();
  });
  app.on('quit', () => store.stop());
}

/** Brings the page back when its process stops, instead of leaving an empty window. */
export function reloadAfterPageCrash(
  window: BrowserWindow, store: Pick<StabilityStore, 'log' | 'stop'>, load: () => void,
  askAgain: () => Promise<boolean>, now: () => number = Date.now,
) {
  let reloads: number[] = [];
  const reload = () => setImmediate(() => { if (!window.isDestroyed()) load(); });
  window.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return;
    store.log('page-process-gone', { reason: details.reason, exitCode: details.exitCode });
    reloads = reloads.filter(at => now() - at < RELOAD_WINDOW_MS);
    if (reloads.length < MAX_RELOADS) {
      reloads.push(now());
      reload();
      return;
    }
    void askAgain().then(again => {
      if (!again) return;
      reloads = [];
      reload();
    });
  });
  window.on('unresponsive', () => store.log('page-not-responding'));
  // Windows is shutting down or signing out: the app is stopped without a quit event.
  window.on('session-end' as 'closed', () => store.stop());
}

import { createHistory, parseHref, type RouterHistory } from '@tanstack/history';

type Blockers = ReturnType<NonNullable<Parameters<typeof createHistory>[0]['getBlockers']>>;

/**
 * The desktop app's in-memory history, with leave questions. The library's own memory history ignores every blocker, so
 * a form with unsaved work was closed without asking.
 */
export function createDesktopHistory(initialEntries: string[]): RouterHistory {
  const newKey = () => Math.random().toString(36).slice(2, 9);
  const entries = [...initialEntries];
  const states: any[] = entries.map((_entry, position) => { const key = newKey(); return { __TSR_index: position, key, __TSR_key: key }; });
  let index = entries.length - 1;
  let blockers: Blockers = [];
  const clamp = (value: number) => Math.min(Math.max(value, 0), entries.length - 1);

  const history = createHistory({
    getLocation: () => parseHref(entries[index], states[index]),
    getLength: () => entries.length,
    pushState: (path, state) => {
      entries.splice(index + 1, entries.length, path);
      states.splice(index + 1, states.length, state);
      index = entries.length - 1;
    },
    replaceState: (path, state) => { entries[index] = path; states[index] = state; },
    back: () => { index = clamp(index - 1); },
    forward: () => { index = clamp(index + 1); },
    go: steps => { index = clamp(index + steps); },
    createHref: path => path,
    getBlockers: () => blockers,
    setBlockers: next => { blockers = next; },
  });

  // The library asks blockers only before a push or a replace; a browser asks for back and forward through its own event.
  const { back, forward, go } = history;
  const asking = async (steps: number, action: 'BACK' | 'FORWARD' | 'GO', ignoreBlocker: boolean | undefined, move: () => void) => {
    const target = clamp(index + steps);
    if (!ignoreBlocker && target !== index) {
      for (const blocker of blockers) {
        if (await blocker.blockerFn({ currentLocation: history.location, nextLocation: parseHref(entries[target], states[target]), action })) return;
      }
    }
    move();
  };
  return Object.assign(history, {
    back: (options?: { ignoreBlocker?: boolean }) => void asking(-1, 'BACK', options?.ignoreBlocker, () => back(options)),
    forward: (options?: { ignoreBlocker?: boolean }) => void asking(1, 'FORWARD', options?.ignoreBlocker, () => forward(options)),
    go: (steps: number, options?: { ignoreBlocker?: boolean }) => void asking(steps, 'GO', options?.ignoreBlocker, () => go(steps, options)),
  });
}

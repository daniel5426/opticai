import type { RecoveryCopy, RecoveryInfo } from './recovery-types';

export type { RecoveryCopy, RecoveryInfo } from './recovery-types';

/** Copies of unsaved work are kept by the desktop app only. In a browser every call answers "nothing". */
const desktop = () => window.electronAPI?.recovery;

const CHANGED = 'prysm:recovery-changed';
const announce = () => window.dispatchEvent(new Event(CHANGED));

export const recoverySupported = () => Boolean(desktop());

export async function saveRecoveryCopy(info: RecoveryInfo, data: string): Promise<boolean> {
  const saved = await desktop()?.save(info, data).catch(() => false) ?? false;
  if (saved) announce();
  return saved;
}

export const listRecoveryCopies = async (clinicId: number): Promise<RecoveryInfo[]> =>
  await desktop()?.list(clinicId).catch(() => []) ?? [];

export const readRecoveryCopy = async (clinicId: number, id: string): Promise<RecoveryCopy | null> =>
  await desktop()?.read(clinicId, id).catch(() => null) ?? null;

export async function removeRecoveryCopy(clinicId: number, id: string): Promise<void> {
  await desktop()?.remove(clinicId, id).catch(() => false);
  announce();
}

export function onRecoveryChanged(listener: () => void): () => void {
  window.addEventListener(CHANGED, listener);
  return () => window.removeEventListener(CHANGED, listener);
}

/** The copy somebody asked to restore from the list, until the page of its record has opened. */
let requested: RecoveryInfo | null = null;
export const requestRestore = (info: RecoveryInfo) => { requested = info; };
export function takeRequestedRestore(matches: (info: RecoveryInfo) => boolean): RecoveryInfo | null {
  if (!requested || !matches(requested)) return null;
  const info = requested;
  requested = null;
  return info;
}

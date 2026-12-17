import { useCallback, useEffect, useRef, useState } from 'react';
import { diffExamDraft, hasExamChanges, type ExamChanges, type ExamDraft } from '@/lib/exam-draft';
import type { ExamWorkspacePayload } from '@/lib/exam-workspace';
import { inputSyncManager } from '@/lib/input-sync-manager';
import { listRecoveryCopies, onRecoveryChanged, readRecoveryCopy, recoverySupported, saveRecoveryCopy, takeRequestedRestore, type RecoveryInfo } from '@/lib/recovery';
import type { ExamSession } from './useExamSave';

/** What a kept copy of an exam contains. */
export interface ExamCopy {
  changes: ExamChanges;
  /** Values that had no place in the exam; shown, never stored by themselves. */
  unplaced?: Record<string, any>;
  creation?: { key: string; payload: ExamWorkspacePayload };
}

type Details = Omit<RecoveryInfo, 'id' | 'form' | 'savedAt' | 'closed'>;

interface UseExamRecoveryParams {
  /** Null while the exam is loading or may not be edited. */
  details: Details | null;
  session: React.MutableRefObject<ExamSession>;
  readDraft: () => { draft: ExamDraft; unplaced: Record<string, any> };
  dirty: boolean;
  /** Changes whenever the form's content does. */
  revision: unknown[];
  onRestore: (copy: ExamCopy) => Promise<boolean>;
}

const IDLE_MS = 1_000;
const LONGEST_WAIT_MS = 5_000;

export const parseExamCopy = (data: string): ExamCopy | null => {
  try {
    const copy = JSON.parse(data);
    return copy?.changes?.components && copy.changes.fields ? copy : null;
  } catch {
    return null;
  }
};

/** Keeps a copy of unsaved exam work on this computer, and offers it when the same exam is opened again. */
export function useExamRecovery({ details, session, readDraft, dirty, revision, onRestore }: UseExamRecoveryParams) {
  const id = useRef<string>(crypto.randomUUID());
  const written = useRef<{ info: RecoveryInfo; data: string } | null>(null);
  const waitingSince = useRef<number | null>(null);
  // Left without saving on purpose: the window may still be open for a moment, and must not offer the work again.
  const abandoned = useRef(false);
  const latest = useRef({ details, readDraft, dirty, onRestore });
  latest.current = { details, readDraft, dirty, onRestore };
  const [found, setFound] = useState<RecoveryInfo[]>([]);

  const write = useCallback(() => {
    waitingSince.current = null;
    const { details: about, readDraft: read } = latest.current;
    if (!about || !recoverySupported()) return;
    const { draft, unplaced } = read();
    const changes = diffExamDraft(session.current.page, draft);
    if (!hasExamChanges(changes) && !Object.keys(unplaced).length) return;
    const copy: ExamCopy = { changes, creation: session.current.creation, ...(Object.keys(unplaced).length && { unplaced }) };
    const info: RecoveryInfo = { ...about, id: id.current, form: 'exam', savedAt: Date.now() };
    written.current = { info, data: JSON.stringify(copy) };
    void saveRecoveryCopy(info, written.current.data);
  }, [session]);

  /** The work is safe, or its owner left it on purpose. The copy stays in the list and is no longer offered. */
  const close = useCallback((closed: NonNullable<RecoveryInfo['closed']>) => {
    if (closed === 'discarded') { write(); abandoned.current = true; }
    const copy = written.current;
    written.current = null;
    waitingSince.current = null;
    id.current = crypto.randomUUID();
    if (copy) void saveRecoveryCopy({ ...copy.info, closed }, copy.data);
  }, [write]);

  const ready = details !== null;
  useEffect(() => {
    abandoned.current = false;
    if (!dirty || !ready || !recoverySupported()) { waitingSince.current = null; return; }
    waitingSince.current ??= Date.now();
    const wait = Math.max(0, Math.min(IDLE_MS, waitingSince.current + LONGEST_WAIT_MS - Date.now()));
    const timer = setTimeout(write, wait);
    return () => clearTimeout(timer);
  }, [dirty, ready, write, ...revision]);

  // A reload or a closing window does not wait for the timer.
  useEffect(() => {
    const keep = () => {
      if (!latest.current.dirty || abandoned.current) return;
      inputSyncManager.flush();
      write();
    };
    window.addEventListener('beforeunload', keep);
    return () => window.removeEventListener('beforeunload', keep);
  }, [write]);

  const clinicId = details?.clinicId;
  const clientId = details?.clientId;
  const recordId = details?.recordId;
  const matches = useCallback((info: RecoveryInfo) => info.form === 'exam' && info.clientId === clientId && info.recordId === recordId, [clientId, recordId]);

  const restore = useCallback(async (info: RecoveryInfo) => {
    const stored = await readRecoveryCopy(info.clinicId, info.id);
    const copy = stored && parseExamCopy(stored.data);
    if (!copy || !await latest.current.onRestore(copy)) return false;
    // Work continues in the same copy. One that was saved or left before stays as it was.
    if (!info.closed) {
      id.current = info.id;
      written.current = { info, data: stored!.data };
    }
    setFound(current => current.filter(item => item.id !== info.id));
    return true;
  }, []);

  useEffect(() => {
    if (clinicId === undefined || !recoverySupported()) { setFound([]); return; }
    let current = true;
    const look = async () => {
      const copies = await listRecoveryCopies(clinicId);
      if (current) setFound(copies.filter(info => matches(info) && !info.closed && info.id !== id.current));
    };
    void look();
    const requested = takeRequestedRestore(matches);
    if (requested) void restore(requested);
    const stop = onRecoveryChanged(() => void look());
    return () => { current = false; stop(); };
  }, [clinicId, matches, restore]);

  const discard = useCallback(async (info: RecoveryInfo) => {
    const stored = await readRecoveryCopy(info.clinicId, info.id);
    if (stored) await saveRecoveryCopy({ ...info, closed: 'discarded' }, stored.data);
  }, []);

  return { found, restore, discard, write, close };
}

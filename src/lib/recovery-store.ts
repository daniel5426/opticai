import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { RecoveryCopy, RecoveryInfo } from './recovery-types';

export const RECOVERY_MAX_AGE_MS = 7 * 24 * 60 * 60_000;
const MAX_COPIES = 300;
const MAX_BYTES = 8 * 1024 * 1024;
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Protects the key with the operating system account. */
export interface KeyProtection {
  wrap: (text: string) => Buffer;
  unwrap: (data: Buffer) => string;
}

/**
 * Copies of unsaved work on this computer: one encrypted file each, kept for seven days. A failure here must never
 * disturb the form, so every call answers instead of throwing.
 */
export function createRecoveryStore(directory: string, protection: KeyProtection, now: () => number = Date.now) {
  let key: Buffer | null = null;
  let copies: Map<string, RecoveryInfo> | null = null;
  const fileOf = (id: string) => path.join(directory, `${id}.copy`);

  const writeFile = (target: string, content: Buffer) => {
    const temporary = `${target}.tmp`;
    fs.writeFileSync(temporary, content, { mode: 0o600 });
    fs.renameSync(temporary, target);
  };

  const loadKey = (): Buffer => {
    if (key) return key;
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const keyFile = path.join(directory, 'key');
    if (fs.existsSync(keyFile)) {
      try {
        const stored = Buffer.from(protection.unwrap(fs.readFileSync(keyFile)), 'base64');
        if (stored.length === 32) return key = stored;
      } catch { /* Another operating system account wrote it; its copies cannot be read here. */ }
    }
    const created = randomBytes(32);
    writeFile(keyFile, protection.wrap(created.toString('base64')));
    return key = created;
  };

  const encrypt = (copy: RecoveryCopy) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', loadKey(), iv);
    const body = Buffer.concat([cipher.update(JSON.stringify(copy), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]);
  };

  const readCopy = (id: string): RecoveryCopy | null => {
    try {
      const content = fs.readFileSync(fileOf(id));
      const decipher = createDecipheriv('aes-256-gcm', loadKey(), content.subarray(0, 12));
      decipher.setAuthTag(content.subarray(12, 28));
      return JSON.parse(Buffer.concat([decipher.update(content.subarray(28)), decipher.final()]).toString('utf8'));
    } catch {
      return null;
    }
  };

  const forget = (id: string) => {
    copies?.delete(id);
    fs.rmSync(fileOf(id), { force: true });
  };

  const prune = (known: Map<string, RecoveryInfo>) => {
    // Over the limit, copies of work that was saved or given up go first.
    const newest = [...known.values()].sort((a, b) => Number(Boolean(a.closed)) - Number(Boolean(b.closed)) || b.savedAt - a.savedAt);
    newest.forEach((info, index) => {
      if (index >= MAX_COPIES || now() - info.savedAt > RECOVERY_MAX_AGE_MS) forget(info.id);
    });
  };

  const load = () => {
    if (!copies) {
      loadKey();
      copies = new Map();
      for (const name of fs.readdirSync(directory)) {
        const id = name.replace(/\.copy(\.tmp)?$/, '');
        if (!ID.test(id)) continue;
        const copy = name.endsWith('.copy') ? readCopy(id) : null;
        if (copy?.info?.id === id) copies.set(id, copy.info);
        else fs.rmSync(path.join(directory, name), { force: true });
      }
    }
    prune(copies);
    return copies;
  };

  const safely = <T>(fallback: T, work: () => T): T => {
    try { return work(); } catch (error) {
      console.warn('[Recovery] Unavailable:', error instanceof Error ? error.message : 'unknown error');
      return fallback;
    }
  };

  return {
    save: (info: RecoveryInfo, data: string) => safely(false, () => {
      if (!ID.test(info.id) || !Number.isInteger(info.clinicId) || typeof data !== 'string' || data.length > MAX_BYTES) return false;
      const known = load();
      if (known.has(info.id) && known.get(info.id)!.clinicId !== info.clinicId) return false;
      writeFile(fileOf(info.id), encrypt({ info, data }));
      known.set(info.id, info);
      prune(known);
      return true;
    }),
    list: (clinicId: number) => safely<RecoveryInfo[]>([], () =>
      [...load().values()].filter(info => info.clinicId === clinicId).sort((a, b) => b.savedAt - a.savedAt)),
    read: (clinicId: number, id: string) => safely<RecoveryCopy | null>(null, () =>
      load().get(id)?.clinicId === clinicId ? readCopy(id) : null),
    remove: (clinicId: number, id: string) => safely(false, () => {
      if (load().get(id)?.clinicId !== clinicId) return false;
      forget(id);
      return true;
    }),
  };
}

export type RecoveryStore = ReturnType<typeof createRecoveryStore>;

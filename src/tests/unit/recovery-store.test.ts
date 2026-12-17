import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createRecoveryStore, RECOVERY_MAX_AGE_MS } from '@/lib/recovery-store';

const seal = (account: string) => ({ wrap: (text: string) => Buffer.from(`${account}:${text}`),
  unwrap: (data: Buffer) => { const [owner, text] = data.toString().split(':'); if (owner !== account) throw new Error('not yours'); return text; } });
const copy = (clinicId: number, savedAt = 1_000) => ({ id: crypto.randomUUID(), form: 'exam' as const, clinicId, clientId: 2, clientName: 'Synthetic client',
  recordId: 7, title: 'Glasses', userName: 'Worker', savedAt });
let directory: string;
beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-')); });
afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

it('keeps a copy across restarts, without readable patient data on disk', () => {
  const info = copy(3);
  expect(createRecoveryStore(directory, seal('me'), () => 2_000).save(info, '{"note":"allergic to drops"}')).toBe(true);
  const reopened = createRecoveryStore(directory, seal('me'), () => 2_000);
  expect(reopened.list(3)).toEqual([info]);
  expect(reopened.read(3, info.id)).toEqual({ info, data: '{"note":"allergic to drops"}' });
  const raw = fs.readdirSync(directory).map(name => fs.readFileSync(path.join(directory, name)).toString('latin1')).join('');
  expect(raw).not.toContain('allergic');
  expect(raw).not.toContain('Synthetic');
});

it('shows each clinic only its own copies', () => {
  const store = createRecoveryStore(directory, seal('me'), () => 2_000);
  const info = copy(3);
  store.save(info, '{}');
  expect(store.list(4)).toEqual([]);
  expect(store.read(4, info.id)).toBeNull();
  expect(store.remove(4, info.id)).toBe(false);
  expect(store.save({ ...info, clinicId: 4 }, '{}')).toBe(false);
  expect(store.remove(3, info.id)).toBe(true);
  expect(fs.readdirSync(directory)).toEqual(['key']);
});

it('deletes copies after seven days and keeps a limited number', () => {
  let now = 1_000;
  const store = createRecoveryStore(directory, seal('me'), () => now);
  const old = copy(3, 1_000);
  store.save(old, '{}');
  now += RECOVERY_MAX_AGE_MS;
  expect(store.list(3)).toHaveLength(1);
  now += 1;
  expect(store.list(3)).toHaveLength(0);
  for (let index = 0; index < 305; index += 1) store.save(copy(3, now + index), '{}');
  expect(store.list(3)).toHaveLength(300);
});

it('lets go of copies of saved work before work that was never saved', () => {
  const store = createRecoveryStore(directory, seal('me'));
  const unsaved = copy(3, Date.now() - 60_000);
  store.save(unsaved, '{}');
  for (let index = 0; index < 305; index += 1) store.save({ ...copy(3, Date.now()), closed: 'saved' }, '{}');
  expect(store.list(3)).toHaveLength(300);
  expect(store.read(3, unsaved.id)).not.toBeNull();
});

it('survives damaged files, another account and bad input', () => {
  const info = copy(3);
  createRecoveryStore(directory, seal('me'), () => 2_000).save(info, '{}');
  fs.writeFileSync(path.join(directory, `${crypto.randomUUID()}.copy`), 'damaged');
  fs.writeFileSync(path.join(directory, `${crypto.randomUUID()}.copy.tmp`), 'half written');
  expect(createRecoveryStore(directory, seal('me'), () => 2_000).list(3)).toEqual([info]);
  const other = createRecoveryStore(directory, seal('someone else'), () => 2_000);
  expect(other.list(3)).toEqual([]);
  const next = copy(3);
  expect(other.save(next, '{}')).toBe(true);
  expect(other.list(3)).toEqual([next]);
  expect(other.save({ ...info, id: '../../escape' }, '{}')).toBe(false);
  expect(createRecoveryStore('/dev/null/nowhere', seal('me')).save(info, '{}')).toBe(false);
});

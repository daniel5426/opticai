import path from 'node:path';
import { app, ipcMain, safeStorage, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { createRecoveryStore, type KeyProtection, type RecoveryStore } from './recovery-store';

/**
 * Windows ties the key to the signed-in Windows account. The macOS build is not signed, so its keychain would ask for a
 * password after every update; there the key is a private file in the app's own folder.
 */
function protection(): KeyProtection | null {
  if (process.platform !== 'win32') return { wrap: text => Buffer.from(text), unwrap: data => data.toString() };
  return safeStorage.isEncryptionAvailable() ? { wrap: text => safeStorage.encryptString(text), unwrap: data => safeStorage.decryptString(data) } : null;
}

export function installRecovery(getWindow: () => BrowserWindow | null) {
  let store: RecoveryStore | null | undefined;
  const open = () => {
    if (store === undefined) {
      const key = protection();
      store = key && createRecoveryStore(path.join(app.getPath('userData'), 'recovery'), key);
    }
    return store;
  };
  const handle = <T>(name: string, fallback: T, work: (store: RecoveryStore, ...args: any[]) => T) => {
    ipcMain.handle(`recovery:${name}`, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      const contents = getWindow()?.webContents;
      if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame) throw new Error('Denied');
      const ready = open();
      return ready ? work(ready, ...args) : fallback;
    });
  };
  handle('available', false, () => true);
  handle('save', false, (ready, info, data) => ready.save(info, data));
  handle('list', [], (ready, clinicId) => ready.list(clinicId));
  handle('read', null, (ready, clinicId, id) => ready.read(clinicId, id));
  handle('remove', false, (ready, clinicId, id) => ready.remove(clinicId, id));
}

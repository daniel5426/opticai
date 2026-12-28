import { contextBridge, ipcRenderer } from 'electron';

// The native recovery dialog must know the language before the renderer exits.
window.addEventListener('DOMContentLoaded', () => {
  const root = document.documentElement;
  const publish = () => ipcRenderer.send('desktop-recovery-locale', root.lang);
  new MutationObserver(publish).observe(root, { attributes: true, attributeFilter: ['lang'] });
  publish();
}, { once: true });

console.log('[Preload] Script loading...');

// Expose theme functionality
contextBridge.exposeInMainWorld('themeMode', {
  current: () => ipcRenderer.invoke('theme-mode:current'),
  toggle: () => ipcRenderer.invoke('theme-mode:toggle'),
  dark: () => ipcRenderer.invoke('theme-mode:dark'),
  light: () => ipcRenderer.invoke('theme-mode:light'),
  system: () => ipcRenderer.invoke('theme-mode:system'),
});

console.log('[Preload] themeMode exposed to window');

// Expose window controls
contextBridge.exposeInMainWorld('electronWindow', {
  minimize: () => ipcRenderer.invoke('window:minimize'),
  maximize: () => ipcRenderer.invoke('window:maximize'),
  close: () => ipcRenderer.invoke('window:close'),
});

// Expose APIs to renderer process
contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  agentFetch: async (request: { id: string }, onChunk: (chunk: number[]) => void, onEnd: (error: string | null) => void) => {
    const chunkEvent = `prysm-agent-chunk:${request.id}`;
    const endEvent = `prysm-agent-end:${request.id}`;
    const chunk = (_event: unknown, value: number[]) => {
      Promise.resolve(onChunk(value)).finally(() => ipcRenderer.send('prysm-agent-ack', request.id)).catch(() => {});
    };
    const end = (_event: unknown, error: string | null) => {
      ipcRenderer.removeListener(chunkEvent, chunk);
      ipcRenderer.removeListener(endEvent, end);
      onEnd(error);
    };
    ipcRenderer.on(chunkEvent, chunk);
    ipcRenderer.once(endEvent, end);
    try { return await ipcRenderer.invoke('prysm-agent-fetch', request); }
    catch (error) { ipcRenderer.removeListener(chunkEvent, chunk); ipcRenderer.removeListener(endEvent, end); throw error; }
  },
  agentFetchAbort: (id: string) => ipcRenderer.invoke('prysm-agent-abort', id),

  // Generic DB Operation
  db: (method: string, ...args: any[]) => ipcRenderer.invoke('db-operation', method, ...args),

  // Server Mode operations
  startServerMode: () => ipcRenderer.invoke('start-server-mode'),
  stopServerMode: () => ipcRenderer.invoke('stop-server-mode'),
  getServerInfo: () => ipcRenderer.invoke('get-server-info'),

  // AI moved to backend; no AI IPC exposed

  // Chat operations - These are now handled by the API backend
  createChat: (title: string) => ipcRenderer.invoke('chat-create', title),
  getChatById: (id: number) => ipcRenderer.invoke('chat-get-by-id', id),
  getChatMessages: (chatId: number) => ipcRenderer.invoke('chat-get-messages', chatId),
  createChatMessage: (messageData: any) => ipcRenderer.invoke('chat-create-message', messageData),

  // Campaign operations
  campaignSchedulerStatus: () => ipcRenderer.invoke('campaign-scheduler-status'),
  campaignSchedulerRestart: () => ipcRenderer.invoke('campaign-scheduler-restart'),
  campaignExecuteTest: (campaignId: number) => ipcRenderer.invoke('campaign-execute-test', campaignId),
  campaignExecuteFull: (campaignId: number) => ipcRenderer.invoke('campaign-execute-full', campaignId),
  campaignGetTargetClients: (campaignId: number) => ipcRenderer.invoke('campaign-get-target-clients', campaignId),
  campaignValidate: (campaignId: number) => ipcRenderer.invoke('campaign-validate', campaignId),

  // Google OAuth and Calendar operations
  googleOAuthAuthenticate: (locale?: string) => ipcRenderer.invoke('google-oauth-authenticate', locale),
  googleOAuthCodeReceived: (code: string) => ipcRenderer.invoke('google-oauth-code-received', code),
  googleOAuthCancel: () => ipcRenderer.invoke('google-oauth-cancel'),
  googleOAuthRefreshToken: (refreshToken: string) => ipcRenderer.invoke('google-oauth-refresh-token', refreshToken),
  googleOAuthValidateTokens: (tokens: any) => ipcRenderer.invoke('google-oauth-validate-tokens', tokens),

  // Client operations
  getClients: () => ipcRenderer.invoke('db-get-clients'),

  // Update operations
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  downloadUpdate: () => ipcRenderer.invoke('download-update'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  openUpdateDownloadPage: () => ipcRenderer.invoke('open-update-download-page'),
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  openExternalAuthUrl: (url: string) => ipcRenderer.invoke('open-external-auth-url', url),
  openUrlInChrome: (url: string) => ipcRenderer.invoke('open-url-in-chrome', url),
  softOpticScan: () => ipcRenderer.invoke('softoptic-scan'),
  softOpticExport: (payload: { candidate: any; sqlAnywhereBin?: string; includeDocuments?: boolean; clientImportLimit?: number | null; clientAccountCode?: string | null }) => ipcRenderer.invoke('softoptic-export', payload),
  softOpticStartExport: (payload: { clinicId?: number; candidate: any; sqlAnywhereBin?: string; includeDocuments?: boolean; clientImportLimit?: number | null; clientAccountCode?: string | null }) => ipcRenderer.invoke('softoptic-start-export', payload),
  softOpticExportStatus: (payload: { jobId: string }) => ipcRenderer.invoke('softoptic-export-status', payload),
  softOpticUploadBundle: (payload: { apiBaseUrl: string; jobId: string; zipPath: string; accessToken: string }) => ipcRenderer.invoke('softoptic-upload-bundle', payload),
  softOpticUploadStatus: (payload: { jobId: string }) => ipcRenderer.invoke('softoptic-upload-status', payload),
  migrationScan: (payload: { sourceSystem: "softoptic" | "optitech" | "opticplus"; inputPath?: string }) => ipcRenderer.invoke('migration-scan', payload),
  migrationSelectSource: (payload: { kind: "file" | "folder" }) => ipcRenderer.invoke('migration-select-source', payload),
  migrationStartFullScan: (payload: { sourceSystem: "optitech" }) => ipcRenderer.invoke('migration-start-full-scan', payload),
  migrationFullScanStatus: (payload: { jobId: string }) => ipcRenderer.invoke('migration-full-scan-status', payload),
  migrationCancelFullScan: (payload: { jobId: string }) => ipcRenderer.invoke('migration-cancel-full-scan', payload),
  migrationStartExport: (payload: any) => ipcRenderer.invoke('migration-start-export', payload),
  migrationExportStatus: (payload: { jobId: string }) => ipcRenderer.invoke('migration-export-status', payload),
  migrationUploadBundle: (payload: { apiBaseUrl: string; jobId: string; zipPath: string; accessToken: string }) => ipcRenderer.invoke('migration-upload-bundle', payload),
  migrationUploadStatus: (payload: { jobId: string }) => ipcRenderer.invoke('migration-upload-status', payload),
  printHtmlSilently: (html: string) => ipcRenderer.invoke('print-html-silently', html),
  listPrinters: () => ipcRenderer.invoke('print-list-printers'),
  printDocument: (payload: import('./lib/print/print-types').PrintDocumentPayload) => ipcRenderer.invoke('print-document', payload),
  exportHtmlToPdf: (payload: { html: string; defaultFileName: string }) => ipcRenderer.invoke('export-html-to-pdf', payload),
  recovery: {
    available: () => ipcRenderer.invoke('recovery:available'),
    save: (info: import('./lib/recovery-types').RecoveryInfo, data: string) => ipcRenderer.invoke('recovery:save', info, data),
    list: (clinicId: number) => ipcRenderer.invoke('recovery:list', clinicId),
    read: (clinicId: number, id: string) => ipcRenderer.invoke('recovery:read', clinicId, id),
    remove: (clinicId: number, id: string) => ipcRenderer.invoke('recovery:remove', clinicId, id),
  },
  onConfirmLeave: (callback: (asking: () => void) => Promise<boolean>) => {
    const handler = async (_event: unknown, id: string) => {
      const answer = (state: 'asking' | 'leave' | 'stay') => ipcRenderer.send('app:confirm-leave:answer', { id, state });
      // A page that cannot answer must not trap the user in the app.
      const leave = await callback(() => answer('asking')).catch(() => true);
      answer(leave ? 'leave' : 'stay');
    };
    ipcRenderer.on('app:confirm-leave', handler);
    return () => ipcRenderer.removeListener('app:confirm-leave', handler);
  },
  onUserLogoutBeforeClose: (callback: () => Promise<void> | void) => {
    const handler = async () => {
      try {
        await callback();
      } finally {
        ipcRenderer.send('app:user-logout-before-close:done');
      }
    };
    ipcRenderer.on('app:user-logout-before-close', handler);
    return () => ipcRenderer.removeListener('app:user-logout-before-close', handler);
  },
  onMessagingTopupReturn: (callback: (topup: { id: string; company: boolean }) => void) => {
    let listening = true;
    const receive = async () => {
      const topup = await ipcRenderer.invoke('messaging-topup-return:consume').catch(() => undefined);
      if (listening && typeof topup?.id === 'string') callback(topup);
    };
    const notify = () => { if (listening) void receive(); };
    ipcRenderer.on('messaging-topup-return', notify);
    queueMicrotask(notify);
    return () => {
      listening = false;
      ipcRenderer.removeListener('messaging-topup-return', notify);
    };
  },
  onAuthCallbackUrl: (callback: (url: string) => void) => {
    ipcRenderer.on('auth-callback-url', (_event, url) => callback(url));
    return () => ipcRenderer.removeAllListeners('auth-callback-url');
  },
  
  onDownloadProgress: (callback: (progress: any) => void) => {
    ipcRenderer.on('download-progress', (_, progress) => callback(progress));
    return () => ipcRenderer.removeAllListeners('download-progress');
  },
  onUpdateDownloaded: (callback: (info: any) => void) => {
    ipcRenderer.on('update-downloaded', (_, info) => callback(info));
    return () => ipcRenderer.removeAllListeners('update-downloaded');
  },
});

// Load environment variables from .env file
import dotenv from 'dotenv';
import fs from 'fs';
import path from "path";
import { spawn } from "child_process";
import { createHash, randomUUID } from "crypto";
import { parse as parseCsv } from "csv-parse/sync";
import http from "http";
import https from "https";
import { installAgentTransport } from './lib/agent-native-transport';
import { messagingTopupFromAppUrl } from './lib/messaging-topup-return';
import { askBeforeReload, askToLeave } from './lib/desktop-leave-guard';
import { installRecovery } from './lib/desktop-recovery';
import { createStabilityStore, installStability, recoveryPrompt, reloadAfterPageCrash } from './lib/desktop-stability';

// Load the appropriate .env file based on environment
if (process.env.NODE_ENV === 'production') {
  // In production, load the packaged runtime env for the current platform.
  const runtimeEnvFile = process.platform === 'win32'
    ? '.env.windows.production'
    : '.env.production';
  const envPath = path.join(process.resourcesPath, runtimeEnvFile);
  dotenv.config({ path: envPath });
  console.log('Loading production environment from:', envPath);
} else {
  // In development, load .env.development or .env
  dotenv.config({ path: '.env.development' });
  dotenv.config(); // Fallback to .env if .env.development doesn't exist
  console.log('Loading development environment');
}

import { app, BrowserWindow, ipcMain, dialog, shell, Menu } from "electron";
import { autoUpdater } from "electron-updater";
import { GoogleOAuthService } from './lib/google/google-oauth';
import { listPrinters, printDocument, printOnDefaultPrinter } from './lib/desktop-printing';
import { pruneSoftOpticExport } from "./lib/softoptic-prune";
import { discoverOpticPlus, prepareOpticPlusInput, exportOpticPlus, type OpticPlusCandidate } from "./lib/opticplus-export";
import registerListeners from "./helpers/ipc/listeners-register";
import { installFieldContextMenu } from "./helpers/field-context-menu";
import {
  installExtension,
  REACT_DEVELOPER_TOOLS,
} from "electron-devtools-installer";
// Express server removed - using FastAPI backend instead
// import express from "express";
// import cors from "cors";
// import { Server } from "http";
import os from "os";

import { apiClient } from "./lib/api-client";
// Import will be done dynamically to allow hot reload

const inDevelopment = process.env.NODE_ENV === "development";
const isStagingBuild = process.env.APP_ENVIRONMENT === 'staging';
const isWindows = process.platform === 'win32';
let mainWindow: BrowserWindow | null = null; // Store reference to the main window
const APP_PROFILE_NAME = process.env.APP_PROFILE_NAME || 'Prysm';
const AUTH_PROTOCOL = process.env.AUTH_PROTOCOL || 'prysm';
let pendingMessagingTopup: ReturnType<typeof messagingTopupFromAppUrl>;
const APP_USER_LOGOUT_BEFORE_CLOSE_CHANNEL = 'app:user-logout-before-close';
const APP_USER_LOGOUT_BEFORE_CLOSE_DONE_CHANNEL = 'app:user-logout-before-close:done';
let allowWindowCloseAfterUserLogout = false;
let windowCloseLogoutInProgress = false;
let leaveConfirmed = false;

function forwardAppCallbackUrl(url: string) {
  const topup = messagingTopupFromAppUrl(url, AUTH_PROTOCOL);
  if (topup) {
    pendingMessagingTopup = topup;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('messaging-topup-return');
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
    return;
  }
  if (!url.startsWith(`${AUTH_PROTOCOL}://auth/callback`)) return;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('auth-callback-url', url);
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
}

app.on('open-url', (event, url) => {
  event.preventDefault();
  forwardAppCallbackUrl(url);
});

function hasPersistedBrowserState(dirPath: string): boolean {
  return fs.existsSync(path.join(dirPath, 'Local Storage', 'leveldb'));
}

function copyProfileIfNeeded(fromDir: string, toDir: string): boolean {
  if (!fs.existsSync(fromDir) || hasPersistedBrowserState(toDir) || !hasPersistedBrowserState(fromDir)) {
    return false;
  }

  fs.mkdirSync(toDir, { recursive: true });
  fs.cpSync(fromDir, toDir, {
    recursive: true,
    dereference: true,
    errorOnExist: false,
    force: false,
  });

  return true;
}

function configureAppStoragePaths() {
  app.setName(APP_PROFILE_NAME);
  if (!app.isPackaged && process.env.PRYSM_DEV_DATA_DIR) {
    const isolated = path.resolve(process.env.PRYSM_DEV_DATA_DIR);
    fs.mkdirSync(isolated, { recursive: true });
    app.setPath('userData', isolated);
    app.setPath('sessionData', isolated);
    return;
  }

  const appDataPath = app.getPath('appData');
  const stableUserDataPath = path.join(appDataPath, APP_PROFILE_NAME);
  const stableSessionDataPath = stableUserDataPath;

  const legacyPaths = [
    path.join(appDataPath, 'OpticAI'),
    path.join(appDataPath, 'opticai'),
    path.join(appDataPath, 'Electron'),
  ];

  for (const legacyPath of legacyPaths) {
    try {
      if (copyProfileIfNeeded(legacyPath, stableUserDataPath)) {
        console.log('[Storage] Migrated browser profile from:', legacyPath);
        break;
      }
    } catch (error) {
      console.warn('[Storage] Failed to migrate browser profile from:', legacyPath, error);
    }
  }

  app.setPath('userData', stableUserDataPath);
  app.setPath('sessionData', stableSessionDataPath);
}

configureAppStoragePaths();

const stability = createStabilityStore(app.getPath('userData'));
const singleInstanceLock = app.requestSingleInstanceLock();
if (!singleInstanceLock) {
  app.quit();
} else {
  installStability(app, stability);
  app.on('second-instance', (_event, argv) => {
    const callbackUrl = argv.find(arg => arg.startsWith(`${AUTH_PROTOCOL}://`));
    if (callbackUrl) forwardAppCallbackUrl(callbackUrl);
  });
  const initialCallback = process.argv.find(arg => arg.startsWith(`${AUTH_PROTOCOL}://messaging/`));
  if (initialCallback) forwardAppCallbackUrl(initialCallback);
}

app.setAsDefaultProtocolClient(AUTH_PROTOCOL);

function getWindowsDownloadPageUrl() {
  return process.env.DOWNLOAD_PAGE_URL?.trim() || '';
}

async function openWindowsDownloadPage(version?: string) {
  const basePageUrl = getWindowsDownloadPageUrl();
  if (!basePageUrl) {
    return {
      success: false,
      error: 'Download page URL is not configured'
    };
  }

  const url = new URL(basePageUrl);
  if (version) {
    url.searchParams.set('version', version);
  }

  await shell.openExternal(url.toString());

  return {
    success: true,
    url: url.toString()
  };
}

async function openUrlInChrome(url: string) {
  const parsedUrl = new URL(url);
  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    throw new Error('Only HTTP and HTTPS URLs can be opened in Chrome');
  }

  const targetUrl = parsedUrl.toString();
  const getWindowsChromeExecutables = () => {
    const installRoots = [
      process.env.ProgramFiles,
      process.env['PROGRAMFILES(X86)'],
      process.env.ProgramW6432,
      process.env.LOCALAPPDATA,
    ].filter(Boolean) as string[];

    return [...new Set(installRoots.map((root) => path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe')))]
      .filter((chromePath) => fs.existsSync(chromePath));
  };

  const spawnDetached = (command: string, args: string[]) => new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });

    child.once('error', reject);
    child.once('spawn', resolve);
    child.unref();
  });

  const openWithChrome = () => new Promise<void>((resolve, reject) => {
    const candidates = process.platform === 'darwin'
      ? [{ command: 'open', args: ['-a', 'Google Chrome', targetUrl] }]
      : process.platform === 'win32'
        ? getWindowsChromeExecutables().map((command) => ({ command, args: [targetUrl] }))
        : [
            { command: 'google-chrome', args: [targetUrl] },
            { command: 'google-chrome-stable', args: [targetUrl] },
            { command: 'chromium', args: [targetUrl] },
            { command: 'chromium-browser', args: [targetUrl] },
          ];

    let index = 0;
    const tryNext = () => {
      const candidate = candidates[index];
      if (!candidate) {
        reject(new Error('Google Chrome was not found'));
        return;
      }

      index += 1;
      if (process.platform === 'win32') {
        spawnDetached(candidate.command, candidate.args).then(resolve, tryNext);
        return;
      }

      const child = spawn(candidate.command, candidate.args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });

      child.once('error', tryNext);
      child.once('exit', (code) => {
        if (code === 0 || process.platform === 'win32') {
          resolve();
        } else {
          tryNext();
        }
      });
      child.unref();
    };

    tryNext();
  });

  try {
    await openWithChrome();
  } catch (error) {
    console.warn('[ExternalLink] Failed to open Chrome, falling back to default browser:', error);
    await shell.openExternal(targetUrl);
  }

  return true;
}

function waitForUserLogoutBeforeClose(window: BrowserWindow, timeoutMs = 3000): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      ipcMain.removeListener(APP_USER_LOGOUT_BEFORE_CLOSE_DONE_CHANNEL, finish);
      resolve();
    };
    const timeout = setTimeout(finish, timeoutMs);
    ipcMain.once(APP_USER_LOGOUT_BEFORE_CLOSE_DONE_CHANNEL, finish);
    window.webContents.send(APP_USER_LOGOUT_BEFORE_CLOSE_CHANNEL);
  });
}

function addUserLogoutOnWindowClose(window: BrowserWindow) {
  window.on('close', async (event) => {
    if (allowWindowCloseAfterUserLogout || windowCloseLogoutInProgress || window.webContents.isDestroyed()) {
      return;
    }

    event.preventDefault();
    windowCloseLogoutInProgress = true;
    const leave = leaveConfirmed || await askToLeave(window, ipcMain);
    leaveConfirmed = false;
    if (!leave) {
      windowCloseLogoutInProgress = false;
      return;
    }
    try {
      await waitForUserLogoutBeforeClose(window);
    } catch (error) {
      console.warn('[AppClose] Failed to logout user before close:', error);
    } finally {
      allowWindowCloseAfterUserLogout = true;
      windowCloseLogoutInProgress = false;
      if (!window.isDestroyed()) {
        window.close();
      }
    }
  });
}

/** False when the user stays to save. After a yes, the window closes without asking again. */
async function confirmRestartForUpdate(): Promise<boolean> {
  leaveConfirmed = await askToLeave(mainWindow, ipcMain);
  // The window closes at once. If the installer could not start, the app stays open and must ask again later.
  if (leaveConfirmed) setTimeout(() => { leaveConfirmed = false; }, 10_000);
  return leaveConfirmed;
}

// Performance optimizations for production
if (!inDevelopment) {
  // Enable hardware acceleration (enabled by default, but explicit for clarity)
  // app.disableHardwareAcceleration() // DON'T call this - we WANT hardware acceleration
  
  // Keep Chromium's software rendering and GPU sandbox on. Without the software fallback, a few graphics driver
  // crashes end the whole app at once ("GPU process isn't usable. Goodbye.").
}

// Configure auto-updater
console.log('Main: Configuring auto-updater');
autoUpdater.autoDownload = false; // We'll prompt the user first
autoUpdater.autoInstallOnAppQuit = true;
console.log('Main: autoUpdater.autoDownload =', autoUpdater.autoDownload);
console.log('Main: autoUpdater.autoInstallOnAppQuit =', autoUpdater.autoInstallOnAppQuit);

// Set update server for public GitHub releases.
console.log('Main: Setting up update server, inDevelopment =', inDevelopment);
if (isStagingBuild) {
  console.log('Main: Skipping auto-updater setup for staging build');
} else if (!inDevelopment) {
  try {
    const updateConfig: any = {
      provider: 'github',
      owner: 'daniel5426',
      repo: 'opticai'
    };

    console.log('Main: Setting feed URL with config:', updateConfig);
    autoUpdater.setFeedURL(updateConfig);
    console.log('Main: Auto-updater configured for public GitHub releases');
  } catch (error) {
    console.error('Main: Error setting up auto-updater:', error);
  }
} else {
  console.log('Main: Skipping auto-updater setup in development mode');
}

// Server Mode Variables - REMOVED (using FastAPI backend instead)
// let expressApp: express.Application | null = null;
// let httpServer: Server | null = null;
// const SERVER_PORT = 3000;

// AI handlers removed; AI now handled in backend

// Express server functions removed - using FastAPI backend instead

function createWindow() {
  // Don't create a new window if one already exists
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    return mainWindow;
  }

  
  const preload = path.join(__dirname, "preload.js");
  if (isWindows) {
    Menu.setApplicationMenu(null);
  }
  allowWindowCloseAfterUserLogout = false;
  windowCloseLogoutInProgress = false;

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    ...(isWindows
      ? {
          titleBarStyle: 'hidden' as const,
          titleBarOverlay: {
            color: '#00000000',
            symbolColor: '#111827',
            height: 32,
          },
          autoHideMenuBar: true,
        }
      : {}),
    webPreferences: {
      devTools: true, // Enable DevTools in both development and production for debugging
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,

      preload: preload,
    },
  });
  registerListeners(mainWindow);
  // Shift/Ctrl/middle-click on an in-app link (or a modifier key stuck in a
  // remote-desktop session) asks Chromium for a new window. In the packaged app
  // that loads file:///<route>, an empty "Prysm" window. Never open app windows:
  // send real web links to the user's browser and drop everything else.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternalWebUrl(url)) {
      void shell.openExternal(url).catch(() => console.warn('Unable to open an external link'));
    }
    return { action: 'deny' };
  });
  installFieldContextMenu(mainWindow);
  addUserLogoutOnWindowClose(mainWindow);
  askBeforeReload(mainWindow, ipcMain, () => allowWindowCloseAfterUserLogout);

  // Add keyboard shortcut for DevTools (both development and production)
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.control && input.shift && input.key.toLowerCase() === 'i') {
      mainWindow?.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  // Clean up the reference when window is closed
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const window = mainWindow;
  const loadApp = () => {
    const loading = inDevelopment
      ? window.loadURL(process.env.PRYSM_RENDERER_URL || 'http://localhost:5126')
      : window.loadFile(path.join(__dirname, '../dist/index.html'));
    loading.catch(error => console.error('Unable to load the app page:', error));
  };
  let prompt = recoveryPrompt('he');
  window.webContents.on('ipc-message', (event, channel, locale) => {
    if (channel === 'desktop-recovery-locale' && event.senderFrame === window.webContents.mainFrame) {
      prompt = recoveryPrompt(locale);
    }
  });
  reloadAfterPageCrash(window, stability, loadApp, async () => {
    const { response } = await dialog.showMessageBox(window, {
      type: 'error',
      title: 'Prysm',
      ...prompt,
      defaultId: 0,
      cancelId: 1,
    });
    if (response !== 0 && !window.isDestroyed()) window.destroy();
    return response === 0;
  });
  loadApp();
  installAgentTransport(mainWindow);


  
  return mainWindow;
}

/** An http(s) link outside the app itself (the dev renderer counts as the app). */
function isExternalWebUrl(rawUrl: string) {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    if (!inDevelopment) return true;
    return url.origin !== new URL(process.env.PRYSM_RENDERER_URL || 'http://localhost:5126').origin;
  } catch {
    return false;
  }
}

function sanitizePdfFileName(fileName: string) {
  const sanitized = fileName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim();
  return sanitized.toLowerCase().endsWith(".pdf") ? sanitized : `${sanitized || "document"}.pdf`;
}

type SoftOpticCandidate = {
  id: string;
  kind: "dsn" | "db-file" | "access-db";
  sourceSystem?: "softoptic" | "optitech" | "opticplus";
  label: string;
  dsn?: string;
  dbFile?: string;
  logFile?: string;
  documentPath?: string;
  sizeBytes?: number;
  modifiedAt?: string;
  score: number;
  recommended: boolean;
  reasons: string[];
};

type MigrationSourceSystem = "softoptic" | "optitech" | "opticplus";

type OptiTechFullScanStatus = {
  jobId: string;
  status: "running" | "completed" | "cancelled" | "failed";
  candidates: SoftOpticCandidate[];
  currentRoot?: string;
  error?: string;
};

const optiTechFullScans = new Map<string, OptiTechFullScanStatus & { child?: ReturnType<typeof spawn> }>();

type SoftOpticExportStatus = {
  jobId: string;
  status: "running" | "completed" | "failed";
  phase: "exporting" | "ready" | "failed";
  progress: number;
  step: string;
  clinicId?: number;
  candidate: SoftOpticCandidate;
  sqlAnywhereBin?: string;
  includeDocuments: boolean;
  clientImportLimit?: number | null;
  clientAccountCode?: string | null;
  startedAt: string;
  updatedAt: string;
  outputDir?: string;
  zipPath?: string;
  summary?: Record<string, any>;
  error?: string;
};

const activeSoftOpticExportJobs = new Set<string>();
const activeSoftOpticUploadJobs = new Set<string>();

type SoftOpticUploadStatus = {
  sourceSystem?: "opticplus";
  jobId: string;
  status: "preparing" | "uploading" | "finalizing" | "completed" | "failed";
  progress: number;
  step: string;
  zipPath: string;
  bucket?: string;
  key?: string;
  transferredBytes?: number;
  totalBytes?: number;
  startedAt: string;
  updatedAt: string;
  error?: string;
};

async function cleanupUploadedMigrationArtifacts(zipPath: string) {
  const tempRoot = path.resolve(app.getPath("temp"));
  const resolvedZip = path.resolve(zipPath);
  if (!resolvedZip.startsWith(`${tempRoot}${path.sep}`)) return;
  const exportDir = resolvedZip.toLowerCase().endsWith(".zip")
    ? resolvedZip.slice(0, -4)
    : "";
  await fs.promises.rm(resolvedZip, { force: true });
  if (exportDir && exportDir.startsWith(`${tempRoot}${path.sep}`)) {
    await fs.promises.rm(exportDir, { recursive: true, force: true });
  }
}

function getSoftOpticExportJobsPath() {
  return path.join(app.getPath("userData"), "softoptic-export-jobs.json");
}

function getSoftOpticUploadJobsPath() {
  return path.join(app.getPath("userData"), "softoptic-upload-jobs.json");
}

async function readSoftOpticExportJobs(): Promise<Record<string, SoftOpticExportStatus>> {
  try {
    const text = await fs.promises.readFile(getSoftOpticExportJobsPath(), "utf-8");
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function writeSoftOpticExportJobs(jobs: Record<string, SoftOpticExportStatus>) {
  const entries = Object.entries(jobs)
    .sort(([, a], [, b]) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .slice(0, 20);
  await fs.promises.mkdir(path.dirname(getSoftOpticExportJobsPath()), { recursive: true });
  await fs.promises.writeFile(getSoftOpticExportJobsPath(), JSON.stringify(Object.fromEntries(entries), null, 2), "utf-8");
}

async function saveSoftOpticExportStatus(status: SoftOpticExportStatus) {
  const jobs = await readSoftOpticExportJobs();
  jobs[status.jobId] = { ...status, updatedAt: new Date().toISOString() };
  await writeSoftOpticExportJobs(jobs);
}

async function getSoftOpticExportStatus(jobId: string): Promise<SoftOpticExportStatus | null> {
  const jobs = await readSoftOpticExportJobs();
  const status = jobs[jobId];
  if (!status) return null;
  if (status.status === "running" && !activeSoftOpticExportJobs.has(jobId)) {
    const failed = {
      ...status,
      status: "failed" as const,
      phase: "failed" as const,
      step: "ייצוא הופסק",
      error: "Extraction was interrupted before it completed",
    };
    await saveSoftOpticExportStatus(failed);
    return failed;
  }
  return status;
}

async function readSoftOpticUploadJobs(): Promise<Record<string, SoftOpticUploadStatus>> {
  try {
    const text = await fs.promises.readFile(getSoftOpticUploadJobsPath(), "utf-8");
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function writeSoftOpticUploadJobs(jobs: Record<string, SoftOpticUploadStatus>) {
  const entries = Object.entries(jobs)
    .sort(([, a], [, b]) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .slice(0, 20);
  await fs.promises.mkdir(path.dirname(getSoftOpticUploadJobsPath()), { recursive: true });
  await fs.promises.writeFile(getSoftOpticUploadJobsPath(), JSON.stringify(Object.fromEntries(entries), null, 2), "utf-8");
}

async function saveSoftOpticUploadStatus(status: SoftOpticUploadStatus) {
  const jobs = await readSoftOpticUploadJobs();
  jobs[status.jobId] = { ...status, updatedAt: new Date().toISOString() };
  await writeSoftOpticUploadJobs(jobs);
}

async function getSoftOpticUploadStatus(jobId: string): Promise<SoftOpticUploadStatus | null> {
  const jobs = await readSoftOpticUploadJobs();
  const status = jobs[jobId];
  if (status?.sourceSystem === "opticplus" && ["preparing", "uploading", "finalizing"].includes(status.status) && !activeSoftOpticUploadJobs.has(jobId)) {
    const failed: SoftOpticUploadStatus = { ...status, status: "failed", error: "opticplus.uploadFailed" };
    await saveSoftOpticUploadStatus(failed);
    return failed;
  }
  return status || null;
}

function runProcess(command: string, args: string[], options: { cwd?: string } = {}): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", chunk => { stdout += chunk.toString(); });
    child.stderr?.on("data", chunk => { stderr += chunk.toString(); });
    child.on("error", reject);
    child.on("close", code => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(stderr || stdout || `${command} exited with ${code}`));
    });
  });
}

function getSoftOpticExporterPath() {
  const packaged = process.resourcesPath
    ? path.join(process.resourcesPath, "migration_wizard", "export_opticsoft_csv.ps1")
    : "";
  if (packaged && fs.existsSync(packaged)) return packaged;
  return path.join(process.cwd(), "docs", "migration_wizzard_doc", "export_opticsoft_csv.ps1");
}

function getOptiTechReaderPath() {
  const packaged = process.resourcesPath
    ? path.join(process.resourcesPath, "optitech_reader", "optitech-mdb-exporter.exe")
    : "";
  if (packaged && fs.existsSync(packaged)) return packaged;
  return path.join(process.cwd(), "native", "optitech-mdb-exporter", "dist", "win-x64", "optitech-mdb-exporter.exe");
}

function getWindowsPowerShellPath() {
  const x86PowerShell = "C:\\Windows\\SysWOW64\\WindowsPowerShell\\v1.0\\powershell.exe";
  return fs.existsSync(x86PowerShell) ? x86PowerShell : "powershell.exe";
}

function createOptiTechCandidate(dbFile: string): SoftOpticCandidate {
  const documentPath = path.join(path.dirname(dbFile), "Scans");
  const info = getFileInfo(dbFile);
  const likelyBackup = /(?:backup|bak|\\d{2}[-_]\\d{2}[-_]\\d{2,4})/i.test(dbFile);
  const score = (likelyBackup ? 0 : 30) + (fs.existsSync(documentPath) ? 15 : 0) + (info.modifiedAt ? 5 : 0);
  return {
    id: `optitech-${Buffer.from(dbFile).toString("base64url")}`,
    sourceSystem: "optitech",
    kind: "access-db",
    label: path.basename(dbFile),
    dbFile,
    documentPath: fs.existsSync(documentPath) ? documentPath : undefined,
    ...info,
    score,
    recommended: false,
    reasons: [
      likelyBackup ? "The path looks like a backup" : "Found an OptiTech database",
      ...(fs.existsSync(documentPath) ? ["Found an adjacent Scans directory"] : []),
    ],
  };
}

function rankOptiTechCandidates(paths: Iterable<string>): SoftOpticCandidate[] {
  const candidates = [...new Set([...paths].map(candidate => path.normalize(candidate)))].filter(candidate => fs.existsSync(candidate))
    .map(createOptiTechCandidate)
    .sort((a, b) => b.score - a.score || String(b.modifiedAt || "").localeCompare(String(a.modifiedAt || "")));
  if (candidates[0]) candidates[0].recommended = true;
  return candidates;
}

async function getOptiTechRegistryDatabaseRoots(): Promise<string[]> {
  try {
    const { stdout } = await runProcess("reg", ["query", "HKCU\\Software\\VB and VBA Program Settings\\opt\\DINF", "/v", "DBL"]);
    const value = stdout.match(/\bDBL\s+REG_\w+\s+(.+)$/mi)?.[1]?.trim();
    return value ? [value] : [];
  } catch {
    return [];
  }
}

async function getLocalDriveRoots(): Promise<string[]> {
  try {
    const { stdout } = await runProcess("powershell.exe", [
      "-NoProfile", "-Command",
      "Get-CimInstance Win32_LogicalDisk | Where-Object { $_.DriveType -in 2,3 } | Select-Object -ExpandProperty DeviceID",
    ]);
    return stdout.split(/\r?\n/).map(value => value.trim()).filter(value => /^[A-Za-z]:$/.test(value)).map(value => `${value}\\`);
  } catch {
    return ["C:\\"];
  }
}

async function scanOptiTechCandidates(): Promise<{ supported: boolean; candidates: SoftOpticCandidate[]; error?: string; fullSearchAvailable?: boolean }> {
  if (process.platform !== "win32") {
    return { supported: false, candidates: [], error: "OptiTech import is available only on Windows" };
  }
  const discovered = new Set<string>();
  const knownPaths = [
    "C:\\opt\\optData.xns",
    "C:\\OptiTech\\optData.xns",
    "C:\\Program Files (x86)\\OptiTech\\optData.xns",
  ];
  knownPaths.filter(candidate => fs.existsSync(candidate)).forEach(candidate => discovered.add(candidate));
  const [registryRoots, driveRoots] = await Promise.all([getOptiTechRegistryDatabaseRoots(), getLocalDriveRoots()]);
  for (const root of registryRoots) discovered.add(path.join(root, "optData.xns"));
  for (const root of driveRoots) {
    discovered.add(path.join(root, "opt", "optData.xns"));
    discovered.add(path.join(root, "OptiTech", "optData.xns"));
    discovered.add(path.join(root, "Program Files (x86)", "OptiTech", "optData.xns"));
  }
  return { supported: true, candidates: rankOptiTechCandidates(discovered), fullSearchAvailable: true };
}

async function startOptiTechFullScan(): Promise<{ success: boolean; jobId?: string; error?: string }> {
  if (process.platform !== "win32") return { success: false, error: "OptiTech import is available only on Windows" };
  const jobId = randomUUID();
  const quick = await scanOptiTechCandidates();
  const status: OptiTechFullScanStatus & { child?: ReturnType<typeof spawn> } = { jobId, status: "running", candidates: quick.candidates };
  optiTechFullScans.set(jobId, status);
  const roots = await getLocalDriveRoots();
  const command = [
    "$ErrorActionPreference='Continue'",
    `$roots=@(${roots.map(root => `'${root.replace(/'/g, "''")}'`).join(",")})`,
    "foreach($root in $roots){ Write-Output ('__PRYSM_SCAN_ROOT__'+$root); Get-ChildItem -LiteralPath $root -Filter optData.xns -File -Recurse -Force -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName }",
  ].join("; ");
  const child = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  status.child = child;
  let stderr = "";
  child.stdout?.on("data", chunk => {
    for (const line of chunk.toString().split(/\r?\n/).map((value: string) => value.trim()).filter(Boolean)) {
      if (line.startsWith("__PRYSM_SCAN_ROOT__")) status.currentRoot = line.slice("__PRYSM_SCAN_ROOT__".length);
      else if (/optdata\.xns$/i.test(line) && fs.existsSync(line)) status.candidates = rankOptiTechCandidates([...status.candidates.map(candidate => candidate.dbFile || ""), line]);
    }
  });
  child.stderr?.on("data", chunk => { stderr += chunk.toString(); });
  child.on("error", error => { status.status = "failed"; status.error = error.message; delete status.child; });
  child.on("close", code => {
    if (status.status === "cancelled") return;
    status.status = code === 0 ? "completed" : "failed";
    if (code && !status.error) status.error = stderr.trim() || "Full database search failed";
    delete status.child;
  });
  return { success: true, jobId };
}

function getOptiTechFullScanStatus(jobId: string) {
  const status = optiTechFullScans.get(jobId);
  if (!status) return null;
  const { child: _child, ...safe } = status;
  return safe;
}

function cancelOptiTechFullScan(jobId: string) {
  const status = optiTechFullScans.get(jobId);
  if (!status || status.status !== "running") return { success: false, error: "Search is not running" };
  status.status = "cancelled";
  status.child?.kill();
  delete status.child;
  return { success: true };
}

async function exportOptiTechCandidate(
  candidate: SoftOpticCandidate,
  includeDocuments = false,
  clientImportLimit?: number | null,
) {
  if (process.platform !== "win32") return { success: false, error: "OptiTech import is available only on Windows" };
  if (!candidate.dbFile || !fs.existsSync(candidate.dbFile)) return { success: false, error: "OptiTech database was not found" };
  const readerPath = getOptiTechReaderPath();
  if (!fs.existsSync(readerPath)) return { success: false, error: "The bundled OptiTech compatibility reader is missing. Reinstall Prysm and try again." };
  const outputDir = path.join(app.getPath("temp"), `optitech_export_${Date.now()}`);
  await fs.promises.mkdir(outputDir, { recursive: true });
  try {
    const args = ["--db", candidate.dbFile, "--output", outputDir];
    if (clientImportLimit) args.push("--client-limit", String(clientImportLimit));
    await runProcess(readerPath, args, { cwd: outputDir });
    const manifest = await writeOptiTechManifest(outputDir, candidate.dbFile, candidate.documentPath, includeDocuments, clientImportLimit);
    const tableCounts = Object.fromEntries((manifest.tables || []).map((table: any) => [table.name, table.row_count]));
    const summary = {
      clients: tableCounts.tblPerData || 0,
      exams: (tableCounts.tblCrdGlassChecks || 0) + (tableCounts.tblCrdClensChecks || 0),
      orders: tableCounts.tblCrdBuysWorks || 0,
      files: tableCounts.tblPerPicture || 0,
      appointments: tableCounts.tblClndrApt || 0,
      external_documents: manifest.documents?.file_count || 0,
      sourceFingerprint: manifest.source_fingerprint,
      clientImportLimit: manifest.client_limit ?? null,
      manifest,
    };
    const zipPath = `${outputDir}.zip`;
    await runProcess(getWindowsPowerShellPath(), [
      "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command",
      `Compress-Archive -Path '${outputDir.replace(/'/g, "''")}\\*' -DestinationPath '${zipPath.replace(/'/g, "''")}' -Force`,
    ]);
    return { success: true, outputDir, zipPath, summary };
  } catch (error) {
    return { success: false, outputDir, error: error instanceof Error ? error.message : String(error) };
  }
}

async function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("error", reject);
    stream.on("data", chunk => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function readCsvHeader(csv: string): string[] {
  const firstLine = csv.slice(0, csv.indexOf("\n") + 1 || csv.length);
  return parseCsv(firstLine, { relax_quotes: true, skip_empty_lines: true })[0] || [];
}

async function collectOptiTechDocuments(
  outputDir: string,
  scansDir: string | undefined,
  includeDocuments: boolean,
) {
  const documentsDir = path.join(outputDir, "documents");
  type DocumentReference = { source_table: string; source_field: string; source_ref: string; source_per_id?: string; source_check_date?: string; value: string; status: "included" | "missing" | "ambiguous" | "not_requested"; file?: string };
  const result = { included: includeDocuments, root: "documents", file_count: 0, source_file_count: 0, missing_referenced_count: 0, ambiguous_referenced_count: 0, unreferenced_file_count: 0, files: [] as Array<{ file: string; sha256: string; size: number }>, references: [] as DocumentReference[] };
  const referenceFields: Record<string, string[]> = {
    tblPerPicture: ["PicFileName"],
    tblCrdOverViews: ["Pic"],
    tblCrdOrthoks: ["PICR", "PICL"],
    tblCrdClinicChecks: ["Pic3", "Pic4"],
  };
  const references: Array<Omit<DocumentReference, "status" | "file">> = [];
  for (const [table, fields] of Object.entries(referenceFields)) {
    const csvPath = path.join(outputDir, "tables", `${table}.csv`);
    if (!fs.existsSync(csvPath)) continue;
    const rows = parseCsv(await fs.promises.readFile(csvPath, "utf8"), { columns: true, relax_quotes: true, skip_empty_lines: true }) as Array<Record<string, string>>;
    rows.forEach((row, index) => fields.forEach(source_field => {
      const value = String(row[source_field] || "").trim();
      if (value) references.push({ source_table: table, source_field, source_ref: `${table}:row=${index + 1}`, source_per_id: row.PerId, source_check_date: row.CheckDate, value });
    }));
  }
  if (!includeDocuments || !scansDir || !fs.existsSync(scansDir)) {
    result.references = references.map(reference => ({ ...reference, status: "not_requested" }));
    result.missing_referenced_count = references.length;
    return result;
  }
  await fs.promises.mkdir(documentsDir, { recursive: true });
  const referenced = new Set(references.map(reference => path.basename(reference.value).toLowerCase()));
  const sourceFiles: string[] = [];
  const walk = async (directory: string): Promise<void> => {
    for (const entry of await fs.promises.readdir(directory, { withFileTypes: true })) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(entryPath);
      else if (entry.isFile()) sourceFiles.push(entryPath);
    }
  };
  await walk(scansDir);
  result.source_file_count = sourceFiles.length;
  const sourceByName = new Map<string, string[]>();
  for (const source of sourceFiles) {
    const key = path.basename(source).toLowerCase();
    sourceByName.set(key, [...(sourceByName.get(key) || []), source]);
  }
  const copied = new Map<string, string>();
  const scansRoot = path.resolve(scansDir);
  for (const reference of references) {
    const requestedPath = path.resolve(scansRoot, reference.value);
    const exact = requestedPath.startsWith(scansRoot + path.sep) && fs.existsSync(requestedPath) && fs.statSync(requestedPath).isFile() ? requestedPath : undefined;
    const matches = exact ? [exact] : sourceByName.get(path.basename(reference.value).toLowerCase()) || [];
    if (!matches.length) { result.missing_referenced_count++; result.references.push({ ...reference, status: "missing" }); continue; }
    if (matches.length > 1) { result.ambiguous_referenced_count++; result.references.push({ ...reference, status: "ambiguous" }); continue; }
    const source = matches[0];
    const existing = copied.get(source);
    if (existing) { result.references.push({ ...reference, status: "included", file: existing }); continue; }
    const fileName = path.basename(source);
    const destinationName = `${createHash("sha256").update(path.relative(scansRoot, source).toLowerCase()).digest("hex").slice(0, 16)}-${fileName}`;
    const destination = path.join(documentsDir, destinationName);
    await fs.promises.copyFile(source, destination);
    const stat = await fs.promises.stat(destination);
    const manifestFile = `documents/${destinationName}`;
    copied.set(source, manifestFile);
    result.references.push({ ...reference, status: "included", file: manifestFile });
    result.files.push({ file: manifestFile, sha256: await sha256File(destination), size: stat.size });
    result.file_count++;
  }
  result.unreferenced_file_count = sourceFiles.filter(source => !referenced.has(path.basename(source).toLowerCase())).length;
  return result;
}

async function writeOptiTechManifest(
  outputDir: string,
  dbFile: string,
  scansDir: string | undefined,
  includeDocuments: boolean,
  clientImportLimit?: number | null,
) {
  // Keep an immutable copy of the source database in the uploaded archive so
  // future mappings can recover tables that were not part of this export plan.
  const sourceArchiveDir = path.join(outputDir, "source");
  const sourceArchivePath = path.join(sourceArchiveDir, "optData.xns");
  await fs.promises.mkdir(sourceArchiveDir, { recursive: true });
  await fs.promises.copyFile(dbFile, sourceArchivePath);
  const tablesDir = path.join(outputDir, "tables");
  const tableFiles = (await fs.promises.readdir(tablesDir)).filter(file => file.endsWith(".csv")).sort();
  const tables = await Promise.all(tableFiles.map(async file => {
    const filePath = path.join(tablesDir, file);
    const content = await fs.promises.readFile(filePath, "utf8");
    // Count CSV records, not physical newlines: notes can contain quoted
    // line breaks and the worker validates logical CSV rows.
    const rows = parseCsv(content, { relax_quotes: true, relax_column_count: true, skip_empty_lines: true }).length - 1;
    return { name: path.basename(file, ".csv"), file: `tables/${file}`, row_count: Math.max(0, rows), columns: readCsvHeader(content), sha256: await sha256File(filePath) };
  }));
  const clientsPath = path.join(tablesDir, "tblPerData.csv");
  const selectedClientIds = fs.existsSync(clientsPath)
    ? (parseCsv(await fs.promises.readFile(clientsPath, "utf8"), { columns: true, relax_quotes: true, skip_empty_lines: true }) as Array<Record<string, string>>)
      .map(row => Number.parseInt(row.PerId, 10)).filter(Number.isFinite).sort((left, right) => left - right)
    : [];
  const sourceStat = await fs.promises.stat(dbFile);
  const sourceArchiveStat = await fs.promises.stat(sourceArchivePath);
  const sourceArchiveFingerprint = await sha256File(sourceArchivePath);
  const sourceFingerprint = sourceArchiveFingerprint;
  const schemaInventoryPath = path.join(outputDir, "source-schema.csv");
  const manifest = {
    source_system: "optitech",
    format_version: 2,
    mapping_version: 3,
    exported_at: new Date().toISOString(),
    source: { database_size: sourceStat.size, database_modified_at: sourceStat.mtime.toISOString() },
    source_fingerprint: sourceFingerprint,
    source_archive: {
      file: "source/optData.xns",
      kind: "original_database",
      original_name: path.basename(dbFile),
      complete: true,
      size: sourceArchiveStat.size,
      sha256: sourceArchiveFingerprint,
    },
    client_limit: clientImportLimit || null,
    selected_client_ids: selectedClientIds,
    source_schema_inventory: fs.existsSync(schemaInventoryPath) ? {
      file: "source-schema.csv",
      complete: true,
      sha256: await sha256File(schemaInventoryPath),
    } : { complete: false },
    tables,
    documents: await collectOptiTechDocuments(outputDir, scansDir, includeDocuments),
  };
  await fs.promises.writeFile(path.join(outputDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  return manifest;
}

function getFileInfo(filePath: string) {
  try {
    const stat = fs.statSync(filePath);
    return {
      sizeBytes: stat.size,
      modifiedAt: stat.mtime.toISOString(),
    };
  } catch {
    return {};
  }
}

function scoreSoftOpticCandidate(candidate: Omit<SoftOpticCandidate, "score" | "recommended">): number {
  let score = 0;
  const dbFile = (candidate.dbFile || "").toLowerCase();
  if ((candidate.dsn || "").toUpperCase() === "RRDB") score += 50;
  if (dbFile === "c:\\rr\\data\\rrdb.db") score += 45;
  if (dbFile.endsWith("\\rrdb.db")) score += 20;
  if (candidate.logFile && fs.existsSync(candidate.logFile)) score += 10;
  if (candidate.documentPath && fs.existsSync(candidate.documentPath)) score += 5;
  if (candidate.modifiedAt) score += 5;
  return score;
}

async function scanSoftOpticCandidates(): Promise<{ supported: boolean; candidates: SoftOpticCandidate[]; error?: string }> {
  if (process.platform !== "win32") {
    return { supported: false, candidates: [], error: "SoftOptic import is available only on Windows" };
  }

  const candidatesByKey = new Map<string, Omit<SoftOpticCandidate, "score" | "recommended">>();
  const addCandidate = (candidate: Omit<SoftOpticCandidate, "score" | "recommended">) => {
    const key = candidate.dsn ? `dsn:${candidate.dsn}` : `db:${candidate.dbFile?.toLowerCase()}`;
    if (!key) return;
    candidatesByKey.set(key, candidate);
  };

  const knownDbFiles = [
    "C:\\RR\\Data\\RRDB.db",
    "C:\\RR\\DATA\\RRDB.DB",
    path.join(os.homedir(), "Downloads", "old_db", "back", "RRDB.db"),
  ];
  for (const dbFile of knownDbFiles) {
    if (!fs.existsSync(dbFile)) continue;
    const logFile = path.join(path.dirname(dbFile), "rrdb.log");
    addCandidate({
      id: `db-${Buffer.from(dbFile).toString("base64url")}`,
      kind: "db-file",
      label: path.basename(dbFile),
      dbFile,
      logFile: fs.existsSync(logFile) ? logFile : undefined,
      documentPath: fs.existsSync("C:\\RR\\Document") ? "C:\\RR\\Document" : undefined,
      ...getFileInfo(dbFile),
      reasons: ["נמצא במסלול מוכר של OpticSoft"],
    });
  }

  try {
    const { stdout } = await runProcess("reg", ["query", "HKLM\\SOFTWARE\\WOW6432Node\\ODBC\\ODBC.INI\\RRDB", "/s"]);
    const driverMatch = stdout.match(/Driver\s+REG_\w+\s+(.+)/i);
    const dbMatch = stdout.match(/(?:DatabaseFile|Database|DBF)\s+REG_\w+\s+(.+)/i);
    const dbFile = dbMatch?.[1]?.trim();
    const dbFileExists = Boolean(dbFile && fs.existsSync(dbFile));
    if (!dbFile || dbFileExists) {
      addCandidate({
        id: "dsn-RRDB",
        kind: "dsn",
        label: "RRDB",
        dsn: "RRDB",
        dbFile: dbFileExists ? dbFile : undefined,
        logFile: fs.existsSync("C:\\RR\\Data\\rrdb.log") ? "C:\\RR\\Data\\rrdb.log" : undefined,
        documentPath: fs.existsSync("C:\\RR\\Document") ? "C:\\RR\\Document" : undefined,
        ...(dbFileExists && dbFile ? getFileInfo(dbFile) : {}),
        reasons: [
          "נמצא DSN בשם RRDB",
          ...(driverMatch?.[1] ? [`דרייבר: ${driverMatch[1].trim()}`] : []),
        ],
      });
    }
  } catch {
    // DSN might not exist; known file candidates still cover copied DB flow.
  }

  const scored = [...candidatesByKey.values()].map(candidate => {
    const score = scoreSoftOpticCandidate(candidate);
    return { ...candidate, score, recommended: false };
  });
  const maxScore = Math.max(0, ...scored.map(candidate => candidate.score));
  const candidates = scored
    .map(candidate => ({ ...candidate, recommended: candidate.score === maxScore && maxScore > 0 }))
    .sort((a, b) => b.score - a.score);

  return { supported: true, candidates };
}

async function countFileRows(filePath: string) {
  if (!fs.existsSync(filePath)) return 0;
  const readline = await import("readline");
  const stream = fs.createReadStream(filePath, { encoding: "utf-8" });
  const reader = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let lines = 0;
  for await (const line of reader) {
    if (line.trim()) lines += 1;
  }
  return Math.max(0, lines - 1);
}

async function countFiles(rootPath?: string) {
  if (!rootPath || !fs.existsSync(rootPath)) return 0;
  let count = 0;
  const entries = await fs.promises.readdir(rootPath, { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    if (entry.isFile()) count += 1;
  }
  return count;
}

function normalizeSoftOpticClientLimit(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = typeof value === "number" ? value : Number.parseInt(String(value), 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    throw new Error("client_import_limit must be a positive integer");
  }
  return parsed;
}

async function exportSoftOpticCandidate(
  candidate: SoftOpticCandidate,
  sqlAnywhereBin?: string,
  includeDocuments = false,
  clientImportLimit?: number | null,
  clientAccountCode?: string | null,
) {
  if (process.platform !== "win32") {
    return { success: false, error: "SoftOptic import is available only on Windows" };
  }
  let normalizedLimit: number | null = null;
  try {
    normalizedLimit = normalizeSoftOpticClientLimit(clientImportLimit);
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }

  const exporterPath = getSoftOpticExporterPath();
  if (!fs.existsSync(exporterPath)) {
    return { success: false, error: "SoftOptic exporter script is missing" };
  }

  const outputDir = path.join(app.getPath("temp"), `softoptic_export_${Date.now()}`);
  await fs.promises.mkdir(outputDir, { recursive: true });

  const args = [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    exporterPath,
    "-OutputDir",
    outputDir,
  ];
  if (candidate.kind === "dsn" && candidate.dsn) {
    args.push("-Dsn", candidate.dsn);
  } else if (candidate.dbFile) {
    args.push("-DbFile", candidate.dbFile);
  }
  if (sqlAnywhereBin) {
    args.push("-SqlAnywhereBin", sqlAnywhereBin);
  }

  try {
    await runProcess("powershell.exe", args, { cwd: outputDir });
    const pruneSummary = normalizedLimit || clientAccountCode
      ? await pruneSoftOpticExport({
          outputDir,
          targetDir: `${outputDir}_pruned`,
          clientImportLimit: normalizedLimit,
          clientAccountCode,
          includeDocuments,
          documentRoot: candidate.documentPath,
        })
      : null;
    const bundleDir = pruneSummary?.outputDir || outputDir;

    if (!pruneSummary && includeDocuments && candidate.documentPath && fs.existsSync(candidate.documentPath)) {
      const targetDocuments = path.join(bundleDir, "documents");
      await fs.promises.cp(candidate.documentPath, targetDocuments, { recursive: true, force: true });
    }

    const manifestPath = path.join(bundleDir, "manifest.json");
    const manifestText = fs.existsSync(manifestPath)
      ? await fs.promises.readFile(manifestPath, "utf-8")
      : "";
    const manifest = manifestText
      ? JSON.parse(manifestText.replace(/^\uFEFF/, ""))
      : {};
    const [legacyExamRows, expandedExamRows] = await Promise.all([
      countFileRows(path.join(bundleDir, "optic_eye_tests.csv")),
      countFileRows(path.join(bundleDir, "optic_exp_eyetests.csv")),
    ]);
    const summary = {
      clients: await countFileRows(path.join(bundleDir, "account.csv")),
      exams: Math.max(legacyExamRows, expandedExamRows),
      glasses_orders: await countFileRows(path.join(bundleDir, "optic_glasses_presc.csv")),
      contact_lens_orders: await countFileRows(path.join(bundleDir, "optic_contact_presc.csv")),
      appointments: await countFileRows(path.join(bundleDir, "diary_timetab.csv")),
      notes: await countFileRows(path.join(bundleDir, "account_memos.csv")),
      referrals: await countFileRows(path.join(bundleDir, "optic_reference.csv")),
      embedded_files: await countFileRows(path.join(bundleDir, "account_files_blob.csv")),
      external_documents: includeDocuments
        ? (pruneSummary ? pruneSummary.copiedExternalDocuments : await countFiles(candidate.documentPath))
        : 0,
      includeDocuments,
      clientImportLimit: clientAccountCode ? null : normalizedLimit,
      clientAccountCode: clientAccountCode || null,
      prunedExport: pruneSummary,
      manifest,
      exportedAt: new Date().toISOString(),
      outputDir,
      bundleDir,
    };

    const zipPath = `${bundleDir}.zip`;
    await runProcess("powershell.exe", [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      `Compress-Archive -Path '${bundleDir.replace(/'/g, "''")}\\*' -DestinationPath '${zipPath.replace(/'/g, "''")}' -Force`,
    ]);
    return { success: true, outputDir: bundleDir, zipPath, summary };
  } catch (error) {
    return {
      success: false,
      outputDir,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function startSoftOpticExportJob(payload: {
  clinicId?: number;
  candidate: SoftOpticCandidate;
  sqlAnywhereBin?: string;
  includeDocuments?: boolean;
  clientImportLimit?: number | null;
  clientAccountCode?: string | null;
}) {
  let clientImportLimit: number | null = null;
  try {
    clientImportLimit = normalizeSoftOpticClientLimit(payload.clientImportLimit);
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
  const now = new Date().toISOString();
  const jobId = randomUUID();
  const status: SoftOpticExportStatus = {
    jobId,
    status: "running",
    phase: "exporting",
    progress: 35,
    step: "ייצוא נתונים",
    clinicId: payload.clinicId,
    candidate: payload.candidate,
    sqlAnywhereBin: payload.sqlAnywhereBin,
    includeDocuments: Boolean(payload.includeDocuments),
    clientImportLimit,
    clientAccountCode: payload.clientAccountCode,
    startedAt: now,
    updatedAt: now,
  };
  activeSoftOpticExportJobs.add(jobId);
  await saveSoftOpticExportStatus(status);

  void (async () => {
    try {
      const result = await exportSoftOpticCandidate(
        payload.candidate,
        payload.sqlAnywhereBin,
        Boolean(payload.includeDocuments),
        clientImportLimit,
        payload.clientAccountCode,
      );
      if (!result.success || !result.zipPath) {
        await saveSoftOpticExportStatus({
          ...status,
          status: "failed",
          phase: "failed",
          progress: 35,
          step: "ייצוא נכשל",
          outputDir: result.outputDir,
          error: result.error || "SoftOptic export failed",
        });
        return;
      }
      await saveSoftOpticExportStatus({
        ...status,
        status: "completed",
        phase: "ready",
        progress: 52,
        step: "סיכום",
        outputDir: result.outputDir,
        zipPath: result.zipPath,
        summary: result.summary || {},
      });
    } catch (error) {
      await saveSoftOpticExportStatus({
        ...status,
        status: "failed",
        phase: "failed",
        progress: 35,
        step: "ייצוא נכשל",
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      activeSoftOpticExportJobs.delete(jobId);
    }
  })();

  return { success: true, jobId, status };
}

async function startMigrationExportJob(payload: {
  sourceSystem: MigrationSourceSystem;
  clinicId?: number;
  candidate: SoftOpticCandidate;
  sqlAnywhereBin?: string;
  includeDocuments?: boolean;
  clientImportLimit?: number | null;
  clientAccountCode?: string | null;
  selectedClientIds?: number[];
}) {
  if (payload.sourceSystem === "softoptic") return startSoftOpticExportJob(payload);
  if (!["optitech", "opticplus"].includes(payload.sourceSystem)) return { success: false, error: "Unsupported migration source" };
  const now = new Date().toISOString();
  const jobId = randomUUID();
  const status: SoftOpticExportStatus = {
    jobId,
    status: "running",
    phase: "exporting",
    progress: 35,
    step: payload.sourceSystem === "opticplus" ? "opticplus.exporting" : "ייצוא נתוני OptiTech",
    clinicId: payload.clinicId,
    candidate: payload.candidate,
    includeDocuments: Boolean(payload.includeDocuments),
    startedAt: now,
    updatedAt: now,
  };
  activeSoftOpticExportJobs.add(jobId);
  await saveSoftOpticExportStatus(status);
  void (async () => {
    try {
      const result = payload.sourceSystem === "opticplus" ? await exportOpticPlus(payload.candidate as OpticPlusCandidate, {
        tempRoot: app.getPath("temp"), reader: getOptiTechReaderPath(),
        clientLimit: payload.clientImportLimit, selectedClientIds: payload.selectedClientIds, includeDocuments: payload.includeDocuments,
      }) : await exportOptiTechCandidate(
        payload.candidate,
        Boolean(payload.includeDocuments),
        payload.clientImportLimit,
      );
      await saveSoftOpticExportStatus(result.success && result.zipPath ? {
        ...status,
        status: "completed",
        phase: "ready",
        progress: 52,
        step: "סיכום",
        outputDir: result.outputDir,
        zipPath: result.zipPath,
        summary: result.summary || {},
      } : {
        ...status,
        status: "failed",
        phase: "failed",
        progress: 35,
        step: "ייצוא נכשל",
        outputDir: result.outputDir,
        error: ("error" in result && result.error) || "OptiTech export failed",
      });
    } catch (error) {
      await saveSoftOpticExportStatus({ ...status, status: "failed", phase: "failed", progress: 35,
        step: payload.sourceSystem === "opticplus" ? "opticplus.failed" : "ייצוא נכשל", error: error instanceof Error ? error.message : String(error) });
    } finally {
      activeSoftOpticExportJobs.delete(jobId);
    }
  })();
  return { success: true, jobId, status };
}

function uploadFileToSignedUrl(
  signedUploadUrl: string,
  zipPath: string,
  totalBytes: number,
  onProgress: (transferredBytes: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const url = new URL(signedUploadUrl);
    const transport = url.protocol === "http:" ? http : https;
    const boundary = `----opticai-softoptic-${randomUUID()}`;
    const filename = path.basename(zipPath);
    const preamble = Buffer.from(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="file"; filename="${filename.replace(/"/g, "%22")}"\r\n` +
        `Content-Type: ${SOFTOPTIC_BUNDLE_CONTENT_TYPE}\r\n\r\n`,
      "utf-8",
    );
    const closing = Buffer.from(`\r\n--${boundary}--\r\n`, "utf-8");
    const request = transport.request(
      url,
      {
        method: "PUT",
        headers: {
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
          "Content-Length": String(preamble.length + totalBytes + closing.length),
        },
      },
      response => {
        const chunks: Buffer[] = [];
        response.on("data", chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        response.on("end", () => {
          const body = Buffer.concat(chunks).toString("utf-8");
          if (response.statusCode && response.statusCode >= 200 && response.statusCode < 300) {
            resolve();
            return;
          }
          reject(new Error(body || `Storage upload failed (${response.statusCode || "unknown"})`));
        });
      },
    );

    request.on("error", reject);
    const stream = fs.createReadStream(zipPath);
    let transferred = 0;
    request.write(preamble);
    stream.on("data", chunk => {
      transferred += chunk.length;
      onProgress(transferred);
    });
    stream.on("error", error => {
      request.destroy(error);
      reject(error);
    });
    stream.on("end", () => {
      request.end(closing);
    });
    stream.pipe(request, { end: false });
  });
}

const SOFTOPTIC_BUNDLE_CONTENT_TYPE = "application/zip";

async function uploadSoftOpticBundle(payload: { apiBaseUrl: string; jobId: string; zipPath: string; accessToken: string }) {
  const opticplus = path.basename(payload.zipPath).startsWith("opticplus-export-");
  if (opticplus && activeSoftOpticUploadJobs.has(payload.jobId)) return { success: false, error: "opticplus.uploadFailed" };
  activeSoftOpticUploadJobs.add(payload.jobId);
  const now = new Date().toISOString();
  const baseStatus: SoftOpticUploadStatus = {
    sourceSystem: opticplus ? "opticplus" : undefined,
    jobId: payload.jobId,
    status: "preparing",
    progress: 0,
    step: "Preparing upload",
    zipPath: payload.zipPath,
    startedAt: now,
    updatedAt: now,
  };
  let uploadProgressSavePromise: Promise<void | undefined> = Promise.resolve();
  try {
    if (!payload.accessToken) {
      return { success: false, error: "Missing authorization token" };
    }
    if (!payload.zipPath || !fs.existsSync(payload.zipPath)) {
      await saveSoftOpticUploadStatus({
        ...baseStatus,
        status: "failed",
        step: "Upload failed",
        error: "SoftOptic ZIP file was not found",
      });
      return { success: false, error: "SoftOptic ZIP file was not found" };
    }
    const stat = await fs.promises.stat(payload.zipPath);
    await saveSoftOpticUploadStatus({
      ...baseStatus,
      totalBytes: stat.size,
    });

    const baseUrl = payload.apiBaseUrl.replace(/\/$/, "");
    const uploadUrlResponse = await fetch(`${baseUrl}/migration/imports/${encodeURIComponent(payload.jobId)}/bundle-upload-url`, {
      method: "POST",
      headers: { Authorization: `Bearer ${payload.accessToken}` },
    });
    const uploadTarget = await uploadUrlResponse.json().catch(() => ({}));
    if (!uploadUrlResponse.ok) {
      const error = uploadTarget?.detail || uploadTarget?.error || `Signed upload URL failed (${uploadUrlResponse.status})`;
      await saveSoftOpticUploadStatus({ ...baseStatus, status: "failed", step: "Upload failed", totalBytes: stat.size, error });
      return { success: false, error };
    }
    if ((!uploadTarget?.already_uploaded && !uploadTarget?.signed_upload_url) || !uploadTarget?.bucket || !uploadTarget?.key) {
      const error = "Backend did not return a complete signed upload target";
      await saveSoftOpticUploadStatus({ ...baseStatus, status: "failed", step: "Upload failed", totalBytes: stat.size, error });
      return { success: false, error };
    }

    await saveSoftOpticUploadStatus({
      ...baseStatus,
      status: "uploading",
      progress: 0,
      step: "Uploading bundle",
      bucket: uploadTarget.bucket,
      key: uploadTarget.key,
      totalBytes: stat.size,
    });
    let lastProgressPersistAt = 0;
    let lastProgressPersistedBytes = 0;
    if (!uploadTarget.already_uploaded) await uploadFileToSignedUrl(uploadTarget.signed_upload_url, payload.zipPath, stat.size, transferredBytes => {
      const nowMs = Date.now();
      const minByteDelta = Math.max(1024 * 1024, Math.floor(stat.size / 100));
      if (transferredBytes < stat.size && nowMs - lastProgressPersistAt < 500 && transferredBytes - lastProgressPersistedBytes < minByteDelta) {
        return;
      }
      lastProgressPersistAt = nowMs;
      lastProgressPersistedBytes = transferredBytes;
      uploadProgressSavePromise = uploadProgressSavePromise
        .then(() =>
          saveSoftOpticUploadStatus({
            ...baseStatus,
            status: "uploading",
            progress: stat.size ? Math.min(99, Math.round((transferredBytes / stat.size) * 100)) : 0,
            step: "Uploading bundle",
            bucket: uploadTarget.bucket,
            key: uploadTarget.key,
            transferredBytes,
            totalBytes: stat.size,
          }),
        )
        .catch(() => undefined);
    });
    await uploadProgressSavePromise;

    await saveSoftOpticUploadStatus({
      ...baseStatus,
      status: "finalizing",
      progress: 99,
      step: "Finalizing upload",
      bucket: uploadTarget.bucket,
      key: uploadTarget.key,
      transferredBytes: stat.size,
      totalBytes: stat.size,
    });
    const finalizeResponse = await fetch(`${baseUrl}/migration/imports/${encodeURIComponent(payload.jobId)}/bundle-upload-complete`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${payload.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ bucket: uploadTarget.bucket, key: uploadTarget.key }),
    });
    const data = await finalizeResponse.json().catch(() => ({}));
    if (!finalizeResponse.ok) {
      const error = data?.detail || data?.error || `Upload finalization failed (${finalizeResponse.status})`;
      await saveSoftOpticUploadStatus({
        ...baseStatus,
        status: "failed",
        progress: 99,
        step: "Upload finalization failed",
        bucket: uploadTarget.bucket,
        key: uploadTarget.key,
        transferredBytes: stat.size,
        totalBytes: stat.size,
        error,
      });
      return { success: false, error };
    }

    await saveSoftOpticUploadStatus({
      ...baseStatus,
      status: "completed",
      progress: 100,
      step: "Upload completed",
      bucket: uploadTarget.bucket,
      key: uploadTarget.key,
      transferredBytes: stat.size,
      totalBytes: stat.size,
    });
    await cleanupUploadedMigrationArtifacts(payload.zipPath);
    return { success: true, data };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await uploadProgressSavePromise;
    await saveSoftOpticUploadStatus({
      ...baseStatus,
      status: "failed",
      step: "Upload failed",
      error: message,
    });
    return { success: false, error: message };
  } finally {
    activeSoftOpticUploadJobs.delete(payload.jobId);
  }
}

function setupIpcHandlers() {
  ipcMain.handle('messaging-topup-return:consume', event => {
    if (!mainWindow || event.sender !== mainWindow.webContents ||
        event.senderFrame !== mainWindow.webContents.mainFrame) return;
    const topup = pendingMessagingTopup;
    pendingMessagingTopup = undefined;
    return topup;
  });

  // Generic DB Handler for all database operations - DEPRECATED
  // This has been replaced with direct API calls using apiClient
  ipcMain.handle('db-operation', async (_, methodName: string, ...args: any[]) => {
    throw new Error(`DB operation ${methodName} is deprecated. Use direct API calls instead.`);
  });

  ipcMain.handle('open-external-auth-url', async (_event, url: string) => {
    await shell.openExternal(url);
    return true;
  });

  ipcMain.handle('open-url-in-chrome', async (_event, url: string) => {
    return openUrlInChrome(url);
  });

  ipcMain.handle('softoptic-scan', async () => {
    return scanSoftOpticCandidates();
  });

  ipcMain.handle('softoptic-export', async (_event, payload: { candidate: SoftOpticCandidate; sqlAnywhereBin?: string; includeDocuments?: boolean; clientImportLimit?: number | null; clientAccountCode?: string | null }) => {
    return exportSoftOpticCandidate(payload.candidate, payload.sqlAnywhereBin, Boolean(payload.includeDocuments), payload.clientImportLimit, payload.clientAccountCode);
  });

  ipcMain.handle('softoptic-start-export', async (_event, payload: { clinicId?: number; candidate: SoftOpticCandidate; sqlAnywhereBin?: string; includeDocuments?: boolean; clientImportLimit?: number | null; clientAccountCode?: string | null }) => {
    return startSoftOpticExportJob(payload);
  });

  ipcMain.handle('softoptic-export-status', async (_event, payload: { jobId: string }) => {
    return getSoftOpticExportStatus(payload.jobId);
  });

  ipcMain.handle('softoptic-upload-bundle', async (_event, payload: { apiBaseUrl: string; jobId: string; zipPath: string; accessToken: string }) => {
    return uploadSoftOpticBundle(payload);
  });

  ipcMain.handle('softoptic-upload-status', async (_event, payload: { jobId: string }) => {
    return getSoftOpticUploadStatus(payload.jobId);
  });

  ipcMain.handle('migration-scan', async (_event, payload: { sourceSystem: MigrationSourceSystem; inputPath?: string }) => {
    if (payload.sourceSystem === "opticplus") {
      if (process.platform !== "win32") return { supported: false, candidates: [], error: "opticplus.windowsOnly" };
      try {
        let roots: string[];
        if (payload.inputPath) roots = [await prepareOpticPlusInput(payload.inputPath, app.getPath("temp"))];
        else {
          roots = [];
          for (const drive of await getLocalDriveRoots()) {
            for (const entry of await fs.promises.readdir(drive).catch(() => [] as string[])) {
              if (/^opticplus/i.test(entry)) roots.push(path.join(drive, entry));
            }
          }
        }
        return { supported: true, candidates: await discoverOpticPlus(roots, getOptiTechReaderPath()) };
      } catch (error) { return { supported: true, candidates: [], error: error instanceof Error ? error.message : String(error) }; }
    }
    if (payload.sourceSystem === "optitech") return scanOptiTechCandidates();
    if (payload.sourceSystem === "softoptic") return scanSoftOpticCandidates();
    return { supported: false, candidates: [], error: "Unsupported migration source" };
  });

  ipcMain.handle('migration-select-source', async (_event, payload: { kind: "file" | "folder" }) => {
    const result = await dialog.showOpenDialog({
      properties: payload?.kind === "folder" ? ["openDirectory"] : ["openFile"],
      ...(payload?.kind === "folder" ? {} : { filters: [{ name: "OpticPlus", extensions: ["zip", "accdb", "accdr"] }] }),
    });
    return result.canceled ? null : result.filePaths[0] || null;
  });

  ipcMain.handle('migration-start-full-scan', async (_event, payload: { sourceSystem: MigrationSourceSystem }) => {
    if (payload.sourceSystem !== "optitech") return { success: false, error: "Full search is available only for OptiTech" };
    return startOptiTechFullScan();
  });

  ipcMain.handle('migration-full-scan-status', async (_event, payload: { jobId: string }) => {
    return getOptiTechFullScanStatus(payload.jobId);
  });

  ipcMain.handle('migration-cancel-full-scan', async (_event, payload: { jobId: string }) => {
    return cancelOptiTechFullScan(payload.jobId);
  });

  ipcMain.handle('migration-start-export', async (_event, payload: {
    sourceSystem: MigrationSourceSystem;
    clinicId?: number;
    candidate: SoftOpticCandidate;
    sqlAnywhereBin?: string;
    includeDocuments?: boolean;
    clientImportLimit?: number | null;
    clientAccountCode?: string | null;
  }) => startMigrationExportJob(payload));

  ipcMain.handle('migration-export-status', async (_event, payload: { jobId: string }) => {
    return getSoftOpticExportStatus(payload.jobId);
  });

  ipcMain.handle('migration-upload-bundle', async (_event, payload: { apiBaseUrl: string; jobId: string; zipPath: string; accessToken: string }) => {
    return uploadSoftOpticBundle(payload);
  });

  ipcMain.handle('migration-upload-status', async (_event, payload: { jobId: string }) => {
    return getSoftOpticUploadStatus(payload.jobId);
  });

  ipcMain.handle('print-html-silently', async (event, html: unknown) => {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame || typeof html !== 'string') {
      return false;
    }
    try {
      return await printOnDefaultPrinter(event.sender, html);
    } catch {
      return false;
    }
  });

  ipcMain.handle('print-list-printers', async (event) => {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) {
      return [];
    }
    return listPrinters(event.sender);
  });

  ipcMain.handle('print-document', async (event, payload: import('./lib/print/print-types').PrintDocumentPayload) => {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame || typeof payload?.html !== 'string') {
      return { success: false, error: 'Printing is not available' };
    }
    try {
      return await printDocument(payload);
    } catch (error) {
      console.error('Error printing document:', error);
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('export-html-to-pdf', async (_event, payload: { html: string; defaultFileName: string }) => {
    const pdfWindow = new BrowserWindow({
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    try {
      await pdfWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(payload.html)}`);
      await pdfWindow.webContents.executeJavaScript(
        "document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true",
      );

      const pdfData = await pdfWindow.webContents.printToPDF({
        pageSize: "A4",
        printBackground: true,
        preferCSSPageSize: true,
      });

      const defaultPath = path.join(app.getPath("documents"), sanitizePdfFileName(payload.defaultFileName));
      const result = await dialog.showSaveDialog(mainWindow || undefined, {
        title: "שמירת PDF",
        defaultPath,
        filters: [{ name: "PDF", extensions: ["pdf"] }],
      });

      if (result.canceled || !result.filePath) {
        return { success: false, canceled: true };
      }

      await fs.promises.writeFile(result.filePath, pdfData);
      await shell.openPath(result.filePath);

      return { success: true, filePath: result.filePath };
    } catch (error) {
      console.error("Error exporting HTML to PDF:", error);
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    } finally {
      if (!pdfWindow.isDestroyed()) {
        pdfWindow.close();
      }
    }
  });

  // Server Mode operations removed - using FastAPI backend instead

  // Removed AI IPC handlers; AI moved to backend

  // Campaign operations
  ipcMain.handle('campaign-scheduler-status', async () => {
    try {
      return { isRunning: false, nextRun: null };
    } catch (error) {
      console.error('Error getting campaign scheduler status:', error);
      return { isRunning: false, nextRun: null };
    }
  });

  ipcMain.handle('campaign-scheduler-restart', async () => {
    try {
      // Campaign scheduling is owned by the API.
      return true;
    } catch (error) {
      console.error('Error restarting campaign scheduler:', error);
      return false;
    }
  });

  ipcMain.handle('campaign-execute-test', async (event, campaignId: number) => {
    try {
      return { success: false, message: 'campaign_upgrade_required' };
    } catch (error) {
      console.error('Error executing test campaign:', error);
      return { 
        success: false, 
        message: 'Error executing test campaign', 
        details: error instanceof Error ? error.message : String(error) 
      };
    }
  });

  ipcMain.handle('campaign-execute-full', async (event, campaignId: number) => {
    try {
      return { success: false, message: 'campaign_upgrade_required' };
    } catch (error) {
      console.error('Error executing full campaign:', error);
      return { 
        success: false, 
        message: 'Error executing full campaign', 
        details: error instanceof Error ? error.message : String(error) 
      };
    }
  });

  ipcMain.handle('campaign-get-target-clients', async (event, campaignId: number) => {
    try {
      const { campaignService } = await import('./lib/campaign-service.js');
      const targetClients = await campaignService.getTargetClientsForCampaign(campaignId);
      return { success: true, clients: targetClients };
    } catch (error) {
      console.error('Error getting target clients:', error);
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('campaign-validate', async (event, campaignId: number) => {
    try {
      const { campaignService } = await import('./lib/campaign-service.js');
      const campaignResponse = await apiClient.getCampaignById(campaignId);
      const campaign = campaignResponse.data;
      if (!campaign) {
        return { success: false, error: 'Campaign not found' };
      }
      const validation = await campaignService.validateCampaignForExecution(campaign);
      return { success: true, validation };
    } catch (error) {
      console.error('Error validating campaign:', error);
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  // Google OAuth and Calendar operations
  ipcMain.handle('google-oauth-authenticate', async (_event, locale?: string) => {
    try {
      const oauthService = new GoogleOAuthService();
      return await oauthService.authenticate(locale);
    } catch (error) {
      console.error('Google authentication failed');
      const code = error instanceof Error && error.message.startsWith('authLogin.google.') ? error.message : 'authLogin.google.failed';
      return { success: false, error: code };
    }
  });

  ipcMain.handle('google-oauth-code-received', async (event, code: string) => {
    try {
      console.log('Main: Received Google OAuth code from renderer');
      return await GoogleOAuthService.resolvePendingAuth(code);
    } catch (error) {
      console.error('Error handling received Google OAuth code:', error);
      return false;
    }
  });

  ipcMain.handle('google-oauth-cancel', async () => {
    return GoogleOAuthService.cancelPendingAuth();
  });

  ipcMain.handle('google-oauth-refresh-token', async (event, refreshToken: string) => {
    try {
      const oauthService = new GoogleOAuthService();
      return await oauthService.refreshToken(refreshToken);
    } catch (error) {
      console.error('Error refreshing Google token:', error);
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('google-oauth-validate-tokens', async (event, tokens: any) => {
    try {
      const oauthService = new GoogleOAuthService();
      return await oauthService.validateTokens(tokens);
    } catch (error) {
      console.error('Error validating Google tokens:', error);
      return false;
    }
  });

  ipcMain.handle('db-get-clients', async () => {
    try {
      const response = await apiClient.getAllClients();
      return response.data || [];
    } catch (error) {
      console.error('Error getting clients:', error);
      return [];
    }
  });

  // Chat operations handlers
  ipcMain.handle('chat-create', async (event, title: string) => {
    try {
      const response = await apiClient.createChat(title);
      return response.data;
    } catch (error) {
      console.error('Error creating chat:', error);
      return null;
    }
  });

  ipcMain.handle('chat-get-by-id', async (event, id: number) => {
    try {
      const response = await apiClient.getChat(id);
      return response.data;
    } catch (error) {
      console.error('Error getting chat by id:', error);
      return null;
    }
  });

  ipcMain.handle('chat-get-messages', async (event, chatId: number) => {
    try {
      const response = await apiClient.getChatMessages(chatId);
      return response.data || [];
    } catch (error) {
      console.error('Error getting chat messages:', error);
      return [];
    }
  });

  ipcMain.handle('chat-create-message', async (event, messageData: any) => {
    try {
      const response = await apiClient.createChatMessage(messageData);
      return response.data;
    } catch (error) {
      console.error('Error creating chat message:', error);
      return null;
    }
  });
}

// Auto-updater event handlers
function setupAutoUpdater() {
  // Skip auto-update in development
  if (inDevelopment || isStagingBuild) {
    console.log('Auto-update disabled in development or staging mode');
    return;
  }

  autoUpdater.on('checking-for-update', () => {
    console.log('Checking for updates...');
  });

  autoUpdater.on('update-available', (info) => {
    console.log('Update available:', info.version);
    
    // Ask user if they want to download the update
    dialog.showMessageBox(mainWindow!, {
      type: 'info',
      title: 'עדכון זמין',
      message: `גרסה חדשה ${info.version} זמינה להורדה.`,
      detail: 'האם ברצונך להוריד ולהתקין את העדכון?',
      buttons: ['כן', 'לא'],
      defaultId: 0,
      cancelId: 1
    }).then((result) => {
      if (result.response === 0) {
        // User chose to download
        autoUpdater.downloadUpdate().catch((error) => {
          console.error('Failed to download update after user confirmation:', error);
        });
        
        // Show downloading notification
        dialog.showMessageBox(mainWindow!, {
          type: 'info',
          title: 'מוריד עדכון',
          message: 'העדכון מתבצע ברקע. תקבל הודעה כאשר יהיה מוכן להתקנה.',
          buttons: ['אישור']
        });
      }
    });
  });

  autoUpdater.on('update-not-available', () => {
    console.log('No updates available');
  });

  autoUpdater.on('error', (err) => {
    console.error('=== AUTO-UPDATER ERROR ===');
    console.error('Error details:', err);
    console.error('Error message:', err.message);
    console.error('Error stack:', err.stack);
  });

  autoUpdater.on('before-quit-for-update' as any, () => {
    console.log('autoUpdater before-quit-for-update event triggered');
  });

  autoUpdater.on('download-progress', (progressObj) => {
    const logMessage = `Download speed: ${progressObj.bytesPerSecond} - Downloaded ${progressObj.percent}% (${progressObj.transferred}/${progressObj.total})`;
    console.log(logMessage);
    
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('download-progress', {
        percent: progressObj.percent,
        transferred: progressObj.transferred,
        total: progressObj.total,
        bytesPerSecond: progressObj.bytesPerSecond
      });
    }
  });

  autoUpdater.on('update-downloaded', (info) => {
    console.log('=== UPDATE DOWNLOADED EVENT ===');
    console.log('Update version:', info.version);
    console.log('Update info:', JSON.stringify(info, null, 2));
    
    const downloadedUpdateHelper = (autoUpdater as any).downloadedUpdateHelper;
    console.log('downloadedUpdateHelper in update-downloaded:', downloadedUpdateHelper);
    
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update-downloaded', {
        version: info.version
      });
    }
    
    dialog.showMessageBox(mainWindow!, {
      type: 'info',
      title: 'עדכון מוכן',
      message: `גרסה ${info.version} הורדה בהצלחה והוכנה להתקנה.`,
      detail: 'האפליקציה תאותחל מחדש כדי להתקין את העדכון.',
      buttons: ['אתחל עכשיו', 'אתחל מאוחר יותר'],
      defaultId: 0,
      cancelId: 1
    }).then(async (result) => {
      if (result.response === 0) {
        console.log('User confirmed immediate restart for update');
        // The installer starts before the window closes, so unsaved work is asked about first.
        if (!await confirmRestartForUpdate()) return;
        setImmediate(() => {
          console.log('Invoking autoUpdater.quitAndInstall(false, true) from update-downloaded prompt');
          try {
            autoUpdater.quitAndInstall(false, true);
            console.log('autoUpdater.quitAndInstall call returned without throwing');
          } catch (error) {
            console.error('autoUpdater.quitAndInstall threw inside update-downloaded prompt', error);
          }
        });
      } else {
        console.log('User chose to postpone restart after update download');
      }
    });
  });

  // Check for updates on app start
  setTimeout(() => {
    autoUpdater.checkForUpdates().catch((err) => {
      console.error('Failed to check for updates:', err);
    });
  }, 3000); // Wait 3 seconds after app start
}

// IPC handler for manual update check
ipcMain.handle('check-for-updates', async () => {
  try {
    const result = await autoUpdater.checkForUpdates();
    
    // If no result, it might mean no updates available or no releases exist yet
    if (!result) {
      return {
        available: false,
        message: 'No updates available or no releases found',
        currentVersion: app.getVersion()
      };
    }
    
    return {
      available: result !== null,
      version: result?.updateInfo.version || null,
      currentVersion: app.getVersion()
    };
  } catch (error) {
    console.error('Error checking for updates:', error);
    
    // Handle specific GitHub 404 errors
    if (error instanceof Error && error.message.includes('404')) {
      console.error('Error checking for updates:', error);
      return {
        available: false,
        message: 'No releases found - this might be the first version, here the error: ' + error.message,
        currentVersion: app.getVersion()
      };
    }
    
    return { 
      available: false, 
      error: error instanceof Error ? error.message : 'Unknown error',
      currentVersion: app.getVersion()
    };
  }
});

// IPC handler for downloading update
ipcMain.handle('download-update', async () => {
  if (inDevelopment) {
    return { success: false, error: 'Updates disabled in development' };
  }
  
  try {
    await autoUpdater.downloadUpdate();
    return { success: true };
  } catch (error) {
    console.error('Error downloading update:', error);
    return { 
      success: false, 
      error: error instanceof Error ? error.message : 'Unknown error' 
    };
  }
});

ipcMain.handle('open-update-download-page', async () => {
  if (inDevelopment) {
    return openWindowsDownloadPage();
  }

  if (isWindows) {
    return openWindowsDownloadPage();
  }

  return {
    success: false,
    error: 'Manual download page is only used on Windows'
  };
});

ipcMain.handle('install-update', async () => {
  if (inDevelopment) {
    return { success: false, error: 'Updates disabled in development' };
  }

  console.log('=== INSTALL UPDATE REQUESTED ===');
  console.log('Current platform:', process.platform);
  console.log('Current arch:', process.arch);
  console.log('Current app version:', app.getVersion());
  console.log('App path:', app.getPath('exe'));
  console.log('App name:', app.getName());
  console.log('autoUpdater.autoInstallOnAppQuit value:', autoUpdater.autoInstallOnAppQuit);

  const downloadedUpdateHelper = (autoUpdater as any).downloadedUpdateHelper;
  console.log('downloadedUpdateHelper exists:', !!downloadedUpdateHelper);
  console.log('downloadedUpdateHelper full object:', JSON.stringify(downloadedUpdateHelper, null, 2));
  
  if (downloadedUpdateHelper && downloadedUpdateHelper.file) {
    const fs = require('fs');
    const { shell } = require('electron');
    const updateFileExists = fs.existsSync(downloadedUpdateHelper.file);
    console.log('Update file path:', downloadedUpdateHelper.file);
    console.log('Update file exists:', updateFileExists);
    
    if (updateFileExists) {
      const stats = fs.statSync(downloadedUpdateHelper.file);
      console.log('Update file size:', stats.size, 'bytes');
    } else {
      console.error('Update file does not exist at path:', downloadedUpdateHelper.file);
      return { success: false, error: 'Update file not found' };
    }

    console.log('Found downloaded update helper state:', {
      file: downloadedUpdateHelper.file,
      sha512: downloadedUpdateHelper.sha512,
      version: downloadedUpdateHelper.version
    });

    if (!await confirmRestartForUpdate()) return { success: false, canceled: true };

    try {
      console.log('Attempting to quit and install...');
      
      if (process.platform === 'darwin') {
        console.log('macOS detected - checking code signing status');
        
        const { execSync } = require('child_process');
        let isSigned = false;
        try {
          const codesignCheck = execSync(`codesign -dv "${app.getPath('exe')}" 2>&1`, { encoding: 'utf-8' });
          console.log('Code signing check result:', codesignCheck);
          isSigned = !codesignCheck.includes('code object is not signed');
        } catch (err) {
          console.log('Code signing check failed (app may not be signed):', err);
        }
        
        console.log('App is signed:', isSigned);
        
        if (!isSigned) {
          console.log('WARNING: App is not code-signed - auto-update may not work properly');
          console.log('Update file location:', downloadedUpdateHelper.file);
          console.log('You may need to manually install the update');
        }
        
        console.log('macOS detected - using quitAndInstall with forceRunAfter=true');
        
        setTimeout(() => {
          console.log('setTimeout callback executing for macOS install');
          
          const allWindows = BrowserWindow.getAllWindows();
          console.log('Found', allWindows.length, 'windows to close');
          
          allWindows.forEach((win, index) => {
            console.log(`Destroying window ${index + 1}`);
            try {
              win.removeAllListeners('close');
              win.destroy();
            } catch (err) {
              console.error(`Error destroying window ${index + 1}:`, err);
            }
          });
          
          console.log('All windows destroyed, calling quitAndInstall(false, true)');
          console.log('Parameters: isSilent=false, forceRunAfter=true');
          
          try {
            const result = autoUpdater.quitAndInstall(false, true);
            console.log('quitAndInstall returned:', result);
            console.log('quitAndInstall called successfully - app should restart');
            
            setTimeout(() => {
              console.log('WARNING: App still running after 3 seconds - quitAndInstall may have failed');
              console.log('This might indicate the app is not properly signed/notarized');
              if (!isSigned) {
                console.log('App is unsigned - attempting to open update file location');
                try {
                  shell.showItemInFolder(downloadedUpdateHelper.file);
                  const currentWindow = BrowserWindow.getFocusedWindow();
                  if (currentWindow) {
                    dialog.showMessageBox(currentWindow, {
                      type: 'warning',
                      title: 'עדכון ידני נדרש',
                      message: 'האפליקציה לא חתומה, ולכן עדכון אוטומטי אינו זמין.',
                      detail: `קובץ העדכון נמצא ב: ${downloadedUpdateHelper.file}\n\nאנא התקן את העדכון ידנית.`,
                      buttons: ['אישור']
                    });
                  }
                } catch (err) {
                  console.error('Failed to show update file location:', err);
                }
              }
              console.log('Forcing app.exit(0) as fallback');
              app.exit(0);
            }, 3000);
          } catch (err) {
            console.error('quitAndInstall threw error:', err);
            console.error('Error details:', JSON.stringify(err, Object.getOwnPropertyNames(err)));
            console.log('Forcing app.exit(0) due to error');
            app.exit(0);
          }
        }, 100);
      } else {
        console.log('Non-macOS platform - using standard quit');
        setImmediate(() => {
          console.log('setImmediate callback executing');
          try {
            autoUpdater.quitAndInstall(false, true);
            console.log('quitAndInstall returned');
          } catch (err) {
            console.error('quitAndInstall threw:', err);
          }
        });
      }
      
      return { success: true };
    } catch (error) {
      console.error('quitAndInstall setup failed:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  } else {
    console.log('No downloaded update found. Helper contents:', downloadedUpdateHelper);
    return { success: false, error: 'No update available to install' };
  }
});

// IPC handler for getting app version
ipcMain.handle('get-app-version', async () => {
  return app.getVersion();
});

async function installExtensions() {
  // Keep React DevTools opt-in; its extension service worker can corrupt/noise the dev profile.
  if (!inDevelopment || process.env.ELECTRON_INSTALL_REACT_DEVTOOLS !== '1') {
    return;
  }
  
  try {
    const result = await installExtension(REACT_DEVELOPER_TOOLS);
    console.log(`Extensions installed successfully: ${result.name}`);
  } catch (error) {
    console.warn("Failed to install React Developer Tools:", error);
  }
}

app.whenReady().then(() => {
  console.log('=== APP STARTUP ===');
  console.log('App version:', app.getVersion());
  console.log('App name:', app.getName());
  console.log('Platform:', process.platform);
  console.log('Arch:', process.arch);
  console.log('App path:', app.getPath('exe'));
  console.log('User data path:', app.getPath('userData'));
  console.log('Session data path:', app.getPath('sessionData'));
  
  setupIpcHandlers();
  installRecovery(() => mainWindow);
  createWindow();
  setupAutoUpdater();
  installExtensions();
});

app.on('before-quit', (event) => {
  console.log('=== APP BEFORE-QUIT EVENT TRIGGERED ===');
  console.log('Event defaultPrevented:', event.defaultPrevented);
});

app.on('will-quit', (event) => {
  console.log('=== APP WILL-QUIT EVENT TRIGGERED ===');
  console.log('Event defaultPrevented:', event.defaultPrevented);
});

app.on("window-all-closed", () => {
  console.log('=== WINDOW-ALL-CLOSED EVENT ===');
  console.log('Platform:', process.platform);
  if (process.platform !== "darwin") {
    console.log('Non-macOS: calling app.quit()');
    app.quit();
  } else {
    console.log('macOS: keeping app running (standard macOS behavior)');
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
//osX only ends

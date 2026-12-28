import { BrowserWindow, type WebContents } from "electron";
import type { PrintDocumentPayload, PrintDocumentResult, SystemPrinter } from "./print/print-types";

/** A hidden window that only renders the page being printed: no scripts, no navigation. */
function createPrintWindow() {
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      javascript: false,
    },
  });
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  return window;
}

/** The print answer arrives while the window's own printing code is still running, so the window closes a moment later. */
function closeAfterPrinting(window: BrowserWindow) {
  setTimeout(() => { if (!window.isDestroyed()) window.destroy(); }, 1000);
}

/** Returns whether Electron accepted the job for the system default printer. */
export async function printOnDefaultPrinter(source: WebContents, html: string): Promise<boolean> {
  const printer = (await source.getPrintersAsync()).find((printer) => printer.isDefault);
  if (!printer) return false;

  const window = createPrintWindow();
  const { webContents } = window;

  try {
    await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    return await new Promise<boolean>((resolve) => {
      webContents.print(
        { silent: true, deviceName: printer.name, pageSize: "A4", printBackground: true },
        (success) => resolve(success),
      );
    });
  } finally {
    closeAfterPrinting(window);
  }
}

export async function listPrinters(source: WebContents): Promise<SystemPrinter[]> {
  return (await source.getPrintersAsync()).map((printer) => ({
    name: printer.name,
    displayName: printer.displayName || printer.name,
    isDefault: Boolean(printer.isDefault),
  }));
}

/** Prints the pages the preview laid out: straight to the chosen printer, or through the system dialog. */
export async function printDocument(payload: PrintDocumentPayload): Promise<PrintDocumentResult> {
  const window = createPrintWindow();
  try {
    await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(payload.html)}`);
    return await new Promise<PrintDocumentResult>((resolve) => {
      window.webContents.print(
        {
          silent: !payload.systemDialog,
          ...(payload.printerName ? { deviceName: payload.printerName } : {}),
          pageSize: payload.pageSize,
          landscape: payload.landscape,
          copies: Math.min(99, Math.max(1, Math.floor(payload.copies) || 1)),
          color: payload.color,
          printBackground: true,
          margins: { marginType: "none" },
        },
        (success, failureReason) => {
          if (success) resolve({ success: true });
          else if (/cancell?ed/i.test(failureReason)) resolve({ success: false, canceled: true });
          else resolve({ success: false, error: failureReason });
        },
      );
    });
  } finally {
    closeAfterPrinting(window);
  }
}

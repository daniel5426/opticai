export interface PdfExportResult {
  success: boolean;
  canceled?: boolean;
  filePath?: string;
  error?: string;
}

export async function exportHtmlToPdf(
  html: string,
  defaultFileName: string,
): Promise<PdfExportResult> {
  const exporter = window.electronAPI?.exportHtmlToPdf;
  if (!exporter) {
    throw new Error("ייצוא PDF זמין רק באפליקציית הדסקטופ");
  }

  return exporter({ html, defaultFileName });
}

const PRINT_FRAME_ID = "print-frame";
const DIRECT_PRINT_KEY = "prysm.direct-print";

export function supportsDirectPrinting(): boolean {
  return typeof window.electronAPI?.printHtmlSilently === "function";
}

/** Opt-in: unless it was switched on, printing shows the preview first. */
export function isDirectPrintingEnabled(): boolean {
  try {
    return localStorage.getItem(DIRECT_PRINT_KEY) === "true";
  } catch {
    return false;
  }
}

export function setDirectPrintingEnabled(enabled: boolean): void {
  localStorage.setItem(DIRECT_PRINT_KEY, String(enabled));
}

type PrintPreviewHandler = (html: string) => void;

let previewHandler: PrintPreviewHandler | null = null;

/** The app's print preview registers itself here. Returns a function that unregisters it. */
export function registerPrintPreview(handler: PrintPreviewHandler) {
  previewHandler = handler;
  return () => {
    if (previewHandler === handler) previewHandler = null;
  };
}

/**
 * Uses the default printer when direct printing is enabled and available. Otherwise opens the print preview,
 * or the print dialog when no preview is mounted.
 */
export async function printHtml(html: string): Promise<void> {
  const printDirectly = window.electronAPI?.printHtmlSilently;
  if (printDirectly && isDirectPrintingEnabled()) {
    try {
      if (await printDirectly(html)) return;
    } catch {
      // The preview or the print dialog lets the user choose a printer if direct submission fails.
    }
  }

  if (previewHandler) {
    previewHandler(html);
    return;
  }
  await printInFrame(html);
}

/**
 * Opens the system's or the browser's print dialog for a page.
 * The page sits in a hidden frame. print() can return while the dialog is still open, so the frame stays until the next print.
 */
export async function printInFrame(html: string): Promise<void> {
  document.getElementById(PRINT_FRAME_ID)?.remove();
  const frame = document.createElement("iframe");
  frame.id = PRINT_FRAME_ID;
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  Object.assign(frame.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0" });
  const loaded = new Promise<void>((resolve) => frame.addEventListener("load", () => resolve(), { once: true }));
  frame.srcdoc = html;
  document.body.appendChild(frame);
  // Images have loaded by the frame's load event; fonts may still be on their way.
  await loaded;
  const view = frame.contentWindow;
  if (!view) throw new Error("Print frame unavailable");
  await view.document.fonts?.ready;
  view.focus();
  view.print();
}

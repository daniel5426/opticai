import {
  DEFAULT_PAGE_SETTINGS,
  isPaperSize,
  normalizeCustomSize,
  MAX_SCALE,
  MIN_SCALE,
  type PageSettings,
} from "./print-layout";

/** What is being printed. Each kind remembers its own page setup, so an envelope stays an envelope. */
export type PrintKind = "order" | "referral" | "prescription" | "attendance" | "general";

export interface PrintSettings extends PageSettings {
  color: boolean;
  printer: string;
}

export const DEFAULT_PRINTER = "__default__";
/** Settings saved before they were kept per kind; every kind starts from them. */
const LEGACY_KEY = "print-preview-settings";

export const DEFAULT_PRINT_SETTINGS: PrintSettings = { ...DEFAULT_PAGE_SETTINGS, color: true, printer: DEFAULT_PRINTER };

function storageKey(kind: PrintKind) {
  return `${LEGACY_KEY}:${kind}`;
}

function read(key: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(window.localStorage.getItem(key) || "null");
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

/** Anything stored is checked, so a value from an older or newer version never breaks printing. */
export function sanitizePrintSettings(stored: Record<string, unknown> | null): PrintSettings {
  const defaults = DEFAULT_PRINT_SETTINGS;
  if (!stored) return { ...defaults, customSize: { ...defaults.customSize } };
  const scale = Number(stored.scale);
  return {
    paper: isPaperSize(stored.paper) ? stored.paper : defaults.paper,
    customSize: normalizeCustomSize(stored.customSize as PageSettings["customSize"] | undefined),
    orientation: pick(stored.orientation, ["portrait", "landscape"], defaults.orientation),
    margins: pick(stored.margins, ["default", "narrow", "none"], defaults.margins),
    scaleMode: pick(stored.scaleMode, ["fit", "actual", "custom"], defaults.scaleMode),
    scale: Number.isFinite(scale) ? Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale)) : defaults.scale,
    color: typeof stored.color === "boolean" ? stored.color : defaults.color,
    printer: typeof stored.printer === "string" && stored.printer ? stored.printer : defaults.printer,
  };
}

/** Settings the user chose to keep for every print from the app (never other programs). While they exist, they win over each kind's. */
const SAVED_FOR_ALL_KEY = `${LEGACY_KEY}:all`;

function write(key: string, settings: PrintSettings) {
  try {
    window.localStorage.setItem(key, JSON.stringify(settings));
  } catch {
    // Remembering the settings is a convenience only.
  }
}

export function isSavedForAllPrints(): boolean {
  return read(SAVED_FOR_ALL_KEY) !== null;
}

/** Every print from now on uses these settings, and later changes update them, until this is switched off. */
export function saveForAllPrints(settings: PrintSettings) {
  write(SAVED_FOR_ALL_KEY, settings);
}

export function stopSavingForAllPrints() {
  try {
    window.localStorage.removeItem(SAVED_FOR_ALL_KEY);
  } catch {
    // Nothing was saved.
  }
}

/**
 * The saved settings for all prints when there are any; otherwise the setup last used for this kind of document.
 * The number of copies is never remembered, so it never surprises.
 */
export function loadPrintSettings(kind: PrintKind = "general"): PrintSettings {
  return sanitizePrintSettings(read(SAVED_FOR_ALL_KEY) ?? read(storageKey(kind)) ?? read(LEGACY_KEY));
}

export function storePrintSettings(settings: PrintSettings, kind: PrintKind = "general") {
  write(isSavedForAllPrints() ? SAVED_FOR_ALL_KEY : storageKey(kind), settings);
}

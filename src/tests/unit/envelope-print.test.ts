import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/print/print-layout', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/print/print-layout')>()),
  // jsdom has no layout engine; the pagination itself runs in the real preview.
  layOutDocument: vi.fn(async (html: string) => `<laid-out>${html}</laid-out>`),
}));

import { printHtml, registerPrintPreview, setDirectPrintingEnabled } from '@/lib/pdf-exporter';
import {
  buildPreviewDocument,
  contentZoom,
  DEFAULT_PAGE_SETTINGS,
  electronPageSize,
  isEnvelope,
  layOutDocument,
  mmToPx,
  normalizeCustomSize,
  paperSizeMm,
} from '@/lib/print/print-layout';
import { loadPrintSettings, sanitizePrintSettings, storePrintSettings } from '@/lib/print/print-settings';

const ORDER = '<!doctype html><html dir="rtl" lang="he"><head><title>הזמנה</title><style>@page { size: A4; margin: 12mm 14mm; }</style></head><body><p>הזמנה</p></body></html>';

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(layOutDocument).mockClear();
  localStorage.clear();
});

it.each([
  ['DL', 'portrait', { width: 110, height: 220 }],
  ['DL', 'landscape', { width: 220, height: 110 }],
  ['C5', 'portrait', { width: 162, height: 229 }],
  ['C6', 'landscape', { width: 162, height: 114 }],
] as const)('sizes a %s envelope %s', (paper, orientation, size) => {
  expect(isEnvelope(paper)).toBe(true);
  expect(paperSizeMm({ paper, orientation })).toEqual(size);
});

it('keeps a custom envelope within printable limits, short side first', () => {
  expect(normalizeCustomSize({ width: 240, height: 125.4 })).toEqual({ width: 125, height: 240 });
  expect(normalizeCustomSize({ width: 5, height: 9000 })).toEqual({ width: 50, height: 500 });
  expect(normalizeCustomSize({ width: Number.NaN, height: -1 })).toEqual(DEFAULT_PAGE_SETTINGS.customSize);
  expect(paperSizeMm({ paper: 'custom', orientation: 'landscape', customSize: { width: 120, height: 235 } })).toEqual({ width: 235, height: 120 });
  expect(isEnvelope('A4')).toBe(false);
});

it('gives Electron standard paper by name and envelopes by their exact size in microns', () => {
  expect(electronPageSize({ paper: 'A4' })).toBe('A4');
  expect(electronPageSize({ paper: 'DL' })).toEqual({ width: 110_000, height: 220_000 });
  expect(electronPageSize({ paper: 'custom', customSize: { width: 229, height: 162 } })).toEqual({ width: 162_000, height: 229_000 });
});

it('prints an order onto the envelope page with small margins instead of the letter margins', () => {
  const html = buildPreviewDocument(ORDER, { ...DEFAULT_PAGE_SETTINGS, paper: 'DL' });
  expect(html.match(/@page/g)).toHaveLength(1);
  expect(html).toContain('@page { size: 110mm 220mm; margin: 0; }');
  expect(html).toContain('width: 110mm; height: 219.5mm; padding: 5mm 5mm;');
  expect(buildPreviewDocument(ORDER, { ...DEFAULT_PAGE_SETTINGS, paper: 'C5', margins: 'none', orientation: 'landscape' }))
    .toContain('@page { size: 229mm 162mm; margin: 0; }');
  // A different custom size is a different preview, so the dialog redraws it.
  const custom = (width: number) => buildPreviewDocument(ORDER, { ...DEFAULT_PAGE_SETTINGS, paper: 'custom', customSize: { width, height: 235 } });
  expect(custom(120)).toContain('size: 120mm 235mm');
  expect(custom(120)).not.toBe(custom(125));
});

it('shrinks the whole design proportionally to the envelope width, and never enlarges it', () => {
  const textWidthPx = mmToPx(110 - 2 * 5);
  expect(contentZoom({ scaleMode: 'fit', scale: 100 }, textWidthPx, 182)).toBeCloseTo(100 / 182, 2);
  expect(contentZoom({ scaleMode: 'fit', scale: 100 }, mmToPx(300), 182)).toBe(1);
  expect(contentZoom({ scaleMode: 'actual', scale: 100 }, textWidthPx, 182)).toBe(1);
  expect(contentZoom({ scaleMode: 'custom', scale: 70 }, textWidthPx, 182)).toBe(0.7);
});

it('remembers the page setup per kind of document, starting from the settings saved before', () => {
  localStorage.setItem('print-preview-settings', JSON.stringify({ paper: 'A5', printer: 'Office' }));
  expect(loadPrintSettings('order')).toMatchObject({ paper: 'A5', printer: 'Office' });

  storePrintSettings({ ...loadPrintSettings('order'), paper: 'DL' }, 'order');
  expect(loadPrintSettings('order').paper).toBe('DL');
  expect(loadPrintSettings('referral').paper).toBe('A5');
});

it('ignores stored values it does not know', () => {
  expect(sanitizePrintSettings({ paper: 'B9', orientation: 'diagonal', margins: 'wide', scale: 900, customSize: 'x', color: 'yes' }))
    .toMatchObject({ paper: 'A4', orientation: 'portrait', margins: 'default', scale: 150, customSize: DEFAULT_PAGE_SETTINGS.customSize, color: true });
});

it('direct printing lays the order out on its remembered envelope and printer', async () => {
  const printDocument = vi.fn().mockResolvedValue({ success: true });
  const printHtmlSilently = vi.fn();
  vi.stubGlobal('electronAPI', { printDocument, printHtmlSilently });
  setDirectPrintingEnabled(true);
  storePrintSettings({ ...loadPrintSettings('order'), paper: 'C6', orientation: 'landscape', printer: 'Envelopes' }, 'order');

  await printHtml(ORDER, { kind: 'order' });

  expect(layOutDocument).toHaveBeenCalledWith(ORDER, expect.objectContaining({ paper: 'C6', orientation: 'landscape' }));
  expect(printDocument).toHaveBeenCalledExactlyOnceWith({
    html: `<laid-out>${ORDER}</laid-out>`,
    printerName: 'Envelopes',
    pageSize: { width: 114_000, height: 162_000 },
    landscape: true,
    copies: 1,
    color: true,
  });
  expect(printHtmlSilently).not.toHaveBeenCalled();
});

it('opens the preview for that kind when direct printing fails', async () => {
  vi.stubGlobal('electronAPI', { printDocument: vi.fn().mockResolvedValue({ success: false, error: 'offline' }), printHtmlSilently: vi.fn() });
  setDirectPrintingEnabled(true);
  const preview = vi.fn();
  const unregister = registerPrintPreview(preview);

  await printHtml(ORDER, { kind: 'order' });
  unregister();

  expect(preview).toHaveBeenCalledExactlyOnceWith(ORDER, 'order');
});

it('uses the settings saved for all prints for every kind, updates them on change, and returns to each kind when turned off', async () => {
  const { isSavedForAllPrints, saveForAllPrints, stopSavingForAllPrints } = await import('@/lib/print/print-settings');
  storePrintSettings({ ...loadPrintSettings('referral'), paper: 'A5' }, 'referral');
  expect(isSavedForAllPrints()).toBe(false);

  saveForAllPrints({ ...loadPrintSettings('order'), paper: 'C5', orientation: 'landscape' });
  expect(isSavedForAllPrints()).toBe(true);
  expect(loadPrintSettings('order')).toMatchObject({ paper: 'C5', orientation: 'landscape' });
  expect(loadPrintSettings('referral')).toMatchObject({ paper: 'C5', orientation: 'landscape' });

  storePrintSettings({ ...loadPrintSettings('attendance'), paper: 'DL' }, 'attendance');
  expect(loadPrintSettings('general').paper).toBe('DL');

  stopSavingForAllPrints();
  expect(loadPrintSettings('referral').paper).toBe('A5');
});

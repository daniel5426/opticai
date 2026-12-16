import { expect, it, vi } from 'vitest';
import { printHtml, registerPrintPreview } from '@/lib/pdf-exporter';
import { buildPreviewDocument, DEFAULT_PAGE_SETTINGS, paperSizeMm } from '@/lib/print/print-layout';

const SOURCE = '<!doctype html><html dir="rtl" lang="he"><head><title>t</title><style>@page { size: A4; margin: 12mm 14mm; } p { color: red }</style></head><body><p>one</p></body></html>';

it('replaces the page rule with the chosen paper and keeps the document margins', () => {
  const html = buildPreviewDocument(SOURCE, { ...DEFAULT_PAGE_SETTINGS, paper: 'A5', orientation: 'landscape' });
  expect(html.match(/@page/g)).toHaveLength(1);
  expect(html).toContain('@page { size: 210mm 148mm; margin: 0; }');
  expect(html).toContain('padding: 12mm 14mm');
  expect(buildPreviewDocument(SOURCE, { ...DEFAULT_PAGE_SETTINGS, margins: 'narrow' })).toContain('padding: 6mm 6mm');
  expect(paperSizeMm({ paper: 'A4', orientation: 'portrait' })).toEqual({ width: 210, height: 297 });
});

// The dialog reloads the preview only when this HTML changes, so every layout setting has to show up in it.
it('changes the preview whenever the scaling changes', () => {
  const build = (scaleMode: 'fit' | 'actual' | 'custom', scale: number) => buildPreviewDocument(SOURCE, { ...DEFAULT_PAGE_SETTINGS, scaleMode, scale });
  expect(new Set([build('fit', 100), build('actual', 100), build('custom', 100), build('custom', 140)]).size).toBe(4);
});

it('takes the design width from the document, so wider margins do not shrink it on A4', () => {
  const html = buildPreviewDocument('<style>@page { size: A4; margin: 15mm 20mm; }</style><p>x</p>', DEFAULT_PAGE_SETTINGS);
  expect(html).toContain('<meta name="pp-design-width" content="170">');
});

it('keeps every order of a group as its own section', () => {
  const html = buildPreviewDocument('<body><section class="group-print-page"><p>a</p></section><section class="group-print-page"><p>b</p></section></body>', DEFAULT_PAGE_SETTINGS);
  expect(html.match(/class="pp-section"/g)).toHaveLength(2);
});

it('sends prints to the preview while it is mounted', async () => {
  const preview = vi.fn();
  const unregister = registerPrintPreview(preview);
  await printHtml('<p>x</p>');
  expect(preview).toHaveBeenCalledWith('<p>x</p>', 'general');
  expect(document.getElementById('print-frame')).toBeNull();
  unregister();
});

/** Turns a print document into explicit paper pages, so the preview and the printout are the same HTML. */

export const PAPER_SIZES = {
  A4: { width: 210, height: 297 },
  A5: { width: 148, height: 210 },
  Letter: { width: 215.9, height: 279.4 },
  Legal: { width: 215.9, height: 355.6 },
} as const;

/** The envelopes clinics print orders on, portrait (short side × long side). */
export const ENVELOPE_SIZES = {
  DL: { width: 110, height: 220 },
  C5: { width: 162, height: 229 },
  C6: { width: 114, height: 162 },
} as const;

export type StandardPaper = keyof typeof PAPER_SIZES;
export type EnvelopeSize = keyof typeof ENVELOPE_SIZES;
/** "custom" is an envelope the clinic measured itself; its size is in customSize. */
export type PaperSize = StandardPaper | EnvelopeSize | "custom";
export type Orientation = "portrait" | "landscape";
export type MarginPreset = "default" | "narrow" | "none";
export type ScaleMode = "fit" | "actual" | "custom";

export interface SizeMm {
  width: number;
  height: number;
}

export interface PageSettings {
  paper: PaperSize;
  /** Millimetres of a "custom" envelope. */
  customSize: SizeMm;
  orientation: Orientation;
  margins: MarginPreset;
  scaleMode: ScaleMode;
  /** Percent, used when scaleMode is "custom". */
  scale: number;
}

export const DEFAULT_PAGE_SETTINGS: PageSettings = {
  paper: "A4",
  customSize: { width: 120, height: 235 },
  orientation: "portrait",
  margins: "default",
  scaleMode: "fit",
  scale: 100,
};

export const MIN_SCALE = 50;
export const MAX_SCALE = 150;

/** Text width of a document that does not say: A4 less 14mm on each side. */
const DEFAULT_DESIGN_WIDTH_MM = 182;
const MIN_FIT_ZOOM = 0.4;
const PX_PER_MM = 96 / 25.4;
const DEFAULT_MARGINS = { vertical: "12mm", horizontal: "14mm" };

export const CUSTOM_SIZE_MIN_MM = 50;
export const CUSTOM_SIZE_MAX_MM = 500;
export const DEFAULT_ENVELOPE: EnvelopeSize = "DL";

export function isStandardPaper(paper: unknown): paper is StandardPaper {
  return typeof paper === "string" && Object.hasOwn(PAPER_SIZES, paper);
}

export function isEnvelope(paper: unknown): paper is EnvelopeSize | "custom" {
  return paper === "custom" || (typeof paper === "string" && Object.hasOwn(ENVELOPE_SIZES, paper));
}

export function isPaperSize(paper: unknown): paper is PaperSize {
  return isStandardPaper(paper) || isEnvelope(paper);
}

function clampSide(value: unknown, fallback: number) {
  const mm = Number(value);
  if (!Number.isFinite(mm) || mm <= 0) return fallback;
  return Math.round(Math.min(CUSTOM_SIZE_MAX_MM, Math.max(CUSTOM_SIZE_MIN_MM, mm)));
}

/** A custom size kept within printable limits, short side first; orientation decides which way it lies. */
export function normalizeCustomSize(size: Partial<SizeMm> | undefined): SizeMm {
  const fallback = DEFAULT_PAGE_SETTINGS.customSize;
  const width = clampSide(size?.width, fallback.width);
  const height = clampSide(size?.height, fallback.height);
  return { width: Math.min(width, height), height: Math.max(width, height) };
}

/** Portrait size of a paper or envelope in millimetres. */
export function portraitSizeMm({ paper, customSize }: { paper: PaperSize; customSize?: Partial<SizeMm> }): SizeMm {
  if (paper === "custom") return normalizeCustomSize(customSize);
  const { width, height } = isEnvelope(paper) ? ENVELOPE_SIZES[paper] : PAPER_SIZES[paper];
  return { width, height };
}

export function paperSizeMm(settings: { paper: PaperSize; orientation: Orientation; customSize?: Partial<SizeMm> }): SizeMm {
  const { width, height } = portraitSizeMm(settings);
  return settings.orientation === "portrait" ? { width, height } : { width: height, height: width };
}

/**
 * The page size to hand Electron's webContents.print(): the standard name printers know,
 * or an envelope's exact portrait size in microns; landscape is passed separately.
 */
export function electronPageSize(settings: { paper: PaperSize; customSize?: Partial<SizeMm> }): StandardPaper | SizeMm {
  if (isStandardPaper(settings.paper)) return settings.paper;
  const { width, height } = portraitSizeMm(settings);
  return { width: width * 1000, height: height * 1000 };
}

export function mmToPx(mm: number) {
  return mm * PX_PER_MM;
}

const PAGE_RULE = /@page\s*\{[^}]*\}/g;

/** The margins the document itself asks for in its @page rule. */
function documentMargins(css: string) {
  const value = css.match(/@page\s*\{[^}]*?margin:\s*([^;}]+)/)?.[1]?.trim().split(/\s+/);
  return value ? { vertical: value[0], horizontal: value[1] ?? value[0] } : DEFAULT_MARGINS;
}

/** An envelope has no room for a letter's margins; its default leaves just enough for the printer's grip. */
export const ENVELOPE_MARGIN_MM = 5;

function marginsFor(preset: MarginPreset, css: string, paper: PaperSize) {
  if (preset === "none") return { vertical: "0mm", horizontal: "0mm" };
  if (preset === "narrow") return { vertical: "6mm", horizontal: "6mm" };
  if (isEnvelope(paper)) return { vertical: `${ENVELOPE_MARGIN_MM}mm`, horizontal: `${ENVELOPE_MARGIN_MM}mm` };
  return documentMargins(css);
}

/** The text width a document is designed for: A4 less the side margins it asks for. */
function designWidthMm(css: string) {
  const horizontal = documentMargins(css).horizontal.match(/^([\d.]+)mm$/);
  return horizontal ? PAPER_SIZES.A4.width - 2 * Number(horizontal[1]) : DEFAULT_DESIGN_WIDTH_MM;
}

function escapeAttribute(value: string) {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/** Scaling is applied while paginating; naming it in the HTML makes a change reload the preview. */
function scaleKey({ scaleMode, scale }: Pick<PageSettings, "scaleMode" | "scale">) {
  return scaleMode === "custom" ? `${scaleMode}:${Number(scale)}` : scaleMode;
}

/** The document with its content still unpaginated; paginate() lays it out once it is rendered. */
export function buildPreviewDocument(sourceHtml: string, settings: PageSettings): string {
  const source = new DOMParser().parseFromString(sourceHtml, "text/html");
  const css = Array.from(source.querySelectorAll("style"), (style) => style.textContent ?? "").join("\n");
  const margins = marginsFor(settings.margins, css, settings.paper);
  const { width, height } = paperSizeMm(settings);
  // Order groups mark one section per order; each starts on its own page.
  const groups = Array.from(source.body.querySelectorAll(":scope > .group-print-page, :scope > section.page"));
  const sections = (groups.length ? groups : [source.body])
    .map((section) => `<div class="pp-section">${section.innerHTML}</div>`)
    .join("");
  const root = source.documentElement;

  return `<!doctype html><html dir="${escapeAttribute(root.getAttribute("dir") ?? "rtl")}" lang="${escapeAttribute(root.getAttribute("lang") ?? "he")}"><head><meta charset="utf-8"><meta name="pp-scale" content="${scaleKey(settings)}"><meta name="pp-design-width" content="${designWidthMm(css)}"><title>${escapeAttribute(source.title)}</title><style>${css.replace(PAGE_RULE, "")}</style><style>
@page { size: ${width}mm ${height}mm; margin: 0; }
html, body { margin: 0 !important; padding: 0 !important; width: auto !important; }
.pp-source { visibility: hidden; position: absolute; }
/* Slightly under the paper height, so rounding never adds a blank page. */
.pp-page { box-sizing: border-box; width: ${width}mm; height: ${height - 0.5}mm; padding: ${margins.vertical} ${margins.horizontal}; overflow: hidden; background: #fff; break-after: page; }
.pp-page:last-child { break-after: auto; }
.pp-content { display: flow-root; }
@media screen {
  html, body { background: transparent !important; overflow: hidden; }
  .pp-page { margin-bottom: ${PREVIEW_PAGE_GAP_PX}px; box-shadow: 0 1px 8px rgb(0 0 0 / 0.18); }
  .pp-page:last-child { margin-bottom: 0; }
}
</style></head><body><div class="pp-source">${sections}</div></body></html>`;
}

export const PREVIEW_PAGE_GAP_PX = 20;

/** The zoom a section starts at: the user's custom scale, 100%, or the design's width shrunk to the page's text width. */
export function contentZoom(settings: Pick<PageSettings, "scaleMode" | "scale">, contentWidthPx: number, designWidth: number) {
  if (settings.scaleMode === "custom") return Math.min(MAX_SCALE, Math.max(MIN_SCALE, settings.scale)) / 100;
  if (settings.scaleMode === "actual" || !contentWidthPx) return 1;
  // Fitting a smaller paper shrinks the whole design instead of squeezing its columns.
  // A pixel of tolerance, so rounding never shrinks a page that already has the full width.
  return Math.min(1, (contentWidthPx + 1) / mmToPx(designWidth));
}

function createPage(document: Document, zoom: number) {
  const page = document.createElement("section");
  page.className = "pp-page";
  const content = document.createElement("div");
  content.className = "pp-content";
  content.style.zoom = String(zoom);
  page.appendChild(content);
  document.body.appendChild(page);
  return { page, content };
}

type Page = ReturnType<typeof createPage>;

function availableSize(document: Document, page: HTMLElement) {
  const style = document.defaultView!.getComputedStyle(page);
  const px = (value: string) => parseFloat(value) || 0;
  return {
    width: page.clientWidth - px(style.paddingLeft) - px(style.paddingRight),
    height: page.clientHeight - px(style.paddingTop) - px(style.paddingBottom),
  };
}

function overflows(document: Document, { page, content }: Page) {
  return content.getBoundingClientRect().height > availableSize(document, page).height + 0.5;
}

/** Shrinks one page's content until it fits. Returns false when even the smallest size does not. */
function shrinkToFit(document: Document, page: Page) {
  let zoom = Number(page.content.style.zoom) || 1;
  while (overflows(document, page) && zoom > MIN_FIT_ZOOM) {
    zoom = Math.max(MIN_FIT_ZOOM, zoom - 0.01);
    page.content.style.zoom = String(zoom);
  }
  return !overflows(document, page);
}

function flow(document: Document, nodes: Element[], zoom: number) {
  let current = createPage(document, zoom);
  for (const node of nodes) {
    current.content.appendChild(node);
    if (!overflows(document, current)) continue;
    // A heading moves to the next page together with the block it introduces.
    const moved: Element[] = [node];
    while (moved[0].previousElementSibling && /^H[1-6]$/.test(moved[0].previousElementSibling.tagName)) {
      moved.unshift(moved[0].previousElementSibling);
    }
    if (current.content.firstElementChild !== moved[0]) {
      current = createPage(document, zoom);
      current.content.append(...moved);
      if (!overflows(document, current)) continue;
    }
    // Attendance tables can span a year. Repeat column headings on continuation pages.
    if (node.tagName === "TABLE" && node.querySelector("th")) {
      const rows = Array.from((node as HTMLTableElement).rows);
      const header = rows.shift();
      if (header && rows.length) {
        const table = node.cloneNode(false) as HTMLTableElement;
        node.replaceWith(table);
        let body = table.createTBody();
        body.append(header.cloneNode(true));
        for (const row of rows) {
          body.append(row);
          if (body.rows.length <= 2 || !overflows(document, current)) continue;
          current = createPage(document, zoom);
          const next = table.cloneNode(false) as HTMLTableElement;
          current.content.append(next);
          body = next.createTBody();
          body.append(header.cloneNode(true), row);
        }
        continue;
      }
    }
    if (!shrinkToFit(document, current)) {
      // Let Chromium fragment an oversized indivisible preview block when printing.
      current.page.style.height = "auto";
      current.page.style.overflow = "visible";
    }
  }
}

/** Lays the sections of a rendered preview document out on pages and returns the page count. */
export function paginate(document: Document, settings: PageSettings): number {
  const source = document.querySelector(".pp-source");
  if (!source) return document.querySelectorAll(".pp-page").length;

  const designWidth = Number(document.querySelector('meta[name="pp-design-width"]')?.getAttribute("content")) || DEFAULT_DESIGN_WIDTH_MM;

  for (const section of Array.from(source.children)) {
    const nodes = Array.from(section.children);
    const first = createPage(document, 1);
    const zoom = contentZoom(settings, availableSize(document, first.page).width, designWidth);
    first.content.style.zoom = String(zoom);
    if (settings.scaleMode === "fit") {
      first.content.append(...nodes);
      if (shrinkToFit(document, first)) continue;
    }
    // Too long for one page, or not fitting was asked for: continue over as many pages as needed.
    first.page.remove();
    flow(document, nodes, zoom);
  }

  source.remove();
  return document.querySelectorAll(".pp-page").length;
}

export function serializeDocument(document: Document) {
  return `<!doctype html>${document.documentElement.outerHTML}`;
}

/**
 * Lays a document out exactly as the preview would, in an off-screen frame, and returns the printable pages.
 * Direct printing uses it so the remembered paper, envelope and scaling apply without opening the preview.
 */
export async function layOutDocument(sourceHtml: string, settings: PageSettings): Promise<string | null> {
  const { width, height } = paperSizeMm(settings);
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.tabIndex = -1;
  Object.assign(frame.style, {
    position: "fixed",
    left: "-100000px",
    top: "0",
    width: `${mmToPx(width)}px`,
    height: `${mmToPx(height)}px`,
    border: "0",
    visibility: "hidden",
  });
  const loaded = new Promise<void>((resolve) => frame.addEventListener("load", () => resolve(), { once: true }));
  frame.srcdoc = buildPreviewDocument(sourceHtml, settings);
  document.body.appendChild(frame);
  try {
    await loaded;
    const rendered = frame.contentDocument;
    if (!rendered) return null;
    await rendered.fonts?.ready;
    return paginate(rendered, settings) ? serializeDocument(rendered) : null;
  } finally {
    frame.remove();
  }
}

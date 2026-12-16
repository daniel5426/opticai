import * as React from "react";
import { Check, FileDown, FileText, Loader2, Mail, Minus, Plus, Printer, RectangleHorizontal, RectangleVertical } from "lucide-react";
import * as ToggleGroupPrimitive from "@radix-ui/react-toggle-group";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { exportHtmlToPdf, printInFrame } from "@/lib/pdf-exporter";
import {
  buildPreviewDocument,
  CUSTOM_SIZE_MAX_MM,
  CUSTOM_SIZE_MIN_MM,
  DEFAULT_ENVELOPE,
  electronPageSize,
  ENVELOPE_SIZES,
  isEnvelope,
  MAX_SCALE,
  MIN_SCALE,
  mmToPx,
  normalizeCustomSize,
  paginate,
  PAPER_SIZES,
  paperSizeMm,
  PREVIEW_PAGE_GAP_PX,
  serializeDocument,
  type MarginPreset,
  type Orientation,
  type PaperSize,
  type ScaleMode,
} from "@/lib/print/print-layout";
import type { SystemPrinter } from "@/lib/print/print-types";
import {
  DEFAULT_PRINTER,
  isSavedForAllPrints,
  loadPrintSettings,
  saveForAllPrints,
  stopSavingForAllPrints,
  storePrintSettings,
  type PrintKind,
  type PrintSettings,
} from "@/lib/print/print-settings";
import { cn } from "@/utils/tailwind";
import { useAppLocale } from "@/localization/use-app-locale";

const PREVIEW_PADDING_PX = 24;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-muted-foreground text-xs font-medium">{label}</Label>
      {children}
    </div>
  );
}

function SettingSelect({ label, value, onChange, options }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  const { direction } = useAppLocale();
  return (
    <Field label={label}>
      <Select value={value} onValueChange={onChange} dir={direction} clearable={false}>
        <SelectTrigger className="h-9 w-full" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

/** Two or three choices side by side; the chosen one is filled with the primary colour and checked. */
function Segmented<T extends string>({ label, value, onChange, options }: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: Array<{ value: T; label: string; icon: React.ComponentType<{ className?: string }> }>;
}) {
  const { direction } = useAppLocale();
  return (
    <Field label={label}>
      <ToggleGroupPrimitive.Root
        type="single"
        dir={direction}
        aria-label={label}
        value={value}
        onValueChange={(next) => next && onChange(next as T)}
        className="grid gap-2"
        style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
      >
        {options.map(({ value: option, label: optionLabel, icon: Icon }) => (
          <ToggleGroupPrimitive.Item
            key={option}
            value={option}
            className={cn(
              "group relative flex h-10 min-w-0 items-center justify-center gap-2 rounded-lg border px-3 text-sm outline-none transition-colors",
              "border-input bg-background text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              "focus-visible:ring-ring/50 focus-visible:ring-[3px]",
              "data-[state=on]:border-primary data-[state=on]:bg-primary/10 data-[state=on]:text-primary data-[state=on]:font-semibold data-[state=on]:ring-1 data-[state=on]:ring-primary",
            )}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span className="truncate">{optionLabel}</span>
            <span
              aria-hidden="true"
              className="bg-primary text-primary-foreground absolute -top-1.5 -end-1.5 hidden h-4 w-4 items-center justify-center rounded-full group-data-[state=on]:flex"
            >
              <Check className="h-3 w-3" strokeWidth={3} />
            </span>
          </ToggleGroupPrimitive.Item>
        ))}
      </ToggleGroupPrimitive.Root>
    </Field>
  );
}

/** One side of a custom envelope; the page follows it once the value is complete, not at every keystroke. */
function SideInput({ label, value, onCommit }: { label: string; value: number; onCommit: (value: number) => void }) {
  const [draft, setDraft] = React.useState(String(value));
  React.useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const mm = Number(draft);
    if (Number.isFinite(mm) && mm > 0 && mm !== value) onCommit(mm);
    else setDraft(String(value));
  };
  return (
    // A plain field: the preview is mounted outside the user context the app's Input reads.
    <input
      type="number"
      inputMode="numeric"
      min={CUSTOM_SIZE_MIN_MM}
      max={CUSTOM_SIZE_MAX_MM}
      className="bg-field border-input focus-visible:border-ring h-9 min-w-0 flex-1 rounded-md border px-2 text-center text-sm tabular-nums outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      aria-label={label}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
      }}
    />
  );
}

export function PrintPreviewDialog({ html, kind = "general", onClose }: { html: string; kind?: PrintKind; onClose: () => void }) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const text = (key: string, options?: Record<string, unknown>) => String(t(`printPreview.${key}`, options));
  const desktop = Boolean(window.electronAPI?.printDocument);

  const [settings, setSettings] = React.useState(() => loadPrintSettings(kind));
  const [copies, setCopies] = React.useState(1);
  const [printers, setPrinters] = React.useState<SystemPrinter[]>([]);
  const [pageCount, setPageCount] = React.useState(0);
  const [zoom, setZoom] = React.useState<number | null>(null);
  const [areaWidth, setAreaWidth] = React.useState(0);
  const [busy, setBusy] = React.useState<"print" | "pdf" | null>(null);
  const frameRef = React.useRef<HTMLIFrameElement>(null);
  const observerRef = React.useRef<ResizeObserver | null>(null);

  const update = (changes: Partial<PrintSettings>) => {
    setSettings((previous) => {
      const next = { ...previous, ...changes };
      storePrintSettings(next, kind);
      return next;
    });
  };

  const [savedForAll, setSavedForAll] = React.useState(isSavedForAllPrints);
  const toggleSavedForAll = (enabled: boolean) => {
    if (enabled) {
      saveForAllPrints(settings);
      toast.success(text("savedForAll"));
    } else {
      stopSavingForAllPrints();
      // The current setup stays as this kind's, so turning it off changes nothing on screen.
      storePrintSettings(settings, kind);
    }
    setSavedForAll(enabled);
  };

  const envelope = isEnvelope(settings.paper);
  // An envelope fits the whole document on its face, inside small margins.
  const chooseMedia = (media: "paper" | "envelope") => {
    if (media === "envelope" && !envelope) update({ paper: DEFAULT_ENVELOPE, scaleMode: "fit", margins: "default", orientation: "portrait" });
    if (media === "paper" && envelope) update({ paper: "A4" });
  };
  const mm = text("mm");
  const envelopeOptions = [
    ...Object.entries(ENVELOPE_SIZES).map(([name, size]) => ({
      value: name,
      label: text("envelopeOption", { name, width: size.width, height: size.height, unit: mm }),
    })),
    { value: "custom", label: text("envelopeCustom") },
  ];

  const { paper, orientation, margins, scaleMode } = settings;
  const { width: customWidth, height: customHeight } = settings.customSize;
  // The preview follows the slider once it rests, so dragging it does not redraw the pages at every step.
  const [scale, setScale] = React.useState(settings.scale);
  React.useEffect(() => {
    const timeout = window.setTimeout(() => setScale(settings.scale), 200);
    return () => window.clearTimeout(timeout);
  }, [settings.scale]);
  const previewHtml = React.useMemo(
    () => buildPreviewDocument(html, { paper, customSize: { width: customWidth, height: customHeight }, orientation, margins, scaleMode, scale }),
    [html, paper, customWidth, customHeight, orientation, margins, scaleMode, scale],
  );
  React.useLayoutEffect(() => setPageCount(0), [previewHtml]);

  React.useEffect(() => {
    let cancelled = false;
    void window.electronAPI?.listPrinters?.().then((list) => {
      if (!cancelled) setPrinters(list);
    }).catch((error) => console.error("Error listing printers:", error));
    return () => {
      cancelled = true;
    };
  }, []);

  const areaRef = React.useCallback((area: HTMLDivElement | null) => {
    observerRef.current?.disconnect();
    if (!area || typeof ResizeObserver === "undefined") return;
    observerRef.current = new ResizeObserver(() => setAreaWidth(area.clientWidth));
    observerRef.current.observe(area);
    setAreaWidth(area.clientWidth);
  }, []);

  const layOut = async () => {
    const document = frameRef.current?.contentDocument;
    if (!document) return;
    await document.fonts?.ready;
    // Settings may have changed while fonts were loading.
    if (frameRef.current?.contentDocument !== document) return;
    setPageCount(paginate(document, { ...settings, scale }));
  };

  const size = paperSizeMm(settings);
  const pageWidth = mmToPx(size.width);
  const previewHeight = Math.max(1, pageCount) * mmToPx(size.height) + Math.max(0, pageCount - 1) * PREVIEW_PAGE_GAP_PX;
  const fitZoom = areaWidth ? Math.min(1, (areaWidth - PREVIEW_PADDING_PX * 2) / pageWidth) : 0.7;
  const viewZoom = zoom ?? fitZoom;
  const stepZoom = (step: number) => setZoom(Math.min(2, Math.max(0.25, Math.round((viewZoom + step) * 100) / 100)));

  const printablePages = () => {
    const document = frameRef.current?.contentDocument;
    return document && pageCount ? serializeDocument(document) : null;
  };

  const print = async (systemDialog = false) => {
    const pages = printablePages();
    if (!pages || busy) return;
    setBusy("print");
    try {
      const printDocument = window.electronAPI?.printDocument;
      if (!printDocument) {
        await printInFrame(pages);
        onClose();
        return;
      }
      // A printer remembered from another computer falls back to the system's default.
      const chosen = printers.find((printer) => printer.name === settings.printer)
        ?? printers.find((printer) => printer.isDefault);
      const result = await printDocument({
        html: pages,
        printerName: chosen?.name,
        pageSize: electronPageSize(settings),
        landscape: settings.orientation === "landscape",
        copies,
        color: settings.color,
        // With no known printer there is nothing to print to directly.
        systemDialog: systemDialog || printers.length === 0,
      });
      if (result.success) {
        toast.success(text("sentToPrinter"));
        onClose();
      } else if (!result.canceled) {
        toast.error(text("printError"), { description: result.error });
      }
    } catch (error) {
      console.error("Error printing:", error);
      toast.error(text("printError"));
    } finally {
      setBusy(null);
    }
  };

  const savePdf = async () => {
    const pages = printablePages();
    if (!pages || busy) return;
    setBusy("pdf");
    try {
      const title = frameRef.current?.contentDocument?.title.trim();
      const result = await exportHtmlToPdf(pages, `${title || "document"}.pdf`);
      if (result.success) onClose();
      else if (!result.canceled) toast.error(text("pdfError"), { description: result.error });
    } catch (error) {
      console.error("Error saving PDF:", error);
      toast.error(text("pdfError"));
    } finally {
      setBusy(null);
    }
  };

  const printerValue = printers.some((printer) => printer.name === settings.printer) ? settings.printer : DEFAULT_PRINTER;

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        dir={direction}
        showCloseButton={false}
        className="flex h-[min(90vh,900px)] w-[min(1100px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>("[data-print-button]")?.focus();
        }}
      >
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <aside className="bg-popover flex max-h-[45%] w-full shrink-0 flex-col border-b md:max-h-none md:w-[290px] md:border-e md:border-b-0">
            <header className="space-y-1 border-b px-4 py-3">
              <DialogTitle className="text-base">{text("title")}</DialogTitle>
              <DialogDescription className="sr-only">{text("description")}</DialogDescription>
              <p className="text-muted-foreground text-xs" aria-live="polite">
                {pageCount ? text("pages", { count: pageCount }) : " "}
              </p>
            </header>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
              {desktop && printers.length > 0 ? (
                <SettingSelect
                  label={text("printer")}
                  value={printerValue}
                  onChange={(printer) => update({ printer })}
                  options={[
                    { value: DEFAULT_PRINTER, label: text("systemDefaultPrinter") },
                    ...printers.map((printer) => ({ value: printer.name, label: printer.displayName })),
                  ]}
                />
              ) : null}

              <Segmented
                label={text("media")}
                value={envelope ? "envelope" : "paper"}
                onChange={chooseMedia}
                options={[
                  { value: "paper", label: text("mediaPaper"), icon: FileText },
                  { value: "envelope", label: text("mediaEnvelope"), icon: Mail },
                ]}
              />

              {envelope ? (
                <>
                  <SettingSelect
                    label={text("envelopeSize")}
                    value={settings.paper}
                    onChange={(value) => update({ paper: value as PaperSize })}
                    options={envelopeOptions}
                  />
                  {settings.paper === "custom" ? (
                    <Field label={text("customSize", { unit: mm })}>
                      <div className="flex items-center gap-2" dir="ltr">
                        <SideInput
                          label={text("shortSide", { unit: mm })}
                          value={customWidth}
                          onCommit={(width) => update({ customSize: normalizeCustomSize({ width, height: customHeight }) })}
                        />
                        <span className="text-muted-foreground text-sm" aria-hidden="true">×</span>
                        <SideInput
                          label={text("longSide", { unit: mm })}
                          value={customHeight}
                          onCommit={(height) => update({ customSize: normalizeCustomSize({ width: customWidth, height }) })}
                        />
                      </div>
                    </Field>
                  ) : null}
                  <p className="text-muted-foreground text-xs leading-relaxed">{text("envelopeHint")}</p>
                </>
              ) : (
                <SettingSelect
                  label={text("paper")}
                  value={settings.paper}
                  onChange={(value) => update({ paper: value as PaperSize })}
                  options={Object.keys(PAPER_SIZES).map((value) => ({ value, label: value }))}
                />
              )}

              <Segmented<Orientation>
                label={text("orientation")}
                value={settings.orientation}
                onChange={(orientation) => update({ orientation })}
                options={[
                  { value: "portrait", label: text("portrait"), icon: RectangleVertical },
                  { value: "landscape", label: text("landscape"), icon: RectangleHorizontal },
                ]}
              />

              <SettingSelect
                label={text("scaling")}
                value={settings.scaleMode}
                onChange={(value) => update({ scaleMode: value as ScaleMode })}
                options={[
                  { value: "fit", label: text("fitPage") },
                  { value: "actual", label: text("actualSize") },
                  { value: "custom", label: text("customScale") },
                ]}
              />
              {settings.scaleMode === "custom" ? (
                <div className="flex items-center gap-3" dir="ltr">
                  <input
                    type="range"
                    className="accent-primary min-w-0 flex-1"
                    min={MIN_SCALE}
                    max={MAX_SCALE}
                    step={5}
                    value={settings.scale}
                    aria-label={text("customScale")}
                    onChange={(event) => update({ scale: Number(event.target.value) })}
                  />
                  <span className="w-11 text-end text-sm tabular-nums">{settings.scale}%</span>
                </div>
              ) : null}

              <SettingSelect
                label={text("margins")}
                value={settings.margins}
                onChange={(value) => update({ margins: value as MarginPreset })}
                options={[
                  { value: "default", label: text("marginsDefault") },
                  { value: "narrow", label: text("marginsNarrow") },
                  { value: "none", label: text("marginsNone") },
                ]}
              />

              {desktop ? (
                <>
                  <div className="flex items-center justify-between gap-3 text-sm">
                    {text("copies")}
                    <div className="flex items-center rounded-md border" dir="ltr">
                      <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label={text("fewerCopies")} disabled={copies <= 1} onClick={() => setCopies(copies - 1)}>
                        <Minus className="h-3.5 w-3.5" />
                      </Button>
                      <span className="w-8 text-center tabular-nums" aria-live="polite">{copies}</span>
                      <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label={text("moreCopies")} disabled={copies >= 99} onClick={() => setCopies(copies + 1)}>
                        <Plus className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                  <label className="flex cursor-pointer items-center justify-between gap-3 text-sm">
                    {text("color")}
                    <Switch checked={settings.color} onCheckedChange={(color) => update({ color })} />
                  </label>
                  <button
                    type="button"
                    className="text-primary text-start text-xs underline-offset-4 hover:underline disabled:opacity-50"
                    disabled={!pageCount || Boolean(busy)}
                    onClick={() => void print(true)}
                  >
                    {text("systemDialog")}
                  </button>
                </>
              ) : null}
            </div>

            <footer className="space-y-3 border-t p-4">
              <label
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors",
                  savedForAll ? "border-primary/40 bg-primary/5" : "hover:bg-muted/50",
                )}
              >
                <span className="min-w-0 flex-1 space-y-0.5">
                  <span className="block text-sm font-medium">{text("saveForAll")}</span>
                  <span id="print-save-for-all-description" className="text-muted-foreground block text-xs leading-relaxed">
                    {savedForAll ? text("saveForAllOn") : text("saveForAllOff")}
                  </span>
                </span>
                <Switch
                  className="mt-0.5"
                  checked={savedForAll}
                  onCheckedChange={toggleSavedForAll}
                  aria-describedby="print-save-for-all-description"
                />
              </label>
              <Button data-print-button className="w-full gap-2" disabled={!pageCount || Boolean(busy)} onClick={() => void print()}>
                {busy === "print" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
                {busy === "print" ? text("printing") : text("print")}
              </Button>
              <div className="flex gap-2">
                {desktop ? (
                  <Button variant="outline" className="flex-1 gap-2" disabled={!pageCount || Boolean(busy)} onClick={() => void savePdf()}>
                    {busy === "pdf" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
                    {text("savePdf")}
                  </Button>
                ) : null}
                <Button variant="ghost" className="flex-1" disabled={Boolean(busy)} onClick={onClose}>
                  {text("cancel")}
                </Button>
              </div>
            </footer>
          </aside>

          <section className="bg-muted relative flex min-h-0 min-w-0 flex-1 flex-col" aria-label={text("preview")}>
            <div ref={areaRef} className="min-h-0 flex-1 overflow-auto" dir="ltr" style={{ scrollbarGutter: "stable" }}>
              <div className="mx-auto w-fit" style={{ padding: PREVIEW_PADDING_PX, paddingBottom: 72 }}>
                <div style={{ width: pageWidth * viewZoom, height: previewHeight * viewZoom }}>
                  {/* No scripts run in the preview; the same origin lets the app lay out its pages. */}
                  <iframe
                    key={previewHtml}
                    ref={frameRef}
                    title={text("preview")}
                    sandbox="allow-same-origin"
                    srcDoc={previewHtml}
                    tabIndex={-1}
                    onLoad={() => void layOut()}
                    className="block border-0 transition-opacity duration-150"
                    style={{
                      width: pageWidth,
                      height: previewHeight,
                      transform: `scale(${viewZoom})`,
                      transformOrigin: "top left",
                      opacity: pageCount ? 1 : 0,
                    }}
                  />
                </div>
              </div>
            </div>
            <div className="bg-popover absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border p-1 shadow-md" dir="ltr">
              <Button variant="ghost" size="icon" className="h-7 w-7 rounded-full" aria-label={text("zoomOut")} onClick={() => stepZoom(-0.1)}>
                <Minus className="h-4 w-4" />
              </Button>
              <button type="button" className="min-w-12 text-center text-xs tabular-nums" title={text("fitWidth")} onClick={() => setZoom(null)}>
                {Math.round(viewZoom * 100)}%
              </button>
              <Button variant="ghost" size="icon" className="h-7 w-7 rounded-full" aria-label={text("zoomIn")} onClick={() => stepZoom(0.1)}>
                <Plus className="h-4 w-4" />
              </Button>
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}

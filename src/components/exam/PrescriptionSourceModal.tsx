import React, { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Eye, Info, Loader2, Search } from "lucide-react";
import { CustomModal } from "@/components/ui/custom-modal";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Order } from "@/lib/db/schema-interface";
import { formatIsoDate } from "@/lib/iso-date";
import { contactOrderLenses } from "@/lib/old-contact-lenses-source";
import { importedExamName, importedOrderName } from "@/lib/opticplus-cards";
import {
  isEmptyPrescription,
  loadExamPrescriptions,
  loadOrders,
  orderGlassesTypeName,
  orderPrescription,
  prescriptionAsOrder,
  prescriptionSummary,
  withAddition,
  type ExamPrescription,
  type PrescriptionKind,
} from "@/lib/prescription-sources";
import { useAppLocale } from "@/localization/use-app-locale";
import { Checkbox } from "@/components/ui/checkbox";
import { LoadError } from "@/components/LoadError";
import { Button } from "@/components/ui/button";
import {
  ADDITION_ADD_TYPE_LABELS,
  getAdditionAddTypeOptions,
  normalizeAdditionAddType,
  withoutFoldedAdd,
  type AdditionAddSourceMap,
  type AdditionAddType,
} from "@/lib/addition-add-sources";

interface PrescriptionSourceModalProps {
  isOpen: boolean;
  onClose: () => void;
  clientId: number;
  kind: PrescriptionKind;
  /** Fills the card from an order, or from an exam's prescription given in an order's shape. */
  onSelect: (order: Order, from: { key: string; date: string }) => void;
  /** The addition an exam row takes before the user picks one. */
  defaultAddition?: typeof defaultAdditionFor;
  /** The order being edited, left out of its own sources. */
  excludeOrderId?: number;
}

type Source = "orders" | "exams";

interface Row {
  key: string;
  date: string;
  title: string;
  summary: string;
  /** What the card would be filled from, in an order's shape. */
  source: Order;
  /** An exam's Addition card, offered as the glasses type to take ADD from. */
  additions?: AdditionAddSourceMap;
  /** The addition chosen until the user picks one: the one for the glasses type the exam prescribed. */
  defaultAddition?: AdditionAddType;
  /** It has no prescription to fill the card with. */
  empty: boolean;
}

/** Whether a row offers no prescription: none in its card, and no exam addition to take one from. */
export const rowHasNoPrescription = (kind: PrescriptionKind, source: Order, additions?: AdditionAddSourceMap) =>
  isEmptyPrescription(orderPrescription(source, kind), kind) && !(additions && getAdditionAddTypeOptions(additions).length);

const formatPower = (value: unknown) => {
  const number = Number(value);
  if (value === undefined || value === null || value === "") return "";
  if (Number.isNaN(number)) return String(value);
  return `${number > 0 ? "+" : number < 0 ? "−" : ""}${Math.abs(number).toFixed(2)}`;
};
/** The addition of the glasses type an exam's prescription is for, when its Addition card has one. */
export const defaultAdditionFor = (prescription: Record<string, any>, additions: AdditionAddSourceMap): AdditionAddType | undefined => {
  const type = normalizeAdditionAddType(prescription.add_type);
  return type && getAdditionAddTypeOptions(additions).includes(type) ? type : undefined;
};

/** The glasses an exam is for: the type it prescribed, then each type its Addition card has an ADD for ("מולטיפוקל / קרוב"). */
export const examTypesName = (typeName: string, additions: AdditionAddSourceMap): string =>
  [...new Set([...typeName.split(" / "), ...getAdditionAddTypeOptions(additions).map((type) => ADDITION_ADD_TYPE_LABELS[type])].filter(Boolean))].join(" / ");

// A row's title with the glasses type it is for, e.g. "OptiTech Glasses Exam · רחוק".
const withTypeName = (title: string, typeName: string) => (typeName ? `${title} · ${typeName}` : title);
const plain = (value: unknown) => (value === undefined || value === null ? "" : String(value));

// The columns the card fills, as its own headings name them.
const PREVIEW_COLUMNS: Record<PrescriptionKind, Array<[string, string, (value: unknown) => string]>> = {
  glasses: [["SPH", "sph", formatPower], ["CYL", "cyl", formatPower], ["AX", "ax", plain], ["PRISM", "pris", plain], ["BASE", "base", plain], ["ADD", "ad", formatPower]],
  contact: [["BC", "bc", plain], ["DIAM", "diam", plain], ["SPH", "sph", formatPower], ["CYL", "cyl", formatPower], ["AX", "ax", plain], ["VA", "va", plain]],
};

/** The prescription a row would fill the card with. */
function PrescriptionPreview({ kind, source }: { kind: PrescriptionKind; source: Order }) {
  const values: Record<string, any> = kind === "contact" ? contactOrderLenses(source) : withoutFoldedAdd(orderPrescription(source, "glasses"));
  const columns = PREVIEW_COLUMNS[kind].filter(([, field]) => ["r", "l"].some((eye) => plain(values[`${eye}_${field}`])));
  const models = kind === "contact" ? (["r", "l"] as const).map((eye) => [values[`${eye}_model`], values[`${eye}_lens_type`]].filter(Boolean).join(" · ")) : [];
  if (!columns.length && !models.some(Boolean)) return <p className="text-muted-foreground text-xs">—</p>;
  return (
    <table className="w-full text-xs tabular-nums" dir="ltr">
      <thead>
        <tr className="text-muted-foreground">
          <th className="pe-2 text-start font-medium" />
          {columns.map(([label]) => <th key={label} className="px-1.5 pb-1 text-center font-medium">{label}</th>)}
        </tr>
      </thead>
      <tbody>
        {(["r", "l"] as const).map((eye, index) => (
          <React.Fragment key={eye}>
            <tr>
              <td className="pe-2 font-semibold">{eye.toUpperCase()}</td>
              {columns.map(([label, field, format]) => <td key={label} className="px-1.5 py-0.5 text-center">{format(values[`${eye}_${field}`]) || "—"}</td>)}
            </tr>
            {models[index] && (
              <tr>
                <td />
                <td colSpan={columns.length} className="text-muted-foreground px-1.5 pb-1 text-start" dir="auto">{models[index]}</td>
              </tr>
            )}
          </React.Fragment>
        ))}
      </tbody>
    </table>
  );
}

// The sliding highlight draws the selected tab, so the tab itself stays clear.
const SLIDING_TAB = "relative z-10 data-[state=active]:bg-transparent data-[state=active]:shadow-none text-muted-foreground data-[state=active]:text-foreground transition-colors duration-300";

/** Where a card's earlier prescription comes from: the client's orders or the prescription of an earlier exam. */
export function PrescriptionSourceModal({ isOpen, onClose, clientId, kind, onSelect, excludeOrderId, defaultAddition = defaultAdditionFor }: PrescriptionSourceModalProps) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const [source, setSource] = useState<Source>("orders");
  const [dateFilter, setDateFilter] = useState("");
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [exams, setExams] = useState<ExamPrescription[] | null>(null);
  // A list that did not load is not an empty list.
  const [failed, setFailed] = useState<Partial<Record<Source, boolean>>>({});
  const [attempt, setAttempt] = useState(0);
  // The glasses type chosen for each exam row, whose addition the card takes.
  const [chosenAddition, setChosenAddition] = useState<Record<string, AdditionAddType | undefined>>({});

  useEffect(() => {
    if (!isOpen || !clientId) return;
    let cancelled = false;
    void loadOrders(clientId, kind).then((rows) => !cancelled && setOrders(rows.filter((order) => !excludeOrderId || order.id !== excludeOrderId))).catch(() => !cancelled && setFailed((previous) => ({ ...previous, orders: true })));
    return () => {
      cancelled = true;
    };
  }, [isOpen, clientId, kind, excludeOrderId, attempt]);

  useEffect(() => {
    if (!isOpen || !clientId || source !== "exams" || exams) return;
    let cancelled = false;
    void loadExamPrescriptions(clientId, kind, { includeEmpty: true }).then((rows) => !cancelled && setExams(rows)).catch(() => !cancelled && setFailed((previous) => ({ ...previous, exams: true })));
    return () => {
      cancelled = true;
    };
  }, [isOpen, clientId, kind, source, exams, attempt]);

  const examTabLabel = t(kind === "glasses" ? "orderPrescriptionFinalTitle" : "orderPrescriptionContactTitle");
  const loaded = source === "orders" ? orders : exams;
  const rows: Row[] | null = useMemo(() => {
    if (source === "orders") {
      return orders?.map((order, index) => ({
        key: `order-${order.id ?? index}`,
        date: order.order_date || "",
        title: withTypeName(importedOrderName(t, order.type) || t("prescriptionSourceOrder"), kind === "glasses" ? orderGlassesTypeName(order) : ""),
        summary: prescriptionSummary(orderPrescription(order, kind)),
        source: order,
        empty: rowHasNoPrescription(kind, order),
      })) ?? null;
    }
    return exams?.map(({ exam, prescription, additions, typeName }) => ({
      key: `exam-${exam.id}`,
      date: exam.exam_date || "",
      title: withTypeName(importedExamName(t, exam.test_name) || examTabLabel, kind === "glasses" ? examTypesName(typeName, additions) : typeName),
      summary: prescriptionSummary(prescription),
      source: prescriptionAsOrder(prescription, kind),
      additions: kind === "glasses" ? additions : undefined,
      defaultAddition: kind === "glasses" ? defaultAddition(prescription, additions) : undefined,
      empty: rowHasNoPrescription(kind, prescriptionAsOrder(prescription, kind), kind === "glasses" ? additions : undefined),
    })) ?? null;
  }, [source, orders, exams, kind, t, examTabLabel, defaultAddition]);
  // The row asking which ADD to take before it fills the card.
  const [askingKey, setAskingKey] = useState<string | null>(null);
  // An exam with ADD for several glasses asks which to take, unless one was picked in the preview.
  const needsAdditionChoice = (row: Row) =>
    Boolean(row.additions) && getAdditionAddTypeOptions(row.additions!).length > 1 && !(row.key in chosenAddition);
  // A pick (or clearing it) wins; until then, the exam's own glasses type takes its addition.
  const chosenFor = (row: Row) => (row.key in chosenAddition ? chosenAddition[row.key] : row.defaultAddition);
  const fillFrom = (row: Row) => {
    const type = chosenFor(row);
    return type && row.additions ? withAddition(row.source, type, row.additions) : row.source;
  };
  const shown = rows?.filter((row) => !dateFilter.trim() || formatIsoDate(row.date).includes(dateFilter.trim()));

  return (
    <CustomModal
      isOpen={isOpen}
      onClose={onClose}
      title={t(kind === "glasses" ? "prescriptionSourceGlasses" : "prescriptionSourceContact")}
      width="max-w-md"
      className="h-[min(60vh,32rem)]"
    >
      <div className="flex h-full flex-col gap-3" dir={direction}>
        <Tabs value={source} onValueChange={(value) => setSource(value as Source)} dir={direction}>
          <TabsList className="relative grid w-full grid-cols-2">
            {/* The selection slides between the tabs. */}
            <span
              aria-hidden="true"
              className="bg-background absolute inset-y-[3px] rounded-md shadow-sm transition-[inset-inline-start] duration-300 ease-out motion-reduce:transition-none"
              style={{ width: "calc(50% - 3px)", insetInlineStart: source === "orders" ? "3px" : "50%" }}
            />
            <TabsTrigger value="orders" className={SLIDING_TAB}>{t("prescriptionSourceOrdersTab")}</TabsTrigger>
            <Tooltip>
              {/* On a wrapper: as the trigger itself, the tooltip's state would replace the tab's selected state. */}
              <TooltipTrigger asChild>
                <span className="relative flex">
                  <TabsTrigger value="exams" className={`${SLIDING_TAB} gap-1.5`}>
                    {t("prescriptionSourceExamsTab")}
                    <Info className="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
                  </TabsTrigger>
                </span>
              </TooltipTrigger>
              <TooltipContent dir={direction} className="max-w-80 text-center" sideOffset={6}>
                {t(kind === "glasses" ? "prescriptionSourceExamsHintGlasses" : "prescriptionSourceExamsHintContact")}
              </TooltipContent>
            </Tooltip>
          </TabsList>
        </Tabs>

        <div className="relative">
          <Search className="text-muted-foreground pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2" aria-hidden="true" />
          <Input
            value={dateFilter}
            onChange={(event) => setDateFilter(event.target.value)}
            placeholder={t("prescriptionSourceDateSearch")}
            aria-label={t("prescriptionSourceDateSearch")}
            className="h-9 ps-9"
            dir={direction}
          />
        </div>

        <div className="-mx-1 flex-1 space-y-1 overflow-y-auto px-1" style={{ scrollbarWidth: "thin" }}>
          {!loaded && failed[source] ? (
            <LoadError onRetry={() => { setFailed({}); setAttempt((value) => value + 1); }} />
          ) : !loaded ? (
            <div className="flex justify-center py-10">
              <Loader2 className="text-muted-foreground size-6 animate-spin" aria-hidden="true" />
            </div>
          ) : !shown?.length ? (
            <p className="text-muted-foreground py-10 text-center text-sm">
              {t(source === "orders" ? "prescriptionSourceNoOrders" : "prescriptionSourceNoExams")}
            </p>
          ) : (
            shown.map((row) => (
              <React.Fragment key={row.key}>
              <div className="hover:bg-muted/60 hover:border-border flex items-center gap-1 rounded-lg border border-transparent pe-1.5 transition-colors">
              <button
                type="button"
                aria-expanded={askingKey === row.key || undefined}
                onClick={() => (needsAdditionChoice(row) ? setAskingKey(askingKey === row.key ? null : row.key) : onSelect(fillFrom(row), row))}
                className="focus-visible:ring-ring flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2.5 text-start focus-visible:ring-2 focus-visible:outline-none"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-sm font-medium">{row.title}</span>
                    {row.empty && (
                      <span className="bg-muted text-muted-foreground shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium">
                        {t(source === "orders" ? "prescriptionSourceOrderEmpty" : "prescriptionSourceExamEmpty")}
                      </span>
                    )}
                  </div>
                  {row.summary && (
                    <div className="text-muted-foreground truncate text-xs tabular-nums" dir="ltr" style={{ textAlign: direction === "rtl" ? "right" : "left" }}>
                      {row.summary}
                    </div>
                  )}
                </div>
                <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{row.date ? formatIsoDate(row.date) : "—"}</span>
              </button>
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label={t("prescriptionSourcePreview")}
                    title={t("prescriptionSourcePreview")}
                    className="text-muted-foreground hover:text-foreground hover:bg-background focus-visible:ring-ring inline-flex size-7 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:ring-2 focus-visible:outline-none"
                  >
                    <Eye className="size-3.5" />
                  </button>
                </PopoverTrigger>
                <PopoverContent side="bottom" align="end" className="w-auto min-w-56 p-3" dir={direction}>
                  {row.additions && getAdditionAddTypeOptions(row.additions).length > 0 && (
                    <div className="bg-muted/40 mb-3 rounded-md border p-2">
                      <div className="text-xs font-medium">{t("prescriptionSourceAdditionTitle")}</div>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {getAdditionAddTypeOptions(row.additions).map((type) => {
                          const addition = row.additions![type]!;
                          const checked = chosenFor(row) === type;
                          return (
                            <label
                              key={type}
                              className={`flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors ${checked ? "border-primary bg-primary/5" : "bg-background hover:bg-muted"}`}
                            >
                              <Checkbox
                                checked={checked}
                                onCheckedChange={(value) => setChosenAddition((previous) => ({ ...previous, [row.key]: value ? type : undefined }))}
                              />
                              <span className="font-medium">{ADDITION_ADD_TYPE_LABELS[type]}</span>
                              <span className="text-muted-foreground tabular-nums" dir="ltr">
                                {[["R", addition.r_ad], ["L", addition.l_ad]].map(([eye, value]) => `${eye} ${value === undefined ? "—" : formatPower(value)}`).join(" · ")}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  <div className="text-muted-foreground mb-2 text-xs">{t("prescriptionSourcePreviewTitle")}</div>
                  <PrescriptionPreview kind={kind} source={fillFrom(row)} />
                  {row.additions && getAdditionAddTypeOptions(row.additions).length > 0 && (
                    <Button size="sm" className="mt-3 w-full" onClick={() => onSelect(fillFrom(row), row)}>
                      {t("prescriptionSourceFill")}
                    </Button>
                  )}
                </PopoverContent>
              </Popover>
              </div>
              {askingKey === row.key && row.additions && (
                // Several glasses: ask which one's ADD to take before filling the card.
                <div role="group" aria-label={t("prescriptionSourceAdditionTitle")} className="bg-muted/40 mx-1 mb-1 rounded-md border p-2">
                  <div className="text-xs font-medium">{t("prescriptionSourceAdditionTitle")}</div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {getAdditionAddTypeOptions(row.additions).map((type) => {
                      const addition = row.additions![type]!;
                      return (
                        <button
                          key={type}
                          type="button"
                          onClick={() => onSelect(withAddition(row.source, type, row.additions!), row)}
                          className="bg-background hover:border-primary hover:bg-primary/5 focus-visible:ring-ring flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors focus-visible:ring-2 focus-visible:outline-none"
                        >
                          <span className="font-medium">{ADDITION_ADD_TYPE_LABELS[type]}</span>
                          <span className="text-muted-foreground tabular-nums" dir="ltr">
                            {[["R", addition.r_ad], ["L", addition.l_ad]].map(([eye, value]) => `${eye} ${value === undefined ? "—" : formatPower(value)}`).join(" · ")}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              </React.Fragment>
            ))
          )}
        </div>
      </div>
    </CustomModal>
  );
}

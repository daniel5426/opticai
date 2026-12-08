import React from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { formatOptitechNumber, isBareAcuityToken } from "@/lib/optitech-glasses-check";
import { optitechPreviousPrescriptions, type OptitechPreviousPrescription } from "@/lib/optitech-previous-prescriptions";
import { cn } from "@/utils/tailwind";
import { FastTextarea } from "./shared/OptimizedInputs";

type Block = Record<string, unknown>;
type Kind = "number" | "acuity" | "base" | "text";
type Column = { label: string; kind: Kind; decimals?: number; signed?: boolean; sphere?: boolean; R: (row: RowData) => string; L: (row: RowData) => string; C?: (row: RowData) => string };

interface RowData {
  rx: Block;
  slot: (field: string) => string;
  retinoscopy: Record<1 | 2, Block>;
}

const text = (value: unknown) => (value == null ? "" : String(value).trim());
// OptiTech's "no base" code; the screen shows it as an empty base.
const base = (value: string) => (value === "0" ? "" : value);

const RX_COLUMNS: Column[] = [
  { label: "Sph.", kind: "number", decimals: 2, signed: true, sphere: true, R: (r) => text(r.rx.r_sph) || r.slot("SphR1"), L: (r) => text(r.rx.l_sph) || r.slot("SphL1") },
  { label: "Cyl.", kind: "number", decimals: 2, signed: true, R: (r) => text(r.rx.r_cyl) || r.slot("CylR1"), L: (r) => text(r.rx.l_cyl) || r.slot("CylL1") },
  { label: "Ax.", kind: "text", R: (r) => text(r.rx.r_ax) || r.slot("AxR1"), L: (r) => text(r.rx.l_ax) || r.slot("AxL1") },
  { label: "Pris", kind: "number", decimals: 2, R: (r) => text(r.rx.r_pris) || r.slot("PrisR1"), L: (r) => text(r.rx.l_pris) || r.slot("PrisL1") },
  { label: "Base", kind: "base", R: (r) => text(r.rx.r_base) || base(r.slot("BaseR1")), L: (r) => text(r.rx.l_base) || base(r.slot("BaseL1")) },
  {
    label: "VA", kind: "acuity",
    R: (r) => text(r.rx.r_va) || r.slot("VAR1"), L: (r) => text(r.rx.l_va) || r.slot("VAL1"), C: (r) => text(r.rx.comb_va) || r.slot("VA1"),
  },
  { label: "PH", kind: "acuity", R: (r) => r.slot("PHR1"), L: (r) => r.slot("PHL1") },
  { label: "Pd-D", kind: "number", decimals: 1, R: (r) => r.slot("PDDistR1"), L: (r) => r.slot("PDDistL1"), C: (r) => r.slot("PDDistA1") },
  { label: "Add.", kind: "number", decimals: 2, signed: true, R: (r) => text(r.rx.r_ad) || r.slot("AddR1"), L: (r) => text(r.rx.l_ad) || r.slot("AddL1") },
];

const RETINOSCOPY_MEASURES = [["Sph", "Sph."], ["Cyl", "Cyl."], ["Ax", "Ax."]] as const;

interface Props {
  data: Record<string, unknown>;
  isEditing?: boolean;
  /** Writes a field of one of the exam's data blocks, by its key. */
  onBlockChange?: (key: string, field: string, value: string) => void;
}

/** OptiTech's previous-prescriptions window, one row at a time as OptiTech pages through them. */
export function OptitechPreviousPrescriptions({ data, isEditing = false, onBlockChange }: Props) {
  const { t, i18n } = useTranslation();
  const rows = React.useMemo(() => optitechPreviousPrescriptions(data), [data]);
  const [index, setIndex] = React.useState(0);
  if (!rows.length) return null;
  const current = Math.min(index, rows.length - 1);
  const row = rowData(data, rows[current]);
  // The comment's block: the slot that holds it, else the row's first.
  const commentKey = rows[current].slots.find((key) => text((data[key] as Block | undefined)?.Comments1) !== "") ?? rows[current].slots[0];
  const [Back, Forward] = i18n.dir() === "rtl" ? [ChevronRight, ChevronLeft] : [ChevronLeft, ChevronRight];

  const cell = (kind: Kind, value: string, decimals?: number, signed = false, sphere = false) => {
    // OptiTech names a zero sphere "Plano".
    let shown = sphere && value !== "" && Number(value) === 0 ? "Plano" : value;
    if (kind === "acuity") shown = isBareAcuityToken(value) ? `6/${value}` : value;
    else if (decimals != null) shown = formatOptitechNumber(shown, decimals);
    // OptiTech writes plus powers with their sign.
    if (signed && /^\d/.test(shown) && Number(shown) > 0) shown = `+${shown}`;
    // Empty cells read as on the OptiTech screen.
    const placeholder = !shown && (kind === "acuity" ? "6/" : kind === "base" ? t("optitech.glassesTest.noBase") : "");
    return (
      <div dir="ltr" className={cn("flex h-8 items-center justify-center px-1 text-xs", placeholder && "text-muted-foreground/70")}>
        {shown || placeholder}
      </div>
    );
  };

  const detail = (label: string, value: string, multiline = false) => (
    <>
      <span className="text-muted-foreground text-xs whitespace-nowrap">{label}</span>
      <div dir="auto" className={cn("bg-accent/50 min-h-8 rounded-md px-2 py-1.5 text-xs", multiline && "min-h-12 whitespace-pre-wrap")}>
        {value}
      </div>
    </>
  );

  const retinoscopyBox = (set: 1 | 2) => {
    const record = row.retinoscopy[set];
    const suffix = set === 2 ? "2" : "";
    const value = (field: string) => text(record[field]) || row.slot(field);
    return (
      <fieldset key={set} className="border-border min-w-0 flex-1 space-y-2 rounded-md border px-3 pt-0.5 pb-3">
        <legend className="text-primary px-1 text-xs font-semibold">{t(`optitech.previousPrescriptions.retinoscopy${set}`)}</legend>
        <div dir="ltr" className="border-border mx-auto w-full max-w-[15rem] overflow-hidden rounded-md border">
          <table className="w-full table-fixed border-collapse text-xs">
            <colgroup>
              <col className="w-7" />
              {RETINOSCOPY_MEASURES.map(([measure]) => <col key={measure} />)}
            </colgroup>
            <thead>
              <tr className="bg-muted/60">
                <th className="border-border border-e" />
                {RETINOSCOPY_MEASURES.map(([measure, heading]) => (
                  <th key={measure} className="border-border text-muted-foreground border-e py-1.5 font-semibold last:border-e-0">{heading}</th>
                ))}
              </tr>
            </thead>
            <tbody className="bg-accent/50">
              {(["R", "L"] as const).map((eye) => (
                <tr key={eye} className="border-border border-t">
                  <th className="border-border bg-muted/60 border-e text-sm font-semibold">{eye}</th>
                  {RETINOSCOPY_MEASURES.map(([measure]) => (
                    <td key={measure} className="border-border border-e p-0 last:border-e-0" aria-label={`${measure} ${eye} ${set}`}>
                      {cell(measure === "Ax" ? "text" : "number", value(`Ref${measure}${eye}${suffix}`), measure === "Ax" ? undefined : 2, measure !== "Ax", measure === "Sph")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5">
          {detail(t("optitech.previousPrescriptions.method"), text(record.RetinoscopyMethod))}
          {detail(t("optitech.previousPrescriptions.distance"), text(record.RetinoscopyDistance))}
          {detail(t("optitech.previousPrescriptions.note"), text(record.RetinoscopyComments) || row.slot(`RetCom${set}`), true)}
        </div>
      </fieldset>
    );
  };

  return (
    <fieldset className="border-border space-y-3 rounded-md border px-3 pt-0.5 pb-3">
      <legend className="text-primary px-1 text-xs font-semibold">{t("optitech.previousPrescriptions.title")}</legend>
      <div className="flex items-center justify-end gap-1">
        <span className="text-muted-foreground text-xs">
          {t("optitech.previousPrescriptions.position", { current: current + 1, total: rows.length })}
        </span>
        {rows.length > 1 && (
          <>
            <button type="button" aria-label={t("optitech.previousPrescriptions.previous")} disabled={current === 0}
              onClick={() => setIndex(current - 1)} className="hover:bg-accent rounded p-0.5 disabled:opacity-30">
              <Back className="size-4" aria-hidden />
            </button>
            <button type="button" aria-label={t("optitech.previousPrescriptions.next")} disabled={current === rows.length - 1}
              onClick={() => setIndex(current + 1)} className="hover:bg-accent rounded p-0.5 disabled:opacity-30">
              <Forward className="size-4" aria-hidden />
            </button>
          </>
        )}
      </div>

      <div className="flex flex-wrap gap-3">
        {retinoscopyBox(1)}
        {retinoscopyBox(2)}
      </div>

      <div className="flex flex-wrap gap-3">
      <fieldset className="border-border min-w-0 flex-[3_1_36rem] space-y-2 rounded-md border px-3 pt-0.5 pb-3">
        <legend className="text-primary px-1 text-xs font-semibold">{t("optitech.previousPrescriptions.prescription")}</legend>
        <div dir="ltr" className="border-border overflow-hidden rounded-md border">
          <table className="w-full table-fixed border-collapse text-xs">
            <colgroup>
              <col className="w-7" />
              {RX_COLUMNS.map((column) => <col key={column.label} />)}
            </colgroup>
            <thead>
              <tr className="bg-muted/60">
                <th className="border-border border-e" />
                {RX_COLUMNS.map((column) => (
                  <th key={column.label} className="border-border text-muted-foreground border-e py-1.5 font-semibold last:border-e-0">{column.label}</th>
                ))}
              </tr>
            </thead>
            <tbody className="bg-accent/50">
              {(["R", "L"] as const).map((eye) => (
                <tr key={eye} className="border-border border-t">
                  <th className="border-border bg-muted/60 border-e text-sm font-semibold">{eye}</th>
                  {RX_COLUMNS.map((column) => {
                    if (!column.C) {
                      return (
                        <td key={column.label} className="border-border h-12 border-e p-0 last:border-e-0" aria-label={`${column.label} ${eye}`}>
                          {cell(column.kind, column[eye](row), column.decimals, column.signed, column.sphere)}
                        </td>
                      );
                    }
                    if (eye === "L") return null;
                    // VA stacks R, both eyes and L as on OptiTech; PD shows its single value unless per-eye values exist.
                    const stacked = column.kind === "acuity" || column.R(row) !== "" || column.L(row) !== "";
                    return (
                      <td key={column.label} rowSpan={2} className="border-border border-e p-0 align-middle last:border-e-0" aria-label={column.label}>
                        {stacked ? (
                          <div className="flex flex-col">
                            {cell(column.kind, column.R(row), column.decimals)}
                            {cell(column.kind, column.C(row), column.decimals)}
                            {cell(column.kind, column.L(row), column.decimals)}
                          </div>
                        ) : (
                          cell(column.kind, column.C(row), column.decimals)
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </fieldset>

      <fieldset className="border-border flex min-w-0 flex-[1_1_14rem] flex-col rounded-md border px-3 pt-0.5 pb-3">
        <legend className="text-primary px-1 text-xs font-semibold">{t("optitech.previousPrescriptions.comments")}</legend>
        <FastTextarea
          value={row.slot("Comments1")}
          onChange={(next) => onBlockChange?.(commentKey, "Comments1", next)}
          disabled={!isEditing || !onBlockChange}
          label={t("optitech.previousPrescriptions.comments")}
          aria-label={t("optitech.previousPrescriptions.comments")}
          dir={i18n.dir()}
          className={cn("min-h-16 flex-1 resize-none text-start text-xs disabled:cursor-default disabled:opacity-100", isEditing ? "bg-white dark:bg-background" : "bg-accent/50")}
        />
      </fieldset>
      </div>
    </fieldset>
  );
}

function rowData(data: Record<string, unknown>, row: OptitechPreviousPrescription): RowData {
  const block = (key?: string) => (key && data[key] && typeof data[key] === "object" ? (data[key] as Block) : {});
  const slots = row.slots.map((key) => block(key));
  return {
    rx: block(row.rx),
    slot: (field) => text(slots.find((slot) => text(slot[field]) !== "")?.[field]),
    retinoscopy: { 1: block(row.retinoscopy[1]), 2: block(row.retinoscopy[2]) },
  };
}

export default OptitechPreviousPrescriptions;

import React from "react";
import { useTranslation } from "react-i18next";
import { VAWheelField } from "./shared/VAWheelField";
import { FastInput, FastSelect } from "./shared/OptimizedInputs";
import { BASE_VALUES_SIMPLE } from "./data/exam-constants";
import { formatOptitechNumber, isBareAcuityToken } from "@/lib/optitech-glasses-check";
import { cn } from "@/utils/tailwind";

/** The imported record of OptiTech's "בדיקת משקפיים" box (source_section "glasses-check"). */
export const OPTITECH_GLASSES_TEST_SECTION = "glasses-check";

type Column = { label: string; name: string; kind?: "acuity" | "near" | "base"; decimals?: number; combined?: string };

// OptiTech's P-prefixed columns: "PSph" + R/L, with the combined VA and PDs on their own.
const RX_COLUMNS: Column[] = [
  { label: "FV", name: "PFV", kind: "acuity" },
  { label: "Sph.", name: "PSph", decimals: 2 },
  { label: "Cyl.", name: "PCyl", decimals: 2 },
  { label: "Ax.", name: "PAx" },
  { label: "Pris", name: "PPris", decimals: 2 },
  { label: "Base", name: "PBase", kind: "base" },
  { label: "VA", name: "PVA", kind: "acuity", combined: "PVA" },
  { label: "PH", name: "PPH", kind: "acuity" },
];

const NEAR_COLUMNS: Column[] = [
  { label: "Read", name: "PRead", decimals: 2 },
  { label: "Int.", name: "PInt", decimals: 2 },
  { label: "Bif.", name: "PBif", decimals: 2 },
  { label: "Mul.", name: "PMul", decimals: 2 },
  { label: "High", name: "PHigh", decimals: 2 },
  { label: "J", name: "PJ", kind: "near" },
  { label: "Pris", name: "PAddPris", decimals: 2 },
  { label: "Base", name: "PAddBase", kind: "base" },
  { label: "Pd-D", name: "PPDDist", decimals: 1, combined: "PPDDistA" },
  { label: "Pd-N", name: "PPDRead", decimals: 1, combined: "PPDReadA" },
];

/** Every field the box shows, so the card lists nothing else for this record. */
export const OPTITECH_GLASSES_TEST_FIELDS = new Set(
  [...RX_COLUMNS, ...NEAR_COLUMNS].flatMap((column) => [`${column.name}R`, `${column.name}L`, ...(column.combined ? [column.combined] : [])]),
);

const CELL_INPUT =
  "h-8 min-w-0 rounded-none border-0 bg-transparent px-1 text-center text-xs shadow-none focus-visible:ring-1 focus-visible:ring-inset disabled:cursor-default disabled:opacity-100";

interface Props {
  data: Record<string, unknown>;
  onChange: (field: string, value: string) => void;
  isEditing: boolean;
}

/** OptiTech's glasses-check box: a distance grid and a near grid, each with R and L rows. */
export function OptitechGlassesTestBox({ data, onChange, isEditing }: Props) {
  const { t } = useTranslation();
  const surface = isEditing ? "bg-white dark:bg-background" : "bg-accent/50";
  const read = (field: string) => (data[field] == null ? "" : String(data[field]).trim());

  const display = (column: Column, value: string) => {
    if (column.kind === "acuity") return isBareAcuityToken(value) ? `6/${value}` : value;
    return column.decimals == null ? value : formatOptitechNumber(value, column.decimals);
  };
  // OptiTech stores the 6/x denominator only; keep that shape when the user edits the shown "6/x".
  const stored = (column: Column, previous: string, next: string) =>
    column.kind === "acuity" && (previous === "" || isBareAcuityToken(previous)) && /^6\/[^/]+$/.test(next.trim())
      ? next.trim().slice(2)
      : next;

  const cell = (column: Column, field: string, label: string) => {
    const value = read(field);
    if (column.kind === "base") {
      return (
        <FastSelect
          value={value}
          onChange={(next) => onChange(field, next)}
          disabled={!isEditing}
          options={[...BASE_VALUES_SIMPLE]}
          allowImportedValue
          placeholder={t("optitech.glassesTest.noBase")}
          size="xs"
          aria-label={label}
          triggerClassName="h-8 w-full rounded-none border-0 bg-transparent text-xs shadow-none"
        />
      );
    }
    const textInput = (
      <FastInput
        type="text"
        dir="ltr"
        aria-label={label}
        // OptiTech shows "6/" in an empty acuity cell.
        placeholder={column.kind === "acuity" ? "6/" : undefined}
        value={display(column, value)}
        onChange={(next) => onChange(field, stored(column, value, next))}
        disabled={!isEditing}
        className={CELL_INPUT}
      />
    );
    return column.kind === "acuity" || column.kind === "near" ? (
      <VAWheelField kind={column.kind === "near" ? "j" : "va"} disabled={!isEditing}>{textInput}</VAWheelField>
    ) : (
      textInput
    );
  };

  /** A ruled R/L grid; a column with a combined value stacks R, combined and L in one tall cell. */
  const table = (columns: Column[], width: string) => {
    const tall = columns.some((column) => column.combined);
    return (
      <div dir="ltr" className="border-border overflow-hidden rounded-md border">
        <table className={cn("table-fixed border-collapse text-xs", width)}>
          <colgroup>
            <col className="w-7" />
            {columns.map((column) => <col key={column.name} />)}
          </colgroup>
          <thead>
            <tr className="bg-muted/60">
              <th className="border-border border-e" />
              {columns.map((column) => (
                <th key={column.name} className="border-border text-muted-foreground border-e py-1.5 font-semibold last:border-e-0">
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={surface}>
            {(["R", "L"] as const).map((eye) => (
              <tr key={eye} className="border-border border-t">
                <th className="border-border bg-muted/60 border-e text-sm font-semibold">{eye}</th>
                {columns.map((column) => {
                  const field = `${column.name}${eye}`;
                  if (column.combined) {
                    if (eye === "L") return null;
                    return (
                      <td key={column.name} rowSpan={2} className="border-border border-e p-0 align-middle last:border-e-0">
                        <div className="flex flex-col">
                          {cell(column, `${column.name}R`, `${column.label} R`)}
                          {cell(column, column.combined, column.label)}
                          {cell(column, `${column.name}L`, `${column.label} L`)}
                        </div>
                      </td>
                    );
                  }
                  return (
                    <td key={column.name} className={cn("border-border border-e p-0 last:border-e-0", tall && "h-12")}>
                      {cell(column, field, `${column.label} ${eye}`)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div className="mx-auto w-fit max-w-full space-y-2 overflow-x-auto">
      {table(RX_COLUMNS, "w-[38rem]")}
      {table(NEAR_COLUMNS, "w-[38rem]")}
    </div>
  );
}

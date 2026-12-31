import React, { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Card, CardContent } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { FinalPrescriptionExam } from "@/lib/db/schema-interface";
import { ChevronDown, ChevronUp, Eye } from "lucide-react";
import type { DominantEye } from "@/hooks/client/useClientDominantEye";
import { EXAM_FIELDS, PDFieldConfigProvider } from "@/components/exam/data/exam-field-definitions";
import { PDCalculationUtils } from "@/components/exam/data/exam-constants";
import { BaseSelect } from "@/components/exam/shared/BaseSelect";
import { FastInput } from "@/components/exam/shared/OptimizedInputs";
import { getExamInputGridTemplate } from "@/components/exam/shared/examInputGrid";
import { usePrescriptionLogic } from "@/components/exam/shared/usePrescriptionLogic";
import { CylTitle } from "@/components/exam/shared/CylTitle";
import { useAxisWarning } from "@/components/exam/shared/useAxisWarning";
import { AxisWarningInput } from "@/components/exam/shared/AxisWarningInput";
import { ToggleTextNumberInput } from "@/components/exam/shared/ToggleTextNumberInput";
import { copyEyeRowFields } from "@/components/exam/shared/copyEyeRowFields";
import {
  ORDER_GLASSES_TYPE_LABELS,
  isAddFolded,
  isAdditionAddType,
  isEyeAddFolded,
  isSphAddType,
  normalizeOrderGlassesType,
  sphAdditionFor,
  sphWithAddition,
  sphWithoutAddition,
} from "@/lib/addition-add-sources";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAppLocale } from "@/localization/use-app-locale";
import { getPrescriptionPowerWarningMessage } from "@/utils/optometry-utils";
import { OrderPrescriptionSourceButton, type OrderPrescriptionSource } from "@/components/orders/OrderPrescriptionSourceButton";
import { glassesTypeOptions, glassesTypeSelectValue } from "@/lib/glasses-type-options";

interface OrderFinalPrescriptionTabProps {
  finalPrescriptionData: FinalPrescriptionExam;
  onFinalPrescriptionChange: (
    field: keyof FinalPrescriptionExam,
    value: string,
  ) => void;
  isEditing: boolean;
  hideEyeLabels?: boolean;
  /** When set, a button beside the title fills the card from the client's earlier orders or exams. */
  prescriptionSource?: OrderPrescriptionSource;
  /** Shown beside the title: the order's dominant eye, or the client's latest exam's. */
  dominantEye?: DominantEye | null;
  dominantEyeFromExam?: boolean;
  /** The clinic's glasses type list, in order; the built-in types while it is not loaded. */
  glassesTypeNames?: string[];
}

const toAdd = (value: unknown) => {
  const number = parseFloat(String(value ?? ""));
  return Number.isNaN(number) ? undefined : number;
};
const formatPower = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(2)}`;

export function OrderFinalPrescriptionTab({
  finalPrescriptionData,
  onFinalPrescriptionChange,
  isEditing,
  hideEyeLabels = false,
  prescriptionSource,
  dominantEye,
  dominantEyeFromExam = false,
  glassesTypeNames,
}: OrderFinalPrescriptionTabProps) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const [hoveredEye, setHoveredEye] = useState<"R" | "L" | null>(null);
  const selectedAddType = normalizeOrderGlassesType(finalPrescriptionData.add_type) || "";
  // The select also shows a type typed in the clinic's list, or one no longer in it.
  const selectedGlassesType = glassesTypeSelectValue(finalPrescriptionData.add_type);
  // Eyes whose SPH took the near or intermediate addition, as long as SPH still matches it.
  const sphAdditions = (["R", "L"] as const).flatMap((eye) => {
    const view = sphAdditionFor(finalPrescriptionData as Record<string, unknown>, eye);
    return view ? [{ eye, view }] : [];
  });
  const glassesTypeChoices = glassesTypeOptions(glassesTypeNames, finalPrescriptionData.add_type);

  const { fieldWarnings, handleAxisChange, handleAxisBlur } = useAxisWarning(
    finalPrescriptionData,
    onFinalPrescriptionChange,
    isEditing,
    {
      R: { cyl: "r_cyl", ax: "r_ax" },
      L: { cyl: "l_cyl", ax: "l_ax" },
    },
  );

  const dataRef = useRef(finalPrescriptionData);
  dataRef.current = finalPrescriptionData;

  const { handleManualTranspose, transposeEye } = usePrescriptionLogic(
    finalPrescriptionData,
    onFinalPrescriptionChange,
    isEditing,
    undefined,
    { autoTransposeOnEdit: false },
  );

  // An ADD already inside SPH is not shown beside it. An ADD that disagrees with it is.
  // Typing in SPH or ADD changes which it is mid-number, so the fields wait until the typing is done.
  const [typingPower, setTypingPower] = useState(false);
  const addFolded = useRef({ all: false, R: false, L: false });
  if (!typingPower) {
    const data = finalPrescriptionData as Record<string, unknown>;
    addFolded.current = { all: isAddFolded(data), R: isEyeAddFolded(data, "R"), L: isEyeAddFolded(data, "L") };
  }

  const columns = [
    { key: "sph", ...EXAM_FIELDS.SPH },
    { key: "cyl", ...EXAM_FIELDS.CYL },
    { key: "ax", ...EXAM_FIELDS.AXIS },
    { key: "pris", ...EXAM_FIELDS.PRISM },
    { key: "base", ...EXAM_FIELDS.BASE, type: "select" },
    { key: "ad", ...EXAM_FIELDS.ADD },
    { key: "pd_far", ...EXAM_FIELDS.PD_FAR },
    { key: "pd_close", ...EXAM_FIELDS.PD_NEAR },
    {
      key: "high",
      label: "גובה",
      step: "0.5",
      min: 0,
      max: 50,
      suffix: "mm",
      showPlus: false,
    },
  ].filter(({ key }) => key !== "ad" || !addFolded.current.all);

  const powerFocus = (key: string) =>
    key === "sph" || key === "ad" ? { onFocus: () => setTypingPower(true), onBlur: () => setTypingPower(false) } : {};

  const getFieldValue = (eye: "R" | "L" | "C", field: string) => {
    if (eye === "C") {
      const combField = `comb_${field}` as keyof FinalPrescriptionExam;
      const legacyCombField = field === "pd_far" ? "comb_pd" : undefined;
      return (
        finalPrescriptionData[combField]?.toString() ||
        (legacyCombField
          ? finalPrescriptionData[
              legacyCombField as keyof FinalPrescriptionExam
            ]?.toString()
          : "") ||
        ""
      );
    }
    const eyeField =
      `${eye.toLowerCase()}_${field}` as keyof FinalPrescriptionExam;
    const legacyEyeField =
      field === "pd_far" ? `${eye.toLowerCase()}_pd` : undefined;
    return (
      finalPrescriptionData[eyeField]?.toString() ||
      (legacyEyeField
        ? finalPrescriptionData[
            legacyEyeField as keyof FinalPrescriptionExam
          ]?.toString()
        : "") ||
      ""
    );
  };

  const handleChange = (eye: "R" | "L" | "C", field: string, value: string) => {
    if (field === "pd_far" || field === "pd_close") {
      PDCalculationUtils.handlePDChange({
        eye,
        field,
        value,
        data: dataRef.current,
        onChange: onFinalPrescriptionChange,
        getRValue: (data, f) =>
          parseFloat(
            data[`r_${f}` as keyof FinalPrescriptionExam]?.toString() || "0",
          ) || 0,
        getLValue: (data, f) =>
          parseFloat(
            data[`l_${f}` as keyof FinalPrescriptionExam]?.toString() || "0",
          ) || 0,
      });
      return;
    }

    if (eye !== "C" && (field === "cyl" || field === "ax")) {
      handleAxisChange(eye, field as "cyl" | "ax", value);
    } else if (eye === "C") {
      const combField = `comb_${field}` as keyof FinalPrescriptionExam;
      onFinalPrescriptionChange(combField, value);
    } else {
      const eyeField =
        `${eye.toLowerCase()}_${field}` as keyof FinalPrescriptionExam;
      onFinalPrescriptionChange(eyeField, value);
    }
  };

  const handleAddTypeChange = (value: string) => {
    const current = dataRef.current as Record<string, unknown>;
    onFinalPrescriptionChange("add_type", value);
    const source = finalPrescriptionData.addition_add_sources?.[value];
    if (source?.r_ad !== undefined) {
      onFinalPrescriptionChange("r_ad", String(source.r_ad));
    }
    if (source?.l_ad !== undefined) {
      onFinalPrescriptionChange("l_ad", String(source.l_ad));
    }
    // Near and intermediate glasses take their addition into SPH; other types get the far SPH back.
    const restored = sphWithoutAddition(current);
    const far = { ...current, ...(restored || {}) };
    const addition = source ?? { r_ad: toAdd(current.r_ad), l_ad: toAdd(current.l_ad) };
    const patch = (isSphAddType(value) && sphWithAddition(far, value, addition, Boolean(source))) || restored;
    Object.entries(patch || {}).forEach(([field, fieldValue]) =>
      onFinalPrescriptionChange(field as keyof FinalPrescriptionExam, fieldValue),
    );
  };

  const copyFromOtherEye = (fromEye: "R" | "L") => {
    copyEyeRowFields(dataRef.current, onFinalPrescriptionChange, fromEye);
  };

  const getPrescriptionWarningMessage = (eye: "R" | "L") => {
    return getPrescriptionPowerWarningMessage(
      getFieldValue(eye, "sph"),
      getFieldValue(eye, "cyl"),
    );
  };

  const renderInput = (eye: "R" | "L", col: (typeof columns)[number]) => {
    const { key, step, ...colProps } = col;
    const type = (col as any).type as string | undefined;
    const prescriptionWarningMessage =
      key === "sph" || key === "cyl" ? getPrescriptionWarningMessage(eye) : null;
    const prescriptionAriaInvalid = prescriptionWarningMessage ? true : undefined;

    switch (type) {
      case "select":
        return (
          <BaseSelect
            value={getFieldValue(eye, key)}
            onChange={(value) => handleChange(eye, key, value)}
            disabled={!isEditing}
          />
        );
      default:
        // The other eye still has an ADD of its own; this one's is inside its SPH.
        if (key === "ad" && addFolded.current[eye]) {
          return <div className="flex h-8 items-center justify-center text-[11px] whitespace-nowrap text-muted-foreground" dir={direction}>{t("orderAddInSph")}</div>;
        }
        if (key === "cyl" || key === "ax") {
          return (
            <AxisWarningInput
              onTransposeEye={transposeEye}
              {...colProps}
              step={step}
              eye={eye}
              field={key as "cyl" | "ax"}
              value={getFieldValue(eye, key)}
              missingAxis={fieldWarnings[eye].missingAxis}
              missingCyl={fieldWarnings[eye].missingCyl}
              aria-invalid={key === "cyl" ? prescriptionAriaInvalid : undefined}
              warningMessage={key === "cyl" ? prescriptionWarningMessage : null}
              isEditing={isEditing}
              onValueChange={handleAxisChange}
              onBlur={(eye, field, val) =>
                handleAxisBlur(eye, field, val, colProps.min, colProps.max)
              }
              className={isEditing ? "bg-white" : "bg-accent/50"}
            />
          );
        }
        if (key === "sph") {
          const sphAddition = sphAdditionFor(finalPrescriptionData as Record<string, unknown>, eye as "R" | "L");
          return (
            <ToggleTextNumberInput
              value={getFieldValue(eye, key)}
              onChange={(val) => handleChange(eye, key, val)}
              disabled={!isEditing}
              textOptions={colProps.textOptions}
              textValueAliases={colProps.textValueAliases}
              numericProps={{
                step,
                min: colProps.min,
                max: colProps.max,
                showPlus: colProps.showPlus,
                suffix: colProps.suffix,
                debounceMs: 0,
                "aria-invalid": prescriptionAriaInvalid,
                warningMessage: prescriptionWarningMessage,
                className: `h-8 text-xs ${isEditing ? "bg-white" : "bg-accent/50"} disabled:opacity-100 disabled:cursor-default ${sphAddition ? "ring-1 ring-primary/25" : ""}`,
              }}
            />
          );
        }
        return (
          <FastInput
            {...colProps}
            max={
              key === "pd_close"
                ? PDFieldConfigProvider.getNearConfig(getFieldValue(eye, "pd_far"))
                    .max
                : colProps.max
            }
            type="number"
            step={step}
            value={getFieldValue(eye, key)}
            onChange={(val) => handleChange(eye, key, val)}
            disabled={!isEditing}
            debounceMs={key === "pd_far" || key === "pd_close" ? 0 : undefined}
            className={`h-8 text-xs ${isEditing ? "bg-white" : "bg-accent/50"} disabled:opacity-100 disabled:cursor-default`}
          />
        );
    }
  };

  return (
    <Card className="w-full examcard pb-4 pt-3" dir="ltr">
      <CardContent className="px-4" style={{ scrollbarWidth: "none" }}>
        <div className="space-y-3">
          <div className="relative flex items-center" style={{ minHeight: 24 }}>
            <div className="absolute left-0 py-0 flex h-6 items-center justify-start">
              <Select
                value={selectedGlassesType || undefined}
                onValueChange={handleAddTypeChange}
                disabled={!isEditing}
                clearable={false}
              >
                <SelectTrigger
                  aria-label={t("orderGlassesType")}
                  size="xs"
                  centered
                  hideIcon
                  className="h-5 w-auto min-w-[58px] rounded-md px-1.5 py-0 text-center text-[10px] font-normal leading-none text-muted-foreground shadow-none disabled:cursor-default disabled:opacity-70 *:data-[slot=select-value]:justify-center *:data-[slot=select-value]:leading-none"
                >
                  <SelectValue placeholder={t("orderGlassesType")} />
                </SelectTrigger>
                <SelectContent align="start" sideOffset={4} className="min-w-[72px]">
                  {glassesTypeChoices.map((option) => (
                    <SelectItem
                      key={option.value}
                      value={option.value}
                      className="justify-center text-xs font-medium"
                      title={option.notInList ? t("orderGlassesTypeNotInList") : undefined}
                    >
                      <span dir="auto">{option.label}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {dominantEye && (
              <div
                className="absolute right-0 flex h-6 items-center gap-1 rounded-full border border-primary/15 bg-primary/5 px-2 text-[11px] leading-none text-muted-foreground"
                dir={direction}
                title={dominantEyeFromExam ? t("orderDominantEyeFromExam") : undefined}
                aria-label={`${t("orderGroupDominantEye")}: ${t(dominantEye === "R" ? "orderGroupRightEye" : "orderGroupLeftEye")}`}
              >
                <Eye className="h-3 w-3 shrink-0 text-primary" />
                <span>{t("orderGroupDominantEye")}</span>
                <span className="font-semibold text-primary">{t(dominantEye === "R" ? "orderGroupRightEye" : "orderGroupLeftEye")}</span>
              </div>
            )}

            <div className="flex flex-1 items-center justify-center gap-1">
              <h3 className="font-medium text-muted-foreground">{t("orderWorkspace.prescription")}</h3>
              {isEditing && prescriptionSource && (
                <OrderPrescriptionSourceButton
                  source={prescriptionSource}
                  kind="glasses"
                  onChange={(field, value) => onFinalPrescriptionChange(field as keyof FinalPrescriptionExam, value)}
                />
              )}
            </div>
          </div>

          <div
            className="grid items-center gap-2"
            style={{ gridTemplateColumns: getExamInputGridTemplate(columns, hideEyeLabels) }}
          >
            {!hideEyeLabels && <div></div>}
            {columns.map(({ key, label }) => (
              <div key={key} className="flex h-4 items-center justify-center">
                {key === "cyl" ? (
                  <CylTitle onTranspose={handleManualTranspose} disabled={!isEditing} />
                ) : key === "sph" && sphAdditions.length ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span tabIndex={-1} className="inline-flex cursor-help items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                        {label}
                        {/* Two segments, so "+ADD" and the Hebrew type never swap places. */}
                        <span className="bg-primary text-primary-foreground inline-flex overflow-hidden rounded-full text-[9px] leading-[14px] font-semibold whitespace-nowrap shadow-xs">
                          <span className="ps-1.5 pe-1">+ADD</span>
                          <span className="border-primary-foreground/30 border-s ps-1 pe-1.5" dir="rtl">{ORDER_GLASSES_TYPE_LABELS[sphAdditions[0].view.type]}</span>
                        </span>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side="top" sideOffset={6} className="px-3 py-2.5 text-center" dir={direction}>
                      <div className="font-medium">{t(sphAdditions[0].view.fromExam ? "orderSphAdditionTitleFromExam" : "orderSphAdditionTitle", { type: ORDER_GLASSES_TYPE_LABELS[sphAdditions[0].view.type] })}</div>
                      {/* The sum reads left to right, with each number named above its column. */}
                      <div className="mt-2 grid grid-cols-[auto_auto_auto_auto_auto_auto] items-center justify-items-center gap-x-2 gap-y-1 tabular-nums" dir="ltr">
                        <span />
                        <span className="text-[10px] opacity-60">SPH</span>
                        <span />
                        <span className="text-[10px] opacity-60">ADD {ORDER_GLASSES_TYPE_LABELS[sphAdditions[0].view.type]}</span>
                        <span />
                        <span className="text-[10px] font-medium opacity-80">{t("orderSphAdditionResult")}</span>
                        {sphAdditions.map(({ eye, view }) => (
                          <React.Fragment key={eye}>
                            <span className="text-[11px] font-semibold opacity-60">{eye}</span>
                            <span className="rounded bg-background/15 px-1.5 py-0.5">{formatPower(view.far)}</span>
                            <span className="opacity-50">+</span>
                            <span className="rounded bg-background/15 px-1.5 py-0.5">{formatPower(view.add)}</span>
                            <span className="opacity-50">=</span>
                            <span className="rounded bg-background px-1.5 py-0.5 font-semibold text-foreground">{formatPower(view.far + view.add)}</span>
                          </React.Fragment>
                        ))}
                      </div>
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  <span className="text-center text-xs font-medium text-muted-foreground">
                    {key === "ad" && selectedAddType && isAdditionAddType(selectedAddType)
                      ? `ADD ${ORDER_GLASSES_TYPE_LABELS[selectedAddType]}`
                      : label}
                  </span>
                )}
              </div>
            ))}

            {!hideEyeLabels && (
              <div className="flex items-center justify-center">
                <span
                  className="cursor-pointer rounded-full px-2 text-base font-medium hover:bg-accent"
                  onMouseEnter={() => setHoveredEye("R")}
                  onMouseLeave={() => setHoveredEye(null)}
                  onClick={() => copyFromOtherEye("L")}
                  title="Click to copy from L eye"
                >
                  {hoveredEye === "L" ? <ChevronDown size={16} /> : "R"}
                </span>
              </div>
            )}
            {columns.map((col) => (
              <div key={`r-${col.key}`} {...powerFocus(col.key)}>{renderInput("R", col)}</div>
            ))}

            {!hideEyeLabels && (
              <div className="flex items-center justify-center">
                <span
                  className="cursor-pointer rounded-full px-2 text-base font-medium hover:bg-accent"
                  onMouseEnter={() => setHoveredEye("L")}
                  onMouseLeave={() => setHoveredEye(null)}
                  onClick={() => copyFromOtherEye("R")}
                  title="Click to copy from R eye"
                >
                  {hoveredEye === "R" ? <ChevronUp size={16} /> : "L"}
                </span>
              </div>
            )}
            {columns.map((col) => (
              <div key={`l-${col.key}`} {...powerFocus(col.key)}>{renderInput("L", col)}</div>
            ))}

            {/* The combined PD is drawn between the eyes, and Tab reaches it after both. */}
            {!hideEyeLabels && <div className="row-start-3 h-8" />}
            {columns.map(({ key, step }) => {
              if (key === "pd_far" || key === "pd_close") {
                const pdCombProps = EXAM_FIELDS.PD_COMB;
                return (
                  <div key={`c-${key}`} className="row-start-3">
                    <FastInput
                      {...pdCombProps}
                      type="number"
                      step={step}
                      value={getFieldValue("C", key)}
                      onChange={(val) => handleChange("C", key, val)}
                      disabled={!isEditing}
                      max={
                        key === "pd_close"
                          ? PDFieldConfigProvider.getNearConfig(getFieldValue("C", "pd_far"))
                              .max
                          : pdCombProps.max
                      }
                      debounceMs={0}
                      className={`h-8 text-xs ${isEditing ? "bg-white" : "bg-accent/50"} disabled:opacity-100 disabled:cursor-default`}
                    />
                  </div>
                );
              }
              return <div key={`c-spacer-${key}`} className="row-start-3" />;
            })}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

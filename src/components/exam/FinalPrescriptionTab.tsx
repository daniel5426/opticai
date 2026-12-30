import { OrderPrescriptionTitle } from "./shared/OrderPrescriptionTitle";
import React, { useState, useRef } from "react"
import { Card, CardContent } from "@/components/ui/card"
import { FinalPrescriptionExam } from "@/lib/db/schema-interface"
import { ChevronUp, ChevronDown } from "lucide-react"
import { EXAM_FIELDS, PDFieldConfigProvider } from "./data/exam-field-definitions"
import { PDCalculationUtils } from "./data/exam-constants"
import { VASelect } from "./shared/VASelect"
import { NVJSelect } from "./shared/NVJSelect"
import { BaseSelect } from "./shared/BaseSelect"
import { FastInput, inputSyncManager } from "./shared/OptimizedInputs"
import { getExamInputGridTemplate } from "@/components/exam/shared/examInputGrid";
import { usePrescriptionLogic } from "./shared/usePrescriptionLogic"
import { CylTitle } from "./shared/CylTitle"
import { useAxisWarning } from "./shared/useAxisWarning"
import { AxisWarningInput } from "./shared/AxisWarningInput"
import { ToggleTextNumberInput } from "./shared/ToggleTextNumberInput"
import { copyEyeRowFields } from "./shared/copyEyeRowFields"
import { getPrescriptionPowerWarningMessage } from "@/utils/optometry-utils"

interface FinalPrescriptionTabProps {
  finalPrescriptionData: FinalPrescriptionExam;
  onFinalPrescriptionChange: (field: keyof FinalPrescriptionExam, value: string) => void;
  isEditing: boolean;
  hideEyeLabels?: boolean;
}

export function FinalPrescriptionTab({
  finalPrescriptionData,
  onFinalPrescriptionChange,
  isEditing,
  hideEyeLabels = false
}: FinalPrescriptionTabProps) {
  const [hoveredEye, setHoveredEye] = useState<"R" | "L" | null>(null);

  const { fieldWarnings, handleAxisChange, handleAxisBlur } = useAxisWarning(
    finalPrescriptionData,
    onFinalPrescriptionChange,
    isEditing,
    {
      R: { cyl: "r_cyl", ax: "r_ax" },
      L: { cyl: "l_cyl", ax: "l_ax" },
    }
  );

  const dataRef = useRef(finalPrescriptionData);
  dataRef.current = finalPrescriptionData;

  const { handleManualTranspose, transposeEye } = usePrescriptionLogic(
    finalPrescriptionData,
    onFinalPrescriptionChange,
    isEditing
  );

  const columns = [
    { key: "sph", ...EXAM_FIELDS.SPH },
    { key: "cyl", ...EXAM_FIELDS.CYL },
    { key: "ax", ...EXAM_FIELDS.AXIS },
    { key: "pris", ...EXAM_FIELDS.PRISM },
    { key: "base", ...EXAM_FIELDS.BASE, type: "select" },
    { key: "ad", ...EXAM_FIELDS.ADD },
    { key: "va", ...EXAM_FIELDS.VA, type: "va" },
    { key: "j", ...EXAM_FIELDS.J, type: "j" },
    { key: "pd_far", ...EXAM_FIELDS.PD_FAR },
    { key: "pd_close", ...EXAM_FIELDS.PD_NEAR },
  ];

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
    const eyeField = `${eye.toLowerCase()}_${field}` as keyof FinalPrescriptionExam;
    const legacyEyeField =
      field === "pd_far"
        ? `${eye.toLowerCase()}_pd`
        : undefined;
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
        getRValue: (data, f) => parseFloat(data[`r_${f}` as keyof FinalPrescriptionExam]?.toString() || "0") || 0,
        getLValue: (data, f) => parseFloat(data[`l_${f}` as keyof FinalPrescriptionExam]?.toString() || "0") || 0
      });
      return;
    }

    if (eye !== "C" && (field === "cyl" || field === "ax")) {
      handleAxisChange(eye as "R" | "L", field as "cyl" | "ax", value);
    } else if (eye === "C") {
      const combField = `comb_${field}` as keyof FinalPrescriptionExam;
      onFinalPrescriptionChange(combField, value);
    } else {
      const eyeField = `${eye.toLowerCase()}_${field}` as keyof FinalPrescriptionExam;
      onFinalPrescriptionChange(eyeField, value);
    }
  };

  const copyFromOtherEye = (fromEye: "R" | "L") => {
    copyEyeRowFields(dataRef.current, onFinalPrescriptionChange, fromEye);
  };

  const getPrescriptionWarningMessage = (eye: "R" | "L") => {
    return getPrescriptionPowerWarningMessage(
      getFieldValue(eye, "sph"),
      getFieldValue(eye, "cyl")
    );
  };

  const renderInput = (eye: "R" | "L" | "C", col: (typeof columns)[number]) => {
    const { key, step, ...colProps } = col;
    const type = (col as any).type as string | undefined;
    const prescriptionWarningMessage =
      eye !== "C" && (key === "sph" || key === "cyl") ? getPrescriptionWarningMessage(eye) : null;
    const prescriptionAriaInvalid = prescriptionWarningMessage ? true : undefined;

    switch (type) {
      case "va":
        return <VASelect value={getFieldValue(eye, key)} onChange={(value) => handleChange(eye, key, value)} disabled={!isEditing} />;
      case "j":
        return <NVJSelect value={getFieldValue(eye, key)} onChange={(value) => handleChange(eye, key, value)} disabled={!isEditing} />;
      case "select":
        return (
          <BaseSelect
            value={getFieldValue(eye, key)}
            onChange={(value) => handleChange(eye, key, value)}
            disabled={!isEditing}
          />
        );
      default:
        if (key === "cyl" || key === "ax") {
          return (
            <AxisWarningInput
              onTransposeEye={transposeEye}
              {...colProps}
              step={step}
              eye={eye as "R" | "L"}
              field={key as "cyl" | "ax"}
              value={getFieldValue(eye as "R" | "L", key)}
              missingAxis={fieldWarnings[eye as "R" | "L"].missingAxis}
              missingCyl={fieldWarnings[eye as "R" | "L"].missingCyl}
              aria-invalid={key === "cyl" ? prescriptionAriaInvalid : undefined}
              warningMessage={key === "cyl" ? prescriptionWarningMessage : null}
              isEditing={isEditing}
              onValueChange={handleAxisChange}
              onBlur={(eye, field, val) => handleAxisBlur(eye, field, val, colProps.min, colProps.max)}
              className={isEditing ? 'bg-white' : 'bg-accent/50'}
            />
          );
        }
        if (key === "sph") {
          return (
            <ToggleTextNumberInput
              value={getFieldValue(eye, key)}
              onChange={(val) => handleChange(eye, key, val)}
              disabled={!isEditing}
              textOptions={colProps.textOptions}
              textValueAliases={colProps.textValueAliases}
              textDisplayAliases={colProps.displayAliases}
              numericProps={{
                step,
                min: colProps.min,
                max: colProps.max,
                showPlus: colProps.showPlus,
                suffix: colProps.suffix,
                debounceMs: 0,
                "aria-invalid": prescriptionAriaInvalid,
                warningMessage: prescriptionWarningMessage,
                className: `h-8 text-xs ${isEditing ? 'bg-white' : 'bg-accent/50'} disabled:opacity-100 disabled:cursor-default`
              }}
            />
          );
        }
        return (
          <FastInput
            {...colProps}
            max={key === "pd_close" ? PDFieldConfigProvider.getNearConfig(getFieldValue(eye, "pd_far")).max : colProps.max}
            type="number" step={step}
            value={getFieldValue(eye, key)}
            onChange={(val) => handleChange(eye, key, val)}
            disabled={!isEditing}
            debounceMs={key === "pd_far" || key === "pd_close" ? 0 : undefined}
            className={`h-8 text-xs ${isEditing ? 'bg-white' : 'bg-accent/50'} disabled:opacity-100 disabled:cursor-default`}
          />
        );
    }
  };

  return (
    <Card className="w-full examcard pb-4 pt-3" dir="ltr">
      <CardContent className="px-4" style={{ scrollbarWidth: 'none' }}>
        <div className="space-y-3">
          <div className="text-center">
            <OrderPrescriptionTitle />
          </div>

          <div className="exam-eye-grid grid gap-2 items-center" style={{ gridTemplateColumns: getExamInputGridTemplate(columns, hideEyeLabels) }}>
            {!hideEyeLabels && <div></div>}
            {columns.map(({ key, label }) => (
              <div key={key} className="h-4 flex items-center justify-center">
                {key === "cyl" ? (
                  <CylTitle onTranspose={handleManualTranspose} disabled={!isEditing} />
                ) : (
                  <span className="text-xs font-medium text-muted-foreground text-center">
                    {label}
                  </span>
                )}
              </div>
            ))}

            {!hideEyeLabels && <div className="flex items-center justify-center">
              <span
                className="text-base font-medium cursor-pointer hover:bg-accent rounded-full px-2"
                onMouseEnter={() => setHoveredEye("R")}
                onMouseLeave={() => setHoveredEye(null)}
                onClick={() => copyFromOtherEye("L")}
                title="Click to copy from L eye"
              >
                {hoveredEye === "L" ? <ChevronDown size={16} /> : "R"}
              </span>
            </div>}
            {columns.map(col => <div key={`r-${col.key}`}>{renderInput("R", col)}</div>)}

            {!hideEyeLabels && <div className="flex items-center justify-center h-8">
            </div>}
            {columns.map((col) => {
              const { key, step } = col;
              if (key === "va" || key === "j") return <div key={`c-${key}`}>{renderInput("C", col)}</div>;
              if (key === 'pd_far' || key === 'pd_close') {
                const pdCombProps = EXAM_FIELDS.PD_COMB;
                return (
                  <FastInput
                    {...pdCombProps}
                    key={`c-${key}`}
                    type="number"
                    step={step}
                    value={getFieldValue("C", key)}
                    onChange={(val) => handleChange("C", key, val)}
                    disabled={!isEditing}
                    max={key === "pd_close" ? PDFieldConfigProvider.getNearConfig(getFieldValue("C", "pd_far")).max : pdCombProps.max}
                    debounceMs={0}
                    className={`h-8 text-xs ${isEditing ? 'bg-white' : 'bg-accent/50'} disabled:opacity-100 disabled:cursor-default`}
                  />
                );
              }
              return <div key={`c-spacer-${key}`} />;
            })}

            {!hideEyeLabels && <div className="flex items-center justify-center">
              <span
                className="text-base font-medium cursor-pointer hover:bg-accent rounded-full px-2"
                onMouseEnter={() => setHoveredEye("L")}
                onMouseLeave={() => setHoveredEye(null)}
                onClick={() => copyFromOtherEye("R")}
                title="Click to copy from R eye"
              >
                {hoveredEye === "R" ? <ChevronUp size={16} /> : "L"}
              </span>
            </div>}
            {columns.map(col => <div key={`l-${col.key}`}>{renderInput("L", col)}</div>)}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

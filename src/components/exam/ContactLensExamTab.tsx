import { OrderPrescriptionTitle } from "./shared/OrderPrescriptionTitle";
import { OrderPrescriptionSourceButton, type OrderPrescriptionSource } from "@/components/orders/OrderPrescriptionSourceButton";
import React, { useState, useRef } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { ContactLensExam } from "@/lib/db/schema-interface";
import { ChevronUp, ChevronDown } from "lucide-react";
import { EXAM_FIELDS } from "./data/exam-field-definitions";
import { FastInput, inputSyncManager } from "./shared/OptimizedInputs";
import { getExamInputGridTemplate } from "@/components/exam/shared/examInputGrid";
import { usePrescriptionLogic } from "./shared/usePrescriptionLogic";
import { CylTitle } from "./shared/CylTitle";
import { useAxisWarning } from "./shared/useAxisWarning";
import { AxisWarningInput } from "./shared/AxisWarningInput";
import { ToggleTextNumberInput } from "./shared/ToggleTextNumberInput";
import { VASelect } from "./shared/VASelect";
import { cn } from "@/utils/tailwind";
import { useInOrderTabStops } from "@/lib/order-tab-stops";
import { NVJSelect } from "./shared/NVJSelect";
import { LookupSelect } from "@/components/ui/lookup-select";
import { useAppLocale } from "@/localization/use-app-locale";
import { useTranslation } from "react-i18next";

const CONTACT_ADD_OPTIONS = ["Low", "Medium", "High"];

interface ContactLensExamTabProps {
  contactLensExamData: ContactLensExam;
  onContactLensExamChange: (
    field: keyof ContactLensExam,
    value: string,
  ) => void;
  isEditing: boolean;
  hideEyeLabels?: boolean;
  needsMiddleSpacer?: boolean;
  /** In an order: a button beside the title fills the card from the client's earlier orders or exams. */
  prescriptionSource?: OrderPrescriptionSource;
  /** Lens type and model, in an exam. An order keeps them in its lens details card. */
  showLens?: boolean;
}

export function ContactLensExamTab({
  contactLensExamData,
  onContactLensExamChange,
  isEditing,
  hideEyeLabels = false,
  prescriptionSource,
  showLens = false,
}: ContactLensExamTabProps) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const [hoveredEye, setHoveredEye] = useState<"R" | "L" | null>(null);

  const { fieldWarnings, handleAxisChange, handleAxisBlur } = useAxisWarning(
    contactLensExamData,
    onContactLensExamChange,
    isEditing,
  );

  const dataRef = useRef(contactLensExamData);
  dataRef.current = contactLensExamData;

  const { handleManualTranspose, transposeEye, getPowerWarningMessage } = usePrescriptionLogic(
    contactLensExamData,
    onContactLensExamChange,
    isEditing,
  );

  const columns = [
    ...(showLens
      ? [
          { key: "type", ...EXAM_FIELDS.CONTACT_LENS_TYPE, label: t("contactLensDetails.type") },
          { key: "model", ...EXAM_FIELDS.CONTACT_LENS_MODEL, label: t("contactLensDetails.model") },
        ]
      : []),
    { key: "bc", ...EXAM_FIELDS.CONTACT_LENS_BC },
    { key: "oz", ...EXAM_FIELDS.CONTACT_LENS_OZ },
    { key: "diam", ...EXAM_FIELDS.CONTACT_LENS_DIAM },
    { key: "sph", ...EXAM_FIELDS.SPH },
    { key: "cyl", ...EXAM_FIELDS.CYL },
    { key: "ax", ...EXAM_FIELDS.AXIS },
    { key: "read_ad", ...EXAM_FIELDS.READ_AD },
    { key: "va", ...EXAM_FIELDS.VA, type: "va" },
    { key: "j", ...EXAM_FIELDS.J, type: "j" },
  ];

  const getFieldValue = (eye: "R" | "L" | "C", field: string) => {
    if (eye === "C") {
      const combinedField = `comb_${field}` as keyof ContactLensExam;
      return contactLensExamData[combinedField]?.toString() || "";
    }
    const eyeField = `${eye.toLowerCase()}_${field}` as keyof ContactLensExam;
    return contactLensExamData[eyeField]?.toString() || "";
  };

  const handleChange = (eye: "R" | "L" | "C", field: string, value: string) => {
    if (eye === "C") {
      onContactLensExamChange(`comb_${field}` as keyof ContactLensExam, value);
      return;
    }
    if (field === "cyl" || field === "ax") {
      handleAxisChange(eye as "R" | "L", field as "cyl" | "ax", value);
    } else {
      const eyeField = `${eye.toLowerCase()}_${field}` as keyof ContactLensExam;
      onContactLensExamChange(eyeField, value);
    }
  };

  const copyFromOtherEye = (fromEye: "R" | "L") => {
    inputSyncManager.flush();
    const latestData = dataRef.current;

    const toEye = fromEye === "R" ? "L" : "R";
    columns.forEach(({ key }) => {
      const getLatestVal = (e: "R" | "L", f: string) => {
        const eyeField = `${e.toLowerCase()}_${f}` as keyof ContactLensExam;
        return latestData[eyeField]?.toString() || "";
      };
      const value = getLatestVal(fromEye, key);
      onContactLensExamChange(
        `${toEye.toLowerCase()}_${key}` as keyof ContactLensExam,
        value,
      );
    });
  };

  // Drawn between the eyes. In an order, Tab reaches it after both of them.
  const eyesFirst = useInOrderTabStops();
  const combinedRowClass = eyesFirst ? "row-start-3" : undefined;
  const combinedRow = (
    <>
      {!hideEyeLabels && <div className={cn("h-8", combinedRowClass)} />}
      {columns.map(({ key }) => (
        <div key={`combined-${key}`} className={cn("grid h-8 items-center", combinedRowClass)}>
          {key === "va" ? (
            <VASelect
              value={getFieldValue("C", key)}
              onChange={(val) => handleChange("C", key, val)}
              disabled={!isEditing}
            />
          ) : key === "j" ? (
            <NVJSelect
              value={getFieldValue("C", key)}
              onChange={(val) => handleChange("C", key, val)}
              disabled={!isEditing}
            />
          ) : null}
        </div>
      ))}
    </>
  );

  return (
    <Card className="examcard w-full pt-3 pb-4" dir="ltr">
      <CardContent className="px-4" style={{ scrollbarWidth: "none" }}>
        <div className="space-y-3">
          <div className="flex items-center justify-center gap-1">
            <OrderPrescriptionTitle contact />
            {isEditing && prescriptionSource && (
              <OrderPrescriptionSourceButton
                source={prescriptionSource}
                kind="contact"
                onChange={(field, value) => onContactLensExamChange(field as keyof ContactLensExam, value)}
              />
            )}
          </div>

          <div
            className="exam-eye-grid grid items-center gap-2"
            style={{ gridTemplateColumns: getExamInputGridTemplate(columns, hideEyeLabels) }}
          >
            {!hideEyeLabels && <div></div>}
            {columns.map(({ key, label }) => (
              <div key={key} className="flex h-4 items-center justify-center">
                {key === "cyl" ? (
                  <CylTitle
                    onTranspose={handleManualTranspose}
                    disabled={!isEditing}
                  />
                ) : (
                  <span className="text-muted-foreground text-xs font-medium">
                    {label}
                  </span>
                )}
              </div>
            ))}

            {!hideEyeLabels && (
              <div className="flex items-center justify-center">
                <span
                  className="hover:bg-accent cursor-pointer rounded-full px-2 text-base font-medium"
                  onMouseEnter={() => setHoveredEye("R")}
                  onMouseLeave={() => setHoveredEye(null)}
                  onClick={() => copyFromOtherEye("L")}
                  title="Click to copy from L eye"
                >
                  {hoveredEye === "L" ? <ChevronDown size={16} /> : "R"}
                </span>
              </div>
            )}
            {columns.map(({ key, step, min, max, ...colProps }) => (
              <div key={`r-${key}`}>
                {colProps.lookupType ? (
                  <LookupSelect
                    disabled={!isEditing}
                    dir={direction}
                    ariaLabel={`${colProps.label} R`}
                    value={getFieldValue("R", key)}
                    onChange={(val) => handleChange("R", key, val)}
                    lookupType={colProps.lookupType}
                    placeholder=""
                    className="bg-white text-xs"
                    center={true}
                  />
                ) : key === "cyl" || key === "ax" ? (
                  <AxisWarningInput
                    onTransposeEye={transposeEye}
                    cylSignRule="contact-lens"
                    {...colProps}
                    step={step}
                    min={min}
                    max={max}
                    eye="R"
                    field={key as "cyl" | "ax"}
                    value={getFieldValue("R", key)}
                    missingAxis={fieldWarnings.R.missingAxis}
                    missingCyl={fieldWarnings.R.missingCyl}
                    isEditing={isEditing}
                    onValueChange={handleAxisChange}
                    onBlur={(eye, field, val) =>
                      handleAxisBlur(eye, field, val, min, max)
                    }
                    aria-invalid={key === "cyl" && getPowerWarningMessage("R") ? true : undefined}
                    warningMessage={key === "cyl" ? getPowerWarningMessage("R") : null}
                    className={isEditing ? "bg-white" : "bg-accent/50"}
                  />
                ) : key === "sph" ? (
                  <ToggleTextNumberInput
                    value={getFieldValue("R", key)}
                    onChange={(val) => handleChange("R", key, val)}
                    disabled={!isEditing}
                    textOptions={colProps.textOptions}
                    textValueAliases={colProps.textValueAliases}
                    textDisplayAliases={colProps.displayAliases}
                    numericProps={{
                      step,
                      min,
                      max,
                      showPlus: colProps.showPlus,
                      suffix: colProps.suffix,
                      "aria-invalid": getPowerWarningMessage("R") ? true : undefined,
                      warningMessage: getPowerWarningMessage("R"),
                      className: `h-8 text-xs ${isEditing ? "bg-white" : "bg-accent/50"} disabled:opacity-100 disabled:cursor-default`,
                    }}
                  />
                ) : key === "bc" ? (
                  <ToggleTextNumberInput
                    value={getFieldValue("R", key)}
                    onChange={(val) => handleChange("R", key, val)}
                    disabled={!isEditing}
                    textOptions={colProps.textOptions}
                    textValueAliases={colProps.textValueAliases}
                    textDisplayAliases={colProps.displayAliases}
                    numericProps={{
                      step,
                      min,
                      max,
                      showPlus: colProps.showPlus,
                      suffix: colProps.suffix,
                      className: `h-8 text-xs ${isEditing ? "bg-white" : "bg-accent/50"} disabled:opacity-100 disabled:cursor-default`,
                    }}
                  />
                ) : key === "read_ad" ? (
                  <ToggleTextNumberInput
                    value={getFieldValue("R", key)}
                    onChange={(val) => handleChange("R", key, val)}
                    disabled={!isEditing}
                    textOptions={CONTACT_ADD_OPTIONS}
                    numericProps={{
                      step,
                      min,
                      max,
                      showPlus: colProps.showPlus,
                      className: `h-8 text-xs ${isEditing ? "bg-white" : "bg-accent/50"} disabled:cursor-default disabled:opacity-100`,
                    }}
                  />
                ) : key === "va" ? (
                  <VASelect
                    value={getFieldValue("R", key)}
                    onChange={(val) => handleChange("R", key, val)}
                    disabled={!isEditing}
                  />
                ) : key === "j" ? (
                  <NVJSelect
                    value={getFieldValue("R", key)}
                    onChange={(val) => handleChange("R", key, val)}
                    disabled={!isEditing}
                  />
                ) : (
                  <FastInput
                    {...colProps}
                    type="number"
                    step={step}
                    min={min}
                    max={max}
                    value={getFieldValue("R", key)}
                    onChange={(val) => handleChange("R", key, val)}
                    disabled={!isEditing}
                    suffix={colProps.suffix}
                    className={`h-8 text-xs ${isEditing ? "bg-white" : "bg-accent/50"} disabled:cursor-default disabled:opacity-100`}
                  />
                )}
              </div>
            ))}

            {!eyesFirst && combinedRow}

            {!hideEyeLabels && (
              <div className="flex items-center justify-center">
                <span
                  className="hover:bg-accent cursor-pointer rounded-full px-2 text-base font-medium"
                  onMouseEnter={() => setHoveredEye("L")}
                  onMouseLeave={() => setHoveredEye(null)}
                  onClick={() => copyFromOtherEye("R")}
                  title="Click to copy from R eye"
                >
                  {hoveredEye === "R" ? <ChevronUp size={16} /> : "L"}
                </span>
              </div>
            )}
            {columns.map(({ key, step, min, max, ...colProps }) => (
              <div key={`l-${key}`}>
                {colProps.lookupType ? (
                  <LookupSelect
                    disabled={!isEditing}
                    dir={direction}
                    ariaLabel={`${colProps.label} L`}
                    value={getFieldValue("L", key)}
                    onChange={(val) => handleChange("L", key, val)}
                    lookupType={colProps.lookupType}
                    placeholder=""
                    className="bg-white text-xs"
                    center={true}
                  />
                ) : key === "cyl" || key === "ax" ? (
                  <AxisWarningInput
                    onTransposeEye={transposeEye}
                    cylSignRule="contact-lens"
                    {...colProps}
                    step={step}
                    min={min}
                    max={max}
                    eye="L"
                    field={key as "cyl" | "ax"}
                    value={getFieldValue("L", key)}
                    missingAxis={fieldWarnings.L.missingAxis}
                    missingCyl={fieldWarnings.L.missingCyl}
                    isEditing={isEditing}
                    onValueChange={handleAxisChange}
                    onBlur={(eye, field, val) =>
                      handleAxisBlur(eye, field, val, min, max)
                    }
                    aria-invalid={key === "cyl" && getPowerWarningMessage("L") ? true : undefined}
                    warningMessage={key === "cyl" ? getPowerWarningMessage("L") : null}
                    className={isEditing ? "bg-white" : "bg-accent/50"}
                  />
                ) : key === "sph" ? (
                  <ToggleTextNumberInput
                    value={getFieldValue("L", key)}
                    onChange={(val) => handleChange("L", key, val)}
                    disabled={!isEditing}
                    textOptions={colProps.textOptions}
                    textValueAliases={colProps.textValueAliases}
                    textDisplayAliases={colProps.displayAliases}
                    numericProps={{
                      step,
                      min,
                      max,
                      showPlus: colProps.showPlus,
                      suffix: colProps.suffix,
                      "aria-invalid": getPowerWarningMessage("L") ? true : undefined,
                      warningMessage: getPowerWarningMessage("L"),
                      className: `h-8 text-xs ${isEditing ? "bg-white" : "bg-accent/50"} disabled:opacity-100 disabled:cursor-default`,
                    }}
                  />
                ) : key === "bc" ? (
                  <ToggleTextNumberInput
                    value={getFieldValue("L", key)}
                    onChange={(val) => handleChange("L", key, val)}
                    disabled={!isEditing}
                    textOptions={colProps.textOptions}
                    textValueAliases={colProps.textValueAliases}
                    textDisplayAliases={colProps.displayAliases}
                    numericProps={{
                      step,
                      min,
                      max,
                      showPlus: colProps.showPlus,
                      suffix: colProps.suffix,
                      className: `h-8 text-xs ${isEditing ? "bg-white" : "bg-accent/50"} disabled:opacity-100 disabled:cursor-default`,
                    }}
                  />
                ) : key === "read_ad" ? (
                  <ToggleTextNumberInput
                    value={getFieldValue("L", key)}
                    onChange={(val) => handleChange("L", key, val)}
                    disabled={!isEditing}
                    textOptions={CONTACT_ADD_OPTIONS}
                    numericProps={{
                      step,
                      min,
                      max,
                      showPlus: colProps.showPlus,
                      className: `h-8 text-xs ${isEditing ? "bg-white" : "bg-accent/50"} disabled:cursor-default disabled:opacity-100`,
                    }}
                  />
                ) : key === "va" ? (
                  <VASelect
                    value={getFieldValue("L", key)}
                    onChange={(val) => handleChange("L", key, val)}
                    disabled={!isEditing}
                  />
                ) : key === "j" ? (
                  <NVJSelect
                    value={getFieldValue("L", key)}
                    onChange={(val) => handleChange("L", key, val)}
                    disabled={!isEditing}
                  />
                ) : (
                  <FastInput
                    {...colProps}
                    type="number"
                    step={step}
                    min={min}
                    max={max}
                    value={getFieldValue("L", key)}
                    onChange={(val) => handleChange("L", key, val)}
                    disabled={!isEditing}
                    suffix={colProps.suffix}
                    className={`h-8 text-xs ${isEditing ? "bg-white" : "bg-accent/50"} disabled:cursor-default disabled:opacity-100`}
                  />
                )}
              </div>
            ))}
            {eyesFirst && combinedRow}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

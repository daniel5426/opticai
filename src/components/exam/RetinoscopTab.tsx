import React, { useState, useRef } from "react"
import { Card, CardContent } from "@/components/ui/card"
import { RetinoscopExam } from "@/lib/db/schema-interface"
import { ChevronUp, ChevronDown } from "lucide-react"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { EXAM_FIELDS, PDFieldConfigProvider } from "./data/exam-field-definitions"
import { PDCalculationUtils } from "./data/exam-constants"
import { FastInput, FastSelect, inputSyncManager } from "./shared/OptimizedInputs"
import { getExamInputGridTemplate } from "@/components/exam/shared/examInputGrid";
import { usePrescriptionLogic } from "./shared/usePrescriptionLogic"
import { CylTitle } from "./shared/CylTitle"
import { useAxisWarning } from "./shared/useAxisWarning"
import { AxisWarningInput } from "./shared/AxisWarningInput"
import { ToggleTextNumberInput } from "./shared/ToggleTextNumberInput"
import { RETINOSCOPY_TAB_PATH, tabPathProps } from "./shared/examTabPaths"
import { useAppLocale } from "@/localization/use-app-locale"
import { useTranslation } from "react-i18next"

interface RetinoscopTabProps {
  retinoscopData: RetinoscopExam;
  onRetinoscopChange: (field: keyof RetinoscopExam, value: string) => void;
  isEditing: boolean;
  hideEyeLabels?: boolean;
  needsMiddleSpacer?: boolean;
}

export function RetinoscopTab({
  retinoscopData,
  onRetinoscopChange: onFieldChange,
  isEditing,
  hideEyeLabels = false,
  needsMiddleSpacer = false
}: RetinoscopTabProps) {
  const { direction } = useAppLocale();
  const { t } = useTranslation();
  const [hoveredEye, setHoveredEye] = useState<"R" | "L" | null>(null);

  // A new card opens on the autorefractor; an older card with values and no saved method was a retinoscopy.
  const hasValues = Object.entries(retinoscopData).some(
    ([field, value]) => /^(r|l|comb)_/.test(field) && value !== null && value !== undefined && value !== "",
  );
  const method = retinoscopData.method || (hasValues ? "retinoscopy" : "auto_refractor");
  const onRetinoscopChange = (field: keyof RetinoscopExam, value: string) => {
    // Keep the shown default once the card gets a value, or it would read as a retinoscopy.
    if (field !== "method" && !retinoscopData.method && !hasValues) onFieldChange("method", "auto_refractor");
    onFieldChange(field, value);
  };

  const { fieldWarnings, handleAxisChange, handleAxisBlur } = useAxisWarning(
    retinoscopData,
    onRetinoscopChange,
    isEditing
  );

  const dataRef = useRef(retinoscopData);
  dataRef.current = retinoscopData;

  const { handleManualTranspose, transposeEye, getPowerWarningMessage } = usePrescriptionLogic(
    retinoscopData,
    onRetinoscopChange,
    isEditing
  );

  const columns = [
    { key: "sph", ...EXAM_FIELDS.SPH, type: "number" },
    { key: "cyl", ...EXAM_FIELDS.CYL, type: "number" },
    { key: "ax", ...EXAM_FIELDS.AXIS, label: "AX", type: "number" },
    { key: "reflex", label: "REFLEX", type: "select", options: ["Normal", "Opacity", "Scissors"], center: true },
    { key: "pd_far", ...EXAM_FIELDS.PD_FAR, type: "number" },
    { key: "pd_close", ...EXAM_FIELDS.PD_NEAR, label: "PD NEAR", type: "number" },
  ];

  const getFieldValue = (eye: "R" | "L" | "C", field: string) => {
    if (eye === "C") {
      const combField = `comb_${field}` as keyof RetinoscopExam;
      return retinoscopData[combField]?.toString() || "";
    }
    const eyeField = `${eye.toLowerCase()}_${field}` as keyof RetinoscopExam;
    return retinoscopData[eyeField]?.toString() || "";
  };

  const handleChange = (eye: "R" | "L" | "C", field: string, value: string) => {
    // Note: handlePDChange uses the data prop. To be safe, we could use dataRef here too,
    // but usually handleChange is called from the UI and we want it to update state.
    if (field === "pd_far" || field === "pd_close") {
      PDCalculationUtils.handlePDChange({
        eye,
        field,
        value,
        data: dataRef.current,
        onChange: onRetinoscopChange,
        getRValue: (data, f) => parseFloat(data[`r_${f}` as keyof RetinoscopExam]?.toString() || "0") || 0,
        getLValue: (data, f) => parseFloat(data[`l_${f}` as keyof RetinoscopExam]?.toString() || "0") || 0
      });
      return;
    }

    if (eye !== "C" && (field === "cyl" || field === "ax")) {
      handleAxisChange(eye as "R" | "L", field as "cyl" | "ax", value);
    } else if (eye === "C") {
      const combField = `comb_${field}` as keyof RetinoscopExam;
      onRetinoscopChange(combField, value);
    } else {
      const eyeField = `${eye.toLowerCase()}_${field}` as keyof RetinoscopExam;
      onRetinoscopChange(eyeField, value);
    }
  };

  const copyFromOtherEye = (fromEye: "R" | "L") => {
    inputSyncManager.flush();
    const latestData = dataRef.current;

    const toEye = fromEye === "R" ? "L" : "R";
    columns.forEach(({ key }) => {
      const getLatestVal = (e: "R" | "L" | "C", f: string) => {
        if (e === "C") {
          const combField = `comb_${f}` as keyof RetinoscopExam;
          return latestData[combField]?.toString() || "";
        }
        const eyeField = `${e.toLowerCase()}_${f}` as keyof RetinoscopExam;
        return latestData[eyeField]?.toString() || "";
      };

      const value = getLatestVal(fromEye, key);
      handleChange(toEye, key, value);
    });
  };

  return (
    <Card className="w-full examcard pb-4 pt-3">
      <CardContent className="px-4 " style={{ scrollbarWidth: 'none' }} {...tabPathProps(RETINOSCOPY_TAB_PATH)}>
        <div className="space-y-3">
          <div className="flex h-6 items-center justify-center">
            <Tabs
              value={method}
              onValueChange={(val) => onRetinoscopChange("method", val)}
              className="w-fit"
              dir={direction}
            >
              <TabsList className="grid h-8 w-auto grid-cols-2 bg-transparent dark:bg-transparent">
                <TabsTrigger
                  value="retinoscopy"
                  disabled={!isEditing}
                  className="py-0.5 bg-transparent text-muted-foreground data-[state=active]:text-foreground data-[state=active]:bg-foreground/10 data-[state=active]:shadow-none dark:data-[state=active]:bg-foreground/10 dark:data-[state=active]:border-transparent"
                >
                  {t("examRetinoscopy")}
                </TabsTrigger>
                <TabsTrigger
                  value="auto_refractor"
                  disabled={!isEditing}
                  className="py-0.5 bg-transparent text-muted-foreground data-[state=active]:text-foreground data-[state=active]:bg-foreground/10 data-[state=active]:shadow-none dark:data-[state=active]:bg-foreground/10 dark:data-[state=active]:border-transparent"
                >
                  {t("examAutoRefractor")}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>

          <div className="exam-eye-grid grid gap-2 items-center" style={{ gridTemplateColumns: getExamInputGridTemplate(columns, hideEyeLabels) }}>
            {!hideEyeLabels && <div></div>}
            {columns.map(({ key, label }) => (
              <div key={key} className={`h-4 flex items-center justify-center ${key === 'reflex' ? 'col-span-1' : ''}`}>
                {key === "cyl" ? (
                  <CylTitle onTranspose={handleManualTranspose} disabled={!isEditing} />
                ) : (
                  <span className="text-xs font-medium text-muted-foreground">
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
            {columns.map((col) => {
              const { key, type } = col;
              const colProps = col as any;
              const step = colProps.step;

              if ((key === 'cyl' || key === 'ax')) {
                const eyeWarnings = fieldWarnings.R;
                return (
                  <AxisWarningInput
                    onTransposeEye={transposeEye}
                    {...colProps}
                    key={`r-${key}`}
                    data-tab-stop={`r-${key}`}
                    eye="R"
                    field={key as "cyl" | "ax"}
                    value={getFieldValue("R", key)}
                    missingAxis={eyeWarnings.missingAxis}
                    missingCyl={eyeWarnings.missingCyl}
                    isEditing={isEditing}
                    onValueChange={handleAxisChange}
                    onBlur={(eye, field, val) => handleAxisBlur(eye, field, val, colProps.min, colProps.max)}
                    aria-invalid={key === "cyl" && getPowerWarningMessage("R") ? true : undefined}
                    warningMessage={key === "cyl" ? getPowerWarningMessage("R") : null}
                    className={isEditing ? 'bg-white' : 'bg-accent/50'}
                  />
                );
              }
              if (key === "sph") {
                return (
                  <ToggleTextNumberInput
                    key={`r-${key}`}
                    value={getFieldValue("R", key)}
                    onChange={(val) => handleChange("R", key, val)}
                    disabled={!isEditing}
                    textOptions={colProps.textOptions}
                    textValueAliases={colProps.textValueAliases}
                    textDisplayAliases={colProps.displayAliases}
                    numericProps={{
                      "data-tab-stop": `r-${key}`,
                      step: colProps.step,
                      min: colProps.min,
                      max: colProps.max,
                      showPlus: colProps.showPlus,
                      suffix: colProps.suffix,
                      "aria-invalid": getPowerWarningMessage("R") ? true : undefined,
                      warningMessage: getPowerWarningMessage("R"),
                      className: `h-8 text-xs ${isEditing ? 'bg-white' : 'bg-accent/50'} disabled:opacity-100 disabled:cursor-default`
                    }}
                  />
                );
              }
              if (key === 'reflex') {
                return (
                  <FastSelect
                    {...colProps}
                    key={`r-${key}`}
                    data-tab-stop={`r-${key}`}
                    allowImportedValue
                    options={colProps.options}
                    value={getFieldValue("R", key)}
                    onChange={(val) => handleChange("R", key, val)}
                    disabled={!isEditing}
                    size="xs"
                    triggerClassName={`h-8 text-xs ${isEditing ? 'bg-white' : 'bg-accent/50'} disabled:opacity-100 disabled:cursor-default col-span-1`}
                    center={true}
                  />
                );
              }
              return (
                <FastInput
                  {...colProps}
                  max={key === "pd_close" ? PDFieldConfigProvider.getNearConfig(getFieldValue("R", "pd_far")).max : colProps.max}
                  key={`r-${key}`}
                  data-tab-stop={`r-${key}`}
                  type={type as any}
                  step={type === "number" ? step : undefined}
                  value={getFieldValue("R", key)}
                  onChange={(val) => handleChange("R", key, val)}
                  disabled={!isEditing}
                  debounceMs={key === "pd_far" || key === "pd_close" ? 0 : undefined}
                  className={`h-8 text-xs ${isEditing ? 'bg-white' : 'bg-accent/50'} disabled:opacity-100 disabled:cursor-default ${key === 'reflex' ? 'col-span-1' : ''}`}
                />
              );
            })}

            {!hideEyeLabels && <div className="flex items-center justify-center h-8">
            </div>}
            {columns.map((col) => {
              const { key, type } = col;

              if (key === "pd_far" || key === "pd_close") {
                const pdCombProps = EXAM_FIELDS.PD_COMB;
                return (
                  <FastInput
                    {...pdCombProps}
                    max={key === "pd_close" ? PDFieldConfigProvider.getNearConfig(getFieldValue("C", "pd_far")).max : pdCombProps.max}
                    key={`c-${key}`}
                    data-tab-stop={`c-${key}`}
                    type={type as any}
                    value={getFieldValue("C", key)}
                    onChange={(val) => handleChange("C", key, val)}
                    disabled={!isEditing}
                    debounceMs={0}
                    className={`h-8 text-xs ${isEditing ? 'bg-white' : 'bg-accent/50'} disabled:opacity-100 disabled:cursor-default`}
                  />
                );
              } else {
                return <div key={`c-${key}`} className={`h-8 ${key === 'reflex' ? 'col-span-1' : ''}`} />;
              }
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
            {columns.map((col) => {
              const { key, type } = col;
              const colProps = col as any;

              if ((key === 'cyl' || key === 'ax')) {
                const eyeWarnings = fieldWarnings.L;
                return (
                  <AxisWarningInput
                    onTransposeEye={transposeEye}
                    {...colProps}
                    key={`l-${key}`}
                    data-tab-stop={`l-${key}`}
                    eye="L"
                    field={key as "cyl" | "ax"}
                    value={getFieldValue("L", key)}
                    missingAxis={eyeWarnings.missingAxis}
                    missingCyl={eyeWarnings.missingCyl}
                    isEditing={isEditing}
                    onValueChange={handleAxisChange}
                    onBlur={(eye, field, val) => handleAxisBlur(eye, field, val, colProps.min, colProps.max)}
                    aria-invalid={key === "cyl" && getPowerWarningMessage("L") ? true : undefined}
                    warningMessage={key === "cyl" ? getPowerWarningMessage("L") : null}
                    className={isEditing ? 'bg-white' : 'bg-accent/50'}
                  />
                );
              }
              if (key === "sph") {
                return (
                  <ToggleTextNumberInput
                    key={`l-${key}`}
                    value={getFieldValue("L", key)}
                    onChange={(val) => handleChange("L", key, val)}
                    disabled={!isEditing}
                    textOptions={colProps.textOptions}
                    textValueAliases={colProps.textValueAliases}
                    textDisplayAliases={colProps.displayAliases}
                    numericProps={{
                      "data-tab-stop": `l-${key}`,
                      step: colProps.step,
                      min: colProps.min,
                      max: colProps.max,
                      showPlus: colProps.showPlus,
                      suffix: colProps.suffix,
                      "aria-invalid": getPowerWarningMessage("L") ? true : undefined,
                      warningMessage: getPowerWarningMessage("L"),
                      className: `h-8 text-xs ${isEditing ? 'bg-white' : 'bg-accent/50'} disabled:opacity-100 disabled:cursor-default`
                    }}
                  />
                );
              }
              if (key === 'reflex') {
                return (
                  <FastSelect
                    {...colProps}
                    key={`l-${key}`}
                    data-tab-stop={`l-${key}`}
                    allowImportedValue
                    options={colProps.options}
                    value={getFieldValue("L", key)}
                    onChange={(val) => handleChange("L", key, val)}
                    disabled={!isEditing}
                    size="xs"
                    triggerClassName={`h-8 text-xs ${isEditing ? 'bg-white' : 'bg-accent/50'} disabled:opacity-100 disabled:cursor-default col-span-1`}
                  />
                );
              }
              return (
                <FastInput
                  {...colProps}
                  max={key === "pd_close" ? PDFieldConfigProvider.getNearConfig(getFieldValue("L", "pd_far")).max : colProps.max}
                  key={`l-${key}`}
                  data-tab-stop={`l-${key}`}
                  type={type as any}
                  value={getFieldValue("L", key)}
                  onChange={(val) => handleChange("L", key, val)}
                  disabled={!isEditing}
                  debounceMs={key === "pd_far" || key === "pd_close" ? 0 : undefined}
                  className={`h-8 text-xs ${isEditing ? 'bg-white' : 'bg-accent/50'} disabled:opacity-100 disabled:cursor-default ${key === 'reflex' ? 'col-span-1' : ''}`}
                />
              );
            })}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

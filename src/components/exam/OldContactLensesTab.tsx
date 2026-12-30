import React, { useState, useRef } from "react"
import { Card, CardContent } from "@/components/ui/card"
import { LookupSelect } from "@/components/ui/lookup-select"
import { OldContactLenses } from "@/lib/db/schema-interface"
import { ChevronUp, ChevronDown } from "lucide-react"
import { EXAM_FIELDS } from "./data/exam-field-definitions"
import { VASelect } from "./shared/VASelect"
import { NVJSelect } from "./shared/NVJSelect"
import { FastInput, inputSyncManager } from "./shared/OptimizedInputs"
import { usePrescriptionLogic } from "./shared/usePrescriptionLogic"
import { CylTitle } from "./shared/CylTitle"
import { useAxisWarning } from "./shared/useAxisWarning"
import { AxisWarningInput } from "./shared/AxisWarningInput"
import { ToggleTextNumberInput } from "./shared/ToggleTextNumberInput"
import { OrdersHistoryButton } from "./shared/OrdersHistoryButton"

interface OldContactLensesTabProps {
  data: OldContactLenses;
  onChange: (field: keyof OldContactLenses, value: string) => void;
  isEditing: boolean;
  hideEyeLabels?: boolean;
  title?: string;
  /** Shows the orders button beside the title. */
  onShowOrdersHistory?: () => void;
}

export function OldContactLensesTab({ data, onChange, isEditing, hideEyeLabels = false, title = "Old Contact Lenses", onShowOrdersHistory }: OldContactLensesTabProps) {
  const [hoveredEye, setHoveredEye] = useState<"R" | "L" | null>(null)

  const { fieldWarnings, handleAxisChange, handleAxisBlur } = useAxisWarning(
    data,
    onChange,
    isEditing
  );

  const dataRef = useRef(data);
  dataRef.current = data;

  const { handleManualTranspose, transposeEye, getPowerWarningMessage } = usePrescriptionLogic(
    data,
    onChange,
    isEditing
  );

  const columns = [
    { key: "lens_type", label: "סוג עדשה" },
    { key: "model", label: "דגם" },
    { key: "supplier", label: "ספק" },
    { key: "bc", ...EXAM_FIELDS.BC },
    { key: "diam", ...EXAM_FIELDS.DIAM },
    { key: "sph", ...EXAM_FIELDS.SPH },
    { key: "cyl", ...EXAM_FIELDS.CYL },
    { key: "ax", ...EXAM_FIELDS.AXIS },
    { key: "va", ...EXAM_FIELDS.VA, type: "va" },
    { key: "j", ...EXAM_FIELDS.J, type: "j" }
  ]

  const lookupConfigByKey: Record<string, { lookupType?: string }> = {
    lens_type: EXAM_FIELDS.CONTACT_LENS_TYPE,
    model: EXAM_FIELDS.CONTACT_LENS_MODEL,
    supplier: EXAM_FIELDS.CONTACT_LENS_SUPPLIER,
  }
  const getFieldValue = (eye: "R" | "L" | "C", field: string) => {
    if (eye === "C") {
      const combField = `comb_${field}` as keyof OldContactLenses
      return data[combField]?.toString() || ""
    }
    const eyeField = `${eye.toLowerCase()}_${field}` as keyof OldContactLenses
    return data[eyeField]?.toString() || ""
  }
  const handleChange = (eye: "R" | "L" | "C", field: string, value: string) => {
    if (eye !== "C" && (field === "cyl" || field === "ax")) {
      handleAxisChange(eye as "R" | "L", field as "cyl" | "ax", value);
    } else if (eye === "C") {
      const combField = `comb_${field}` as keyof OldContactLenses
      onChange(combField, value)
    } else {
      const eyeField = `${eye.toLowerCase()}_${field}` as keyof OldContactLenses
      onChange(eyeField, value)
    }
  }
  const copyFromOtherEye = (fromEye: "R" | "L") => {
    inputSyncManager.flush();
    const latestData = dataRef.current;

    const toEye = fromEye === "R" ? "L" : "R"
    columns.forEach(({ key }) => {
      const getLatestVal = (e: "R" | "L", f: string) => {
        const eyeField = `${e.toLowerCase()}_${f}` as keyof OldContactLenses
        return latestData[eyeField]?.toString() || ""
      };
      const value = getLatestVal(fromEye, key);
      onChange(`${toEye.toLowerCase()}_${key}` as keyof OldContactLenses, value)
    })
  }

  return (
    <Card className="w-full examcard pb-4 pt-3">
      <CardContent className="px-4" style={{ scrollbarWidth: 'none' }}>
        <div className="space-y-3">
          <div className="text-center">
            <h3 className="inline-flex items-center gap-1 font-medium text-muted-foreground">
              {title}
              {onShowOrdersHistory && <OrdersHistoryButton onClick={onShowOrdersHistory} />}
            </h3>
          </div>
          <div className={`exam-eye-grid grid ${hideEyeLabels ? 'grid-cols-[2fr_2fr_2fr_1fr_1fr_1fr_1fr_1fr_minmax(3.75rem,4.5rem)_1fr]' : 'grid-cols-[20px_2fr_2fr_2fr_1fr_1fr_1fr_1fr_1fr_minmax(3.75rem,4.5rem)_1fr]'} gap-2 items-center`}>
            {!hideEyeLabels && <div></div>}
            {columns.map(({ key, label }) => (
              <div key={key} className="h-4 flex items-center justify-center">
                {key === "cyl" ? (
                  <CylTitle onTranspose={handleManualTranspose} disabled={!isEditing} />
                ) : (
                  <span className="text-xs font-medium text-muted-foreground">{label}</span>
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
              const { key, ...colProps } = col;
              const type = 'type' in col ? col.type : undefined;
              const lookupConfig = lookupConfigByKey[key];
              return (
                <div key={`r-${key}`}>
                  {(key === 'cyl' || key === 'ax') ? (
                    <AxisWarningInput
                      onTransposeEye={transposeEye}
                      cylSignRule="contact-lens"
                      {...colProps}
                      eye="R"
                      field={key as "cyl" | "ax"}
                      value={getFieldValue("R", key)}
                      missingAxis={fieldWarnings.R.missingAxis}
                      missingCyl={fieldWarnings.R.missingCyl}
                      isEditing={isEditing}
                      onValueChange={handleAxisChange}
                      onBlur={(eye, field, val) => handleAxisBlur(eye, field, val, (colProps as any).min, (colProps as any).max)}
                      aria-invalid={key === "cyl" && getPowerWarningMessage("R") ? true : undefined}
                    warningMessage={key === "cyl" ? getPowerWarningMessage("R") : null}
                      className={isEditing ? 'bg-white' : 'bg-accent/50'}
                    />
                  ) : key === "sph" ? (
                    <ToggleTextNumberInput
                      value={getFieldValue("R", key)}
                      onChange={(val) => handleChange("R", key, val)}
                      disabled={!isEditing}
                      textOptions={(colProps as any).textOptions}
                      textValueAliases={(colProps as any).textValueAliases}
                      textDisplayAliases={(colProps as any).displayAliases}
                      numericProps={{
                        step: (colProps as any).step,
                        min: (colProps as any).min,
                        max: (colProps as any).max,
                        showPlus: (colProps as any).showPlus,
                        suffix: (colProps as any).suffix,
                        "aria-invalid": getPowerWarningMessage("R") ? true : undefined,
                      warningMessage: getPowerWarningMessage("R"),
                        className: `h-8 text-xs ${isEditing ? 'bg-white' : 'bg-accent/50'} disabled:opacity-100 disabled:cursor-default`
                      }}
                    />
                  ) : type === "va" ? (
                    <VASelect
                      value={getFieldValue("R", key)}
                      onChange={(val) => handleChange("R", key, val)}
                      disabled={!isEditing}
                    />
                  ) : type === "j" ? (
                    <NVJSelect
                      value={getFieldValue("R", key)}
                      onChange={(val) => handleChange("R", key, val)}
                      disabled={!isEditing}
                    />
                  ) : lookupConfig?.lookupType ? (
                    <LookupSelect
                      disabled={!isEditing}
                      value={getFieldValue("R", key)}
                      onChange={(value) => handleChange("R", key, value)}
                      lookupType={lookupConfig.lookupType}
                      placeholder=""
                      className="text-xs bg-white [&_input]:h-8 [&_input]:text-xs"
                      center={true}
                    />
                  ) : (
                    <FastInput
                      {...colProps}
                      value={getFieldValue("R", key)}
                      onChange={val => handleChange("R", key, val)}
                      disabled={!isEditing}
                      suffix={colProps.suffix}
                      className={`h-8 text-xs ${isEditing ? 'bg-white' : 'bg-accent/50'} disabled:opacity-100 disabled:cursor-default`}
                    />
                  )}
                </div>
              );
            })}
            {!hideEyeLabels && <div className="flex items-center justify-center">
            </div>}
            {columns.map((col) => {
              const { key } = col;
              const type = 'type' in col ? col.type : undefined;
              return (
                <div key={`c-${key}`}>
                  {type === "j" ? (
                    <NVJSelect
                      value={getFieldValue("C", key)}
                      onChange={(val) => handleChange("C", key, val)}
                      disabled={!isEditing}
                    />
                  ) : type === "va" ? (
                    <VASelect
                      value={getFieldValue("C", key)}
                      onChange={(val) => handleChange("C", key, val)}
                      disabled={!isEditing}
                    />
                  ) : (
                    <div></div>
                  )}
                </div>
              );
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
              const { key, ...colProps } = col;
              const type = 'type' in col ? col.type : undefined;
              const lookupConfig = lookupConfigByKey[key];
              return (
                <div key={`l-${key}`}>
                  {(key === 'cyl' || key === 'ax') ? (
                    <AxisWarningInput
                      onTransposeEye={transposeEye}
                      cylSignRule="contact-lens"
                      {...colProps}
                      eye="L"
                      field={key as "cyl" | "ax"}
                      value={getFieldValue("L", key)}
                      missingAxis={fieldWarnings.L.missingAxis}
                      missingCyl={fieldWarnings.L.missingCyl}
                      isEditing={isEditing}
                      onValueChange={handleAxisChange}
                      onBlur={(eye, field, val) => handleAxisBlur(eye, field, val, (colProps as any).min, (colProps as any).max)}
                      aria-invalid={key === "cyl" && getPowerWarningMessage("L") ? true : undefined}
                    warningMessage={key === "cyl" ? getPowerWarningMessage("L") : null}
                      className={isEditing ? 'bg-white' : 'bg-accent/50'}
                    />
                  ) : key === "sph" ? (
                    <ToggleTextNumberInput
                      value={getFieldValue("L", key)}
                      onChange={(val) => handleChange("L", key, val)}
                      disabled={!isEditing}
                      textOptions={(colProps as any).textOptions}
                      textValueAliases={(colProps as any).textValueAliases}
                      textDisplayAliases={(colProps as any).displayAliases}
                      numericProps={{
                        step: (colProps as any).step,
                        min: (colProps as any).min,
                        max: (colProps as any).max,
                        showPlus: (colProps as any).showPlus,
                        suffix: (colProps as any).suffix,
                        "aria-invalid": getPowerWarningMessage("L") ? true : undefined,
                      warningMessage: getPowerWarningMessage("L"),
                        className: `h-8 text-xs ${isEditing ? 'bg-white' : 'bg-accent/50'} disabled:opacity-100 disabled:cursor-default`
                      }}
                    />
                  ) : type === "va" ? (
                    <VASelect
                      value={getFieldValue("L", key)}
                      onChange={(val) => handleChange("L", key, val)}
                      disabled={!isEditing}
                    />
                  ) : type === "j" ? (
                    <NVJSelect
                      value={getFieldValue("L", key)}
                      onChange={(val) => handleChange("L", key, val)}
                      disabled={!isEditing}
                    />
                  ) : lookupConfig?.lookupType ? (
                    <LookupSelect
                      disabled={!isEditing}
                      value={getFieldValue("L", key)}
                      onChange={(value) => handleChange("L", key, value)}
                      lookupType={lookupConfig.lookupType}
                      placeholder=""
                      className="text-xs bg-white [&_input]:h-8 [&_input]:text-xs"
                      center={true}
                    />
                  ) : (
                    <FastInput
                      {...colProps}
                      value={getFieldValue("L", key)}
                      onChange={val => handleChange("L", key, val)}
                      disabled={!isEditing}
                      suffix={colProps.suffix}
                      className={`h-8 text-xs ${isEditing ? 'bg-white' : 'bg-accent/50'} disabled:opacity-100 disabled:cursor-default`}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

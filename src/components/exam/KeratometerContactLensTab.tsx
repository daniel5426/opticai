import React, { useState, useRef } from "react"
import { Card, CardContent } from "@/components/ui/card"
import { KeratometerContactLens } from "@/lib/db/schema-interface"
import { ChevronUp, ChevronDown } from "lucide-react"
import { EXAM_FIELDS } from "./data/exam-field-definitions"
import { FastInput, inputSyncManager } from "./shared/OptimizedInputs"
import { usePrescriptionLogic } from "./shared/usePrescriptionLogic"
import { CylTitle } from "./shared/CylTitle"
import { useAxisWarning } from "./shared/useAxisWarning"
import { AxisWarningInput } from "./shared/AxisWarningInput"
import { KERATOMETER_CONTACT_LENS_TAB_PATH, tabPathProps } from "./shared/examTabPaths"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useAppLocale } from "@/localization/use-app-locale"
import { convertKeratometerValue, deriveKeratometerAvgAndCyl, getKeratometerRange, getKeratometerStep, isKeratometerAvgMismatch, KeratometerUnit } from "@/utils/keratometer-utils"

interface KeratometerContactLensTabProps {
  keratometerContactLensData: KeratometerContactLens;
  onKeratometerContactLensChange: (field: keyof KeratometerContactLens, value: string) => void;
  isEditing: boolean;
  hideEyeLabels?: boolean;
  needsMiddleSpacer?: boolean;
}

export function KeratometerContactLensTab({
  keratometerContactLensData,
  onKeratometerContactLensChange,
  isEditing,
  hideEyeLabels = false,
  needsMiddleSpacer = false
}: KeratometerContactLensTabProps) {
  const { direction } = useAppLocale();
  const [hoveredEye, setHoveredEye] = useState<"R" | "L" | null>(null);
  const [unit, setUnit] = useState<KeratometerUnit>("mm")

  const { fieldWarnings, handleAxisChange, handleAxisBlur } = useAxisWarning(
    keratometerContactLensData,
    onKeratometerContactLensChange,
    isEditing
  );

  const dataRef = useRef(keratometerContactLensData);
  dataRef.current = keratometerContactLensData;

  const { handleManualTranspose } = usePrescriptionLogic(
    keratometerContactLensData,
    onKeratometerContactLensChange,
    isEditing
  );
  const radiusRange = getKeratometerRange(unit);

  const handleUnitChange = (newUnit: string) => {
    const nextUnit = newUnit as KeratometerUnit
    if (nextUnit === unit) return

    inputSyncManager.flush()
    const latestData = dataRef.current

    // Convert current values for rv and rh
    const fieldsToConvert = ["rh", "rv"]
    const eyes = ["r", "l"] as const

    eyes.forEach(eye => {
      const converted: Record<string, string> = {}
      fieldsToConvert.forEach(field => {
        const eyeField = `${eye}_${field}` as keyof KeratometerContactLens
        const val = latestData[eyeField]?.toString() || ""
        if (val) {
          converted[field] = convertKeratometerValue(val, nextUnit)
          onKeratometerContactLensChange(eyeField, converted[field])
        }
      })
      // AVG is in the reading's unit, so it follows the switch; CYL stays in diopters.
      const derived = deriveKeratometerAvgAndCyl(converted.rh, converted.rv, nextUnit)
      if (derived) onKeratometerContactLensChange(`${eye}_avg` as keyof KeratometerContactLens, derived.avg)
    })

    setUnit(nextUnit)
  }

  const columns = [
    {
      key: "rh",
      label: "RH",
      step: getKeratometerStep(unit),
      min: radiusRange.min,
      max: radiusRange.max
    },
    {
      key: "rv",
      label: "RV",
      step: getKeratometerStep(unit),
      min: radiusRange.min,
      max: radiusRange.max
    },
    { key: "avg", label: "AVG", step: "0.01" },
    { key: "cyl", label: "CYL", step: "0.01" },
    { key: "ax", ...EXAM_FIELDS.AXIS },
    { key: "ecc", label: "ECC", step: "0.01" },
  ];

  const getFieldValue = (eye: "R" | "L", field: string) => {
    const eyeField = `${eye.toLowerCase()}_${field}` as keyof KeratometerContactLens;
    return keratometerContactLensData[eyeField]?.toString() || "";
  };

  const isAvgWrong = (eye: "R" | "L") =>
    isKeratometerAvgMismatch(getFieldValue(eye, "rh"), getFieldValue(eye, "rv"), getFieldValue(eye, "avg"));

  const handleChange = (eye: "R" | "L", field: string, value: string) => {
    if (field === "cyl" || field === "ax") {
      handleAxisChange(eye, field, value);
    } else {
      const eyeField = `${eye.toLowerCase()}_${field}` as keyof KeratometerContactLens;
      onKeratometerContactLensChange(eyeField, value);
      // Keep the latest reading at hand: both readings can be flushed before the next render.
      dataRef.current = { ...dataRef.current, [eyeField]: value };
      if (field === "rh" || field === "rv") fillAvgAndCyl(eye);
    }
  };

  // AVG and CYL follow the two readings; they stay editable and are refilled when a reading changes.
  const fillAvgAndCyl = (eye: "R" | "L") => {
    const prefix = eye.toLowerCase();
    const rh = dataRef.current[`${prefix}_rh` as keyof KeratometerContactLens];
    const rv = dataRef.current[`${prefix}_rv` as keyof KeratometerContactLens];
    const derived = deriveKeratometerAvgAndCyl(rh as string | number | undefined, rv as string | number | undefined, unit);
    if (!derived) return;
    onKeratometerContactLensChange(`${prefix}_avg` as keyof KeratometerContactLens, derived.avg);
    onKeratometerContactLensChange(`${prefix}_cyl` as keyof KeratometerContactLens, derived.cyl);
  };

  const copyFromOtherEye = (fromEye: "R" | "L") => {
    inputSyncManager.flush();
    const latestData = dataRef.current;

    const toEye = fromEye === "R" ? "L" : "R";
    columns.forEach(({ key }) => {
      const getLatestVal = (e: "R" | "L", f: string) => {
        const eyeField = `${e.toLowerCase()}_${f}` as keyof KeratometerContactLens;
        return latestData[eyeField]?.toString() || "";
      };
      const value = getLatestVal(fromEye, key);
      onKeratometerContactLensChange(`${toEye.toLowerCase()}_${key}` as keyof KeratometerContactLens, value);
    });
  };

  return (
    <Card className="w-full examcard pb-4 pt-3">
      <CardContent className="px-4" style={{ scrollbarWidth: 'none' }} {...tabPathProps(KERATOMETER_CONTACT_LENS_TAB_PATH)}>
        <div className="space-y-3">
          <div className="relative flex h-6 items-center justify-between">
            <div className="flex-1">
              <Tabs
                value={unit}
                onValueChange={handleUnitChange}
                className="w-fit"
                dir={direction}
              >
                <TabsList className="grid h-8 w-auto grid-cols-2">
                  <TabsTrigger
                    value="mm"
                    className="py-0.5"
                  >
                    mm
                  </TabsTrigger>
                  <TabsTrigger
                    value="D"
                    className="py-0.5"
                  >
                    D
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </div>

            <h3 className="font-medium text-muted-foreground absolute left-1/2 -translate-x-1/2">
              Keratometer Contact Lens
            </h3>

            <div className="flex-1" /> {/* Spacer for symmetry */}
          </div>

          <div dir="ltr" className={`exam-eye-grid grid ${hideEyeLabels ? 'grid-cols-[repeat(6,1fr)]' : 'grid-cols-[20px_repeat(6,1fr)]'} gap-2 items-center`}>
            {!hideEyeLabels && <div></div>}
            {columns.map(({ key, label }) => (
              <div key={key} className="h-4 flex items-center justify-center">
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
            {columns.map(({ key, step, min, max, ...colProps }) => {
              if (key === 'cyl' || key === 'ax') {
                return (
                  <AxisWarningInput
                    cylSignRule="measurement"
                    {...colProps}
                    step={step}
                    min={min}
                    max={max}
                    key={`r-${key}`}
                    data-tab-stop={`r-${key}`}
                    eye="R"
                    field={key as "cyl" | "ax"}
                    value={getFieldValue("R", key)}
                    missingAxis={fieldWarnings.R.missingAxis}
                    missingCyl={fieldWarnings.R.missingCyl}
                    isEditing={isEditing}
                    onValueChange={handleAxisChange}
                    onBlur={(eye, field, val) => handleAxisBlur(eye, field, val, (colProps as any).min, (colProps as any).max)}
                    className={isEditing ? 'bg-white' : 'bg-accent/50'}
                  />
                );
              }
              return (
                <FastInput
                  {...colProps}
                  key={`r-${key}`}
                  data-tab-stop={`r-${key}`}
                  type="number"
                  step={step}
                  min={min}
                  max={max}
                  value={getFieldValue("R", key)}
                  aria-invalid={key === "avg" && isAvgWrong("R") ? true : undefined}
                  onChange={(val) => handleChange("R", key, val)}
                  disabled={!isEditing}
                  suffix={(key === "rh" || key === "rv") ? unit : undefined}
                  className={`h-8 text-xs ${isEditing ? 'bg-white' : 'bg-accent/50'} disabled:opacity-100 disabled:cursor-default`}
                />
              );
            })}

            {needsMiddleSpacer && (
              <>
                {!hideEyeLabels && <div className="h-8" />}
                {columns.map(({ key }) => (
                  <div key={`spacer-${key}`} className="h-8" />
                ))}
              </>
            )}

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
            {columns.map(({ key, step, min, max, ...colProps }) => {
              if (key === 'cyl' || key === 'ax') {
                return (
                  <AxisWarningInput
                    cylSignRule="measurement"
                    {...colProps}
                    step={step}
                    min={min}
                    max={max}
                    key={`l-${key}`}
                    data-tab-stop={`l-${key}`}
                    eye="L"
                    field={key as "cyl" | "ax"}
                    value={getFieldValue("L", key)}
                    missingAxis={fieldWarnings.L.missingAxis}
                    missingCyl={fieldWarnings.L.missingCyl}
                    isEditing={isEditing}
                    onValueChange={handleAxisChange}
                    onBlur={(eye, field, val) => handleAxisBlur(eye, field, val, (colProps as any).min, (colProps as any).max)}
                    className={isEditing ? 'bg-white' : 'bg-accent/50'}
                  />
                );
              }
              return (
                <FastInput
                  {...colProps}
                  key={`l-${key}`}
                  data-tab-stop={`l-${key}`}
                  type="number"
                  step={step}
                  min={min}
                  max={max}
                  value={getFieldValue("L", key)}
                  aria-invalid={key === "avg" && isAvgWrong("L") ? true : undefined}
                  onChange={(val) => handleChange("L", key, val)}
                  disabled={!isEditing}
                  suffix={(key === "rh" || key === "rv") ? unit : undefined}
                  className={`h-8 text-xs ${isEditing ? 'bg-white' : 'bg-accent/50'} disabled:opacity-100 disabled:cursor-default`}
                />
              );
            })}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

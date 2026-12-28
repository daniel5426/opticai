import React, { useState, useRef } from "react"
import { Card, CardContent } from "@/components/ui/card"
import { ChevronUp, ChevronDown } from "lucide-react"
import { UncorrectedVAExam } from "@/lib/db/schema-interface"
import { VASelect } from "./shared/VASelect"
import { NVJSelect } from "./shared/NVJSelect"
import { FastInput, inputSyncManager } from "./shared/OptimizedInputs"
import { EXAM_FIELDS } from "./data/exam-field-definitions"

interface UncorrectedVATabProps {
  uncorrectedVaData: UncorrectedVAExam
  onUncorrectedVaChange: (field: keyof UncorrectedVAExam, value: string) => void
  isEditing: boolean
  hideEyeLabels?: boolean
  needsMiddleSpacer?: boolean
}

export function UncorrectedVATab({
  uncorrectedVaData,
  onUncorrectedVaChange,
  isEditing,
  hideEyeLabels = false,
  needsMiddleSpacer = false
}: UncorrectedVATabProps) {
  const [hoveredEye, setHoveredEye] = useState<"R" | "L" | null>(null)

  const dataRef = useRef(uncorrectedVaData);
  dataRef.current = uncorrectedVaData;

  const columns = [
    { key: "fv", ...EXAM_FIELDS.FV },
    { key: "iv", ...EXAM_FIELDS.IV },
    { key: "nv_j", ...EXAM_FIELDS.NV_J }
  ]

  const getFieldValue = (eye: "R" | "L", field: string) => {
    const eyeField = `${eye.toLowerCase()}_${field}` as keyof UncorrectedVAExam
    return uncorrectedVaData[eyeField]?.toString() || ""
  }

  const handleChange = (eye: "R" | "L", field: string, value: string) => {
    const eyeField = `${eye.toLowerCase()}_${field}` as keyof UncorrectedVAExam
    onUncorrectedVaChange(eyeField, value)
  }

  const copyFromOtherEye = (fromEye: "R" | "L") => {
    inputSyncManager.flush();
    const latestData = dataRef.current;

    const toEye = fromEye === "R" ? "L" : "R"
    columns.forEach(({ key }) => {
      const fromField = `${fromEye.toLowerCase()}_${key}` as keyof UncorrectedVAExam
      const toField = `${toEye.toLowerCase()}_${key}` as keyof UncorrectedVAExam
      const value = latestData[fromField]?.toString() || ""
      onUncorrectedVaChange(toField, value)
    })
  }

  return (
    <Card className="w-full examcard  pb-4 pt-3">
      <CardContent className="px-4" style={{ scrollbarWidth: 'none' }}>
        <div className="space-y-3">
          <div className="text-center">
            <h3 className="font-medium text-muted-foreground">Uncorrected VA</h3>
          </div>

          <div className={`exam-eye-grid grid ${hideEyeLabels ? 'grid-cols-[repeat(3,minmax(0,5.25rem))]' : 'grid-cols-[20px_repeat(3,minmax(0,5.25rem))]'} justify-center gap-2 items-center`}>
            {!hideEyeLabels && <div></div>}
            {columns.map(({ key, label }) => (
              <div key={key} className="h-4 flex items-center justify-center">
                <span className="text-xs font-medium text-muted-foreground">{label}</span>
              </div>
            ))}

            {!hideEyeLabels && (
              <div className="flex items-center justify-center">
                <span
                  className="text-base font-medium cursor-pointer hover:bg-accent rounded-full px-2"
                  onMouseEnter={() => setHoveredEye("R")}
                  onMouseLeave={() => setHoveredEye(null)}
                  onClick={() => copyFromOtherEye("L")}
                >
                  {hoveredEye === "L" ? <ChevronDown size={16} /> : "R"}
                </span>
              </div>
            )}
            {columns.map(({ key, type, step }) => (
              type === "va" ? (
                <div key={`r-${key}`}>
                  <VASelect
                    value={getFieldValue("R", key)}
                    onChange={(value) => handleChange("R", key, value)}
                    disabled={!isEditing}
                  />
                </div>
              ) : type === "nvj" ? (
                <div key={`r-${key}`} className="">
                  <NVJSelect
                    value={getFieldValue("R", key)}
                    onChange={(value) => handleChange("R", key, value)}
                    disabled={!isEditing}
                  />
                </div>
              ) : (
                <FastInput
                  key={`r-${key}`}
                  type="number"
                  step={step}
                  value={getFieldValue("R", key)}
                  onChange={(val) => handleChange("R", key, val)}
                  disabled={!isEditing}
                  className={`h-8 pr-1 text-xs ${isEditing ? 'bg-white' : 'bg-accent/50'} disabled:opacity-100 disabled:cursor-default`}
                />
              )
            ))}

            {needsMiddleSpacer && (
              <>
                {!hideEyeLabels && <div className="h-8" />}
                {columns.map(({ key }) => (
                  <div key={`spacer-${key}`} className="h-8" />
                ))}
              </>
            )}

            {!hideEyeLabels && (
              <div className="flex items-center justify-center">
                <span
                  className="text-base font-medium cursor-pointer hover:bg-accent rounded-full px-2"
                  onMouseEnter={() => setHoveredEye("L")}
                  onMouseLeave={() => setHoveredEye(null)}
                  onClick={() => copyFromOtherEye("R")}
                >
                  {hoveredEye === "R" ? <ChevronUp size={16} /> : "L"}
                </span>
              </div>
            )}
            {columns.map(({ key, type, step }) => (
              type === "va" ? (
                <div key={`l-${key}`}>
                  <VASelect
                    value={getFieldValue("L", key)}
                    onChange={(value) => handleChange("L", key, value)}
                    disabled={!isEditing}
                  />
                </div>
              ) : type === "nvj" ? (
                <div key={`l-${key}`}>
                  <NVJSelect
                    value={getFieldValue("L", key)}
                    onChange={(value) => handleChange("L", key, value)}
                    disabled={!isEditing}
                  />
                </div>
              ) : (
                <FastInput
                  key={`l-${key}`}
                  type="number"
                  step={step}
                  value={getFieldValue("L", key)}
                  onChange={(val) => handleChange("L", key, val)}
                  disabled={!isEditing}
                  className={`h-8 pr-1 text-xs ${isEditing ? 'bg-white' : 'bg-accent/50'} disabled:opacity-100 disabled:cursor-default`}
                />
              )
            ))}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

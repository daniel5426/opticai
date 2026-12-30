import React, { memo, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { cn } from "@/utils/tailwind"
import { NV_J_VALUES } from "../data/exam-constants"
import { EXAM_FIELDS } from "../data/exam-field-definitions"
import { useQuickPick } from "@/lib/quick-pick-preference"
import { ClearValueButton } from "./ClearValueButton"
import { FastSelect } from "./OptimizedInputs"
import { WheelSelect } from "./WheelSelect"

interface NVJSelectProps {
  value: string
  onChange?: (value: string) => void
  disabled?: boolean
  className?: string
}

export const NVJSelect = memo(function NVJSelect({
  value,
  onChange,
  disabled = false,
  className = ""
}: NVJSelectProps) {
  const { t } = useTranslation()
  const quickPick = useQuickPick()
  // Local state for immediate UI feedback
  const [localValue, setLocalValue] = useState(value)
  useEffect(() => setLocalValue(value), [value])

  if (!quickPick) {
    return (
      <FastSelect
        value={value}
        onChange={onChange}
        disabled={disabled}
        options={NV_J_VALUES}
        allowImportedValue
        quickClear
        size="xs"
        triggerClassName={`h-8 text-xs w-full ${className}`}
        center={EXAM_FIELDS.J.center}
      />
    )
  }

  return (
    <div className="group/clear relative w-full min-w-0">
      <WheelSelect
        value={localValue}
        options={NV_J_VALUES}
        startValue="J1"
        typingPrefix="J"
        label={t("vaPicker.nearLabel")}
        disabled={disabled}
        compact
        onSelect={(next) => {
          setLocalValue(next)
          onChange?.(next)
        }}
        className={cn(
          "h-8 border border-transparent text-xs focus-visible:border-ring data-[state=open]:border-ring",
          disabled ? "!bg-accent/50 dark:!bg-accent/50" : "bg-field dark:bg-field",
          className,
        )}
      />
      {localValue && !disabled && (
        <ClearValueButton
          onClear={() => {
            setLocalValue("")
            onChange?.("")
          }}
        />
      )}
    </div>
  )
})

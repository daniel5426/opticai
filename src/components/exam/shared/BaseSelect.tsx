import React, { memo, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { cn } from "@/utils/tailwind"
import { BASE_VALUES } from "../data/exam-constants"
import { WheelSelect } from "./WheelSelect"

interface BaseSelectProps {
  value: string
  onChange?: (value: string) => void
  disabled?: boolean
  className?: string
  /** Shown while the field is empty. */
  placeholder?: string
  label?: string
}

/** Prism base direction: the same wheel as VA and J, with a row that clears the field. */
export const BaseSelect = memo(function BaseSelect({
  value,
  onChange,
  disabled = false,
  className = "",
  placeholder,
  label,
}: BaseSelectProps) {
  const { t } = useTranslation()
  // Local state for immediate UI feedback
  const [localValue, setLocalValue] = useState(value)
  useEffect(() => setLocalValue(value), [value])

  return (
    <WheelSelect
      value={localValue}
      options={BASE_VALUES}
      startValue="IN"
      label={label ?? t("vaPicker.baseLabel")}
      clearLabel={t("vaPicker.clear")}
      placeholder={placeholder}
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
  )
})

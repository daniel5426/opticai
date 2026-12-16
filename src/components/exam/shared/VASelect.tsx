import React, { useRef, useEffect, useState, memo, useCallback, useContext, useId } from "react"
import { UI_CONFIG } from "@/config/ui-config"
import { cn } from "@/utils/tailwind"
import { VA_METER_VALUES, VA_DECIMAL_VALUES, sortVAOptions } from "../data/exam-constants"
import { useUser } from "@/contexts/UserContext"
import { SettingsContext } from "@/contexts/SettingsContext"
import { ImportedClinicalContext } from '@/lib/imported-clinical-context'
import { useLookupData } from "@/hooks/useLookupData"
import { inputSyncManager } from "./OptimizedInputs"
import { flushSync } from 'react-dom'
import { useTranslation } from "react-i18next"
import { ChevronDownIcon } from "lucide-react"
import { VAWheelPicker, vaOptionId, type VAWheelOption } from "./VAWheelPicker"
import {
  focusClinicalNavSibling,
  isClinicalPrintableKey,
  isInClinicalNavScope,
} from "@/lib/clinical-input-navigation"

interface VASelectProps {
  value: string
  onChange?: (value: string) => void
  disabled?: boolean
  className?: string
}


const VA_CONVERSION_MAP: Record<string, string> = {
  // Meter to Decimal
  "6/190": "-0.3",
  "6/150": "-0.2",
  "6/120": "-0.1",
  "6/96": "0.0",
  "6/75": "0.1",
  "6/60": "0.2",
  "6/48": "0.3",
  "6/38": "0.4",
  "6/30": "0.5",
  "6/24": "0.6",
  "6/18": "0.7",
  "6/15": "0.8",
  "6/12": "0.9",
  "6/9": "1.0",
  "6/7.5": "1.1",
  "6/6": "1.2",
  "6/4.5": "1.3",
  "6/3": "1.5",
  // Decimal to Meter
  "-0.3": "6/190",
  "-0.2": "6/150",
  "-0.1": "6/120",
  "0.0": "6/96",
  "0.1": "6/75",
  "0.2": "6/60",
  "0.3": "6/48",
  "0.4": "6/38",
  "0.5": "6/30",
  "0.6": "6/24",
  "0.7": "6/18",
  "0.8": "6/15",
  "0.9": "6/12",
  "1.0": "6/9",
  "1.1": "6/7.5",
  "1.2": "6/6",
  "1.3": "6/4.5",
  "1.5": "6/3",
};

const MAX_LETTER_MODIFIER = 3
const VA_MODIFIER_REGEX = /([\+\-]\d+)$/
const VA_METER_REGEX = /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/

export function normalizeVATestDistance(value: unknown): number {
  const distance = typeof value === "number" ? value : Number(value)
  return Number.isInteger(distance) && distance >= 2 && distance <= 6 ? distance : 6
}

function splitVAModifier(value: string) {
  const modifierMatch = value.match(VA_MODIFIER_REGEX)
  const modifier = modifierMatch ? modifierMatch[1] : ""
  const base = modifier ? value.replace(modifier, "") : value
  return { base, modifier }
}

function parseMeterVA(value: string) {
  const match = value.match(VA_METER_REGEX)
  if (!match) return null

  const numerator = Number(match[1])
  const denominator = Number(match[2])
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || numerator <= 0 || denominator <= 0) {
    return null
  }

  return { numerator, denominator }
}

function isMeterVAValue(value: string) {
  return parseMeterVA(value) !== null
}

function formatVANumber(value: number): string {
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100
  return rounded.toFixed(2).replace(/\.?0+$/, "")
}

/**
 * Older SoftOptic imports could omit the `6/` prefix or use a lone sign for
 * one letter. Normalize these values before converting to the display scale.
 */
export function normalizeLegacyBareMeterVA(value: string): string {
  if (!value) return ""

  const loneSign = value.match(/[+-]$/)?.[0]
  const { base, modifier } = loneSign
    ? { base: value.slice(0, -1), modifier: `${loneSign}1` }
    : splitVAModifier(value)
  if (loneSign && isMeterVAValue(base)) return `${base}${modifier}`
  if (!/^\d+(?:\.\d+)?$/.test(base)) return value

  const denominator = Number(base)
  if (!Number.isFinite(denominator) || denominator > 190) {
    return value
  }

  const isInteger = !base.includes(".")
  if (isInteger && denominator < 1) {
    return value
  }
  if (!isInteger && denominator < 3) {
    return value
  }

  return `6/${formatVANumber(denominator)}${modifier}`
}

export function displayMeterVAForDistance(value: string, testDistance: number): string {
  if (!value) return ""

  const distance = normalizeVATestDistance(testDistance)
  const { base, modifier } = splitVAModifier(value)
  const parsed = parseMeterVA(base)
  if (!parsed) return value

  const displayDenominator = parsed.denominator * distance / parsed.numerator
  return `${distance}/${formatVANumber(displayDenominator)}${modifier}`
}

export function canonicalizeMeterVAForDistance(value: string): string {
  if (!value) return ""

  const { base, modifier } = splitVAModifier(value)
  const parsed = parseMeterVA(base)
  if (!parsed) return value

  const canonicalDenominator = parsed.denominator * 6 / parsed.numerator
  return `6/${formatVANumber(canonicalDenominator)}${modifier}`
}

export function buildMeterVAOptionsForDistance(canonicalOptions: readonly string[], testDistance: number) {
  const displayToCanonicalOption = new Map<string, string>()
  const options = sortVAOptions(canonicalOptions)
    .filter(isMeterVAValue)
    .map(option => {
      const displayOption = displayMeterVAForDistance(option, testDistance)
      displayToCanonicalOption.set(displayOption, option)
      return displayOption
    })

  return { options, displayToCanonicalOption }
}

export function convertVA(value: string, targetMode: "meter" | "decimal", testDistance = 6): string {
  if (!value) return "";
  const normalizedValue = normalizeLegacyBareMeterVA(value);
  const { base, modifier } = splitVAModifier(normalizedValue);
  const meterValue = parseMeterVA(base);

  if (targetMode === "meter" && meterValue) {
    return displayMeterVAForDistance(
      canonicalizeMeterVAForDistance(normalizedValue),
      testDistance,
    );
  }
  if (targetMode === "decimal" && !meterValue) return value;

  if (targetMode === "decimal") {
    if (VA_CONVERSION_MAP[base]) return VA_CONVERSION_MAP[base] + modifier;
    if (!meterValue) return value;
    return (meterValue.numerator / meterValue.denominator).toFixed(1) + modifier;
  } else {
    if (VA_CONVERSION_MAP[base]) return VA_CONVERSION_MAP[base] + modifier;
    const dec = parseFloat(base);
    if (isNaN(dec)) return value;
    const denom = (6 / dec).toFixed(1).replace(".0", "");
    return displayMeterVAForDistance(`6/${denom}${modifier}`, testDistance);
  }
}

export const VASelect = memo(function VASelect({
  value,
  onChange,
  disabled = false,
  className = ""
}: VASelectProps) {
  const { currentUser } = useUser()
  const literalVA = useContext(ImportedClinicalContext)?.literalVA === true
  const settingsContext = useContext(SettingsContext)
  const mode = (currentUser?.va_format as "meter" | "decimal") || "meter"
  const vaTestDistance = normalizeVATestDistance(settingsContext?.settings?.va_test_distance)

  const lookupType = mode === "meter" ? "vaMeter" : "vaDecimal"
  const { data: lookupData, loading: isLoadingLookup } = useLookupData(lookupType)

  const [modifier, setModifier] = useState("")
  const modifierRef = useRef("")

  const getComponents = useCallback((val: string) => {
    const translated = (literalVA ? val : convertVA(val, mode, vaTestDistance)) || ""
    const { base: baseStr, modifier: mod } = splitVAModifier(translated)
    return { baseStr, mod }
  }, [mode, vaTestDistance, literalVA])

  const { baseStr: currentBase, mod: currentMod } = getComponents(value)

  // Local state for immediate UI feedback
  const [localBase, setLocalBase] = useState(currentBase)
  const [open, setOpen] = useState(false)

  // Sync local state when external value changes
  useEffect(() => {
    setLocalBase(currentBase)
  }, [currentBase])

  const dynamicOptions = lookupData
    .map(item => item.name)
    .filter(option => mode !== "meter" || isMeterVAValue(option))
  const canonicalOptions: readonly string[] = dynamicOptions.length > 0
    ? dynamicOptions
    : (mode === "meter" ? VA_METER_VALUES : VA_DECIMAL_VALUES)
  const sortedCanonicalOptions = sortVAOptions(canonicalOptions)
  const meterOptions = mode === "meter"
    ? buildMeterVAOptionsForDistance(sortedCanonicalOptions, vaTestDistance)
    : null
  const options: readonly string[] = meterOptions?.options || sortedCanonicalOptions
  const displayToCanonicalOption = meterOptions?.displayToCanonicalOption
    
  const importedValue = localBase && !options.includes(localBase) ? localBase : null

  useEffect(() => {
    setModifier(currentMod)
    modifierRef.current = currentMod
  }, [currentMod])

  const handleValueChange = (newBase: string) => {
    if (disabled) return
    setLocalBase(newBase) // Update UI immediately
    const storedBase = !literalVA && mode === "meter"
      ? displayToCanonicalOption?.get(newBase) || canonicalizeMeterVAForDistance(newBase)
      : newBase
    const newVal = `${storedBase}${modifierRef.current}`
    if (onChange) {
      onChange(newVal)
    }
  }

  // Letters read beyond (+) or missed (−) on the line, one step per press.
  const stepModifier = (delta: 1 | -1) => (e: React.MouseEvent) => {
    e.preventDefault()
    if (disabled || !localBase) return

    const current = Number(modifierRef.current || 0) || 0
    const next = Math.max(-MAX_LETTER_MODIFIER, Math.min(MAX_LETTER_MODIFIER, current + delta))
    if (next === current) return
    const nextModifier = next === 0 ? "" : next > 0 ? `+${next}` : `${next}`

    setModifier(nextModifier)
    modifierRef.current = nextModifier

    if (onChange) {
      const storedBase = !literalVA && mode === "meter"
        ? displayToCanonicalOption?.get(localBase) || canonicalizeMeterVAForDistance(localBase)
        : localBase
      onChange(`${storedBase}${nextModifier}`)
    }
  }

  const { t } = useTranslation()
  const pickerId = `va-wheel-${useId().replace(/:/g, "")}`
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [highlight, setHighlight] = useState(0)
  const highlightRef = useRef(0)
  const typeaheadRef = useRef({ text: "", at: 0 })

  const pickerOptions: VAWheelOption[] = [
    ...(importedValue ? [{ value: importedValue, label: `${importedValue} (I)` }] : []),
    ...options.map(opt => ({ value: opt, label: opt })),
  ]
  const pickerOptionsRef = useRef(pickerOptions)
  pickerOptionsRef.current = pickerOptions
  const triggerLabel = importedValue ? `${importedValue} (I)` : localBase
  const isDisabled = disabled || isLoadingLookup

  const moveHighlight = useCallback((next: number) => {
    const clamped = Math.max(0, Math.min(pickerOptionsRef.current.length - 1, next))
    highlightRef.current = clamped
    setHighlight(clamped)
  }, [])

  const defaultIndex = () => {
    const list = pickerOptionsRef.current
    const current = list.findIndex(option => option.value === localBase)
    if (current >= 0) return current
    // Nothing chosen yet: start on normal vision, the most common result.
    const normal = mode === "meter"
      ? list.findIndex(option => (displayToCanonicalOption?.get(option.value) || option.value) === "6/6")
      : list.findIndex(option => option.value === "1.0")
    return normal >= 0 ? normal : Math.floor(list.length / 2)
  }

  const openPicker = () => {
    if (isDisabled || open || pickerOptionsRef.current.length === 0) return
    moveHighlight(defaultIndex())
    typeaheadRef.current = { text: "", at: 0 }
    setOpen(true)
  }

  const closePicker = useCallback(() => {
    setOpen(false)
  }, [])

  const commitIndex = useCallback((index: number) => {
    const option = pickerOptionsRef.current[index]
    setOpen(false)
    if (option && option.value !== localBase) handleValueChange(option.value)
  // handleValueChange reads the latest props on each render
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localBase, mode, literalVA, disabled, onChange])

  const dismissPicker = useCallback(() => {
    commitIndex(highlightRef.current)
  }, [commitIndex])

  const applyTypeahead = (key: string) => {
    const now = Date.now()
    const text = (now - typeaheadRef.current.at < 800 ? typeaheadRef.current.text : "") + key
    typeaheadRef.current = { text, at: now }
    const list = pickerOptionsRef.current
    const prefix = mode === "meter" && !literalVA ? `${vaTestDistance}/` : ""
    // Exact values win ("12" → 6/12, not 6/120), then the first prefix match.
    const candidates = [
      (value: string) => value === text || value === prefix + text,
      (value: string) => value.startsWith(text),
      (value: string) => value.startsWith(prefix + text),
    ]
    let match = -1
    for (const matches of candidates) {
      match = list.findIndex(option => matches(option.value))
      if (match >= 0) break
    }
    if (match >= 0) moveHighlight(match)
  }

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const inNav = isInClinicalNavScope(event.currentTarget)
    if (open) {
      const step = (delta: number) => {
        event.preventDefault()
        moveHighlight(highlightRef.current + delta)
      }
      switch (event.key) {
        case "ArrowDown": return step(1)
        case "ArrowUp": return step(-1)
        case "PageDown": return step(3)
        case "PageUp": return step(-3)
        case "Home": event.preventDefault(); return moveHighlight(0)
        case "End": event.preventDefault(); return moveHighlight(pickerOptionsRef.current.length - 1)
        case "Enter":
        case " ":
          event.preventDefault()
          return commitIndex(highlightRef.current)
        case "Escape":
          event.preventDefault()
          event.stopPropagation()
          return closePicker()
        case "Tab":
          return commitIndex(highlightRef.current)
        case "ArrowRight":
        case "ArrowLeft":
          if (!inNav) return
          event.preventDefault()
          commitIndex(highlightRef.current)
          focusClinicalNavSibling(event.currentTarget, event.key === "ArrowRight" ? "next" : "previous")
          return
      }
      if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault()
        applyTypeahead(event.key)
      }
      return
    }

    if (inNav) {
      if (event.key === "ArrowRight" || event.key === " ") {
        event.preventDefault()
        focusClinicalNavSibling(event.currentTarget, "next")
        return
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault()
        focusClinicalNavSibling(event.currentTarget, "previous")
        return
      }
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || (!inNav && event.key === " ")) {
      event.preventDefault()
      openPicker()
      return
    }
    if (isClinicalPrintableKey(event.nativeEvent) || (event.key.length === 1 && /[\d./]/.test(event.key))) {
      event.preventDefault()
      openPicker()
      applyTypeahead(event.key)
    }
  }

  return (
    <div
      ref={containerRef}
      data-slot="va-select"
      data-disabled={disabled ? "" : undefined}
      data-open={open ? "" : undefined}
      className={cn(
        "flex items-center w-full group h-8 border border-input rounded-md transition-shadow relative min-w-0",
        !disabled ? "!bg-card dark:!bg-card" : "!bg-accent/50 dark:!bg-accent/50",
        disabled && UI_CONFIG.noBorderOnDisabled ? "border-none" : "",
        "focus-within:border-ring focus-within:ring-ring/30 focus-within:ring-[1px] outline-none",
        "data-[open]:border-ring data-[open]:ring-ring/30 data-[open]:ring-[1px]",
        className
      )}
    >
      <div className="flex-1 flex items-center justify-center pr-5 relative min-w-0 h-full">
        <button
          ref={triggerRef}
          type="button"
          dir="ltr"
          role="combobox"
          aria-label={t("vaPicker.label")}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? pickerId : undefined}
          aria-activedescendant={open ? vaOptionId(pickerId, highlight) : undefined}
          disabled={isDisabled}
          data-slot="select-trigger"
          data-clinical-nav-item="true"
          data-clinical-nav-kind="select"
          className={cn(
            "relative flex h-full w-full min-w-0 items-center justify-center rounded-md border-none pl-5 pr-2 text-sm whitespace-nowrap tabular-nums",
            "!bg-transparent outline-none focus:outline-none disabled:cursor-default",
            !isDisabled && "cursor-pointer",
          )}
          onClick={() => (open ? commitIndex(highlightRef.current) : openPicker())}
          onKeyDown={handleTriggerKeyDown}
        >
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "pointer-events-none absolute top-1/2 left-1 size-3 -translate-y-1/2 text-muted-foreground opacity-50 transition-transform duration-150",
              open && "rotate-180",
            )}
          />
          <span className="truncate">{triggerLabel}</span>
          {modifier && triggerLabel && (
            <span data-slot="va-modifier-value" className="ms-0.5 text-[0.85em] font-semibold text-primary">
              {modifier}
            </span>
          )}
        </button>
        {open && containerRef.current && (
          <VAWheelPicker
            anchor={containerRef.current}
            id={pickerId}
            label={t("vaPicker.label")}
            options={pickerOptions}
            index={highlight}
            onIndexChange={moveHighlight}
            onCommit={(index) => {
              commitIndex(index)
              triggerRef.current?.focus()
            }}
            onDismiss={dismissPicker}
          />
        )}
      </div>

      <div
        data-slot="va-modifier"
        className={cn(
          "absolute right-0 top-0 flex h-full w-5 flex-col overflow-hidden rounded-r-md",
          disabled && "hidden",
        )}
      >
        {([1, -1] as const).map(delta => {
          const value = Number(modifier || 0) || 0
          const atLimit = delta > 0 ? value >= MAX_LETTER_MODIFIER : value <= -MAX_LETTER_MODIFIER
          return (
            <button
              key={delta}
              type="button"
              onClick={stepModifier(delta)}
              onMouseDown={(event) => event.preventDefault()}
              disabled={disabled || !localBase || atLimit}
              tabIndex={-1}
              aria-label={t(delta > 0 ? "vaPicker.addLetter" : "vaPicker.removeLetter")}
              title={t(delta > 0 ? "vaPicker.addLetter" : "vaPicker.removeLetter")}
              className={cn(
                "flex flex-1 items-center justify-center border-none text-[length:calc(0.75rem*var(--field-scale,1))] font-semibold leading-none transition-colors focus:outline-none",
                "text-muted-foreground/50 hover:bg-accent hover:text-foreground active:bg-primary/10 active:text-primary",
                "disabled:pointer-events-none disabled:opacity-30",
              )}
            >
              {delta > 0 ? "+" : "−"}
            </button>
          )
        })}
      </div>
    </div>
  )
})

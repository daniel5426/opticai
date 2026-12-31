import React, { useCallback, useId, useRef, useState } from "react"
import { ChevronDownIcon } from "lucide-react"
import { cn } from "@/utils/tailwind"
import {
  focusClinicalNavSibling,
  isClinicalPrintableKey,
  isInClinicalNavScope,
} from "@/lib/clinical-input-navigation"
import { VAWheelPicker, vaOptionId, type VAWheelOption } from "./VAWheelPicker"

interface WheelSelectProps {
  value: string
  options: readonly string[]
  onSelect: (value: string) => void
  /** Where the wheel starts while the field is empty; nothing is stored until the user chooses. */
  startValue: string
  /** Part of every option the user may skip when typing ("6/", "J"). */
  typingPrefix?: string
  label: string
  disabled?: boolean
  className?: string
  /** The box the wheel covers, when it is larger than the trigger itself. */
  anchorRef?: React.RefObject<HTMLElement | null>
  onOpenChange?: (open: boolean) => void
  /** Give a filled field's whole width to the value; the arrow shows only while empty. */
  compact?: boolean
  /** Adds a row that empties a filled field. */
  clearLabel?: string
  /** Shown in place of the value while the field is empty. */
  placeholder?: string
  /** Shown next to the value. */
  children?: React.ReactNode
}

/**
 * A select whose options open as a wheel over the field. Focus stays on the
 * trigger, so the clinical keyboard navigation works as for any other field.
 */
export function WheelSelect({
  value,
  options,
  onSelect,
  startValue,
  typingPrefix = "",
  label,
  disabled = false,
  className,
  anchorRef,
  onOpenChange,
  compact = false,
  clearLabel,
  placeholder,
  children,
}: WheelSelectProps) {
  const pickerId = `va-wheel-${useId().replace(/:/g, "")}`
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [open, setOpenState] = useState(false)
  const [highlight, setHighlight] = useState(0)
  const highlightRef = useRef(0)
  // Leaving the field stores the centred value only if the user moved to it.
  const movedRef = useRef(false)
  const typeaheadRef = useRef({ text: "", at: 0 })

  const importedValue = value && !options.includes(value) ? value : null
  const pickerOptions: VAWheelOption[] = [
    ...(clearLabel && value ? [{ value: "", label: clearLabel }] : []),
    ...(importedValue ? [{ value: importedValue, label: `${importedValue} (I)` }] : []),
    ...options.map(option => ({ value: option, label: option })),
  ]

  const setOpen = (next: boolean) => {
    setOpenState(next)
    onOpenChange?.(next)
  }

  const showIndex = (index: number) => {
    highlightRef.current = index
    setHighlight(index)
  }

  const lastIndex = pickerOptions.length - 1
  const moveHighlight = useCallback((index: number) => {
    const clamped = Math.max(0, Math.min(lastIndex, index))
    movedRef.current = true
    highlightRef.current = clamped
    setHighlight(clamped)
  }, [lastIndex])

  const openPicker = () => {
    if (disabled || open || pickerOptions.length === 0) return
    const current = pickerOptions.findIndex(option => option.value === (value || startValue))
    showIndex(current >= 0 ? current : Math.floor(pickerOptions.length / 2))
    movedRef.current = false
    typeaheadRef.current = { text: "", at: 0 }
    setOpen(true)
  }

  const commit = (index: number) => {
    const option = pickerOptions[index]
    setOpen(false)
    if (!disabled && option && option.value !== value) onSelect(option.value)
  }

  const leave = () => {
    if (movedRef.current) commit(highlightRef.current)
    else setOpen(false)
  }
  const leaveRef = useRef(leave)
  leaveRef.current = leave
  const handleDismiss = useCallback(() => leaveRef.current(), [])

  const clear = () => {
    setOpen(false)
    if (!disabled && value) onSelect("")
  }

  const applyTypeahead = (key: string) => {
    const now = Date.now()
    const text = ((now - typeaheadRef.current.at < 800 ? typeaheadRef.current.text : "") + key).toLowerCase()
    typeaheadRef.current = { text, at: now }
    const prefixed = typingPrefix.toLowerCase() + text
    // Exact values win ("12" → 6/12, not 6/120), then the first prefix match.
    const candidates = [
      (option: string) => option === text || option === prefixed,
      (option: string) => option.startsWith(text),
      (option: string) => option.startsWith(prefixed),
    ]
    for (const matches of candidates) {
      const match = pickerOptions.findIndex(option => matches(option.value.toLowerCase()))
      if (match >= 0) return moveHighlight(match)
    }
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const inNav = isInClinicalNavScope(event.currentTarget)
    if (event.key === "Delete") {
      event.preventDefault()
      return clear()
    }
    if (open) {
      const moveTo = (index: number) => {
        event.preventDefault()
        moveHighlight(index)
      }
      switch (event.key) {
        case "ArrowDown": return moveTo(highlightRef.current + 1)
        case "ArrowUp": return moveTo(highlightRef.current - 1)
        case "PageDown": return moveTo(highlightRef.current + 3)
        case "PageUp": return moveTo(highlightRef.current - 3)
        case "Home": return moveTo(0)
        case "End": return moveTo(lastIndex)
        case "Enter":
        case " ":
          event.preventDefault()
          return commit(highlightRef.current)
        case "Escape":
          event.preventDefault()
          event.stopPropagation()
          return setOpen(false)
        case "Tab":
          return leave()
        case "ArrowRight":
        case "ArrowLeft":
          if (!inNav) return
          event.preventDefault()
          leave()
          focusClinicalNavSibling(event.currentTarget, event.key === "ArrowRight" ? "next" : "previous")
          return
      }
      if (isClinicalPrintableKey(event.nativeEvent)) {
        event.preventDefault()
        applyTypeahead(event.key)
      }
      return
    }

    if (inNav && (event.key === "ArrowRight" || event.key === " " || event.key === "ArrowLeft")) {
      event.preventDefault()
      focusClinicalNavSibling(event.currentTarget, event.key === "ArrowLeft" ? "previous" : "next")
      return
    }
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
      event.preventDefault()
      openPicker()
      return
    }
    if (isClinicalPrintableKey(event.nativeEvent)) {
      event.preventDefault()
      openPicker()
      applyTypeahead(event.key)
    }
  }

  const showArrow = !compact || (!value && !placeholder)
  const anchor = anchorRef?.current ?? triggerRef.current
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        dir="ltr"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? pickerId : undefined}
        aria-activedescendant={open ? vaOptionId(pickerId, highlight) : undefined}
        disabled={disabled}
        data-slot="select-trigger"
        data-state={open ? "open" : "closed"}
        data-clinical-nav-item="true"
        data-clinical-nav-kind="select"
        className={cn(
          "relative flex h-full w-full min-w-0 items-center justify-center rounded-md text-sm whitespace-nowrap tabular-nums",
          "outline-none focus:outline-none disabled:cursor-default",
          showArrow ? "pl-5 pr-2" : "px-0.5",
          !disabled && "cursor-pointer",
          className,
        )}
        onClick={() => (open ? leave() : openPicker())}
        onKeyDown={handleKeyDown}
      >
        {showArrow && <ChevronDownIcon
          aria-hidden
          className={cn(
            "pointer-events-none absolute top-1/2 left-1 size-3 -translate-y-1/2 text-muted-foreground opacity-50 transition-transform duration-150",
            open && "rotate-180",
          )}
        />}
        <span className="truncate">{importedValue ? `${importedValue} (I)` : value}</span>
        {!value && placeholder && <span className="truncate text-muted-foreground">{placeholder}</span>}
        {children}
      </button>
      {open && anchor && (
        <VAWheelPicker
          anchor={anchor}
          id={pickerId}
          label={label}
          options={pickerOptions}
          index={highlight}
          onIndexChange={moveHighlight}
          onCommit={(index) => {
            commit(index)
            triggerRef.current?.focus()
          }}
          onDismiss={handleDismiss}
        />
      )}
    </>
  )
}

import React, { useCallback, useId, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { cn } from "@/utils/tailwind"
import { VA_METER_VALUES, sortVAOptions } from "../data/exam-constants"
import { VAWheelPicker } from "./VAWheelPicker"

const WHEEL_OPTIONS = sortVAOptions(VA_METER_VALUES).map(value => ({ value, label: value }))
const MODIFIER_REGEX = /([+-]\d*)$/

function splitModifier(text: string) {
  const trimmed = text.trim()
  const match = trimmed.match(MODIFIER_REGEX)
  return match && trimmed.length > match[1].length
    ? { base: trimmed.slice(0, -match[1].length), modifier: match[1] }
    : { base: trimmed, modifier: "" }
}

/** Type into the wrapped input as if the user had, so its own change handling runs. */
function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set
  setter?.call(input, value)
  input.dispatchEvent(new Event("input", { bubbles: true }))
}

interface VAWheelFieldProps {
  disabled?: boolean
  className?: string
  /** A free-text VA input; it keeps focus and typing while the wheel is open. */
  children: React.ReactElement
}

/**
 * Adds the VA wheel to a free-text acuity input (OptiTech cards): a click opens
 * the wheel over the field, typing goes straight into the field and closes it.
 */
export function VAWheelField({ disabled = false, className, children }: VAWheelFieldProps) {
  const { t } = useTranslation()
  const pickerId = `va-wheel-${useId().replace(/:/g, "")}`
  const anchorRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [highlight, setHighlight] = useState(0)
  const highlightRef = useRef(0)

  const input = () => anchorRef.current?.querySelector("input") ?? null

  const moveHighlight = useCallback((next: number) => {
    const clamped = Math.max(0, Math.min(WHEEL_OPTIONS.length - 1, next))
    highlightRef.current = clamped
    setHighlight(clamped)
  }, [])

  const openWheel = () => {
    if (disabled || open) return
    const { base } = splitModifier(input()?.value ?? "")
    const current = WHEEL_OPTIONS.findIndex(option => option.value === base || option.value === `6/${base}`)
    moveHighlight(current >= 0 ? current : WHEEL_OPTIONS.findIndex(option => option.value === "6/6"))
    setOpen(true)
  }

  const commit = useCallback((index: number) => {
    setOpen(false)
    const field = anchorRef.current?.querySelector("input")
    const option = WHEEL_OPTIONS[index]
    if (!field || !option) return
    const next = `${option.value}${splitModifier(field.value).modifier}`
    if (next !== field.value) setInputValue(field, next)
  }, [])

  const dismiss = useCallback(() => commit(highlightRef.current), [commit])

  const handleKeyDownCapture = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!open) {
      if (event.altKey && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        event.preventDefault()
        event.stopPropagation()
        openWheel()
      }
      return
    }
    const handled = () => {
      event.preventDefault()
      event.stopPropagation()
    }
    switch (event.key) {
      case "ArrowDown": handled(); return moveHighlight(highlightRef.current + 1)
      case "ArrowUp": handled(); return moveHighlight(highlightRef.current - 1)
      case "PageDown": handled(); return moveHighlight(highlightRef.current + 3)
      case "PageUp": handled(); return moveHighlight(highlightRef.current - 3)
      case "Enter": handled(); return commit(highlightRef.current)
      case "Escape": handled(); return setOpen(false)
      case "Tab": return commit(highlightRef.current)
      default:
        // Anything else is typing: hand the field back to the keyboard.
        setOpen(false)
    }
  }

  const field = input()
  return (
    <div
      ref={anchorRef}
      data-slot="va-wheel-field"
      data-open={open ? "" : undefined}
      className={cn("relative w-full min-w-0", className)}
      onClick={openWheel}
      onKeyDownCapture={handleKeyDownCapture}
    >
      {children}
      {open && anchorRef.current && (
        <VAWheelPicker
          anchor={anchorRef.current}
          id={pickerId}
          label={t("vaPicker.label")}
          options={WHEEL_OPTIONS}
          index={highlight}
          onIndexChange={moveHighlight}
          onCommit={(index) => {
            commit(index)
            field?.focus()
          }}
          onDismiss={dismiss}
        />
      )}
      {open && field && (
        <span className="sr-only" aria-live="polite">
          {WHEEL_OPTIONS[highlight]?.label}
        </span>
      )}
    </div>
  )
}

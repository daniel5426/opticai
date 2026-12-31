import React, { useCallback, useId, useLayoutEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { cn } from "@/utils/tailwind"
import { NV_J_VALUES, VA_METER_VALUES, VA_START_VALUE, sortVAOptions } from "../data/exam-constants"
import { useQuickPick } from "@/lib/quick-pick-preference"
import { ClearValueButton } from "./ClearValueButton"
import { VAWheelPicker } from "./VAWheelPicker"

const MODIFIER_REGEX = /([+-]\d*)$/

function splitModifier(text: string) {
  const trimmed = text.trim()
  const match = trimmed.match(MODIFIER_REGEX)
  return match && trimmed.length > match[1].length
    ? { base: trimmed.slice(0, -match[1].length), modifier: match[1] }
    : { base: trimmed, modifier: "" }
}

const toOptions = (values: readonly string[]) => values.map(value => ({ value, label: value }))

const WHEELS = {
  va: {
    label: "vaPicker.label",
    options: toOptions(sortVAOptions(VA_METER_VALUES)),
    start: VA_START_VALUE,
    find: (text: string) => {
      const { base } = splitModifier(text)
      return [base, `6/${base}`]
    },
    // The letters already noted stay with the new line.
    write: (option: string, previous: string) => `${option}${splitModifier(previous).modifier}`,
  },
  j: {
    label: "vaPicker.nearLabel",
    options: toOptions(NV_J_VALUES),
    start: "J1",
    find: (text: string) => {
      const value = text.trim().toUpperCase()
      return [value, `J${value}`]
    },
    // OptiTech may hold the bare number; keep the shape the cell already has.
    write: (option: string, previous: string) => /^\d/.test(previous.trim()) ? option.slice(1) : option,
  },
}

/** Type into the wrapped input as if the user had, so its own change handling runs. */
function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set
  setter?.call(input, value)
  input.dispatchEvent(new Event("input", { bubbles: true }))
}

interface VAWheelFieldProps {
  /** Distance acuity (default) or near vision (J). */
  kind?: keyof typeof WHEELS
  disabled?: boolean
  className?: string
  /** A free-text VA or J input; it keeps focus and typing while the wheel is open. */
  children: React.ReactElement
}

/**
 * Adds the wheel to a free-text VA or J input (OptiTech cards): a click opens
 * the wheel over the field, typing goes straight into the field and closes it.
 */
export function VAWheelField({ kind = "va", disabled = false, className, children }: VAWheelFieldProps) {
  const { t } = useTranslation()
  const quickPick = useQuickPick()
  const wheel = WHEELS[kind]
  const pickerId = `va-wheel-${useId().replace(/:/g, "")}`
  const anchorRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [highlight, setHighlight] = useState(0)
  const highlightRef = useRef(0)
  // Leaving the cell stores the centred value only if the user moved to it.
  const movedRef = useRef(false)

  const input = () => anchorRef.current?.querySelector("input") ?? null
  // The text lives in the wrapped input, which may be ahead of the saved value.
  const [filled, setFilled] = useState(false)
  const readFilled = () => setFilled(Boolean(input()?.value))
  useLayoutEffect(readFilled)

  const moveHighlight = useCallback((next: number) => {
    const clamped = Math.max(0, Math.min(wheel.options.length - 1, next))
    movedRef.current = true
    highlightRef.current = clamped
    setHighlight(clamped)
  }, [wheel])

  const openWheel = () => {
    if (disabled || open) return
    const wanted = wheel.find(input()?.value ?? "")
    const current = wheel.options.findIndex(option => wanted.includes(option.value))
    moveHighlight(current >= 0 ? current : wheel.options.findIndex(option => option.value === wheel.start))
    movedRef.current = false
    setOpen(true)
  }

  const commit = useCallback((index: number) => {
    setOpen(false)
    const field = anchorRef.current?.querySelector("input")
    const option = wheel.options[index]
    if (!field || !option) return
    const next = wheel.write(option.value, field.value)
    if (next !== field.value) setInputValue(field, next)
  }, [wheel])

  const leave = useCallback(() => {
    if (movedRef.current) commit(highlightRef.current)
    else setOpen(false)
  }, [commit])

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
      case "Tab": return leave()
      default:
        // Anything else is typing: hand the field back to the keyboard.
        setOpen(false)
    }
  }

  if (!quickPick) return children

  const field = input()
  return (
    <div
      ref={anchorRef}
      data-slot="va-wheel-field"
      data-open={open ? "" : undefined}
      className={cn("group/clear relative w-full min-w-0", className)}
      onInput={readFilled}
      onClick={openWheel}
      onKeyDownCapture={handleKeyDownCapture}
    >
      {children}
      {filled && !disabled && (
        <ClearValueButton
          onClear={() => {
            setOpen(false)
            const field = input()
            if (field) setInputValue(field, "")
          }}
        />
      )}
      {open && anchorRef.current && (
        <VAWheelPicker
          anchor={anchorRef.current}
          id={pickerId}
          label={t(wheel.label)}
          options={wheel.options}
          index={highlight}
          onIndexChange={moveHighlight}
          onCommit={(index) => {
            commit(index)
            field?.focus()
          }}
          onDismiss={leave}
        />
      )}
      {open && field && (
        <span className="sr-only" aria-live="polite">
          {wheel.options[highlight]?.label}
        </span>
      )}
    </div>
  )
}

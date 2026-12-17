import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { cn } from "@/utils/tailwind"

export interface VAWheelOption {
  value: string
  label: string
}

interface VAWheelPickerProps {
  /** The field the wheel is drawn over; its centre row sits exactly on it. */
  anchor: HTMLElement
  id: string
  label: string
  options: VAWheelOption[]
  /** Highlighted (centred) option. */
  index: number
  onIndexChange: (index: number) => void
  /** Choose an option and close. */
  onCommit: (index: number) => void
  /** Close after a press outside the wheel and the field. */
  onDismiss: () => void
}

const MAX_ROWS_EACH_SIDE = 3
const MIN_ROW_HEIGHT = 28
const MIN_WIDTH = 84
const WHEEL_TICK = 50
const WHEEL_IDLE_MS = 160
const MAX_FLICK_ROWS = 2
const FLICK_HOLD_MS = 80

export function vaOptionId(pickerId: string, index: number) {
  return `${pickerId}-opt-${index}`
}

function prefersReducedMotion() {
  return typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
}

function measure(anchor: HTMLElement) {
  const rect = anchor.getBoundingClientRect()
  const row = Math.max(MIN_ROW_HEIGHT, Math.round(rect.height))
  const viewportHeight = window.innerHeight || 800
  const above = Math.max(1, Math.min(MAX_ROWS_EACH_SIDE, Math.floor((rect.top - 4) / row)))
  const below = Math.max(1, Math.min(MAX_ROWS_EACH_SIDE, Math.floor((viewportHeight - rect.bottom - 4) / row)))
  const width = Math.max(MIN_WIDTH, Math.round(rect.width))
  return {
    row,
    above,
    below,
    width,
    // The wheel has a 1px border; its centre row lands exactly on the field.
    top: Math.round(rect.top + (rect.height - row) / 2) - above * row - 1,
    left: Math.round(rect.left + rect.width / 2 - width / 2),
  }
}

/**
 * A scroll-wheel style picker drawn over a VA field: the highlighted value sits
 * on the field, neighbours continue above and below and fade toward the edges.
 * Focus stays on the field's own trigger, which owns the keyboard.
 */
export function VAWheelPicker({
  anchor,
  id,
  label,
  options,
  index,
  onIndexChange,
  onCommit,
  onDismiss,
}: VAWheelPickerProps) {
  const [layout] = useState(() => measure(anchor))
  const { row, above, below, width, top, left } = layout
  const rootRef = useRef<HTMLDivElement>(null)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const rowRefs = useRef<(HTMLDivElement | null)[]>([])
  const reportedRef = useRef(index)
  const programmaticTargetRef = useRef<number | null>(null)
  const programmaticTimerRef = useRef<number | undefined>(undefined)
  const paintFrameRef = useRef<number | undefined>(undefined)
  const wheelAccRef = useRef(0)
  const wheelTimerRef = useRef<number | undefined>(undefined)
  const dragRef = useRef<{
    pointerId: number
    startY: number
    startScroll: number
    lastY: number
    lastT: number
    velocity: number
    moved: boolean
  } | null>(null)
  const suppressClickRef = useRef(false)
  const indexRef = useRef(index)
  indexRef.current = index
  const lastIndex = options.length - 1

  const paint = useCallback(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const scrollTop = scroller.scrollTop
    rowRefs.current.forEach((el, i) => {
      if (!el) return
      const distance = Math.min(Math.abs((i * row - scrollTop) / row), 3.5)
      el.style.transform = `scale(${1 - distance * 0.07})`
      el.style.opacity = String(1 - distance * 0.2)
      el.dataset.centered = distance < 0.5 ? "true" : "false"
    })
  }, [row])

  const schedulePaint = useCallback(() => {
    if (paintFrameRef.current !== undefined) return
    paintFrameRef.current = requestAnimationFrame(() => {
      paintFrameRef.current = undefined
      paint()
    })
  }, [paint])

  const scrollToIndex = useCallback((target: number, smooth = true) => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const topPx = target * row
    if (Math.abs(scroller.scrollTop - topPx) < 1) {
      programmaticTargetRef.current = null
      return
    }
    programmaticTargetRef.current = topPx
    window.clearTimeout(programmaticTimerRef.current)
    programmaticTimerRef.current = window.setTimeout(() => {
      programmaticTargetRef.current = null
    }, 700)
    const behavior: ScrollBehavior = smooth && !prefersReducedMotion() ? "smooth" : "auto"
    if (typeof scroller.scrollTo === "function") {
      scroller.scrollTo({ top: topPx, behavior })
    } else {
      scroller.scrollTop = topPx
    }
    schedulePaint()
  }, [row, schedulePaint])

  // Place the current value on the field before the first paint.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    scroller.scrollTop = indexRef.current * row
    paint()
  }, [row, paint])

  // Follow highlight changes from the keyboard, the wheel and typing.
  useEffect(() => {
    reportedRef.current = index
    const scroller = scrollerRef.current
    if (!scroller || dragRef.current) return
    if (Math.round(scroller.scrollTop / row) !== index || programmaticTargetRef.current !== null) {
      scrollToIndex(index)
    }
  }, [index, row, scrollToIndex])

  const handleScroll = () => {
    const scroller = scrollerRef.current
    if (!scroller) return
    schedulePaint()
    const target = programmaticTargetRef.current
    if (target !== null) {
      if (Math.abs(scroller.scrollTop - target) < 1) programmaticTargetRef.current = null
      return
    }
    const next = Math.max(0, Math.min(lastIndex, Math.round(scroller.scrollTop / row)))
    if (next !== reportedRef.current) {
      reportedRef.current = next
      onIndexChange(next)
    }
  }

  // Wheel and trackpad: one step per mouse-wheel notch, trackpads accumulate.
  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const unit = event.deltaMode === 1 ? row : event.deltaMode === 2 ? row * 4 : 1
      const delta = event.deltaY * unit
      if (!delta) return
      let steps = 0
      if (Math.abs(delta) >= WHEEL_TICK) {
        steps = Math.sign(delta)
        wheelAccRef.current = 0
      } else {
        wheelAccRef.current += delta
        const threshold = row * 0.85
        while (Math.abs(wheelAccRef.current) >= threshold) {
          const sign = Math.sign(wheelAccRef.current)
          steps += sign
          wheelAccRef.current -= sign * threshold
        }
      }
      window.clearTimeout(wheelTimerRef.current)
      wheelTimerRef.current = window.setTimeout(() => {
        wheelAccRef.current = 0
      }, WHEEL_IDLE_MS)
      if (!steps) return
      const next = Math.max(0, Math.min(lastIndex, reportedRef.current + steps))
      if (next !== reportedRef.current) {
        reportedRef.current = next
        onIndexChange(next)
      }
    }
    scroller.addEventListener("wheel", onWheel, { passive: false })
    return () => scroller.removeEventListener("wheel", onWheel)
  }, [row, lastIndex, onIndexChange])

  // Close on a press anywhere outside the wheel and its field.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (rootRef.current?.contains(target) || anchor.contains(target)) return
      onDismiss()
    }
    const onViewportChange = (event: Event) => {
      if (event.type === "scroll" && rootRef.current?.contains(event.target as Node)) return
      onDismiss()
    }
    document.addEventListener("pointerdown", onPointerDown, true)
    window.addEventListener("resize", onViewportChange)
    window.addEventListener("scroll", onViewportChange, true)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true)
      window.removeEventListener("resize", onViewportChange)
      window.removeEventListener("scroll", onViewportChange, true)
    }
  }, [anchor, onDismiss])

  useEffect(() => () => {
    window.clearTimeout(programmaticTimerRef.current)
    window.clearTimeout(wheelTimerRef.current)
    if (paintFrameRef.current !== undefined) cancelAnimationFrame(paintFrameRef.current)
  }, [])

  // Mouse drag (touch and pen use native scrolling with snap).
  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse" || event.button !== 0) return
    const scroller = scrollerRef.current
    if (!scroller) return
    programmaticTargetRef.current = null
    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startScroll: scroller.scrollTop,
      lastY: event.clientY,
      lastT: performance.now(),
      velocity: 0,
      moved: false,
    }
    suppressClickRef.current = false
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    const scroller = scrollerRef.current
    if (!drag || !scroller || event.pointerId !== drag.pointerId) return
    const dy = event.clientY - drag.startY
    if (!drag.moved && Math.abs(dy) > 3) {
      drag.moved = true
      scroller.dataset.dragging = "true"
      scroller.setPointerCapture?.(event.pointerId)
    }
    if (!drag.moved) return
    const now = performance.now()
    const dt = Math.max(1, now - drag.lastT)
    drag.velocity = 0.8 * ((event.clientY - drag.lastY) / dt) + 0.2 * drag.velocity
    drag.lastY = event.clientY
    drag.lastT = now
    const max = lastIndex * row
    scroller.scrollTop = Math.max(0, Math.min(max, drag.startScroll - dy))
  }

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    const scroller = scrollerRef.current
    if (!drag || !scroller || event.pointerId !== drag.pointerId) return
    dragRef.current = null
    if (!drag.moved) return
    suppressClickRef.current = true
    delete scroller.dataset.dragging
    scroller.releasePointerCapture?.(event.pointerId)
    // A quick flick carries on a little; a drag held still settles where it is.
    const flicked = performance.now() - drag.lastT < FLICK_HOLD_MS
    const carry = flicked ? Math.max(-MAX_FLICK_ROWS * row, Math.min(MAX_FLICK_ROWS * row, -drag.velocity * 160)) : 0
    const projected = scroller.scrollTop + carry
    const next = Math.max(0, Math.min(lastIndex, Math.round(projected / row)))
    reportedRef.current = next
    onIndexChange(next)
    scrollToIndex(next)
  }

  const handleRowClick = (rowIndex: number) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }
    onCommit(rowIndex)
  }

  const height = (above + 1 + below) * row
  const centerTop = above * row
  const fade = `linear-gradient(to bottom, rgba(0,0,0,0.12) 0px, #000 ${Math.max(0, centerTop - row * 0.4)}px, #000 ${centerTop + row * 1.4}px, rgba(0,0,0,0.12) ${height}px)`

  return createPortal(
    <div
      ref={rootRef}
      data-slot="va-wheel-picker"
      dir="ltr"
      className={cn(
        "fixed z-[1000] overflow-hidden rounded-xl border bg-popover text-popover-foreground",
        "shadow-[0_12px_32px_-8px_rgba(0,0,0,0.25),0_2px_6px_-2px_rgba(0,0,0,0.12)]",
        "animate-in fade-in-0 zoom-in-95 duration-150 ease-out motion-reduce:animate-none",
      )}
      style={{ top, left, width, height, transformOrigin: `50% ${centerTop + row / 2}px` }}
      onMouseDown={(event) => event.preventDefault()}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-1 rounded-md bg-accent ring-1 ring-ring/25"
        style={{ top: centerTop, height: row }}
      />
      <div
        ref={scrollerRef}
        id={id}
        role="listbox"
        aria-label={label}
        className={cn(
          "relative h-full overflow-y-auto overscroll-contain select-none",
          "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          "[scroll-snap-type:y_mandatory] data-[dragging=true]:[scroll-snap-type:none]",
          "cursor-grab data-[dragging=true]:cursor-grabbing touch-pan-y",
        )}
        style={{
          paddingTop: centerTop,
          paddingBottom: below * row,
          scrollPaddingTop: centerTop,
          maskImage: fade,
          WebkitMaskImage: fade,
        }}
        onScroll={handleScroll}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {options.map((option, i) => (
          <div
            key={`${option.value}-${i}`}
            ref={el => { rowRefs.current[i] = el }}
            id={vaOptionId(id, i)}
            role="option"
            aria-selected={i === index}
            data-centered={i === index ? "true" : "false"}
            className={cn(
              "flex items-center justify-center whitespace-nowrap tabular-nums [scroll-snap-align:start]",
              "text-[length:calc(0.875rem*var(--field-scale,1))] text-muted-foreground transition-colors duration-150",
              "data-[centered=true]:font-semibold data-[centered=true]:text-foreground",
              "hover:text-foreground will-change-transform",
            )}
            style={{ height: row }}
            onClick={() => handleRowClick(i)}
          >
            {option.label}
          </div>
        ))}
      </div>
    </div>,
    document.body,
  )
}

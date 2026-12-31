import React from "react"
import { XIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { cn } from "@/utils/tailwind"

/**
 * A small X over the edge of a filled choose-from-a-list field, shown while the field is
 * hovered or focused. Its parent needs `group/clear relative`.
 */
export function ClearValueButton({ onClear, className }: { onClear: () => void; className?: string }) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      data-slot="clear-value"
      tabIndex={-1}
      aria-label={t("vaPicker.clear")}
      title={t("vaPicker.clear")}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.stopPropagation()
        onClear()
      }}
      className={cn(
        "absolute left-0 top-0 z-10 flex h-full w-4 items-center justify-center rounded-l-md bg-inherit text-muted-foreground",
        "opacity-0 transition-opacity hover:text-foreground focus:outline-none",
        "group-hover/clear:opacity-100 group-focus-within/clear:opacity-100",
        className,
      )}
    >
      <XIcon aria-hidden className="size-3" />
    </button>
  )
}

/** Gives a list field the X, and empties it with the Delete key. */
export function ClearableField({
  filled,
  disabled = false,
  onClear,
  className,
  buttonClassName,
  children,
}: {
  filled: boolean
  disabled?: boolean
  onClear: () => void
  className?: string
  buttonClassName?: string
  children: React.ReactNode
}) {
  const canClear = filled && !disabled
  return (
    <div
      className={cn("group/clear relative w-full min-w-0", className)}
      onKeyDown={(event) => {
        if (event.key !== "Delete" || event.defaultPrevented || !canClear) return
        event.preventDefault()
        onClear()
      }}
    >
      {children}
      {canClear && <ClearValueButton onClear={onClear} className={buttonClassName} />}
    </div>
  )
}

/** Where the X stands in a field whose text starts at the edge: in the arrow's place, on the other side. */
export function arrowSide(direction: string) {
  return direction === "rtl" ? "w-6" : "left-auto right-0 w-6 rounded-l-none rounded-r-md"
}

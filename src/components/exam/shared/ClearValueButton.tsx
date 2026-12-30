import React from "react"
import { XIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { cn } from "@/utils/tailwind"

/**
 * A small X over the start of a filled VA or J field, shown while the field is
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

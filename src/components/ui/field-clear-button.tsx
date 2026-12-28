import React from "react"
import { XIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { cn } from "@/utils/tailwind"

/**
 * Layout of a pick-or-type field while its X shows. A wide field has the X beside the arrow; in a field narrower
 * than 10rem the X takes the arrow's place, since clicking the field opens the list too, so the text keeps its room.
 * Where an exam is shrunk to fit the screen, the X's click area grows back towards its full size if the field has room.
 */
export const clearableField = {
  container:
    "relative @container/field [--field-clear:max(1.5rem,min(1.5rem*var(--exam-card-stretch,1),15cqw))]",
  input: "pe-(--field-clear) @min-[10rem]/field:pe-[calc(var(--field-clear)+1.625rem)]",
  arrow: "hidden @min-[10rem]/field:inline-flex",
  clear: "end-0 w-(--field-clear) @min-[10rem]/field:end-7",
}

/**
 * Empties a pick-or-type field in one click. The cursor stays in the field, and Tab skips the button.
 * Render it only while the field has text and can be edited.
 */
export function FieldClearButton({
  fieldRef,
  onClear,
  label,
  className,
}: {
  fieldRef: React.RefObject<HTMLElement | null>
  onClear: () => void
  /** The field's name, for screen readers. */
  label?: string
  className?: string
}) {
  const { t } = useTranslation()
  const text = t("fieldClear")

  return (
    <button
      type="button"
      tabIndex={-1}
      data-slot="field-clear"
      aria-label={label ? `${text}: ${label}` : text}
      title={text}
      // Pressing a button takes the focus out of the field.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        // First, as focusing may start a search for the text the field still has.
        fieldRef.current?.focus()
        onClear()
      }}
      className={cn(
        "group/clear text-muted-foreground hover:text-foreground absolute inset-y-0 z-10 flex w-6 cursor-pointer items-center justify-center outline-none",
        className,
      )}
    >
      <span className="group-hover/clear:bg-foreground/10 flex size-4 items-center justify-center rounded-full transition-colors">
        <XIcon aria-hidden="true" className="size-3" />
      </span>
    </button>
  )
}

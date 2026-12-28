import React, { useState } from "react"
import { UI_CONFIG } from "@/config/ui-config"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  focusClinicalNavSibling,
  isClinicalPrintableKey,
  isInClinicalNavScope,
} from "@/lib/clinical-input-navigation"
import { cn } from "@/utils/tailwind"

interface VAListFieldProps {
  value: string
  options: readonly string[]
  modifier: string
  onValueChange: (value: string) => void
  disabled: boolean
  loading: boolean
  /** Changes with the display scale, so the list is rebuilt. */
  listKey: string
  className?: string
  /** The + and − buttons. */
  children?: React.ReactNode
}

/** VA as an ordinary list: how it looks while the wheel is off. */
export function VAListField({
  value,
  options,
  modifier,
  onValueChange,
  disabled,
  loading,
  listKey,
  className,
  children,
}: VAListFieldProps) {
  const [open, setOpen] = useState(false)
  const showLetters = Boolean(modifier && value)
  const importedValue = value && !options.includes(value) ? value : null

  return (
    <div
      data-slot="va-select"
      data-disabled={disabled ? "" : undefined}
      className={cn(
        "flex items-center w-full group h-8 border border-input rounded-md transition-shadow relative min-w-0",
        !disabled ? "!bg-card dark:!bg-card" : "!bg-accent/50 dark:!bg-accent/50",
        disabled && UI_CONFIG.noBorderOnDisabled ? "border-none" : "",
        "focus-within:border-ring focus-within:ring-ring/30 focus-within:ring-[1px] outline-none",
        className
      )}
    >
      <div className="flex-1 flex items-center justify-center pr-4 relative min-w-0 h-full">
        <Select
          key={listKey}
          value={value}
          onValueChange={onValueChange}
          disabled={disabled || loading}
          open={open}
          onOpenChange={(open) => {
            setOpen(open)
            const container = document.querySelector('[data-slot="va-select"]:hover') || 
                              document.activeElement?.closest('[data-slot="va-select"]');
            
            if (open && container) {
              container.classList.add('border-ring', 'ring-ring/1', 'ring-[1px]');
            } else if (!open) {
              const allContainers = document.querySelectorAll('[data-slot="va-select"]');
              allContainers.forEach(c => c.classList.remove('border-ring', 'ring-ring/1', 'ring-[1px]'));
              
              setTimeout(() => {
                if (document.activeElement instanceof HTMLElement && 
                    document.activeElement.getAttribute('data-slot') === 'select-trigger') {
                  document.activeElement.blur();
                }
              }, 0);
            }
          }}
        >
          <SelectTrigger dir="ltr"
            className={cn(
              "border-none focus:ring-0 focus:ring-offset-0 h-full w-full !bg-transparent data-[disabled]:!bg-transparent shadow-none",
              showLetters ? "px-0" : "pl-4 pr-0.5",
            )}
            // The letters need the arrow's room; the whole field opens the list.
            hideIcon={showLetters}
            size="sm"
            centered
            data-clinical-nav-item="true"
            data-clinical-nav-kind="select"
            onKeyDown={(event) => {
              if (!isInClinicalNavScope(event.currentTarget)) return
              if (event.key === "ArrowRight") {
                event.preventDefault()
                focusClinicalNavSibling(event.currentTarget, "next")
                return
              }
              if (event.key === "ArrowLeft") {
                event.preventDefault()
                focusClinicalNavSibling(event.currentTarget, "previous")
                return
              }
              if (event.key === " ") {
                event.preventDefault()
                focusClinicalNavSibling(event.currentTarget, "next")
                return
              }
              if (event.key === "ArrowDown" || event.key === "ArrowUp" || isClinicalPrintableKey(event.nativeEvent)) {
                setOpen(true)
              }
            }}
          >
            <SelectValue placeholder="" />
            {showLetters && (
              <span data-slot="va-modifier-value" className="-ms-1.5 shrink-0 text-[0.85em] font-semibold text-primary">
                {modifier}
              </span>
            )}
          </SelectTrigger>
          <SelectContent className="min-w-16 w-fit">
            {importedValue && (
              <SelectItem value={importedValue} dir="ltr" className="justify-center">
                {importedValue} (I)
              </SelectItem>
            )}
            {options.map((opt) => (
              <SelectItem key={opt} value={opt} dir="ltr" className="justify-center">
                {opt}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {children}
    </div>
  )
}

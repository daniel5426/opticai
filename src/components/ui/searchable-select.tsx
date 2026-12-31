import React, { useMemo, useRef, useState } from "react"
import { ChevronDownIcon, PlusIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { FieldClearButton, clearableField } from "@/components/ui/field-clear-button"
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useQuickPick } from "@/lib/quick-pick-preference"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  advanceClinicalNav,
  focusClinicalNavSibling,
  isClinicalPrintableKey,
  isInClinicalNavScope,
} from "@/lib/clinical-input-navigation"
import { useAppLocale } from "@/localization/use-app-locale"
import { cn } from "@/utils/tailwind"

export interface SearchableOption {
  value: string
  label: string
}

interface SearchableSelectProps {
  value: string
  options: readonly SearchableOption[]
  onValueChange: (value: string) => void
  placeholder?: string
  disabled?: boolean
  /** Offer a row that empties a filled field. */
  clearable?: boolean
  /** Show a stored value that is not in the list (imported data). Off for id values. */
  showUnknown?: boolean
  /** Shown instead of the list when there is nothing to choose from. */
  emptyContent?: React.ReactNode
  dir?: "rtl" | "ltr"
  id?: string
  className?: string
  center?: boolean
  /** Always search, whatever the branch's quick pick setting. */
  searchable?: boolean
  searchPlaceholder?: string
  /** The text of a row that adds what was typed, or nothing when it cannot be added. Needs `onCreate`. */
  createLabel?: (typed: string) => string | undefined
  onCreate?: (typed: string) => void
  "aria-label"?: string
  "aria-labelledby"?: string
}

const CLEAR_VALUE = "__clear__"
const CREATE_VALUE = "__create__"

/** Every typed word has to appear somewhere in the label. */
function matchesLabel(value: string, search: string, keywords?: string[]) {
  // The adding row always holds what is typed, while the list still knows it by its first letter.
  if (value === CREATE_VALUE) return 1
  const label = (keywords ?? []).join(" ").toLowerCase()
  return search.toLowerCase().split(/\s+/).every(word => label.includes(word)) ? 1 : 0
}

/**
 * A select for long lists. With quick pick on, opening it or typing on it
 * searches the options; with it off, it is an ordinary list unless `searchable`.
 */
export function SearchableSelect({
  value,
  options,
  onValueChange,
  placeholder,
  disabled = false,
  clearable = true,
  showUnknown = true,
  emptyContent,
  dir,
  id,
  className,
  center = false,
  searchable = false,
  searchPlaceholder,
  createLabel,
  onCreate,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledby,
}: SearchableSelectProps) {
  const { t } = useTranslation()
  const { direction } = useAppLocale()
  const quickPick = useQuickPick() || searchable
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")

  const choices = useMemo(() => {
    const unique = new Map(options.map(option => [option.value, option]))
    if (showUnknown && value && !unique.has(value)) unique.set(value, { value, label: value })
    return [...unique.values()]
  }, [options, showUnknown, value])
  const selected = choices.find(option => option.value === value)
  const typed = query.trim()
  const addLabel = typed && onCreate ? createLabel?.(typed) : undefined

  const changeOpen = (next: boolean, text = "") => {
    setQuery(text)
    setOpen(next)
  }

  const choose = (next: string) => {
    changeOpen(false)
    if (next !== value) onValueChange(next)
  }

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (open) return
    if (event.key === "Delete" && showClear) {
      event.preventDefault()
      choose("")
      return
    }
    if (isInClinicalNavScope(event.currentTarget) && ["ArrowRight", "ArrowLeft", " "].includes(event.key)) {
      event.preventDefault()
      if (event.key === " ") return void advanceClinicalNav(event.currentTarget)
      focusClinicalNavSibling(event.currentTarget, event.key === "ArrowLeft" ? "previous" : "next")
    } else if (["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) {
      event.preventDefault()
      changeOpen(true)
    } else if (event.key !== " " && isClinicalPrintableKey(event.nativeEvent)) {
      event.preventDefault()
      changeOpen(true, event.key)
    }
  }

  if (!quickPick) {
    return (
      <Select value={value} onValueChange={onValueChange} disabled={disabled} clearable={clearable} dir={dir ?? direction}>
        <SelectTrigger id={id} aria-label={ariaLabel} aria-labelledby={ariaLabelledby} centered={center} disabled={disabled} className={className}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {choices.length === 0 && emptyContent}
          {choices.map(option => (
            <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  }

  // A field that is always searched is a lookup to the user, so it gets the lookups' X; other lists keep the clear row only.
  const lookup = searchable && clearable
  const showClear = lookup && Boolean(selected) && !disabled

  const field = (
    <Popover open={open} onOpenChange={next => changeOpen(next)} modal>
      <PopoverTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          id={id}
          role="combobox"
          dir={dir ?? direction}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledby}
          aria-expanded={open}
          disabled={disabled}
          data-slot="select-trigger"
          data-clinical-nav-item="true"
          data-clinical-nav-kind="select"
          onKeyDown={handleTriggerKeyDown}
          className={cn(
            "relative m-0 flex h-9 w-full min-w-0 items-center gap-2 rounded-md border border-transparent py-2 text-sm whitespace-nowrap transition-[color] outline-none",
            "focus-visible:border-ring data-[state=open]:border-ring disabled:cursor-default disabled:opacity-100",
            center ? "justify-center pr-2 pl-5" : "justify-between px-3",
            showClear && clearableField.input,
            className,
            disabled ? "!bg-accent/50 dark:!bg-accent/50" : "bg-field dark:bg-field",
          )}
        >
          <span className={cn("truncate", !selected && "text-muted-foreground")}>
            {selected ? selected.label : placeholder}
          </span>
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "text-muted-foreground size-3 shrink-0 opacity-50",
              center && "absolute top-1/2 left-1 -translate-y-1/2",
              showClear && "absolute end-2 top-1/2 hidden -translate-y-1/2 @min-[10rem]/field:block",
            )}
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        dir={dir ?? direction}
        align="start"
        // While it closes, an open list still blocks the page: without this, a quick click on "Save" is lost.
        className="w-max max-w-80 min-w-[max(var(--radix-popover-trigger-width),12rem)] p-0 data-[state=closed]:hidden"
        // Typing a search must not reach the exam card's or the form's own keys.
        onKeyDown={event => event.stopPropagation()}
      >
        <Command filter={matchesLabel} defaultValue={value}>
          <CommandInput value={query} onValueChange={setQuery} placeholder={searchPlaceholder ?? t("search")} aria-label={searchPlaceholder ?? t("search")} />
          <CommandList className="max-h-[min(300px,calc(var(--radix-popover-content-available-height,100vh)-3rem))] p-1">
            {choices.length === 0 && emptyContent
              ? emptyContent
              : <CommandEmpty>{t("columnFilters.noOptions")}</CommandEmpty>}
            {clearable && value && !query && (
              <CommandItem value={CLEAR_VALUE} onSelect={() => choose("")} className="text-muted-foreground">
                {t("clear")}
              </CommandItem>
            )}
            {choices.map(option => (
              <CommandItem
                key={option.value}
                value={option.value}
                keywords={[option.label]}
                data-chosen={option.value === value || undefined}
                className="data-[chosen]:font-semibold"
                onSelect={() => choose(option.value)}
              >
                {option.label}
              </CommandItem>
            ))}
            {addLabel && (
              <CommandItem
                value={CREATE_VALUE}
                keywords={[typed]}
                className="text-primary"
                onSelect={() => {
                  changeOpen(false)
                  onCreate?.(typed)
                }}
              >
                <PlusIcon aria-hidden className="size-4" />
                {addLabel}
              </CommandItem>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )

  if (!lookup) return field

  return (
    <div dir={dir ?? direction} className={clearableField.container}>
      {field}
      {showClear && (
        <FieldClearButton fieldRef={triggerRef} onClear={() => choose("")} label={ariaLabel} className={clearableField.clear} />
      )}
    </div>
  )
}

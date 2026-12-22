import * as React from "react"
import { IdCard, Phone, User, X } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Input } from "@/components/ui/input"
import { canvasSurfaceClassName } from "@/components/ui/canvas-surface"
import { useAppLocale } from "@/localization/use-app-locale"
import { cn } from "@/utils/tailwind"
import type { ClientSearchFields as Fields, ClientSearchKey } from "@/lib/client-search-fields"

const FIELDS: { key: ClientSearchKey; label: string; icon: typeof User; numeric?: boolean; width: string }[] = [
  { key: "lastName", label: "clientSearch.lastName", icon: User, width: "sm:w-[140px]" },
  { key: "firstName", label: "clientSearch.firstName", icon: User, width: "sm:w-[124px]" },
  { key: "idNumber", label: "clientSearch.nationalId", icon: IdCard, numeric: true, width: "sm:w-[124px]" },
  { key: "phone", label: "clientSearch.phone", icon: Phone, numeric: true, width: "sm:w-[132px]" },
]

interface ClientSearchFieldsProps {
  values: Fields
  onChange: (key: ClientSearchKey, value: string) => void
  className?: string
  /** "row" lines the fields up from small screens on; "grid" keeps them 2×2 (dialogs, narrow panels). */
  layout?: "row" | "grid"
}

/** Last name, first name, ID number and phone as one compact toolbar group (2×2 on phones). */
export function ClientSearchFields({ values, onChange, className, layout = "row" }: ClientSearchFieldsProps) {
  const { t } = useTranslation()
  const { direction } = useAppLocale()
  const rtl = direction === "rtl"
  const inputs = React.useRef<Partial<Record<ClientSearchKey, HTMLInputElement | null>>>({})

  return (
    <div
      role="group"
      aria-label={t("clientSearch.groupLabel")}
      dir={direction}
      className={cn("grid w-full grid-cols-2 gap-2", layout === "row" && "sm:flex sm:w-auto sm:flex-nowrap sm:items-center", className)}
    >
      {FIELDS.map(({ key, label, icon: Icon, numeric, width }) => {
        const value = values[key]
        const clear = () => {
          onChange(key, "")
          inputs.current[key]?.focus()
        }
        return (
          <div key={key} className={cn("relative min-w-0", layout === "row" && width)}>
            <Icon
              aria-hidden="true"
              className="text-muted-foreground pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
            />
            <Input
              ref={(element) => { inputs.current[key] = element }}
              aria-label={t(label)}
              placeholder={t(label)}
              value={value}
              inputMode={numeric ? "tel" : undefined}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => onChange(key, event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && value) {
                  event.preventDefault()
                  event.stopPropagation()
                  clear()
                }
              }}
              data-canvas-surface=""
              // Digits stay left-to-right (so "054-71 23" does not reorder) but keep the page's alignment.
              className={cn(
                canvasSurfaceClassName,
                "h-9 text-sm",
                rtl ? "pr-8 text-right" : "pl-8 text-left",
                value && (rtl ? "pl-7" : "pr-7"),
              )}
              dir={numeric ? "ltr" : direction}
            />
            {value ? (
              <button
                type="button"
                // Tab goes straight to the next field; Esc clears from the keyboard.
                tabIndex={-1}
                aria-label={`${t("clear")} ${t(label)}`}
                onClick={clear}
                className="text-muted-foreground hover:text-foreground focus-visible:ring-ring absolute end-1.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

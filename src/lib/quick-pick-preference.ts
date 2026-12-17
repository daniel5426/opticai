import { useContext } from "react"
import { SettingsContext } from "@/contexts/SettingsContext"

/**
 * Whether VA, J and Base open as a wheel and long lists open with a search box.
 * A branch setting, off by default: every such field is then an ordinary list.
 */
export function useQuickPick() {
  return useContext(SettingsContext)?.settings?.quick_pick_enabled === true
}

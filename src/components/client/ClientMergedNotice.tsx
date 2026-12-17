import React from "react"
import { useTranslation } from "react-i18next"
import { GuardedRouterLink } from "@/components/GuardedRouterLink"

/** Shown above a form whose client was merged while it was open. What was typed stays until the user moves on. */
export function ClientMergedNotice({ clientId }: { clientId: number }) {
  const { t } = useTranslation()
  return (
    <div role="alert" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-amber-500/10 px-4 py-3 text-start text-sm text-amber-800 dark:text-amber-300">
      <span>{t("clientRecords.merged")}</span>
      <GuardedRouterLink
        to="/clients/$clientId"
        params={{ clientId: String(clientId) }}
        className="font-medium underline underline-offset-2"
      >
        {t("clientRecords.openMerged")}
      </GuardedRouterLink>
    </div>
  )
}

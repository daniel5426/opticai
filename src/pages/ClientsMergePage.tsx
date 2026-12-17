import React from "react"
import { SiteHeader } from "@/components/site-header"
import { Button } from "@/components/ui/button"
import { GuardedRouterLink } from "@/components/GuardedRouterLink"
import { DuplicateClientList } from "@/components/client/DuplicateClientList"
import { useUser } from "@/contexts/UserContext"
import { useAppLocale } from "@/localization/use-app-locale"
import { useTranslation } from "react-i18next"

/** Likely duplicate files in the company. Any other files can be picked and merged in the clients page. */
export default function ClientsMergePage() {
  const { currentClinic } = useUser()
  const { direction } = useAppLocale()
  const { t } = useTranslation()

  return (
    <>
      <SiteHeader title={t("clientRecords.merge.possible")} />
      <div className="flex h-full min-h-0 flex-1 flex-col p-4 lg:p-6" dir={direction}>
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <p className="text-muted-foreground text-sm">{t("clientRecords.merge.listHint")}</p>
          <Button asChild variant="outline">
            <GuardedRouterLink to="/clients">{t("clientRecords.merge.backToClients")}</GuardedRouterLink>
          </Button>
        </div>
        {currentClinic?.company_id ? <DuplicateClientList companyId={currentClinic.company_id} /> : null}
      </div>
    </>
  )
}

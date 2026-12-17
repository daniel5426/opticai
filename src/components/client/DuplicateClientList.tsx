import React from "react"
import { useInfiniteQuery } from "@tanstack/react-query"
import { GitMerge } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { DuplicateClientSummary } from "@/components/ClientWarningModal"
import { GuardedRouterLink } from "@/components/GuardedRouterLink"
import { LoadError } from "@/components/LoadError"
import { ClientMergeDialog } from "@/components/client/ClientMergeDialog"
import { apiClient } from "@/lib/api-client"
import { expectData } from "@/lib/api-error"
import type { Client } from "@/lib/db/schema-interface"

const PAGE_SIZE = 20

/** Files in the company that look like the same person. Staff review every group; nothing is merged from here by itself. */
export function DuplicateClientList({ companyId }: { companyId: number }) {
  const { t } = useTranslation()
  const [reviewed, setReviewed] = React.useState<Client[] | null>(null)
  const groups = useInfiniteQuery({
    queryKey: ["clients", "duplicate-groups", companyId],
    initialPageParam: 0,
    staleTime: 0,
    queryFn: async ({ pageParam }) => expectData(await apiClient.getClientDuplicateGroups(PAGE_SIZE, pageParam)),
    getNextPageParam: (page, pages) => page.has_more ? pages.length * PAGE_SIZE : undefined,
  })
  const items = groups.data?.pages.flatMap(page => page.items) ?? []

  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto" style={{ scrollbarWidth: "none" }}>
      <p className="text-muted-foreground text-sm">{t("clientRecords.merge.listHint")}</p>
      {groups.isPending ? (
        Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} className="h-24 w-full rounded-lg" />)
      ) : !groups.data ? (
        <LoadError onRetry={() => void groups.refetch()} />
      ) : items.length === 0 ? (
        <p className="text-muted-foreground py-10 text-center text-sm">{t("clientRecords.merge.noneFound")}</p>
      ) : (
        items.map(group => (
          <div key={group.clients.map(client => client.id).join("-")} className="bg-card flex flex-wrap items-center gap-3 rounded-lg p-3 text-sm">
            <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {group.clients.map(client => (
                <GuardedRouterLink key={client.id} to="/clients/$clientId" params={{ clientId: String(client.id) }} className="hover:bg-muted/60 min-w-0 rounded-md p-1">
                  <DuplicateClientSummary client={{ ...client, matched_on: group.matched_on }} />
                </GuardedRouterLink>
              ))}
            </div>
            <Button variant="outline" onClick={() => setReviewed(group.clients)} className="flex items-center gap-2">
              {t("clientRecords.merge.review")}
              <GitMerge className="h-4 w-4" />
            </Button>
          </div>
        ))
      )}
      {groups.isFetchNextPageError && <LoadError onRetry={() => void groups.fetchNextPage()} />}
      {groups.hasNextPage && !groups.isFetchNextPageError && (
        <div className="flex justify-center">
          <Button variant="outline" onClick={() => void groups.fetchNextPage()} disabled={groups.isFetchingNextPage}>{t("clientRecords.merge.more")}</Button>
        </div>
      )}
      {reviewed && (
        <ClientMergeDialog
          clients={reviewed}
          onClose={() => setReviewed(null)}
          onMerged={() => {
            setReviewed(null)
            void groups.refetch()
          }}
        />
      )}
    </div>
  )
}

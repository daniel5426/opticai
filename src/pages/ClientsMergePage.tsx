import React, { useCallback, useEffect, useState } from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { SiteHeader } from "@/components/site-header"
import { ClientsTable } from "@/components/clients-table"
import { LoadError } from "@/components/LoadError"
import { getPaginatedClients } from "@/lib/db/clients-db"
import { Client } from "@/lib/db/schema-interface"
import { Button } from "@/components/ui/button"
import { ArrowRight, GitMerge, Users } from "lucide-react"
import { useUser } from "@/contexts/UserContext"
import { ALL_FILTER_VALUE } from "@/lib/table-filters"
import { TABLE_SEARCH_DEBOUNCE_MS, buildTableSearch, useLatestTableSearchRequest } from "@/lib/list-page-search"
import { GuardedRouterLink } from "@/components/GuardedRouterLink"
import { parseSortSearch, sortToOrder, sortToSearch } from "@/lib/table-sorting"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ClientMergeDialog } from "@/components/client/ClientMergeDialog"
import { DuplicateClientList } from "@/components/client/DuplicateClientList"
import { deferPaginationTotal } from "@/lib/deferred-pagination"
import { useAppLocale } from "@/localization/use-app-locale"
import { useTranslation } from "react-i18next"

export default function ClientsMergePage() {
  const search = useSearch({ from: "/clients/merge" })
  const navigate = useNavigate()
  const { currentClinic } = useUser()
  const { direction } = useAppLocale()
  const { t } = useTranslation()
  const [view, setView] = useState<"duplicates" | "all">(search.q ? "all" : "duplicates")
  const clinicId = currentClinic?.id
  const [clients, setClients] = useState<Client[]>([])
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [pageSize] = useState(25)
  const [total, setTotal] = useState<number | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [searchInput, setSearchInput] = useState(search.q)
  const [selectedClients, setSelectedClients] = useState<Client[]>([])
  const [isConfirmOpen, setIsConfirmOpen] = useState(false)
  const { startSearchRequest, updateLatestSearch } = useLatestTableSearchRequest(searchInput)
  const activeSort = React.useMemo(() => parseSortSearch(search.sort, { key: "id", direction: "desc" }), [search.sort])

  useEffect(() => {
    updateLatestSearch(search.q)
    setSearchInput((current) => (current.trim() === search.q ? current : search.q))
  }, [search.q, updateLatestSearch])

  const buildSearchState = useCallback(
    (overrides?: Partial<{ q: string; page: number; gender: string; sort: string }>) =>
      buildTableSearch(
        {
          q: searchInput.trim(),
          page: search.page,
          gender: search.gender,
          sort: search.sort,
          ...overrides
        },
        { q: "", page: 1, gender: ALL_FILTER_VALUE, sort: "" }
      ),
    [search.gender, search.page, search.sort, searchInput]
  )

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      if (searchInput.trim() === search.q) return
      void navigate({
        to: "/clients/merge",
        search: buildSearchState({ q: searchInput.trim(), page: 1 })
      })
    }, TABLE_SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timeout)
  }, [buildSearchState, navigate, search.q, searchInput])

  const loadClients = useCallback(async () => {
    if (!clinicId) return
    const canCommit = startSearchRequest(search.q)
    try {
      setLoading(true)
      setTotal(null)
      const paginationOptions = {
        limit: pageSize,
        offset: (search.page - 1) * pageSize,
        order: sortToOrder(activeSort, "id_desc"),
        q: search.q || undefined,
        gender: search.gender !== ALL_FILTER_VALUE ? search.gender : undefined,
        includeTotal: false
      }
      const { items, hasMore: nextHasMore } = await getPaginatedClients(clinicId, paginationOptions)
      if (!canCommit()) return
      setClients(items)
      setLoadFailed(false)
      setHasMore(nextHasMore)
      deferPaginationTotal(
        () => getPaginatedClients(clinicId, { ...paginationOptions, countOnly: true }),
        canCommit,
        setTotal
      )
    } catch (error) {
      console.error("Error loading clients:", error)
      // Rows of an earlier search must not stand in for this one.
      if (canCommit()) {
        setClients([])
        setHasMore(false)
        setLoadFailed(true)
      }
    } finally {
      if (canCommit()) setLoading(false)
    }
  }, [activeSort, clinicId, pageSize, search.gender, search.page, search.q, startSearchRequest])

  useEffect(() => {
    if (!clinicId) {
      setClients([])
      setLoading(false)
      setTotal(null)
      setHasMore(false)
      return
    }
    if (view === "all") void loadClients()
  }, [clinicId, loadClients, view])

  const toggleClient = (client: Client) => {
    if (!client.id) return
    setSelectedClients((previous) => previous.some((item) => item.id === client.id)
      ? previous.filter((item) => item.id !== client.id)
      : [...previous, client])
  }

  return (
    <>
      <SiteHeader title="מיזוג לקוחות" />
      <div className="flex h-full min-h-0 flex-1 flex-col p-4 lg:p-6" dir={direction} style={{ scrollbarWidth: "none" }}>
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <Tabs value={view} onValueChange={(value) => setView(value as typeof view)}>
            <TabsList>
              <TabsTrigger value="duplicates" className="whitespace-nowrap">{t("clientRecords.merge.possible")}</TabsTrigger>
              <TabsTrigger value="all" className="whitespace-nowrap">{t("clientRecords.merge.allClients")}</TabsTrigger>
            </TabsList>
          </Tabs>
          {view === "duplicates" ? (
            <Button asChild variant="outline">
              <GuardedRouterLink to="/clients">לקוחות</GuardedRouterLink>
            </Button>
          ) : null}
        </div>
        {view === "duplicates" ? (currentClinic?.company_id ? <DuplicateClientList companyId={currentClinic.company_id} /> : null)
          : loadFailed && !loading ? <LoadError className="flex-1" onRetry={() => void loadClients()} /> : <ClientsTable
          data={clients}
          onClientDeleteFailed={loadClients}
          searchQuery={searchInput}
          onSearchChange={(value) => {
            updateLatestSearch(value)
            setSearchInput(value)
          }}
          serverFiltered={true}
          genderFilter={search.gender}
          onGenderFilterChange={(gender) =>
            void navigate({ to: "/clients/merge", search: buildSearchState({ gender, page: 1 }) })
          }
          hideNewButton
          loading={loading}
          fillHeight
          sort={activeSort}
          onSortChange={(sort) =>
            void navigate({ to: "/clients/merge", search: buildSearchState({ sort: sortToSearch(sort), page: 1 }) })
          }
          pagination={{
            page: search.page,
            pageSize,
            total,
            hasMore,
            setPage: (page) => void navigate({ to: "/clients/merge", search: buildSearchState({ page }) })
          }}
          toolbarActions={
            <>
              <Button asChild variant="outline" className="flex items-center gap-2">
                <GuardedRouterLink to="/clients">
                  <ArrowRight className="h-4 w-4" />
                  לקוחות
                </GuardedRouterLink>
              </Button>
              <Button asChild variant="outline" className="flex items-center gap-2">
                <GuardedRouterLink to="/clients/families">
                  <Users className="h-4 w-4" />
                  משפחות
                </GuardedRouterLink>
              </Button>
              <Button
                onClick={() => setIsConfirmOpen(true)}
                disabled={selectedClients.length < 2}
                className="flex items-center gap-2"
              >
                <GitMerge className="h-4 w-4" />
                מזג
              </Button>
            </>
          }
          mergeMode
          selectedMergeClientIds={selectedClients.map((client) => client.id).filter((id): id is number => Boolean(id))}
          selectedMergeClients={selectedClients}
          onToggleMergeClient={toggleClient}
        />}
      </div>
      {isConfirmOpen ? (
        <ClientMergeDialog
          clients={selectedClients}
          onClose={() => setIsConfirmOpen(false)}
          onMerged={() => {
            setIsConfirmOpen(false)
            setSelectedClients([])
            void loadClients()
          }}
        />
      ) : null}
    </>
  )
}

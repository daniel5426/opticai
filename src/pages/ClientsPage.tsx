import { affectsFamily } from "@/lib/record-changes";
import { TableExportProvider } from "@/components/table-export/context";
import { ClinicFilterDefault } from "@/components/column-filter"
import { useCompanyClinicFilter } from "@/hooks/client/useCompanyClinicFilter"
import React, { useEffect, useState } from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { SiteHeader } from "@/components/site-header"
import { ClientsTable } from "@/components/clients-table"
import { FamiliesTable } from "@/components/families-table"
import { FamilyManagementModal } from "@/components/FamilyManagementModal"
import { getPaginatedClients } from "@/lib/db/clients-db"
import { getPaginatedFamilies } from "@/lib/db/family-db"
import { Client, Family } from "@/lib/db/schema-interface"
import { Button } from "@/components/ui/button"
import { Users, PlusIcon, GitMerge, Loader2 } from "lucide-react"
import { useUser } from "@/contexts/UserContext"
import { TableFiltersBar } from "@/components/table-filters-bar"
import { ALL_FILTER_VALUE } from "@/lib/table-filters"
import { TABLE_SEARCH_DEBOUNCE_MS, buildTableSearch, useLatestTableSearchRequest } from "@/lib/list-page-search"
import { GuardedRouterLink } from "@/components/GuardedRouterLink"
import { parseSortSearch, sortToOrder, sortToSearch } from "@/lib/table-sorting"
import { parseColumnFilters, serializeColumnFilters } from "@/lib/column-filters"
import { CustomModal } from "@/components/ui/custom-modal"
import { apiClient } from "@/lib/api-client"
import { toast } from "sonner"
import { deferPaginationTotal } from "@/lib/deferred-pagination"
import { useAppLocale } from "@/localization/use-app-locale"
import { clientFullName } from "@/lib/client-name";
import { ClientSearchFields } from "@/components/client-search-fields"
import { EMPTY_CLIENT_SEARCH, clientSearchExportFields, clientSearchUrlValues, hasClientSearch, tableSearchKey, useClientSearchFields } from "@/lib/client-search-fields"

export default function ClientsPage() {
  const search = useSearch({ from: "/clients" })
  const navigate = useNavigate()
  const { currentClinic } = useUser()
  const { direction } = useAppLocale()
  const [clients, setClients] = useState<Client[]>([])
  const [families, setFamilies] = useState<Family[]>([])
  const [clientsLoading, setClientsLoading] = useState(true)
  const [familiesLoading, setFamiliesLoading] = useState(false)
  const [pageSize] = useState(25)
  const [clientsTotal, setClientsTotal] = useState<number | null>(null)
  const [clientsHasMore, setClientsHasMore] = useState(false)
  const [familiesTotal, setFamiliesTotal] = useState<number | null>(null)
  const [familiesHasMore, setFamiliesHasMore] = useState(false)
  const [selectedFamily, setSelectedFamily] = useState<Family | null>(null)
  const [isMergeMode, setIsMergeMode] = useState(false)
  const [selectedMergeClients, setSelectedMergeClients] = useState<Client[]>([])
  const [isMergeModalOpen, setIsMergeModalOpen] = useState(false)
  const [canonicalClientId, setCanonicalClientId] = useState<number | null>(null)
  const [isMergingClients, setIsMergingClients] = useState(false)
  const [isFamilyModalOpen, setIsFamilyModalOpen] = useState(false)
  const [editingFamily, setEditingFamily] = useState<Family | null>(null)
  const [searchInput, setSearchInput] = useState(search.q)
  const isFamilyMode = search.mode === "families"
  // Clients are searched by the dedicated fields; the free-text search is kept for families.
  const committedClientSearch = React.useMemo(
    () => ({ firstName: search.firstName ?? "", lastName: search.lastName ?? "", idNumber: search.idNumber ?? "", phone: search.phone ?? "" }),
    [search.firstName, search.lastName, search.idNumber, search.phone]
  )
  const clientSearch = useClientSearchFields(committedClientSearch, (fields) =>
    void navigate({ to: "/clients", search: buildSearchState({ ...clientSearchUrlValues(fields), page: 1 }) })
  )
  const activeQ = isFamilyMode ? search.q : ""
  const { startSearchRequest, updateLatestSearch } = useLatestTableSearchRequest(
    isFamilyMode ? tableSearchKey(searchInput, EMPTY_CLIENT_SEARCH) : tableSearchKey("", clientSearch.values)
  )
  const requestKey = tableSearchKey(activeQ, isFamilyMode ? EMPTY_CLIENT_SEARCH : committedClientSearch)
  const activeSort = React.useMemo(() => parseSortSearch(search.sort, { key: "id", direction: "desc" }), [search.sort])
  const columnFilters = React.useMemo(() => parseColumnFilters(search.filters), [search.filters])
  const clinicFilter = useCompanyClinicFilter(false, columnFilters.clinic)
  const clinicId = clinicFilter.clinicId
  const clinicNames = React.useMemo(
    () => Object.fromEntries(clinicFilter.clinics.map((clinic) => [clinic.id, clinic.name])),
    [clinicFilter.clinics]
  )

  useEffect(() => {
    setSearchInput((current) => (current.trim() === search.q ? current : search.q))
  }, [search.q])

  const handleSearchInputChange = (value: string) => {
    if (isFamilyMode) updateLatestSearch(tableSearchKey(value, EMPTY_CLIENT_SEARCH))
    setSearchInput(value)
  }

  const buildSearchState = (
    overrides?: Partial<{
      mode: string
      q: string
      page: number
      gender: string
      clinic: string
      sort: string
      filters: string
      firstName: string
      lastName: string
      idNumber: string
      phone: string
    }>
  ) =>
    buildTableSearch(
      {
        mode: search.mode,
        q: searchInput.trim(),
        ...committedClientSearch,
        page: search.page,
        gender: search.gender,
        clinic: search.clinic,
        sort: search.sort,
        filters: search.filters,
        ...overrides
      },
      {
        mode: "clients",
        q: "",
        page: 1,
        gender: ALL_FILTER_VALUE,
        clinic: "",
        sort: "",
        filters: ""
      }
    )

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      if (searchInput.trim() === search.q) return
      void navigate({
        to: "/clients",
        search: buildSearchState({ q: searchInput.trim(), page: 1 })
      })
    }, TABLE_SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timeout)
  }, [navigate, search.q, searchInput])

  const loadClients = async (background = false) => {
    if (!currentClinic) return
    const canCommit = startSearchRequest(requestKey)
    try {
      if (!background) setClientsLoading(true)
      setClientsTotal(null)
      const paginationOptions = {
        limit: pageSize,
        offset: (search.page - 1) * pageSize,
        order: sortToOrder(activeSort, "id_desc"),
        clientFields: committedClientSearch,
        gender: search.gender !== ALL_FILTER_VALUE ? search.gender : undefined,
        columnFilters: search.filters || undefined,
        includeTotal: false
      }
      const { items, hasMore } = await getPaginatedClients(clinicId, paginationOptions)
      if (!canCommit()) return
      setClients(items)
      setClientsHasMore(hasMore)
      deferPaginationTotal(
        () => getPaginatedClients(clinicId, { ...paginationOptions, countOnly: true }),
        canCommit,
        setClientsTotal
      )
    } catch (error) {
      console.error("Error loading clients:", error)
    } finally {
      if (canCommit()) setClientsLoading(false)
    }
  }

  const loadFamilies = async (background = false) => {
    if (!currentClinic) return
    const canCommit = startSearchRequest(requestKey)
    try {
      if (!background) setFamiliesLoading(true)
      setFamiliesTotal(null)
      const paginationOptions = {
        limit: pageSize,
        offset: (search.page - 1) * pageSize,
        order: sortToOrder(activeSort, "id_desc"),
        search: search.q || undefined,
        columnFilters: search.filters || undefined,
        includeTotal: false
      }
      const { items, hasMore } = await getPaginatedFamilies(clinicId, paginationOptions)
      if (!canCommit()) return
      setFamilies(items)
      setFamiliesHasMore(hasMore)
      deferPaginationTotal(
        () => getPaginatedFamilies(clinicId, { ...paginationOptions, countOnly: true }),
        canCommit,
        setFamiliesTotal
      )
    } catch (error) {
      console.error("Error loading families:", error)
    } finally {
      if (canCommit()) setFamiliesLoading(false)
    }
  }

  const loadData = async (background = false) => {
    if (isFamilyMode) {
      await loadFamilies(background)
    } else {
      await loadClients(background)
    }
  }

  useEffect(() => {
    if (!currentClinic) {
      setClients([])
      setFamilies([])
      setClientsLoading(false)
      setFamiliesLoading(false)
      return
    }
    void loadData()
  }, [activeSort, clinicFilter.companyId, currentClinic?.id, clinicId, pageSize, isFamilyMode, search.gender, search.page, search.q, search.filters, committedClientSearch, startSearchRequest])

  const handleClientDeleted = (clientId: number) => {
    setClients((previous) => previous.filter((client) => client.id !== clientId))
    if (!isFamilyMode && clients.length === 1 && search.page > 1) {
      void navigate({ to: "/clients", search: buildSearchState({ page: search.page - 1 }) })
      return
    }
    if (!isFamilyMode) {
      setClientsTotal((previous) => (previous === null ? null : Math.max(0, previous - 1)))
    }
  }

  const handleClientDeleteFailed = () => {
    void loadClients()
  }

  const setSelectedFamilyClients = (family: Family | null) => {
    if (!family?.id) {
      setClients([])
      setClientsTotal(0)
      setClientsHasMore(false)
      return
    }
    const members = families.find((item) => item.id === family.id)?.clients || []
    setClients(members)
    setClientsTotal(members.length)
    setClientsHasMore(false)
  }

  const handleFamilySelected = (family: Family | null) => {
    setSelectedFamily(family)
    if (isFamilyMode) setSelectedFamilyClients(family)
  }

  useEffect(() => {
    if (isFamilyMode) setSelectedFamilyClients(selectedFamily)
  }, [isFamilyMode, selectedFamily?.id, clinicId, families])

  const handleFamilyEdit = (family: Family) => {
    setEditingFamily(family)
    setIsFamilyModalOpen(true)
  }

  const handleFamilyDeleted = (familyId: number) => {
    setFamilies((previous) => previous.filter((family) => family.id !== familyId))
    if (selectedFamily?.id === familyId) setSelectedFamily(null)
    if (isFamilyMode && families.length === 1 && search.page > 1) {
      void navigate({ to: "/clients", search: buildSearchState({ page: search.page - 1 }) })
      return
    }
    if (isFamilyMode) {
      setFamiliesTotal((previous) => (previous === null ? null : Math.max(0, previous - 1)))
      return
    }
    void loadClients()
  }

  const handleFamilyDeleteFailed = () => {
    void loadFamilies()
  }

  const handleFamilyModalClose = () => {
    setIsFamilyModalOpen(false)
    setEditingFamily(null)
  }

  const handleFamilyChange = async () => {
    await loadData()
  }

  const handleCreateFamily = () => {
    setEditingFamily(null)
    setIsFamilyModalOpen(true)
  }

  const toggleFamilyMode = () => {
    setSelectedFamily(null)
    setIsMergeMode(false)
    setSelectedMergeClients([])
    void navigate({
      to: "/clients",
      search: buildSearchState({
        mode: isFamilyMode ? "clients" : "families",
        q: "",
        page: 1,
        gender: ALL_FILTER_VALUE,
        clinic: "",
        sort: "",
        filters: "",
        firstName: "",
        lastName: "",
        idNumber: "",
        phone: ""
      })
    })
  }


  const toggleMergeMode = () => {
    setIsMergeMode((previous) => {
      const next = !previous
      if (!next) {
        setSelectedMergeClients([])
        setCanonicalClientId(null)
      }
      return next
    })
  }

  const toggleMergeClient = (client: Client) => {
    if (!client.id) return
    setSelectedMergeClients((previous) => {
      const next = previous.some((item) => item.id === client.id)
        ? previous.filter((item) => item.id !== client.id)
        : [...previous, client]
      setCanonicalClientId((current) => (current && next.some((item) => item.id === current) ? current : next[0]?.id || null))
      return next
    })
  }

  const openMergeConfirm = () => {
    if (selectedMergeClients.length < 2) return
    setCanonicalClientId(selectedMergeClients[0].id || null)
    setIsMergeModalOpen(true)
  }

  const handleMergeConfirm = async () => {
    if (!canonicalClientId) return
    const duplicateIds = selectedMergeClients
      .map((client) => client.id)
      .filter((id): id is number => Boolean(id && id !== canonicalClientId))
    if (!duplicateIds.length) return
    try {
      setIsMergingClients(true)
      const response = await apiClient.mergeClients(canonicalClientId, duplicateIds)
      if (response.error) {
        toast.error(response.error)
        return
      }
      toast.success("הלקוחות מוזגו בהצלחה")
      setIsMergeModalOpen(false)
      setIsMergeMode(false)
      setSelectedMergeClients([])
      setCanonicalClientId(null)
      await loadClients()
    } catch (error) {
      console.error("Error merging clients:", error)
      toast.error("שגיאה במיזוג לקוחות")
    } finally {
      setIsMergingClients(false)
    }
  }

  useEffect(() => {
    const refresh = (event: Event) => { if (affectsFamily(event, "clients")) void loadData(true) }
    window.addEventListener("prysm:client-records-changed", refresh)
    return () => window.removeEventListener("prysm:client-records-changed", refresh)
  }, [loadData])

  return (
    <TableExportProvider value={isFamilyMode ? null : { table: "clients", clinicId: clinicFilter.clinicId, sort: sortToOrder(activeSort, "id_desc"), clientFields: clientSearchExportFields(committedClientSearch) }}>
    <ClinicFilterDefault clinicId={clinicFilter.currentClinicId}>
      <SiteHeader title="לקוחות" />
      <div className="flex h-full min-h-0 flex-1 flex-col p-4 lg:p-6" dir={direction} style={{ scrollbarWidth: "none" }}>
        <div className="@container/main flex min-h-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col">
            {isFamilyMode ? (
              <div className="flex min-h-0 flex-1 flex-col gap-2.5">
                <TableFiltersBar
                  searchValue={searchInput}
                  onSearchChange={handleSearchInputChange}
                  searchPlaceholder="חיפוש משפחות…"
                  actions={
                    <>
                      <Button onClick={handleCreateFamily} className="flex items-center gap-2">
                        <PlusIcon className="h-4 w-4" />
                        משפחה חדשה
                      </Button>
                      <Button variant="default" onClick={toggleFamilyMode} className="flex items-center gap-2" title="מצב רגיל">
                        <Users className="h-4 w-4" />
                      </Button>
                    </>
                  }
                />
                <div className="grid min-h-0 flex-1 grid-cols-1 gap-6 lg:grid-cols-2">
                  <div className="flex min-h-0 flex-col">
                    <FamiliesTable
                      data={families}
                      onFamilySelected={handleFamilySelected}
                      onFamilyEdit={handleFamilyEdit}
                      onFamilyDeleted={handleFamilyDeleted}
                      onFamilyDeleteFailed={handleFamilyDeleteFailed}
                      selectedFamilyId={selectedFamily?.id}
                      searchQuery={searchInput}
                      onSearchChange={handleSearchInputChange}
                      hideSearch
                      serverFiltered
                      columnFilters={columnFilters}
                      onColumnFiltersChange={(filters) =>
                        void navigate({ to: "/clients", search: buildSearchState({ filters: serializeColumnFilters(filters), page: 1 }) })
                      }
                      loading={familiesLoading}
                      fillHeight
                      sort={activeSort}
                      onSortChange={(sort) =>
                        void navigate({ to: "/clients", search: buildSearchState({ sort: sortToSearch(sort), page: 1 }) })
                      }
                      pagination={{
                        page: search.page,
                        pageSize,
                        total: familiesTotal,
                        hasMore: familiesHasMore,
                        setPage: (page) => void navigate({ to: "/clients", search: buildSearchState({ page }) })
                      }}
                    />
                  </div>
                  <div className="flex min-h-0 flex-col">
                    <ClientsTable
                      data={clients}
                      onClientDeleted={handleClientDeleted}
                      onClientDeleteFailed={handleClientDeleteFailed}
                      selectedFamilyId={selectedFamily?.id}
                      showFamilyColumn
                      hideSearch
                      hideNewButton
                      compactMode
                      fillHeight
                    />
                  </div>
                </div>
              </div>
            ) : (
              <ClientsTable
                data={clients}
                onClientDeleted={handleClientDeleted}
                onClientDeleteFailed={handleClientDeleteFailed}
                searchFields={<ClientSearchFields values={clientSearch.values} onChange={clientSearch.setField} />}
                searchFieldsActive={hasClientSearch(clientSearch.values)}
                onResetSearchFields={clientSearch.clear}
                serverFiltered
                columnFilters={columnFilters}
                onColumnFiltersChange={(filters) =>
                  void navigate({ to: "/clients", search: buildSearchState({ filters: serializeColumnFilters(filters), page: 1 }) })
                }
                genderFilter={search.gender}
                onGenderFilterChange={(gender) =>
                  void navigate({ to: "/clients", search: buildSearchState({ gender, page: 1 }) })
                }
                clinicNames={clinicNames}
                hideNewButton
                loading={clientsLoading}
                fillHeight
                sort={activeSort}
                onSortChange={(sort) =>
                  void navigate({ to: "/clients", search: buildSearchState({ sort: sortToSearch(sort), page: 1 }) })
                }
                pagination={{
                  page: search.page,
                  pageSize,
                  total: clientsTotal,
                  hasMore: clientsHasMore,
                  setPage: (page) => void navigate({ to: "/clients", search: buildSearchState({ page }) })
                }}
                toolbarActions={
                  <>
                    <Button asChild className="flex items-center gap-2">
                      <GuardedRouterLink to="/clients/new">
                        <PlusIcon className="h-4 w-4" />
                        לקוח חדש
                      </GuardedRouterLink>
                    </Button>
                    <Button variant="outline" onClick={toggleFamilyMode} className="flex items-center gap-2" title="מצב משפחות">
                      <Users className="h-4 w-4" />
                    </Button>
                    <Button
                      variant={isMergeMode ? "default" : "outline"}
                      onClick={toggleMergeMode}
                      className="flex items-center gap-2"
                      title="מצב מיזוג"
                    >
                      <GitMerge className="h-4 w-4" />
                    </Button>
                    {isMergeMode ? (
                      <Button onClick={openMergeConfirm} disabled={selectedMergeClients.length < 2} className="flex items-center gap-2">
                        <GitMerge className="h-4 w-4" />
                        מזג
                      </Button>
                    ) : null}
                  </>
                }
                mergeMode={isMergeMode}
                selectedMergeClientIds={selectedMergeClients.map((client) => client.id).filter((id): id is number => Boolean(id))}
                selectedMergeClients={selectedMergeClients}
                onToggleMergeClient={toggleMergeClient}
              />
            )}
          </div>
        </div>
      </div>

      <FamilyManagementModal
        isOpen={isFamilyModalOpen}
        onClose={handleFamilyModalClose}
        family={editingFamily}
        onFamilyChange={handleFamilyChange}
      />

      <CustomModal
        isOpen={isMergeModalOpen}
        onClose={() => setIsMergeModalOpen(false)}
        title="מיזוג לקוחות"
        onConfirm={handleMergeConfirm}
        confirmText="מזג לקוחות"
        cancelText="ביטול"
        isLoading={isMergingClients}
        width="max-w-2xl"
      >
        <div className="space-y-3 text-sm" dir={direction}>
          <p className="text-muted-foreground">
            הלקוח הראשי ישמור את פרטי הפרופיל שלו. כל התורים, הבדיקות, ההזמנות, ההפניות, הקבצים והרשומות יעברו אליו.
          </p>
          <div className="rounded-md border">
            {selectedMergeClients.map((client) => (
              <label
                key={client.id}
                className="hover:bg-muted/60 flex cursor-pointer items-center justify-between border-b p-3 last:border-b-0"
              >
                <div>
                  <div className="font-medium">
                    {clientFullName(client) || `לקוח ${client.id}`}
                  </div>
                  <div className="text-muted-foreground text-xs">
                    {[client.id ? `#${client.id}` : null, client.national_id, client.phone_mobile].filter(Boolean).join(" · ")}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground text-xs">ראשי</span>
                  <input
                    type="radio"
                    name="canonical-client"
                    checked={canonicalClientId === client.id}
                    onChange={() => setCanonicalClientId(client.id || null)}
                  />
                </div>
              </label>
            ))}
          </div>
          {isMergingClients ? (
            <div className="text-muted-foreground flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              ממזג לקוחות...
            </div>
          ) : null}
        </div>
      </CustomModal>
    </ClinicFilterDefault>
    </TableExportProvider>
  )
}

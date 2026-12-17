import { affectsFamily } from "@/lib/record-changes";
import { ClientSearchFields } from "@/components/client-search-fields"
import { clientSearchExportFields, clientSearchUrlValues, hasClientSearch, tableSearchKey, useClientSearchFields } from "@/lib/client-search-fields"
import { TableExportProvider } from "@/components/table-export/context";
import { ClinicFilterDefault } from "@/components/column-filter"
import { useCompanyClinicFilter } from "@/hooks/client/useCompanyClinicFilter"
import React, { useState, useEffect } from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { SiteHeader } from "@/components/site-header"
import { getPaginatedReferrals } from "@/lib/db/referral-db"
import { Referral } from "@/lib/db/schema-interface"
import { LoadError } from "@/components/LoadError"
import { ReferralTable } from "@/components/referral-table"
import { useUser } from "@/contexts/UserContext"
import { ALL_FILTER_VALUE } from "@/lib/table-filters"
import { TABLE_SEARCH_DEBOUNCE_MS, buildTableSearch, useLatestTableSearchRequest } from "@/lib/list-page-search"
import { parseSortSearch, sortToOrder, sortToSearch } from "@/lib/table-sorting"
import { deferPaginationTotal } from "@/lib/deferred-pagination"
import { parseColumnFilters, serializeColumnFilters } from "@/lib/column-filters"

export default function AllReferralsPage() {
  const { currentClinic } = useUser()
  const search = useSearch({ from: "/referrals" })
  const navigate = useNavigate()
  const [referrals, setReferrals] = useState<Referral[]>([])
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [pageSize] = useState(25)
  const [total, setTotal] = useState<number | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [searchInput, setSearchInput] = useState(search.q)
  const committedClientSearch = React.useMemo(
    () => ({ firstName: search.firstName ?? "", lastName: search.lastName ?? "", idNumber: search.idNumber ?? "", phone: search.phone ?? "" }),
    [search.firstName, search.lastName, search.idNumber, search.phone]
  )
  const clientSearch = useClientSearchFields(committedClientSearch, (fields) =>
    void navigate({ to: "/referrals", search: buildSearchState({ ...clientSearchUrlValues(fields), page: 1 }) })
  )
  const { startSearchRequest, updateLatestSearch } = useLatestTableSearchRequest(tableSearchKey(searchInput, clientSearch.values))
  const activeSort = React.useMemo(
    () => parseSortSearch(search.sort, { key: "date", direction: "desc" }),
    [search.sort]
  )
  const columnFilters = React.useMemo(() => parseColumnFilters(search.filters), [search.filters])
  const clinicFilter = useCompanyClinicFilter(false, columnFilters.clinic)

  useEffect(() => {
    updateLatestSearch(tableSearchKey(search.q, committedClientSearch))
    setSearchInput((current) => (current.trim() === search.q ? current : search.q))
  }, [search.q, committedClientSearch, updateLatestSearch])

  const handleSearchInputChange = (value: string) => {
    updateLatestSearch(tableSearchKey(value, clientSearch.values))
    setSearchInput(value)
  }

  const buildSearchState = (
    overrides?: Partial<{
      firstName: string
      lastName: string
      idNumber: string
      phone: string
      q: string
      page: number
      urgency: string
      referralType: string
      sort: string
      filters: string
    }>
  ) =>
    buildTableSearch(
      {
        q: searchInput.trim(),
        ...committedClientSearch,
        page: search.page,
        urgency: search.urgency,
        referralType: search.referralType,
        sort: search.sort,
        filters: search.filters,
        ...overrides
      },
      {
        q: "",
        page: 1,
        urgency: ALL_FILTER_VALUE,
        referralType: ALL_FILTER_VALUE,
        sort: "",
        filters: ""
      }
    )

  useEffect(() => {
    const t = setTimeout(() => {
      if (searchInput.trim() === search.q) return
      navigate({
        to: "/referrals",
        search: buildSearchState({ q: searchInput.trim(), page: 1 })
      })
    }, TABLE_SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [navigate, search.q, searchInput, committedClientSearch])

  const loadData = async (background = false) => {
    const canCommit = startSearchRequest(tableSearchKey(search.q, committedClientSearch))
    try {
      if (!background) setLoading(true)
      setTotal(null)
      const offset = (search.page - 1) * pageSize
      const paginationOptions = {
        limit: pageSize,
        offset,
        order: sortToOrder(activeSort, "date_desc"),
        q: search.q || undefined,
        clientFields: committedClientSearch,
        urgencyLevel: search.urgency !== ALL_FILTER_VALUE ? search.urgency : undefined,
        referralType: search.referralType !== ALL_FILTER_VALUE ? search.referralType : undefined,
        columnFilters: search.filters || undefined,
        includeTotal: false
      }
      const { items, hasMore: nextHasMore } = await getPaginatedReferrals(clinicFilter.clinicId, paginationOptions)
      if (!canCommit()) return
      setReferrals(items)
      setLoadFailed(false)
      setHasMore(nextHasMore)
      deferPaginationTotal(
        () => getPaginatedReferrals(clinicFilter.clinicId, { ...paginationOptions, countOnly: true }),
        canCommit,
        setTotal
      )
    } catch (error) {
      console.error("Error loading data:", error)
      // Rows of an earlier search must not stand in for this one. A failed background refresh keeps what is shown.
      if (canCommit() && (!background || loading)) {
        setReferrals([])
        setHasMore(false)
        setLoadFailed(true)
      }
    } finally {
      if (canCommit()) {
        setLoading(false)
      }
    }
  }

  useEffect(() => {
    if (currentClinic) {
      loadData()
    }
  }, [
    activeSort,
    currentClinic,
    clinicFilter.clinicId,
    pageSize,
    search.page,
    search.q,
    committedClientSearch,
    search.referralType,
    search.urgency,
    search.filters,
    startSearchRequest
  ])

  const handleReferralDeleted = (deletedReferralId: number) => {
    setReferrals((prevReferrals) => prevReferrals.filter((referral) => referral.id !== deletedReferralId))
    // Move to previous page if we deleted the last item on the current page
    if (referrals.length === 1 && search.page > 1) {
      navigate({
        to: "/referrals",
        search: buildSearchState({ page: search.page - 1 })
      })
    } else {
      setTotal((prev) => (prev === null ? null : Math.max(0, prev - 1)))
    }
  }

  const handleReferralDeleteFailed = () => {
    loadData()
  }

  useEffect(() => {
    const refresh = (event: Event) => { if (affectsFamily(event, "referrals")) void loadData(true) }
    window.addEventListener("prysm:client-records-changed", refresh)
    return () => window.removeEventListener("prysm:client-records-changed", refresh)
  }, [loadData])

  return (
    <TableExportProvider value={{ table: "referrals", clinicId: clinicFilter.clinicId, sort: sortToOrder(activeSort, "date_desc"), clientFields: clientSearchExportFields(committedClientSearch) }}>
    <ClinicFilterDefault clinicId={clinicFilter.currentClinicId}>
      <SiteHeader title="הפניות" />
      <div className="flex h-full min-h-0 flex-1 flex-col p-4 lg:p-6" dir="rtl" style={{ scrollbarWidth: "none" }}>
        {loadFailed && !loading ? <LoadError className="flex-1" onRetry={() => void loadData()} /> : <ReferralTable
          referrals={referrals}
          onReferralDeleted={handleReferralDeleted}
          onReferralDeleteFailed={handleReferralDeleteFailed}
          clientId={0}
          loading={loading}
          fillHeight
          searchQuery={searchInput}
          onSearchChange={handleSearchInputChange}
          searchFields={<ClientSearchFields values={clientSearch.values} onChange={clientSearch.setField} />}
          searchFieldsActive={hasClientSearch(clientSearch.values)}
          onResetSearchFields={clientSearch.clear}
          serverFiltered={true}
          urgencyFilter={search.urgency}
          onUrgencyFilterChange={(value) =>
            navigate({
              to: "/referrals",
              search: buildSearchState({ urgency: value, page: 1 })
            })
          }
          referralTypeFilter={search.referralType}
          onReferralTypeFilterChange={(value) =>
            navigate({
              to: "/referrals",
              search: buildSearchState({ referralType: value, page: 1 })
            })
          }
          columnFilters={columnFilters}
          onColumnFiltersChange={(filters) =>
            navigate({
              to: "/referrals",
              search: buildSearchState({ filters: serializeColumnFilters(filters), page: 1 })
            })
          }
          sort={activeSort}
          onSortChange={(sort) =>
            navigate({
              to: "/referrals",
              search: buildSearchState({ sort: sortToSearch(sort), page: 1 })
            })
          }
          pagination={{
            page: search.page,
            pageSize,
            total,
            hasMore,
            setPage: (page) =>
              navigate({
                to: "/referrals",
                search: buildSearchState({ page })
              })
          }}
        />}
      </div>
    </ClinicFilterDefault>
    </TableExportProvider>
  )
}

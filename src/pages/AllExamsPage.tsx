import { affectsFamily } from "@/lib/record-changes";
import { ClientSearchFields } from "@/components/client-search-fields"
import { clientSearchExportFields, clientSearchUrlValues, hasClientSearch, tableSearchKey, useClientSearchFields } from "@/lib/client-search-fields"
import { TableExportProvider } from "@/components/table-export/context";
import { ClinicFilterDefault } from "@/components/column-filter"
import { useCompanyClinicFilter } from "@/hooks/client/useCompanyClinicFilter"
import React, { useState, useEffect, useCallback } from "react"
import { useQueries, useQueryClient } from "@tanstack/react-query"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { TableListPageContent } from "@/components/table-list-layout"
import { useTranslation } from "react-i18next"
import { SiteHeader } from "@/components/site-header"
import { getPaginatedEnrichedExams } from "@/lib/db/exams-db"
import { apiClient } from "@/lib/api-client"
import { OpticalExam } from "@/lib/db/schema-interface"
import { ExamsTable } from "@/components/exams-table"
import { ClientSelectModal } from "@/components/ClientSelectModal"
import { useUser } from "@/contexts/UserContext"
import { Button } from "@/components/ui/button"
import { ALL_FILTER_VALUE } from "@/lib/table-filters"
import { TABLE_SEARCH_DEBOUNCE_MS, buildTableSearch, useLatestTableSearchRequest } from "@/lib/list-page-search"
import { parseSortSearch, sortToOrder, sortToSearch } from "@/lib/table-sorting"
import { parseColumnFilters, serializeColumnFilters } from "@/lib/column-filters"
import { deferPaginationTotal } from "@/lib/deferred-pagination"

export default function AllExamsPage() {
  const { t } = useTranslation()
  const { currentClinic, currentUser } = useUser()
  const queryClient = useQueryClient()
  const search = useSearch({ from: "/exams" })
  const navigate = useNavigate()
  const [exams, setExams] = useState<any[]>([])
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
    void navigate({ to: "/exams", search: buildSearchState({ ...clientSearchUrlValues(fields), page: 1 }) })
  )
  const { startSearchRequest, updateLatestSearch } = useLatestTableSearchRequest(tableSearchKey(searchInput, clientSearch.values))
  const activeSort = React.useMemo(
    () => parseSortSearch(search.sort, { key: "exam_date", direction: "desc" }),
    [search.sort]
  )
  const columnFilters = React.useMemo(() => parseColumnFilters(search.filters), [search.filters])
  const branchFilter = columnFilters.clinic
  const clinicFilter = useCompanyClinicFilter(false, branchFilter)
  const testNameClinicIds = Array.isArray(branchFilter) && branchFilter.every(id => /^\d+$/.test(id))
    ? branchFilter.map(Number)
    : [clinicFilter.clinicId]
  const examTestNames = useQueries({
    queries: testNameClinicIds.map(clinicId => ({
      queryKey: ["exam-test-names", currentUser?.id, clinicFilter.companyId, clinicId],
      enabled: Boolean(clinicFilter.companyId),
      queryFn: async () => {
        const response = await apiClient.getExamTestNames("exam", clinicId)
        if (response.error) throw new Error(response.error)
        return response.data ?? []
      },
    })),
    combine: results => results.flatMap(result => result.data ?? []),
  })

  useEffect(() => {
    updateLatestSearch(tableSearchKey(search.q, committedClientSearch))
    setSearchInput((current) => (current.trim() === search.q ? current : search.q))
  }, [search.q, committedClientSearch, updateLatestSearch])

  const handleSearchInputChange = (value: string) => {
    updateLatestSearch(tableSearchKey(value, clientSearch.values))
    setSearchInput(value)
  }

  const buildSearchState = useCallback(
    (
      overrides?: Partial<{
        firstName: string
        lastName: string
        idNumber: string
        phone: string
        q: string
        page: number
        testName: string
        sort: string
        filters: string
      }>
    ) => {
      return buildTableSearch(
        {
          q: searchInput.trim(),
          ...committedClientSearch,
          page: search.page,
          testName: search.testName,
          sort: search.sort,
          filters: search.filters,
          ...overrides
        },
        {
          q: "",
          page: 1,
          testName: ALL_FILTER_VALUE,
          sort: "",
          filters: ""
        }
      )
    },
    [search.filters, search.page, search.sort, search.testName, searchInput, committedClientSearch]
  )

  useEffect(() => {
    const t = setTimeout(() => {
      if (searchInput.trim() === search.q) return
      navigate({
        to: "/exams",
        search: buildSearchState({ q: searchInput.trim(), page: 1 })
      })
    }, TABLE_SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [buildSearchState, navigate, search.q, searchInput, committedClientSearch])

  const loadData = useCallback(async (background = false) => {
    const canCommit = startSearchRequest(tableSearchKey(search.q, committedClientSearch))
    try {
      if (!background) setLoading(true)
      setTotal(null)
      const offset = (search.page - 1) * pageSize
      const paginationOptions = {
        limit: pageSize,
        offset,
        order: sortToOrder(activeSort, "exam_date_desc"),
        q: search.q || undefined,
        clientFields: committedClientSearch,
        testName: search.testName !== ALL_FILTER_VALUE ? search.testName : undefined,
        columnFilters: search.filters || undefined,
        includeTotal: false
      }
      const { items, hasMore: nextHasMore } = await getPaginatedEnrichedExams("exam", clinicFilter.clinicId, paginationOptions)
      if (!canCommit()) return
      setExams(items)
      setLoadFailed(false)
      setHasMore(nextHasMore)
      deferPaginationTotal(
        () => getPaginatedEnrichedExams("exam", clinicFilter.clinicId, { ...paginationOptions, countOnly: true }),
        canCommit,
        setTotal
      )
    } catch (error) {
      console.error("Error loading data:", error)
      // Rows of an earlier search must not stand in for this one. A failed background refresh keeps what is shown.
      if (canCommit() && !background) {
        setExams([])
        setHasMore(false)
        setLoadFailed(true)
      }
    } finally {
      if (canCommit()) {
        setLoading(false)
      }
    }
  }, [activeSort, clinicFilter.clinicId, currentClinic, pageSize, search.page, search.q, search.testName, search.filters, startSearchRequest, committedClientSearch])

  useEffect(() => {
    if (currentClinic) {
      loadData()
    }
  }, [loadData, currentClinic])

  const handleExamDeleted = (deletedExamId: number) => {
    setExams((prevExams) => {
      const updated = prevExams.filter((exam) => exam.id !== deletedExamId)
      const newTotal = total === null ? null : Math.max(0, total - 1)
      setTotal(newTotal)
      if (updated.length === 0 && search.page > 1) {
        navigate({
          to: "/exams",
          search: buildSearchState({ page: Math.max(1, search.page - 1) })
        })
      }
      return updated
    })
  }

  const handleExamDeleteFailed = () => {
    loadData()
  }

  useEffect(() => {
    const refresh = (event: Event) => {
      if (!affectsFamily(event, "exams")) return
      void loadData(true)
      void queryClient.invalidateQueries({ queryKey: ["exam-test-names"] })
    }
    window.addEventListener("prysm:client-records-changed", refresh)
    return () => window.removeEventListener("prysm:client-records-changed", refresh)
  }, [loadData, queryClient])

  return (
    <TableExportProvider value={{ table: "exams", clinicId: clinicFilter.clinicId, sort: sortToOrder(activeSort, "exam_date_desc"), clientFields: clientSearchExportFields(committedClientSearch) }}>
    <ClinicFilterDefault clinicId={clinicFilter.currentClinicId}>
      <SiteHeader title={t("exams")} />
      <TableListPageContent>
        <ExamsTable
          data={exams}
          clientId={0}
          onExamDeleted={handleExamDeleted}
          onExamDeleteFailed={handleExamDeleteFailed}
          searchQuery={searchInput}
          onSearchChange={handleSearchInputChange}
          searchFields={<ClientSearchFields values={clientSearch.values} onChange={clientSearch.setField} />}
          searchFieldsActive={hasClientSearch(clientSearch.values)}
          onResetSearchFields={clientSearch.clear}
          serverFiltered={true}
          testNameFilter={search.testName}
          testNameOptions={examTestNames}
          onTestNameFilterChange={(value) =>
            navigate({
              to: "/exams",
              search: buildSearchState({ testName: value, page: 1 })
            })
          }
          columnFilters={columnFilters}
          onColumnFiltersChange={(filters) => {
            const clinicChanged = JSON.stringify(filters.clinic) !== JSON.stringify(branchFilter)
            const next = { ...filters }
            if (clinicChanged) delete next.test_name
            void navigate({
              to: "/exams",
              search: buildSearchState({
                filters: serializeColumnFilters(next),
                page: 1,
                ...(clinicChanged ? { testName: ALL_FILTER_VALUE } : {}),
              }),
            })
          }}
          sort={activeSort}
          onSortChange={(sort) =>
            navigate({
              to: "/exams",
              search: buildSearchState({ sort: sortToSearch(sort), page: 1 })
            })
          }
          loading={loading}
          onRetryLoad={loadFailed ? () => void loadData() : undefined}
          fillHeight
          pagination={{
            page: search.page,
            pageSize,
            total,
            hasMore,
            setPage: (page) =>
              navigate({
                to: "/exams",
                search: buildSearchState({ page })
              })
          }}
        />
      </TableListPageContent>
    </ClinicFilterDefault>
    </TableExportProvider>
  )
}

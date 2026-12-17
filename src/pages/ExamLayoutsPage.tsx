import React, { useState, useEffect, useCallback, useMemo } from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useUser } from "@/contexts/UserContext"
import { SiteHeader } from "@/components/site-header"
import { LoadError } from "@/components/LoadError"
import { ExamLayoutsTable } from "@/components/exam-layouts-table"
import { getAllExamLayouts } from "@/lib/db/exam-layouts-db"
import type { ExamLayout, ExamLayoutActivations } from "@/lib/db/schema-interface"
import { apiClient } from "@/lib/api-client"
import { ClinicFilterDefault } from "@/components/column-filter"
import { useCompanyClinicFilter } from "@/hooks/client/useCompanyClinicFilter"
import { parseColumnFilters, serializeColumnFilters, type ColumnFilters } from "@/lib/column-filters"
import { isRoleAtLeast, ROLE_LEVELS } from "@/lib/role-levels"
import { ALL_FILTER_VALUE } from "@/lib/table-filters"
import { TABLE_SEARCH_DEBOUNCE_MS, buildTableSearch } from "@/lib/list-page-search"
import { useAppLocale } from "@/localization/use-app-locale"

export default function ExamLayoutsPage() {
  const { direction } = useAppLocale()
  const { t } = useTranslation()
  const { currentClinic, currentUser } = useUser()
  const clinicId = currentClinic?.id
  const queryClient = useQueryClient()
  const search = useSearch({ from: "/exam-layouts" })
  const navigate = useNavigate()
  const [catalog, setCatalog] = useState<{ clinicId?: number; layouts: ExamLayout[] }>()
  const [refreshCounter, setRefreshCounter] = useState(0)
  const [loadFailed, setLoadFailed] = useState(false)
  const [searchInput, setSearchInput] = useState(search.q)
  const columnFilters = useMemo(() => parseColumnFilters(search.filters), [search.filters])
  const clinicFilter = useCompanyClinicFilter(false, columnFilters.clinic)
  const clinics = currentClinic?.id && !clinicFilter.clinics.some(clinic => clinic.id === currentClinic.id)
    ? [...clinicFilter.clinics, { id: currentClinic.id, name: currentClinic.name }] : clinicFilter.clinics
  const selectedBranches = Array.isArray(columnFilters.clinic) ? columnFilters.clinic : undefined
  const visibleClinics = clinics.filter(clinic => {
    if (selectedBranches) return selectedBranches.includes(String(clinic.id))
    return clinicFilter.clinicId === undefined || clinicFilter.clinicId === clinic.id
  }).map(clinic => ({
    ...clinic,
    canChangeActivation: currentUser?.clinic_id === clinic.id || isRoleAtLeast(currentUser?.role_level, ROLE_LEVELS.ceo),
  }))
  const activationQueryKey = ["exam-layout-activations", clinicFilter.companyId] as const
  const activations = useQuery({
    queryKey: activationQueryKey,
    enabled: Boolean(clinicFilter.companyId),
    queryFn: async () => {
      const result = await apiClient.getExamLayoutActivations()
      if (result.error) throw new Error(result.error)
      return result.data ?? {}
    },
  })

  useEffect(() => {
    setSearchInput((current) => (current.trim() === search.q ? current : search.q))
  }, [search.q])

  const buildSearchState = useCallback((overrides?: Partial<{ q: string; type: string; filters: string }>) =>
    buildTableSearch(
      {
        q: searchInput.trim(),
        type: search.type,
        filters: search.filters,
        ...overrides,
      },
      {
        q: "",
        type: ALL_FILTER_VALUE,
        filters: "",
      },
    ), [searchInput, search.type, search.filters])

  useEffect(() => {
    const t = setTimeout(() => {
      if (searchInput.trim() === search.q) return
      navigate({
        to: "/exam-layouts",
        search: buildSearchState({ q: searchInput.trim() }),
      })
    }, TABLE_SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [navigate, search.q, searchInput, buildSearchState])

  useEffect(() => {
    let cancelled = false
    setLoadFailed(false)
    void getAllExamLayouts(clinicId).then((layouts) => {
      if (!cancelled) setCatalog({ clinicId, layouts })
    }, () => {
      if (!cancelled) setLoadFailed(true)
    })
    return () => { cancelled = true }
  }, [clinicId, refreshCounter])

  const handleColumnFiltersChange = (filters: ColumnFilters) =>
    void navigate({ to: "/exam-layouts", search: buildSearchState({ filters: serializeColumnFilters(filters) }) })

  const handleActivationChange = async (layoutId: number, targetClinicId: number, active: boolean) => {
    const result = await apiClient.setExamLayoutActivation(layoutId, targetClinicId, active)
    if (result.error) throw new Error(result.error)
    await queryClient.cancelQueries({ queryKey: activationQueryKey })
    queryClient.setQueryData<ExamLayoutActivations>(activationQueryKey, current => ({
      ...current,
      [layoutId]: { ...current?.[layoutId], [targetClinicId]: active },
    }))
    void queryClient.invalidateQueries({ queryKey: activationQueryKey })
    void queryClient.invalidateQueries({ queryKey: ["exam-page-data"], refetchType: "none" })
  }

  return (
    <>
      <SiteHeader 
        title={t("examLayoutCatalog.title")}
        parentTitle={t("settings")}
        parentLink="/settings"
      />
      <div className="mb-10 flex flex-1 flex-col p-4 lg:p-6 lg:pt-4" dir={direction}>
        {activations.isError && !activations.data && (
          <div role="alert" className="mb-2 flex items-center gap-2 text-sm">
            {t("examLayoutCatalog.activationsLoadError")}
            <button type="button" className="underline" onClick={() => void activations.refetch()}>{t("tryAgain")}</button>
          </div>
        )}
        <ClinicFilterDefault clinicId={clinicFilter.currentClinicId}>
        {loadFailed ? <LoadError onRetry={() => setRefreshCounter((count) => count + 1)} /> :
        catalog && catalog.clinicId === clinicId && <ExamLayoutsTable
          key={clinicId}
          data={catalog.layouts}
          clinicId={clinicId}
          clinics={visibleClinics}
          clinicOptions={clinics}
          activations={activations.data}
          onActivationChange={handleActivationChange}
          columnFilters={columnFilters}
          onColumnFiltersChange={handleColumnFiltersChange}
          onRefresh={() => {
            void queryClient.invalidateQueries({ queryKey: ["exam-page-data"], refetchType: "none" })
            void queryClient.invalidateQueries({ queryKey: activationQueryKey })
            setRefreshCounter((count) => count + 1)
          }}
          searchQuery={searchInput}
          onSearchChange={setSearchInput}
          typeFilter={search.type}
          onTypeFilterChange={(value) =>
            navigate({
              to: "/exam-layouts",
              search: buildSearchState({ type: value }),
            })
          }
        />}
        </ClinicFilterDefault>
      </div>
    </>
  )
} 

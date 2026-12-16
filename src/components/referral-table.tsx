import { tableLoadingRowCount } from "@/lib/table-loading";
import { ClinicTableHead, ClinicTableCell } from "@/components/RecordClinicColumn"
import React, { useState, useEffect } from "react"
import { Link, useNavigate } from "@tanstack/react-router"
import { FileDown, FileText, Loader2, Plus, Printer, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Referral } from "@/lib/db/schema-interface"
import { deleteReferral } from "@/lib/db/referral-db"
import { toast } from "sonner"
import { ClientSelectModal } from "@/components/ClientSelectModal"
import { CustomModal } from "@/components/ui/custom-modal"
import { Skeleton } from "@/components/ui/skeleton"
import { TableFiltersBar } from "@/components/table-filters-bar"
import { TablePagination } from "@/components/table-pagination"
import { ALL_FILTER_VALUE, REFERRAL_URGENCY_OPTIONS } from "@/lib/table-filters"
import { SortableTableHead } from "@/components/sortable-table-head"
import { ActiveColumnFilters, ColumnFiltersProvider, useColumnFilterState } from "@/components/column-filter"
import { matchesColumnFilters, type ColumnFilterDefinition, type ColumnFilters } from "@/lib/column-filters"
import { SortColumns, SortState, sortRows } from "@/lib/table-sorting"
import { exportReferralToDocx, exportReferralToPdf, printReferralPdf } from "@/lib/referral-docx"
import { DateSearchHelper } from "@/lib/date-search-helper"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useTranslation } from "react-i18next"

interface ReferralTableProps {
  referrals: Referral[]
  onReferralDeleted: (referralId: number) => void
  onReferralDeleteFailed: () => void
  clientId: number
  loading: boolean
  pagination?: {
    page: number
    pageSize: number
    total: number | null
    hasMore?: boolean
    setPage: (p: number) => void
  }
  searchQuery?: string
  onSearchChange?: (query: string) => void
  /** Dedicated client search fields shown before the free-text search. */
  searchFields?: React.ReactNode
  searchFieldsActive?: boolean
  onResetSearchFields?: () => void
  serverFiltered?: boolean
  urgencyFilter?: string
  onUrgencyFilterChange?: (value: string) => void
  referralTypeFilter?: string
  onReferralTypeFilterChange?: (value: string) => void
  sort?: SortState
  onSortChange?: (sort: SortState) => void
  columnFilters?: ColumnFilters
  onColumnFiltersChange?: (filters: ColumnFilters) => void
  fillHeight?: boolean
}

const REFERRAL_COLUMN_FILTERS: ColumnFilterDefinition<Referral>[] = [
  { key: "date", label: "תאריך", kind: "date", getValue: (referral) => referral.date },
      { key: "clinic", label: "companyClients.clinic", kind: "options", getValue: (referral) => String(referral.clinic_id ?? "__none__") },
  { key: "type", label: "סוג הפניה", kind: "text", getValue: (referral) => referral.type },
  { key: "client", label: "לקוח", kind: "text", getValue: (referral) => referral.client_full_name },
  {
    key: "urgency",
    label: "רמת דחיפות",
    kind: "options",
    // Imported referrals also use "Priority" and capitalized codes; matching is case-insensitive.
    options: [...REFERRAL_URGENCY_OPTIONS.filter((option) => option.value !== ALL_FILTER_VALUE), { value: "priority", label: "Priority" }],
    getValue: (referral) => referral.urgency_level?.toLowerCase(),
  },
  { key: "recipient", label: "נמען", kind: "text", getValue: (referral) => referral.recipient },
]

export function ReferralTable({
  referrals,
  onReferralDeleted,
  onReferralDeleteFailed,
  clientId,
  loading,
  pagination,
  searchQuery: externalSearch,
  onSearchChange,
  searchFields,
  searchFieldsActive = false,
  onResetSearchFields,
  serverFiltered = false,
  urgencyFilter: externalUrgencyFilter,
  onUrgencyFilterChange,
  referralTypeFilter: externalReferralTypeFilter,
  onReferralTypeFilterChange,
  sort,
  onSortChange,
  columnFilters: externalColumnFilters,
  onColumnFiltersChange,
  fillHeight = false
}: ReferralTableProps) {
  const { t } = useTranslation()
  const columnFilters = useColumnFilterState(externalColumnFilters, onColumnFiltersChange)
  const [searchTerm, setSearchTerm] = useState("")
  const [localSort, setLocalSort] = useState<SortState | undefined>()
  const searchValue = externalSearch !== undefined ? externalSearch : searchTerm
  const navigate = useNavigate()
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false)
  const [referralToDelete, setReferralToDelete] = useState<Referral | null>(null)
  const [exportingDocxIds, setExportingDocxIds] = useState<Record<number, boolean>>({})
  const [exportingPdfIds, setExportingPdfIds] = useState<Record<number, boolean>>({})
  const [printingPdfIds, setPrintingPdfIds] = useState<Record<number, boolean>>({})
  const [selectedUrgency, setSelectedUrgency] = useState<string>(ALL_FILTER_VALUE)
  const [selectedReferralType, setSelectedReferralType] = useState<string>(ALL_FILTER_VALUE)
  const urgencyFilter = externalUrgencyFilter ?? selectedUrgency
  const referralTypeFilter = externalReferralTypeFilter ?? selectedReferralType
  const activeSort = sort ?? localSort
  const handleSortChange = onSortChange ?? setLocalSort

  const sortColumns = React.useMemo<SortColumns<Referral>>(
    () => ({
      date: { getValue: (referral) => referral.date, type: "date" },
      type: { getValue: (referral) => referral.type },
      client: { getValue: (referral) => referral.client_full_name },
      urgency: {
        getValue: (referral) => referral.urgency_level,
        type: "rank",
        rank: ["routine", "urgent", "emergency"]
      },
      recipient: { getValue: (referral) => referral.recipient }
    }),
    []
  )

  const handleUrgencyFilterChange = (value: string) => {
    if (onUrgencyFilterChange) {
      onUrgencyFilterChange(value)
      return
    }
    setSelectedUrgency(value)
  }

  const handleReferralTypeFilterChange = (value: string) => {
    if (onReferralTypeFilterChange) {
      onReferralTypeFilterChange(value)
      return
    }
    setSelectedReferralType(value)
  }

  const referralTypeOptions = React.useMemo(() => {
    return Array.from(new Set(referrals.map((referral) => referral.type).filter((type): type is string => Boolean(type))))
  }, [referrals])
  const columnFilterDefinitions = React.useMemo(() => REFERRAL_COLUMN_FILTERS
    .filter(definition => clientId === 0 || definition.key !== "client")
    .map(definition => definition.key === "type"
      ? { ...definition, options: referralTypeOptions.map(type => ({ value: type, label: type })) }
      : definition
    ), [clientId, referralTypeOptions])

  const filteredReferrals = React.useMemo(() => {
    return referrals.filter((referral) => {
      if (!serverFiltered && urgencyFilter !== ALL_FILTER_VALUE && referral.urgency_level?.toLowerCase() !== urgencyFilter) {
        return false
      }
      if (!serverFiltered && referralTypeFilter !== ALL_FILTER_VALUE && referral.type !== referralTypeFilter) {
        return false
      }
      if (!serverFiltered && !matchesColumnFilters(referral, columnFilters.filters, columnFilterDefinitions)) {
        return false
      }

      const normalizedSearch = serverFiltered ? "" : searchValue.toLowerCase().trim()
      if (!normalizedSearch) {
        return true
      }

      return (
        referral.type?.toLowerCase().includes(normalizedSearch) ||
        referral.recipient?.toLowerCase().includes(normalizedSearch) ||
        referral.urgency_level?.toLowerCase().includes(normalizedSearch) ||
        DateSearchHelper.matchesDate(normalizedSearch, referral.date) ||
        referral.client_full_name?.toLowerCase().includes(normalizedSearch)
      )
    })
  }, [referralTypeFilter, referrals, searchValue, urgencyFilter, serverFiltered, columnFilters.filters, columnFilterDefinitions])

  const displayData = React.useMemo(() => {
    return onSortChange ? filteredReferrals : sortRows(filteredReferrals, activeSort, sortColumns)
  }, [activeSort, filteredReferrals, onSortChange, sortColumns])

  const handleDeleteConfirm = async () => {
    if (referralToDelete && referralToDelete.id !== undefined) {
      try {
        const deletedReferralId = referralToDelete.id
        onReferralDeleted(deletedReferralId)
        const success = await deleteReferral(deletedReferralId)
        if (!success) {
          toast.error("לא הצלחנו למחוק את ההפניה. מרענן נתונים...")
          onReferralDeleteFailed()
        }
      } catch (error) {
        console.error("Error deleting referral:", error)
        toast.error("לא הצלחנו למחוק את ההפניה")
        onReferralDeleteFailed()
      } finally {
        setReferralToDelete(null)
      }
    }
    setIsDeleteModalOpen(false)
  }

  const handleRowClick = (referral: Referral) => {
    if (!referral.client_id) return
    navigate({
      to: "/clients/$clientId/referrals/$referralId",
      params: {
        clientId: String(referral.client_id),
        referralId: String(referral.id)
      }
    })
  }

  const handleExportDocx = async (referral: Referral) => {
    try {
      if (!referral.id) {
        toast.error("לא ניתן לייצא הפניה ללא מזהה")
        return
      }
      if (exportingDocxIds[referral.id]) return

      setExportingDocxIds((prev) => ({ ...prev, [referral.id!]: true }))
      await exportReferralToDocx({ referralId: referral.id })
      toast.success("הדוח יוצא בהצלחה")
    } catch (error) {
      console.error("Error exporting referral DOCX:", error)
      toast.error("שגיאה ביצירת הדוח")
    } finally {
      if (referral.id) {
        setExportingDocxIds((prev) => ({ ...prev, [referral.id!]: false }))
      }
    }
  }

  const handleExportPdf = async (referral: Referral) => {
    try {
      if (!referral.id) {
        toast.error("לא ניתן לייצא הפניה ללא מזהה")
        return
      }
      if (exportingPdfIds[referral.id]) return

      setExportingPdfIds((prev) => ({ ...prev, [referral.id!]: true }))
      await exportReferralToPdf({ referralId: referral.id })
      toast.success("הדוח יוצא בהצלחה")
    } catch (error) {
      console.error("Error exporting referral PDF:", error)
      toast.error("שגיאה ביצירת PDF")
    } finally {
      if (referral.id) {
        setExportingPdfIds((prev) => ({ ...prev, [referral.id!]: false }))
      }
    }
  }

  const handlePrintPdf = async (referral: Referral) => {
    try {
      if (!referral.id) {
        toast.error("לא ניתן להדפיס הפניה ללא מזהה")
        return
      }
      if (printingPdfIds[referral.id]) return

      setPrintingPdfIds((prev) => ({ ...prev, [referral.id!]: true }))
      await printReferralPdf({ referralId: referral.id })
    } catch (error) {
      console.error("Error printing referral PDF:", error)
      toast.error("שגיאה בהדפסה")
    } finally {
      if (referral.id) {
        setPrintingPdfIds((prev) => ({ ...prev, [referral.id!]: false }))
      }
    }
  }

  const headerSelects = [
    {
      key: "urgency",
      columnKey: "urgency",
      value: urgencyFilter,
      onChange: handleUrgencyFilterChange,
      placeholder: t("tableExport.column.urgency"),
      options: REFERRAL_URGENCY_OPTIONS.map(option => ({ ...option, label: t(option.value === ALL_FILTER_VALUE ? "tableExport.all" : `tableExport.value.${option.value}`) })),
      widthClassName: "w-[160px]"
    },
    {
      key: "type",
      columnKey: "type",
      value: referralTypeFilter,
      onChange: handleReferralTypeFilterChange,
      placeholder: t("tableExport.column.type"),
      options: [
        { value: ALL_FILTER_VALUE, label: t("tableExport.all") },
        ...referralTypeOptions.map((type) => ({
          value: type || "unknown",
          label: type || "unknown"
        }))
      ],
      widthClassName: "w-[190px]"
    }
  ]

  return (
    <ColumnFiltersProvider filters={columnFilters.filters} definitions={columnFilterDefinitions} onChange={columnFilters.setFilters} headerSelects={headerSelects}>
    <div className={fillHeight ? "flex min-h-0 flex-1 flex-col gap-2.5" : "space-y-2.5"} style={{ scrollbarWidth: "none" }}>
      <TableFiltersBar
          exportTable="referrals"
        searchValue={searchValue}
        onSearchChange={(value) => (onSearchChange ? onSearchChange(value) : setSearchTerm(value))}
        searchPlaceholder="חיפוש הפניות…"
        filterSummary={<ActiveColumnFilters />}
        searchFields={searchFields}
        hasActiveFilters={Boolean(searchValue.trim()) || searchFieldsActive}
        onReset={() => {
          onResetSearchFields?.()
          if (onSearchChange) onSearchChange("")
          else setSearchTerm("")
        }}
        actions={
          clientId > 0 ? (
            <Link to="/clients/$clientId/referrals/new" params={{ clientId: String(clientId) }}>
              <Button>
                הפניה חדשה
                <Plus className="mr-2 h-4 w-4" />
              </Button>
            </Link>
          ) : (
            <ClientSelectModal
              triggerText="הפניה חדשה"
              onClientSelect={(selectedClientId) => {
                navigate({
                  to: "/clients/$clientId/referrals/new",
                  params: { clientId: String(selectedClientId) }
                })
              }}
            />
          )
        }
      />

      <div className={fillHeight ? "min-h-0 flex-1" : undefined} style={{ scrollbarWidth: "none" }}>
        <Table
          dir="rtl"
          containerClassName={fillHeight ? "h-full min-h-0 overflow-y-auto overscroll-contain" : "max-h-[70vh] overflow-y-auto overscroll-contain"}
          containerStyle={{ scrollbarWidth: "none" }}
          emptyState={!loading && displayData.length === 0 ? "לא נמצאו הפניות" : undefined}
          showTrailingRowBorder={fillHeight}
        >
          <TableHeader className="bg-card sticky top-0">
            <TableRow>
              <SortableTableHead
                sortKey="date"
                sort={activeSort}
                onSortChange={handleSortChange}
                className="text-right"
              >
                תאריך
              </SortableTableHead>
              <SortableTableHead
                sortKey="type"
                sort={activeSort}
                onSortChange={handleSortChange}
                className="text-right"
              >
                סוג הפניה
              </SortableTableHead>
              <ClinicTableHead />
              {clientId === 0 && (
                <SortableTableHead
                  sortKey="client"
                  sort={activeSort}
                  onSortChange={handleSortChange}
                  className="text-right"
                >
                  לקוח
                </SortableTableHead>
              )}
              <SortableTableHead
                sortKey="urgency"
                sort={activeSort}
                onSortChange={handleSortChange}
                className="text-right"
              >
                רמת דחיפות
              </SortableTableHead>
              <SortableTableHead
                sortKey="recipient"
                sort={activeSort}
                onSortChange={handleSortChange}
                className="text-right"
              >
                נמען
              </SortableTableHead>
              <TableHead className="w-[80px] text-right"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              Array.from({ length: tableLoadingRowCount(pagination) }).map((_, i) => (
                <TableRow key={i}><TableCell><Skeleton className="h-4 w-24" /></TableCell>
                  <TableCell>
                    <Skeleton className="my-2 h-4 w-[70%]" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="my-2 h-4 w-[70%]" />
                  </TableCell>
                  {clientId === 0 && (
                    <TableCell>
                      <Skeleton className="my-2 h-4 w-[70%]" />
                    </TableCell>
                  )}
                  <TableCell>
                    <Skeleton className="my-2 h-4 w-[70%]" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="my-2 h-4 w-[70%]" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="my-2 h-4 w-[70%]" />
                  </TableCell>
                </TableRow>
              ))
            ) : displayData.length > 0 ? (
              displayData.map((referral) => {
                const isExportingDocx = referral.id ? Boolean(exportingDocxIds[referral.id]) : false
                const isExportingPdf = referral.id ? Boolean(exportingPdfIds[referral.id]) : false
                const isPrintingPdf = referral.id ? Boolean(printingPdfIds[referral.id]) : false
                return (
                  <TableRow key={referral.id} className="cursor-pointer" onClick={() => handleRowClick(referral)}>
                    <TableCell className="text-right">
                      {referral.date ? new Date(referral.date).toLocaleDateString("he-IL") : "-"}
                    </TableCell>
                    <TableCell className="text-right">{referral.type || "-"}</TableCell>
      <ClinicTableCell clinicId={referral.clinic_id} />
                    {clientId === 0 && (
                      <TableCell className="text-right">
                        <button
                          type="button"
                          className="text-blue-600 hover:underline"
                          onClick={(e) => {
                            e.stopPropagation()
                            if (referral.client_id) {
                              navigate({
                                to: "/clients/$clientId",
                                params: {
                                  clientId: String(referral.client_id)
                                },
                                search: { tab: "referrals" }
                              })
                            }
                          }}
                        >
                          {referral.client_full_name || ""}
                        </button>
                      </TableCell>
                    )}
                    <TableCell className="text-right">
                      {referral.urgency_level
                        ? referral.urgency_level === "routine"
                          ? "שגרתי"
                          : referral.urgency_level === "urgent"
                            ? "דחוף"
                            : referral.urgency_level === "emergency"
                              ? "חירום"
                              : referral.urgency_level
                        : "-"}
                    </TableCell>
                    <TableCell className="text-right">{referral.recipient || "-"}</TableCell>
                    <TableCell>
                      <div className="flex gap-1">
                        <Button
                          variant="ghost"
                          className="h-8 w-8 p-0"
                          disabled={isPrintingPdf}
                          onClick={(e) => {
                            e.stopPropagation()
                            handlePrintPdf(referral)
                          }}
                          title="הדפסה"
                        >
                          {isPrintingPdf ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Printer className="h-4 w-4" />
                          )}
                        </Button>
                        <DropdownMenu dir="rtl">
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              className="h-8 w-8 p-0"
                              disabled={isExportingDocx || isExportingPdf}
                              onClick={(e) => e.stopPropagation()}
                              title="הורדה"
                            >
                              {isExportingDocx || isExportingPdf ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <FileDown className="h-4 w-4" />
                              )}
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem
                              onClick={(e) => {
                                e.stopPropagation()
                                handleExportPdf(referral)
                              }}
                            >
                              <FileDown className="ml-2 h-4 w-4" />
                              PDF
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={(e) => {
                                e.stopPropagation()
                                handleExportDocx(referral)
                              }}
                            >
                              <FileText className="ml-2 h-4 w-4" />
                              DOCX
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                        <Button
                          variant="ghost"
                          className="h-8 w-8 p-0"
                          onClick={(e) => {
                            e.stopPropagation()
                            setReferralToDelete(referral)
                            setIsDeleteModalOpen(true)
                          }}
                          title="מחיקה"
                        >
                          <Trash2 className="h-4 w-4 text-red-600" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })
            ) : null}
          </TableBody>
        </Table>
      </div>

      {pagination && (
        <TablePagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          hasMore={pagination.hasMore}
          onPageChange={pagination.setPage}
          loading={loading}
        />
      )}

      <CustomModal
        isOpen={isDeleteModalOpen}
        onClose={() => setIsDeleteModalOpen(false)}
        title={t("trashMoveTitle")}
        description={t("trashMoveDescription", { item: referralToDelete?.recipient || t("trashTypeReferral") })}
        onConfirm={handleDeleteConfirm}
        confirmText={t("trashMoveConfirm")}
        cancelText={t("cancel")}
      />
    </div>
    </ColumnFiltersProvider>
  )
}

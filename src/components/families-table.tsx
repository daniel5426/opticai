import { tableLoadingRowCount } from "@/lib/table-loading";
import { ClinicTableHead, ClinicTableCell } from "@/components/RecordClinicColumn"
import * as React from "react"
import { Family } from "@/lib/db/schema-interface"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Edit2, Trash2 } from "lucide-react"
import { CustomModal } from "@/components/ui/custom-modal"
import { deleteFamily } from "@/lib/db/family-db"
import { toast } from "sonner"
import { LoadError } from "@/components/LoadError"
import { Skeleton } from "@/components/ui/skeleton"
import { SortableTableHead } from "@/components/sortable-table-head"
import { ActiveColumnFilters, ColumnFiltersProvider, useColumnFilterState } from "@/components/column-filter"
import { matchesColumnFilters, type ColumnFilterDefinition, type ColumnFilters } from "@/lib/column-filters"
import { TablePagination } from "@/components/table-pagination"
import { SortColumns, SortState, sortRows } from "@/lib/table-sorting"
import { DateSearchHelper } from "@/lib/date-search-helper"

interface FamiliesTableProps {
  data: Family[]
  onFamilySelected?: (family: Family | null) => void
  onFamilyEdit?: (family: Family) => void
  onFamilyDeleted?: (familyId: number) => void
  onFamilyDeleteFailed?: () => void
  selectedFamilyId?: number | null
  searchQuery?: string
  onSearchChange?: (query: string) => void
  serverFiltered?: boolean
  hideSearch?: boolean
  loading?: boolean
  /** Set when the rows could not be read: shown instead of the empty message. */
  onRetryLoad?: () => void
  pagination?: {
    page: number
    pageSize: number
    total: number | null
    hasMore?: boolean
    setPage: (p: number) => void
  }
  companyId?: number
  currentClinicId?: number
  sort?: SortState
  onSortChange?: (sort: SortState) => void
  columnFilters?: ColumnFilters
  onColumnFiltersChange?: (filters: ColumnFilters) => void
  fillHeight?: boolean
}

const FAMILY_COLUMN_FILTERS: ColumnFilterDefinition<Family>[] = [
  { key: "clinic", label: "companyClients.clinic", kind: "options", getValue: family => String(family.clinic_id ?? "__none__") },
  { key: "name", label: "שם המשפחה", kind: "text", getValue: (family) => family.name },
  { key: "created_date", label: "נוצר בתאריך", kind: "date", getValue: (family) => family.created_date },
]

export function FamiliesTable({
  data,
  onFamilySelected,
  onFamilyEdit,
  onFamilyDeleted,
  onFamilyDeleteFailed,
  selectedFamilyId,
  searchQuery: externalSearchQuery,
  onSearchChange,
  serverFiltered = false,
  hideSearch = false,
  loading = false,
  onRetryLoad,
  pagination,
  companyId,
  currentClinicId,
  sort,
  onSortChange,
  fillHeight = false,
  columnFilters: externalColumnFilters,
  onColumnFiltersChange
}: FamiliesTableProps) {
  const columnFilters = useColumnFilterState(externalColumnFilters, onColumnFiltersChange)
  const [internalSearchQuery, setInternalSearchQuery] = React.useState("")
  const [localSort, setLocalSort] = React.useState<SortState | undefined>()
  const [isDeleteModalOpen, setIsDeleteModalOpen] = React.useState(false)
  const [familyToDelete, setFamilyToDelete] = React.useState<Family | null>(null)
  const [memberCounts, setMemberCounts] = React.useState<Record<number, number>>({})
  const [showCurrentClinicOnly, setShowCurrentClinicOnly] = React.useState(false)

  const searchQuery = externalSearchQuery !== undefined ? externalSearchQuery : internalSearchQuery
  const isExternalSearch = externalSearchQuery !== undefined
  const activeSort = sort ?? localSort
  const handleSortChange = onSortChange ?? setLocalSort

  const sortColumns = React.useMemo<SortColumns<Family>>(
    () => ({
      name: { getValue: (family) => family.name },
      member_count: {
        getValue: (family) => memberCounts[family.id!] || 0,
        type: "number"
      },
      created_date: { getValue: (family) => family.created_date, type: "date" }
    }),
    [memberCounts]
  )

  // Effect to notify parent about filter change if needed, or handle locally if data is all-loaded
  // But here 'data' is passed from parent. Parent normally handles fetching?
  // Wait, if pagination is used, parent fetches. If parent fetches, parent needs to know about this filter.
  // If the parent is just passing data (client-side filter), we do it here.
  // Assuming 'data' contains what we need. If server-side pagination,
  // we might need a callback onClinicFilterChange.
  // For now, if 'data' is passed, we filter 'data' locally if it's client side,
  // OR the parent should pass a callback.
  // However, looking at the code, it seems 'data' is passed.
  // If we are showing "All Company", 'data' has all company families.
  // If we filter, we just filter 'data'.

  const filteredData = React.useMemo(() => {
    let result = data

    if (showCurrentClinicOnly && currentClinicId) {
      result = result.filter((f) => f.clinic_id === currentClinicId)
    }

    if (!serverFiltered) {
      result = result.filter((family) => matchesColumnFilters(family, columnFilters.filters, FAMILY_COLUMN_FILTERS))
    }

    if (!serverFiltered && !isExternalSearch && searchQuery) {
      result = result.filter(
        (family) =>
          family.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
          DateSearchHelper.matchesDate(searchQuery, family.created_date)
      )
    }
    return result
  }, [data, searchQuery, isExternalSearch, showCurrentClinicOnly, currentClinicId, serverFiltered, columnFilters.filters])

  const displayData = React.useMemo(() => {
    return onSortChange ? filteredData : sortRows(filteredData, activeSort, sortColumns)
  }, [activeSort, filteredData, onSortChange, sortColumns])

  const handleSearchChange = (value: string) => {
    if (onSearchChange) {
      onSearchChange(value)
    } else {
      setInternalSearchQuery(value)
    }
  }

  React.useEffect(() => {
    const counts: Record<number, number> = {}
    for (const family of data) {
      if (family.id) {
        counts[family.id] = typeof family.member_count === "number" ? family.member_count : family.clients?.length || 0
      }
    }
    setMemberCounts(counts)
  }, [data])

  const handleDeleteConfirm = async () => {
    if (familyToDelete && familyToDelete.id !== undefined) {
      try {
        const deletedFamilyId = familyToDelete.id
        onFamilyDeleted?.(deletedFamilyId)
        toast.success("משפחה נמחקה בהצלחה")

        const success = await deleteFamily(deletedFamilyId)
        if (!success) {
          toast.error("אירעה שגיאה בעת מחיקת המשפחה. מרענן נתונים...")
          onFamilyDeleteFailed?.()
        }
      } catch (error) {
        toast.error("אירעה שגיאה בעת מחיקת המשפחה")
        onFamilyDeleteFailed?.()
      } finally {
        setFamilyToDelete(null)
      }
    }
    setIsDeleteModalOpen(false)
  }

  const handleRowClick = (family: Family) => {
    onFamilySelected?.(selectedFamilyId === family.id ? null : family)
  }

  return (
    <ColumnFiltersProvider filters={columnFilters.filters} definitions={FAMILY_COLUMN_FILTERS} onChange={columnFilters.setFilters}>
    <div className={fillHeight ? "flex min-h-0 flex-1 flex-col gap-2.5" : "space-y-2.5"} dir="rtl">
      {!hideSearch && (
        <div className="flex items-center justify-between">
          <Input
            placeholder="חיפוש משפחות..."
            value={searchQuery}
            onChange={(e) => handleSearchChange(e.target.value)}
            className="bg-card dark:bg-card w-[250px]"
            dir="rtl"
          />
          <div className="flex items-center gap-2">
            {companyId && currentClinicId && (
              <Button
                variant={showCurrentClinicOnly ? "secondary" : "outline"}
                onClick={() => setShowCurrentClinicOnly(!showCurrentClinicOnly)}
                className="text-sm"
              >
                {showCurrentClinicOnly ? "מציג מרפאה נוכחית" : "הצג הכל"}
              </Button>
            )}
            <h3 className="text-lg font-semibold">משפחות</h3>
          </div>
        </div>
      )}
      <ActiveColumnFilters />

      <div className={fillHeight ? "min-h-0 flex-1" : undefined}>
        <Table
          dir="rtl"
          containerClassName={fillHeight ? "h-full min-h-0 overflow-y-auto overscroll-contain" : "max-h-[70vh] overflow-y-auto overscroll-contain"}
          containerStyle={{ scrollbarWidth: "none" }}
          emptyState={!loading && displayData.length === 0 ? (onRetryLoad ? <LoadError onRetry={onRetryLoad} /> : searchQuery ? "לא נמצאו משפחות המתאימות לחיפוש" : "לא נמצאו משפחות") : undefined}
          showTrailingRowBorder={fillHeight}
        >
          <TableHeader className="bg-card sticky top-0">
            <TableRow>
              <SortableTableHead
                sortKey="name"
                sort={activeSort}
                onSortChange={handleSortChange}
                className="text-right"
              >
                שם המשפחה
              </SortableTableHead><ClinicTableHead />
              <SortableTableHead
                sortKey="member_count"
                sort={activeSort}
                onSortChange={handleSortChange}
                className="text-right"
              >
                מספר חברים
              </SortableTableHead>
              <SortableTableHead
                sortKey="created_date"
                sort={activeSort}
                onSortChange={handleSortChange}
                className="text-right"
              >
                נוצר בתאריך
              </SortableTableHead>
              <TableHead className="w-[100px] text-right">פעולות</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              Array.from({ length: tableLoadingRowCount(pagination) }).map((_, i) => (
                <TableRow key={i}>
                  <TableCell>
                    <Skeleton className="my-2 h-4 w-[70%]" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="my-2 h-4 w-[70%]" />
                  </TableCell>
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
              displayData.map((family) => (
                <TableRow
                  key={family.id}
                  className={`hover:bg-muted/50 cursor-pointer ${
                    selectedFamilyId === family.id
                      ? "bg-primary/90 text-primary-foreground font-semibold shadow-sm hover:bg-primary/90 [&_.text-muted-foreground]:!text-primary-foreground/80 [&_.text-primary]:!text-primary-foreground"
                      : ""
                  }`}
                  onClick={() => handleRowClick(family)}
                >
                  <TableCell className="font-medium">{family.name}</TableCell><ClinicTableCell clinicId={family.clinic_id} />
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <span className="bg-primary/10 text-primary inline-flex h-6 w-6 items-center justify-center rounded-full text-sm font-medium">
                        {memberCounts[family.id!] || 0}
                      </span>
                      <span className="text-muted-foreground text-sm">חברים</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    {family.created_date ? new Date(family.created_date).toLocaleDateString("he-IL") : "לא זמין"}
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      <Button
                        variant="ghost"
                        className="h-8 w-8 p-0"
                        onClick={(e) => {
                          e.stopPropagation()
                          onFamilyEdit?.(family)
                        }}
                        title="עריכה"
                      >
                        <Edit2 className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        className="h-8 w-8 p-0"
                        onClick={(e) => {
                          e.stopPropagation()
                          setFamilyToDelete(family)
                          setIsDeleteModalOpen(true)
                        }}
                        title="מחיקה"
                      >
                        <Trash2 className="h-4 w-4 text-red-600" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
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
        title="מחיקת משפחה"
        description={
          familyToDelete
            ? `האם אתה בטוח שברצונך למחוק את המשפחה "${familyToDelete.name}"? פעולה זו תסיר את כל הלקוחות מהמשפחה אבל לא תמחק את הלקוחות עצמם.`
            : "האם אתה בטוח שברצונך למחוק משפחה זו?"
        }
        onConfirm={handleDeleteConfirm}
        confirmText="מחק"
        className="text-center"
        cancelText="בטל"
        showCloseButton={false}
      />
    </div>
    </ColumnFiltersProvider>
  )
}

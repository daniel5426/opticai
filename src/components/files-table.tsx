import { tableLoadingRowCount } from "@/lib/table-loading";
import { useUser } from "@/contexts/UserContext"
import { ClinicTableHead, ClinicTableCell } from "@/components/RecordClinicColumn"
import React from "react"
import { useState, useRef, useCallback } from "react"
import { useNavigate } from "@tanstack/react-router"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Button } from "@/components/ui/button"
import { File, FileText, FileImage, FileVideo, FileAudio, Upload, Download, Trash2, Pencil } from "lucide-react"
import { File as FileType } from "@/lib/db/schema-interface"
import { LoadError } from "@/components/LoadError"
import { ClientSelectModal } from "@/components/ClientSelectModal"
import { deleteFile, createFile, updateFile as saveFileMetadata } from "@/lib/db/files-db"
import { apiClient } from "@/lib/api-client"
import { toast } from "sonner"
import { CustomModal } from "@/components/ui/custom-modal"
import { Skeleton } from "@/components/ui/skeleton"
import { TableFiltersBar } from "@/components/table-filters-bar"
import { TablePagination } from "@/components/table-pagination"
import { ALL_FILTER_VALUE, FILE_CATEGORY_OPTIONS, normalizeFileCategory } from "@/lib/table-filters"
import { SortableTableHead } from "@/components/sortable-table-head"
import { ActiveColumnFilters, ColumnFiltersProvider, useColumnFilterState } from "@/components/column-filter"
import { matchesColumnFilters, type ColumnFilterDefinition, type ColumnFilters } from "@/lib/column-filters"
import { SortColumns, SortState, sortRows } from "@/lib/table-sorting"
import { Input } from "@/components/ui/input"
import { DateSearchHelper } from "@/lib/date-search-helper"
import { useTranslation } from "react-i18next"

interface FilesTableProps {
  data: FileType[]
  clientId: number
  onFileDeleted: (fileId: number) => void
  onFileDeleteFailed: () => void
  onFileUploaded?: (file?: FileType) => void
  onFileUpdated?: (file: FileType) => void
  onClientSelectForUpload?: (files: FileList, clientId: number) => void
  loading: boolean
  /** Set when the rows could not be read: shown instead of the empty message. */
  onRetryLoad?: () => void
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
  fileCategoryFilter?: string
  onFileCategoryFilterChange?: (value: string) => void
  sort?: SortState
  onSortChange?: (sort: SortState) => void
  columnFilters?: ColumnFilters
  onColumnFiltersChange?: (filters: ColumnFilters) => void
  fillHeight?: boolean
}

export function FilesTable({
  data,
  clientId,
  onFileDeleted,
  onFileDeleteFailed,
  onFileUploaded,
  onFileUpdated,
  onClientSelectForUpload,
  loading,
  onRetryLoad,
  pagination,
  searchQuery: externalSearch,
  onSearchChange,
  searchFields,
  searchFieldsActive = false,
  onResetSearchFields,
  serverFiltered = false,
  fileCategoryFilter: externalFileCategoryFilter,
  onFileCategoryFilterChange,
  sort,
  onSortChange,
  columnFilters: externalColumnFilters,
  onColumnFiltersChange,
  fillHeight = false
}: FilesTableProps) {
  const { t } = useTranslation()
  const { currentClinic } = useUser()
  const columnFilters = useColumnFilterState(externalColumnFilters, onColumnFiltersChange)
  const [searchQuery, setSearchQuery] = useState("")
  const [localSort, setLocalSort] = useState<SortState | undefined>()
  const searchValue = externalSearch !== undefined ? externalSearch : searchQuery
  const [isDragOver, setIsDragOver] = useState(false)
  const [isUploading, setIsUploading] = useState(false)
  const [showClientSelect, setShowClientSelect] = useState(false)
  const [pendingFiles, setPendingFiles] = useState<FileList | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false)
  const [fileToDelete, setFileToDelete] = useState<FileType | null>(null)
  const [isRenameModalOpen, setIsRenameModalOpen] = useState(false)
  const [fileToRename, setFileToRename] = useState<FileType | null>(null)
  const [renameValue, setRenameValue] = useState("")
  const [isRenaming, setIsRenaming] = useState(false)
  const [isDownloading, setIsDownloading] = useState<Record<number, boolean>>({})
  const [selectedFileCategory, setSelectedFileCategory] = useState<string>(ALL_FILTER_VALUE)
  const fileCategoryFilter = externalFileCategoryFilter ?? selectedFileCategory
  const activeSort = sort ?? localSort
  const handleSortChange = onSortChange ?? setLocalSort

  const handleFileCategoryFilterChange = (value: string) => {
    if (onFileCategoryFilterChange) {
      onFileCategoryFilterChange(value)
      return
    }
    setSelectedFileCategory(value)
  }

  const getClientName = (file: FileType): string => file.client_full_name || ""

  const getFileIcon = (fileType?: string) => {
    if (!fileType) return <File className="h-4 w-4" />

    if (fileType.startsWith("image/")) return <FileImage className="h-4 w-4" />
    if (fileType.startsWith("video/")) return <FileVideo className="h-4 w-4" />
    if (fileType.startsWith("audio/")) return <FileAudio className="h-4 w-4" />
    if (fileType.includes("text") || fileType.includes("document")) return <FileText className="h-4 w-4" />

    return <File className="h-4 w-4" />
  }

  const getSimpleFileType = (mimeType?: string): string => {
    if (!mimeType) return "קובץ"

    if (mimeType.startsWith("image/")) return "תמונה"
    if (mimeType.startsWith("video/")) return "וידאו"
    if (mimeType.startsWith("audio/")) return "אודיו"
    if (mimeType.includes("pdf")) return "PDF"
    if (mimeType.includes("word") || mimeType.includes("document")) return "Word"
    if (mimeType.includes("excel") || mimeType.includes("spreadsheet")) return "Excel"
    if (mimeType.includes("powerpoint") || mimeType.includes("presentation")) return "PowerPoint"
    if (mimeType.includes("text")) return "טקסט"
    if (
      mimeType.includes("zip") ||
      mimeType.includes("rar") ||
      mimeType.includes("7z") ||
      mimeType.includes("gzip") ||
      mimeType.includes("archive")
    )
      return "ארכיון"

    return "קובץ"
  }

  const formatFileSize = (bytes?: number): string => {
    if (!bytes) return ""
    const sizes = ["B", "KB", "MB", "GB"]
    const i = Math.floor(Math.log(bytes) / Math.log(1024))
    return Math.round((bytes / Math.pow(1024, i)) * 100) / 100 + " " + sizes[i]
  }

  const handleDeleteConfirm = async () => {
    if (fileToDelete && fileToDelete.id !== undefined) {
      try {
        const deletedFileId = fileToDelete.id
        const success = await deleteFile(deletedFileId)
        if (success) {
          onFileDeleted(deletedFileId)
        } else {
          toast.error("שגיאה במחיקת הקובץ. מרענן נתונים...")
          onFileDeleteFailed()
        }
      } catch (error) {
        console.error("Error deleting file:", error)
        toast.error("שגיאה במחיקת הקובץ")
        onFileDeleteFailed()
      } finally {
        setFileToDelete(null)
      }
    }
    setIsDeleteModalOpen(false)
  }

  const handleRenameConfirm = async () => {
    if (!fileToRename?.id) return
    const nextName = renameValue.trim()
    if (!nextName) {
      toast.error("שם הקובץ לא יכול להיות ריק")
      return
    }

    setIsRenaming(true)
    try {
      const updated = await saveFileMetadata({
        id: fileToRename.id,
        file_name: nextName,
        notes: fileToRename.notes
      })
      if (!updated) {
        toast.error("שגיאה בעדכון שם הקובץ")
        return
      }
      onFileUpdated?.({ ...fileToRename, ...updated })
      toast.success("שם הקובץ עודכן")
      setIsRenameModalOpen(false)
      setFileToRename(null)
    } catch (error) {
      console.error("Error renaming file:", error)
      toast.error("שגיאה בעדכון שם הקובץ")
    } finally {
      setIsRenaming(false)
    }
  }

  const handleDownload = async (file: FileType) => {
    if (!file.id) return
    setIsDownloading((prev) => ({ ...prev, [file.id!]: true }))
    try {
      const res = await apiClient.getFileDownloadUrl(file.id)
      if (!res.data?.url) {
        toast.error("שגיאה ביצירת קישור הורדה")
        return
      }
      const response = await fetch(res.data.url)
      if (!response.ok) {
        toast.error("שגיאה בהורדת הקובץ")
        return
      }
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = url
      link.download = file.file_name || "download"
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(url)
    } catch (e) {
      toast.error("שגיאה בהורדת הקובץ")
    } finally {
      setIsDownloading((prev) => ({ ...prev, [file.id!]: false }))
    }
  }

  const handleFileUpload = async (files: FileList, targetClientId: number) => {
    if (!files || files.length === 0) return

    setIsUploading(true)
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i]

        if (file.size > 25 * 1024 * 1024) {
          toast.error(`קובץ "${file.name}" גדול מדי (מעל 25MB)`)
          continue
        }

        const form = new FormData()
        form.append("client_id", String(targetClientId))
        if (currentClinic?.id) form.append("clinic_id", String(currentClinic.id))
        form.append("notes", "")
        form.append("upload", file, file.name)

        const result = await createFile(form)
        if (result) {
          onFileUploaded?.(result)
          toast.success(`קובץ "${file.name}" הועלה בהצלחה`)
        } else {
          toast.error(`שגיאה בהעלאת קובץ "${file.name}"`)
        }
      }
      onFileUploaded?.()
    } catch (error) {
      console.error("Error uploading files:", error)
      toast.error("שגיאה בהעלאת המסמך")
    } finally {
      setIsUploading(false)
    }
  }

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragOver(true)
  }, [])

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setIsDragOver(false)
    }
  }, [])

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      setIsDragOver(false)

      const files = e.dataTransfer.files
      if (files && files.length > 0) {
        if (clientId > 0) {
          handleFileUpload(files, clientId)
        } else {
          setPendingFiles(files)
          setShowClientSelect(true)
        }
      }
    },
    [clientId]
  )

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (files && files.length > 0) {
      // Create a copy of the FileList to avoid it becoming stale
      const fileArray = Array.from(files)
      const fileListCopy = {
        ...files,
        length: fileArray.length,
        item: (index: number) => fileArray[index] || null,
        [Symbol.iterator]: function* () {
          for (const file of fileArray) {
            yield file
          }
        }
      } as FileList

      if (clientId > 0) {
        handleFileUpload(fileListCopy, clientId)
        // Reset input after upload for client-specific pages
        if (fileInputRef.current) {
          fileInputRef.current.value = ""
        }
      } else {
        setPendingFiles(fileListCopy)
        setShowClientSelect(true)
        // Don't reset input here - it will be reset after client selection
      }
    }
  }

  const handleClientSelectForFiles = (selectedClientId: number) => {
    if (pendingFiles) {
      handleFileUpload(pendingFiles, selectedClientId)
      setPendingFiles(null)
    }
    setShowClientSelect(false)
    // Reset input after client selection and upload
    if (fileInputRef.current) {
      fileInputRef.current.value = ""
    }
  }

  const columnFilterDefinitions = React.useMemo<ColumnFilterDefinition<FileType>[]>(
    () => [
      { key: "file_name", label: "שם הקובץ", kind: "text", getValue: (file) => file.file_name },
      {
        key: "type",
        label: "סוג",
        kind: "options",
        options: FILE_CATEGORY_OPTIONS.filter((option) => option.value !== ALL_FILTER_VALUE),
        getValue: (file) => normalizeFileCategory(file.file_type),
      },
      { key: "upload_date", label: "תאריך העלאה", kind: "date", getValue: (file) => file.upload_date },
      { key: "clinic", label: "companyClients.clinic", kind: "options", getValue: (file) => String(file.clinic_id ?? "__none__") },
      ...(clientId === 0
        ? [{ key: "client", label: "לקוח", kind: "text" as const, getValue: (file: FileType) => getClientName(file) }]
        : []),
    ],
    [clientId]
  )

  const filteredData = React.useMemo(() => {
    return data.filter((file) => {
      if (!serverFiltered && !matchesColumnFilters(file, columnFilters.filters, columnFilterDefinitions)) {
        return false
      }
      if (
        !serverFiltered &&
        fileCategoryFilter !== ALL_FILTER_VALUE &&
        normalizeFileCategory(file.file_type) !== fileCategoryFilter
      ) {
        return false
      }

      const normalizedSearch = serverFiltered ? "" : searchValue.toLowerCase().trim()
      if (!normalizedSearch) {
        return true
      }

      const searchableFields = [file.file_name || "", file.file_type || "", getClientName(file), file.notes || ""]

      return (
        searchableFields.some((field) => field.toLowerCase().includes(normalizedSearch)) ||
        DateSearchHelper.matchesDate(normalizedSearch, file.upload_date)
      )
    })
  }, [data, fileCategoryFilter, searchValue, serverFiltered, columnFilters.filters, columnFilterDefinitions])

  const sortColumns = React.useMemo<SortColumns<FileType>>(
    () => ({
      file_name: { getValue: (file) => file.file_name },
      type: { getValue: (file) => getSimpleFileType(file.file_type) },
      file_size: { getValue: (file) => file.file_size, type: "number" },
      upload_date: { getValue: (file) => file.upload_date, type: "date" },
      client: { getValue: getClientName }
    }),
    []
  )

  const displayData = React.useMemo(() => {
    return onSortChange ? filteredData : sortRows(filteredData, activeSort, sortColumns)
  }, [activeSort, filteredData, onSortChange, sortColumns])

  const headerSelects = [
    {
      key: "file-category",
      columnKey: "type",
      value: fileCategoryFilter,
      onChange: handleFileCategoryFilterChange,
      placeholder: t("tableExport.column.category"),
      options: FILE_CATEGORY_OPTIONS.map(option => ({ ...option, label: t(option.value === ALL_FILTER_VALUE ? "tableExport.all" : `tableExport.value.${option.value}`) })),
      widthClassName: "w-[170px]"
    }
  ]

  return (
    <ColumnFiltersProvider filters={columnFilters.filters} definitions={columnFilterDefinitions} onChange={columnFilters.setFilters} headerSelects={headerSelects}>
    <div
      className={fillHeight ? "relative flex min-h-0 flex-1 flex-col gap-2.5" : "relative space-y-2.5"}
      style={{ scrollbarWidth: "none" }}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDragOver && (
        <div className="absolute inset-0 z-10 flex items-center justify-center rounded-md border-2 border-dashed border-blue-500 bg-blue-500/20">
          <div className="rounded-lg bg-white p-8 text-center shadow-lg dark:bg-gray-800">
            <Upload className="mx-auto mb-4 h-16 w-16 text-blue-500" />
            <p className="text-2xl font-medium">שחרר כדי להעלות מסמכים</p>
            {clientId === 0 && <p className="text-muted-foreground mt-2 text-lg">תתבקש לבחור לקוח</p>}
          </div>
        </div>
      )}

      <TableFiltersBar
          exportTable="files"
        searchValue={searchValue}
        onSearchChange={(value) => (onSearchChange ? onSearchChange(value) : setSearchQuery(value))}
        searchPlaceholder="חיפוש מסמכים…"
        filterSummary={<ActiveColumnFilters />}
        searchFields={searchFields}
        hasActiveFilters={Boolean(searchValue.trim()) || searchFieldsActive}
        onReset={() => {
          onResetSearchFields?.()
          if (onSearchChange) onSearchChange("")
          else setSearchQuery("")
        }}
        actions={
          <Button onClick={() => fileInputRef.current?.click()} disabled={isUploading}>
            {isUploading ? "מעלה..." : "העלאת קובץ"}
            <Upload className="mr-2 h-4 w-4" />
          </Button>
        }
      />

      <input ref={fileInputRef} type="file" className="hidden" multiple onChange={handleFileInputChange} />

      <div className={fillHeight ? "min-h-0 flex-1" : undefined}>
        <Table
          dir="rtl"
          containerClassName={fillHeight ? "h-full min-h-0 overflow-y-auto overscroll-contain" : "max-h-[70vh] overflow-y-auto overscroll-contain"}
          containerStyle={{ scrollbarWidth: "none" }}
          emptyState={!loading && displayData.length === 0 ? (onRetryLoad ? <LoadError onRetry={onRetryLoad} /> : "לא נמצאו מסמכים.") : undefined}
          showTrailingRowBorder={fillHeight}
        >
          <TableHeader className="bg-card sticky top-0">
            <TableRow>
              <TableHead className="w-[50px] text-right"></TableHead>
              <SortableTableHead
                sortKey="file_name"
                sort={activeSort}
                onSortChange={handleSortChange}
                className="text-right"
              >
                שם הקובץ
              </SortableTableHead>
              <ClinicTableHead />
              <SortableTableHead
                sortKey="type"
                sort={activeSort}
                onSortChange={handleSortChange}
                className="text-right"
              >
                סוג
              </SortableTableHead>
              <SortableTableHead
                sortKey="file_size"
                sort={activeSort}
                onSortChange={handleSortChange}
                className="text-right"
              >
                גודל
              </SortableTableHead>
              <SortableTableHead
                sortKey="upload_date"
                sort={activeSort}
                onSortChange={handleSortChange}
                className="text-right"
              >
                תאריך העלאה
              </SortableTableHead>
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
              <TableHead className="w-[50px] text-right"></TableHead>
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
                  <TableCell>
                    <Skeleton className="my-2 h-4 w-[70%]" />
                  </TableCell>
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
                </TableRow>
              ))
            ) : displayData.length > 0 ? (
              displayData.map((file) => (
                <TableRow key={file.id}>
                  <TableCell>{getFileIcon(file.file_type)}</TableCell>
                  <TableCell className="font-medium">{file.file_name}</TableCell>
      <ClinicTableCell clinicId={file.clinic_id} />
                  <TableCell>{getSimpleFileType(file.file_type)}</TableCell>
                  <TableCell>{formatFileSize(file.file_size)}</TableCell>
                  <TableCell>
                    {file.upload_date ? new Date(file.upload_date).toLocaleDateString("he-IL") : ""}
                  </TableCell>
                  {clientId === 0 && (
                    <TableCell>
                      <button
                        type="button"
                        onClick={() =>
                          navigate({
                            to: "/clients/$clientId",
                            params: { clientId: String(file.client_id) },
                            search: { tab: "files" }
                          })
                        }
                        className="text-blue-600 hover:underline"
                      >
                        {getClientName(file)}
                      </button>
                    </TableCell>
                  )}
                  <TableCell>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        className="h-8 w-8 p-0"
                        onClick={() => handleDownload(file)}
                        title="הורדה"
                        disabled={Boolean(file.id && isDownloading[file.id])}
                      >
                        {file.id && isDownloading[file.id] ? (
                          <div className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                        ) : (
                          <Download className="h-4 w-4" />
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        className="h-8 w-8 p-0"
                        onClick={() => {
                          setFileToRename(file)
                          setRenameValue(file.file_name || "")
                          setIsRenameModalOpen(true)
                        }}
                        title="שינוי שם"
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        className="h-8 w-8 p-0"
                        onClick={() => {
                          setFileToDelete(file)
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

      <ClientSelectModal
        triggerText=""
        onClientSelect={handleClientSelectForFiles}
        isOpen={showClientSelect}
        onClose={() => {
          setShowClientSelect(false)
          setPendingFiles(null)
        }}
      />

      <CustomModal
        isOpen={isDeleteModalOpen}
        onClose={() => setIsDeleteModalOpen(false)}
        title={t("trashMoveTitle")}
        description={t("trashMoveDescription", { item: fileToDelete?.file_name || t("trashTypeFile") })}
        onConfirm={handleDeleteConfirm}
        confirmText={t("trashMoveConfirm")}
        cancelText={t("cancel")}
      />

      <CustomModal
        isOpen={isRenameModalOpen}
        onClose={() => {
          setIsRenameModalOpen(false)
          setFileToRename(null)
        }}
        title="שינוי שם קובץ"
        onConfirm={handleRenameConfirm}
        confirmText="שמור"
        cancelText="בטל"
        isLoading={isRenaming}
      >
        <Input
          value={renameValue}
          onChange={(event) => setRenameValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault()
              handleRenameConfirm()
            }
          }}
          autoFocus
        />
      </CustomModal>
    </div>
    </ColumnFiltersProvider>
  )
}

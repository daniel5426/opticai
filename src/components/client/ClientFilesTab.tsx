import React from "react"
import type { ColumnFilters } from "@/lib/column-filters"
import { FilesTable } from "@/components/files-table"
import { LoadError } from "@/components/LoadError"
import { useParams } from "@tanstack/react-router"
import { useQueryClient } from "@tanstack/react-query"
import {
  clientQueryKeys,
  removeQueryItemById,
  useClientFilesQuery,
} from "@/hooks/client/useClientTabQueries"
import { syncSavedClientFile } from "@/hooks/client/clientTabCache"
import { File } from "@/lib/db/schema-interface"

interface ClientFilesTabProps {
  enabled?: boolean
}

export function ClientFilesTab({ enabled = true }: ClientFilesTabProps) {
  const { clientId } = useParams({ from: "/clients/$clientId" })
  const clientIdNum = Number(clientId)
  const queryClient = useQueryClient()
  const [columnFilters, setColumnFilters] = React.useState<ColumnFilters>({})
  const filesQuery = useClientFilesQuery(clientIdNum, enabled)
  const queryKey = clientQueryKeys.files(clientIdNum)

  const handleFileDeleted = (deletedFileId: number) => {
    queryClient.setQueryData<File[]>(queryKey, (current) =>
      removeQueryItemById(current, deletedFileId),
    )
  }

  const handleFileDeleteFailed = () => {
    queryClient.invalidateQueries({ queryKey })
  }

  const handleFileUpdated = (file: File) => {
    syncSavedClientFile(queryClient, file)
  }

  if (filesQuery.isError && !filesQuery.data) return <LoadError onRetry={() => void filesQuery.refetch()} />

  return (
    <FilesTable 
      data={filesQuery.data || []} 
      clientId={clientIdNum}
      columnFilters={columnFilters}
      onColumnFiltersChange={setColumnFilters}
      onFileUploaded={(file) => {
        if (file) {
          syncSavedClientFile(queryClient, file)
          return
        }
        queryClient.invalidateQueries({ queryKey })
      }}
      onFileUpdated={handleFileUpdated}
      onFileDeleted={handleFileDeleted}
      onFileDeleteFailed={handleFileDeleteFailed}
      loading={filesQuery.isLoading}
      fillHeight
    />
  )
} 

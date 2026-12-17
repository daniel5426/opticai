import React from "react"
import type { ColumnFilters } from "@/lib/column-filters"
import { ExamsTable } from "@/components/exams-table"
import { useParams } from "@tanstack/react-router"
import { useQueryClient } from "@tanstack/react-query"
import { useUser } from "@/contexts/UserContext"
import {
  clientQueryKeys,
  removeQueryItemById,
  useClientExamsQuery,
  useUsersQuery,
} from "@/hooks/client/useClientTabQueries"
import { OpticalExam } from "@/lib/db/schema-interface"
import { clientFullName } from "@/lib/client-name";

interface ClientExamsTabProps {
  enabled?: boolean
}

export function ClientExamsTab({ enabled = true }: ClientExamsTabProps) {
  const { clientId } = useParams({ from: "/clients/$clientId" })
  const clientIdNum = Number(clientId)
  const queryClient = useQueryClient()
  const { currentClinic } = useUser()
  const [columnFilters, setColumnFilters] = React.useState<ColumnFilters>({})
  const examsQuery = useClientExamsQuery(clientIdNum, "exam", enabled)
  const usersQuery = useUsersQuery(currentClinic?.id, enabled)
  const usersById = React.useMemo(() => {
    return new Map((usersQuery.data || []).map((user) => [user.id, user]))
  }, [usersQuery.data])
  const client = queryClient.getQueryData<any>(clientQueryKeys.client(clientIdNum))
  const clientName = clientFullName(client)
  const exams = React.useMemo(() => {
    return (examsQuery.data || []).map((exam) => {
      const user = exam.user_id ? usersById.get(exam.user_id) : undefined
      return {
        ...exam,
        username: user?.username || "",
        full_name: user?.full_name || "",
        clientName,
      }
    })
  }, [clientName, examsQuery.data, usersById])
  const queryKey = clientQueryKeys.exams(clientIdNum, "exam")

  const handleExamDeleted = (deletedExamId: number) => {
    queryClient.setQueryData<OpticalExam[]>(queryKey, (current) =>
      removeQueryItemById(current, deletedExamId),
    )
    queryClient.invalidateQueries({ queryKey: clientQueryKeys.ordersContext(clientIdNum) })
    queryClient.invalidateQueries({ queryKey: clientQueryKeys.examDates(clientIdNum) })
  }

  const handleExamDeleteFailed = () => {
    queryClient.invalidateQueries({ queryKey })
    queryClient.invalidateQueries({ queryKey: clientQueryKeys.ordersContext(clientIdNum) })
    queryClient.invalidateQueries({ queryKey: clientQueryKeys.examDates(clientIdNum) })
  }

  return (
    <ExamsTable 
      data={exams} 
      clientId={clientIdNum}
      columnFilters={columnFilters}
      onColumnFiltersChange={setColumnFilters}
      onExamDeleted={handleExamDeleted} 
      onExamDeleteFailed={handleExamDeleteFailed}
      loading={examsQuery.isLoading}
      onRetryLoad={examsQuery.isError && !examsQuery.data ? () => void examsQuery.refetch() : undefined}
      fillHeight
    />
  )
} 

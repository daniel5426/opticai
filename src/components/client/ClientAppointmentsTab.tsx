import React from "react"
import type { ColumnFilters } from "@/lib/column-filters"
import { useParams } from "@tanstack/react-router"
import { AppointmentsTable } from "@/components/appointments-table"
import { useQueryClient } from "@tanstack/react-query"
import {
  clientQueryKeys,
  removeQueryItemById,
  useClientAppointmentsQuery,
} from "@/hooks/client/useClientTabQueries"
import { syncSavedClientAppointment } from "@/hooks/client/clientTabCache"
import { Appointment } from "@/lib/db/schema-interface"

interface ClientAppointmentsTabProps {
  enabled?: boolean
}

export function ClientAppointmentsTab({ enabled = true }: ClientAppointmentsTabProps) {
  const { clientId } = useParams({ from: "/clients/$clientId" })
  const clientIdNum = Number(clientId)
  const queryClient = useQueryClient()
  const [columnFilters, setColumnFilters] = React.useState<ColumnFilters>({})
  const appointmentsQuery = useClientAppointmentsQuery(clientIdNum, enabled)
  const queryKey = clientQueryKeys.appointments(clientIdNum)

  const handleAppointmentChange = (appointment?: Appointment) => {
    if (appointment) {
      syncSavedClientAppointment(queryClient, appointment)
      return
    }
    queryClient.invalidateQueries({ queryKey })
  }

  const handleAppointmentDeleted = (deletedAppointmentId: number) => {
    queryClient.setQueryData<Appointment[]>(queryKey, (current) =>
      removeQueryItemById(current, deletedAppointmentId),
    )
  }

  const handleAppointmentDeleteFailed = () => {
    queryClient.invalidateQueries({ queryKey })
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" style={{scrollbarWidth: 'none'}}>
      <AppointmentsTable 
        data={appointmentsQuery.data || []} 
        clientId={clientIdNum}
        columnFilters={columnFilters}
        onColumnFiltersChange={setColumnFilters}
        onAppointmentChange={handleAppointmentChange} 
        onAppointmentDeleted={handleAppointmentDeleted}
        onAppointmentDeleteFailed={handleAppointmentDeleteFailed}
        loading={appointmentsQuery.isLoading}
        onRetryLoad={appointmentsQuery.isError && !appointmentsQuery.data ? () => void appointmentsQuery.refetch() : undefined}
        fillHeight
      />
    </div>
  )
} 

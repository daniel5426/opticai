import { apiClient } from '../api-client'
import { expectData } from '../api-error'
import { Appointment, CalendarEvent, Client, Settings, User } from './schema-interface'

export type DashboardHomeResponse = {
  calendar_revision?: number
  appointments: Appointment[]
  events: CalendarEvent[]
  clients: Client[]
  settings: Settings | null
  users: User[]
}

export async function getDashboardHome(
  clinicId: number,
  startDate?: string,
  endDate?: string
): Promise<DashboardHomeResponse> {
  const data = expectData(await apiClient.getDashboardHome(clinicId, startDate, endDate)) as DashboardHomeResponse
  return {
    calendar_revision: data?.calendar_revision,
    appointments: data?.appointments || [],
    events: data?.events || [],
    clients: data?.clients || [],
    settings: data?.settings || null,
    users: data?.users || []
  }
}



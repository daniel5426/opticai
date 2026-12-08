import { useQuery } from "@tanstack/react-query"
import { apiClient } from "@/lib/api-client"
import { useUser } from "@/contexts/UserContext"

export const recentClientsKey = (companyId?: number, clinicId?: number, userId?: number) =>
  ["recent-clients", companyId, clinicId, userId] as const

export function useRecentClients(open: boolean) {
  const { currentClinic, currentUser } = useUser()
  const clinicId = currentClinic?.id
  return useQuery({
    queryKey: recentClientsKey(currentClinic?.company_id, clinicId, currentUser?.id),
    enabled: open && !!clinicId && !!currentUser?.id,
    staleTime: 0,
    retry: false,
    queryFn: async () => {
      const response = await apiClient.getRecentClients(clinicId, 10)
      if (response.error) throw new Error(response.error)
      return response.data ?? []
    },
  })
}

import { useQuery } from "@tanstack/react-query"
import { apiClient } from "@/lib/api-client"
import { useUser } from "@/contexts/UserContext"

export const recentClientsKey = (companyId?: number, clinicId?: number, userId?: number) =>
  ["recent-clients", companyId, clinicId, userId] as const

/** The branch's shared list: refetched on every open, and while open so other stations' visits appear. */
export function useRecentClients(open: boolean) {
  const { currentClinic, currentUser } = useUser()
  const clinicId = currentClinic?.id
  return useQuery({
    queryKey: recentClientsKey(currentClinic?.company_id, clinicId, currentUser?.id),
    enabled: open && !!clinicId && !!currentUser?.id,
    staleTime: 0,
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
    retry: false,
    queryFn: async () => {
      const response = await apiClient.getRecentClients(clinicId, 10)
      if (response.error) throw new Error(response.error)
      return response.data ?? []
    },
  })
}

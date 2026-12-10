import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useUser } from "@/contexts/UserContext";
import { useNavigationGuard } from "@/contexts/NavigationGuardContext";
import { apiClient } from "@/lib/api-client";
import { authService } from "@/lib/auth/AuthService";
import type { Clinic } from "@/lib/db/schema-interface";

/** The company's active branches, and switching the whole app to one of them. */
export function useBranches() {
  const { currentUser, currentClinic } = useUser();
  const { runGuard } = useNavigationGuard();
  const companyId = currentUser?.company_id || currentClinic?.company_id;
  const query = useQuery({
    queryKey: ["mobile", "branches", companyId],
    enabled: Boolean(companyId),
    queryFn: async () => {
      const response = await apiClient.getClinicsByCompany(companyId!);
      if (response.error) throw new Error(response.error);
      return ((response.data || []) as Clinic[]).filter((clinic) => clinic.id && clinic.is_active !== false);
    },
  });
  const switchTo = useCallback(
    (clinic: Clinic) =>
      runGuard(() => {
        if (currentUser) authService.setClinicSession(clinic, currentUser);
      }),
    [currentUser, runGuard],
  );
  return { branches: query.data ?? [], companyId, isLoading: query.isLoading, isError: query.isError, retry: query.refetch, switchTo };
}

const key = (userId?: number) => `prysm:phone-branch-day:${userId}`;

/** A manager picks a branch once a day in each browser tab; a page refresh does not ask again. */
export function branchChosenToday(userId?: number, today = new Date()): boolean {
  try {
    return sessionStorage.getItem(key(userId)) === today.toDateString();
  } catch {
    return false;
  }
}

export function rememberBranchChosen(userId?: number, today = new Date()) {
  try {
    sessionStorage.setItem(key(userId), today.toDateString());
  } catch {
    // Without storage the picker simply shows again next time.
  }
}

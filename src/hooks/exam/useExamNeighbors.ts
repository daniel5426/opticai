import { useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { clientQueryKeys } from "@/hooks/client/useClientTabQueries";
import { examPageDataQueryKey, getExamPageData, getExamsByClientId } from "@/lib/db/exams-db";
import type { OpticalExam } from "@/lib/db/schema-interface";
import { examNeighbors } from "@/lib/exam-neighbors";

/** The exams before and after the one on screen, loaded ahead so opening them swaps the page in place. */
export function useExamNeighbors(clientId: number, examId: number | undefined, enabled: boolean) {
  const queryClient = useQueryClient();
  // The exam history tab's own list, so coming from it costs no request.
  const { data: exams } = useQuery<OpticalExam[]>({
    queryKey: clientQueryKeys.exams(clientId, "exam"),
    queryFn: () => getExamsByClientId(clientId, "exam"),
    enabled: enabled && clientId > 0,
  });
  const neighbors = useMemo(() => (enabled && exams ? examNeighbors(exams, examId) : null), [enabled, exams, examId]);
  const olderId = neighbors?.older?.id;
  const newerId = neighbors?.newer?.id;
  useEffect(() => {
    for (const id of [olderId, newerId]) {
      if (id) void queryClient.prefetchQuery({ queryKey: examPageDataQueryKey(id), queryFn: () => getExamPageData(id), staleTime: 60_000 });
    }
  }, [queryClient, olderId, newerId]);
  return { exams, neighbors };
}

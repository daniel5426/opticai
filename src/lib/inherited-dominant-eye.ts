import { normalizeDominantEye, type DominantEye } from "@/hooks/client/useClientDominantEye";
import type { OpticalExam } from "@/lib/db/schema-interface";

/**
 * An exam that records no dominant eye shows the client's: the one from their most recent exam
 * that records it, as the client sidebar shows. Read-time only: the exam keeps no value until the
 * user saves it.
 */
export function inheritedDominantEye(
  exam: Pick<OpticalExam, "dominant_eye"> | null | undefined,
  clientExams: Array<Pick<OpticalExam, "dominant_eye">> | null | undefined,
): DominantEye | undefined {
  if (!exam || normalizeDominantEye(exam.dominant_eye)) return undefined;
  for (const other of clientExams || []) {
    const eye = normalizeDominantEye(other.dominant_eye);
    if (eye) return eye;
  }
  return undefined;
}

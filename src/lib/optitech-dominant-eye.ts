import { normalizeDominantEye, type DominantEye } from "@/hooks/client/useClientDominantEye";
import { optitechExamKind } from "@/lib/optitech-exam-tabs";
import type { OpticalExam } from "@/lib/db/schema-interface";

/**
 * OptiTech records the dominant eye on few glasses checks and never on contact-lens checks.
 * An imported exam that has none shows the client's dominant eye from their most recent exam
 * that records one (the rule the client sidebar and new exams use). Read-time only: the exam
 * keeps no value until the user saves it.
 */
export function optitechInheritedDominantEye(
  exam: Pick<OpticalExam, "test_name" | "dominant_eye"> | null | undefined,
  clientExams: Array<Pick<OpticalExam, "dominant_eye">> | null | undefined,
): DominantEye | undefined {
  if (!exam || !optitechExamKind(exam) || normalizeDominantEye(exam.dominant_eye)) return undefined;
  for (const other of clientExams || []) {
    const eye = normalizeDominantEye(other.dominant_eye);
    if (eye) return eye;
  }
  return undefined;
}

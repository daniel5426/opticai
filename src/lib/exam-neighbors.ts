import type { OpticalExam } from "@/lib/db/schema-interface";

/** Newest first. Exams of one day keep the order they were created in; exams without a date are the oldest. */
export const byExamDateDesc = (a: Pick<OpticalExam, "id" | "exam_date">, b: Pick<OpticalExam, "id" | "exam_date">) =>
  String(b.exam_date || "").slice(0, 10).localeCompare(String(a.exam_date || "").slice(0, 10)) || (b.id || 0) - (a.id || 0);

export interface ExamNeighbors {
  older?: OpticalExam;
  newer?: OpticalExam;
}

/**
 * The exams on both sides of one exam. An exam that is not saved yet comes after all the others.
 * Null when there is nowhere to go: no other exams, or an exam the client's list does not hold.
 */
export function examNeighbors(exams: OpticalExam[], examId: number | undefined): ExamNeighbors | null {
  const sorted = exams.filter((exam) => exam.id).sort(byExamDateDesc);
  if (examId === undefined) return sorted.length ? { older: sorted[0] } : null;
  const position = sorted.findIndex((exam) => exam.id === examId);
  if (position < 0 || sorted.length < 2) return null;
  return { older: sorted[position + 1], newer: sorted[position - 1] };
}

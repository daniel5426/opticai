import { optitechExamKind } from "@/lib/optitech-exam-tabs";
import type { OpticalExam } from "@/lib/db/schema-interface";

// Earlier OptiTech imports wrote the exam comment as "Comments: …".
const COMMENTS_LABEL = /^Comments:[ \t]*/;

/**
 * An imported OptiTech exam's data with its notes as written in OptiTech, without the
 * English "Comments:" label the import put before them. Read-time only; other exams are unchanged.
 */
export function withOptitechNotesUnlabeled(
  exam: Pick<OpticalExam, "test_name" | "source_test_name"> | null | undefined,
  examData: Record<string, any>,
): Record<string, any> {
  if (!optitechExamKind(exam) || !examData || typeof examData !== "object") return examData;
  let changed = false;
  const next: Record<string, any> = { ...examData };
  for (const [key, block] of Object.entries(examData)) {
    if (!(key === "notes" || key.startsWith("notes-")) || !block || typeof block.note !== "string") continue;
    if (!COMMENTS_LABEL.test(block.note)) continue;
    next[key] = { ...block, note: block.note.replace(COMMENTS_LABEL, "") };
    changed = true;
  }
  return changed ? next : examData;
}

/** An exam page as every view of the exam reads it: with the import's notes label removed. */
export function examPageView<T extends { exam?: any; instances?: any[] } | undefined>(page: T): T {
  return page && optitechExamKind(page.exam)
    ? { ...page, instances: (page.instances || []).map(entry => ({ ...entry, exam_data: withOptitechNotesUnlabeled(page.exam, entry?.exam_data) })) }
    : page;
}

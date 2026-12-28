import type { TFunction } from "i18next";
import type { OpticalExam } from "@/lib/db/schema-interface";
import { importedExamName } from "@/lib/opticplus-cards";

type NamedExam = Pick<OpticalExam, "test_name" | "type" | "layout_names">;

export interface ExamNameParts {
  /** The exam's own name, which a name typed by the user always is. */
  main: string;
  /** Layouts the exam also holds, in tab order. Empty unless it holds more than one. */
  others: string[];
  /** Whether `main` is itself one of the exam's layouts, so the others were added to it. */
  added: boolean;
}

/** An exam's name and the layouts beside it. Same rule as full_exam_name in backend/services/exam_names.py. */
export function examNameParts(t: TFunction, exam: NamedExam): ExamNameParts {
  const held = exam.layout_names ?? [];
  const names = held.filter((name): name is string => Boolean(name));
  const stored = exam.test_name?.trim() ?? "";
  if (!stored) return { main: names[0] ?? "", others: names.slice(1), added: true };
  const main = importedExamName(t, stored, exam.type);
  if (held.length < 2) return { main, others: [], added: false };
  const own = names.indexOf(stored);
  if (own >= 0) names.splice(own, 1);
  // An imported part has no layout name; the exam's name stands for it.
  return { main, others: names, added: own >= 0 || names.length < held.length };
}

/** "A + B" for an exam holding layouts A and B, "Custom (A + B)" when it was given a name of its own. */
export function fullExamName(t: TFunction, exam: NamedExam): string {
  const { main, others, added } = examNameParts(t, exam);
  if (!others.length) return main;
  return added ? [main, ...others].join(" + ") : `${main} (${others.join(" + ")})`;
}

/** Every stored name the exam type filter finds this exam by. */
export const examTypeNames = (exam: NamedExam): string[] =>
  [exam.test_name, ...(exam.layout_names ?? [])].filter((name): name is string => Boolean(name));

/** What to store for a name typed over a translated one: typing the shown name back keeps the import's own. */
export function examNameToStore(t: TFunction, typed: string, exam?: Pick<OpticalExam, "test_name" | "type"> | null): string {
  const loaded = exam?.test_name;
  return loaded && typed.trim() === importedExamName(t, loaded, exam.type) ? loaded : typed;
}

/** A deleted exam's label starts with its stored name, which for an imported exam is a key. */
export const trashedExamLabel = (t: TFunction, label: string) =>
  label.replace(/^.+?(?= \+ | \(|$)/, (name) => importedExamName(t, name, "exam"));

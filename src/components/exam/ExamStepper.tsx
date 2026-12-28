import React, { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useExamNeighbors } from "@/hooks/exam/useExamNeighbors";
import type { OpticalExam } from "@/lib/db/schema-interface";
import { formatIsoDate } from "@/lib/iso-date";
import { ExamHistoryMenu } from "./ExamHistoryMenu";
import { StepArrow } from "./shared/StepArrow";

// Opening an exam mounts a new page, so an arrow pressed from the keyboard takes the focus back there.
// The header may mount more than once on the way, so the request lasts until the page has settled.
let refocus: { toward: "older" | "newer"; examId: number; until: number } | null = null;
const SETTLE_MS = 3000;

interface ExamStepperProps {
  clientId: number;
  /** Undefined for an exam that is not saved yet. */
  examId?: number;
  onOpenExam?: (examId: number) => void;
  /** The date of the exam on screen, between the arrows. */
  children: React.ReactNode;
  /** The date is plain text, so pressing it opens the list of exams. A date field gets a small arrow for that. */
  dateIsText?: boolean;
}

/** The exam's date between arrows to the client's previous and next exams. */
export function ExamStepper({ clientId, examId, onOpenExam, children, dateIsText = false }: ExamStepperProps) {
  const { t } = useTranslation();
  const { exams, neighbors } = useExamNeighbors(clientId, examId, Boolean(onOpenExam));
  const ref = useRef<HTMLDivElement>(null);
  const ready = Boolean(neighbors);
  useEffect(() => {
    if (!ready || !refocus || refocus.examId !== examId || Date.now() > refocus.until || document.activeElement !== document.body) return;
    ref.current?.querySelector<HTMLElement>(`[data-step=${refocus.toward}]`)?.focus();
  }, [ready, examId]);

  const arrow = (toward: "older" | "newer", target?: OpticalExam) => (
    <StepArrow
      toward={toward}
      atEnd={!target}
      label={target
        ? t(`examList.step.${toward}`, { date: target.exam_date ? formatIsoDate(target.exam_date) : "—" })
        : t(`examList.step.${toward === "older" ? "first" : "last"}`)}
      onStep={(event) => {
        refocus = event.detail === 0 ? { toward, examId: target!.id!, until: Date.now() + SETTLE_MS } : null;
        onOpenExam!(target!.id!);
      }}
    />
  );
  return (
    <div ref={ref} role="group" aria-label={t("examList.step.label")} className="flex shrink-0 items-center gap-0.5">
      {neighbors && arrow("older", neighbors.older)}
      {neighbors && exams && dateIsText ? (
        <ExamHistoryMenu exams={exams} examId={examId} onOpenExam={onOpenExam!} date={children} />
      ) : (
        <>
          {children}
          {neighbors && exams && <ExamHistoryMenu exams={exams} examId={examId} onOpenExam={onOpenExam!} />}
        </>
      )}
      {neighbors && arrow("newer", neighbors.newer)}
    </div>
  );
}

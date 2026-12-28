import React, { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Eye } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { examPageDataQueryKey, getExamPageData } from "@/lib/db/exams-db";
import type { OpticalExam } from "@/lib/db/schema-interface";
import { byExamDateDesc } from "@/lib/exam-neighbors";
import { fullExamName } from "@/lib/exam-names";
import { formatIsoDate } from "@/lib/iso-date";
import { useAppLocale } from "@/localization/use-app-locale";
import { cn } from "@/utils/tailwind";
import { ExamPreviewModal } from "./ExamPreviewModal";

type ListedExam = OpticalExam & { full_name?: string; username?: string };

interface ExamHistoryMenuProps {
  exams: OpticalExam[];
  /** Undefined for an exam that is not saved yet. */
  examId?: number;
  onOpenExam: (examId: number) => void;
  /** The date as text, which opens the list itself. Without it, an arrow beside the date field does. */
  date?: React.ReactNode;
}

/** Every exam of the client by date, to open one or look at it without leaving the exam on screen. */
export function ExamHistoryMenu({ exams, examId, onOpenExam, date }: ExamHistoryMenuProps) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [previewId, setPreviewId] = useState<number | null>(null);
  const sorted = useMemo<ListedExam[]>(() => exams.filter((exam) => exam.id).sort(byExamDateDesc), [exams]);
  const yearOf = (exam?: OpticalExam) => exam?.exam_date?.slice(0, 4) ?? "—";
  const severalYears = yearOf(sorted[0]) !== yearOf(sorted[sorted.length - 1]);

  // The exam on screen may hold unsaved changes, so it is not offered as a preview.
  const previewable = sorted.filter((exam) => exam.id !== examId);
  const position = previewable.findIndex((exam) => exam.id === previewId);

  const load = (id: number) =>
    void queryClient.prefetchQuery({ queryKey: examPageDataQueryKey(id), queryFn: () => getExamPageData(id), staleTime: 60_000 });
  const openExam = (id: number) => {
    setOpen(false);
    setPreviewId(null);
    if (id !== examId) onOpenExam(id);
  };

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            title={t("examList.history.open")}
            aria-label={date ? undefined : t("examList.history.open")}
            className={cn(
              "focus-visible:ring-ring hover:bg-accent data-[state=open]:bg-accent inline-flex shrink-0 items-center gap-1 rounded-md transition-colors focus-visible:ring-2 focus-visible:outline-none",
              date ? "h-7 px-1.5" : "text-muted-foreground hover:text-foreground size-6 justify-center",
            )}
          >
            {date}
            <ChevronDown className={cn("text-muted-foreground size-3.5 transition-transform duration-200 motion-reduce:transition-none", open && "rotate-180")} aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="center"
          sideOffset={8}
          dir={direction}
          className="w-80 overflow-hidden rounded-xl p-0"
          onOpenAutoFocus={(event) => {
            // Start at the exam on screen, which may be far down a long list.
            const current = (event.currentTarget as HTMLElement).querySelector<HTMLElement>("[aria-current]");
            if (!current) return;
            event.preventDefault();
            current.focus({ preventScroll: true });
            current.scrollIntoView?.({ block: "nearest" });
          }}
        >
          <div className="flex items-baseline justify-between px-4 pt-3 pb-2">
            <span className="text-sm font-medium">{t("examList.history.title")}</span>
            <span className="text-muted-foreground text-xs tabular-nums">{sorted.length}</span>
          </div>
          <ul className="max-h-[min(24rem,60vh)] overflow-y-auto px-1.5 pb-1.5" style={{ scrollbarWidth: "thin" }}>
            {sorted.map((exam, index) => {
              const id = exam.id!;
              const current = id === examId;
              const details = [fullExamName(t, exam), exam.full_name || exam.username].filter(Boolean).join(" · ");
              const shownDate = exam.exam_date ? formatIsoDate(exam.exam_date) : "—";
              return (
                <React.Fragment key={id}>
                  {severalYears && (index === 0 || yearOf(exam) !== yearOf(sorted[index - 1])) ? (
                    <li className="text-muted-foreground px-2.5 pt-2 pb-1 text-[11px] font-medium tabular-nums">{yearOf(exam)}</li>
                  ) : null}
                  <li
                    className={cn("flex items-center rounded-lg pe-1 transition-colors", current ? "bg-primary/8" : "hover:bg-muted/70")}
                    onPointerEnter={() => !current && load(id)}
                    onFocus={() => !current && load(id)}
                  >
                    <button
                      type="button"
                      aria-current={current || undefined}
                      onClick={() => openExam(id)}
                      className="focus-visible:ring-ring min-w-0 flex-1 rounded-lg px-2.5 py-2 text-start focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
                    >
                      <span className="flex items-center gap-2">
                        <span className={cn("text-sm font-medium tabular-nums", current && "text-primary")} dir="ltr">{shownDate}</span>
                        {current && <span className="text-primary text-[11px]">{t("examList.history.current")}</span>}
                      </span>
                      {details && <span className="text-muted-foreground block truncate text-xs" title={details}>{details}</span>}
                    </button>
                    {!current && (
                      <button
                        type="button"
                        aria-label={`${t("examList.preview")} · ${shownDate}`}
                        title={t("examList.preview")}
                        onClick={() => { setOpen(false); setPreviewId(id); }}
                        className="text-muted-foreground hover:text-foreground hover:bg-background focus-visible:ring-ring inline-flex size-8 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:ring-2 focus-visible:outline-none"
                      >
                        <Eye className="size-4" aria-hidden="true" />
                      </button>
                    )}
                  </li>
                </React.Fragment>
              );
            })}
          </ul>
        </PopoverContent>
      </Popover>
      {previewId !== null && (
        <ExamPreviewModal
          isOpen
          examId={previewId}
          // Back to the list, to look at another one.
          onClose={() => { setPreviewId(null); setOpen(true); }}
          onOpenExam={() => openExam(previewId)}
          hasPrev={position > 0}
          hasNext={position >= 0 && position < previewable.length - 1}
          onPrev={() => setPreviewId(previewable[position - 1].id!)}
          onNext={() => setPreviewId(previewable[position + 1].id!)}
        />
      )}
    </>
  );
}

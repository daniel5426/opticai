import React from "react";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { OpticalExam } from "@/lib/db/schema-interface";
import { examNameParts, fullExamName } from "@/lib/exam-names";
import { useAppLocale } from "@/localization/use-app-locale";

/** An exam's name in a table row, with a badge for the other layouts it holds. */
export function ExamNameCell({ exam }: { exam: Pick<OpticalExam, "test_name" | "type" | "layout_names"> }) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const { main, others, added } = examNameParts(t, exam);
  const name = <span className="max-w-72 min-w-0 truncate" dir="auto" title={others.length ? undefined : main}>{main}</span>;
  if (!others.length) return <div className="flex min-w-0 items-center">{name}</div>;

  return (
    <div className="flex min-w-0 items-center gap-2">
      {name}
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge
            variant="secondary"
            tabIndex={0}
            role="note"
            aria-label={fullExamName(t, exam)}
            className="text-muted-foreground max-w-44 shrink cursor-help font-normal focus-visible:outline-none"
          >
            {added && <Plus aria-hidden="true" className="shrink-0" />}
            <span className="min-w-0 truncate" dir="auto">{others[0]}</span>
            {others.length > 1 && <span className="shrink-0 tabular-nums" dir="ltr">+{others.length - 1}</span>}
          </Badge>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={6} dir={direction} className="max-w-80 px-3 py-2 text-start">
          <div className="font-medium break-words">{main}</div>
          <ul className="mt-1 space-y-0.5">
            {others.map((other, index) => (
              <li key={index} className="flex items-start gap-1.5 break-words">
                <span aria-hidden="true" className="opacity-60">{added ? "+" : "•"}</span>
                <span className="min-w-0">{other}</span>
              </li>
            ))}
          </ul>
        </TooltipContent>
      </Tooltip>
    </div>
  );
}

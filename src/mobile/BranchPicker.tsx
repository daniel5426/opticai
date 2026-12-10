import React from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { useUser } from "@/contexts/UserContext";
import type { Clinic } from "@/lib/db/schema-interface";
import { useAppLocale } from "@/localization/use-app-locale";
import { cn } from "@/utils/tailwind";

/** Flat colors that carry white letters in light and dark mode. */
const TILE_COLORS = ["#2952a3", "#1f7a5c", "#a8501f", "#6a3fa0", "#a3324a"];

/** The branch's first letters: "סניף תל אביב" → "תא". The word "branch" itself says nothing. */
export function branchInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const telling = words.length > 1 ? words.filter((word) => !/^(סניף|מרפאת|branch|clinic|succursale)$/i.test(word)) : words;
  return (telling.length ? telling : words).slice(0, 2).map((word) => Array.from(word)[0]).join("").toUpperCase();
}

/** "Which branch?" — one large tile per branch, like choosing a profile. */
export function BranchPicker({
  branches,
  loading,
  failed,
  onRetry,
  onPick,
  onOverview,
  onClose,
}: {
  branches: Clinic[];
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  onPick: (branch: Clinic) => void;
  onOverview: () => void;
  /** Present when switching branch, absent on entry, where a branch has to be chosen. */
  onClose?: () => void;
}) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const { currentUser, currentClinic } = useUser();
  const firstName = (currentUser?.full_name || currentUser?.username || "").trim().split(/\s+/)[0];

  return (
    <div
      role="dialog"
      data-refresh-safe
      aria-modal="true"
      aria-labelledby="branch-picker-title"
      dir={direction}
      className="bg-background no-scrollbar animate-in fade-in fixed inset-0 z-40 overflow-y-auto overscroll-contain"
    >
      <div className="relative mx-auto flex min-h-full max-w-md flex-col px-6 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
        <div className="flex h-10 justify-end">
          {onClose && (
            <button type="button" onClick={onClose} aria-label={t("mobile.close")} className="bg-foreground/6 grid size-10 place-items-center rounded-full">
              <X className="size-5" aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="my-auto py-6">
          <p className="text-muted-foreground text-center text-base">{firstName ? t("mobile.hello", { name: firstName }) : " "}</p>
          <h1 id="branch-picker-title" className="mt-1 mb-9 text-center text-2xl font-semibold text-balance">{t("mobile.whichBranch")}</h1>

          {failed ? (
            <div className="text-center">
              <p className="text-muted-foreground mb-4">{t("mobile.branchesFailed")}</p>
              <button type="button" onClick={onRetry} className="bg-primary text-primary-foreground inline-flex min-h-11 items-center gap-2 rounded-xl px-5 font-medium">
                {t("tryAgain")}
              </button>
            </div>
          ) : (
            <ul className="flex flex-wrap justify-center gap-x-6 gap-y-7">
              {loading
                ? [0, 1, 2, 3].map((index) => (
                    <li key={index} className="w-32 space-y-3"><Skeleton className="size-32 rounded-lg" /><Skeleton className="mx-auto h-4 w-20" /></li>
                  ))
                : branches.map((branch, index) => {
                    const current = branch.id === currentClinic?.id;
                    return (
                      <li key={branch.id} className="w-32">
                        <button type="button" onClick={() => onPick(branch)} aria-current={current || undefined} className="group w-full text-center outline-none">
                          <span
                            className={cn(
                              "relative grid size-32 place-items-center rounded-lg text-4xl font-semibold text-white group-active:opacity-80",
                              "group-focus-visible:ring-ring group-focus-visible:ring-4",
                              current && "ring-foreground ring-offset-background ring-2 ring-offset-3",
                            )}
                            style={{ background: TILE_COLORS[index % TILE_COLORS.length] }}
                            aria-hidden="true"
                          >
                            {branchInitials(branch.name)}
                          </span>
                          <span className="mt-3 line-clamp-2 block text-base leading-tight font-medium">{branch.name}</span>
                          {branch.location && <span className="text-muted-foreground mt-0.5 block truncate text-sm">{branch.location}</span>}
                        </button>
                      </li>
                    );
                  })}
            </ul>
          )}
        </div>
        <button type="button" onClick={onOverview} className="text-muted-foreground mx-auto inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-base">
          {t("mobile.companyOverview")}
        </button>
      </div>
    </div>
  );
}

import React from "react";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAppLocale } from "@/localization/use-app-locale";
import { cn } from "@/utils/tailwind";

interface StepArrowProps {
  /** Older records are where reading starts: the right side in Hebrew, the left in English and French. */
  toward: "older" | "newer";
  /** Says where the arrow leads, or why it leads nowhere. */
  label: string;
  /** Nothing further this way. The arrow stays, so its tooltip can say so. */
  atEnd?: boolean;
  loading?: boolean;
  onStep: (event: React.MouseEvent<HTMLButtonElement>) => void;
  className?: string;
  buttonRef?: React.Ref<HTMLButtonElement>;
}

/** One step along a client's records by date. The exam header and the Old Refraction card share it. */
export function StepArrow({ toward, label, atEnd = false, loading = false, onStep, className, buttonRef }: StepArrowProps) {
  const { direction } = useAppLocale();
  const Icon = loading ? Loader2 : (toward === "older") === (direction === "rtl") ? ChevronRight : ChevronLeft;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          ref={buttonRef}
          type="button"
          data-step={toward}
          aria-label={label}
          aria-disabled={atEnd || loading || undefined}
          onClick={(event) => {
            if (!atEnd && !loading) onStep(event);
          }}
          className={cn(
            "focus-visible:ring-ring inline-flex size-6 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:ring-2 focus-visible:outline-none",
            atEnd ? "text-muted-foreground/35 cursor-default" : "text-muted-foreground hover:bg-accent hover:text-foreground",
            className,
          )}
        >
          <Icon className={cn("size-4", loading && "size-3.5 animate-spin")} aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent dir={direction} sideOffset={4}>{label}</TooltipContent>
    </Tooltip>
  );
}

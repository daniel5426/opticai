import React from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { useAppLocale } from "@/localization/use-app-locale";
import { cn } from "@/utils/tailwind";

/** A bottom sheet: title, a body that scrolls, and an optional action bar that stays within thumb reach. */
export function PhoneSheet({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  locked = false,
  bodyClassName,
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** Keeps the sheet open while something is being saved. */
  locked?: boolean;
  bodyClassName?: string;
}) {
  const { direction } = useAppLocale();
  const { t } = useTranslation();
  return (
    <Drawer open={open} onOpenChange={(next) => !next && !locked && onClose()} dismissible={!locked}>
      <DrawerContent
        dir={direction}
        {...(description ? {} : { "aria-describedby": undefined })}
        className="mx-auto max-w-xl rounded-t-3xl! outline-none border-t-0! data-[vaul-drawer-direction=bottom]:max-h-[92dvh]! [&>div:first-child]:mt-2.5 [&>div:first-child]:h-1.5 [&>div:first-child]:w-10"
      >
        <div className="flex items-start gap-3 px-5 pt-3 pb-2">
          <div className="min-w-0 flex-1 text-start">
            <DrawerTitle className="text-lg leading-tight break-words">{title}</DrawerTitle>
            {description && <DrawerDescription className="mt-1">{description}</DrawerDescription>}
          </div>
          <DrawerClose
            disabled={locked}
            aria-label={t("mobile.close")}
            className="bg-muted text-muted-foreground grid size-9 shrink-0 place-items-center rounded-full"
          >
            <X className="size-4.5" aria-hidden="true" />
          </DrawerClose>
        </div>
        <div
          className={cn(
            "no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-1 pb-4",
            !footer && "pb-[calc(1.25rem+env(safe-area-inset-bottom))]",
            bodyClassName,
          )}
        >
          {children}
        </div>
        {footer && (
          <div className="border-border/60 flex gap-2 border-t px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">{footer}</div>
        )}
      </DrawerContent>
    </Drawer>
  );
}

/** Text of 16px and up, or iOS zooms the page in when the field gets focus. */
export const phoneFieldClassName =
  "bg-foreground/5 text-foreground placeholder:text-muted-foreground focus-visible:ring-ring h-12 w-full min-w-0 appearance-none rounded-xl border-0 px-3.5 text-start text-base outline-none focus-visible:ring-2 disabled:opacity-60";

export function PhoneField({ label, htmlFor, children, className }: { label: string; htmlFor: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <label htmlFor={htmlFor} className="text-muted-foreground block text-sm">{label}</label>
      {children}
    </div>
  );
}

/** One choice out of a few, as a row of equal buttons. */
export function PhoneSegments<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: NoInfer<T> | undefined;
  options: readonly { value: T; label: string }[];
  onChange: (value: NoInfer<T>) => void;
  label: string;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("bg-foreground/6 flex rounded-xl p-1", className)}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "min-h-9 min-w-0 flex-1 truncate rounded-lg px-1.5 text-sm transition-colors",
            value === option.value ? "bg-card text-foreground font-semibold shadow-sm" : "text-muted-foreground",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

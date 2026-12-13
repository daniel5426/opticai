import React from "react";
import { useTranslation } from "react-i18next";
import { Check, CheckCheck, type LucideIcon } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { useAppLocale } from "@/localization/use-app-locale";
import { cn } from "@/utils/tailwind";

/** Null or missing means unknown: nobody recorded it yet. */
export type AppointmentStatus = { confirmed?: boolean | null; arrived?: boolean | null };
export type AppointmentStatusField = keyof AppointmentStatus;

/**
 * The mark an appointment shows, read like message ticks: one tick once the client confirmed,
 * a green double tick once they arrived. Nothing while neither is a "yes".
 */
export function appointmentStatusIcon(status: AppointmentStatus): { icon: LucideIcon; key: "arrived" | "confirmed" } | null {
  if (status.arrived === true) return { icon: CheckCheck, key: "arrived" };
  if (status.confirmed === true) return { icon: Check, key: "confirmed" };
  return null;
}

const FIELDS: AppointmentStatusField[] = ["confirmed", "arrived"];

/**
 * A click that only closes the popover does nothing else: without this, a click on the
 * calendar beside it would also offer a new appointment there.
 */
function swallowNextClick(event: { target: EventTarget | null }) {
  // A status icon, this one or another, still opens or closes its popover.
  if ((event.target as Element | null)?.closest?.("[data-appointment-status]")) return;
  const stop = (event: Event) => {
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener("click", stop, { capture: true, once: true });
  // A press that ends in a drag, not a click, must not eat a later click.
  window.setTimeout(() => window.removeEventListener("click", stop, { capture: true }), 600);
}

/** The two yes/no switches; an unrecorded one carries a small question mark. */
export function AppointmentStatusSwitches({
  status,
  onChange,
  className,
}: {
  status: AppointmentStatus;
  onChange: (field: AppointmentStatusField, value: boolean) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <div className={className}>
      {FIELDS.map((field) => {
        const value = status[field];
        return (
          <label key={field} className="hover:bg-muted/60 flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5">
            <span className="flex-1">{t(`appointmentStatus.${field}Question`)}</span>
            {value == null && (
              <span
                className="text-muted-foreground bg-muted flex size-4 items-center justify-center rounded-full text-[10px] font-medium"
                title={t("appointmentStatus.unknown")}
                aria-hidden="true"
              >
                ?
              </span>
            )}
            <Switch
              checked={value === true}
              aria-label={t(`appointmentStatus.${field}Question`)}
              onCheckedChange={(checked) => onChange(field, checked)}
            />
          </label>
        );
      })}
    </div>
  );
}

/**
 * The mark on an appointment card, which opens the switches. `tone` is the card's text color.
 * With nothing to show it stays out of sight, and `reveal` decides whether it then appears
 * on hover (a pointer) or not at all (a phone, which has the switches in the appointment's sheet).
 * Clicks stay here, so the card under it neither opens nor starts a drag.
 */
export function AppointmentStatusControl({
  status,
  onChange,
  tone = "light",
  reveal = "hover",
  className,
  onOpenChange,
}: {
  status: AppointmentStatus;
  onChange: (field: AppointmentStatusField, value: boolean) => void;
  tone?: "light" | "dark";
  reveal?: "hover" | "never";
  className?: string;
  /** Lets the calendar close its own menus when this opens. */
  onOpenChange?: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const mark = appointmentStatusIcon(status);
  if (!mark && reveal === "never") return null;
  const Icon = mark?.icon ?? Check;
  const label = [
    status.confirmed === true && t("appointmentStatus.confirmed"),
    status.arrived === true && t("appointmentStatus.arrived"),
  ].filter(Boolean).join(" · ") || t("appointmentStatus.unknown");
  const stop = (event: React.SyntheticEvent) => event.stopPropagation();

  return (
    // React events from the portalled popover bubble through here too, so stop them all here.
    <span className="contents" onClick={stop} onMouseDown={stop} onPointerDown={stop} onDoubleClick={stop} onContextMenu={stop}>
      <Popover onOpenChange={onOpenChange}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`${t("appointmentStatus.title")}: ${label}`}
            title={label}
            data-appointment-status={mark?.key ?? "unknown"}
            className={cn(
              "flex h-4 min-w-4 shrink-0 cursor-pointer items-center justify-center rounded-full px-0.5 shadow-xs transition-[opacity,background-color] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 data-[state=open]:opacity-100",
              mark?.key === "arrived" && "bg-white text-emerald-600",
              mark?.key === "confirmed" && (tone === "light" ? "bg-white/25 text-white" : "bg-black/10 text-black/75"),
              !mark && "opacity-0 shadow-none group-hover:opacity-100",
              !mark && (tone === "light" ? "bg-black/10 text-white/70 hover:bg-black/20" : "bg-black/5 text-black/45 hover:bg-black/10"),
              className,
            )}
          >
            <Icon className="size-3" strokeWidth={2.75} aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={6}
          className="w-auto min-w-44 p-1.5 text-sm"
          dir={direction}
          onPointerDownOutside={swallowNextClick}
        >
          <AppointmentStatusSwitches status={status} onChange={onChange} />
        </PopoverContent>
      </Popover>
    </span>
  );
}

/** Whether the client confirmed and arrived: one quiet line with the calendar's tick and two switches. */
export function AppointmentStatusRow({
  status,
  onChange,
}: {
  status: AppointmentStatus;
  onChange: (field: AppointmentStatusField, value: boolean) => void;
}) {
  const { t } = useTranslation();
  const mark = appointmentStatusIcon(status);
  const Mark = mark?.icon;
  return (
    <div
      className="border-border/60 bg-muted/40 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border px-3 py-2"
      data-appointment-status-row
    >
      <div className="text-muted-foreground flex min-w-0 flex-1 items-center gap-2 text-xs font-medium">
        <span
          className={`flex size-5 shrink-0 items-center justify-center rounded-full ${
            mark?.key === "arrived"
              ? "bg-emerald-500/15 text-emerald-600"
              : mark
                ? "bg-primary/10 text-primary"
                : "bg-muted text-muted-foreground"
          }`}
          aria-hidden="true"
        >
          {Mark ? <Mark className="size-3" strokeWidth={2.75} /> : <span className="text-[10px]">?</span>}
        </span>
        {t("appointmentStatus.title")}
      </div>
      {/* A little in from the far edge, with room between the two answers. */}
      <div className="flex items-center gap-10 sm:me-8">
        {(["confirmed", "arrived"] as const).map((field) => (
          <label key={field} className="flex cursor-pointer items-center gap-2.5 text-sm">
            {t(`appointmentStatus.${field}Question`)}
            <Switch
              checked={status[field] === true}
              aria-label={t(`appointmentStatus.${field}Question`)}
              onCheckedChange={(checked) => onChange(field, checked)}
            />
          </label>
        ))}
      </div>
    </div>
  );
}

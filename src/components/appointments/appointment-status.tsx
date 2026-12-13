import React from "react";
import { useTranslation } from "react-i18next";
import { Check, HelpCircle, UserCheck, UserX, X, type LucideIcon } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { useAppLocale } from "@/localization/use-app-locale";
import { cn } from "@/utils/tailwind";

/** Null or missing means unknown: nobody recorded it yet. */
export type AppointmentStatus = { confirmed?: boolean | null; arrived?: boolean | null };
export type AppointmentStatusField = keyof AppointmentStatus;

/** What the appointment's icon shows: whether they arrived once that is known, else whether they confirmed. */
export function appointmentStatusIcon(status: AppointmentStatus): { icon: LucideIcon; key: string } {
  if (status.arrived === true) return { icon: UserCheck, key: "arrived" };
  if (status.arrived === false) return { icon: UserX, key: "notArrived" };
  if (status.confirmed === true) return { icon: Check, key: "confirmed" };
  if (status.confirmed === false) return { icon: X, key: "notConfirmed" };
  return { icon: HelpCircle, key: "unknown" };
}

const FIELDS: AppointmentStatusField[] = ["confirmed", "arrived"];

/**
 * A small icon on an appointment showing whether the client confirmed and arrived.
 * Clicking it opens two switches that save at once. Clicks stay here, so the card under it
 * neither opens nor starts a drag.
 */
export function AppointmentStatusControl({
  status,
  onChange,
  className,
}: {
  status: AppointmentStatus;
  onChange: (field: AppointmentStatusField, value: boolean) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const { icon: Icon, key } = appointmentStatusIcon(status);
  const label = t(`appointmentStatus.${key}`);
  const stop = (event: React.SyntheticEvent) => event.stopPropagation();

  return (
    // React events from the portalled popover bubble through here too, so stop them all here.
    <span className="contents" onClick={stop} onMouseDown={stop} onPointerDown={stop} onDoubleClick={stop} onContextMenu={stop}>
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`${t("appointmentStatus.title")}: ${label}`}
            title={label}
            data-appointment-status={key}
            className={cn(
              "flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-1",
              className,
            )}
          >
            <Icon className="size-3" strokeWidth={2.5} aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" sideOffset={6} className="w-auto min-w-44 p-1.5" dir={direction}>
          {FIELDS.map((field) => {
            const value = status[field];
            return (
              <label
                key={field}
                className="hover:bg-muted/60 flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-sm"
              >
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
        </PopoverContent>
      </Popover>
    </span>
  );
}

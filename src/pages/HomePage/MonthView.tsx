import React from "react";
import { format, isToday } from "date-fns";
import { getDateLocale } from "@/localization/date-locale";
import { useAppLocale } from "@/localization/use-app-locale";
import { useTranslation } from "react-i18next";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { CalendarHoliday } from "@/lib/clinic-holidays";
import { Appointment, CalendarEvent, User } from "@/lib/db/schema-interface";
import { CalendarView } from "./types";
import { formatAppointmentTime } from "./utils";

interface MonthViewProps {
  visibleDates: Date[];
  currentDate: Date;
  getAppointmentsForDate: (date: Date) => Appointment[];
  /** The type shown; by default the name kept on the appointment. */
  getExamName?: (appointment: Appointment) => string | undefined;
  getEventsForDate: (date: Date) => CalendarEvent[];
  onEventClick: (event: CalendarEvent) => void;
  currentUser: User | null;
  holidaysByDate: Record<string, CalendarHoliday>;
  onDateClick: (date: Date) => void;
  onViewChange: (view: CalendarView) => void;
}

export function MonthView({
  visibleDates,
  currentDate,
  getAppointmentsForDate,
  getExamName = (appointment) => appointment.exam_name,
  getEventsForDate,
  onEventClick,
  currentUser,
  holidaysByDate,
  onDateClick,
  onViewChange,
}: MonthViewProps) {
  const { locale } = useAppLocale();
  const { t } = useTranslation();
  const dateLocale = getDateLocale(locale);
  return (
    <div className="grid grid-cols-7 gap-0">
      {/* Day headers */}
      {visibleDates.slice(0, 7).map((date) => (
        <div
          key={date.toISOString()}
          className="border-b p-2 text-center text-sm font-medium"
        >
          {format(date, "EEEEE", { locale: dateLocale })}
        </div>
      ))}

      {/* Month grid */}
      {visibleDates.map((date, index) => {
        const dayAppointments = getAppointmentsForDate(date);
        const isCurrentMonth = date.getMonth() === currentDate.getMonth();
        const isCurrentDay = isToday(date);
        const dayBorderClass = [
          index % 7 !== 0 ? "border-r" : "",
          index < visibleDates.length - 7 ? "border-b" : "",
        ]
          .filter(Boolean)
          .join(" ");

        return (
          <div
            key={index}
            className={`min-h-[120px] p-1 ${dayBorderClass} relative ${
              !isCurrentMonth ? "bg-muted/30 text-muted-foreground" : ""
            } ${isCurrentDay ? "bg-primary/5" : ""} hover:bg-muted/50 cursor-pointer`}
            onClick={() => {
              onDateClick(date);
              onViewChange("day");
            }}
          >
            <div className="relative">
              <div
                className={`text-sm ${isCurrentDay ? "text-primary font-bold" : ""}`}
              >
                {format(date, "d")}
              </div>
              {(() => {
                const dateStr = format(date, "yyyy-MM-dd");
                const vac = [
                  ...(currentUser?.system_vacation_dates || []),
                  ...(currentUser?.added_vacation_dates || []),
                ].includes(dateStr);
                if (vac) {
                  return (
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="absolute top-0 left-0 h-2 w-2 rounded-full bg-red-500" />
                        </TooltipTrigger>
                        <TooltipContent side="top" align="start">
                          {t("vacationDay")}
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  );
                }
                const holiday = holidaysByDate[dateStr];
                if (holiday) {
                  return (
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="absolute top-0 left-0 h-2 w-2 rounded-full bg-blue-500" />
                        </TooltipTrigger>
                        <TooltipContent side="top" align="start">
                          {holiday.name}
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  );
                }
                return null;
              })()}
            </div>
            <div className="mt-1 space-y-1">
              {getEventsForDate(date).map((event) => (
                <button
                  key={`event-${event.id}`}
                  type="button"
                  className={`block w-full truncate rounded border p-1 text-start text-xs ${event.from_google
                    ? "border-sky-300 bg-sky-50 text-sky-950 dark:border-sky-700 dark:bg-sky-950/60 dark:text-sky-100"
                    : "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-100"}`}
                  title={`${formatAppointmentTime(event.time)} - ${event.text || t("calendarEventFromGoogle")}`}
                  onClick={(clickEvent) => {
                    clickEvent.stopPropagation();
                    onEventClick(event);
                  }}
                >
                  {formatAppointmentTime(event.time)} {event.text || t("calendarEventFromGoogle")}
                </button>
              ))}
              {dayAppointments.slice(0, 3).map((appointment) => (
                <div
                  key={appointment.id}
                  className="bg-primary/20 text-primary truncate rounded p-1 text-xs"
                  title={`${formatAppointmentTime(appointment.time || "")} - ${getExamName(appointment) ?? ""}`}
                >
                  {formatAppointmentTime(appointment.time || "")}{" "}
                  {getExamName(appointment)}
                </div>
              ))}
              {dayAppointments.length > 3 && (
                <div className="text-muted-foreground text-xs">
                  +{dayAppointments.length - 3} {t("moreAppointments")}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

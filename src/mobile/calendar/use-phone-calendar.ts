import { useCallback, useEffect, useMemo, useState } from "react";
import { addDays, format, parseISO, startOfWeek } from "date-fns";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { flattenActiveExamLayouts } from "@/components/appointments/exam-layouts";
import { useUser } from "@/contexts/UserContext";
import { useSettings } from "@/hooks/useSettings";
import { apiClient } from "@/lib/api-client";
import { clientFullName } from "@/lib/client-name";
import { holidaysByDate, type CalendarHoliday } from "@/lib/clinic-holidays";
import { appointmentSaveErrorMessage, saveAppointmentStatusField, updateAppointment } from "@/lib/db/appointments-db";
import { saveCalendarEvent } from "@/lib/db/calendar-events-db";
import type { DashboardHomeResponse } from "@/lib/db/dashboard-db";
import { getAllExamLayouts } from "@/lib/db/exam-layouts-db";
import type { Appointment, CalendarEvent, Client, User } from "@/lib/db/schema-interface";
import { createUserColorMap, isUserOnVacation } from "@/pages/HomePage/utils";
import type { AppointmentStatusField } from "@/components/appointments/appointment-status";
import { clock, minutesOf, type CalendarItem } from "./day-layout";

const REFRESH_MS = 4000;
const DEFAULT_COLOR = "#3b82f6";
export const isoDay = (date: Date) => format(date, "yyyy-MM-dd");

/** The weeks loaded around a day. They start on a fixed grid, so moving between days rarely loads anything. */
export function weeksAround(day: Date) {
  const week = startOfWeek(day, { weekStartsOn: 0 });
  // Four-week blocks counted from a fixed Sunday.
  const weeks = Math.round((week.getTime() - new Date(2024, 0, 7).getTime()) / (7 * 86_400_000));
  const start = addDays(week, -7 * (((weeks % 4) + 4) % 4));
  return { start: isoDay(addDays(start, -7)), end: isoDay(addDays(start, 41)) };
}

/** The clinic's calendar on a phone: the same data, live updates and saves as the desktop calendar. */
export function usePhoneCalendar(day: Date, range: { start: string; end: string }, paused: boolean) {
  const { t } = useTranslation();
  const { currentUser, currentClinic } = useUser();
  const { settings } = useSettings();
  const queryClient = useQueryClient();
  const clinicId = currentClinic?.id;
  const key = useMemo(() => ["mobile", "calendar", clinicId, range.start, range.end], [clinicId, range.start, range.end]);
  const [saving, setSaving] = useState(0);

  const query = useQuery({
    queryKey: key,
    enabled: Boolean(clinicId),
    staleTime: 60_000,
    queryFn: async () => {
      const response = await apiClient.getDashboardHome(clinicId!, range.start, range.end);
      if (response.error || !response.data) throw new Error(response.error || "calendar");
      return response.data as DashboardHomeResponse;
    },
  });
  const data = query.data;
  const revision = data?.calendar_revision;

  // The cheap check the desktop calendar uses, so a change on any computer shows here within seconds.
  useEffect(() => {
    if (!clinicId || revision === undefined || paused || saving) return;
    let disposed = false;
    let checking = false;
    const check = async () => {
      if (checking || document.hidden) return;
      checking = true;
      try {
        const response = await apiClient.getDashboardCalendarRevision(clinicId);
        if (!disposed && response.data && response.data.calendar_revision !== revision) {
          await queryClient.invalidateQueries({ queryKey: ["mobile", "calendar", clinicId] });
        }
      } catch (error) {
        console.debug("Could not check calendar updates", error);
      } finally {
        checking = false;
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), REFRESH_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [clinicId, revision, paused, saving, queryClient]);

  const layouts = useQuery({
    queryKey: ["mobile", "exam-layouts", clinicId],
    enabled: Boolean(clinicId),
    queryFn: async () => flattenActiveExamLayouts(await getAllExamLayouts(clinicId!)),
  }).data;

  const year = day.getFullYear();
  const holidays = useQuery({
    queryKey: ["mobile", "holidays", clinicId, year],
    enabled: Boolean(clinicId),
    queryFn: async () => {
      const response = await apiClient.getClinicHolidays(clinicId!, year);
      if (response.error) throw new Error(response.error);
      return holidaysByDate((response.data || []) as CalendarHoliday[]);
    },
  }).data;

  const users = useMemo<User[]>(() => {
    const list = data?.users || [];
    return currentUser?.id && !list.some((user) => user.id === currentUser.id) ? [...list, currentUser] : list;
  }, [data?.users, currentUser]);
  const activeSettings = settings?.clinic_id === clinicId ? settings : data?.settings || settings;
  const defaultDuration = activeSettings?.appointment_duration || 30;

  const clients = useMemo(() => new Map((data?.clients || []).map((client) => [client.id!, client])), [data?.clients]);

  const itemsByDay = useMemo(() => {
    const userColors = createUserColorMap(users);
    const userNames = new Map(users.map((user) => [user.id, user.full_name || user.username]));
    const layoutColors = new Map((layouts || []).map((layout) => [layout.id, layout.appointment_color]));
    const days = new Map<string, CalendarItem[]>();
    const add = (item: CalendarItem) => days.set(item.date, [...(days.get(item.date) || []), item]);
    for (const appointment of data?.appointments || []) {
      const start = minutesOf(appointment.time);
      if (!appointment.date || start === null) continue;
      add({
        key: `appointment-${appointment.id}`,
        kind: "appointment",
        source: appointment,
        date: appointment.date.slice(0, 10),
        start,
        duration: appointment.duration || defaultDuration,
        title: clientFullName(clients.get(appointment.client_id)) || appointment.client_full_name || t("mobile.unnamedClient"),
        subtitle: [appointment.exam_name, userNames.get(appointment.user_id)].filter(Boolean).join(" · "),
        color:
          (appointment.exam_layout_id && layoutColors.get(appointment.exam_layout_id)) ||
          (appointment.user_id && userColors.get(appointment.user_id)) ||
          DEFAULT_COLOR,
      });
    }
    for (const event of data?.events || []) {
      const start = minutesOf(event.time);
      if (start === null) continue;
      add({
        key: `event-${event.id}`,
        kind: "event",
        source: event,
        date: event.date.slice(0, 10),
        start,
        duration: event.duration,
        title: event.text || t(event.from_google ? "calendarEventFromGoogle" : "calendarEventLabel"),
        subtitle: t(event.from_google ? "calendarEventFromGoogle" : "calendarEventLabel"),
        color: event.from_google ? DEFAULT_COLOR : "",
      });
    }
    for (const items of days.values()) items.sort((a, b) => a.start - b.start || a.key.localeCompare(b.key));
    return days;
  }, [data?.appointments, data?.events, clients, users, layouts, defaultDuration, t]);

  /** Shows a saved record at once; the revision check brings the rest. */
  const keep = useCallback(
    (change: { appointment?: Appointment; event?: CalendarEvent; client?: Client; removeAppointment?: number; removeEvent?: number }) =>
      queryClient.setQueriesData<DashboardHomeResponse>({ queryKey: ["mobile", "calendar", clinicId] }, (old) => {
        if (!old) return old;
        const merge = <T extends { id?: number }>(list: T[], next?: T, removed?: number) => {
          const current = next ? list.find((row) => row.id === next.id) : undefined;
          const rest = list.filter((row) => row.id !== next?.id && row.id !== removed);
          return next ? [...rest, { ...current, ...next }] : rest;
        };
        return {
          ...old,
          appointments: merge(old.appointments || [], change.appointment, change.removeAppointment),
          events: merge(old.events || [], change.event, change.removeEvent),
          clients: merge(old.clients || [], change.client),
        };
      }),
    [queryClient, clinicId],
  );

  /** Holds the live updates while something is being saved, so an older copy cannot flash back. */
  const whileSaving = useCallback(async <T,>(work: () => Promise<T>): Promise<T> => {
    setSaving((count) => count + 1);
    try {
      return await work();
    } finally {
      setSaving((count) => count - 1);
    }
  }, []);

  const onVacation = useCallback((userId?: number, date?: string) => isUserOnVacation(users, userId, date), [users]);

  /** Moves or resizes an item right away, and puts it back if the clinic's calendar refuses. */
  const reschedule = useCallback(
    async (item: CalendarItem, to: { date: string; start: number; duration: number }, undoable = true) => {
      if (to.date === item.date && to.start === item.start && to.duration === item.duration) return;
      if (item.kind === "appointment" && to.date !== item.date && onVacation(item.source.user_id, to.date)) {
        toast.error(t("mobile.examinerOnVacation"));
        return;
      }
      const changes = { date: to.date, time: clock(to.start), duration: to.duration };
      const before = item.source;
      const show = (source: Appointment | CalendarEvent) =>
        keep(item.kind === "appointment" ? { appointment: source as Appointment } : { event: source as CalendarEvent });
      // A refresh already on its way carries the old time and would flash it back.
      await queryClient.cancelQueries({ queryKey: ["mobile", "calendar", clinicId] });
      show({ ...before, ...changes });
      const saved = await whileSaving(async () => {
        if (item.kind === "appointment") {
          const appointment = await updateAppointment(item.source, changes);
          if (!appointment) toast.error(appointmentSaveErrorMessage(t("mobile.moveFailed")));
          return appointment;
        }
        const { event } = await saveCalendarEvent({ ...item.source, ...changes });
        if (!event) toast.error(t("calendarEventSaveFailed"));
        return event;
      });
      if (!saved) {
        show(before);
        return;
      }
      show({ ...before, ...saved } as Appointment | CalendarEvent);
      // Somebody else may have moved it meanwhile and the user kept that time.
      const start = minutesOf(saved.time) ?? to.start;
      const duration = saved.duration ?? to.duration;
      const moved = { ...item, date: saved.date?.slice(0, 10) ?? to.date, start, duration, source: { ...before, ...saved } } as CalendarItem;
      toast.success(t("mobile.savedAt", { time: `\u2066${clock(start)}–${clock(start + duration)}\u2069` }), {
        id: "phone-calendar",
        ...(undoable && {
          action: { label: t("undo"), onClick: () => void reschedule(moved, { date: item.date, start: item.start, duration: item.duration }, false) },
        }),
      });
    },
    [clinicId, keep, onVacation, queryClient, t, whileSaving],
  );

  /** Saves whether the client confirmed or arrived at once, and puts it back if the save fails. */
  const setStatus = useCallback(
    async (appointment: Appointment, field: AppointmentStatusField, value: boolean) => {
      const id = appointment.id;
      if (!id) return;
      const filter = { queryKey: ["mobile", "calendar", clinicId] };
      const saved = await whileSaving(async () => {
        await queryClient.cancelQueries(filter);
        return saveAppointmentStatusField(id, field, appointment[field] ?? null, value, (next) => {
          queryClient.setQueriesData<DashboardHomeResponse>(filter, (old) => old && {
            ...old,
            appointments: old.appointments.map((row) => row.id === id ? { ...row, [field]: next } : row),
          });
        });
      });
      if (!saved) toast.error(t("appointmentStatus.saveFailed"));
    },
    [clinicId, queryClient, t, whileSaving],
  );

  return {
    clinicId,
    isLoading: query.isLoading,
    isError: query.isError && !data,
    retry: query.refetch,
    itemsByDay,
    appointments: data?.appointments || [],
    clients,
    users,
    layouts: layouts || [],
    holidays: holidays || {},
    defaultDuration,
    workStart: minutesOf(activeSettings?.work_start_time) ?? 8 * 60,
    workEnd: minutesOf(activeSettings?.work_end_time) ?? 18 * 60,
    keep,
    whileSaving,
    onVacation,
    reschedule,
    setStatus,
  };
}

export type PhoneCalendar = ReturnType<typeof usePhoneCalendar>;
export const fromIso = (value: string) => parseISO(value.slice(0, 10));

import React, {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
} from "react";
import { SiteHeader } from "@/components/site-header";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { NewClientAppointmentModal } from "@/components/appointments/new-client-appointment-modal";
import { ClientWarningModal } from "@/components/ClientWarningModal";
import { LoadError } from "@/components/LoadError";
import { useNewClientAppointment } from "@/hooks/client/useNewClientAppointment";
import { useRequestKey } from "@/hooks/shared/useRequestKey";
import { flattenActiveExamLayouts } from "@/components/appointments/exam-layouts";
import {
  Loader2,
  Clipboard,
  Copy,
  Move,
  Play,
  StickyNote,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import {
  appointmentFormChanges,
  appointmentSaveErrorMessage,
  saveAppointmentStatusField,
  createAppointment,
  updateAppointment,
  deleteAppointment,
} from "@/lib/db/appointments-db";
import { getClientById } from "@/lib/db/clients-db";
import { getAllExamLayouts } from "@/lib/db/exam-layouts-db";
import { requireValidDates, saveErrorMessage } from "@/lib/save-error-message";
import { getDashboardHome } from "@/lib/db/dashboard-db";
import { deleteCalendarEvent, saveCalendarEvent } from "@/lib/db/calendar-events-db";
import {
  Appointment,
  CalendarEvent,
  Client,
  ExamLayout,
  Settings,
  User,
} from "@/lib/db/schema-interface";
import {
  format,
  startOfMonth,
  endOfMonth,
  startOfWeek,
  endOfWeek,
  addDays,
  addWeeks,
  subWeeks,
  addMonths,
  subMonths,
  isSameDay,
  subDays,
} from "date-fns";
import { ClientSelectModal } from "@/components/ClientSelectModal";
import { toast } from "sonner";
import { useUser } from "@/contexts/UserContext";
import { useNavigate } from "@tanstack/react-router";
import {
  CalendarView,
  AppointmentBlock,
  DragData,
  DragPosition,
  ResizeData,
} from "./HomePage/types";
import {
  timeToMinutes,
  minutesToTime,
  getAppointmentEndTime,
  getAppointmentTimeRange,
  createUserColorMap,
  isUserOnVacation as isUserOnVacationUtil,
} from "./HomePage/utils";
import { CalendarHeader } from "./HomePage/CalendarHeader";
import { StatisticsSidebar } from "./HomePage/StatisticsSidebar";
import { MonthView } from "./HomePage/MonthView";
import { WeekDayView } from "./HomePage/WeekDayView";
import { AppointmentModal } from "./HomePage/AppointmentModal";
import { durationAfterLayoutChange, findAppointmentConflict, startAfterBusy } from "@/lib/appointment-duration";
import { clientFullName } from "@/lib/client-name";
import { EventModal } from "./HomePage/EventModal";
import { useAppointmentBlocks } from "./HomePage/useAppointmentBlocks";
import { useDragAndResize } from "./HomePage/useDragAndResize";
import { readStoredHourHeight, storeHourHeight } from "./HomePage/calendar-zoom";
import { useSettings } from "@/hooks/useSettings";
import { apiClient } from "@/lib/api-client";
import type { AppointmentStatusField } from "@/components/appointments/appointment-status";
import { CalendarHoliday, holidaysByDate } from "@/lib/clinic-holidays";
import { useTranslation } from "react-i18next";
import { useAppLocale } from "@/localization/use-app-locale";

const CALENDAR_REFRESH_MS = 4000;

export default function HomePage() {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const [currentDate, setCurrentDate] = useState<Date>(new Date());
  const [view, setView] = useState<CalendarView>("week");
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);
  const [isSavingEvent, setIsSavingEvent] = useState(false);
  const [clients, setClients] = useState<Client[]>([]);
  const [dashboardSettings, setDashboardSettings] = useState<Settings | null>(
    null,
  );
  const [activeExamLayouts, setActiveExamLayouts] = useState<ExamLayout[]>([]);
  const [calendarHolidays, setCalendarHolidays] = useState<CalendarHoliday[]>(
    [],
  );
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const { currentUser, currentClinic } = useUser();
  const { settings } = useSettings();
  const navigate = useNavigate();

  const [users, setUsers] = useState<User[]>([]);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [selectedTimeSlot, setSelectedTimeSlot] = useState<{
    date: Date;
    time: string;
  }>({ date: new Date(), time: "" });
  const [formData, setFormData] = useState<Omit<Appointment, "id">>({
    client_id: 0,
    user_id: currentUser?.id,
    date: undefined,
    time: undefined,
    duration: 30,
    exam_name: undefined,
    exam_layout_id: null,
    note: undefined,
  });

  useEffect(() => {
    if (currentUser?.id) {
      setFormData((prev) => ({ ...prev, user_id: currentUser.id }));
      setNewClientFormData((prev) => ({ ...prev, user_id: currentUser.id }));
    }
  }, [currentUser?.id]);

  useEffect(() => {
    const loadExamLayouts = async () => {
      if (!currentClinic?.id) {
        setActiveExamLayouts([]);
        return;
      }
      try {
        const layouts = await getAllExamLayouts(currentClinic.id);
        setActiveExamLayouts(flattenActiveExamLayouts(layouts));
      } catch (error) {
        console.error("Error loading exam layouts:", error);
        toast.error(t("saveStatus.loadError"), { id: "form-lists-load" });
      }
    };
    loadExamLayouts();
  }, [currentClinic?.id]);

  const [isClientSelectOpen, setIsClientSelectOpen] = useState(false);
  const [isNewClientAppointmentOpen, setIsNewClientAppointmentOpen] =
    useState(false);
  const [selectedClient, setSelectedClient] = useState<Client | null>(null);
  const [editingAppointment, setEditingAppointment] =
    useState<Appointment | null>(null);
  const [copiedAppointment, setCopiedAppointment] =
    useState<Appointment | null>(null);
  const [movingAppointment, setMovingAppointment] =
    useState<Appointment | null>(null);
  const [selectedAppointmentForCopy, setSelectedAppointmentForCopy] =
    useState<Appointment | null>(null);
  const [slotMenu, setSlotMenu] = useState<{
    x: number;
    y: number;
    date: Date;
    time: string;
  } | null>(null);
  const [appointmentMenu, setAppointmentMenu] = useState<{
    x: number;
    y: number;
    appointment: Appointment;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const appointmentKey = useRequestKey();
  useEffect(() => {
    if (isCreateModalOpen) appointmentKey.renew();
  }, [appointmentKey.renew, isCreateModalOpen]);
  const pasteRef = useRef({ slot: "", key: "" });
  // The edit form as it opened, so only what the user changed is saved.
  const openedFormRef = useRef<Partial<Appointment>>({});
  // Status saves in flight; live refreshes wait for them so an older copy cannot flash back.
  const [statusSaves, setStatusSaves] = useState(0);
  const [newClientFormData, setNewClientFormData] = useState({
    first_name: "",
    last_name: "",
    phone_mobile: "",
    email: "",
    user_id: currentUser?.id,
    date: "",
    time: "",
    duration: 30,
    exam_name: "",
    exam_layout_id: null as number | null,
    note: "",
    confirmed: null as boolean | null,
    arrived: null as boolean | null,
  });
  const newClientAppointment = useNewClientAppointment({
    open: isNewClientAppointmentOpen,
    clinicId: currentClinic?.id,
    onSaved: ({ client, appointment }) => {
      setClients((prev) => (prev.some((item) => item.id === client.id) ? prev : [...prev, client]));
      setAppointments((prev) => [...prev.filter((item) => item.id !== appointment.id), appointment]);
      closeAllDialogs();
    },
  });

  const calendarRef = useRef<HTMLDivElement | null>(null);
  const [hourHeight, setHourHeight] = useState(readStoredHourHeight);
  useEffect(() => storeHourHeight(hourHeight), [hourHeight]);
  const calendarMoveScopeRef = useRef<HTMLDivElement | null>(null);
  const loadedStartRef = useRef<Date | null>(null);
  const loadedEndRef = useRef<Date | null>(null);
  const loadedClinicIdRef = useRef<number | null>(null);
  const calendarRevisionRef = useRef<number | undefined>(undefined);
  const loadRequestRef = useRef(0);

  const calendarHolidayMap = useMemo(
    () => holidaysByDate(calendarHolidays),
    [calendarHolidays],
  );

  useEffect(() => {
    if (!currentClinic?.id) {
      setCalendarHolidays([]);
      return;
    }
    let cancelled = false;
    const year = currentDate.getFullYear();
    const years = [year - 1, year, year + 1];
    void Promise.all(
      years.map(async (targetYear) => {
        const response = await apiClient.getClinicHolidays(
          currentClinic.id,
          targetYear,
        );
        if (response.error) throw new Error(response.error);
        return response.data || [];
      }),
    )
      .then((results) => {
        if (cancelled) return;
        setCalendarHolidays(results.flat());
      })
      .catch((error) => {
        if (!cancelled) console.error("Error loading clinic holidays:", error);
      });
    return () => {
      cancelled = true;
    };
  }, [currentClinic?.id, currentDate.getFullYear()]);

  const loadData = useCallback(
    async (startDate: Date, endDate: Date, shouldApply?: () => boolean) => {
      const request = shouldApply ? loadRequestRef.current : ++loadRequestRef.current;
      try {
        if (!shouldApply) {
          setLoading(true);
          setLoadFailed(false);
        }

        if (currentClinic?.id) {
          const s = format(startDate, "yyyy-MM-dd");
          const e = format(endDate, "yyyy-MM-dd");

          const data = await getDashboardHome(currentClinic.id, s, e);
          // Another branch or period was opened while this one was loading.
          if (request !== loadRequestRef.current) return;
          if (shouldApply && (!shouldApply() || data.calendar_revision === undefined)) return;
          calendarRevisionRef.current = data.calendar_revision;
          setAppointments(data.appointments);
          setEvents(data.events);
          setClients(data.clients);
          setDashboardSettings(data.settings);
          const mergedUsers = (() => {
            const list = data.users || [];
            if (currentUser?.id && !list.some((u) => u.id === currentUser.id)) {
              return [...list, currentUser as User];
            }
            return list;
          })();
          setUsers(mergedUsers);
          loadedStartRef.current = startDate;
          loadedEndRef.current = endDate;
          loadedClinicIdRef.current = currentClinic.id;
        }
      } catch (error) {
        console.error("Error loading dashboard data:", error);
        // A failed background check keeps the calendar on screen; a failed load must not look like free days.
        if (!shouldApply && request === loadRequestRef.current) setLoadFailed(true);
      } finally {
        if (!shouldApply && request === loadRequestRef.current) setLoading(false);
      }
    },
    [currentClinic?.id, currentUser],
  );

  useEffect(() => {
    if (!currentClinic?.id) return;

    const desiredStart = startOfMonth(subMonths(currentDate, 6));
    const desiredEnd = endOfMonth(addMonths(currentDate, 6));

    const needsLoad =
      loadedClinicIdRef.current !== currentClinic.id ||
      !loadedStartRef.current ||
      !loadedEndRef.current ||
      currentDate < loadedStartRef.current ||
      currentDate > loadedEndRef.current;

    if (needsLoad) {
      loadData(desiredStart, desiredEnd);
    } else {
      setLoadFailed(false);
    }
  }, [currentClinic?.id, currentDate, loadData]);

  useEffect(() => {
    const handleAppointmentCreated = (event: Event) => {
      const appointment = (event as CustomEvent<{ appointment?: Appointment }>)
        .detail?.appointment;
      if (!appointment?.id) return;
      setAppointments((current) =>
        current.some((item) => item.id === appointment.id)
          ? current
          : [...current, appointment],
      );
    };
    window.addEventListener("appointmentsChanged", handleAppointmentCreated);
    return () =>
      window.removeEventListener(
        "appointmentsChanged",
        handleAppointmentCreated,
      );
  }, []);

  useEffect(() => {
    // An existing appointment keeps its own examiner.
    if (!isClientSelectOpen && selectedClient && !editingAppointment) {
      // Ensure default examiner is current user when opening create modal
      setFormData((prev) => ({
        ...prev,
        user_id: currentUser?.id || prev.user_id,
      }));
      setIsCreateModalOpen(true);
    }
  }, [isClientSelectOpen, selectedClient, currentUser?.id, editingAppointment]);

  // Ensure the default examiner in the modal is the current user when modal opens without client selection path (e.g., editing or direct open)
  useEffect(() => {
    if (isCreateModalOpen && !formData.user_id && currentUser?.id) {
      setFormData((prev) => ({ ...prev, user_id: currentUser.id }));
    }
  }, [isCreateModalOpen, currentUser?.id]);

  useEffect(() => {
    if (!isCreateModalOpen && !isClientSelectOpen) {
      // Use requestAnimationFrame instead of setTimeout for smoother cleanup
      requestAnimationFrame(() => {
        document.body.focus();
        const backdrops = document.querySelectorAll("[data-radix-portal]");
        backdrops.forEach((backdrop) => {
          if (backdrop.innerHTML === "") {
            backdrop.remove();
          }
        });
      });
    }
  }, [isCreateModalOpen, isClientSelectOpen]);

  const activeSettings = settings || dashboardSettings;
  const WORK_START = activeSettings?.work_start_time || "08:00";
  const WORK_END = activeSettings?.work_end_time || "18:00";
  const APPOINTMENT_DURATION = activeSettings?.appointment_duration || 30;
  const BREAK_START = activeSettings?.break_start_time || "";
  const BREAK_END = activeSettings?.break_end_time || "";

  // Memoized user color mapping with conflict resolution
  const userColorMap = useMemo(() => {
    return createUserColorMap(users);
  }, [users]);

  // Helper function to get user color (now memoized)
  const getUserColor = useCallback(
    (userId?: number) => {
      if (!userId) return "#3b82f6";
      return userColorMap.get(userId) || "#3b82f6";
    },
    [userColorMap],
  );

  const layoutColors = useMemo(
    () => new Map(activeExamLayouts.filter((layout) => layout.appointment_color).map((layout) => [layout.id, layout.appointment_color!])),
    [activeExamLayouts],
  );
  const getAppointmentColor = useCallback(
    (appointment: Appointment) =>
      (appointment.exam_layout_id && layoutColors.get(appointment.exam_layout_id)) || getUserColor(appointment.user_id),
    [layoutColors, getUserColor],
  );

  // Get appointment duration (from database or default)
  const getAppointmentDuration = useCallback(
    (appointment: Appointment) => {
      return appointment.duration || APPOINTMENT_DURATION;
    },
    [APPOINTMENT_DURATION],
  );

  // Navigation functions
  const navigateCalendar = useCallback(
    (direction: "prev" | "next") => {
      if (view === "day") {
        setCurrentDate(
          direction === "next"
            ? addDays(currentDate, 1)
            : subDays(currentDate, 1),
        );
      } else if (view === "week") {
        setCurrentDate(
          direction === "next"
            ? addWeeks(currentDate, 1)
            : subWeeks(currentDate, 1),
        );
      } else if (view === "month") {
        setCurrentDate(
          direction === "next"
            ? addMonths(currentDate, 1)
            : subMonths(currentDate, 1),
        );
      }
    },
    [view, currentDate],
  );

  const goToToday = useCallback(() => {
    setCurrentDate(new Date());
  }, []);

  // Memoized visible dates to prevent recalculation on every render
  const visibleDates = useMemo(() => {
    if (view === "day") {
      return [currentDate];
    } else if (view === "week") {
      const start = startOfWeek(currentDate, { weekStartsOn: 0 });
      return Array.from({ length: 7 }, (_, i) => addDays(start, i));
    } else {
      const start = startOfMonth(currentDate);
      const end = endOfMonth(currentDate);
      const startWeek = startOfWeek(start, { weekStartsOn: 0 });
      const endWeek = endOfWeek(end, { weekStartsOn: 0 });
      const days = [];
      let current = startWeek;
      while (current <= endWeek) {
        days.push(current);
        current = addDays(current, 1);
      }
      return days;
    }
  }, [currentDate, view]);

  // Vacation helper
  const isUserOnVacation = useCallback(
    (userId?: number, dateStr?: string) => {
      return isUserOnVacationUtil(users, userId, dateStr);
    },
    [users],
  );

  // Memoized appointments grouped by date for performance
  const appointmentsByDate = useMemo(() => {
    if (!appointments.length) return new Map<string, Appointment[]>();

    const dateMap = new Map<string, Appointment[]>();

    appointments.forEach((appointment) => {
      if (!appointment.date) return;
      try {
        const dateStr = format(new Date(appointment.date), "yyyy-MM-dd");
        if (!dateMap.has(dateStr)) {
          dateMap.set(dateStr, []);
        }
        dateMap.get(dateStr)!.push(appointment);
      } catch {
        // Invalid date, skip
      }
    });

    return dateMap;
  }, [appointments]);

  const eventsByDate = useMemo(() => {
    const dateMap = new Map<string, CalendarEvent[]>();
    for (const event of events) {
      const day = event.date.slice(0, 10);
      dateMap.set(day, [...(dateMap.get(day) || []), event]);
    }
    for (const dayEvents of dateMap.values()) dayEvents.sort((a, b) => a.time.localeCompare(b.time));
    return dateMap;
  }, [events]);

  const getEventsForDate = useCallback(
    (date: Date) => eventsByDate.get(format(date, "yyyy-MM-dd")) || [],
    [eventsByDate],
  );

  // Optimized function to get appointments for a specific date
  const getAppointmentsForDate = useCallback(
    (date: Date) => {
      const dateStr = format(date, "yyyy-MM-dd");
      return appointmentsByDate.get(dateStr) || [];
    },
    [appointmentsByDate],
  );

  const { workStartMinutes, workEndMinutes } = useMemo(() => {
    let start = timeToMinutes(WORK_START);
    let end = timeToMinutes(WORK_END);
    if (view !== 'month') {
      for (const date of visibleDates) {
        for (const appointment of getAppointmentsForDate(date)) {
          const at = timeToMinutes(appointment.time || '');
          if (!Number.isFinite(at) || at < 0 || at >= 1440) continue;
          if (at < start) start = Math.floor(at / 60) * 60;
          const endsAt = at + getAppointmentDuration(appointment);
          if (endsAt > end) end = Math.min(1440, Math.ceil(endsAt / 60) * 60);
        }
        for (const event of getEventsForDate(date)) {
          const at = timeToMinutes(event.time);
          if (!Number.isFinite(at) || at < 0 || at >= 1440) continue;
          if (at < start) start = Math.floor(at / 60) * 60;
          const endsAt = at + event.duration;
          if (endsAt > end) end = Math.min(1440, Math.ceil(endsAt / 60) * 60);
        }
      }
    }
    return { workStartMinutes: start, workEndMinutes: end };
  }, [WORK_START, WORK_END, view, visibleDates, getAppointmentsForDate, getAppointmentDuration, getEventsForDate]);
  const totalWorkMinutes = Math.max(0, workEndMinutes - workStartMinutes);

  // Memoized client lookup for performance
  const clientsMap = useMemo(() => {
    if (!clients.length) return new Map<number, Client>();

    const map = new Map<number, Client>();
    clients.forEach((client) => {
      if (client.id) {
        map.set(client.id, client);
      }
    });
    return map;
  }, [clients]);

  // Drag and resize functionality
  const {
    draggedData,
    draggedBlockId,
    dragPosition,
    resizeData,
    suppressClickRef,
    handleMouseDown,
    handleResizeStart,
  } = useDragAndResize({
    hourHeight,
    calendarRef,
    workStartMinutes,
    workEndMinutes,
    getAppointmentDuration,
    isUserOnVacation,
    visibleDates,
    updateAppointment,
    setAppointments,
  });

  useEffect(() => {
    const clinicId = currentClinic?.id;
    if (!clinicId || loading || saving || statusSaves || newClientAppointment.saving || editingAppointment || movingAppointment || draggedData || resizeData) return;
    let cancelled = false;
    let checking = false;
    const refresh = async () => {
      const start = loadedStartRef.current;
      const end = loadedEndRef.current;
      if (checking || document.hidden || loadedClinicIdRef.current !== clinicId || calendarRevisionRef.current === undefined || !start || !end) return;
      checking = true;
      try {
        const { data } = await apiClient.getDashboardCalendarRevision(clinicId);
        if (!cancelled && data && data.calendar_revision !== calendarRevisionRef.current) {
          await loadData(start, end, () => !cancelled && loadedClinicIdRef.current === clinicId && loadedStartRef.current === start);
        }
      } catch (error) {
        console.debug('Could not check calendar updates', error);
      } finally {
        checking = false;
      }
    };
    void refresh();
    // A cheap revision check, so another computer's appointment change shows within a few seconds.
    const timer = window.setInterval(() => void refresh(), CALENDAR_REFRESH_MS);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [currentClinic?.id, loading, saving, statusSaves, newClientAppointment.saving, editingAppointment, movingAppointment, draggedData, resizeData, loadData]);

  // Get dynamic appointment time range for resizing (must be after useDragAndResize)
  const getDynamicTimeRange = useCallback(
    (appointment: Appointment) => {
      if (resizeData && resizeData.appointmentId === appointment.id) {
        // Show current resize state
        const currentAppointment = appointments.find(
          (a) => a.id === appointment.id,
        );
        if (currentAppointment) {
          // Calculate time range based on resize type and current duration
          if (resizeData.type === "top") {
            // Top resize: start time changed, end time stays the same
            return `${currentAppointment.time} - ${resizeData.originalEnd}`;
          } else {
            // Bottom resize: start time stays the same, calculate end time from duration
            const startTime = resizeData.originalStart;
            const duration =
              currentAppointment.duration ||
              getAppointmentDuration(currentAppointment);
            const endTime = getAppointmentEndTime(startTime, duration);
            return `${startTime} - ${endTime}`;
          }
        }
      }

      // Normal display using appointment's actual duration
      const duration = getAppointmentDuration(appointment);
      return getAppointmentTimeRange(appointment.time || "", duration);
    },
    [resizeData, appointments, getAppointmentDuration],
  );

  // Optimized appointment blocks calculation with custom hook
  const { getAppointmentBlocks } = useAppointmentBlocks({
    hourHeight,
    getAppointmentsForDate,
    clientsMap,
    workStartMinutes,
    getAppointmentDuration,
    resizeData,
  });

  // Memoized time slots for the grid
  const timeSlots = useMemo(() => {
    const slotCount = Math.ceil(totalWorkMinutes / 60);
    return Array.from({ length: slotCount }, (_, i) => {
      const startMinutes = workStartMinutes + i * 60;
      const durationMinutes = Math.min(60, workEndMinutes - startMinutes);
      return {
        time: minutesToTime(startMinutes),
        startMinutes,
        durationMinutes,
      };
    }).filter((slot) => slot.durationMinutes > 0);
  }, [totalWorkMinutes, workStartMinutes, workEndMinutes]);

  // Form and modal handlers
  const resetAllForms = useCallback(() => {
    setFormData({
      client_id: 0,
      user_id: currentUser?.id,
      date: undefined,
      time: undefined,
      duration: APPOINTMENT_DURATION,
      exam_name: undefined,
      exam_layout_id: null,
      note: undefined,
    });
    setSelectedClient(null);
  }, [currentUser?.id, APPOINTMENT_DURATION]);

  // Saves whether the client confirmed or arrived at once, and puts it back if the save fails.
  const changeAppointmentStatus = useCallback(
    async (appointment: Appointment, field: AppointmentStatusField, value: boolean) => {
      if (!appointment.id) return;
      const setField = (next: boolean | null) =>
        setAppointments((prev) =>
          prev.map((apt) => (apt.id === appointment.id ? { ...apt, [field]: next } : apt)),
        );
      setStatusSaves((count) => count + 1);
      const saved = await saveAppointmentStatusField(appointment.id, field, appointment[field] ?? null, value, setField)
        .finally(() => setStatusSaves((count) => count - 1));
      if (!saved) toast.error(t("appointmentStatus.saveFailed"));
    },
    [t],
  );

  // Handle time slot click for creating appointments
  const moveAppointmentToSlot = useCallback(
    async (appointment: Appointment, date: Date, time: string) => {
      if (!appointment.id) return;
      const dateStr = format(date, "yyyy-MM-dd");
      const movedAppointment = {
        ...appointment,
        date: dateStr,
        time,
      };
      const originalAppointment = { ...appointment };

      setMovingAppointment(null);
      setAppointments((prev) =>
        prev.map((apt) => (apt.id === appointment.id ? movedAppointment : apt)),
      );

      try {
        if (isUserOnVacation(movedAppointment.user_id, dateStr)) {
          toast.error("לא ניתן להעביר תור ליום חופשה של המשתמש");
          setAppointments((prev) =>
            prev.map((apt) =>
              apt.id === appointment.id ? originalAppointment : apt,
            ),
          );
          return;
        }

        const result = await updateAppointment(appointment, { date: dateStr, time });
        if (result) {
          setAppointments((prev) =>
            prev.map((apt) =>
              apt.id === appointment.id ? { ...apt, ...result } : apt,
            ),
          );
          toast.success("התור הועבר בהצלחה");
        } else {
          toast.error(appointmentSaveErrorMessage("שגיאה בהעברת התור"));
          setAppointments((prev) =>
            prev.map((apt) =>
              apt.id === appointment.id ? originalAppointment : apt,
            ),
          );
        }
      } catch (error) {
        console.error("Error moving appointment:", error);
        toast.error("שגיאה בהעברת התור");
        setAppointments((prev) =>
          prev.map((apt) =>
            apt.id === appointment.id ? originalAppointment : apt,
          ),
        );
      }
    },
    [isUserOnVacation],
  );

  // The board only holds the clients loaded with the visible range; add the one a new or
  // edited appointment points to so its card shows the name right away.
  const ensureBoardClient = useCallback(
    async (clientId?: number | null, known?: Client | null) => {
      if (!clientId) return;
      const client =
        known?.id === clientId ? known : await getClientById(clientId).catch(() => null);
      if (client) {
        setClients((prev) => (prev.some((item) => item.id === client.id) ? prev : [...prev, client]));
      }
    },
    [],
  );

  const pasteAppointmentToSlot = useCallback(
    async (date: Date, time: string) => {
      if (!copiedAppointment) return;
      const appointmentData = {
        client_id: copiedAppointment.client_id,
        clinic_id: currentClinic?.id || copiedAppointment.clinic_id,
        user_id: copiedAppointment.user_id,
        date: format(date, "yyyy-MM-dd"),
        time,
        duration: copiedAppointment.duration || APPOINTMENT_DURATION,
        exam_name: copiedAppointment.exam_name,
        exam_layout_id: copiedAppointment.exam_layout_id || null,
        note: copiedAppointment.note,
      };
      try {
        // The same paste tried again is one appointment, also when the first answer was lost.
        const slot = `${copiedAppointment.id} ${appointmentData.date} ${time}`;
        if (pasteRef.current.slot !== slot) pasteRef.current = { slot, key: crypto.randomUUID() };
        const result = await createAppointment(appointmentData, pasteRef.current.key);
        if (result) {
          pasteRef.current = { slot: "", key: "" };
          await ensureBoardClient(result.client_id);
          setAppointments((prev) => [...prev, result]);
          toast.success("התור הודבק בהצלחה");
        } else {
          toast.error(appointmentSaveErrorMessage("שגיאה בהדבקת התור"));
        }
      } catch (error) {
        console.error("Error pasting appointment:", error);
        toast.error("שגיאה בהדבקת התור");
      }
    },
    [APPOINTMENT_DURATION, copiedAppointment, currentClinic?.id, ensureBoardClient],
  );

  const prepareSlotAppointmentData = useCallback(
    (date: Date, time: string) => {
      const dateStr = format(date, "yyyy-MM-dd");
      setSelectedTimeSlot({ date, time });
      resetAllForms();
      setFormData({
        client_id: 0,
        user_id: currentUser?.id,
        date: dateStr,
        time: time,
        duration: APPOINTMENT_DURATION,
        exam_name: "",
        exam_layout_id: null,
        note: "",
      });
    },
    [resetAllForms, currentUser?.id, APPOINTMENT_DURATION],
  );

  const handleTimeSlotClick = useCallback(
    (date: Date, clickedTime: string, event?: React.MouseEvent, cellMinutes = 15) => {
      event?.preventDefault();
      event?.stopPropagation();
      setAppointmentMenu(null);
      if (movingAppointment) {
        moveAppointmentToSlot(movingAppointment, date, clickedTime);
        return;
      }
      // A click on a cell that already holds something starts right after it.
      const dateStr = format(date, "yyyy-MM-dd");
      const time = startAfterBusy(
        clickedTime,
        cellMinutes,
        [...(appointmentsByDate.get(dateStr) || []), ...(eventsByDate.get(dateStr) || [])],
        APPOINTMENT_DURATION,
      );
      prepareSlotAppointmentData(date, time);
      setSlotMenu({
        x: event?.clientX ?? window.innerWidth / 2,
        y: event?.clientY ?? window.innerHeight / 2,
        date,
        time,
      });
    },
    [
      movingAppointment,
      moveAppointmentToSlot,
      prepareSlotAppointmentData,
      appointmentsByDate,
      eventsByDate,
      APPOINTMENT_DURATION,
    ],
  );

  const closeAllDialogs = useCallback(() => {
    setIsCreateModalOpen(false);
    setIsClientSelectOpen(false);
    setIsNewClientAppointmentOpen(false);
    setEditingAppointment(null);
    resetAllForms();
  }, [resetAllForms]);

  const openEditDialog = useCallback(
    (appointment: Appointment) => {
      try {
        setEditingAppointment(appointment);
        // Set form immediately and open modal without waiting for network
        const form = {
          client_id: appointment.client_id,
          user_id: appointment.user_id || currentUser?.id,
          date: appointment.date || "",
          time: appointment.time || "",
          duration: appointment.duration || APPOINTMENT_DURATION,
          exam_name: appointment.exam_name || "",
          exam_layout_id: appointment.exam_layout_id || null,
          note: appointment.note || "",
          confirmed: appointment.confirmed ?? null,
          arrived: appointment.arrived ?? null,
        };
        openedFormRef.current = form;
        setFormData(form);
        // Try to resolve client from local map first
        const localClient = clientsMap.get(appointment.client_id);
        if (localClient) {
          setSelectedClient(localClient);
        } else {
          // Background fetch if not available locally
          getClientById(appointment.client_id)
            .then((client) => client && setSelectedClient(client))
            .catch((error) =>
              console.error("Error loading client (background):", error),
            );
        }
        setIsCreateModalOpen(true);
      } catch (error) {
        console.error("Error preparing appointment for edit:", error);
        setIsCreateModalOpen(true);
      }
    },
    [currentUser?.id, APPOINTMENT_DURATION, clientsMap],
  );

  const handleClientSelect = useCallback(
    async (selectedClientId: number) => {
      try {
        const client = await getClientById(selectedClientId);
        if (client) {
          setSelectedClient(client);
          setFormData((prev) => ({
            ...prev,
            client_id: selectedClientId,
            user_id: currentUser?.id || prev.user_id,
            date: format(selectedTimeSlot.date, "yyyy-MM-dd"),
            time: selectedTimeSlot.time,
            duration: APPOINTMENT_DURATION,
            exam_name: "",
            exam_layout_id: null,
            note: "",
          }));
          setIsClientSelectOpen(false);
        }
      } catch (error) {
        console.error("Error loading client:", error);
        toast.error("שגיאה בטעינת פרטי הלקוח");
      }
    },
    [currentUser?.id, selectedTimeSlot, APPOINTMENT_DURATION],
  );

  const handleSaveAppointment = useCallback(async () => {
    if (savingRef.current) return;
    try {
      savingRef.current = true;
      setSaving(true);
      requireValidDates();
      if (formData.date && isUserOnVacation(formData.user_id, formData.date)) {
        toast.error("לא ניתן לקבוע תור ביום חופשה של המשתמש");
        return;
      }
      if (!formData.client_id || formData.client_id <= 0) {
        toast.error("יש לבחור לקוח");
        return;
      }

      if (editingAppointment) {
        // The status switches in this dialog save by themselves.
        const { confirmed: _confirmed, arrived: _arrived, ...changes } = appointmentFormChanges(openedFormRef.current, formData);
        const result = await updateAppointment(editingAppointment, changes);
        if (result) {
          toast.success("התור עודכן בהצלחה");
          await ensureBoardClient(result.client_id, selectedClient);
          setAppointments((prev) =>
            prev.map((apt) =>
              apt.id === result.id ? { ...apt, ...result } : apt,
            ),
          );
          closeAllDialogs();
        } else {
          toast.error(appointmentSaveErrorMessage("שגיאה בעדכון התור"));
        }
      } else {
        // Filter out undefined values before sending to backend
        const appointmentData = {
          client_id: formData.client_id,
          clinic_id: currentClinic?.id,
          user_id: formData.user_id,
          date: formData.date,
          time: formData.time,
          duration: formData.duration,
          exam_name: formData.exam_name,
          exam_layout_id: formData.exam_layout_id,
          note: formData.note,
          confirmed: formData.confirmed ?? null,
          arrived: formData.arrived ?? null,
        };

        const result = await createAppointment(appointmentData, appointmentKey.current());
        if (result) {
          toast.success("התור נוצר בהצלחה");
          await ensureBoardClient(result.client_id ?? formData.client_id, selectedClient);
          setAppointments((prev) => [...prev, result]);
          closeAllDialogs();
        } else {
          toast.error(appointmentSaveErrorMessage("שגיאה ביצירת התור"));
        }
      }
    } catch (error) {
      console.error("Error saving appointment:", error);
      toast.error(saveErrorMessage(error, "שגיאה בשמירת התור"));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [
    formData,
    isUserOnVacation,
    editingAppointment,
    closeAllDialogs,
    currentClinic?.id,
    ensureBoardClient,
    selectedClient,
  ]);

  const handleDeleteAppointment = useCallback(async (appointmentId: number) => {
    if (!confirm(t("trashMoveDescription", { item: t("trashTypeAppointment") }))) return;

    try {
      const result = await deleteAppointment(appointmentId);
      if (result) {
        // Remove from local state instead of reloading all data
        setAppointments((prev) =>
          prev.filter((apt) => apt.id !== appointmentId),
        );
      } else {
        toast.error("שגיאה במחיקת התור");
      }
    } catch (error) {
      console.error("Error deleting appointment:", error);
      toast.error("שגיאה במחיקת התור");
    }
  }, [t]);

  const withClientName = useCallback(
    (appointment: Appointment | null) =>
      appointment && {
        ...appointment,
        client_full_name:
          appointment.client_full_name ||
          clientFullName(clientsMap.get(appointment.client_id)) ||
          undefined,
      },
    [clientsMap],
  );
  const formConflict = useMemo(
    () => withClientName(findAppointmentConflict(formData, appointments, editingAppointment?.id, APPOINTMENT_DURATION)),
    [formData, appointments, editingAppointment?.id, APPOINTMENT_DURATION, withClientName],
  );
  const newClientConflict = useMemo(
    () => withClientName(findAppointmentConflict(newClientFormData, appointments, undefined, APPOINTMENT_DURATION)),
    [newClientFormData, appointments, APPOINTMENT_DURATION, withClientName],
  );

  const handleExamLayoutChange = useCallback(
    (layoutId: number | null) => {
      const layout = activeExamLayouts.find((item) => item.id === layoutId);
      setFormData((prev) => ({
        ...prev,
        exam_layout_id: layout?.id || null,
        exam_name: layout?.name || prev.exam_name || "",
        duration: durationAfterLayoutChange(
          prev.duration,
          prev.exam_layout_id,
          layout?.id,
          activeExamLayouts,
          APPOINTMENT_DURATION,
        ),
      }));
    },
    [activeExamLayouts, APPOINTMENT_DURATION],
  );

  const handleNewClientExamLayoutChange = useCallback(
    (layoutId: number | null) => {
      const layout = activeExamLayouts.find((item) => item.id === layoutId);
      setNewClientFormData((prev) => ({
        ...prev,
        exam_layout_id: layout?.id || null,
        exam_name: layout?.name || prev.exam_name,
        duration: durationAfterLayoutChange(
          prev.duration,
          prev.exam_layout_id,
          layout?.id,
          activeExamLayouts,
          APPOINTMENT_DURATION,
        ),
      }));
    },
    [activeExamLayouts, APPOINTMENT_DURATION],
  );

  const openExistingClientFlowFromSlot = useCallback(() => {
    setSlotMenu(null);
    setIsClientSelectOpen(true);
  }, []);

  const openEventFromSlot = useCallback(() => {
    if (!slotMenu) return;
    setSlotMenu(null);
    setEditingEvent({
      clinic_id: currentClinic?.id,
      user_id: currentUser?.id ?? null,
      date: format(slotMenu.date, "yyyy-MM-dd"),
      time: slotMenu.time,
      duration: APPOINTMENT_DURATION,
      text: "",
    });
  }, [APPOINTMENT_DURATION, currentClinic?.id, currentUser?.id, slotMenu]);

  const handleSaveEvent = useCallback(async () => {
    if (!editingEvent || (!editingEvent.text.trim() && !editingEvent.from_google) || isSavingEvent) return;
    setIsSavingEvent(true);
    const { event, error } = await saveCalendarEvent({ ...editingEvent, text: editingEvent.text.trim() });
    setIsSavingEvent(false);
    if (!event) {
      console.error("Error saving calendar event:", error);
      toast.error(t("calendarEventSaveFailed"));
      return;
    }
    setEvents((current) => [...current.filter((item) => item.id !== event.id), event]);
    setEditingEvent(null);
    toast.success(t("calendarEventSaved"));
  }, [editingEvent, isSavingEvent, t]);

  const handleDeleteEvent = useCallback(async (id: number) => {
    if (!(await deleteCalendarEvent(id))) {
      toast.error(t("calendarEventDeleteFailed"));
      return;
    }
    setEvents((current) => current.filter((item) => item.id !== id));
    setEditingEvent(null);
    toast.success(t("calendarEventDeleted"));
  }, [t]);

  const handleEventChange = useCallback(async (event: CalendarEvent, changes: Pick<CalendarEvent, "date" | "time" | "duration">) => {
    const moved = { ...event, ...changes };
    setEvents((current) => current.map((item) => (item.id === event.id ? moved : item)));
    const { event: saved, error } = await saveCalendarEvent(moved);
    if (!saved) {
      console.error("Error moving calendar event:", error);
      setEvents((current) => current.map((item) => (item.id === event.id ? event : item)));
      toast.error(t("calendarEventSaveFailed"));
      return;
    }
    setEvents((current) => current.map((item) => (item.id === saved.id ? saved : item)));
  }, [t]);

  const openNewClientFlowFromSlot = useCallback(() => {
    setSlotMenu(null);
    setNewClientFormData({
      first_name: "",
      last_name: "",
      phone_mobile: "",
      email: "",
      user_id: currentUser?.id,
      date: formData.date || format(selectedTimeSlot.date, "yyyy-MM-dd"),
      time: formData.time || selectedTimeSlot.time,
      duration: formData.duration || APPOINTMENT_DURATION,
      exam_name: "",
      exam_layout_id: null,
      note: "",
      confirmed: null,
      arrived: null,
    });
    setIsNewClientAppointmentOpen(true);
  }, [
    APPOINTMENT_DURATION,
    currentUser?.id,
    formData.date,
    formData.duration,
    formData.time,
    selectedTimeSlot,
  ]);

  const handleSaveNewClientAndAppointment = () => {
    if (isUserOnVacation(newClientFormData.user_id, newClientFormData.date)) {
      toast.error(t("mobile.examinerOnVacation"));
      return;
    }
    const { first_name, last_name, phone_mobile, email, ...appointment } = newClientFormData;
    void newClientAppointment.save({ first_name, last_name, phone_mobile, email }, appointment);
  };

  const handleCopyAppointment = useCallback((appointment: Appointment) => {
    setCopiedAppointment(appointment);
    setSelectedAppointmentForCopy(appointment);
    setAppointmentMenu(null);
    toast.success("התור הועתק");
  }, []);

  const handleStartMoveAppointment = useCallback((appointment: Appointment) => {
    setMovingAppointment(appointment);
    setAppointmentMenu(null);
    toast.info("בחר מיקום חדש לתור");
  }, []);

  const handleStartExam = useCallback(
    (appointment?: Appointment | null) => {
      const target = appointment || editingAppointment || formData;
      if (!target.client_id || !target.exam_layout_id) {
        toast.error("יש לבחור סוג בדיקה לפני התחלת בדיקה");
        return;
      }
      setAppointmentMenu(null);
      navigate({
        to: "/clients/$clientId/exams/new",
        params: { clientId: String(target.client_id) },
        search: { layoutId: String(target.exam_layout_id) },
      });
    },
    [editingAppointment, formData, navigate],
  );

  const handleAppointmentContextMenu = useCallback(
    (event: React.MouseEvent, appointment: Appointment) => {
      event.preventDefault();
      event.stopPropagation();
      setSelectedAppointmentForCopy(appointment);
      setSlotMenu(null);
      setAppointmentMenu({
        x: event.clientX,
        y: event.clientY,
        appointment,
      });
    },
    [],
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c") {
        const activeElement = document.activeElement;
        const isTyping =
          activeElement instanceof HTMLInputElement ||
          activeElement instanceof HTMLTextAreaElement ||
          activeElement?.getAttribute("contenteditable") === "true";
        if (isTyping || !selectedAppointmentForCopy) return;
        event.preventDefault();
        handleCopyAppointment(selectedAppointmentForCopy);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleCopyAppointment, selectedAppointmentForCopy]);

  useEffect(() => {
    const handleDocumentMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        movingAppointment &&
        calendarMoveScopeRef.current &&
        !calendarMoveScopeRef.current.contains(target)
      ) {
        setMovingAppointment(null);
      }
      if (slotMenu || appointmentMenu) {
        const menuElement = (target as HTMLElement).closest?.(
          "[data-calendar-menu]",
        );
        if (!menuElement) {
          setSlotMenu(null);
          setAppointmentMenu(null);
        }
      }
    };
    document.addEventListener("mousedown", handleDocumentMouseDown);
    return () =>
      document.removeEventListener("mousedown", handleDocumentMouseDown);
  }, [appointmentMenu, movingAppointment, slotMenu]);

  if (loadFailed && currentClinic?.id) {
    return (
      <>
        <SiteHeader title={t("schedule")} />
        <LoadError
          className="flex-1"
          message={t("mobile.calendarFailed")}
          onRetry={() => void loadData(startOfMonth(subMonths(currentDate, 6)), endOfMonth(addMonths(currentDate, 6)))}
        />
      </>
    );
  }

  if (loading) {
    return (
      <>
        <SiteHeader title={t("schedule")} />
        <div
          className="bg-muted/50 flex flex-1 flex-col gap-6"
          dir={direction}
          style={{ scrollbarWidth: "none" }}
        >
          <div className="flex items-center justify-between p-6 pb-5">
            <div className="flex items-center gap-4">
              <Skeleton className="h-9 w-16" />
              <div className="flex items-center gap-2">
                <Skeleton className="h-9 w-9 rounded-md" />
                <Skeleton className="h-9 w-9 rounded-md" />
              </div>
              <Skeleton className="h-6 w-44" />
            </div>
            <div className="bg-card flex items-center gap-2 rounded-md p-1 shadow-md">
              <Skeleton className="h-8 w-14" />
              <Skeleton className="h-8 w-14" />
              <Skeleton className="h-8 w-14" />
            </div>
          </div>

          <div className="flex flex-1 gap-6 px-4 lg:px-6">
            <div className="w-72 space-y-4">
              <Card className="bg-card justify-center p-2">
                <CardContent className="justify-center p-0">
                  <Skeleton className="h-[350px] w-full" />
                </CardContent>
              </Card>

              <div className="grid grid-cols-2 gap-4">
                <Card className="bg-card py-4">
                  <CardHeader className="mb-[-10px] flex flex-row items-center justify-between space-y-0">
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="h-4 w-4 rounded-full" />
                  </CardHeader>
                  <CardContent>
                    <Skeleton className="h-7 w-16" />
                    <Skeleton className="mt-2 h-3 w-28" />
                  </CardContent>
                </Card>

                <Card className="bg-card py-4">
                  <CardHeader className="mb-[-10px] flex flex-row items-center justify-between space-y-0">
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="h-4 w-4 rounded-full" />
                  </CardHeader>
                  <CardContent>
                    <Skeleton className="h-7 w-16" />
                    <Skeleton className="mt-2 h-3 w-24" />
                  </CardContent>
                </Card>
              </div>
            </div>

            <div className="flex flex-1 flex-col rounded-xl">
              <Card className="bg-card rounded-t-xl p-0">
                <CardContent className="rounded-xl p-2 pt-2">
                  <Skeleton
                    className="w-full rounded-t-xl"
                    style={{ height: "calc(100vh - 200px)" }}
                  />
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      </>
    );
  }

  const editingStatus = appointments.find((appointment) => appointment.id === editingAppointment?.id);

  return (
    <>
      <SiteHeader title={t("schedule")} />
      <div
        ref={calendarMoveScopeRef}
        className="bg-muted/50 flex flex-1 flex-col"
        dir={direction}
        style={{ scrollbarWidth: "none" }}
      >
        {/* Calendar Header */}
        <CalendarHeader
          currentDate={currentDate}
          view={view}
          onNavigate={navigateCalendar}
          onToday={goToToday}
          onViewChange={setView}
        />

        <div className="flex flex-1 gap-6 px-4 lg:px-6">
          {/* Statistics Sidebar */}
          <StatisticsSidebar
            currentDate={currentDate}
            onDateSelect={setCurrentDate}
            appointments={appointments}
            workStart={WORK_START}
            workEnd={WORK_END}
            breakStart={BREAK_START}
            breakEnd={BREAK_END}
            currentUser={currentUser}
            holidaysByDate={calendarHolidayMap}
          />

          {/* Main Calendar View */}
          <div className="flex flex-1 flex-col rounded-xl">
            <Card className="bg-card rounded-t-xl p-0">
              <CardContent className="rounded-xl p-0 pt-0">
                {view === "month" ? (
                  <MonthView
                    visibleDates={visibleDates}
                    currentDate={currentDate}
                    getAppointmentsForDate={getAppointmentsForDate}
                    getEventsForDate={getEventsForDate}
                    onEventClick={setEditingEvent}
                    currentUser={currentUser}
                    holidaysByDate={calendarHolidayMap}
                    onDateClick={setCurrentDate}
                    onViewChange={setView}
                  />
                ) : (
                  <WeekDayView
                    hourHeight={hourHeight}
                    onHourHeightChange={setHourHeight}
                    visibleDates={visibleDates}
                    timeSlots={timeSlots}
                    totalWorkMinutes={totalWorkMinutes}
                    currentUser={currentUser}
                    holidaysByDate={calendarHolidayMap}
                    clients={clients}
                    getAppointmentBlocks={getAppointmentBlocks}
                    getAppointmentColor={getAppointmentColor}
                    getAppointmentDuration={getAppointmentDuration}
                    getDynamicTimeRange={getDynamicTimeRange}
                    handleTimeSlotClick={handleTimeSlotClick}
                    handleMouseDown={handleMouseDown}
                    handleResizeStart={handleResizeStart}
                    openEditDialog={openEditDialog}
                    onAppointmentContextMenu={handleAppointmentContextMenu}
                    onAppointmentSelect={setSelectedAppointmentForCopy}
                    onAppointmentStatusChange={changeAppointmentStatus}
                    onAppointmentStatusOpen={() => {
                      setSlotMenu(null);
                      setAppointmentMenu(null);
                    }}
                    isMoveMode={Boolean(movingAppointment)}
                    draggedBlockId={draggedBlockId}
                    dragPosition={dragPosition}
                    resizeData={resizeData}
                    draggedData={draggedData}
                    calendarRef={calendarRef}
                    suppressClickRef={suppressClickRef}
                    getEventsForDate={getEventsForDate}
                    onEventClick={setEditingEvent}
                    onEventChange={handleEventChange}
                  />
                )}
              </CardContent>
            </Card>
          </div>
        </div>

        {/* Modals */}
        <ClientSelectModal
          isOpen={isClientSelectOpen}
          onClientSelect={handleClientSelect}
          onClose={() => setIsClientSelectOpen(false)}
        />

        <AppointmentModal
          isOpen={isCreateModalOpen}
          onClose={closeAllDialogs}
          editingAppointment={editingAppointment}
          selectedClient={selectedClient}
          formData={editingStatus ? { ...formData, confirmed: editingStatus.confirmed, arrived: editingStatus.arrived } : formData}
          conflict={isCreateModalOpen ? formConflict : null}
          users={users}
          examLayouts={activeExamLayouts}
          saving={saving}
          onFieldChange={(field, value) => {
            if (field === "exam_layout_id") {
              handleExamLayoutChange(value as number | null);
              return;
            }
            if (editingStatus && (field === "confirmed" || field === "arrived")) {
              void changeAppointmentStatus(editingStatus, field, value as boolean);
              return;
            }
            setFormData((prev) => ({ ...prev, [field]: value }));
          }}
          onSave={handleSaveAppointment}
          onDelete={handleDeleteAppointment}
          onStartExam={() => handleStartExam()}
        />

        {slotMenu && (
          <div
            data-calendar-menu
            className="bg-card fixed z-50 min-w-52 rounded-md border p-1 text-sm shadow-lg"
            style={{ left: slotMenu.x, top: slotMenu.y }}
            dir="rtl"
          >
            {copiedAppointment && (
              <button
                type="button"
                className="hover:bg-muted flex w-full items-center gap-2 rounded-sm px-3 py-2 text-right"
                onClick={() => {
                  pasteAppointmentToSlot(slotMenu.date, slotMenu.time);
                  setSlotMenu(null);
                }}
              >
                <Clipboard className="h-4 w-4" />
                הדבק תור
              </button>
            )}
            <button
              type="button"
              className="hover:bg-muted flex w-full items-center gap-2 rounded-sm px-3 py-2 text-right"
              onClick={openExistingClientFlowFromSlot}
            >
              <Users className="h-4 w-4" />
              תור מלקוח קיים
            </button>
            <button
              type="button"
              className="hover:bg-muted flex w-full items-center gap-2 rounded-sm px-3 py-2 text-right"
              onClick={openNewClientFlowFromSlot}
            >
              <UserPlus className="h-4 w-4" />
              תור מלקוח חדש
            </button>
            <button
              type="button"
              className="hover:bg-muted flex w-full items-center gap-2 rounded-sm px-3 py-2 text-right"
              onClick={openEventFromSlot}
            >
              <StickyNote className="h-4 w-4" />
              {t("calendarEventMenu")}
            </button>
          </div>
        )}

        {appointmentMenu && (
          <div
            data-calendar-menu
            className="bg-card fixed z-50 min-w-44 rounded-md border p-1 text-sm shadow-lg"
            style={{ left: appointmentMenu.x, top: appointmentMenu.y }}
            dir="rtl"
          >
            <button
              type="button"
              className="hover:bg-muted flex w-full items-center gap-2 rounded-sm px-3 py-2 text-right disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!appointmentMenu.appointment.exam_layout_id}
              onClick={() => handleStartExam(appointmentMenu.appointment)}
            >
              התחל בדיקה
              <Play className="h-4 w-4 -scale-x-100" />
            </button>
            <button
              type="button"
              className="hover:bg-muted flex w-full items-center gap-2 rounded-sm px-3 py-2 text-right"
              onClick={() => handleCopyAppointment(appointmentMenu.appointment)}
            >
              <Copy className="h-4 w-4" />
              העתק
            </button>
            <button
              type="button"
              className="hover:bg-muted flex w-full items-center gap-2 rounded-sm px-3 py-2 text-right"
              onClick={() =>
                handleStartMoveAppointment(appointmentMenu.appointment)
              }
            >
              <Move className="h-4 w-4" />
              העבר
            </button>
            <button
              type="button"
              className="text-destructive hover:bg-destructive/10 flex w-full items-center gap-2 rounded-sm px-3 py-2 text-right"
              onClick={() => {
                handleDeleteAppointment(appointmentMenu.appointment.id!);
                setAppointmentMenu(null);
              }}
            >
              <Trash2 className="h-4 w-4" />
              {t("trashMoveConfirm")}
            </button>
          </div>
        )}

        <EventModal
          event={editingEvent}
          saving={isSavingEvent}
          onChange={(changes) => setEditingEvent((current) => (current ? { ...current, ...changes } : current))}
          onClose={() => setEditingEvent(null)}
          onSave={handleSaveEvent}
          onDelete={handleDeleteEvent}
        />

        <NewClientAppointmentModal
          isOpen={isNewClientAppointmentOpen}
          onClose={() => {
            if (!newClientAppointment.saving) closeAllDialogs();
          }}
          formData={newClientFormData}
          conflict={isNewClientAppointmentOpen ? newClientConflict : null}
          users={users}
          examLayouts={activeExamLayouts}
          saving={newClientAppointment.saving}
          onChange={(field, value) => {
            if (field === "exam_layout_id") {
              handleNewClientExamLayoutChange(value as number | null);
              return;
            }
            setNewClientFormData((prev) => ({ ...prev, [field]: value }));
          }}
          onSave={handleSaveNewClientAndAppointment}
          idPrefix="calendar-new-client-appointment"
        />
        <ClientWarningModal question={newClientAppointment.question} />
      </div>
    </>
  );
}

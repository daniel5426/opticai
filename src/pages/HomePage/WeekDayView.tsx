import React from "react";
import { format, isToday, isSameDay, getHours, getMinutes } from "date-fns";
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
import { User, Client, Appointment, CalendarEvent } from "@/lib/db/schema-interface";
import { CalendarDays, MessageCircle, StickyNote } from "lucide-react";
import { AppointmentBlock, DragPosition, ResizeData, DragData } from "./types";
import { formatAppointmentTime, getAppointmentTimeRange, minutesToTime, timeToMinutes } from "./utils";
import {
  DEFAULT_HOUR_HEIGHT,
  QUARTER_LABELS_MIN_HOUR_HEIGHT,
  hourHeightForDrag,
} from "./calendar-zoom";
import { clientFullName } from "@/lib/client-name";
import {
  AppointmentStatusControl,
  appointmentStatusIcon,
  type AppointmentStatusField,
} from "@/components/appointments/appointment-status";

const QUARTERS = [15, 30, 45];

const STACKED_APPOINTMENT_CONTENT_MIN_HEIGHT = 36;
// Stacked lines are 12px each; a 30-minute card (~47px) fits time, name and phone.
const PHONE_MIN_HEIGHT = 44;
const EXAM_NAME_MIN_HEIGHT = 54;
const EXAM_NAME_BELOW_PHONE_MIN_HEIGHT = 62;
// The card's vertical padding, and the height of each stacked line.
const CARD_PADDING = 4;
const LINE_HEIGHT = 12;
// The note's box: its top margin and padding.
const NOTE_BOX_PADDING = 4;

interface AppointmentCardContentProps {
  height: number;
  timeRange: string;
  startTime: string;
  client?: Client;
  examName?: string;
  /** The appointment's note, shown in whatever room the other lines leave. */
  note?: string;
}

function getClientName(client?: Client) {
  return clientFullName(client);
}

function AppointmentCardContent({
  height,
  timeRange,
  startTime,
  client,
  examName,
  note,
}: AppointmentCardContentProps) {
  const clientName = getClientName(client);
  const secondaryDetail = clientName || examName;
  const hasRoomForStackedContent =
    height >= STACKED_APPOINTMENT_CONTENT_MIN_HEIGHT;
  const phone = client?.phone_mobile?.trim();
  const showPhone = Boolean(clientName && phone && height >= PHONE_MIN_HEIGHT);
  const showExamName = Boolean(
    clientName &&
      examName &&
      height >= (showPhone ? EXAM_NAME_BELOW_PHONE_MIN_HEIGHT : EXAM_NAME_MIN_HEIGHT),
  );

  // Lines left under time, name, phone and exam name; the note takes them, clamped.
  const usedLines = 1 + (secondaryDetail ? 1 : 0) + (showPhone ? 1 : 0) + (showExamName ? 1 : 0);
  const noteText = note?.trim();
  const noteLines = noteText ? Math.floor((height - CARD_PADDING - NOTE_BOX_PADDING) / LINE_HEIGHT) - usedLines : 0;

  if (!hasRoomForStackedContent) {
    return (
      <div className="pointer-events-none flex h-full min-w-0 items-center gap-1 px-1 text-[10px] leading-3 font-medium">
        <span className="shrink-0 tabular-nums" dir="ltr">
          {startTime}
        </span>
        {secondaryDetail && (
          <span
            className="min-w-0 flex-1 truncate text-right text-white/90"
            dir="rtl"
          >
            {secondaryDetail}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="pointer-events-none flex h-full min-h-0 flex-col px-1 py-px text-right text-[10px] leading-3">
      <div className="shrink-0 truncate font-medium tabular-nums" dir="ltr">
        {timeRange}
      </div>
      {secondaryDetail && (
        <div className="min-w-0 truncate text-white/90" dir="rtl">
          {secondaryDetail}
        </div>
      )}
      {showPhone && (
        <div className="min-w-0 truncate text-right text-white/80 tabular-nums" dir="ltr">
          {phone}
        </div>
      )}
      {showExamName && (
        <div className="min-w-0 truncate text-white/80" dir="rtl">
          {examName}
        </div>
      )}
      {noteLines > 0 && (
        // A small note set apart from the card's details: a light box with a speech bubble.
        <div
          className="mt-0.5 flex min-w-0 gap-1 rounded-[3px] bg-white/15 px-1 py-px text-white"
          dir="rtl"
          data-appointment-note
        >
          <MessageCircle className="mt-px size-2.5 shrink-0 opacity-80" aria-hidden="true" />
          <div
            className="min-w-0 flex-1 overflow-hidden break-words whitespace-pre-line"
            style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: noteLines }}
          >
            {noteText}
          </div>
        </div>
      )}
    </div>
  );
}

interface WeekDayViewProps {
  hourHeight: number;
  onHourHeightChange: (height: number) => void;
  visibleDates: Date[];
  timeSlots: { time: string; startMinutes: number; durationMinutes: number }[];
  totalWorkMinutes: number;
  currentUser: User | null;
  holidaysByDate: Record<string, CalendarHoliday>;
  clients: Client[];
  getAppointmentBlocks: (date: Date) => AppointmentBlock[];
  /** The appointment's exam layout color, else its examiner's. */
  getAppointmentColor: (appointment: Appointment) => string;
  /** The type shown on the card; by default the name kept on the appointment. */
  getExamName?: (appointment: Appointment) => string | undefined;
  getAppointmentDuration: (appointment: Appointment) => number;
  getDynamicTimeRange: (appointment: Appointment) => string;
  handleTimeSlotClick: (
    date: Date,
    time: string,
    event?: React.MouseEvent,
    cellMinutes?: number,
  ) => void;
  handleMouseDown: (e: React.MouseEvent, appointment: Appointment) => void;
  handleResizeStart: (
    e: React.MouseEvent,
    appointment: Appointment,
    type: "top" | "bottom",
  ) => void;
  openEditDialog: (appointment: Appointment) => void;
  onAppointmentContextMenu: (
    e: React.MouseEvent,
    appointment: Appointment,
  ) => void;
  onAppointmentSelect: (appointment: Appointment) => void;
  /** Called when an appointment's status popover opens, to close the calendar's menus. */
  onAppointmentStatusOpen?: () => void;
  /** Saves whether the client confirmed or arrived. */
  onAppointmentStatusChange: (
    appointment: Appointment,
    field: AppointmentStatusField,
    value: boolean,
  ) => void;
  isMoveMode: boolean;
  draggedBlockId: number | null;
  dragPosition: DragPosition | null;
  resizeData: ResizeData | null;
  draggedData: DragData | null;
  calendarRef: React.RefObject<HTMLDivElement | null>;
  suppressClickRef: React.MutableRefObject<boolean>;
  getEventsForDate: (date: Date) => CalendarEvent[];
  onEventClick: (event: CalendarEvent) => void;
  onEventChange: (event: CalendarEvent, changes: Pick<CalendarEvent, "date" | "time" | "duration">) => void;
}

type EventDrag = { event: CalendarEvent; date: string; time: string; duration: number };
const EVENT_SNAP_MINUTES = 5;

export function WeekDayView({
  hourHeight,
  onHourHeightChange,
  visibleDates,
  timeSlots,
  totalWorkMinutes,
  currentUser,
  holidaysByDate,
  clients,
  getAppointmentBlocks,
  getAppointmentColor,
  getExamName = (appointment) => appointment.exam_name,
  getAppointmentDuration,
  getDynamicTimeRange,
  handleTimeSlotClick,
  handleMouseDown,
  handleResizeStart,
  openEditDialog,
  onAppointmentContextMenu,
  onAppointmentSelect,
  onAppointmentStatusChange,
  onAppointmentStatusOpen,
  isMoveMode,
  draggedBlockId,
  dragPosition,
  resizeData,
  draggedData,
  calendarRef,
  suppressClickRef,
  getEventsForDate,
  onEventClick,
  onEventChange,
}: WeekDayViewProps) {
  const { locale } = useAppLocale();
  const { t } = useTranslation();
  const dateLocale = getDateLocale(locale);
  const calendarHeight = (totalWorkMinutes / 60) * hourHeight;
  const showQuarters = hourHeight >= QUARTER_LABELS_MIN_HOUR_HEIGHT;
  const toPx = (minutes: number) => (minutes / 60) * hourHeight;
  const [eventDrag, setEventDrag] = React.useState<EventDrag | null>(null);
  const suppressEventClick = React.useRef(false);
  const firstMinutes = timeSlots[0]?.startMinutes ?? 0;
  const lastMinutes = firstMinutes + totalWorkMinutes;

  // General events move by dragging the card and change length by dragging its bottom edge.
  const startEventDrag = (mouseEvent: React.MouseEvent, event: CalendarEvent, mode: "move" | "resize") => {
    if (mouseEvent.button !== 0 || isMoveMode || !event.id) return;
    mouseEvent.preventDefault();
    mouseEvent.stopPropagation();
    const startX = mouseEvent.clientX;
    const startY = mouseEvent.clientY;
    const startMinutes = timeToMinutes(event.time);
    const snap = (minutes: number) => Math.round(minutes / EVENT_SNAP_MINUTES) * EVENT_SNAP_MINUTES;
    let latest: EventDrag = { event, date: event.date, time: event.time, duration: event.duration };
    let moved = false;
    const handleMove = (moveEvent: MouseEvent) => {
      if (!moved && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 4) return;
      moved = true;
      const deltaMinutes = ((moveEvent.clientY - startY) / hourHeight) * 60;
      if (mode === "resize") {
        const duration = Math.max(EVENT_SNAP_MINUTES, Math.min(lastMinutes - startMinutes, snap(event.duration + deltaMinutes)));
        latest = { ...latest, duration };
      } else {
        const column = (document.elementsFromPoint?.(moveEvent.clientX, moveEvent.clientY) ?? [])
          .map((element) => element.closest<HTMLElement>("[data-calendar-date]"))
          .find(Boolean);
        const start = Math.max(firstMinutes, Math.min(lastMinutes - event.duration, snap(startMinutes + deltaMinutes)));
        latest = { ...latest, date: column?.dataset.calendarDate ?? latest.date, time: minutesToTime(start) };
      }
      setEventDrag(latest);
    };
    const handleUp = () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      document.body.style.cursor = "";
      setEventDrag(null);
      if (!moved) return;
      suppressEventClick.current = true;
      const { date, time, duration } = latest;
      if (date !== event.date || time !== event.time || duration !== event.duration) onEventChange(event, { date, time, duration });
    };
    document.body.style.cursor = mode === "resize" ? "ns-resize" : "grabbing";
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
  };

  const eventsForColumn = (date: Date) => {
    const key = format(date, "yyyy-MM-dd");
    const events = getEventsForDate(date).filter((event) => event.id !== eventDrag?.event.id);
    return eventDrag?.date === key
      ? [...events, { ...eventDrag.event, date: eventDrag.date, time: eventDrag.time, duration: eventDrag.duration }]
      : events;
  };

  // With quarter hours on screen, a click books the quarter it lands on.
  const slotTimeAt = (
    slot: WeekDayViewProps["timeSlots"][number],
    yInSlot: number,
  ) => {
    if (!showQuarters) return slot.time;
    const quarter = Math.floor(((yInSlot / hourHeight) * 60) / 15) * 15;
    return minutesToTime(
      slot.startMinutes +
        Math.max(0, Math.min(slot.durationMinutes - 15, quarter)),
    );
  };

  const handleZoomStart = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const grabY = event.clientY - event.currentTarget.getBoundingClientRect().top;
    const startY = event.clientY;
    const startHeight = hourHeight;
    const handleMove = (moveEvent: MouseEvent) =>
      onHourHeightChange(
        hourHeightForDrag(startHeight, grabY, moveEvent.clientY - startY),
      );
    const handleUp = () => {
      document.body.style.cursor = "";
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
    document.body.style.cursor = "ns-resize";
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
  };

  const handleMoveModeColumnClick = (
    event: React.MouseEvent<HTMLDivElement>,
    date: Date,
  ) => {
    if (!isMoveMode) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const y = Math.max(0, event.clientY - rect.top);
    let offset = 0;
    let yInSlot = 0;
    const clickedSlot =
      timeSlots.find((slot) => {
        const height = toPx(slot.durationMinutes);
        const isMatch = y >= offset && y < offset + height;
        if (isMatch) yInSlot = y - offset;
        offset += height;
        return isMatch;
      }) || timeSlots[timeSlots.length - 1];

    if (!clickedSlot) return;
    event.preventDefault();
    event.stopPropagation();
    handleTimeSlotClick(date, slotTimeAt(clickedSlot, yInSlot), event);
  };

  return (
    <div
      className={`flex flex-col rounded-t-xl ${isMoveMode ? "ring-offset-background ring-4 ring-yellow-300/70 ring-offset-2" : ""}`}
      style={{
        height: "calc(100vh - 190px)",
        maxHeight: `${50 + calendarHeight}px`,
      }}
      ref={calendarRef}
    >
      {/* Fixed header */}
      <div className="bg-card sticky top-0 flex rounded-t-xl border-b">
        {/* Time column header */}
        <div className="h-10 w-16 border-l bg-transparent"></div>
        {/* Day headers */}
        <div
          className="grid flex-1"
          style={{ gridTemplateColumns: `repeat(${visibleDates.length}, 1fr)` }}
        >
          {visibleDates.map((date, dateIndex) => {
            const dateStr = format(date, "yyyy-MM-dd");
            const vacation = [
              ...(currentUser?.system_vacation_dates || []),
              ...(currentUser?.added_vacation_dates || []),
            ].includes(dateStr);
            const holiday = holidaysByDate[dateStr];
            return (
              <div
                key={dateIndex}
                className={`relative flex h-10 items-center justify-center bg-transparent text-sm font-medium ${
                  isToday(date) ? "bg-primary/10 text-primary" : ""
                } ${dateIndex < visibleDates.length - 1 ? "border-l" : ""} ${dateIndex === visibleDates.length - 1 ? "rounded-tr-md" : ""}`}
              >
                {format(date, "EEE d/M", { locale: dateLocale })}
                {vacation && (
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-red-500" />
                      </TooltipTrigger>
                      <TooltipContent side="top" align="end">
                        {t("vacationDay")}
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                )}
                {!vacation && holiday && (
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-blue-500" />
                      </TooltipTrigger>
                      <TooltipContent side="top" align="end">
                        {holiday.name}
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Scrollable content */}
      <div
        className="flex-1 overflow-y-auto"
        style={{ scrollbarWidth: "none" }}
      >
        <div className="flex" style={{ height: `${calendarHeight}px` }}>
          {/* Time column: drag up/down to resize the hours, double-click to reset */}
          <div
            className="w-16 cursor-ns-resize select-none"
            title={t("calendarZoomHint")}
            onMouseDown={handleZoomStart}
            onDoubleClick={() => onHourHeightChange(DEFAULT_HOUR_HEIGHT)}
          >
            {timeSlots.map((slot, index) => (
              <div
                key={slot.time}
                className={`relative flex items-start justify-center border-l pt-1 ${
                  index === timeSlots.length - 1 ? "" : "border-b"
                }`}
                style={{ height: `${toPx(slot.durationMinutes)}px` }}
              >
                <span className="text-muted-foreground text-xs">
                  {slot.time}
                </span>
                {showQuarters &&
                  QUARTERS.filter((minutes) => minutes < slot.durationMinutes).map(
                    (minutes) => (
                      <span
                        key={minutes}
                        className="text-muted-foreground/70 absolute inset-x-0 pt-1 text-center text-[10px] leading-3 tabular-nums"
                        style={{ top: `${toPx(minutes)}px` }}
                      >
                        {minutesToTime(slot.startMinutes + minutes)}
                      </span>
                    ),
                  )}
              </div>
            ))}
          </div>

          {/* Day columns */}
          <div
            className="grid flex-1"
            style={{
              gridTemplateColumns: `repeat(${visibleDates.length}, 1fr)`,
            }}
          >
            {visibleDates.map((date, dateIndex) => {
              const dayBlocks = getAppointmentBlocks(date);
              return (
                <div
                  key={dateIndex}
                  className="relative"
                  data-calendar-date={format(date, "yyyy-MM-dd")}
                  onClickCapture={(event) =>
                    handleMoveModeColumnClick(event, date)
                  }
                >
                  {/* Time slots */}
                  <div className="relative">
                    {timeSlots.map((slot, slotIndex) => (
                      <div
                        key={`${dateIndex}-${slotIndex}`}
                        className={`hover:bg-muted/30 relative cursor-pointer ${
                          dateIndex < visibleDates.length - 1 ? "border-l" : ""
                        } ${slotIndex === timeSlots.length - 1 ? "" : "border-b"}`}
                        style={{
                          height: `${toPx(slot.durationMinutes)}px`,
                        }}
                        onClick={(e) =>
                          handleTimeSlotClick(
                            date,
                            slotTimeAt(
                              slot,
                              e.clientY - e.currentTarget.getBoundingClientRect().top,
                            ),
                            e,
                            showQuarters ? 15 : slot.durationMinutes,
                          )
                        }
                      >
                        {showQuarters &&
                          QUARTERS.filter(
                            (minutes) => minutes < slot.durationMinutes,
                          ).map((minutes) => (
                            <div
                              key={minutes}
                              className="pointer-events-none absolute inset-x-0 border-t border-dashed border-border"
                              style={{ top: `${toPx(minutes)}px` }}
                            />
                          ))}
                        {/* Current time indicator */}
                        {isToday(date) &&
                          (() => {
                            const now = new Date();
                            const currentMinutes =
                              getHours(now) * 60 + getMinutes(now);
                            const slotEndMinutes =
                              slot.startMinutes + slot.durationMinutes;

                            if (
                              currentMinutes >= slot.startMinutes &&
                              currentMinutes < slotEndMinutes
                            ) {
                              const topOffset = toPx(
                                currentMinutes - slot.startMinutes,
                              );
                              return (
                                <div
                                  className="absolute right-0 left-0 z-10 h-0.5 bg-red-500"
                                  style={{ top: `${topOffset}px` }}
                                >
                                  <div className="absolute -top-1 -left-1 h-2 w-2 rounded-full bg-red-500"></div>
                                </div>
                              );
                            }
                            return null;
                          })()}
                      </div>
                    ))}

                    {/* General events, under any appointment at the same time */}
                    {eventsForColumn(date).map((event) => {
                      const start = timeToMinutes(event.time) - firstMinutes;
                      const height = Math.max(toPx(event.duration), 16);
                      const timeRange = getAppointmentTimeRange(event.time, event.duration);
                      const label = event.from_google ? t("calendarEventFromGoogle") : t("calendarEventLabel");
                      const text = event.text || (event.from_google ? t("calendarEventFromGoogle") : "");
                      const dragging = eventDrag?.event.id === event.id;
                      const Icon = event.from_google ? CalendarDays : StickyNote;
                      return (
                        <div
                          key={`event-${event.id}`}
                          role="button"
                          tabIndex={0}
                          className={`group/event absolute inset-x-0 flex select-none flex-col overflow-hidden rounded-md border px-1.5 py-0.5 text-start text-[11px] leading-4 shadow-sm transition-shadow hover:shadow-md ${
                            dragging ? "z-40 cursor-grabbing shadow-lg ring-2 ring-primary/40" : "z-[1] cursor-grab"
                          } ${event.from_google
                            ? "border-sky-300 bg-sky-50 text-sky-950 dark:border-sky-700 dark:bg-sky-950/60 dark:text-sky-100"
                            : "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-100"}`}
                          style={{ top: `${toPx(start)}px`, height: `${height}px` }}
                          title={[label, timeRange, event.text].filter(Boolean).join(" • ")}
                          onMouseDown={(mouseEvent) => startEventDrag(mouseEvent, event, "move")}
                          onKeyDown={(keyEvent) => {
                            if (keyEvent.key === "Enter" || keyEvent.key === " ") {
                              keyEvent.preventDefault();
                              onEventClick(event);
                            }
                          }}
                          onClick={(clickEvent) => {
                            clickEvent.stopPropagation();
                            if (suppressEventClick.current) {
                              suppressEventClick.current = false;
                              return;
                            }
                            if (!isMoveMode) onEventClick(event);
                          }}
                        >
                          <span className="flex min-w-0 items-center gap-1 font-medium">
                            <Icon className="h-3 w-3 shrink-0" aria-hidden />
                            <span className="shrink-0 tabular-nums" dir="ltr">
                              {dragging ? timeRange : formatAppointmentTime(event.time)}
                            </span>
                            {height < 32 && <span className="min-w-0 truncate">{text}</span>}
                          </span>
                          {height >= 32 && <span className="line-clamp-3 min-w-0 break-words whitespace-pre-line">{text}</span>}
                          <span
                            aria-hidden
                            className="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize"
                            onMouseDown={(mouseEvent) => startEventDrag(mouseEvent, event, "resize")}
                          />
                        </div>
                      );
                    })}

                    {/* Appointment blocks */}
                    {dayBlocks.map((block) => {
                      const isDragging = draggedBlockId === block.id;
                      const isResizing = resizeData?.appointmentId === block.id;
                      const isInCurrentColumn =
                        dragPosition && isSameDay(dragPosition.date, date);

                      const userColor = getAppointmentColor(block);

                      // Determine which specific corners touch neighbors
                      const blockTop = block.top;
                      const blockBottom = block.top + block.height;
                      const blockLeft = block.left;
                      const blockRight = block.left + block.width;

                      let topLeftRounded = true;
                      let topRightRounded = true;
                      let bottomLeftRounded = true;
                      let bottomRightRounded = true;

                      dayBlocks.forEach((otherBlock) => {
                        if (otherBlock.id === block.id) return;

                        const otherTop = otherBlock.top;
                        const otherBottom = otherBlock.top + otherBlock.height;
                        const otherLeft = otherBlock.left;
                        const otherRight = otherBlock.left + otherBlock.width;

                        // Check if blocks are adjacent horizontally
                        const adjacentLeft =
                          Math.abs(otherRight - blockLeft) < 1;
                        const adjacentRight =
                          Math.abs(otherLeft - blockRight) < 1;

                        if (adjacentLeft) {
                          // Neighbor on the left - check which corners touch
                          if (otherTop <= blockTop && otherBottom > blockTop) {
                            topLeftRounded = false;
                          }
                          if (
                            otherTop < blockBottom &&
                            otherBottom >= blockBottom
                          ) {
                            bottomLeftRounded = false;
                          }
                        }

                        if (adjacentRight) {
                          // Neighbor on the right - check which corners touch
                          if (otherTop <= blockTop && otherBottom > blockTop) {
                            topRightRounded = false;
                          }
                          if (
                            otherTop < blockBottom &&
                            otherBottom >= blockBottom
                          ) {
                            bottomRightRounded = false;
                          }
                        }
                      });

                      // If this block is being dragged and is in current column, use drag position
                      let blockStyle = {
                        top: `${block.top}px`,
                        height: `${block.height}px`,
                        left: `${block.left}%`,
                        width: `${block.width}%`,
                        zIndex: isDragging || isResizing ? 45 : block.zIndex,
                        backgroundColor: userColor,
                        borderColor: userColor,
                      };

                      if (
                        isDragging &&
                        isInCurrentColumn &&
                        dragPosition &&
                        draggedData
                      ) {
                        blockStyle.top = `${dragPosition.y}px`;
                      }

                      // Hide the original block if it's being dragged and moved to another column
                      if (
                        isDragging &&
                        dragPosition &&
                        !isSameDay(dragPosition.date, date)
                      ) {
                        return null;
                      }

                      // Create border radius class based on which corners touch neighbors
                      let borderRadiusClass = "";
                      if (topLeftRounded) borderRadiusClass += "rounded-tl-md ";
                      if (topRightRounded)
                        borderRadiusClass += "rounded-tr-md ";
                      if (bottomLeftRounded)
                        borderRadiusClass += "rounded-bl-md ";
                      if (bottomRightRounded)
                        borderRadiusClass += "rounded-br-md ";
                      borderRadiusClass =
                        borderRadiusClass.trim() || "rounded-none";

                      const appointmentDuration = getAppointmentDuration(block);
                      const displayedTimeRange =
                        draggedBlockId === block.id && dragPosition
                          ? getAppointmentTimeRange(
                              dragPosition.time,
                              appointmentDuration,
                            )
                          : resizeData && resizeData.appointmentId === block.id
                            ? getDynamicTimeRange(block)
                            : getAppointmentTimeRange(
                                block.time || "",
                                appointmentDuration,
                              );
                      const displayedStartTime =
                        draggedBlockId === block.id && dragPosition
                          ? dragPosition.time
                          : block.time || "";
                      const client =
                        block.client ??
                        clients.find((item) => item.id === block.client_id);
                      const appointmentTitle = [
                        displayedTimeRange,
                        getClientName(client),
                      ]
                        .filter(Boolean)
                        .join(" • ");

                      return (
                        <div
                          key={block.id}
                          className={`absolute text-white ${borderRadiusClass} group overflow-hidden border text-xs transition-all duration-150 ${
                            isDragging || isResizing
                              ? "shadow-lg"
                              : "hover:shadow-md"
                          }`}
                          style={{
                            ...blockStyle,
                            borderWidth: "1px",
                            borderColor: "rgba(255, 255, 255, 0.3)",
                          }}
                          title={appointmentTitle}
                          onContextMenu={(e) =>
                            onAppointmentContextMenu(e, block)
                          }
                        >
                          {/* Top resize handle */}
                          <div
                            className="absolute top-[-5px] right-0 left-0 z-20"
                            style={{
                              height: "10px",
                              cursor: "ns-resize",
                            }}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              handleResizeStart(e, block, "top");
                            }}
                          />

                          {/* A tick once the client confirmed, a green double tick once they arrived; on hover otherwise */}
                          <AppointmentStatusControl
                            status={block}
                            onChange={(field, value) =>
                              onAppointmentStatusChange(block, field, value)
                            }
                            className="absolute top-[3px] left-[3px] z-10"
                            onOpenChange={(open) => open && onAppointmentStatusOpen?.()}
                          />

                          {/* Main content - draggable area */}
                          <div
                            className={`relative z-0 flex h-full flex-col justify-start py-[0.5px] pr-1 ${
                              appointmentStatusIcon(block) ? "pl-[19px]" : "pl-1"
                            }`}
                            style={{
                              cursor: resizeData ? "default" : "move",
                              marginTop: "1px",
                              marginBottom: "1px",
                            }}
                            onMouseDown={(e) => {
                              if (!resizeData) {
                                handleMouseDown(e, block);
                              }
                            }}
                            onClick={(e) => {
                              // Suppress click if a drag just happened or during resize
                              if (
                                suppressClickRef.current ||
                                draggedData ||
                                resizeData
                              ) {
                                e.preventDefault();
                                e.stopPropagation();
                                suppressClickRef.current = false;
                                return;
                              }
                              e.preventDefault();
                              e.stopPropagation();
                              onAppointmentSelect(block);
                              openEditDialog(block);
                            }}
                          >
                            <AppointmentCardContent
                              height={block.height}
                              timeRange={displayedTimeRange}
                              startTime={formatAppointmentTime(
                                displayedStartTime,
                              )}
                              client={client}
                              examName={getExamName(block)}
                              note={block.note}
                            />
                          </div>

                          {/* Bottom resize handle */}
                          <div
                            className="absolute right-0 bottom-[-5px] left-0 z-20"
                            style={{
                              height: "10px",
                              cursor: "ns-resize",
                            }}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              handleResizeStart(e, block, "bottom");
                            }}
                          />
                        </div>
                      );
                    })}

                    {/* Show dragged block in new position if moved to this column */}
                    {dragPosition &&
                      draggedData &&
                      isSameDay(dragPosition.date, date) &&
                      !dayBlocks.some(
                        (block) => block.id === draggedBlockId,
                      ) && (
                        <div
                          className="absolute rounded-md border text-xs text-white shadow-lg"
                          style={{
                            top: `${dragPosition.y}px`,
                            height: `${toPx(getAppointmentDuration(draggedData.appointment))}px`,
                            left: "0%",
                            width: "100%",
                            zIndex: 45,
                            backgroundColor: getAppointmentColor(draggedData.appointment),
                            borderWidth: "1px",
                            borderColor: "rgba(255, 255, 255, 0.3)",
                          }}
                        >
                          <AppointmentCardContent
                            height={toPx(
                              getAppointmentDuration(draggedData.appointment),
                            )}
                            timeRange={getAppointmentTimeRange(
                              dragPosition.time,
                              getAppointmentDuration(draggedData.appointment),
                            )}
                            startTime={formatAppointmentTime(dragPosition.time)}
                            client={clients.find(
                              (client) =>
                                client.id === draggedData.appointment.client_id,
                            )}
                            examName={getExamName(draggedData.appointment)}
                            note={draggedData.appointment.note}
                          />
                        </div>
                      )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

import React from "react";
import { addDays, addMonths, endOfMonth, endOfWeek, format, isSameDay, startOfMonth, startOfWeek } from "date-fns";
import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useUser } from "@/contexts/UserContext";
import { startAfterBusy } from "@/lib/appointment-duration";
import { getDateLocale } from "@/localization/date-locale";
import { useAppLocale } from "@/localization/use-app-locale";
import { clampHourHeight } from "@/pages/HomePage/calendar-zoom";
import { cn } from "@/utils/tailwind";
import { PhoneSegments } from "./PhoneSheet";
import { PHONE_HOUR_HEIGHT, clock, dragStep, minutesOf, type CalendarItem } from "./calendar/day-layout";
import { DayTimeline } from "./calendar/DayTimeline";
import { EntrySheet, type EntryDraft } from "./calendar/EntrySheet";
import { ItemSheet } from "./calendar/ItemSheet";
import { MonthGrid } from "./calendar/MonthGrid";
import { fromIso, isoDay, usePhoneCalendar, weeksAround } from "./calendar/use-phone-calendar";

const VIEW_KEY = "prysm:phone-calendar-view";
const HEIGHT_KEY = "prysm:phone-hour-height";
const VIEWS = ["day", "month", "list"] as const;
type View = (typeof VIEWS)[number];
const AGENDA_DAYS = 14;

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const store = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // A preference that is not kept is not worth an error.
  }
};

/** The present moment, refreshed often enough for the line that marks it. */
function useNow() {
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => {
    const update = () => setNow(new Date());
    const timer = window.setInterval(update, 30_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  return now;
}

function Agenda({ day, itemsByDay, holidays, formatDay, onOpen }: {
  day: Date;
  itemsByDay: Map<string, CalendarItem[]>;
  holidays: Record<string, { name: string }>;
  formatDay: (date: Date) => string;
  onOpen: (item: CalendarItem) => void;
}) {
  const { t } = useTranslation();
  const days = Array.from({ length: AGENDA_DAYS }, (_, index) => addDays(day, index))
    .map((date) => ({ date, iso: isoDay(date) }))
    .filter(({ iso }, index) => index === 0 || itemsByDay.get(iso)?.length);
  return (
    <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-28">
      {days.map(({ date, iso }) => {
        const items = itemsByDay.get(iso) || [];
        return (
          <section key={iso} className="mb-5">
            <h2 className="mb-1 flex items-baseline gap-2 text-sm font-semibold">
              {formatDay(date)}
              {holidays[iso] && <span className="text-muted-foreground font-normal">{holidays[iso].name}</span>}
            </h2>
            {items.length ? (
              <ul className="divide-border divide-y">
                {items.map((item) => (
                  <li key={item.key}>
                    <button type="button" onClick={() => onOpen(item)} className="active:bg-muted flex min-h-15 w-full items-center gap-3 py-2 text-start">
                      <span className="w-11 shrink-0 text-center text-sm tabular-nums" dir="ltr">
                        <span className="block font-semibold">{clock(item.start)}</span>
                        <span className="text-muted-foreground block text-xs">{clock(item.start + item.duration)}</span>
                      </span>
                      <span className={cn("size-2.5 shrink-0 rounded-full", !item.color && "bg-muted-foreground/40")} style={item.color ? { background: item.color } : undefined} aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-base font-medium">{item.title}</span>
                        <span className="text-muted-foreground block truncate text-sm">{item.subtitle}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground py-2 text-sm">{t("mobile.freeDay")}</p>
            )}
          </section>
        );
      })}
    </div>
  );
}

export default function PhoneCalendarPage() {
  const { t } = useTranslation();
  const { locale, direction } = useAppLocale();
  const { currentUser } = useUser();
  const dateLocale = getDateLocale(locale);
  const now = useNow();
  const [day, setDay] = React.useState(() => new Date());
  const [view, setViewState] = React.useState<View>(() => VIEWS.find((value) => value === read(VIEW_KEY)) ?? "day");
  const setView = (next: View) => {
    store(VIEW_KEY, next);
    setViewState(next);
  };
  const [hourHeight, setHourHeight] = React.useState(() => clampHourHeight(Number(read(HEIGHT_KEY)) || PHONE_HOUR_HEIGHT));
  React.useEffect(() => store(HEIGHT_KEY, String(hourHeight)), [hourHeight]);
  const [openItem, setOpenItem] = React.useState<CalendarItem | null>(null);
  const [draft, setDraft] = React.useState<EntryDraft | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const [dropDay, setDropDay] = React.useState<string | null>(null);
  const monthDays: Date[] = [];
  for (let date = startOfWeek(startOfMonth(day), { weekStartsOn: 0 }); date <= endOfWeek(endOfMonth(day), { weekStartsOn: 0 }); date = addDays(date, 1)) monthDays.push(date);
  const range = view === "month" ? { start: isoDay(monthDays[0]), end: isoDay(monthDays[monthDays.length - 1]) } : weeksAround(day);
  const calendar = usePhoneCalendar(day, range, dragging);

  const iso = isoDay(day);
  const items = React.useMemo(() => calendar.itemsByDay.get(iso) || [], [calendar.itemsByDay, iso]);
  const week = Array.from({ length: 7 }, (_, index) => addDays(startOfWeek(day, { weekStartsOn: 0 }), index));
  const step = dragStep(calendar.defaultDuration, hourHeight);
  const formatDay = (date: Date) => format(date, locale === "en" ? "EEEE, MMMM d" : "EEEE, d MMMM", { locale: dateLocale });

  const create = (start: number) => {
    // An hour that is already taken starts right after what is in it, as on the desktop.
    const time = startAfterBusy(clock(start), 30, items.map((item) => ({ time: clock(item.start), duration: item.duration })), calendar.defaultDuration);
    setDraft({ date: iso, start: minutesOf(time) ?? start });
  };
  const createNext = () => {
    const minutes = now.getHours() * 60 + now.getMinutes();
    const isToday = isSameDay(day, now);
    create(isToday && minutes < 23 * 60 ? Math.max(calendar.workStart, Math.ceil(minutes / 30) * 30) : calendar.workStart);
  };

  // The week strip turns to the next week with a swipe, like the day below it.
  const swipeStart = React.useRef<number | null>(null);

  return (
    <div dir={direction} className="relative flex min-h-0 flex-1 flex-col">
      <div className={cn("shrink-0 px-4 pb-2", view !== "month" && "border-border border-b")}>
        <div className="flex min-h-11 items-center gap-3">
          <button type="button" onClick={() => setView("month")} className="min-w-0 flex-1 truncate text-start text-base font-semibold">
            {format(day, day.getFullYear() === now.getFullYear() ? "LLLL" : "LLLL yyyy", { locale: dateLocale })}
          </button>
          <button type="button" onClick={() => setDay(new Date())} aria-label={t("mobile.goToToday")} className="grid size-11 shrink-0 place-items-center">
            <span className="border-foreground grid h-6 w-6 place-items-center rounded-[5px] border-2 border-t-[5px] text-[11px] leading-none font-bold tabular-nums">{now.getDate()}</span>
          </button>
          <PhoneSegments
            label={t("mobile.calendarView")}
            className="w-44 shrink-0"
            value={view}
            onChange={setView}
            options={VIEWS.map((value): { value: View; label: string } => ({ value, label: t(`mobile.view_${value}`) }))}
          />
        </div>
        {view !== "month" && (
        <div
          className="mt-1 grid touch-pan-y grid-cols-7"
          onTouchStart={(event) => { swipeStart.current = event.touches[0].clientX; }}
          onTouchEnd={(event) => {
            const dx = event.changedTouches[0].clientX - (swipeStart.current ?? event.changedTouches[0].clientX);
            if (Math.abs(dx) > 50) setDay(addDays(day, dx > 0 === (direction === "rtl") ? 7 : -7));
          }}
        >
          {week.map((date) => {
            const value = isoDay(date);
            const selected = value === iso;
            const today = isSameDay(date, now);
            const count = calendar.itemsByDay.get(value)?.length || 0;
            return (
              <button
                key={value}
                type="button"
                data-drop-day={value}
                aria-pressed={selected}
                aria-label={`${formatDay(date)}, ${t("mobile.itemCount", { count })}`}
                onClick={() => setDay(date)}
                className={cn("flex flex-col items-center gap-0.5 rounded-xl py-1", dropDay === value && "bg-primary/20")}
              >
                <span className="text-muted-foreground text-xs">{format(date, "EEEEE", { locale: dateLocale })}</span>
                <span className={cn("grid size-9 place-items-center rounded-full text-base tabular-nums", today && "text-primary font-bold", selected && "bg-primary text-primary-foreground font-semibold")}>
                  {date.getDate()}
                </span>
                <span className="flex h-1.5 items-center gap-0.5" aria-hidden="true">
                  {Array.from({ length: Math.min(3, Math.ceil(count / 3)) }, (_, index) => <span key={index} className="bg-primary/60 size-1 rounded-full" />)}
                </span>
              </button>
            );
          })}
        </div>
        )}
      </div>

      {view === "day" && (
        <div className="flex shrink-0 items-baseline justify-between gap-3 px-4 pt-2.5 pb-1">
          <h1 className="truncate text-base font-semibold">{formatDay(day)}</h1>
          <span className="text-muted-foreground shrink-0 truncate text-sm">
            {calendar.holidays[iso]?.name || (calendar.isLoading ? "" : t("mobile.itemCount", { count: items.length }))}
          </span>
        </div>
      )}

      {view === "month" && !calendar.isError ? (
        <MonthGrid
          days={monthDays}
          month={day}
          today={now}
          selected={day}
          itemsByDay={calendar.itemsByDay}
          holidays={calendar.holidays}
          onOpenDay={(date) => { setDay(date); setView("day"); }}
          onSwipe={(where) => setDay(startOfMonth(addMonths(day, where === "next" ? 1 : -1)))}
        />
      ) : calendar.isLoading ? (
        <div className="space-y-3 p-4" role="status" aria-label={t("loading")}>
          {[0, 1, 2, 3, 4].map((row) => <Skeleton key={row} className="h-16 w-full rounded-xl" />)}
        </div>
      ) : calendar.isError ? (
        <div className="m-auto p-8 text-center">
          <p className="text-muted-foreground mb-4">{t("mobile.calendarFailed")}</p>
          <Button onClick={() => void calendar.retry()} className="h-11 rounded-xl px-6">{t("tryAgain")}</Button>
        </div>
      ) : view === "list" ? (
        <Agenda day={day} itemsByDay={calendar.itemsByDay} holidays={calendar.holidays} formatDay={formatDay} onOpen={setOpenItem} />
      ) : (
        <DayTimeline
          day={iso}
          items={items}
          workStart={calendar.workStart}
          workEnd={calendar.workEnd}
          step={step}
          hourHeight={hourHeight}
          onHourHeight={setHourHeight}
          now={isSameDay(day, now) ? now.getHours() * 60 + now.getMinutes() : null}
          onOpen={setOpenItem}
          onCreate={create}
          onReschedule={(item, to) => void calendar.reschedule(item, to)}
          onStatusChange={(appointment, field, value) => void calendar.setStatus(appointment, field, value)}
          onDragDay={setDropDay}
          onDragging={setDragging}
          onSwipe={(where) => setDay(addDays(day, where === "next" ? 1 : -1))}
        />
      )}

      {!dragging && !calendar.isError && (
        <button type="button" onClick={createNext} disabled={calendar.isLoading} aria-label={t("mobile.addToCalendar")} className="bg-primary text-primary-foreground absolute end-4 bottom-4 z-30 grid size-14 place-items-center rounded-2xl shadow-md active:opacity-80">
          <Plus className="size-7" aria-hidden="true" />
        </button>
      )}

      {openItem && !draft && (
        <ItemSheet
          item={openItem}
          dayLabel={formatDay(fromIso(openItem.date))}
          calendar={calendar}
          onClose={() => setOpenItem(null)}
          onEdit={() => setDraft({ item: openItem, date: openItem.date, start: openItem.start })}
        />
      )}
      {draft && (
        <EntrySheet
          key={`${currentUser?.id}-${draft.item?.key ?? "new"}`}
          draft={draft}
          calendar={calendar}
          onClose={() => { setDraft(null); setOpenItem(null); }}
          onSaved={(date) => { setDraft(null); setOpenItem(null); setDay(fromIso(date)); }}
        />
      )}
    </div>
  );
}

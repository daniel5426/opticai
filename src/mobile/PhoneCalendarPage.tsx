import React from "react";
import { addDays, format, isSameDay, startOfWeek } from "date-fns";
import { useTranslation } from "react-i18next";
import { ChevronDown, List, Plus, Rows3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Skeleton } from "@/components/ui/skeleton";
import { useUser } from "@/contexts/UserContext";
import { startAfterBusy } from "@/lib/appointment-duration";
import { getDateLocale } from "@/localization/date-locale";
import { useAppLocale } from "@/localization/use-app-locale";
import { cn } from "@/utils/tailwind";
import { PhoneSheet } from "./PhoneSheet";
import { clock, dragStep, minutesOf, type CalendarItem } from "./calendar/day-layout";
import { DayTimeline } from "./calendar/DayTimeline";
import { EntrySheet, type EntryDraft } from "./calendar/EntrySheet";
import { ItemSheet } from "./calendar/ItemSheet";
import { fromIso, isoDay, usePhoneCalendar } from "./calendar/use-phone-calendar";

const VIEW_KEY = "prysm:phone-calendar-view";
const HINT_KEY = "prysm:phone-calendar-hint";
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
            <h2 className="mb-2 flex items-baseline gap-2 text-sm font-semibold">
              {formatDay(date)}
              {holidays[iso] && <span className="text-muted-foreground font-normal">{holidays[iso].name}</span>}
            </h2>
            {items.length ? (
              <ul className="bg-card divide-border/60 divide-y overflow-hidden rounded-2xl shadow-sm">
                {items.map((item) => (
                  <li key={item.key}>
                    <button type="button" onClick={() => onOpen(item)} className="active:bg-muted/60 flex min-h-16 w-full items-center gap-3 px-3.5 py-2.5 text-start">
                      <span className="w-11 shrink-0 text-center text-sm tabular-nums" dir="ltr">
                        <span className="block font-semibold">{clock(item.start)}</span>
                        <span className="text-muted-foreground block text-xs">{clock(item.start + item.duration)}</span>
                      </span>
                      <span className={cn("w-1 shrink-0 self-stretch rounded-full", !item.color && "bg-muted-foreground/40")} style={item.color ? { background: item.color } : undefined} aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-base font-medium">{item.title}</span>
                        <span className="text-muted-foreground block truncate text-sm">{item.subtitle}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground bg-card rounded-2xl px-4 py-5 text-center text-sm shadow-sm">{t("mobile.freeDay")}</p>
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
  const [view, setView] = React.useState<"day" | "list">(() => (read(VIEW_KEY) === "list" ? "list" : "day"));
  const [monthOpen, setMonthOpen] = React.useState(false);
  const [openItem, setOpenItem] = React.useState<CalendarItem | null>(null);
  const [draft, setDraft] = React.useState<EntryDraft | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const [dropDay, setDropDay] = React.useState<string | null>(null);
  const [showHint, setShowHint] = React.useState(() => !read(HINT_KEY));
  const calendar = usePhoneCalendar(day, dragging);

  const iso = isoDay(day);
  const items = React.useMemo(() => calendar.itemsByDay.get(iso) || [], [calendar.itemsByDay, iso]);
  const week = Array.from({ length: 7 }, (_, index) => addDays(startOfWeek(day, { weekStartsOn: 0 }), index));
  const step = dragStep(calendar.defaultDuration);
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
  const dismissHint = () => {
    store(HINT_KEY, "1");
    setShowHint(false);
  };

  // The week strip turns to the next week with a swipe, like the day below it.
  const swipeStart = React.useRef<number | null>(null);

  return (
    <div dir={direction} className="relative flex min-h-0 flex-1 flex-col">
      <div className="bg-background/90 border-border/60 shrink-0 border-b px-4 pb-2">
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setMonthOpen(true)} aria-label={t("mobile.chooseDate")} className="flex min-h-11 min-w-0 flex-1 items-center gap-1 text-start text-base font-medium">
            <span className="truncate">{format(day, "LLLL yyyy", { locale: dateLocale })}</span>
            <ChevronDown className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
          </button>
          {!isSameDay(day, now) && (
            <button type="button" onClick={() => setDay(new Date())} className="bg-primary/10 text-primary min-h-9 rounded-full px-4 text-sm font-medium">{t("mobile.today")}</button>
          )}
          <button
            type="button"
            onClick={() => {
              const next = view === "day" ? "list" : "day";
              store(VIEW_KEY, next);
              setView(next);
            }}
            aria-label={t(view === "day" ? "mobile.listView" : "mobile.dayView")}
            className="bg-foreground/6 grid size-10 shrink-0 place-items-center rounded-full"
          >
            {view === "day" ? <List className="size-5" aria-hidden="true" /> : <Rows3 className="size-5" aria-hidden="true" />}
          </button>
        </div>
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
      </div>

      {view === "day" && (
        <div className="flex shrink-0 items-baseline justify-between gap-3 px-4 pt-3 pb-1">
          <h1 className="truncate text-base font-semibold">{formatDay(day)}</h1>
          <span className="text-muted-foreground shrink-0 truncate text-sm">
            {calendar.holidays[iso]?.name || (calendar.isLoading ? "" : t("mobile.itemCount", { count: items.length }))}
          </span>
        </div>
      )}

      {calendar.isLoading ? (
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
          now={isSameDay(day, now) ? now.getHours() * 60 + now.getMinutes() : null}
          onOpen={setOpenItem}
          onCreate={create}
          onReschedule={(item, to) => {
            if (showHint) dismissHint();
            void calendar.reschedule(item, to);
          }}
          onDragDay={setDropDay}
          onDragging={setDragging}
          onSwipe={(where) => setDay(addDays(day, where === "next" ? 1 : -1))}
        />
      )}

      {!dragging && !calendar.isError && (
        <div className="pointer-events-none absolute inset-x-4 bottom-4 z-30 flex items-end justify-between gap-3">
          {view === "day" && showHint && items.length > 0 ? (
            <button type="button" onClick={dismissHint} className="bg-foreground text-background pointer-events-auto max-w-64 rounded-2xl px-4 py-2.5 text-start text-sm shadow-lg">
              {t("mobile.holdToMove")} <span className="font-semibold underline underline-offset-2">{t("mobile.gotIt")}</span>
            </button>
          ) : <span />}
          <button type="button" onClick={createNext} disabled={calendar.isLoading} aria-label={t("mobile.addToCalendar")} className="bg-primary text-primary-foreground pointer-events-auto grid size-14 shrink-0 place-items-center rounded-2xl shadow-lg transition-transform active:scale-95">
            <Plus className="size-7" aria-hidden="true" />
          </button>
        </div>
      )}

      <PhoneSheet open={monthOpen} onClose={() => setMonthOpen(false)} title={t("mobile.chooseDate")}>
        <Calendar
          mode="single"
          required
          captionLayout="label"
          dir={direction}
          locale={dateLocale}
          weekStartsOn={0}
          defaultMonth={day}
          selected={day}
          onSelect={(date: Date | undefined) => {
            if (date) setDay(date);
            setMonthOpen(false);
          }}
          className="mx-auto w-full p-0 text-base [--cell-size:--spacing(11)]"
          classNames={{ root: "w-full" }}
        />
      </PhoneSheet>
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

import React from "react";
import { format, isSameDay, isSameMonth } from "date-fns";
import { useTranslation } from "react-i18next";
import { getDateLocale } from "@/localization/date-locale";
import { useAppLocale } from "@/localization/use-app-locale";
import { cn } from "@/utils/tailwind";
import { chipStyle, type CalendarItem } from "./day-layout";
import { isoDay } from "./use-phone-calendar";

const NUMBER_HEIGHT = 28;
const CHIP_HEIGHT = 17;

/** A whole month with each day's items by name. Tap a day to open it. */
export function MonthGrid({ days, month, today, selected, itemsByDay, holidays, onOpenDay, onSwipe }: {
  days: Date[];
  month: Date;
  today: Date;
  selected: Date;
  itemsByDay: Map<string, CalendarItem[]>;
  holidays: Record<string, { name: string }>;
  onOpenDay: (day: Date) => void;
  onSwipe: (direction: "next" | "previous") => void;
}) {
  const { t } = useTranslation();
  const { locale, direction } = useAppLocale();
  const dateLocale = getDateLocale(locale);
  const weeks = days.length / 7;
  const grid = React.useRef<HTMLDivElement>(null);
  const swipe = React.useRef<{ x: number; y: number } | null>(null);
  const [lines, setLines] = React.useState(3);

  // As many names as this phone has room for.
  React.useLayoutEffect(() => {
    const element = grid.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setLines(Math.max(1, Math.floor((element.clientHeight / weeks - NUMBER_HEIGHT - 2) / CHIP_HEIGHT))));
    observer.observe(element);
    return () => observer.disconnect();
  }, [weeks]);

  return (
    <div
      dir={direction}
      className="flex min-h-0 flex-1 touch-pan-y flex-col select-none"
      onTouchStart={(event) => { swipe.current = { x: event.touches[0].clientX, y: event.touches[0].clientY }; }}
      onTouchEnd={(event) => {
        const from = swipe.current;
        swipe.current = null;
        if (!from) return;
        const dx = event.changedTouches[0].clientX - from.x;
        const dy = event.changedTouches[0].clientY - from.y;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) onSwipe(dx > 0 === (direction === "rtl") ? "next" : "previous");
      }}
    >
      <div className="grid shrink-0 grid-cols-7 pb-1" aria-hidden="true">
        {days.slice(0, 7).map((date) => (
          <span key={date.getDay()} className="text-muted-foreground text-center text-xs">{format(date, "EEEEE", { locale: dateLocale })}</span>
        ))}
      </div>
      <div ref={grid} className="grid min-h-0 flex-1 grid-cols-7" style={{ gridTemplateRows: `repeat(${weeks}, minmax(0, 1fr))` }}>
        {days.map((date) => {
          const iso = isoDay(date);
          const holiday = holidays[iso]?.name;
          const items = itemsByDay.get(iso) || [];
          const all = [...(holiday ? [{ key: "holiday", title: holiday, item: undefined }] : []), ...items.map((item) => ({ key: item.key, title: item.title, item }))];
          // The last line says how many more there are, so it takes the place of one name.
          const shown = all.length > lines ? all.slice(0, lines - 1) : all;
          const outside = !isSameMonth(date, month);
          return (
            <button
              key={iso}
              type="button"
              onClick={() => onOpenDay(date)}
              aria-current={isSameDay(date, today) ? "date" : undefined}
              aria-label={`${format(date, locale === "en" ? "EEEE, MMMM d" : "EEEE, d MMMM", { locale: dateLocale })}, ${t("mobile.itemCount", { count: items.length })}`}
              className="border-border/70 active:bg-muted flex min-w-0 flex-col items-stretch overflow-hidden border-t px-px text-start not-nth-[7n+1]:border-s"
            >
              <span className="grid h-7 shrink-0 place-items-center">
                <span className={cn(
                  "grid size-6 place-items-center rounded-full text-xs tabular-nums",
                  outside && "text-muted-foreground/60",
                  isSameDay(date, selected) && "bg-foreground/10",
                  isSameDay(date, today) && "bg-primary text-primary-foreground font-semibold",
                )}>{date.getDate()}</span>
              </span>
              {shown.map(({ key, title, item }) => (
                <span
                  key={key}
                  className={cn(
                    "mb-px block h-4 shrink-0 overflow-hidden rounded-[3px] px-1 text-[10px] leading-4 whitespace-nowrap",
                    !item && "text-muted-foreground",
                    item?.kind === "event" && "bg-foreground/12 text-foreground",
                    outside && "opacity-50",
                  )}
                  style={chipStyle(item?.color)}
                >
                  {title}
                </span>
              ))}
              {shown.length < all.length && <span className="text-muted-foreground px-1 text-[10px] leading-4"><bdi dir="ltr">+{all.length - shown.length}</bdi></span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

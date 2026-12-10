import React from "react";
import { useTranslation } from "react-i18next";
import { useAppLocale } from "@/localization/use-app-locale";
import { cn } from "@/utils/tailwind";
import { HOUR_HEIGHT, clock, dragged, placeItems, visibleHours, type CalendarItem, type DragMode } from "./day-layout";

const HOLD_MS = 350;
const EDGE = 72;

type Drag = { item: CalendarItem; mode: DragMode; start: number; duration: number; day: string | null };
type Press = { pointerId: number; x: number; y: number; originY: number; item: CalendarItem; mode: DragMode; timer?: number; lifted: boolean };

/** The day strip button under the finger, so an item can be dropped on another day. */
const dayUnder = (x: number, y: number) =>
  document.elementFromPoint?.(x, y)?.closest<HTMLElement>("[data-drop-day]")?.dataset.dropDay ?? null;

/**
 * One day as hours. Tap an empty hour to add, tap an item to open it. Press and hold an item to lift it:
 * it then follows the finger, and its top and bottom handles change its start and end.
 */
export function DayTimeline({
  day,
  items,
  workStart,
  workEnd,
  step,
  now,
  onOpen,
  onCreate,
  onReschedule,
  onDragDay,
  onDragging,
  onSwipe,
}: {
  day: string;
  items: CalendarItem[];
  workStart: number;
  workEnd: number;
  step: number;
  /** Minutes since midnight when this day is today. */
  now: number | null;
  onOpen: (item: CalendarItem) => void;
  onCreate: (start: number) => void;
  onReschedule: (item: CalendarItem, to: { date: string; start: number; duration: number }) => void;
  onDragDay: (day: string | null) => void;
  onDragging: (dragging: boolean) => void;
  onSwipe: (direction: "next" | "previous") => void;
}) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const scroller = React.useRef<HTMLDivElement>(null);
  const press = React.useRef<Press | null>(null);
  const pointer = React.useRef({ x: 0, y: 0 });
  const swipe = React.useRef<{ x: number; y: number } | null>(null);
  const dragRef = React.useRef<Drag | null>(null);
  const [drag, setDragState] = React.useState<Drag | null>(null);
  const [selectedKey, setSelectedKey] = React.useState<string | null>(null);
  const setDrag = (next: Drag | null) => {
    if (Boolean(next) !== Boolean(dragRef.current)) onDragging(Boolean(next));
    if ((next?.day ?? null) !== (dragRef.current?.day ?? null)) onDragDay(next?.day ?? null);
    dragRef.current = next;
    setDragState(next);
  };

  const hours = visibleHours(items, workStart, workEnd);
  const placed = React.useMemo(() => placeItems(items), [items]);
  const top = (minutes: number) => ((minutes - hours.from) / 60) * HOUR_HEIGHT;

  // Open each day where it matters: at the present hour today, at the first item on any other day.
  const firstStart = items[0]?.start ?? workStart;
  const scrolledDay = React.useRef<string | null>(null);
  React.useLayoutEffect(() => {
    if (scrolledDay.current === day || !scroller.current) return;
    scrolledDay.current = day;
    setSelectedKey(null);
    scroller.current.scrollTop = Math.max(0, top(now ?? Math.min(firstStart, workStart)) - (now === null ? 16 : 140));
  });

  const follow = React.useCallback(() => {
    const current = press.current;
    if (!current?.lifted || !scroller.current) return;
    const { x, y } = pointer.current;
    const delta = ((y + scroller.current.scrollTop - current.originY) / HOUR_HEIGHT) * 60;
    const dropDay = current.mode === "move" ? dayUnder(x, y) : null;
    const next = dropDay ? { start: current.item.start, duration: current.item.duration } : dragged(current.item, current.mode, delta, step);
    const previous = dragRef.current;
    if (previous && previous.start === next.start && previous.duration === next.duration && previous.day === dropDay) return;
    setDrag({ item: current.item, mode: current.mode, ...next, day: dropDay });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  const lift = (current: Press) => {
    current.lifted = true;
    window.clearTimeout(current.timer);
    navigator.vibrate?.(12);
    setSelectedKey(current.item.key);
    setDrag({ item: current.item, mode: current.mode, start: current.item.start, duration: current.item.duration, day: null });
  };

  // While an item is lifted the page must not scroll under it, except at the edges, where it scrolls by itself.
  const dragging = Boolean(drag);
  React.useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const hold = (event: TouchEvent) => {
      if (press.current?.lifted && event.cancelable) event.preventDefault();
    };
    element.addEventListener("touchmove", hold, { passive: false });
    return () => element.removeEventListener("touchmove", hold);
  }, []);
  React.useEffect(() => {
    if (!dragging) return;
    let frame = 0;
    const tick = () => {
      const element = scroller.current;
      if (element) {
        const bounds = element.getBoundingClientRect();
        const { x, y } = pointer.current;
        const speed = dayUnder(x, y) ? 0 : y < bounds.top + EDGE ? -6 : y > bounds.bottom - EDGE ? 6 : 0;
        if (speed) {
          element.scrollTop += speed;
          follow();
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [dragging, follow]);
  React.useEffect(() => () => window.clearTimeout(press.current?.timer), []);

  const onPointerDown = (event: React.PointerEvent<HTMLElement>, item: CalendarItem, mode: DragMode) => {
    if (event.button !== 0 || press.current) return;
    event.stopPropagation();
    pointer.current = { x: event.clientX, y: event.clientY };
    const current: Press = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      originY: event.clientY + (scroller.current?.scrollTop ?? 0),
      item,
      mode,
      lifted: false,
    };
    press.current = current;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    if (mode !== "move") lift(current);
    else current.timer = window.setTimeout(() => press.current === current && lift(current), HOLD_MS);
  };
  const onPointerMove = (event: React.PointerEvent) => {
    const current = press.current;
    if (!current || current.pointerId !== event.pointerId) return;
    pointer.current = { x: event.clientX, y: event.clientY };
    if (current.lifted) return follow();
    if (Math.hypot(event.clientX - current.x, event.clientY - current.y) < 8) return;
    // A mouse has nothing to scroll with, and an item already lifted once is ready to move again.
    if (event.pointerType === "mouse" || selectedKey === current.item.key) {
      lift(current);
      follow();
    } else {
      window.clearTimeout(current.timer);
      press.current = null;
    }
  };
  const finish = (event: React.PointerEvent, cancelled = false) => {
    const current = press.current;
    if (!current || current.pointerId !== event.pointerId) return;
    event.stopPropagation();
    window.clearTimeout(current.timer);
    press.current = null;
    const result = dragRef.current;
    setDrag(null);
    if (cancelled) return;
    if (!current.lifted) {
      setSelectedKey(null);
      onOpen(current.item);
    } else if (result) {
      onReschedule(current.item, { date: result.day ?? day, start: result.start, duration: result.duration });
      if (result.day && result.day !== day) setSelectedKey(null);
    }
  };
  const handlers = (item: CalendarItem, mode: DragMode) => ({
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => onPointerDown(event, item, mode),
    onPointerMove,
    onPointerUp: (event: React.PointerEvent) => finish(event),
    onPointerCancel: (event: React.PointerEvent) => finish(event, true),
  });

  const create = (event: React.MouseEvent<HTMLDivElement>) => {
    if (selectedKey) return setSelectedKey(null);
    const bounds = event.currentTarget.getBoundingClientRect();
    onCreate(hours.from + Math.floor((((event.clientY - bounds.top) / HOUR_HEIGHT) * 60) / 30) * 30);
  };

  return (
    <div
      ref={scroller}
      dir={direction}
      className="no-scrollbar relative min-h-0 flex-1 overflow-y-auto overscroll-contain select-none [-webkit-touch-callout:none]"
      onContextMenu={(event) => event.preventDefault()}
      onTouchStart={(event) => {
        swipe.current = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null;
      }}
      onTouchEnd={(event) => {
        const from = swipe.current;
        swipe.current = null;
        const touch = event.changedTouches[0];
        if (!from || !touch || press.current?.lifted || selectedKey) return;
        const dx = touch.clientX - from.x;
        if (Math.abs(dx) < 70 || Math.abs(touch.clientY - from.y) > 45) return;
        onSwipe(dx > 0 === (direction === "rtl") ? "next" : "previous");
      }}
    >
      <div className="relative mt-3 mb-28" style={{ height: top(hours.to) }}>
        {Array.from({ length: (hours.to - hours.from) / 60 + 1 }, (_, index) => hours.from + index * 60).map((minutes) => (
          <div key={minutes} className="pointer-events-none absolute inset-x-0 flex -translate-y-1/2 items-center" style={{ top: top(minutes) }}>
            <span className="text-muted-foreground w-14 text-center text-xs tabular-nums" dir="ltr">{clock(minutes)}</span>
            <span className="border-border/80 flex-1 border-t" />
          </div>
        ))}
        <div
          className="absolute inset-y-0 start-14 end-3"
          role="button"
          tabIndex={-1}
          aria-label={t("mobile.tapToAdd")}
          onClick={create}
        >
          {[[hours.from, Math.max(hours.from, workStart)], [Math.min(hours.to, workEnd), hours.to]].map(([from, to]) =>
            to > from ? <div key={from} className="bg-foreground/4 pointer-events-none absolute start-0 -end-3" style={{ top: top(from), height: top(to) - top(from) }} /> : null,
          )}
        </div>
        <div className="pointer-events-none absolute inset-y-0 start-14 end-3">
          {placed.map(({ item, column, columns }) => {
            const active = drag?.item.key === item.key ? drag : null;
            const selected = selectedKey === item.key;
            const { start, duration } = active ?? item;
            const height = Math.max((duration / 60) * HOUR_HEIGHT, 28) - 2;
            const time = `${clock(start)}–${clock(start + duration)}`;
            const full = Boolean(active) || selected;
            return (
              <div
                key={item.key}
                className={cn("pointer-events-auto absolute px-0.5 transition-[inset-inline-start,width] duration-150", full ? "z-20" : "z-10")}
                style={{
                  top: top(start) + 1,
                  height,
                  insetInlineStart: full ? 0 : `${(column / columns) * 100}%`,
                  width: full ? "100%" : `${100 / columns}%`,
                }}
              >
                <button
                  type="button"
                  {...handlers(item, "move")}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    onOpen(item);
                  }}
                  aria-label={`${time} ${item.title}${item.subtitle ? `, ${item.subtitle}` : ""}`}
                  className={cn(
                    "relative flex size-full flex-col overflow-hidden rounded-lg px-2.5 text-start leading-tight transition-shadow",
                    height < 44 ? "justify-center" : "py-1.5",
                    item.kind === "event" && "bg-muted text-foreground border-muted-foreground/40 border border-dashed",
                    selected && "ring-foreground/70 touch-none shadow-lg ring-2",
                    active && "opacity-95 shadow-xl",
                  )}
                  style={item.color ? {
                    background: `color-mix(in srgb, ${item.color} 18%, hsl(var(--card)))`,
                    borderInlineStart: `4px solid ${item.color}`,
                  } : undefined}
                >
                  <span className="block w-full truncate text-sm font-semibold">
                    {height < 44 && <span className="me-2 text-xs font-normal tabular-nums"><bdi dir="ltr">{full ? time : clock(start)}</bdi></span>}
                    {item.title}
                  </span>
                  {height >= 44 && (
                    <span className="text-foreground/75 mt-0.5 block w-full truncate text-xs">
                      <bdi dir="ltr" className={cn("tabular-nums", active && "text-foreground text-sm font-semibold")}>{time}</bdi>
                      {item.kind === "appointment" && item.subtitle && columns < 3 ? ` · ${item.subtitle}` : ""}
                    </span>
                  )}
                </button>
                {selected && (["start", "end"] as const).map((edge) => (
                  <span
                    key={edge}
                    {...handlers(item, edge)}
                    data-resize={edge}
                    aria-hidden="true"
                    className={cn("absolute inset-x-1/4 z-10 grid h-8 touch-none place-items-center", edge === "start" ? "-top-5" : "-bottom-5")}
                  >
                    <span className="bg-foreground border-background h-3 w-11 rounded-full border-2 shadow" />
                  </span>
                ))}
              </div>
            );
          })}
        </div>
        {now !== null && now >= hours.from && now <= hours.to && (
          <div className="pointer-events-none absolute start-12 end-0 z-10 flex -translate-y-1/2 items-center" style={{ top: top(now) }} aria-hidden="true">
            <span className="size-2.5 rounded-full bg-red-500" />
            <span className="h-0.5 flex-1 bg-red-500" />
          </div>
        )}
      </div>
    </div>
  );
}

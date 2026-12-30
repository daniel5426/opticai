import { useLayoutEffect, useRef, useState, type RefObject } from "react";

const GAP = 4;
const EDGE = 8;
const MAX_HEIGHT = 240;

type Side = "up" | "down";

/**
 * The side of the field a list opens to, and how tall it may be there. It opens down unless it does not fit and there
 * is more room above. A list that already opened up stays there while it fits, so filtering does not make it jump.
 */
export function chooseListSide(
  field: { top: number; bottom: number },
  contentHeight: number,
  viewportHeight: number,
  current: Side = "down",
): { side: Side; maxHeight: number } {
  const wanted = Math.min(contentHeight, MAX_HEIGHT);
  const above = field.top - GAP - EDGE;
  const below = viewportHeight - field.bottom - GAP - EDGE;
  const up = current === "up" ? above >= wanted || above > below : below < wanted && above > below;
  return { side: up ? "up" : "down", maxHeight: Math.max(0, Math.min(MAX_HEIGHT, up ? above : below)) };
}

interface ListPlacement {
  position: "fixed";
  left: number;
  width: number;
  maxHeight: number;
  top?: number;
  bottom?: number;
}

/**
 * Keeps a list drawn on the page body attached to its field, on the side where it fits. An upward list is held by its
 * bottom edge, so it stays on the field when it gets shorter.
 */
export function useListPlacement(
  open: boolean,
  fieldRef: RefObject<HTMLElement | null>,
  listRef: RefObject<HTMLElement | null>,
  { dir = "ltr", minWidth = 0 }: { dir?: "rtl" | "ltr"; minWidth?: number } = {},
): ListPlacement {
  const [placement, setPlacement] = useState<ListPlacement>({ position: "fixed", left: 0, width: 0, maxHeight: MAX_HEIGHT, top: 0 });
  const sideRef = useRef<Side>("down");

  const update = () => {
    const rect = fieldRef.current?.getBoundingClientRect();
    if (!rect) return;
    const list = listRef.current;
    const contentHeight = list ? list.scrollHeight + list.offsetHeight - list.clientHeight : 0;
    const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
    const { side, maxHeight } = chooseListSide(rect, contentHeight, viewportHeight, sideRef.current);
    sideRef.current = side;
    const width = Math.max(minWidth, rect.width);
    const next: ListPlacement = {
      position: "fixed",
      left: dir === "rtl" ? rect.right - width : rect.left,
      width,
      maxHeight,
      ...(side === "up" ? { bottom: viewportHeight - rect.top + GAP } : { top: rect.bottom + GAP }),
    };
    setPlacement((current) =>
      (["left", "width", "maxHeight", "top", "bottom"] as const).every((key) => current[key] === next[key]) ? current : next);
  };
  const updateRef = useRef(update);
  updateRef.current = update;

  // Runs after every render: loading, filtering and typing all change the list's height.
  useLayoutEffect(() => {
    if (open) updateRef.current();
    else sideRef.current = "down";
  });

  useLayoutEffect(() => {
    if (!open) return;
    const onMove = () => updateRef.current();
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
  }, [open]);

  return placement;
}

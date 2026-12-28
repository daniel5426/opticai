import { useLayoutEffect, useRef, useState, type RefObject } from "react";

// The cards are sized for a laptop-width exam area; wider screens scale them up instead of stretching them thin.
export const EXAM_CONTENT_BASE_WIDTH = 1400;
export const EXAM_CONTENT_MAX_ZOOM = 1.6;
/** Below this the values are about 7px and stop being readable, so a taller exam scrolls instead. */
export const EXAM_CONTENT_MIN_ZOOM = 0.5;
/** Narrower windows are phones (see useIsMobile): they keep their size and scroll. */
const PHONE_WIDTH = 768;

export const examContentZoom = (width: number) =>
  Math.min(EXAM_CONTENT_MAX_ZOOM, Math.max(1, Math.round((width / EXAM_CONTENT_BASE_WIDTH) * 100) / 100));

/**
 * The largest whole-percent zoom, up to `max`, at which the exam fits its area, or the minimum when none does.
 * `overflow` puts a zoom on the page and answers content size / area size; above 1 the exam does not fit.
 */
export function largestFittingZoom(max: number, overflow: (zoom: number) => number, min = EXAM_CONTENT_MIN_ZOOM) {
  const top = Math.round(max * 100);
  const bottom = Math.min(top, Math.round(min * 100));
  const ratio = overflow(top / 100);
  if (ratio <= 1) return top / 100;
  let tooLarge = top;
  let fits: number | undefined;
  let next = Math.floor(top / ratio);
  while (tooLarge > bottom && (fits === undefined || tooLarge - fits > 1)) {
    const percent = Math.max(bottom, Math.min(tooLarge - 1, next));
    const result = overflow(percent / 100);
    if (result > 1) {
      tooLarge = percent;
      next = fits === undefined ? Math.floor(percent / result) : Math.floor((fits + tooLarge) / 2);
    } else {
      // The first guess is usually exact, so its neighbour is tried before halving what is left.
      next = fits === undefined ? percent + 1 : Math.floor((percent + tooLarge) / 2);
      fits = percent;
    }
  }
  return (fits ?? bottom) / 100;
}

/**
 * Shrinks the exam until all of it is visible in its scroll area. Views without a template from the layout editor
 * start from the zoom of their width, templates from 1; neither is ever enlarged beyond that.
 *
 * The zoom is written to the page directly and measured before paint, so no in-between size is shown and typing does
 * not render the page. `--exam-card-stretch` lets the cards keep the width they had before shrinking.
 */
export function useExamFit(areaRef: RefObject<HTMLElement | null>, contentRef: RefObject<HTMLElement | null>, scaleToWidth: boolean, view: readonly unknown[]) {
  const [area, setArea] = useState<HTMLElement | null>(null);
  const fitRef = useRef<(() => void) | null>(null);
  // The exam area mounts only once the exam has loaded.
  useLayoutEffect(() => {
    if (areaRef.current !== area) setArea(areaRef.current);
  });

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!area || !content) return;
    let fitted = "";
    let frame = 0;
    const size = () => [window.innerWidth, area.clientWidth, area.clientHeight, area.scrollHeight, content.offsetHeight].join();
    const apply = (zoom: number, max: number) => {
      content.style.setProperty("--exam-card-stretch", String(max / zoom));
      content.style.zoom = String(zoom);
    };
    const fit = () => {
      const max = scaleToWidth ? examContentZoom(area.clientWidth) : 1;
      const { scrollTop } = area;
      const zoom = window.innerWidth < PHONE_WIDTH || !area.clientHeight ? max : largestFittingZoom(max, candidate => {
        apply(candidate, max);
        const rows = Array.from(content.querySelectorAll("[data-exam-lane]"), row => row.scrollWidth / (row.clientWidth || row.scrollWidth || 1));
        return Math.max(area.scrollHeight / area.clientHeight, ...rows);
      });
      apply(zoom, max);
      if (area.scrollTop !== scrollTop) area.scrollTop = scrollTop;
      fitted = size();
    };
    const observe = () => { observer.observe(area); observer.observe(content); };
    const observer = new ResizeObserver(() => {
      if (size() === fitted) return;
      fit();
      // The new zoom resizes the content again. Watching it from the next frame keeps that from being reported as a loop.
      observer.disconnect();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(observe);
    });
    fitRef.current = fit;
    fit();
    observe();
    return () => {
      fitRef.current = null;
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [area, contentRef, scaleToWidth]);

  // Another tab, layout or mode: fit it before it is painted.
  useLayoutEffect(() => { fitRef.current?.(); }, view);
}

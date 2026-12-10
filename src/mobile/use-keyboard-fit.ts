import { useEffect, useState, type CSSProperties } from "react";

/**
 * Keeps the layout above the on-screen keyboard. iOS lays the keyboard over the page instead of
 * shrinking it, so the layout takes the height that is actually visible.
 */
export function useKeyboardFit(): { style?: CSSProperties; keyboardOpen: boolean } {
  const [fit, setFit] = useState<{ height: number; top: number } | null>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    // The tallest the page has been at this width: Android shrinks the window itself.
    let width = window.innerWidth;
    let fullHeight = window.innerHeight;
    const update = () => {
      if (window.innerWidth !== width) {
        width = window.innerWidth;
        fullHeight = window.innerHeight;
      }
      fullHeight = Math.max(fullHeight, window.innerHeight);
      const typing = document.activeElement?.matches("input, textarea, select, [contenteditable=true]");
      // Pinch zoom also shrinks the visible part; that is not a keyboard.
      const open = Boolean(typing) && viewport.scale < 1.05 && fullHeight - viewport.height > 140;
      setFit(open ? { height: viewport.height, top: viewport.offsetTop } : null);
    };
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);
  return fit ? { style: { height: fit.height, top: fit.top }, keyboardOpen: true } : { keyboardOpen: false };
}

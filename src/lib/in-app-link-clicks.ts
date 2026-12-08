/**
 * The desktop app has one window. A Shift/Ctrl/Cmd or middle click on an in-app
 * link (often a modifier key stuck in a remote-desktop session) would ask for a
 * new window; treat it as a plain click on the same link instead, so the link's
 * own navigation (and any unsaved-changes guard) runs as usual.
 */
export function inAppLinkForModifiedClick(event: MouseEvent): HTMLAnchorElement | null {
  if (event.button !== 0 && event.button !== 1) return null;
  if (!hasModifier(event) && event.button !== 1) return null;
  if (event.defaultPrevented) return null;
  const target = event.target instanceof Element ? event.target : null;
  const anchor = target?.closest<HTMLAnchorElement>("a[href]");
  const href = anchor?.getAttribute("href");
  if (!anchor || !href || !href.startsWith("/") || href.startsWith("//")) return null;
  if (anchor.hasAttribute("download")) return null;
  return anchor;
}

function hasModifier(event: MouseEvent) {
  return event.shiftKey || event.ctrlKey || event.metaKey || event.altKey;
}

export function keepModifiedLinkClicksInApp(): () => void {
  const handle = (event: MouseEvent) => {
    const anchor = inAppLinkForModifiedClick(event);
    if (!anchor) return;
    event.preventDefault();
    event.stopPropagation();
    anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
  };
  document.addEventListener("click", handle, true);
  document.addEventListener("auxclick", handle, true);
  return () => {
    document.removeEventListener("click", handle, true);
    document.removeEventListener("auxclick", handle, true);
  };
}

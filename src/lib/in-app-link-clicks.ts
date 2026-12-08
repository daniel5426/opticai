/**
 * The desktop app has one window. A Shift/Ctrl/Cmd or middle click on an in-app
 * link (often a modifier key stuck in a remote-desktop session) would ask for a
 * new window; open the route in place instead.
 */
export function inAppHrefForModifiedClick(event: MouseEvent): string | null {
  if (event.button !== 0 && event.button !== 1) return null;
  const modified = event.shiftKey || event.ctrlKey || event.metaKey || event.button === 1;
  if (!modified || event.defaultPrevented) return null;
  const target = event.target instanceof Element ? event.target : null;
  const anchor = target?.closest("a[href]");
  const href = anchor?.getAttribute("href");
  if (!href || !href.startsWith("/") || href.startsWith("//")) return null;
  if (anchor?.hasAttribute("download")) return null;
  return href;
}

export function keepModifiedLinkClicksInApp(navigate: (href: string) => void): () => void {
  const handle = (event: MouseEvent) => {
    const href = inAppHrefForModifiedClick(event);
    if (!href) return;
    event.preventDefault();
    event.stopPropagation();
    navigate(href);
  };
  document.addEventListener("click", handle, true);
  document.addEventListener("auxclick", handle, true);
  return () => {
    document.removeEventListener("click", handle, true);
    document.removeEventListener("auxclick", handle, true);
  };
}

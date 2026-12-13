import { apiClient } from "@/lib/api-client";

/**
 * Finds out whether a newer build of the web app is live. Every build gives its entry script a new
 * file name, so the script this page runs is compared with the one the server's page names now.
 */
const ENTRY_SCRIPT = /<script[^>]+type="module"[^>]+src="([^"]+)"/;

/** The entry script this page was opened with; undefined in the desktop app, which updates itself. */
export function runningBuild(): string | undefined {
  if (window.electronAPI?.platform || window.location.protocol === "file:") return undefined;
  const src = document.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute("src");
  return src || undefined;
}

export async function newerBuildIsLive(running: string): Promise<boolean> {
  try {
    const response = await fetch(window.location.pathname, { cache: "no-store", headers: { Accept: "text/html" } });
    if (!response.ok) return false;
    const live = ENTRY_SCRIPT.exec(await response.text())?.[1];
    return Boolean(live && live !== running);
  } catch {
    return false; // Offline, or the server is restarting: the next check will tell.
  }
}

/** Something a refresh would interrupt: an open dialog, a focused field, a recording. */
export function pageIsBusy(): boolean {
  if (document.activeElement?.matches("input, textarea, select, [contenteditable=true]")) return true;
  return Boolean(document.querySelector('[role="dialog"]:not([data-refresh-safe]), [role="alertdialog"], [role="menu"], .agent-voice-capture'));
}

/**
 * Refreshes the page without signing anyone out. Opening a page does not renew a sign-in that ran out
 * while the tab was asleep, so it is renewed first. Stays on the page if the server cannot be reached.
 */
export async function refreshPage(canNavigate?: () => boolean): Promise<void> {
  if (localStorage.getItem("auth_token")) {
    const session = await apiClient.getCurrentSession();
    if (session.error && !session.status) return;
  }
  if (canNavigate && !canNavigate()) return;
  // Opened afresh rather than reloaded: a reload keeps the old zoom on a phone.
  if (window.location.hash) window.location.reload();
  else window.location.replace(window.location.href);
}

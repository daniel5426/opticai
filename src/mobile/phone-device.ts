import { refreshPage } from "@/lib/app-update";

/** Phones are narrower than this on their short side; small tablets are not. */
const PHONE_SCREEN = 600;
/** A browser window this narrow gets the phone layout too, whatever the device. */
const PHONE_WINDOW = 640;
const DESKTOP_SITE_KEY = "prysm:desktop-site";

const PHONE_VIEWPORT = "width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content";

/** Whether the app is open in a phone browser (or a window as narrow as one). Never in the desktop app. */
export function isPhoneBrowser(): boolean {
  if (typeof window === "undefined" || window.electronAPI?.platform || window.location.protocol === "file:") return false;
  const touch = navigator.maxTouchPoints > 0 || Boolean(window.matchMedia?.("(pointer: coarse)").matches);
  // The screen, not the window: it stays the same when the phone turns or shows the desktop layout.
  const shortSide = Math.min(window.screen?.width || Infinity, window.screen?.height || Infinity);
  if (touch && shortSide > 0 && shortSide < PHONE_SCREEN) return true;
  return window.innerWidth < PHONE_WINDOW;
}

export function prefersDesktopSite(): boolean {
  try {
    return localStorage.getItem(DESKTOP_SITE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Remembers the choice on this phone and reloads, so the page is laid out afresh. */
export function chooseDesktopSite(desktop: boolean) {
  try {
    if (desktop) localStorage.setItem(DESKTOP_SITE_KEY, "1");
    else localStorage.removeItem(DESKTOP_SITE_KEY);
  } catch {
    return;
  }
  void refreshPage();
}

/**
 * Fits the page to the phone's width. Without it a phone lays the page out 980px wide and zooms out, which is
 * what the desktop layout needs. A browser only zooms out on loading, so going back to that refreshes the page.
 */
export function setPhoneViewport(phoneLayout: boolean) {
  const meta = document.querySelector('meta[name="viewport"]');
  if (phoneLayout && !meta) {
    const added = document.createElement("meta");
    added.name = "viewport";
    added.content = PHONE_VIEWPORT;
    document.head.append(added);
  } else if (!phoneLayout && meta) {
    meta.remove();
    void refreshPage();
  }
}

import { useEffect } from "react";
import { useLocation } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useNavigationGuard } from "@/contexts/NavigationGuardContext";
import { newerBuildIsLive, pageIsBusy, refreshPage, runningBuild } from "@/lib/app-update";

const CHECK_EVERY_MS = 5 * 60_000;
const RETURN_CHECK_MS = 30_000;
const IDLE_MS = 60_000;
const RELOADED_KEY = "prysm:update-reload";

/** Whether anything was typed or changed on the page that is open now. */
let touched = false;

/**
 * Keeps a browser that stays open on the latest version. It checks every few minutes and whenever the
 * tab comes back into view, then refreshes by itself once nobody is in the middle of something.
 * If there is work on the page, it offers the refresh instead.
 */
export function AppUpdateWatcher() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const { hasGuard } = useNavigationGuard();

  useEffect(() => {
    touched = false;
  }, [pathname]);

  useEffect(() => {
    const running = runningBuild();
    if (!running) return;
    let disposed = false;
    let updateReady = false;
    let checking = false;
    let refreshing = false;
    let lastCheck = Date.now();
    let lastActivity = Date.now();

    const canRefresh = () => !touched && !hasGuard() && !pageIsBusy();
    const offer = () =>
      toast(t("mobile.updateReady"), {
        id: "app-update",
        duration: Infinity,
        action: { label: t("mobile.updateNow"), onClick: () => void refreshPage() },
      });
    const refreshWhenIdle = () => {
      if (refreshing) return;
      refreshing = true;
      const activityAtStart = lastActivity;
      void refreshPage(() => {
        if (disposed) return false;
        if (canRefresh() && lastActivity === activityAtStart) return true;
        offer();
        return false;
      }).finally(() => { refreshing = false; });
    };
    /** `returning`: the person has just come back to the tab, so nothing is under way yet. */
    const apply = (returning: boolean) => {
      if (!updateReady || disposed) return;
      if (canRefresh() && (returning || document.hidden || Date.now() - lastActivity > IDLE_MS)) refreshWhenIdle();
      else offer();
    };
    const check = async (returning = false) => {
      if (checking) return;
      checking = true;
      lastCheck = Date.now();
      updateReady = updateReady || (await newerBuildIsLive(running));
      checking = false;
      apply(returning);
    };

    const onActivity = () => {
      lastActivity = Date.now();
    };
    const onEdit = () => {
      touched = true;
    };
    const onReturn = () => {
      if (document.hidden) return;
      if (updateReady) apply(true);
      else if (Date.now() - lastCheck > RETURN_CHECK_MS) void check(true);
    };
    // A page opened after a deployment asks for a file of the old build that is gone.
    const onMissingFile = () => {
      if (sessionStorage.getItem(RELOADED_KEY) === running) return;
      sessionStorage.setItem(RELOADED_KEY, running);
      if (canRefresh()) refreshWhenIdle();
      else offer();
    };

    const checkTimer = window.setInterval(() => void check(), CHECK_EVERY_MS);
    const applyTimer = window.setInterval(() => apply(false), IDLE_MS);
    window.addEventListener("pointerdown", onActivity, { passive: true, capture: true });
    window.addEventListener("keydown", onActivity, true);
    document.addEventListener("input", onEdit, true);
    document.addEventListener("change", onEdit, true);
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("pageshow", onReturn);
    window.addEventListener("vite:preloadError", onMissingFile);
    return () => {
      disposed = true;
      window.clearInterval(checkTimer);
      window.clearInterval(applyTimer);
      window.removeEventListener("pointerdown", onActivity, true);
      window.removeEventListener("keydown", onActivity, true);
      document.removeEventListener("input", onEdit, true);
      document.removeEventListener("change", onEdit, true);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("pageshow", onReturn);
      window.removeEventListener("vite:preloadError", onMissingFile);
    };
  }, [hasGuard, t]);

  return null;
}

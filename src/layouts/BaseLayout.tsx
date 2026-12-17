import { GlobalAgentPanel } from '@/components/agent/GlobalAgentPanel';
import React, { useState, useEffect, useLayoutEffect, useMemo } from "react";
import { Toaster } from "@/components/ui/sonner";
import { SidebarProvider, SidebarInset } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { ControlCenterSidebar } from "@/components/control-center-sidebar";
import { getSettings } from "@/lib/db/settings-db";
import {
  applyCompanyThemeColors,
  cacheCompanyThemeColors,
} from "@/helpers/theme_helpers";
import { Company, Settings } from "@/lib/db/schema-interface";
import { SettingsContext } from "@/contexts/SettingsContext";
import { ClientSidebarProvider } from "@/contexts/ClientSidebarContext";
import { PrysmAgentProvider } from "@/contexts/PrysmAgentContext";
import { NavigationGuardProvider } from "@/contexts/NavigationGuardContext";
import { useUser } from "@/contexts/UserContext";
import { replaceBrowserSignInRoute } from "@/lib/auth/sign-in-navigation";
import { openPortalInNativeBrowser, portalHref } from "@/lib/auth/portal-navigation";
import { ROLE_LEVELS, isRoleAtLeast } from "@/lib/role-levels";
import { ClientSidebar } from "@/components/ClientSidebar";
import {
  useLocation,
  useNavigate,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { apiClient, type SubscriptionSummary } from "@/lib/api-client";
import Loader from "@/components/kokonutui/loader";
import { IconAlertTriangle } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import {
  getActiveLocale,
  getDirection,
  normalizeLocale,
} from "@/localization/locale";
import { PhoneShell } from "@/mobile/PhoneShell";
import { PhoneShellContext } from "@/mobile/phone-shell-context";
import { chooseDesktopSite, isPhoneBrowser, prefersDesktopSite, setPhoneViewport } from "@/mobile/phone-device";
import { AppUpdateWatcher } from "@/components/app-update-watcher";

function SubscriptionBanner({
  subscription,
  direction,
}: {
  subscription: SubscriptionSummary | null;
  direction: "rtl" | "ltr";
}) {
  const { t } = useTranslation();
  const mode = subscription?.workspace_access_mode ?? subscription?.access_mode;
  if (
    !subscription ||
    (subscription.status !== "past_due" && mode !== "read_only")
  )
    return null;
  const message = t(mode === "read_only" ? "readOnlySubscription" : "overdueSubscription");
  const billingHref = subscription.can_manage_billing ? portalHref("/account/billing") : undefined;
  return (
    <div
      className="flex items-center justify-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm text-amber-950 dark:text-amber-100"
      dir={direction}
    >
      <IconAlertTriangle className="size-4" />
      <span>{message}</span>
      {billingHref && <a className="shrink-0 underline" href={billingHref} target="_blank" rel="noopener" onClick={openPortalInNativeBrowser}>{t("billing.manageBilling")}</a>}
    </div>
  );
}

/**
 * BaseLayoutContent - Main layout wrapper
 * Handles sidebar rendering and settings loading
 * Auth logic is delegated to AuthService - this component just consumes the state
 */
function BaseLayoutContent({ children }: { children: React.ReactNode }) {
  const { i18n, t } = useTranslation();
  const locale =
    normalizeLocale(i18n.resolvedLanguage ?? i18n.language) ??
    getActiveLocale();
  const direction = getDirection(locale);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [isLogoLoaded, setIsLogoLoaded] = useState(false);
  const [company, setCompany] = useState<any>(null);
  const [subscriptionCheck, setSubscriptionCheck] = useState<{
    userId: number;
    companyId?: number;
    data?: SubscriptionSummary;
    error?: "request" | "missing";
  }>();
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const location = useLocation();
  const isAppearanceGallery = import.meta.env.DEV && location.pathname === "/dev/appearance";
  const routerLocation = useRouterState({ select: (state) => state.location });

  const { currentUser, currentClinic, isLoading: isUserLoading, logout } = useUser();
  const check = currentUser && subscriptionCheck?.userId === currentUser.id &&
    subscriptionCheck.companyId === currentUser.company_id ? subscriptionCheck : undefined;
  const subscription = check?.data ?? null;
  const workspaceMode = subscription?.workspace_access_mode ?? subscription?.access_mode;
  const canLoadWorkspace = workspaceMode === "full" || workspaceMode === "read_only";
  const pendingCheckout = subscription?.status === "pending_checkout" && workspaceMode === "billing_only";
  const checkoutSignIn = pendingCheckout && subscription?.can_manage_billing
    ? portalHref("/login?intent=subscription", locale)
    : undefined;

  const updateSettings = (newSettings: Settings) => {
    setSettings(newSettings);
  };
  const updateCompany = (newCompany: Company) => {
    setCompany(newCompany);
  };

  useEffect(() => {
    const handleTrashCreated = (event: Event) => {
      const detail = (event as CustomEvent<{ trash_item_id?: number }>).detail
      if (!detail?.trash_item_id) return
      void queryClient.invalidateQueries()
      toast.success(t("trashMoved"), {
        duration: 10_000,
        action: {
          label: t("undo"),
          onClick: async () => {
            const response = await apiClient.restoreTrashItem(detail.trash_item_id!)
            if (response.error) toast.error(t("trashRestoreFailed"))
            else {
              void queryClient.invalidateQueries()
              toast.success(t("trashRestored"))
            }
          },
        },
      })
    }
    window.addEventListener("prysm:trash-created", handleTrashCreated)
    return () => window.removeEventListener("prysm:trash-created", handleTrashCreated)
  }, [queryClient, t])

  // Load settings when clinic context is available
  useEffect(() => {
    // A trusted clinic session is intentionally unauthenticated until a
    // staff member signs in. Settings require staff authorization.
    const clinicId = currentClinic?.id;
    if (!canLoadWorkspace || !clinicId || !currentUser?.id) return;
    let active = true;
    // The previous clinic's hours and logo must not stay while this clinic's settings load.
    setSettings((current) => (current?.clinic_id === clinicId ? current : null));
    const loadSettings = async () => {
      try {
        const dbSettings = await getSettings(clinicId);
        if (active && dbSettings) {
          setSettings(dbSettings);
          // Apply company theme colors (they're already cached from UserContext)
          applyCompanyThemeColors();
        }
      } catch (error) {
        if (!active) return;
        console.error("[BaseLayout] Error loading settings:", error);
        toast.error(`${t("clinicSettings")}: ${t("saveStatus.loadError")}`, {
          id: "clinic-settings",
          duration: Infinity,
          action: { label: t("saveStatus.retry"), onClick: () => void loadSettings() },
        });
      }
    };

    void loadSettings();
    return () => {
      active = false;
      toast.dismiss("clinic-settings");
    };
  }, [canLoadWorkspace, currentClinic?.id, currentUser?.id]);

  // Load company data
  useEffect(() => {
    const loadCompany = async () => {
      const companyId = currentClinic?.company_id || currentUser?.company_id;
      if (!canLoadWorkspace || !companyId) {
        setCompany(null);
        return;
      }

      const companyData = localStorage.getItem("controlCenterCompany");
      if (companyData) {
        try {
          const cachedCompany = JSON.parse(companyData);
          if (cachedCompany?.id === companyId) {
            setCompany(cachedCompany);
            cacheCompanyThemeColors(cachedCompany);
            applyCompanyThemeColors(cachedCompany);
            return;
          }
          localStorage.removeItem("controlCenterCompany");
        } catch (error) {
          localStorage.removeItem("controlCenterCompany");
        }
      }

      try {
        const resp = await apiClient.getCompany(companyId);
        if (resp.data) {
          setCompany(resp.data);
          localStorage.setItem(
            "controlCenterCompany",
            JSON.stringify(resp.data),
          );
          cacheCompanyThemeColors(resp.data);
          applyCompanyThemeColors(resp.data);
        }
      } catch (error) {
        console.error("[BaseLayout] Error loading company:", error);
      }
    };

    loadCompany();
  }, [canLoadWorkspace, currentClinic?.company_id, currentUser?.company_id]);

  const userId = currentUser?.id;
  const companyId = currentUser?.company_id;
  useEffect(() => {
    if (!userId) {
      setSubscriptionCheck(undefined);
      return;
    }
    const scope = { userId, companyId };
    let disposed = false;
    let refreshing = false;
    async function refresh() {
      if (refreshing) return;
      refreshing = true;
      try {
        const response = await apiClient.getSubscriptionSummary();
        if (disposed || response.aborted) return;
        if (response.data) {
          setSubscriptionCheck({ ...scope, data: response.data });
        } else if (response.status === 402) {
          setSubscriptionCheck({ ...scope, error: "missing" });
        } else {
          setSubscriptionCheck(previous => previous?.userId === userId && previous.companyId === companyId && previous.data
            ? previous
            : { ...scope, error: "request" });
        }
      } finally {
        refreshing = false;
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('subscription:attention', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener('subscription:attention', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [userId, companyId]);

  // Listen for company updates
  useEffect(() => {
    const handler = (e: any) => {
      if (e?.detail) {
        setCompany(e.detail);
        // Cache and apply updated company theme colors
        cacheCompanyThemeColors(e.detail);
        applyCompanyThemeColors(e.detail);
      }
    };
    window.addEventListener("companyUpdated", handler as EventListener);
    return () =>
      window.removeEventListener("companyUpdated", handler as EventListener);
  }, []);

  // Preload logo
  useEffect(() => {
    if (settings?.clinic_logo_path) {
      setIsLogoLoaded(false);
      const img = new Image();
      img.src = settings.clinic_logo_path;
      img.onload = () => setIsLogoLoaded(true);
      img.onerror = () => setIsLogoLoaded(true);
    } else {
      setIsLogoLoaded(true);
    }
  }, [settings?.clinic_logo_path]);

  // Determine which layout to show
  const noSidebarRoutes = [
    "/control-center",
    "/user-selection",
    "/auth/callback",
    "/oauth/callback",
  ];
  const shouldShowSidebar =
    !noSidebarRoutes.some((route) => location.pathname.startsWith(route)) &&
    location.pathname !== "/"; // Exclude exact root path

  const controlCenterRoutes = [
    "/control-center/dashboard",
    "/control-center/users",
    "/control-center/clinics",
    "/control-center/settings",
  ];
  const isControlCenterRoute = controlCenterRoutes.some((route) =>
    location.pathname.startsWith(route),
  );

  const canAccessControlCenter = isRoleAtLeast(
    currentUser?.role_level,
    ROLE_LEVELS.ceo,
  );

  // Managers get their own layout on a phone. Decided per page, never while one is open:
  // swapping layouts rebuilds the page and would drop an unsaved form.
  const isPhone = useMemo(isPhoneBrowser, [location.pathname]);
  const isAppPage = shouldShowSidebar || isControlCenterRoute;
  const phoneManager = isPhone && isAppPage && canAccessControlCenter;
  const showPhoneShell = phoneManager && !prefersDesktopSite();
  // Other staff keep the zoomed-out desktop pages on a phone; sign-in screens fit the phone.
  const phoneViewport = showPhoneShell || !isAppPage || !currentUser;
  useLayoutEffect(() => {
    if (isPhone && !isUserLoading) setPhoneViewport(phoneViewport);
  }, [isPhone, isUserLoading, phoneViewport]);

  // Don't show loading screen on callback route (OAuth popup)
  // Use window.location directly for this check to be ultra-reliable during boot
  const currentPath =
    typeof window !== "undefined"
      ? window.location.pathname
      : location.pathname;
  const isCallbackRoute =
    currentPath === "/auth/callback" || currentPath === "/oauth/callback";

  useEffect(() => {
    // The portal signs the owner in before checkout, even if it already
    // has a session belonging to a different company.
    if (!userId || !check || isAppearanceGallery || isCallbackRoute || window.electronAPI?.platform || window.location.protocol === "file:") return;
    const key = `prysm:checkout-redirect:${companyId}:${userId}`;
    if (canLoadWorkspace) {
      sessionStorage.removeItem(key);
    } else if (checkoutSignIn && !sessionStorage.getItem(key)) {
      // Back returns to the access screen, where the user can sign out.
      sessionStorage.setItem(key, "1");
      window.location.assign(checkoutSignIn);
    }
  }, [userId, companyId, check, canLoadWorkspace, checkoutSignIn, isAppearanceGallery, isCallbackRoute]);

  // Auth initialization can finish before the router is attached, and a session
  // can expire after a page has mounted. Never render a protected page through
  // the public, shell-free layout while navigation catches up.
  const requiresStaffSession = shouldShowSidebar || isControlCenterRoute;
  const needsStaffSignIn = requiresStaffSession && !currentUser && !isAppearanceGallery;
  useEffect(() => {
    if (isUserLoading || !needsStaffSignIn || isCallbackRoute) return;
    const target = currentClinic?.id ? "/user-selection" : "/control-center";
    if (replaceBrowserSignInRoute(target)) return;
    // AuthService can already be loading sign-in while the old protected
    // location is still rendered. Do not start the same transition again.
    if (router.latestLocation.pathname === target) return;
    void navigate({
      to: target,
      replace: true,
    });
  }, [isUserLoading, needsStaffSignIn, isCallbackRoute, currentClinic?.id, navigate, router]);

  useEffect(() => {
    if (
      !routerLocation?.pathname ||
      routerLocation.pathname === "/auth/callback" ||
      routerLocation.pathname === "/oauth/callback"
    ) {
      return;
    }

    try {
      const search =
        typeof routerLocation.search === "string"
          ? routerLocation.search
          : (() => {
              if (!routerLocation.search) return "";
              const params = new URLSearchParams();
              Object.entries(
                routerLocation.search as Record<string, unknown>,
              ).forEach(([key, value]) => {
                if (value === undefined || value === null) return;
                if (Array.isArray(value)) {
                  value.forEach((entry) => params.append(key, String(entry)));
                  return;
                }
                params.set(key, String(value));
              });
              const query = params.toString();
              return query ? `?${query}` : "";
            })();

      const hash =
        typeof routerLocation.hash === "string" ? routerLocation.hash : "";

      const pathWithSearch = `${routerLocation.pathname}${search}${hash}`;
      localStorage.setItem("lastAppPath", pathWithSearch);

      const isControlCenterContext =
        routerLocation.pathname === "/" ||
        routerLocation.pathname.startsWith("/control-center");
      localStorage.setItem(
        "lastAppContext",
        isControlCenterContext ? "control-center" : "clinic",
      );
    } catch (error) {
      console.error("[BaseLayout] Failed to persist path/context:", error);
    }
  }, [routerLocation?.pathname, routerLocation?.search, routerLocation?.hash]);

  // Synthetic development fixtures use their own shell and never depend on clinic access.
  if (isAppearanceGallery) return <div className="flex h-screen flex-col"><main className="min-h-0 flex-1">{children}</main></div>;

  // Show loading during auth initialization (except on callback route)
  if ((isUserLoading || needsStaffSignIn || (currentUser && !check)) && !isCallbackRoute) {
    return (
      <>
        <div className="bg-background flex h-screen flex-col items-center justify-center">
          <Loader size="lg" />
        </div>
        <Toaster />
      </>
    );
  }

  if (currentUser && !canLoadWorkspace && !isCallbackRoute) {
    const message = workspaceMode === "suspended" ? "suspended"
      : check?.error === "request" ? "unavailable"
      : pendingCheckout && subscription?.can_manage_billing ? (checkoutSignIn ? "checkout" : "portalUnavailable")
      : "contactOwner";
    return (
      <main className="bg-background grid min-h-svh place-items-center p-6" dir={direction}>
        <section className="w-full max-w-md space-y-4 rounded-xl border bg-card p-6 text-start shadow-sm">
          <IconAlertTriangle className="size-6 text-amber-600" aria-hidden="true" />
          <h1 className="text-xl font-semibold">{t(`authLogin.workspace.${message}Title`)}</h1>
          <p className="text-sm text-muted-foreground">{t(`authLogin.workspace.${message}`)}</p>
          <div className="flex flex-wrap gap-2">
            {checkoutSignIn && <Button asChild><a href={checkoutSignIn} onClick={openPortalInNativeBrowser}>{t("authLogin.workspace.continueCheckout")}</a></Button>}
            {check?.error === "request" && <Button onClick={() => window.dispatchEvent(new Event("subscription:attention"))}>{t("authLogin.workspace.retry")}</Button>}
            <Button variant="outline" onClick={logout}>{t("authLogin.workspace.signOut")}</Button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <>
      <>
        <SettingsContext.Provider value={{ settings, company, updateSettings, updateCompany }}>
          <ClientSidebarProvider>
            <PrysmAgentProvider>
            <NavigationGuardProvider>
              <AppUpdateWatcher />
              {phoneManager && !showPhoneShell && (
                <Button className="fixed bottom-8 left-1/2 z-40 h-14 -translate-x-1/2 rounded-full px-8 text-2xl shadow-lg" onClick={() => chooseDesktopSite(false)}>
                  {t("mobile.phoneSite")}
                </Button>
              )}
              {showPhoneShell ? (
                <PhoneShellContext.Provider value>
                  <PhoneShell banner={<SubscriptionBanner subscription={subscription} direction={direction} />}>{children}</PhoneShell>
                </PhoneShellContext.Provider>
              ) : isControlCenterRoute &&
              currentUser &&
              !canAccessControlCenter ? (
                // Access denied for non-CEO trying to access control center
                <div className="bg-background flex min-h-screen flex-col items-center justify-center gap-4">
                  <div className="text-foreground text-xl">
                    {t("accessDenied")}
                  </div>
                  <Button onClick={() => navigate({ to: "/control-center" })}>
                    {t("goToStart")}
                  </Button>
                </div>
              ) : isControlCenterRoute &&
                currentUser &&
                canAccessControlCenter ? (
                // Control Center Layout
                <SidebarProvider dir={direction}>
                  <div className="flex h-screen w-full flex-col">
                    <SubscriptionBanner
                      subscription={subscription}
                      direction={direction}
                    />
                    <div className="flex flex-1 overflow-hidden">
                      <ControlCenterSidebar
                        variant="inset"
                        side={direction === "rtl" ? "right" : "left"}
                        company={company}
                        currentUser={currentUser}
                        currentClinic={currentClinic}
                      />
                      <SidebarInset
                        className="no-scrollbar flex flex-1 flex-col overflow-hidden"
                        style={{ scrollbarWidth: "none" }}
                      >
                        <div className="flex h-full flex-col">
                          <div className="bg-background sticky top-0">
                            <div id="header-container" />
                          </div>
                          <main
                            className="bg-canvas no-scrollbar flex min-h-0 flex-1 overflow-auto"
                            style={{ scrollbarWidth: "none" }}
                          >
                            <div className="no-scrollbar flex min-h-0 flex-1 flex-col overflow-auto">
                              {children}
                            </div>
                            <GlobalAgentPanel />
                          </main>
                        </div>
                      </SidebarInset>
                    </div>
                  </div>
                </SidebarProvider>
              ) : shouldShowSidebar && currentUser ? (
                // Clinic Layout with Sidebar
                <SidebarProvider dir={direction}>
                  <div className="flex h-screen w-full flex-col">
                    <SubscriptionBanner
                      subscription={subscription}
                      direction={direction}
                    />
                    <div className="flex flex-1 overflow-hidden">
                      <AppSidebar
                        variant="inset"
                        side={direction === "rtl" ? "right" : "left"}
                        clinicName={currentClinic?.name}
                        currentUser={currentUser}
                        logoPath={
                          settings?.clinic_logo_path || company?.logo_path
                        }
                        isLogoLoaded={isLogoLoaded}
                        currentClinic={currentClinic}
                      />
                      <SidebarInset
                        className="no-scrollbar flex flex-1 flex-col overflow-hidden"
                        style={{ scrollbarWidth: "none" }}
                      >
                        <div className="flex h-full flex-col">
                          <div className="bg-background sticky top-0">
                            <div id="header-container" />
                          </div>
                          <main
                            className="bg-canvas no-scrollbar flex min-h-0 flex-1 overflow-auto"
                            style={{ scrollbarWidth: "none" }}
                          >
                            <div className="no-scrollbar flex min-h-0 flex-1 flex-col overflow-auto">
                              {children}
                            </div>
                            <ClientSidebar />
                            <GlobalAgentPanel />
                          </main>
                        </div>
                      </SidebarInset>
                    </div>
                  </div>
                </SidebarProvider>
              ) : (
                // No Sidebar Layout (Welcome, Control Center login, User Selection)
                <div className="flex h-screen flex-col">
                  <main className="flex-1 overflow-auto">{children}</main>
                </div>
              )}
            </NavigationGuardProvider>
            </PrysmAgentProvider>
          </ClientSidebarProvider>
        </SettingsContext.Provider>
        {/* At the top on a phone, clear of the tab bar. */}
        <Toaster {...(showPhoneShell && { position: "top-center", mobileOffset: { top: "calc(12px + env(safe-area-inset-top))" } })} />
      </>
    </>
  );
}

/**
 * BaseLayout - Root layout component
 * Note: UserProvider is now in __root.tsx to prevent context loss during navigation
 */
export default function BaseLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <React.Suspense
      fallback={
        <>
          <div className="flex h-screen items-center justify-center">
            <Loader size="lg" />
          </div>
          <Toaster />
        </>
      }
    >
      <BaseLayoutContent>{children}</BaseLayoutContent>
    </React.Suspense>
  );
}

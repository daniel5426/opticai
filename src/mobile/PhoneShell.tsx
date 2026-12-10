import React from "react";
import { createPortal } from "react-dom";
import { useCanGoBack, useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import {
  ArrowRightLeft, Bot, CalendarDays, ChartNoAxesColumn, ChevronDown, CircleHelp, Clock, Ellipsis, Megaphone, Monitor, Package, Search, Settings, ShoppingBag, Users,
} from "lucide-react";
import { GlobalAgentPanel } from "@/components/agent/GlobalAgentPanel";
import { ClientSidebar } from "@/components/ClientSidebar";
import { GlobalSearch } from "@/components/GlobalSearch";
import { GuardedRouterLink } from "@/components/GuardedRouterLink";
import { NavUser } from "@/components/nav-user";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { SidebarProvider } from "@/components/ui/sidebar";
import { useUser } from "@/contexts/UserContext";
import { campaignsEnabled } from "@/lib/feature-flags";
import type { Clinic } from "@/lib/db/schema-interface";
import { useAppLocale } from "@/localization/use-app-locale";
import { cn } from "@/utils/tailwind";
import { BranchPicker } from "./BranchPicker";
import { rememberDashboardScope } from "./dashboard-scope";
import { isComputerOnlyPage } from "./computer-only";
import { PhoneSheet } from "./PhoneSheet";
import { chooseDesktopSite } from "./phone-device";
import { branchChosenToday, rememberBranchChosen, useBranches } from "./use-branches";
import { useKeyboardFit } from "./use-keyboard-fit";
import "./phone-shell.css";

const TABS = [
  { to: "/dashboard", label: "calendar", icon: CalendarDays },
  { to: "/control-center/dashboard", label: "dashboard", icon: ChartNoAxesColumn },
  { to: "/ai-assistant", label: "mobile.assistantTab", icon: Bot },
  { to: "/worker-stats", label: "mobile.attendanceTab", icon: Clock },
] as const;

const MORE = [
  { to: "/clients", label: "clients", icon: Users },
  { to: "/orders", label: "orders", icon: ShoppingBag },
  { to: "/inventory", label: "inventory", icon: Package },
  ...(campaignsEnabled ? [{ to: "/campaigns", label: "campaigns", icon: Megaphone }] : []),
  { to: "/settings", label: "settings", icon: Settings },
];

const moreRow = "active:bg-muted flex min-h-13 w-full items-center gap-4 px-5 text-start text-base";

/** Opened from a link or a search result to a page that only works on a computer. */
function ComputerOnly() {
  const { t } = useTranslation();
  const router = useRouter();
  const canGoBack = useCanGoBack();
  return (
    <div className="m-auto max-w-xs p-6 text-center">
      <p className="text-base font-medium">{t("mobile.computerOnly")}</p>
      <div className="mt-5 grid gap-2">
        <Button className="h-12 text-base" onClick={() => (canGoBack ? router.history.back() : void router.navigate({ to: "/dashboard" }))}>{t("goBack")}</Button>
        <Button variant="ghost" className="h-12 text-base" onClick={() => chooseDesktopSite(true)}>{t("mobile.desktopSite")}</Button>
      </div>
    </div>
  );
}

function TabButton({ active, label, icon: Icon }: { active: boolean; label: string; icon: typeof Bot }) {
  return (
    <span className={cn("flex min-h-14 flex-col items-center justify-center gap-1 text-[11px] leading-none", active ? "text-primary font-semibold" : "text-muted-foreground")}>
      <Icon className="size-6" strokeWidth={active ? 2.25 : 1.75} aria-hidden="true" />
      {label}
    </span>
  );
}

/** The managers' phone layout: the branch on top, the screen, and the main places one tap away below. */
export function PhoneShell({ banner, children }: { banner?: React.ReactNode; children: React.ReactNode }) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const { currentUser, currentClinic } = useUser();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { branches, companyId, isLoading, isError, retry, switchTo } = useBranches();
  const { style, keyboardOpen } = useKeyboardFit();
  const [moreOpen, setMoreOpen] = React.useState(false);
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [picking, setPicking] = React.useState(() => !branchChosenToday(currentUser?.id));
  // On entry the picker stays until a branch is chosen; when switching it can be closed.
  const [entering, setEntering] = React.useState(picking);

  const activeTab = TABS.find((tab) => pathname === tab.to);
  const companySearch = { companyId: String(companyId ?? ""), companyName: "", fromSetup: "false" };
  const closePicker = () => {
    rememberBranchChosen(currentUser?.id);
    setPicking(false);
    setEntering(false);
  };
  const pick = (branch: Clinic) => {
    closePicker();
    if (branch.id !== currentClinic?.id) switchTo(branch);
    else if (pathname.startsWith("/control-center")) void navigate({ to: "/dashboard" });
  };

  // With one branch there is nothing to choose.
  const onlyBranch = entering && branches.length === 1 ? branches[0] : undefined;
  React.useEffect(() => {
    if (onlyBranch) pick(onlyBranch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onlyBranch]);

  // Every place but the company dashboard belongs to one branch.
  const needsBranch = !currentClinic?.id && !pathname.startsWith("/control-center");
  const showPicker = (picking || needsBranch) && !onlyBranch;
  const moreActive = !activeTab;

  return (
    <SidebarProvider dir={direction} className="min-h-0!">
      <div data-phone-shell className="bg-background fixed inset-x-0 top-0 flex h-dvh flex-col overflow-hidden" style={style}>
        {banner}
        {activeTab ? (
          <header className="bg-background flex shrink-0 items-center gap-2 px-4 pt-[calc(0.375rem+env(safe-area-inset-top))] pb-1.5" dir={direction}>
            <button
              type="button"
              onClick={() => setPicking(true)}
              disabled={branches.length < 2}
              aria-label={t("mobile.switchBranch", { branch: currentClinic?.name || "" })}
              className="flex min-h-11 min-w-0 flex-1 items-center gap-1.5 text-start"
            >
              <span className="truncate text-lg font-semibold">{currentClinic?.name || t("mobile.chooseBranch")}</span>
              {branches.length > 1 && <ChevronDown className="text-muted-foreground size-5 shrink-0" aria-hidden="true" />}
            </button>
            <button type="button" onClick={() => setSearchOpen(true)} disabled={!currentClinic?.id} aria-label={t("search")} className="grid size-11 shrink-0 place-items-center rounded-full disabled:opacity-40">
              <Search className="size-5.5" aria-hidden="true" />
            </button>
          </header>
        ) : null}
        {/* Pages without a phone screen of their own put their header here. */}
        <div className="bg-background sticky top-0 shrink-0 overflow-x-auto pt-[env(safe-area-inset-top)] empty:hidden no-scrollbar" id="header-container" />
        <main className="relative flex min-h-0 flex-1 overflow-hidden">
          <div className={cn("no-scrollbar flex min-h-0 min-w-0 flex-1 flex-col overflow-auto", !activeTab && "bg-canvas")}>{needsBranch ? null : isComputerOnlyPage(pathname) ? <ComputerOnly /> : children}</div>
          {currentClinic?.id && !activeTab && <ClientSidebar />}
          <GlobalAgentPanel />
        </main>
        {!keyboardOpen && (
          <nav aria-label={t("mobile.mainNavigation")} dir={direction} className="bg-background border-border/60 grid shrink-0 grid-cols-5 border-t pb-[env(safe-area-inset-bottom)]">
            {TABS.map((tab) => (
              <GuardedRouterLink
                key={tab.to}
                to={tab.to as any}
                search={(tab.to === "/control-center/dashboard" ? companySearch : {}) as any}
                aria-current={activeTab === tab ? "page" : undefined}
              >
                <TabButton active={activeTab === tab} label={t(tab.label)} icon={tab.icon} />
              </GuardedRouterLink>
            ))}
            <button type="button" aria-haspopup="dialog" aria-expanded={moreOpen} onClick={() => setMoreOpen(true)}>
              <TabButton active={moreActive} label={t("mobile.more")} icon={Ellipsis} />
            </button>
          </nav>
        )}
      </div>

      <PhoneSheet open={moreOpen} onClose={() => setMoreOpen(false)} title={t("mobile.more")}>
        <div className="-mx-5">
          {MORE.map(({ to, label, icon: Icon }) => (
            <GuardedRouterLink key={to} to={to as any} onClick={() => setMoreOpen(false)} aria-current={pathname.startsWith(to) ? "page" : undefined} className={cn(moreRow, "aria-[current=page]:text-primary aria-[current=page]:font-semibold")}>
              <Icon className="size-5.5" strokeWidth={1.75} aria-hidden="true" />{t(label)}
            </GuardedRouterLink>
          ))}
          <div className="border-border my-2 border-t" />
          {branches.length > 1 && (
            <button type="button" className={moreRow} onClick={() => { setMoreOpen(false); setPicking(true); }}>
              <ArrowRightLeft className="size-5.5" strokeWidth={1.75} aria-hidden="true" />{t("mobile.changeBranch")}
            </button>
          )}
          <button type="button" className={moreRow} onClick={() => chooseDesktopSite(true)}>
            <Monitor className="size-5.5" strokeWidth={1.75} aria-hidden="true" />{t("mobile.desktopSite")}
          </button>
          <a href="https://prysm.co.il/contact" target="_blank" rel="noopener" className={moreRow}>
            <CircleHelp className="size-5.5" strokeWidth={1.75} aria-hidden="true" />{t("help")}
          </a>
          <div className="border-border my-2 border-t" />
          {/* Clocking in and out, switching user and signing out, as in the desktop sidebar. */}
          <div className="px-3"><NavUser currentUser={currentUser ?? undefined} showShiftControls={Boolean(currentClinic?.id)} /></div>
        </div>
      </PhoneSheet>

      <Dialog open={searchOpen} onOpenChange={setSearchOpen}>
        <DialogContent dir={direction} showCloseButton={false} className="top-2! max-h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-xl translate-y-0! gap-0! overflow-hidden rounded-2xl p-0!">
          <DialogTitle className="sr-only">{t("search")}</DialogTitle>
          <GlobalSearch inModal onClose={() => setSearchOpen(false)} />
        </DialogContent>
      </Dialog>

      {showPicker && createPortal(
        <BranchPicker
          branches={branches}
          loading={isLoading}
          failed={isError}
          onRetry={() => void retry()}
          onPick={pick}
          onOverview={() => {
            rememberDashboardScope("all");
            closePicker();
            void navigate({ to: "/control-center/dashboard", search: companySearch });
          }}
          onClose={entering || needsBranch ? undefined : closePicker}
        />,
        document.body,
      )}
    </SidebarProvider>
  );
}

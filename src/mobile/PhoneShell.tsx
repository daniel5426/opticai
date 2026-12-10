import React from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import {
  ArrowRightLeft, Bot, Building2, CalendarDays, ChartNoAxesCombined, ChevronDown, CircleHelp, Clock, Ellipsis, Eye, FileText,
  LayoutGrid, ListChecks, Megaphone, MonitorSmartphone, Package, Search, Send, Settings, ShoppingBag, UserCog, Users,
} from "lucide-react";
import { GlobalAgentPanel } from "@/components/agent/GlobalAgentPanel";
import { ClientSidebar } from "@/components/ClientSidebar";
import { GlobalSearch } from "@/components/GlobalSearch";
import { GuardedRouterLink } from "@/components/GuardedRouterLink";
import { NavUser } from "@/components/nav-user";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { SidebarProvider } from "@/components/ui/sidebar";
import { useUser } from "@/contexts/UserContext";
import { campaignsEnabled } from "@/lib/feature-flags";
import type { Clinic } from "@/lib/db/schema-interface";
import { useAppLocale } from "@/localization/use-app-locale";
import { cn } from "@/utils/tailwind";
import { BranchPicker } from "./BranchPicker";
import { rememberDashboardScope } from "./dashboard-scope";
import { PhoneSheet } from "./PhoneSheet";
import { chooseDesktopSite } from "./phone-device";
import { branchChosenToday, rememberBranchChosen, useBranches } from "./use-branches";
import { useKeyboardFit } from "./use-keyboard-fit";
import "./phone-shell.css";

const TABS = [
  { to: "/dashboard", label: "calendar", icon: CalendarDays },
  { to: "/control-center/dashboard", label: "dashboard", icon: ChartNoAxesCombined },
  { to: "/ai-assistant", label: "mobile.assistantTab", icon: Bot },
  { to: "/worker-stats", label: "mobile.attendanceTab", icon: Clock },
] as const;

const MORE = [
  {
    title: "mobile.moreClinic",
    items: [
      { to: "/clients", label: "clients", icon: Users },
      { to: "/orders", label: "orders", icon: ShoppingBag },
      { to: "/exams", label: "exams", icon: Eye },
      { to: "/inventory", label: "inventory", icon: Package },
      { to: "/appointments", label: "appointments", icon: ListChecks },
      { to: "/referrals", label: "referrals", icon: Send },
      { to: "/files", label: "files", icon: FileText },
      ...(campaignsEnabled ? [{ to: "/campaigns", label: "campaigns", icon: Megaphone }] : []),
    ],
  },
  {
    title: "mobile.moreManage",
    items: [
      { to: "/control-center/users", label: "users", icon: UserCog },
      { to: "/control-center/clinics", label: "clinics", icon: Building2 },
      { to: "/exam-layouts", label: "examPreview.layouts", icon: LayoutGrid },
      { to: "/settings", label: "settings", icon: Settings },
    ],
  },
];

function TabButton({ active, label, icon: Icon, ...props }: { active: boolean; label: string; icon: typeof Bot } & React.ComponentProps<"span">) {
  return (
    <span className={cn("flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] leading-tight", active ? "text-primary font-semibold" : "text-muted-foreground")} {...props}>
      <span className={cn("grid h-7 w-14 place-items-center rounded-full transition-colors", active && "bg-primary/12")}>
        <Icon className="size-5.5" strokeWidth={active ? 2.3 : 1.9} aria-hidden="true" />
      </span>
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
      <div data-phone-shell className="bg-canvas fixed inset-x-0 top-0 flex h-dvh flex-col overflow-hidden" style={style}>
        {banner}
        {activeTab ? (
          <header className="bg-background/90 flex shrink-0 items-center gap-2 px-4 pt-[calc(0.375rem+env(safe-area-inset-top))] pb-1.5" dir={direction}>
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
          <div className="no-scrollbar flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">{needsBranch ? null : children}</div>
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
        <div className="space-y-5">
          {MORE.map((group) => (
            <section key={group.title}>
              <h3 className="text-muted-foreground mb-2 text-sm">{t(group.title)}</h3>
              <div className="grid grid-cols-4 gap-2">
                {group.items.map(({ to, label, icon: Icon }) => (
                  <GuardedRouterLink
                    key={to}
                    to={to as any}
                    onClick={() => setMoreOpen(false)}
                    aria-current={pathname.startsWith(to) ? "page" : undefined}
                    className="aria-[current=page]:text-primary flex min-w-0 flex-col items-center gap-1.5 rounded-xl py-2 text-center text-xs leading-tight"
                  >
                    <span className="bg-primary/10 text-primary grid size-12 place-items-center rounded-2xl"><Icon className="size-5.5" aria-hidden="true" /></span>
                    <span className="w-full break-words">{t(label)}</span>
                  </GuardedRouterLink>
                ))}
              </div>
            </section>
          ))}
          <div className="border-border/60 divide-border/60 divide-y border-y text-base">
            {branches.length > 1 && (
              <button type="button" className="flex min-h-12 w-full items-center gap-3 text-start" onClick={() => { setMoreOpen(false); setPicking(true); }}>
                <ArrowRightLeft className="text-muted-foreground size-5" aria-hidden="true" />{t("mobile.changeBranch")}
              </button>
            )}
            <button type="button" className="flex min-h-12 w-full items-center gap-3 text-start" onClick={() => chooseDesktopSite(true)}>
              <MonitorSmartphone className="text-muted-foreground size-5" aria-hidden="true" />{t("mobile.desktopSite")}
            </button>
            <a href="https://prysm.co.il/contact" target="_blank" rel="noopener" className="flex min-h-12 items-center gap-3">
              <CircleHelp className="text-muted-foreground size-5" aria-hidden="true" />{t("help")}
            </a>
          </div>
          {/* Clocking in and out, switching user and signing out, as in the desktop sidebar. */}
          <NavUser currentUser={currentUser ?? undefined} showShiftControls={Boolean(currentClinic?.id)} />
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

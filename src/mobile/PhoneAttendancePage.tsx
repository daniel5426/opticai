import React from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import { AddShift, Duration, WorkerShifts, presetRange } from "@/components/attendance/TeamHoursDashboard";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useUser } from "@/contexts/UserContext";
import { apiClient } from "@/lib/api-client";
import { useAppLocale } from "@/localization/use-app-locale";
import { cn } from "@/utils/tailwind";
import { PhoneSegments } from "./PhoneSheet";
import { isoDay } from "./calendar/use-phone-calendar";

type Period = "today" | "thisMonth" | "lastMonth";

/** Who is working now, and everyone's hours in the period. Opening a person lists their shifts. */
export default function PhoneAttendancePage() {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const { currentClinic } = useUser();
  const clinicId = currentClinic?.id;
  const [period, setPeriod] = React.useState<Period>("today");
  const [openWorker, setOpenWorker] = React.useState<number | null>(null);
  const [showIdle, setShowIdle] = React.useState(false);
  const today = isoDay(new Date());
  const range = period === "today" ? { from: today, to: today } : presetRange(period);

  const users = useQuery({
    queryKey: ["worker-stats", "phone-users", clinicId],
    enabled: Boolean(clinicId),
    queryFn: async () => {
      const response = await apiClient.getUsersByClinic(clinicId!);
      if (response.error) throw new Error(response.error);
      return (response.data || []).filter((user) => user.id);
    },
  });
  const ids = (users.data || []).map((user) => user.id!);
  const live = { refetchInterval: 60_000, refetchOnWindowFocus: "always" as const };
  const summary = useQuery({
    queryKey: ["worker-stats", "team-summary", ids, range.from, range.to],
    enabled: ids.length > 0,
    ...live,
    queryFn: async () => {
      const response = await apiClient.getTeamWorkSummary(ids, range.from, range.to);
      if (response.error) throw new Error(response.error);
      return response.data || [];
    },
  });

  const loading = users.isLoading || summary.isLoading;
  const failed = users.isError || summary.isError;
  const hours = new Map((summary.data || []).map((row) => [row.user_id, row]));
  const rows = (users.data || [])
    .flatMap((user) => {
      const row = hours.get(user.id!);
      return row ? [{ user, row, name: user.full_name || user.username, working: period !== "lastMonth" && row.open_shifts > 0 }] : [];
    })
    .sort((a, b) => Number(b.working) - Number(a.working) || b.row.total_minutes - a.row.total_minutes || a.name.localeCompare(b.name));
  const worked = rows.filter(({ row }) => row.shifts > 0);
  const idle = rows.length - worked.length;
  const working = rows.filter((row) => row.working).length;
  const total = worked.reduce((sum, { row }) => sum + row.total_minutes, 0);
  const shown = showIdle ? rows : worked;

  return (
    <div dir={direction} className="no-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pt-2 pb-8">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{t("mobile.attendanceTitle")}</h1>
        {users.data && <AddShift users={users.data} defaultDate={range.to || today} />}
      </div>
      <PhoneSegments
        label={t("mobile.period")}
        value={period}
        onChange={(next) => { setPeriod(next); setOpenWorker(null); }}
        options={[
          { value: "today", label: t("mobile.today") },
          { value: "thisMonth", label: t("teamHoursThisMonth") },
          { value: "lastMonth", label: t("teamHoursLastMonth") },
        ]}
      />

      <div className="bg-card grid grid-cols-2 rounded-2xl py-4 shadow-sm">
        <div className="border-border/60 border-e px-4">
          <p className="text-muted-foreground text-sm">{t("teamHoursTotal")}</p>
          {loading ? <Skeleton className="mt-2 h-7 w-24" /> : <Duration minutes={total} className="mt-1 text-2xl font-semibold" />}
        </div>
        <div className="px-4">
          <p className="text-muted-foreground text-sm">{t(period === "lastMonth" ? "teamHoursActiveWorkers" : "mobile.workingNow")}</p>
          {loading ? <Skeleton className="mt-2 h-7 w-12" /> : (
            <p className="mt-1 flex items-center gap-2 text-2xl font-semibold tabular-nums">
              {period === "lastMonth" ? worked.length : working}
              {working > 0 && <span className="size-2.5 rounded-full bg-emerald-500" aria-hidden="true" />}
            </p>
          )}
        </div>
      </div>

      {loading ? (
        <div className="space-y-2">{[0, 1, 2].map((row) => <Skeleton key={row} className="h-18 w-full rounded-2xl" />)}</div>
      ) : failed ? (
        <div className="py-8 text-center">
          <p className="text-muted-foreground mb-4">{t("teamHoursLoadError")}</p>
          <Button className="h-11 rounded-xl px-6" onClick={() => { void users.refetch(); if (ids.length) void summary.refetch(); }}>{t("tryAgain")}</Button>
        </div>
      ) : (
        <>
          {!shown.length && <p className="text-muted-foreground bg-card rounded-2xl px-4 py-8 text-center shadow-sm">{t(period === "today" ? "mobile.nobodyToday" : "mobile.nobodyInPeriod")}</p>}
          <ul className="space-y-2">
            {shown.map(({ user, row, name, working: onShift }) => {
              const open = openWorker === user.id && row.shifts > 0;
              return (
                <li key={user.id} className="bg-card overflow-hidden rounded-2xl shadow-sm">
                  <button
                    type="button"
                    disabled={!row.shifts}
                    aria-expanded={row.shifts ? open : undefined}
                    onClick={() => setOpenWorker(open ? null : user.id!)}
                    className="flex min-h-18 w-full items-center gap-3 px-3.5 py-3 text-start"
                  >
                    <span className="relative shrink-0">
                      <span className="bg-primary/10 text-primary grid size-11 place-items-center overflow-hidden rounded-full text-base font-semibold">
                        {user.profile_picture ? <img src={user.profile_picture} alt="" className="size-full object-cover" /> : Array.from(name)[0]?.toUpperCase()}
                      </span>
                      {onShift && <span className="border-card absolute end-0 bottom-0 size-3.5 rounded-full border-2 bg-emerald-500" aria-hidden="true" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-medium">{name}</span>
                      <span className={cn("block truncate text-sm", onShift ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground")}>
                        {onShift ? t("mobile.onShiftNow") : row.shifts ? t("teamHoursShiftCount", { count: row.shifts }) : t("teamHoursNoShifts")}
                      </span>
                    </span>
                    {row.shifts > 0 && (row.total_minutes > 0 || !onShift) && <Duration minutes={row.total_minutes} className="shrink-0 text-lg font-semibold" />}
                    {row.shifts > 0 && <ChevronDown className={cn("text-muted-foreground size-4 shrink-0 transition-transform", open && "rotate-180")} aria-hidden="true" />}
                  </button>
                  {open && <WorkerShifts userId={user.id!} from={range.from} to={range.to} canEdit canDelete />}
                </li>
              );
            })}
          </ul>
          {idle > 0 && (
            <button type="button" aria-expanded={showIdle} onClick={() => setShowIdle((value) => !value)} className="text-muted-foreground min-h-11 w-full text-center text-sm">
              {t(showIdle ? "teamHoursHideIdle" : "teamHoursShowIdle", { count: idle })}
            </button>
          )}
        </>
      )}
    </div>
  );
}

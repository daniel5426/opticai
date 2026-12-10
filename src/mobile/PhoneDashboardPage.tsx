import React from "react";
import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, RotateCw } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { GuardedRouterLink } from "@/components/GuardedRouterLink";
import { Skeleton } from "@/components/ui/skeleton";
import { useUser } from "@/contexts/UserContext";
import { analyticsTrendTone, type AnalyticsPolarity } from "@/lib/analytics";
import { campaignsEnabled } from "@/lib/feature-flags";
import { formatMoney } from "@/lib/money";
import { useAppLocale } from "@/localization/use-app-locale";
import { cn } from "@/utils/tailwind";
import { PhoneSegments } from "./PhoneSheet";
import { dashboardScope, rememberDashboardScope, type DashboardScope } from "./dashboard-scope";
import { PERIODS, useDashboardData, type Period } from "./dashboard-data";
import { useBranches } from "./use-branches";

type Figure = { value: number; previous: number };
const SERIES = [
  { key: "sales", label: "mobileDashboardSales", color: "hsl(var(--chart-1))" },
  { key: "collected", label: "mobileDashboardCollected", color: "hsl(var(--chart-2))" },
] as const;

function Change({ figure, polarity = "higher" }: { figure: Figure; polarity?: AnalyticsPolarity }) {
  const { t } = useTranslation();
  const { value, previous } = figure;
  if (!previous) return <span className="text-muted-foreground text-xs">{value ? t("mobile.noneBefore") : t("mobile.noChange")}</span>;
  const percent = Math.round(((value - previous) / Math.abs(previous)) * 100);
  if (!percent) return <span className="text-muted-foreground text-xs">{t("mobile.noChange")}</span>;
  const tone = analyticsTrendTone(value, previous, polarity);
  const Arrow = percent > 0 ? ArrowUp : ArrowDown;
  return (
    <span className={cn("inline-flex items-center gap-0.5 text-xs font-medium tabular-nums", tone === "positive" ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400")}>
      <Arrow className="size-3" aria-hidden="true" />
      <bdi dir="ltr">{Math.abs(percent).toLocaleString()}%</bdi>
      <span className="sr-only">{t(percent > 0 ? "mobile.up" : "mobile.down")}</span>
    </span>
  );
}

function Card({ title, aside, to, children }: { title?: string; aside?: React.ReactNode; to?: string; children: React.ReactNode }) {
  const { direction } = useAppLocale();
  const Chevron = direction === "rtl" ? ChevronLeft : ChevronRight;
  const content = (
    <>
      {title && (
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold">{title}</h2>
          {aside}
          {to && <Chevron className="text-muted-foreground size-5" aria-hidden="true" />}
        </div>
      )}
      {children}
    </>
  );
  const className = "bg-card block rounded-2xl p-4 shadow-sm";
  return to ? <GuardedRouterLink to={to as any} className={className}>{content}</GuardedRouterLink> : <section className={className}>{content}</section>;
}

/** A number that is loading, missing or known. A failed request never reads as zero. */
function Tile({ label, figure, text, polarity, loading, failed }: {
  label: string; figure?: Figure; text: (value: number) => string; polarity?: AnalyticsPolarity; loading: boolean; failed: boolean;
}) {
  return (
    <div className="bg-card min-w-0 rounded-2xl p-4 shadow-sm">
      <p className="text-muted-foreground truncate text-sm">{label}</p>
      {loading ? <Skeleton className="mt-2 h-11 w-20" /> : failed || !figure ? <p className="text-muted-foreground mt-1 h-12 text-2xl">—</p> : (
        <>
          <p className="mt-1 truncate text-2xl font-semibold tabular-nums"><bdi>{text(figure.value)}</bdi></p>
          <Change figure={figure} polarity={polarity} />
        </>
      )}
    </div>
  );
}

function ChartTooltip({ active, payload, label, money }: any) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-popover rounded-xl border px-3 py-2 text-sm shadow-md" dir={direction}>
      <p className="mb-1 font-medium">{label}</p>
      {SERIES.map((series) => (
        <p key={series.key} className="flex items-center gap-2">
          <span className="size-2.5 rounded-sm" style={{ background: series.color }} aria-hidden="true" />
          <span className="text-muted-foreground flex-1">{t(series.label)}</span>
          <bdi className="tabular-nums">{money(payload[0].payload[series.key])}</bdi>
        </p>
      ))}
    </div>
  );
}

/** Rows with a bar behind each amount, longest first. */
function RankedBars({ rows }: { rows: { key: React.Key; name: string; detail?: string; value: number; text: string }[] }) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <ul className="space-y-3.5">
      {rows.map((row) => (
        <li key={row.key}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate">{row.name}{row.detail && <span className="text-muted-foreground"> · {row.detail}</span>}</span>
            <bdi className="shrink-0 font-semibold tabular-nums">{row.text}</bdi>
          </div>
          <div className="bg-foreground/6 mt-1.5 h-1.5 overflow-hidden rounded-full" aria-hidden="true">
            <div className="h-full rounded-full" style={{ width: `${Math.max(row.value > 0 ? 2 : 0, (row.value / max) * 100)}%`, background: SERIES[0].color }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function PhoneDashboardPage() {
  const { t } = useTranslation();
  const { locale, direction } = useAppLocale();
  const { currentClinic } = useUser();
  const { branches, companyId } = useBranches();
  const [period, setPeriod] = React.useState<Period>("30d");
  const [scope, setScope] = React.useState<DashboardScope>(dashboardScope);
  const branchId = scope === "branch" ? currentClinic?.id : undefined;
  const branchIds = React.useMemo(() => branches.map((branch) => branch.id!), [branches]);
  const { analytics, exams, inventory, campaigns } = useDashboardData(companyId, branchId, branchIds, period);

  const data = analytics.data;
  const money = (value: number) => formatMoney(value, data?.currency, locale, { maximumFractionDigits: 0 });
  const number = (value: number) => Math.round(value).toLocaleString();
  const compact = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 });
  const metrics = new Map((data?.metrics || []).map((metric) => [metric.key, metric]));
  const sales = metrics.get("sales");
  const collected = metrics.get("collected");
  const state = { loading: analytics.isLoading, failed: analytics.isError };
  // In Hebrew time runs from right to left.
  const series = direction === "rtl" ? [...(data?.financial_series || [])].reverse() : data?.financial_series || [];
  const hasSales = series.some((point) => point.sales || point.collected);
  const orderTotal = (data?.order_mix || []).reduce((sum, row) => sum + row.count, 0);

  return (
    <div dir={direction} className="no-scrollbar min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pt-2 pb-8">
      <h1 className="sr-only">{t("dashboard")}</h1>
      {currentClinic?.id && branches.length > 1 && (
        <PhoneSegments
          label={t("mobileDashboardClinicFilter")}
          value={scope}
          onChange={(next) => { rememberDashboardScope(next); setScope(next); }}
          options={[{ value: "branch", label: currentClinic.name }, { value: "all", label: t("mobile.allBranches") }]}
        />
      )}
      <PhoneSegments
        label={t("mobileDashboardPeriod")}
        value={period}
        onChange={setPeriod}
        options={PERIODS.map((value): { value: Period; label: string } => ({ value, label: value === "today" ? t("mobile.today") : t(`mobileDashboardRange${value}`) }))}
      />

      {analytics.isError && (
        <button type="button" onClick={() => void analytics.refetch()} className="bg-destructive/10 text-destructive flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl px-4 py-3 text-start text-sm">
          {t("mobileDashboardLoadError")}<RotateCw className="size-5 shrink-0" aria-hidden="true" />
        </button>
      )}

      <Card>
        <p className="text-muted-foreground text-sm">{t("mobileDashboardSales")}</p>
        {state.loading ? <Skeleton className="mt-2 h-12 w-40" /> : !sales ? <p className="text-muted-foreground text-4xl">—</p> : (
          <div className="mt-0.5 flex flex-wrap items-baseline gap-x-3">
            <span className="text-4xl font-semibold tracking-tight tabular-nums"><bdi>{money(sales.value)}</bdi></span>
            <Change figure={sales} />
            <span className="text-muted-foreground text-xs">{t("mobile.versusPrevious")}</span>
          </div>
        )}
        {period !== "today" && (state.loading ? <Skeleton className="mt-4 h-44 w-full" /> : hasSales && (
          <figure className="mt-4" aria-label={t("mobile.salesChart")}>
            <div className="h-40" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={series} barGap={2} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                  <XAxis dataKey="label" axisLine={false} tickLine={false} fontSize={11} tickMargin={6} interval="preserveStartEnd" minTickGap={12} stroke="hsl(var(--muted-foreground))" />
                  <YAxis orientation={direction === "rtl" ? "right" : "left"} axisLine={false} tickLine={false} width={40} tickCount={4} fontSize={11} tickFormatter={(value) => compact.format(value)} stroke="hsl(var(--muted-foreground))" />
                  <Tooltip cursor={{ fill: "hsl(var(--foreground) / 0.06)" }} content={<ChartTooltip money={money} />} />
                  {SERIES.map((entry) => <Bar key={entry.key} dataKey={entry.key} fill={entry.color} radius={[4, 4, 0, 0]} maxBarSize={18} isAnimationActive={false} />)}
                </BarChart>
              </ResponsiveContainer>
            </div>
            <figcaption className="text-muted-foreground mt-2 flex gap-4 text-xs">
              {SERIES.map((entry) => <span key={entry.key} className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: entry.color }} aria-hidden="true" />{t(entry.label)}</span>)}
            </figcaption>
          </figure>
        ))}
      </Card>

      <div className="grid grid-cols-2 gap-3">
        <Tile label={t("mobileDashboardCollected")} figure={collected} text={money} {...state} />
        <Tile label={t("mobile.outstanding")} figure={metrics.get("outstanding")} text={money} polarity="lower" {...state} />
        <Tile label={t("mobileDashboardOrders")} figure={metrics.get("orders")} text={number} {...state} />
        <Tile label={t("mobile.averageOrder")} figure={metrics.get("aov")} text={money} {...state} />
        <Tile label={t("exams")} figure={exams.data} text={number} loading={exams.isLoading} failed={exams.isError} />
        <Tile label={t("appointments")} figure={data && { value: data.activity.appointments, previous: data.activity.previous_appointments }} text={number} {...state} />
        <Tile label={t("mobile.newClients")} figure={data && { value: data.activity.new_clients, previous: data.activity.previous_new_clients }} text={number} {...state} />
        <div className="bg-card min-w-0 rounded-2xl p-4 shadow-sm">
          <p className="text-muted-foreground truncate text-sm">{t("mobileDashboardCollectionRate")}</p>
          {state.loading ? <Skeleton className="mt-2 h-11 w-20" /> : !sales?.value || !collected ? <p className="text-muted-foreground mt-1 text-2xl">—</p> : (
            <>
              <p className="mt-1 text-2xl font-semibold tabular-nums" dir="ltr" style={{ textAlign: direction === "rtl" ? "right" : "left" }}>{Math.round((collected.value / sales.value) * 100)}%</p>
              <div className="bg-foreground/6 mt-2 h-1.5 overflow-hidden rounded-full" aria-hidden="true">
                <div className="h-full rounded-full" style={{ width: `${Math.min(100, (collected.value / sales.value) * 100)}%`, background: SERIES[1].color }} />
              </div>
            </>
          )}
        </div>
      </div>

      {scope === "all" || !currentClinic?.id ? (data?.clinic_ranking.length ?? 0) > 1 && (
        <Card title={t("mobile.salesByBranch")}>
          <RankedBars rows={data!.clinic_ranking.slice(0, 8).map((row) => ({
            key: row.clinic_id, name: row.clinic_name, detail: t("mobile.orderCount", { count: row.orders }), value: row.sales, text: money(row.sales),
          }))} />
        </Card>
      ) : null}

      {orderTotal > 0 && (
        <Card title={t("mobile.ordersByType")}>
          <RankedBars rows={data!.order_mix.slice(0, 6).map((row) => ({
            key: row.type, name: row.type === "order_group" ? t("orderGroupTitle") : row.type, detail: `${Math.round((row.count / orderTotal) * 100)}%`, value: row.count, text: number(row.count),
          }))} />
        </Card>
      )}

      {Boolean(data?.top_products.length) && (
        <Card title={t("mobile.topProducts")}>
          <RankedBars rows={data!.top_products.slice(0, 5).map((row) => ({
            key: `${row.name}-${row.sku}`, name: row.name, detail: t("mobile.unitCount", { count: row.quantity }), value: row.sales, text: money(row.sales),
          }))} />
        </Card>
      )}

      <Card title={t("mobile.inventoryNow")} to={currentClinic?.id ? "/inventory" : undefined}>
        {inventory.isLoading ? <Skeleton className="h-12 w-full" /> : !inventory.data ? <p className="text-muted-foreground text-sm">{t("mobile.loadFailed")}</p> : (
          <>
            <dl className="grid grid-cols-3 gap-3">
              {([["out_of_stock", "mobile.outOfStock", "bg-rose-500"], ["low_stock", "mobile.lowStock", "bg-amber-500"], ["on_hand", "mobile.unitsInStock", ""]] as const).map(([key, label, dot]) => (
                <div key={key} className="flex min-w-0 flex-col-reverse justify-end">
                  <dt className="text-muted-foreground text-xs leading-tight">{t(label)}</dt>
                  <dd className="flex items-center gap-1.5 text-xl font-semibold tabular-nums">
                    {number(inventory.data[key])}
                    {dot && inventory.data[key] > 0 && <span className={cn("size-2 rounded-full", dot)} aria-hidden="true" />}
                  </dd>
                </div>
              ))}
            </dl>
            {inventory.data.stock_retail_value > 0 && (
              <p className="text-muted-foreground border-border/60 mt-3 border-t pt-3 text-sm">{t("mobile.stockValue")} <bdi className="text-foreground font-semibold tabular-nums">{money(inventory.data.stock_retail_value)}</bdi></p>
            )}
          </>
        )}
      </Card>

      {campaignsEnabled && (
        <Card title={t("campaigns")} to={currentClinic?.id ? "/campaigns" : undefined}>
          {campaigns.isLoading ? <Skeleton className="h-12 w-full" /> : !campaigns.data ? <p className="text-muted-foreground text-sm">{t("mobile.loadFailed")}</p> : !campaigns.data.total ? <p className="text-muted-foreground text-sm">{t("mobile.noCampaigns")}</p> : (
            <dl className="grid grid-cols-3 gap-3">
              {([["active", "mobile.activeCampaigns"], ["sms", "mobile.smsSent"], ["emails", "mobile.emailsSent"]] as const).map(([key, label]) => (
                <div key={key} className="flex min-w-0 flex-col-reverse justify-end">
                  <dt className="text-muted-foreground text-xs leading-tight">{t(label)}</dt>
                  <dd className="text-xl font-semibold tabular-nums">{number(campaigns.data[key])}</dd>
                </div>
              ))}
            </dl>
          )}
        </Card>
      )}
    </div>
  );
}

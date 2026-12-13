import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api-client";
import { previousAnalyticsRange, rangeForPreset, toIsoDate, type AnalyticsRange } from "@/lib/analytics";
import { serializeColumnFilters } from "@/lib/column-filters";
import { campaignsEnabled } from "@/lib/feature-flags";

export const PERIODS = ["today", "7d", "30d", "90d", "365d"] as const;
export type Period = (typeof PERIODS)[number];

/** A period as the analytics API takes it, grouped so that the bars stay wide enough for a phone. */
export function periodRange(period: Period, now = new Date()): AnalyticsRange {
  if (period === "today") {
    const day = toIsoDate(now);
    return { preset: "custom", startDate: day, endDate: day, bucket: "day" };
  }
  const range = rangeForPreset(period, now);
  return { ...range, bucket: period === "7d" ? "day" : period === "365d" ? "month" : "week" };
}

async function ok<T>(request: Promise<{ data?: T; error?: string }>): Promise<T> {
  const response = await request;
  if (response.error || response.data === undefined) throw new Error(response.error || "dashboard");
  return response.data;
}

const STOCK_KEYS = ["variant_count", "on_hand", "low_stock", "out_of_stock", "stock_retail_value"] as const;

/** Every figure on the phone dashboard, for one branch or (without `clinicId`) for the whole company. */
export function useDashboardData(companyId: number | undefined, clinicId: number | undefined, branchIds: number[], period: Period) {
  const range = periodRange(period);
  const scope = [companyId, clinicId ?? "all"];
  const options = { enabled: Boolean(companyId), staleTime: 60_000, refetchOnWindowFocus: true, refetchInterval: 5 * 60_000 };

  const analytics = useQuery({
    queryKey: ["mobile", "analytics", ...scope, range.startDate, range.endDate, range.bucket],
    queryFn: () => ok(apiClient.getControlCenterAnalytics(companyId!, range, clinicId)),
    ...options,
  });

  const exams = useQuery({
    queryKey: ["mobile", "exam-count", ...scope, range.startDate, range.endDate],
    queryFn: async () => {
      const previous = previousAnalyticsRange(range);
      const count = async (from: string, to: string) => {
        const page = await ok(apiClient.getEnrichedExams("exam", clinicId, {
          countOnly: true, limit: 1, offset: 0, columnFilters: serializeColumnFilters({ exam_date: { from, to } }),
        })) as { total: number | null };
        if (page.total === null) throw new Error("exams");
        return page.total;
      };
      const [value, before] = await Promise.all([count(range.startDate, range.endDate), count(previous.startDate, previous.endDate)]);
      return { value, previous: before };
    },
    ...options,
  });

  // Stock belongs to a branch, so the company's stock is the sum of its branches.
  const stockBranches = clinicId ? [clinicId] : branchIds;
  const inventory = useQuery({
    queryKey: ["mobile", "inventory", ...scope, stockBranches],
    queryFn: async () => {
      const summaries = await Promise.all(stockBranches.map((id) => ok(apiClient.getInventorySummary(id))));
      return Object.fromEntries(STOCK_KEYS.map((key) => [
        // The same products are listed in every branch; counting them once is enough.
        key, summaries.reduce((sum, summary) => (key === "variant_count" ? Math.max(sum, summary[key] || 0) : sum + (summary[key] || 0)), 0),
      ])) as Record<(typeof STOCK_KEYS)[number], number>;
    },
    ...options,
    enabled: stockBranches.length > 0,
  });

  const campaigns = useQuery({
    queryKey: ["mobile", "campaigns", ...scope],
    queryFn: async () => {
      const list = await ok(apiClient.getCampaigns(clinicId));
      return {
        total: list.length,
        active: list.filter((campaign) => campaign.active).length,
        emails: list.reduce((sum, campaign) => sum + (campaign.emails_sent_count || 0), 0),
        sms: list.reduce((sum, campaign) => sum + (campaign.sms_sent_count || 0), 0),
      };
    },
    ...options,
    enabled: campaignsEnabled && options.enabled,
  });

  return { range, analytics, exams, inventory, campaigns };
}

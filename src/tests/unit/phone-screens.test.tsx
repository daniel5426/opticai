import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUser } from "@/contexts/UserContext";
import { apiClient } from "@/lib/api-client";
import PhoneAssistantPage from "@/mobile/PhoneAssistantPage";
import PhoneAttendancePage from "@/mobile/PhoneAttendancePage";
import PhoneDashboardPage from "@/mobile/PhoneDashboardPage";
import { periodRange } from "@/mobile/dashboard-data";
import i18n from "@/localization/i18n";

const agent = vi.hoisted(() => ({ value: null as any }));
vi.mock("@/contexts/PrysmAgentContext", () => ({ usePrysmAgent: () => agent.value }));
vi.mock("@/components/agent/AgentChatActions", () => ({ AgentChatActions: () => <div>Chat actions</div> }));
vi.mock("@/components/GuardedRouterLink", () => ({ GuardedRouterLink: ({ to, children, ...props }: any) => <a href={to} {...props}>{children}</a> }));
vi.mock("@/contexts/NavigationGuardContext", () => ({ useNavigationGuard: () => ({ runGuard: (next: () => void) => next() }) }));
vi.mock("@/lib/auth/AuthService", () => ({ authService: {} }));
vi.mock("@/lib/api-client", () => ({
  apiClient: {
    getClinicsByCompany: vi.fn(), getControlCenterAnalytics: vi.fn(), getEnrichedExams: vi.fn(), getInventorySummary: vi.fn(), getCampaigns: vi.fn(),
    getUsersByClinic: vi.fn(), getTeamWorkSummary: vi.fn(), getWorkShiftsByUserAndRange: vi.fn(),
  },
}));

const metric = (key: string, value: number, previous: number) => ({ key, label: key, value, previous, change_percent: null, series: [] });
const show = (page: React.ReactElement) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{page}</QueryClientProvider>);
const tile = (label: string) => screen.getByText(label).parentElement!;

beforeEach(async () => {
  await i18n.changeLanguage("en");
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.mocked(useUser).mockReturnValue({ currentUser: { id: 7, company_id: 9, role_level: 4 }, currentClinic: { id: 1, company_id: 9, name: "Tel Aviv" } } as any);
});

describe("dashboard", () => {
  beforeEach(() => {
    vi.mocked(apiClient.getClinicsByCompany).mockResolvedValue({ data: [{ id: 1, name: "Tel Aviv" }, { id: 2, name: "Haifa" }] } as any);
    vi.mocked(apiClient.getControlCenterAnalytics).mockResolvedValue({ data: {
      currency: "ILS",
      metrics: [metric("sales", 12000, 10000), metric("collected", 9000, 9000), metric("outstanding", 500, 250), metric("orders", 24, 0), metric("aov", 500, 400)],
      financial_series: [{ bucket: "a", label: "01/12", sales: 12000, collected: 9000 }],
      activity: { series: [], appointments: 40, previous_appointments: 50, new_clients: 3, previous_new_clients: 0 },
      clinic_ranking: [{ clinic_id: 1, clinic_name: "Tel Aviv", sales: 8000, orders: 16 }, { clinic_id: 2, clinic_name: "Haifa", sales: 4000, orders: 8 }],
      order_mix: [{ type: "Glasses", count: 24 }],
      top_products: [],
    } } as any);
    vi.mocked(apiClient.getEnrichedExams).mockResolvedValue({ data: { items: [], total: 31 } } as any);
    vi.mocked(apiClient.getInventorySummary).mockResolvedValue({ data: { variant_count: 10, on_hand: 100, low_stock: 4, out_of_stock: 2 } } as any);
    vi.mocked(apiClient.getCampaigns).mockResolvedValue({ data: [{ active: true, emails_sent_count: 12, sms_sent_count: 30 }, { active: false }] } as any);
  });

  it("shows the branch's sales, orders, exams, stock and campaigns", async () => {
    show(<PhoneDashboardPage />);
    expect(await screen.findByText("₪12,000")).toBeInTheDocument();
    expect(tile("Orders")).toHaveTextContent("24");
    expect(tile("Orders")).toHaveTextContent("No earlier figure");
    expect(tile("Outstanding")).toHaveTextContent("100%up");
    expect(tile("Collection rate")).toHaveTextContent("75%");
    await waitFor(() => expect(tile("Exams")).toHaveTextContent("31"));
    expect(await screen.findByRole("link", { name: /Stock right now.*2.*4.*100/ })).toHaveAttribute("href", "/inventory");
    expect(screen.getByRole("link", { name: /Campaigns.*1.*30.*12/ })).toHaveAttribute("href", "/campaigns");
    expect(apiClient.getControlCenterAnalytics).toHaveBeenCalledWith(9, expect.objectContaining({ preset: "30d", bucket: "week" }), 1);
  });
  it("adds the branches up when the whole company is chosen", async () => {
    show(<PhoneDashboardPage />);
    fireEvent.click(await screen.findByRole("button", { name: "All branches" }));
    expect(await screen.findByText("Sales by branch")).toBeInTheDocument();
    expect(apiClient.getControlCenterAnalytics).toHaveBeenLastCalledWith(9, expect.anything(), undefined);
    await waitFor(() => expect(screen.getByText("Units in stock").parentElement).toHaveTextContent("200"));
  });
  it("shows a dash and a retry, not zeros, when the figures fail to load", async () => {
    vi.mocked(apiClient.getControlCenterAnalytics).mockResolvedValue({ error: "down" } as any);
    show(<PhoneDashboardPage />);
    expect(await screen.findByRole("button", { name: /could not be loaded/ })).toBeInTheDocument();
    expect(tile("Orders")).toHaveTextContent("Orders—");
  });
  it("asks for today alone, and groups longer periods so the bars stay readable", () => {
    const now = new Date(2026, 11, 10, 12);
    expect(periodRange("today", now)).toMatchObject({ startDate: "2026-12-10", endDate: "2026-12-10", bucket: "day" });
    expect((["7d", "30d", "90d", "365d"] as const).map((period) => periodRange(period, now).bucket)).toEqual(["day", "week", "week", "month"]);
  });
});

describe("attendance", () => {
  beforeEach(() => {
    vi.mocked(apiClient.getUsersByClinic).mockResolvedValue({ data: [{ id: 1, username: "avi", full_name: "Avi" }, { id: 2, username: "noa", full_name: "Noa" }, { id: 3, username: "idle", full_name: "Idle" }] } as any);
    vi.mocked(apiClient.getTeamWorkSummary).mockResolvedValue({ data: [
      { user_id: 1, total_minutes: 125, shifts: 1, active_days: 1, open_shifts: 0 },
      { user_id: 2, total_minutes: 0, shifts: 1, active_days: 1, open_shifts: 1 },
      { user_id: 3, total_minutes: 0, shifts: 0, active_days: 0, open_shifts: 0 },
    ] } as any);
    vi.mocked(apiClient.getWorkShiftsByUserAndRange).mockResolvedValue({ data: [{ id: 5, user_id: 1, date: "2026-12-10", start_time: "08:00", end_time: "10:05", duration_minutes: 125 }] } as any);
  });

  it("lists who is on shift first and folds away who did not work", async () => {
    show(<PhoneAttendancePage />);
    const rows = await screen.findAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([expect.stringContaining("NoaOn shift now"), expect.stringContaining("Avi1 shift")]);
    expect(screen.getByText("On shift now", { selector: "p" }).parentElement).toHaveTextContent("1");
    fireEvent.click(screen.getByRole("button", { name: /Show 1 worker/ }));
    expect(screen.getByText("Idle")).toBeInTheDocument();
  });
  it("opens a worker's shifts for editing", async () => {
    show(<PhoneAttendancePage />);
    fireEvent.click(await screen.findByRole("button", { name: /Avi/ }));
    expect(await screen.findByText("10:05")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit shift" })).toBeInTheDocument();
  });
});

describe("assistant", () => {
  it("gives the conversation the whole screen", () => {
    agent.value = { available: true, setFullPageHost: vi.fn() };
    const view = show(<PhoneAssistantPage />);
    expect(within(view.container).getByText("Chat actions")).toBeInTheDocument();
    expect(agent.value.setFullPageHost).toHaveBeenCalledWith(view.container.querySelector("#agent-full-host"));
  });
  it("explains when it is not available", () => {
    agent.value = { available: false, pending: false };
    show(<PhoneAssistantPage />);
    expect(screen.getByText(/not available right now/)).toBeInTheDocument();
  });
});

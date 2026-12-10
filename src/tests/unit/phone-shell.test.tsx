import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { useUser } from "@/contexts/UserContext";
import { apiClient } from "@/lib/api-client";
import { authService } from "@/lib/auth/AuthService";
import { PhoneShell } from "@/mobile/PhoneShell";
import { branchInitials } from "@/mobile/BranchPicker";
import { branchChosenToday, rememberBranchChosen } from "@/mobile/use-branches";
import { dashboardScope } from "@/mobile/dashboard-scope";
import i18n from "@/localization/i18n";
import mobile from "@/localization/mobile.json";

const route = vi.hoisted(() => ({ pathname: "/dashboard", navigate: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({ useLocation: () => ({ pathname: route.pathname }), useNavigate: () => route.navigate,
  useCanGoBack: () => false, useRouter: () => ({ navigate: route.navigate, history: { back: vi.fn() } }) }));
vi.mock("@/components/GuardedRouterLink", () => ({
  GuardedRouterLink: ({ to, search, children, ...props }: any) => <a href={to} {...props}>{children}</a>,
}));
vi.mock("@/contexts/NavigationGuardContext", () => ({ useNavigationGuard: () => ({ runGuard: (next: () => void) => next() }) }));
vi.mock("@/components/agent/GlobalAgentPanel", () => ({ GlobalAgentPanel: () => null }));
vi.mock("@/components/ClientSidebar", () => ({ ClientSidebar: () => null }));
vi.mock("@/components/GlobalSearch", () => ({ GlobalSearch: () => null }));
vi.mock("@/components/nav-user", () => ({ NavUser: () => <div>User menu</div> }));
vi.mock("@/components/ui/sidebar", () => ({ SidebarProvider: ({ children }: any) => <div>{children}</div> }));
vi.mock("@/lib/auth/AuthService", () => ({ authService: { setClinicSession: vi.fn() } }));
vi.mock("@/lib/app-update", () => ({ refreshPage: vi.fn() }));
vi.mock("@/lib/api-client", () => ({ apiClient: { getClinicsByCompany: vi.fn() } }));

const telAviv = { id: 1, company_id: 9, name: "סניף תל אביב", is_active: true };
const haifa = { id: 2, company_id: 9, name: "סניף חיפה", is_active: true };
const closed = { id: 3, company_id: 9, name: "סניף סגור", is_active: false };
const manager = { id: 7, company_id: 9, role_level: 4, full_name: "דנה לוי" };
const app = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <PhoneShell><p>Screen</p></PhoneShell>
  </QueryClientProvider>,
);

beforeEach(async () => {
  await i18n.changeLanguage("he");
  sessionStorage.clear();
  vi.clearAllMocks();
  route.pathname = "/dashboard";
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.mocked(useUser).mockReturnValue({ currentUser: manager, currentClinic: telAviv } as any);
  vi.mocked(apiClient.getClinicsByCompany).mockResolvedValue({ data: [telAviv, haifa, closed] } as any);
});

it("asks for a branch on entry and opens the app in the chosen one", async () => {
  app();
  const picker = await screen.findByRole("dialog", { name: "באיזה סניף עובדים היום?" });
  expect(within(picker).getByText("שלום דנה")).toBeInTheDocument();
  expect(await within(picker).findByRole("button", { name: /תל אביב/ })).toHaveAttribute("aria-current", "true");
  expect(within(picker).queryByText("סניף סגור")).not.toBeInTheDocument();
  expect(within(picker).queryByRole("button", { name: "סגירה" })).not.toBeInTheDocument();

  fireEvent.click(within(picker).getByRole("button", { name: /חיפה/ }));
  expect(authService.setClinicSession).toHaveBeenCalledWith(haifa, manager);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
it("does not ask again after a refresh on the same day, and does the next day", async () => {
  rememberBranchChosen(7, new Date(2026, 11, 10, 9));
  expect(branchChosenToday(7, new Date(2026, 11, 10, 18))).toBe(true);
  expect(branchChosenToday(7, new Date(2026, 11, 11, 8))).toBe(false);
  expect(branchChosenToday(8, new Date(2026, 11, 10, 18))).toBe(false);
  rememberBranchChosen(7);
  app();
  await waitFor(() => expect(apiClient.getClinicsByCompany).toHaveBeenCalled());
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
it("skips the question when there is a single branch", async () => {
  vi.mocked(useUser).mockReturnValue({ currentUser: manager, currentClinic: null } as any);
  vi.mocked(apiClient.getClinicsByCompany).mockResolvedValue({ data: [haifa] } as any);
  app();
  await waitFor(() => expect(authService.setClinicSession).toHaveBeenCalledWith(haifa, manager));
});
it("offers the whole company instead of a branch", async () => {
  app();
  fireEvent.click(await screen.findByRole("button", { name: "מבט על כל הסניפים" }));
  expect(route.navigate).toHaveBeenCalledWith(expect.objectContaining({ to: "/control-center/dashboard" }));
  expect(dashboardScope()).toBe("all");
});
it("lets a failed branch list be tried again", async () => {
  vi.mocked(apiClient.getClinicsByCompany).mockResolvedValueOnce({ error: "offline" } as any);
  app();
  fireEvent.click(await screen.findByRole("button", { name: "נסה שוב" }));
  expect(await screen.findByRole("button", { name: /חיפה/ })).toBeInTheDocument();
});
it("keeps the main places in the tab bar and the rest under More", async () => {
  rememberBranchChosen(7);
  app();
  const tabs = within(screen.getByRole("navigation", { name: "ניווט ראשי" }));
  expect(tabs.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["/dashboard", "/control-center/dashboard", "/ai-assistant", "/worker-stats"]);
  expect(tabs.getByRole("link", { name: "יומן" })).toHaveAttribute("aria-current", "page");

  fireEvent.click(tabs.getByRole("button", { name: "עוד" }));
  const more = within(await screen.findByRole("dialog"));
  expect(more.getAllByRole("link").map((link) => link.getAttribute("href")).slice(0, 5)).toEqual(["/clients", "/orders", "/inventory", "/campaigns", "/settings"]);
  expect(more.getByText("User menu")).toBeInTheDocument();
});
it("switches branch from the header, and the switch can be called off", async () => {
  rememberBranchChosen(7);
  app();
  const header = await screen.findByRole("button", { name: "החלפת סניף. הסניף הנוכחי: סניף תל אביב" });
  await waitFor(() => expect(header).toBeEnabled());
  fireEvent.click(header);
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "סגירה" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(authService.setClinicSession).not.toHaveBeenCalled();
});

it("shortens a branch to its telling letters", () => {
  expect(["סניף תל אביב", "חיפה", "סניף", "Branch North"].map(branchInitials)).toEqual(["תא", "ח", "ס", "N"]);
});
it("has every phone string in Hebrew, English and French", () => {
  const names = (language: keyof typeof mobile) =>
    [...new Set(Object.keys(mobile[language]).map((key) => key.replace(/_(zero|one|two|many|other)$/, "")))].sort();
  expect(names("en")).toEqual(names("he"));
  expect(names("fr")).toEqual(names("he"));
});

it.each(["/exams", "/referrals", "/exam-layouts/4", "/clients/5/exams/6", "/clients/5/referrals/6"])("says that %s needs a computer", (pathname) => {
  rememberBranchChosen(7);
  route.pathname = pathname;
  app();
  expect(screen.getByText("העמוד הזה זמין רק במחשב")).toBeInTheDocument();
  expect(screen.queryByText("Screen")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "חזרה" }));
  expect(route.navigate).toHaveBeenCalledWith({ to: "/dashboard" });
});
it.each(["/clients", "/clients/5", "/clients/5/orders/6", "/orders", "/settings"])("keeps %s on the phone", (pathname) => {
  rememberBranchChosen(7);
  route.pathname = pathname;
  app();
  expect(screen.getByText("Screen")).toBeInTheDocument();
});

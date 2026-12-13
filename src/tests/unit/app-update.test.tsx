import React from "react";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { AppUpdateWatcher } from "@/components/app-update-watcher";
import { apiClient } from "@/lib/api-client";
import "@/localization/i18n";

const guard = vi.hoisted(() => ({ active: false }));
vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({ useLocation: () => ({ pathname: "/dashboard" }) }));
vi.mock("@/contexts/NavigationGuardContext", () => {
  const value = { hasGuard: () => guard.active };
  return { useNavigationGuard: () => value };
});
vi.mock("@/lib/api-client", () => ({ apiClient: { getCurrentSession: vi.fn(async () => ({ data: {} })) } }));

const page = (build: string) => `<script type="module" crossorigin src="/assets/app-${build}.js"></script>`;
const replace = vi.fn();
let live = "old";

beforeEach(() => {
  vi.useFakeTimers();
  live = "old";
  guard.active = false;
  document.head.innerHTML = "";
  const script = document.createElement("script");
  script.type = "module";
  script.setAttribute("src", "/assets/app-old.js");
  document.head.append(script);
  localStorage.setItem("auth_token", "token");
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, text: async () => page(live) })));
  vi.stubGlobal("location", { pathname: "/he/dashboard", href: "http://localhost/he/dashboard", hash: "", protocol: "http:", replace, reload: vi.fn() });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  document.body.innerHTML = "";
  localStorage.clear();
});
const minutes = (count: number) => act(() => vi.advanceTimersByTimeAsync(count * 60_000));
const comeBack = () => act(async () => {
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(10);
});

it("leaves the page alone while the version is the same", async () => {
  render(<AppUpdateWatcher />);
  await minutes(20);
  expect(fetch).toHaveBeenCalledWith("/he/dashboard", expect.objectContaining({ cache: "no-store" }));
  expect(replace).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
});
it("refreshes an idle page by itself after a new version, renewing the sign-in first", async () => {
  render(<AppUpdateWatcher />);
  live = "new";
  await minutes(6);
  expect(replace).toHaveBeenCalledWith("http://localhost/he/dashboard");
  expect(vi.mocked(apiClient.getCurrentSession).mock.invocationCallOrder[0]).toBeLessThan(replace.mock.invocationCallOrder[0]);
});
it("checks as soon as someone returns to the tab", async () => {
  render(<AppUpdateWatcher />);
  live = "new";
  await minutes(2);
  expect(replace).not.toHaveBeenCalled();
  await comeBack();
  expect(replace).toHaveBeenCalled();
});
it("offers an update if work starts while session renewal is pending", async () => {
  let finishRenewal!: () => void;
  vi.mocked(apiClient.getCurrentSession).mockImplementationOnce(() => new Promise((resolve) => {
    finishRenewal = () => resolve({ data: {} } as Awaited<ReturnType<typeof apiClient.getCurrentSession>>);
  }));
  render(<AppUpdateWatcher />);
  live = "new";
  await minutes(6);
  expect(apiClient.getCurrentSession).toHaveBeenCalledTimes(1);
  guard.active = true;
  await act(async () => finishRenewal());
  expect(replace).not.toHaveBeenCalled();
  expect(toast).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ id: "app-update" }));
});
it.each([
  ["something was typed", () => document.body.append(document.createElement("input")) as unknown || document.querySelector("input")!.dispatchEvent(new Event("input", { bubbles: true }))],
  ["a form is open", () => { const dialog = document.createElement("div"); dialog.setAttribute("role", "dialog"); document.body.append(dialog); }],
  ["a page has unsaved changes", () => { guard.active = true; }],
])("only offers the refresh when %s", async (_case, occupy) => {
  render(<AppUpdateWatcher />);
  occupy();
  live = "new";
  await minutes(7);
  await comeBack();
  expect(replace).not.toHaveBeenCalled();
  expect(toast).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ id: "app-update", duration: Infinity }));
});
it("stays on the page when the server cannot be reached", async () => {
  vi.mocked(apiClient.getCurrentSession).mockResolvedValue({ error: "Failed to fetch" });
  render(<AppUpdateWatcher />);
  live = "new";
  await minutes(6);
  expect(replace).not.toHaveBeenCalled();
});
it("never checks in development or in the desktop app, which have no built page", async () => {
  document.head.innerHTML = '<script type="module" src="/src/renderer.tsx"></script>';
  render(<AppUpdateWatcher />);
  await minutes(20);
  expect(fetch).not.toHaveBeenCalled();
});

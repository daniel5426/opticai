import React from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/localization/i18n";
import { SidebarQuickActions } from "@/components/sidebar-quick-actions";

const mocks = vi.hoisted(() => ({
  recent: vi.fn(),
  navigate: vi.fn(),
  scope: { currentClinic: { id: 1, company_id: 9 }, currentUser: { id: 5, role_level: 2 } },
}));

vi.mock("@/lib/api-client", () => ({ apiClient: { getRecentClients: mocks.recent } }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => mocks.navigate, useLocation: () => ({ pathname: "/" }) }));
vi.mock("@/contexts/UserContext", () => ({ useUser: () => mocks.scope }));
vi.mock("@/hooks/useSettings", () => ({ useSettings: () => ({ settings: null }) }));
vi.mock("@/hooks/useAppointmentConflict", () => ({ useAppointmentConflict: () => ({}) }));
vi.mock("@/components/scanner/ScannerProvider", () => ({ ScannerHistoryButton: () => null }));
vi.mock("@/components/exam/NewExamLayoutMenuContent", () => ({ NewExamLayoutMenuContent: () => null }));
vi.mock("@/components/appointments/appointment-form-fields", () => ({ AppointmentFormFields: () => null }));
vi.mock("@/components/appointments/new-client-appointment-modal", () => ({ NewClientAppointmentModal: () => null }));
vi.mock("@/components/ClientSelectModal", () => ({ ClientSelectModal: () => null }));
vi.mock("@/components/ClientWarningModal", () => ({ ClientWarningModal: () => null }));
vi.mock("@/components/ui/custom-modal", () => ({ CustomModal: () => null }));
vi.mock("@/components/ui/sidebar", () => ({
  SidebarMenuAction: React.forwardRef<HTMLButtonElement, any>(({ showOnHover: _hover, ...props }, ref) => <button ref={ref} {...props} />),
}));

const visit = (id: number, first_name: string, user_id = 5) => ({ id, user_id, client_id: id * 10, client: { id: id * 10, first_name, last_name: "" } });
const names = () => screen.getAllByRole("menuitem").map((item) => item.textContent);

function renderSidebar() {
  const client = new QueryClient();
  const ui = () => (
    <QueryClientProvider client={client}>
      <SidebarQuickActions>{(renderAction) => <>{renderAction("recent-clients")}</>}</SidebarQuickActions>
    </QueryClientProvider>
  );
  const view = render(ui());
  return { rerender: () => view.rerender(ui()) };
}

const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
const toggle = () => user.click(screen.getByRole("button", { name: "Recently viewed clients", hidden: true }));
const close = () => user.keyboard("{Escape}");

describe("sidebar recent clients", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.clearAllMocks();
    mocks.scope.currentClinic = { id: 1, company_id: 9 };
    await i18n.changeLanguage("en");
  });
  afterEach(() => vi.useRealTimers());

  it("asks for nothing until opened, then refetches the branch list on every open", async () => {
    mocks.recent.mockResolvedValueOnce({ data: [visit(1, "Dana")] });
    renderSidebar();
    expect(mocks.recent).not.toHaveBeenCalled();
    await toggle();
    await waitFor(() => expect(names()).toEqual(["Dana"]));
    expect(mocks.recent).toHaveBeenCalledWith(1, 10);

    await close();
    mocks.recent.mockResolvedValue({ data: [visit(2, "Avi", 6), visit(1, "Dana")] });
    await toggle();
    await waitFor(() => expect(names()).toEqual(["Avi", "Dana"]));

    await user.click(screen.getByRole("menuitem", { name: "Avi" }));
    expect(mocks.navigate).toHaveBeenCalledWith({ to: "/clients/$clientId", params: { clientId: "20" }, search: { tab: "details" } });
  });

  it("picks up another station's visit while open and stops asking once closed", async () => {
    mocks.recent.mockResolvedValueOnce({ data: [visit(1, "Dana")] });
    renderSidebar();
    await toggle();
    await waitFor(() => expect(names()).toEqual(["Dana"]));
    mocks.recent.mockResolvedValue({ data: [visit(2, "Avi", 6), visit(1, "Dana")] });
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    await waitFor(() => expect(names()).toEqual(["Avi", "Dana"]));

    await close();
    const calls = mocks.recent.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(mocks.recent).toHaveBeenCalledTimes(calls);
  });

  it("keeps the list when a background refresh fails", async () => {
    mocks.recent.mockResolvedValueOnce({ data: [visit(1, "Dana")] });
    renderSidebar();
    await toggle();
    await waitFor(() => expect(names()).toEqual(["Dana"]));
    mocks.recent.mockResolvedValue({ error: "offline" });
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(mocks.recent).toHaveBeenCalledTimes(2);
    expect(names()).toEqual(["Dana"]);
  });

  it("shows the new branch's list after switching branch", async () => {
    mocks.recent.mockImplementation(async (clinicId: number) => ({ data: [clinicId === 1 ? visit(1, "Dana") : visit(3, "Noa")] }));
    const { rerender } = renderSidebar();
    await toggle();
    await waitFor(() => expect(names()).toEqual(["Dana"]));
    mocks.scope.currentClinic = { id: 2, company_id: 9 };
    rerender();
    await waitFor(() => expect(names()).toEqual(["Noa"]));
    expect(mocks.recent).toHaveBeenLastCalledWith(2, 10);
  });
});

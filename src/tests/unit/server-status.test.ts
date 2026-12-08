import { act, cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkServerConnection, ServerStatusProvider } from "@/contexts/ServerStatusContext";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { dir: () => "ltr" } }),
}));

describe("server connection status", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("trusts a successful health check when navigator.onLine is stale", async () => {
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    const request = vi.fn().mockResolvedValue({ ok: true });

    await expect(
      checkServerConnection("https://api.example.com", request),
    ).resolves.toBeNull();
    expect(request).toHaveBeenCalledWith(
      "https://api.example.com/health",
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("reports client offline only after the health request fails", async () => {
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    const request = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(
      checkServerConnection("https://api.example.com", request),
    ).resolves.toBe("client-offline");
  });

  it("reports server unavailable when the request fails while online", async () => {
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(true);
    const request = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(
      checkServerConnection("https://api.example.com", request),
    ).resolves.toBe("server");
  });

  it("shares pending probes and shows unavailable only after two consecutive failures", async () => {
    vi.useFakeTimers();
    vi.stubEnv("VITE_API_URL", "https://api.example.com/api/v1");
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(true);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    let failFirstCheck!: (error: DOMException) => void;
    const request = vi.fn()
      .mockImplementationOnce(() => new Promise((_, reject) => { failFirstCheck = reject; }))
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", request);

    render(createElement(ServerStatusProvider, { children: "App content" }));
    const reportNetworkError = () => window.dispatchEvent(new CustomEvent("api:network-error", {
      detail: { isNetworkError: true },
    }));
    act(() => {
      reportNetworkError();
      window.dispatchEvent(new Event("online"));
    });
    expect(request).toHaveBeenCalledTimes(1);

    await act(async () => failFirstCheck(new DOMException("Timed out", "TimeoutError")));
    expect(screen.getByText("App content")).toBeVisible();
    expect(screen.queryByText("serverUnavailableTitle")).not.toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(request).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("serverUnavailableTitle")).not.toBeInTheDocument();

    await act(async () => { reportNetworkError(); });
    expect(screen.queryByText("serverUnavailableTitle")).not.toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByText("serverUnavailableTitle")).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(screen.queryByText("serverUnavailableTitle")).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(5);
  });
});

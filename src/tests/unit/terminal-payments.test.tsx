import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import i18n from "@/localization/i18n";
import { BillingPaymentMenu } from "@/components/billing/BillingPaymentMenu";
import { TerminalPaymentPanel } from "@/components/billing/TerminalPaymentPanel";
import { apiClient } from "@/lib/api-client";

vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ currentUser: { id: 1 }, currentClinic: { id: 2 } }) }));
vi.mock("@/lib/api-client", () => ({ apiClient: { terminalPaymentRequest: vi.fn() } }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe.each(["he", "en", "fr"] as const)("terminal checkout in %s", locale => {
  test("one click submits the balance and renders the resulting SUMIT document", async () => {
    await i18n.changeLanguage(locale);
    const onPaymentChange = vi.fn();
    const direction = locale === "he" ? "rtl" : "ltr";
    const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const currency = (value: number) => `₪${value}`;
    let requests = 0;
    vi.mocked(apiClient.terminalPaymentRequest).mockImplementation(async (path, options) => {
      if (options?.method === "POST") {
        requests++;
        expect(path).toBe("/billing/42/charges");
        const payload = JSON.parse(String(options.body));
        expect(payload.amount_minor).toBe(4500);
        expect(payload.request_key).toMatch(/^[0-9a-f-]{36}$/);
        return { data: {} as never };
      }
      return { data: {
        charge_enabled: true, refund_enabled: false, manage_documents: false, balance_minor: requests ? 0 : 4500,
        device_label: "Test reader", operations: requests ? [{
          id: "fixture", original_id: null, amount_minor: 4500, state: "approved", payment_id: 21,
          document_number: "23", document_url: "https://app.sumit.co.il/test", document_state: "issued",
        }] : [],
      } as never };
    });
    render(<QueryClientProvider client={cache}>
      <BillingPaymentMenu direction={direction} open onOpenChange={() => undefined}
        saving={false} disabled={false} amount="" onAmountChange={() => undefined}
        date="2026-11-22" onDateChange={() => undefined} onSubmit={() => undefined}
        paidSummary="0 / 45" balance="45" recentPayments={[]} formatCurrency={value => currency(value || 0)}
        formatDate={() => ""} terminal={<TerminalPaymentPanel billingId={42} amount="" formatCurrency={currency} onPaymentChange={onPaymentChange} />}
      />
    </QueryClientProvider>);

    const charge = await screen.findByRole("button", { name: new RegExp(i18n.t("terminal.charge")) });
    expect(charge.closest("[role=menu]")).toHaveAttribute("dir", direction);
    await userEvent.click(charge);
    const document = await screen.findByRole("link", { name: i18n.t("terminal.documentNumber", { number: "23" }) });
    expect(document).toHaveAttribute("href", "https://app.sumit.co.il/test");
    await waitFor(() => expect(onPaymentChange).toHaveBeenCalledTimes(1));
    expect(requests).toBe(1);
  });
});

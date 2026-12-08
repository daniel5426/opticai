import { apiClient } from "@/lib/api-client";

export interface TerminalDevice {
  uid: string;
  terminal_uid: string;
  label: string;
}

export interface TerminalSettings {
  available: boolean;
  live?: boolean;
  enabled?: boolean;
  payplus_id?: number | null;
  device_uid?: string | null;
  device_label?: string | null;
  sumit_label?: string | null;
  connections?: { id: number; label: string }[];
  deposit_document?: number;
  final_document?: number;
  invoice_description?: string | null;
}

export interface TerminalOperation {
  id: string;
  original_id: string | null;
  amount_minor: number;
  state: "queued" | "sending" | "checking" | "approved" | "canceled" | "declined";
  cancel_requested: boolean;
  document_state: "waiting" | "ready" | "issuing" | "checking" | "issued" | "rejected";
  document_number: string | null;
  document_url: string | null;
  payment_id: number | null;
  provider_uid: string | null;
}

export interface TerminalHistory {
  charge_enabled: boolean;
  refund_enabled: boolean;
  manage_documents: boolean;
  device_label: string | null;
  balance_minor: number;
  operations: TerminalOperation[];
}

export async function terminalRequest<T>(path: string, method = "GET", body?: object): Promise<T> {
  const response = await apiClient.terminalPaymentRequest<T>(path, {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (response.error || response.data === undefined) {
    throw new Error(typeof response.error === "string" ? response.error : "terminal_provider_unavailable");
  }
  return response.data as T;
}

export function terminalErrorKey(error: unknown) {
  const code = error instanceof Error ? error.message : "";
  return /^terminal_[a-z_]+$/.test(code) ? `terminal.errors.${code}` : "terminal.errors.terminal_provider_unavailable";
}

export const unresolvedTerminalPayment = (operation: TerminalOperation) =>
  ["queued", "sending", "checking"].includes(operation.state);

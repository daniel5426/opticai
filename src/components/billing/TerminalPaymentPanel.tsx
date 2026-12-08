import React, { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { CreditCard } from "lucide-react";
import { useUser } from "@/contexts/UserContext";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  terminalErrorKey, terminalRequest, unresolvedTerminalPayment,
  type TerminalHistory, type TerminalOperation,
} from "@/lib/terminal-payments";

interface Props {
  billingId: number;
  amount: string;
  chargeDisabled?: boolean;
  formatCurrency: (value: number) => string;
  onPaymentChange?: () => void;
}

function amountMinor(value: string) {
  return /^\d+(?:\.\d{1,2})?$/.test(value.trim()) ? Math.round(Number(value) * 100) : 0;
}

export function TerminalPaymentPanel({ billingId, amount, chargeDisabled, formatCurrency, onPaymentChange }: Props) {
  const { t } = useTranslation();
  const cache = useQueryClient();
  const { currentUser, currentClinic } = useUser();
  const [receiptOnly, setReceiptOnly] = useState(false);
  const [emailDocument, setEmailDocument] = useState(false);
  const [refund, setRefund] = useState<TerminalOperation | null>(null);
  const [refundAmount, setRefundAmount] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const previousPayments = useRef<string | undefined>(undefined);
  const retry = useRef<{ fingerprint: string; key: string } | undefined>(undefined);
  const queryKey = ["terminal-billing", currentUser?.id, currentClinic?.id, billingId];
  const path = `/billing/${billingId}`;
  const result = useQuery({
    queryKey,
    queryFn: () => terminalRequest<TerminalHistory>(path),
    retry: false,
    staleTime: 0,
    refetchInterval(query) {
      return query.state.data?.operations.some(operation => unresolvedTerminalPayment(operation) ||
        ["ready", "issuing", "checking"].includes(operation.document_state)) ? 2000 : false;
    },
  });
  const data = result.data;
  const posted = data?.operations.flatMap(value => value.payment_id ? [value.payment_id] : []).join(",");
  useEffect(() => {
    if (posted === undefined || posted === previousPayments.current) return;
    const first = previousPayments.current === undefined;
    previousPayments.current = posted;
    if (first && !posted) return;
    onPaymentChange?.();
    void cache.invalidateQueries({ queryKey: ["order-groups"] });
    void cache.invalidateQueries({ queryKey: ["orders"] });
    void cache.invalidateQueries({ queryKey: ["client"] });
  }, [posted, onPaymentChange, cache]);

  if (result.isError || !data || (!data.charge_enabled && !data.operations.length)) return null;
  const pending = data.operations.some(unresolvedTerminalPayment);
  const selectedAmount = amount.trim() ? amountMinor(amount) : data.balance_minor;
  const refundable = (operation: TerminalOperation) => operation.amount_minor - data.operations
    .filter(value => value.original_id === operation.id && value.state === "approved")
    .reduce((total, value) => total + value.amount_minor, 0);

  async function send(url: string, payload?: object) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      if (payload) {
        const fingerprint = JSON.stringify([url, payload]);
        if (retry.current?.fingerprint !== fingerprint) retry.current = { fingerprint, key: crypto.randomUUID() };
        await terminalRequest(url, "POST", { ...payload, request_key: retry.current.key });
        retry.current = undefined;
        setRefund(null);
      } else {
        await terminalRequest(url, "POST");
      }
    } catch (cause) {
      setError(terminalErrorKey(cause));
    } finally {
      await result.refetch();
      saving.current = false;
      setBusy(false);
    }
  }

  return <section className="mt-3 space-y-2 border-t pt-3" aria-label={t("terminal.title")}>
    {error && <p role="alert" className="text-xs text-destructive">{t(error, { defaultValue: t("terminal.errors.terminal_provider_unavailable") })}</p>}
    {data.charge_enabled && data.balance_minor > 0 && <>
      <Button type="button" size="sm" className="w-full" disabled={busy || pending || chargeDisabled
        || result.isFetching || selectedAmount <= 0 || selectedAmount > data.balance_minor}
      onClick={() => void send(`${path}/charges`, {
        amount_minor: selectedAmount, receipt_only: receiptOnly, email_document: emailDocument,
      })}>
        <span>{t("terminal.charge")} {selectedAmount > 0 && <bdi>{formatCurrency(selectedAmount / 100)}</bdi>}</span>
        <CreditCard className="size-4" />
      </Button>
      {data.device_label && <p className="text-xs text-muted-foreground">{t("terminal.connectedReader", { name: data.device_label })}</p>}
      <label className="flex items-center gap-2 text-xs"><Checkbox checked={receiptOnly} onCheckedChange={value => setReceiptOnly(value === true)} />{t("terminal.receiptOnly")}</label>
      <label className="flex items-center gap-2 text-xs"><Checkbox checked={emailDocument} onCheckedChange={value => setEmailDocument(value === true)} />{t("terminal.emailReceipt")}</label>
    </>}
    {data.operations.length > 0 && <div className="max-h-48 space-y-2 overflow-y-auto" aria-live="polite">
      {data.operations.map(operation => <div key={operation.id} className="space-y-1 border-t pt-2 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span>{t(operation.state === "approved" && operation.original_id ? "terminal.refunded" : `terminal.state.${operation.state}`)}</span>
          <bdi>{formatCurrency(operation.amount_minor / 100)}</bdi>
        </div>
        {operation.state === "approved" && (operation.document_url
          ? <a className="underline" target="_blank" rel="noreferrer" href={operation.document_url}>{t("terminal.documentNumber", { number: operation.document_number })}</a>
          : <span className="text-muted-foreground">{operation.document_number
            ? t("terminal.documentNumber", { number: operation.document_number })
            : t(operation.document_state === "rejected" ? "terminal.documentRejected" : "terminal.documentPending")}</span>)}
        <div className="flex flex-wrap gap-1">
          {!operation.original_id && unresolvedTerminalPayment(operation) && <Button type="button" size="sm" variant="ghost"
            disabled={busy || operation.cancel_requested} onClick={() => void send(`/operations/${operation.id}/cancel`)}>
            {t(operation.cancel_requested ? "terminal.cancelRequested" : "terminal.cancelPayment")}
          </Button>}
          {data.manage_documents && ["rejected", "checking"].includes(operation.document_state) && <Button type="button" size="sm" variant="ghost"
            disabled={busy} onClick={() => void send(`/operations/${operation.id}/document`)}>{t("terminal.checkDocument")}</Button>}
          {data.refund_enabled && operation.state === "approved" && !operation.original_id && refundable(operation) > 0 &&
            <Button type="button" size="sm" variant="ghost" disabled={busy || pending}
              onClick={() => {
                setRefund(operation);
                setRefundAmount((refundable(operation) / 100).toFixed(2));
                setReason("");
              }}>{t("terminal.refund")}</Button>}
        </div>
      </div>)}
    </div>}
    {refund && <div className="space-y-2 border-t pt-2">
      <label className="block space-y-1 text-xs">{t("terminal.refundAmount")}
        <Input dir="ltr" type="number" min="0.01" step="0.01" value={refundAmount} onChange={event => setRefundAmount(event.target.value)} />
      </label>
      <label className="block space-y-1 text-xs">{t("terminal.refundReason")}
        <Input maxLength={250} value={reason} onChange={event => setReason(event.target.value)} />
      </label>
      <div className="flex gap-2">
        <Button size="sm" type="button" variant="ghost" disabled={busy} onClick={() => setRefund(null)}>{t("cancel")}</Button>
        <Button size="sm" type="button" disabled={busy || pending || !reason.trim()
          || amountMinor(refundAmount) <= 0 || amountMinor(refundAmount) > refundable(refund)}
        onClick={() => void send(`${path}/refunds/${refund.id}`, { amount_minor: amountMinor(refundAmount), reason: reason.trim() })}>
          {t("terminal.confirmRefund")}
        </Button>
      </div>
    </div>}
  </section>;
}

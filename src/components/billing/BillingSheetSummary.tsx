import React, { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { OrderSegmented } from "@/components/orders/layout/OrderSheet";
import type { Billing } from "@/lib/db/schema-interface";
import { useAppLocale } from "@/localization/use-app-locale";

interface BillingSheetSummaryProps {
  billing: Billing;
  balanceDue: number;
  editing: boolean;
  currencySymbol: string;
  formatCurrency: (value?: number | null) => string;
  formatNumber: (value?: number | null) => string;
  onChange: (field: string, value: number) => void;
  onOpenHistory: () => void;
  paymentMenu: React.ReactNode;
}

/** The invoice's totals inside an order's own page, where they are edited with the order and saved with it. */
export function BillingSheetSummary({ billing, balanceDue, editing, currencySymbol, formatCurrency, formatNumber, onChange, onOpenHistory, paymentMenu }: BillingSheetSummaryProps) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const ids = useId();
  const subtotal = Number(billing.total_before_discount) || 0;
  const discount = Number(billing.discount_amount) || 0;
  const total = Number(billing.total_after_discount) || 0;
  // A percentage keeps following the subtotal while products are added; an amount stays as typed.
  const [percent, setPercent] = useState<string | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  useEffect(() => {
    if (editing && Number(percent)) change.current("discount_percent", Number(percent));
  }, [editing, percent, subtotal]);
  useEffect(() => { if (!editing) setPercent(null); }, [editing]);

  const row = (label: React.ReactNode, children: React.ReactNode, htmlFor?: string) => (
    <div className="flex min-h-9 items-center justify-between gap-3 text-sm">
      <label htmlFor={htmlFor} className="text-muted-foreground flex min-w-0 items-center gap-1">{label}</label>
      <div className="flex shrink-0 items-center gap-1 tabular-nums">{children}</div>
    </div>
  );
  const amount = (field: string, value: number | null | undefined, step = "0.01") => (
    <Input id={`${ids}-${field}`} type="number" min="0" step={step} dir="ltr" value={formatNumber(value)}
      onChange={event => onChange(field, Math.max(0, Number(event.target.value) || 0))}
      onFocus={event => event.target.select()} className="text-center tabular-nums" wrapperClassName="w-28" />
  );

  return (
    <div className="space-y-1">
      {row(t("orderWorkspace.subtotal"), formatCurrency(subtotal))}
      {row(t("productsOrder.orderDiscount"), editing ? <>
        {percent === null ? amount("discount_amount", discount)
          : <Input id={`${ids}-discount_amount`} type="number" min="0" max="100" step="0.01" dir="ltr" value={percent}
              onChange={event => {
                const value = event.target.value === "" ? "" : String(Math.min(100, Math.max(0, Number(event.target.value) || 0)));
                setPercent(value);
                if (!Number(value)) onChange("discount_amount", 0);
              }}
              onFocus={event => event.target.select()} className="text-center tabular-nums" wrapperClassName="w-28" />}
        <OrderSegmented dir={direction} size="field" className="w-auto shrink-0 [&_button]:px-2" ariaLabel={t("orderWorkspace.discountMode")}
          value={percent === null ? "amount" : "percent"}
          onValueChange={mode => setPercent(mode === "percent" ? formatNumber(subtotal ? discount / subtotal * 100 : 0) : null)}
          options={[{ value: "amount", label: currencySymbol }, { value: "percent", label: "%" }]} />
      </> : formatCurrency(discount), `${ids}-discount_amount`)}
      {row(<span className="text-foreground font-medium">{t("orderWorkspace.total")}</span>, <span className="font-semibold">{formatCurrency(total)}</span>)}
      <div className="border-t pt-1">
        {row(<>{t("orderGroupPaid")}
          {billing.id && <Button type="button" variant="ghost" size="icon" className="size-6" onClick={onOpenHistory}
            aria-label={t("orderGroupPaymentHistory")} title={t("orderGroupPaymentHistory")}><History className="size-3.5" /></Button>}
        </>, editing ? amount("prepayment_amount", billing.prepayment_amount) : formatCurrency(billing.prepayment_amount), `${ids}-prepayment_amount`)}
        {row(t("orderGroupInstallments"), editing ? amount("installment_count", billing.installment_count || 1, "1") : billing.installment_count || 1, `${ids}-installment_count`)}
      </div>
      <div className="flex items-end justify-between gap-3 border-t pt-3">
        <div>
          <div className="text-muted-foreground text-xs">{t("orderGroupBalance")}</div>
          {total > 0 && balanceDue <= 0 && (
            <div className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
              <Check className="size-3" />{t("orderWorkspace.paidInFull")}
            </div>
          )}
        </div>
        <div className="text-xl font-semibold tabular-nums">{formatCurrency(balanceDue)}</div>
      </div>
      <div className="pt-2">{paymentMenu}</div>
    </div>
  );
}

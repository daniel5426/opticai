import { TerminalPaymentPanel } from "@/components/billing/TerminalPaymentPanel";
import React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { NotesCard } from "@/components/ui/notes-card";
import { CustomModal } from "@/components/ui/custom-modal";
import { LoadError } from "@/components/LoadError";
import { useRequestKey } from "@/hooks/shared/useRequestKey";
import { History, Loader2, Plus, Trash2 } from "lucide-react";
import { Billing, BillingPayment, OrderLineItem } from "@/lib/db/schema-interface";
import { BillingPaymentMenu } from "@/components/billing/BillingPaymentMenu";
import { editBillingLineTotal, editBillingSummary } from "@/lib/billing-summary";
import { applyBillingLinePrice, billingLineDisplayPrice, groupLineTotal, hasCode, maybeStored } from "@/lib/order-groups";
import { DiscountPicker } from "@/components/billing/DiscountPicker";
import { discountLine, type DiscountDefinition } from "@/lib/discounts";
import { CompactBillingView } from "@/components/billing/CompactBillingView";
import { BillingSheetSummary } from "@/components/billing/BillingSheetSummary";
import type { BillingLineField } from "@/components/billing/BillingLineItem";
import {
  createBillingPayment,
  deleteBillingPayment,
  getBillingById,
  getBillingPayments,
} from "@/lib/db/billing-db";
import { toast } from "sonner";
import {
  formatBillingAmount,
  getBillingBalance,
  getBillingPaymentStatus,
} from "@/lib/billing-payment-status";
import {
  emitBillingPaymentsChanged,
  onBillingPaymentsChanged,
  type BillingPaymentsChangedDetail,
} from "@/lib/billing-events";
import { useAppLocale } from "@/localization/use-app-locale";
import { useTranslation } from "react-i18next";
import { cn } from "@/utils/tailwind";

const roundToTwoDecimals = (value: number) => Math.round(value * 100) / 100;

const isFiniteNumber = (value: number | undefined | null): value is number =>
  typeof value === "number" && Number.isFinite(value);

const toSafeNumber = (value: number | undefined | null) =>
  isFiniteNumber(value) ? value : 0;

const MONEY_STEP = "0.01";
const PERCENT_STEP = "0.01";
const WHOLE_NUMBER_STEP = "1";

function getLocalDateInputValue() {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60_000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 10);
}

const parseNumberInput = (value: string) => {
  const numValue = parseFloat(value);
  return value === "" || !Number.isFinite(numValue)
    ? undefined
    : roundToTwoDecimals(numValue);
};

const formatNumberInputValue = (
  value: number | undefined | null,
  blankZero = false,
) =>
  !isFiniteNumber(value) || (blankZero && value === 0)
    ? ""
    : String(roundToTwoDecimals(value));

const formatPaymentDate = (value?: string | null) => {
  if (!value) return "";
  const [year, month, day] = value.split("T")[0].split("-");
  if (!year || !month || !day) return value;
  return `${day}/${month}/${year}`;
};

const isClientOrdersKey = (queryKey: readonly unknown[]) =>
  queryKey[0] === "client" && queryKey[2] === "orders";

const isClientOrdersContextKey = (queryKey: readonly unknown[]) =>
  queryKey[0] === "client" && queryKey[2] === "orders-context";

export interface BillingSheetControls {
  onItemChange: (id: number, field: BillingLineField, value: string) => void;
  onDeleteItem: (id: number) => void;
  formatCurrency: (value?: number | null, currency?: string) => string;
  formatNumber: (value?: number | null) => string;
  currencySymbol: string;
}

/** Billing as part of an order's own page: the page draws the items, and the invoice's totals follow them. */
export interface BillingSheet {
  items: (controls: BillingSheetControls) => React.ReactNode;
  aside: React.ReactNode;
  summary: boolean;
}

export interface BillingTabProps {
  sheet?: BillingSheet;
  discountClinicId?: number;
  compact?: boolean;
  compactDisabled?: boolean;
  onSaveBilling?: (billing?: Billing, items?: OrderLineItem[]) => Promise<boolean>;
  canPay?: boolean;
  terminalChargeDisabled?: boolean;
  onTerminalPaymentChange?: () => void;
  paymentAdapter?: { create: (payment: {amount: number; paid_at: string; kind: "payment"}, requestKey: string) => Promise<BillingPayment>; remove: (paymentId: number) => Promise<boolean> };
  billingFormData: Billing;
  setBillingFormData: React.Dispatch<React.SetStateAction<Billing>>;
  orderLineItems: OrderLineItem[];
  setOrderLineItems: React.Dispatch<React.SetStateAction<OrderLineItem[]>>;
  isEditing: boolean;
  handleDeleteOrderLineItem: (id: number) => void;
}

export function BillingTab({
  sheet,
  discountClinicId,
  compact = false,
  compactDisabled = false,
  onSaveBilling,
  canPay = true,
  paymentAdapter,
  terminalChargeDisabled,
  onTerminalPaymentChange,
  billingFormData,
  setBillingFormData,
  orderLineItems,
  setOrderLineItems,
  isEditing,
  handleDeleteOrderLineItem,
}: BillingTabProps) {
  const queryClient = useQueryClient();
  const { locale, direction } = useAppLocale();
  const { t } = useTranslation();
  const [discountPickerOpen, setDiscountPickerOpen] = React.useState(false);
  const billingCurrency = billingFormData.currency || "ILS";
  const formatCurrency = (value?: number | null, currency = billingCurrency) =>
    formatBillingAmount(value, currency, locale);
  const paymentStatus = getBillingPaymentStatus(
    billingFormData.total_after_discount,
    billingFormData.prepayment_amount,
  );
  const balanceDue = getBillingBalance(
    billingFormData.total_after_discount,
    billingFormData.prepayment_amount,
  );
  const [isPaymentHistoryOpen, setIsPaymentHistoryOpen] = React.useState(false);
  const [paymentHistory, setPaymentHistory] = React.useState<BillingPayment[]>([]);
  const [paymentHistoryLoading, setPaymentHistoryLoading] = React.useState(false);
  const [paymentHistoryFailed, setPaymentHistoryFailed] = React.useState(false);
  const [deletingPaymentIds, setDeletingPaymentIds] = React.useState<Record<number, boolean>>({});
  const [newPaymentAmount, setNewPaymentAmount] = React.useState("");
  const [newPaymentDate, setNewPaymentDate] = React.useState(getLocalDateInputValue);
  const [savingNewPayment, setSavingNewPayment] = React.useState(false);
  const [isPaymentDropdownOpen, setIsPaymentDropdownOpen] = React.useState(false);
  const paymentRefreshRequestRef = React.useRef(0);
  // Kept until the payment is confirmed, so adding it again after a lost reply never records a second one.
  const paymentKey = useRequestKey();
  React.useEffect(() => paymentKey.renew, [billingFormData.id, paymentKey.renew]);

  // While a group is being edited, its workspace keeps the draft's paid amount in sync.
  const draftOwnsPaidAmount = isEditing && Boolean(paymentAdapter);

  const refreshPaymentState = React.useCallback(async () => {
    const billingId = billingFormData.id;
    if (!billingId) {
      setPaymentHistory([]);
      return null;
    }
    const requestId = ++paymentRefreshRequestRef.current;
    setPaymentHistoryLoading(true);
    setPaymentHistoryFailed(false);
    try {
      const [payments, latestBilling] = await Promise.all([
        getBillingPayments(billingId),
        getBillingById(billingId),
      ]);
      if (requestId !== paymentRefreshRequestRef.current) return null;

      setPaymentHistory(payments);
      const prepaymentAmount =
        latestBilling?.prepayment_amount ?? billingFormData.prepayment_amount ?? 0;
      if (!draftOwnsPaidAmount) {
        setBillingFormData((prev) =>
          prev.id === billingId
            ? { ...prev, prepayment_amount: prepaymentAmount }
            : prev,
        );
      }
      return { payments, prepaymentAmount };
    } catch {
      if (requestId === paymentRefreshRequestRef.current) setPaymentHistoryFailed(true);
      return null;
    } finally {
      if (requestId === paymentRefreshRequestRef.current) {
        setPaymentHistoryLoading(false);
      }
    }
  }, [billingFormData.id, billingFormData.prepayment_amount, draftOwnsPaidAmount, setBillingFormData]);

  const openPaymentHistory = () => {
    setIsPaymentHistoryOpen(true);
    void refreshPaymentState();
  };

  const syncPaymentChangeToOrderCaches = React.useCallback(
    (detail: BillingPaymentsChangedDetail) => {
      queryClient.setQueriesData(
        {
          predicate: (query) => isClientOrdersKey(query.queryKey),
        },
        (current: unknown) => {
          if (!Array.isArray(current)) return current;

          return current.map((order) => {
            if (!order || typeof order !== "object") return order;
            const row = order as Record<string, unknown>;
            const rowId = Number(row.id);
            const isContact = Boolean(row.__contact);
            const matches =
              Number(row.billing_id) === detail.billingId ||
              (!isContact && detail.orderId === rowId) ||
              (isContact && detail.contactLensId === rowId);

            if (!matches) return order;

            return {
              ...row,
              billing_id: detail.billingId,
              billing_prepayment_amount: detail.prepaymentAmount,
            };
          });
        },
      );

      void queryClient.invalidateQueries({
        predicate: (query) =>
          isClientOrdersKey(query.queryKey) ||
          isClientOrdersContextKey(query.queryKey),
      });
    },
    [queryClient],
  );

  const notifyPaymentChange = React.useCallback(
    (detail: BillingPaymentsChangedDetail) => {
      syncPaymentChangeToOrderCaches(detail);
      emitBillingPaymentsChanged(detail);
    },
    [syncPaymentChangeToOrderCaches],
  );

  React.useEffect(() => {
    return onBillingPaymentsChanged((detail) => {
      if (!billingFormData.id || detail.billingId !== billingFormData.id) return;
      if (!draftOwnsPaidAmount) {
        setBillingFormData((prev) =>
          prev.id === detail.billingId
            ? { ...prev, prepayment_amount: detail.prepaymentAmount }
            : prev,
        );
      }
      if (detail.payments) {
        setPaymentHistory(detail.payments);
      } else if (isPaymentHistoryOpen) {
        void refreshPaymentState();
      }
    });
  }, [billingFormData.id, draftOwnsPaidAmount, isPaymentHistoryOpen, refreshPaymentState, setBillingFormData]);

  const handleAddPayment = async () => {
    const billingId = billingFormData.id;
    if (!billingId) {
      toast.error(t("orderGroupSaveBeforePayment"));
      return;
    }

    const amount = Number.parseFloat(newPaymentAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error(t("orderGroupPositivePayment"));
      return;
    }

    const payment = {
      amount: roundToTwoDecimals(amount),
      paid_at: newPaymentDate || getLocalDateInputValue(),
      kind: "payment" as const,
    };
    const known = paymentHistoryLoading || paymentHistoryFailed ? null : new Set(paymentHistory.map(item => item.id));
    const recorded = (refreshed: Awaited<ReturnType<typeof refreshPaymentState>>) => {
      paymentKey.renew();
      if (refreshed) {
        notifyPaymentChange({
          billingId,
          prepaymentAmount: refreshed.prepaymentAmount,
          payments: refreshed.payments,
          orderId: billingFormData.order_id,
          contactLensId: billingFormData.contact_lens_id,
        });
      }
      setNewPaymentAmount("");
      setNewPaymentDate(getLocalDateInputValue());
      toast.success(t("orderGroupPaymentSaved"));
    };
    setSavingNewPayment(true);
    try {
      if (paymentAdapter) await paymentAdapter.create(payment, paymentKey.current());
      else await createBillingPayment(billingId, payment, paymentKey.current());
      paymentKey.renew();
      recorded(await refreshPaymentState());
    } catch (error) {
      // Show what is stored before another attempt. A payment whose reply was lost may be there already.
      const refreshed = await refreshPaymentState();
      if (known && maybeStored(error) && refreshed?.payments.some(item => !known.has(item.id) && item.kind === payment.kind
        && Number(item.amount) === payment.amount && item.paid_at.slice(0, 10) === payment.paid_at)) return recorded(refreshed);
      const alreadyRecorded = hasCode(error, "request_key_reused");
      if (alreadyRecorded || hasCode(error, "payment_removed")) paymentKey.renew();
      toast.error(t(alreadyRecorded ? "orderGroupPaymentAlreadyRecorded" : maybeStored(error) ? "orderGroupPaymentUnknown" : "orderGroupPaymentError"));
    } finally {
      setSavingNewPayment(false);
    }
  };

  const handleDeletePayment = async (payment: BillingPayment) => {
    if (!billingFormData.id || !payment.id) return;
    setDeletingPaymentIds((prev) => ({ ...prev, [payment.id!]: true }));
    const billingId = billingFormData.id;
    const success = paymentAdapter ? await paymentAdapter.remove(payment.id) : await deleteBillingPayment(billingId, payment.id);
    if (!success) {
      toast.error(t("orderGroupPaymentDeleteError"));
      setDeletingPaymentIds((prev) => ({ ...prev, [payment.id!]: false }));
      return;
    }

    const refreshed = await refreshPaymentState();
    if (refreshed) {
      notifyPaymentChange({
        billingId,
        prepaymentAmount: refreshed.prepaymentAmount,
        payments: refreshed.payments,
        orderId: billingFormData.order_id,
        contactLensId: billingFormData.contact_lens_id,
      });
    }
    toast.success(t("orderGroupPaymentDeleted"));
    setDeletingPaymentIds((prev) => ({ ...prev, [payment.id!]: false }));
  };

  // In the group panel, opening it or removing a tab must preserve the invoice.
  React.useEffect(() => {
    if (!isEditing || compact) return;

    const sum = orderLineItems.reduce(
      (acc, item) => acc + toSafeNumber(item.line_total),
      0,
    );
    if (
      Math.abs(sum - toSafeNumber(billingFormData.total_before_discount)) > 0.01
    ) {
      setBillingFormData((prev) => {
        const next = { ...prev, total_before_discount: sum };
        // Recalculate after discount
        if (sum <= 0) {
          next.discount_amount = 0;
          next.discount_percent = 0;
          next.total_after_discount = 0;
        } else if (toSafeNumber(next.discount_percent) > 0) {
          const discountAmount = roundToTwoDecimals(
            (sum * toSafeNumber(next.discount_percent)) / 100,
          );
          next.discount_amount = discountAmount;
          next.total_after_discount = roundToTwoDecimals(sum - discountAmount);
        } else if (toSafeNumber(next.discount_amount) > 0) {
          next.total_after_discount = roundToTwoDecimals(
            sum - toSafeNumber(next.discount_amount),
          );
          const discountPercent =
            sum > 0 ? (toSafeNumber(next.discount_amount) / sum) * 100 : 0;
          next.discount_percent = roundToTwoDecimals(discountPercent);
        } else {
          next.discount_amount = 0;
          next.discount_percent = 0;
          next.total_after_discount = roundToTwoDecimals(sum);
        }
        return next;
      });
    }
  }, [orderLineItems, isEditing]);

  const handleBillingInputChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    const { name, value } = e.target;

    const numericFields = [
      "total_before_discount",
      "discount_amount",
      "discount_percent",
      "total_after_discount",
      "prepayment_amount",
      "installment_count",
    ];
    if (numericFields.includes(name)) {
      const parsedValue = parseNumberInput(value);
      setBillingFormData((prev) => {
        const inputValue =
          name === "discount_amount" || name === "discount_percent"
            ? (parsedValue ?? 0)
            : parsedValue;
        const newData = {
          ...prev,
          [name]: inputValue,
        };
        const totalBefore = toSafeNumber(newData.total_before_discount);
        const discountAmount = toSafeNumber(newData.discount_amount);
        const discountPercent = toSafeNumber(newData.discount_percent);

        if (name === "discount_amount") {
          if (discountAmount > 0 && totalBefore > 0) {
            const nextDiscountPercent = (discountAmount / totalBefore) * 100;
            newData.discount_percent = roundToTwoDecimals(nextDiscountPercent);
            newData.total_after_discount = roundToTwoDecimals(
              totalBefore - discountAmount,
            );
          } else {
            newData.discount_amount = 0;
            newData.discount_percent = 0;
            newData.total_after_discount = roundToTwoDecimals(totalBefore);
          }
        } else if (name === "discount_percent") {
          if (discountPercent > 0 && totalBefore > 0) {
            const nextDiscountAmount = roundToTwoDecimals(
              (totalBefore * discountPercent) / 100,
            );
            newData.discount_amount = nextDiscountAmount;
            newData.total_after_discount = roundToTwoDecimals(
              totalBefore - nextDiscountAmount,
            );
          } else {
            newData.discount_amount = 0;
            newData.discount_percent = 0;
            newData.total_after_discount = roundToTwoDecimals(totalBefore);
          }
        } else if (name === "total_before_discount") {
          const roundedTotalBefore = roundToTwoDecimals(totalBefore);
          if (discountPercent > 0) {
            const discountAmount = roundToTwoDecimals(
              (roundedTotalBefore * discountPercent) / 100,
            );
            newData.discount_amount = discountAmount;
            newData.total_after_discount = roundToTwoDecimals(
              roundedTotalBefore - discountAmount,
            );
          } else if (discountAmount > 0) {
            newData.total_after_discount = roundToTwoDecimals(
              roundedTotalBefore - discountAmount,
            );
            const discountPercent =
              roundedTotalBefore > 0
                ? (discountAmount / roundedTotalBefore) * 100
                : 0;
            newData.discount_percent = roundToTwoDecimals(discountPercent);
          } else {
            newData.discount_amount = 0;
            newData.discount_percent = 0;
            newData.total_after_discount = roundedTotalBefore;
          }
        }

        return newData;
      });
    } else {
      setBillingFormData((prev) => ({ ...prev, [name]: value }));
    }
  };

  const handleLineItemChange = (
    id: number,
    field: keyof OrderLineItem,
    value: string,
  ) => {
    // A minus sign alone is the start of an amount, not an empty one.
    if (value.trim() === "-" && field !== "description" && field !== "sku" && field !== "supplied_by") return;
    setOrderLineItems((prev) =>
      prev.map((item) => {
        if (item.id === id) {
          if (field === "line_total") {
            return editBillingLineTotal(item, parseNumberInput(value) ?? 0);
          }
          if (field === "price" && item.source_slot === "lens_both") {
            return applyBillingLinePrice(item, parseNumberInput(value) ?? 0);
          }
          const updatedItem = { ...item, manually_edited: true };
          const numericFields = ["price", "quantity", "discount", "discount_percent"];
          if (numericFields.includes(field)) {
            // A cleared amount is saved as zero; left out, the stored one would come back.
            (updatedItem as any)[field] = parseNumberInput(value) ?? (field === "discount_percent" ? null : 0);
          } else if (field === "supplied") {
            (updatedItem as any)[field] = value === "true";
          } else {
            (updatedItem as any)[field] = value;
          }

          if (
            field === "price" ||
            field === "quantity" ||
            field === "discount" || field === "discount_percent"
          ) {
            const price = toSafeNumber(updatedItem.price);
            const quantity = toSafeNumber(updatedItem.quantity);
            if (field === "discount") updatedItem.discount_percent = null;
            if (updatedItem.discount_percent) {
              updatedItem.discount_percent = Math.min(100, Math.max(0, updatedItem.discount_percent));
              // A negative price is money off by itself; no percentage applies to it.
              updatedItem.discount = Math.max(0, roundToTwoDecimals(price * quantity * updatedItem.discount_percent / 100));
            } else if (field === "discount_percent") updatedItem.discount = 0;
            const discount = toSafeNumber(updatedItem.discount);
            updatedItem.line_total = roundToTwoDecimals(
              compact ? groupLineTotal(price, quantity, discount) : price * quantity - discount,
            );
          }

          return updatedItem;
        }
        return item;
      }),
    );
  };

  const addNewLineItem = () => {
    const tempId = -(
      Math.max(0, ...orderLineItems.map((item) => Math.abs(item.id || 0))) + 1
    );
    const itemToAdd: OrderLineItem = {
      id: tempId,
      billings_id: billingFormData.id || 0,
      description: "",
      sku: "",
      price: 0,
      quantity: 1,
      discount: 0,
      supplied_by: "",
      supplied: false,
      line_total: 0,
    };

    setOrderLineItems((prev) => {
      const newItems = [...prev, itemToAdd];
      return newItems;
    });
  };

  const [addingDiscount, setAddingDiscount] = React.useState(false);
  const addDiscount = async (definition: DiscountDefinition) => {
    if (!isEditing || compactDisabled || addingDiscount) return;
    const added = discountLine(definition, billingFormData, orderLineItems);
    const items = [...orderLineItems, added];
    setAddingDiscount(true);
    setOrderLineItems(items);
    setDiscountPickerOpen(false);
    const restorePicker = () => {
      setOrderLineItems(current => current.filter(item => item.id !== added.id));
      setDiscountPickerOpen(true);
    };
    try {
      if (onSaveBilling && !await onSaveBilling(undefined, items)) restorePicker();
    } catch {
      restorePicker();
      toast.error(t("orderGroupSaveError"));
    } finally { setAddingDiscount(false); }
  };

  const deleteLineItem = (id: number) => {
    handleDeleteOrderLineItem(id);
  };

  const openPaymentMenu = (open: boolean) => {
    setIsPaymentDropdownOpen(open);
    if (!open) return;
    setNewPaymentAmount("");
    setNewPaymentDate((prev) => prev || getLocalDateInputValue());
    void refreshPaymentState();
  };

  const paymentMenu = (
    <BillingPaymentMenu
      direction={direction}
      open={isPaymentDropdownOpen}
      onOpenChange={openPaymentMenu}
      saving={savingNewPayment}
      disabled={!billingFormData.id || !canPay}
      amount={newPaymentAmount}
      onAmountChange={setNewPaymentAmount}
      date={newPaymentDate}
      onDateChange={setNewPaymentDate}
      onSubmit={() => void handleAddPayment()}
      paidSummary={`${formatCurrency(billingFormData.prepayment_amount)} / ${formatCurrency(billingFormData.total_after_discount)}`}
      balance={formatCurrency(balanceDue)}
      recentPayments={paymentHistory}
      formatCurrency={formatCurrency}
      formatDate={formatPaymentDate}
      status={paymentHistoryFailed ? <LoadError message={t("orderGroupPaymentHistoryError")} onRetry={() => void refreshPaymentState()} /> : undefined}
      terminal={isPaymentDropdownOpen && billingFormData.id && billingCurrency === "ILS" ? <TerminalPaymentPanel
        key={billingFormData.id} billingId={billingFormData.id} amount={newPaymentAmount}
        chargeDisabled={!canPay || terminalChargeDisabled || savingNewPayment} formatCurrency={formatCurrency}
        onPaymentChange={() => {
          onTerminalPaymentChange?.();
          void refreshPaymentState();
        }}
      /> : null}
    />
  );

  const paymentHistoryModal = (
      <CustomModal
        isOpen={isPaymentHistoryOpen}
        onClose={() => setIsPaymentHistoryOpen(false)}
        title={t("orderGroupPaymentHistory")} direction={direction}
        width="max-w-xl"
      >
        {paymentHistoryLoading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : paymentHistoryFailed ? (
          <LoadError message={t("orderGroupPaymentHistoryError")} onRetry={() => void refreshPaymentState()} />
        ) : paymentHistory.length > 0 ? (
          <div className="overflow-hidden rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted/40">
                <tr>
                  <th className="px-3 py-2 text-right font-medium">{t("orderGroupDate")}</th>
                  <th className="px-3 py-2 text-right font-medium">{t("orderGroupAmount")}</th>
                  <th className="px-3 py-2 text-right font-medium">{t("orderGroupType")}</th>
                  <th className="w-10 px-2 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {paymentHistory.map((payment) => (
                  <tr key={payment.id} className="border-t">
                    <td className="px-3 py-2">{formatPaymentDate(payment.paid_at)}</td>
                    <td className="px-3 py-2 tabular-nums">
                      {formatCurrency(payment.amount, payment.currency)}
                    </td>
                    <td className="px-3 py-2">
                      {payment.kind === "adjustment" ? t("orderGroupAdjustment") : t("orderGroupPayment")}
                    </td>
                    <td className="px-2 py-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0 text-destructive hover:text-destructive"
                        onClick={() => handleDeletePayment(payment)}
                        disabled={payment.id ? deletingPaymentIds[payment.id] : true}
                        aria-label={t("orderGroupDeletePayment")}
                      >
                        {payment.id && deletingPaymentIds[payment.id] ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Trash2 className="h-4 w-4" />
                        )}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="py-8 text-center text-sm text-muted-foreground">
            {t("orderGroupNoPayments")}
          </div>
        )}
      </CustomModal>
  );

  if (sheet) {
    const currencySymbol = new Intl.NumberFormat("en", { style: "currency", currency: billingCurrency, currencyDisplay: "narrowSymbol" })
      .formatToParts(0).find((part) => part.type === "currency")?.value || billingCurrency;
    const formatNumber = (value?: number | null) => formatNumberInputValue(value, true);
    return (
      <>
        {sheet.items({ onItemChange: handleLineItemChange, onDeleteItem: deleteLineItem, formatCurrency, formatNumber, currencySymbol })}
        <fieldset disabled={compactDisabled} className={cn("grid min-w-0 gap-6 px-4 py-4", sheet.summary && "md:grid-cols-2")}>
          <div className="min-w-0">
            {sheet.aside}
          </div>
          {sheet.summary && (
            <BillingSheetSummary
              billing={billingFormData}
              balanceDue={balanceDue}
              editing={isEditing}
              currencySymbol={currencySymbol}
              formatCurrency={formatCurrency}
              formatNumber={formatNumber}
              onChange={(field, value) => setBillingFormData((previous) => editBillingSummary(previous, orderLineItems, field, value, "").billing)}
              onOpenHistory={openPaymentHistory}
              paymentMenu={paymentMenu}
            />
          )}
        </fieldset>
        {paymentHistoryModal}
      </>
    );
  }

  if (compact) {
    return (
      <div
        data-group-billing
        className="flex min-h-0 flex-1 flex-col"
        style={{ scrollbarWidth: "none", msOverflowStyle: "none" }}
      >
        <CompactBillingView
          disabled={compactDisabled || addingDiscount}
          items={orderLineItems}
          billing={billingFormData}
          isEditing={isEditing}
          balanceDue={balanceDue}
          formatCurrency={formatCurrency}
          formatNumber={(value) => formatNumberInputValue(value, true)}
          onAddItem={addNewLineItem}
          onAddDiscount={discountClinicId ? () => setDiscountPickerOpen(true) : undefined}
          onItemChange={handleLineItemChange}
          onDeleteItem={async id => {
            if (onSaveBilling) return onSaveBilling(undefined, orderLineItems.filter(item => item.id !== id));
            deleteLineItem(id);
            return true;
          }}
          onSave={onSaveBilling}
          onSummarySave={async (field, value) => {
            const next = editBillingSummary(billingFormData, orderLineItems, field, value, t("orderWorkspace.billingAdjustment"));
            if (onSaveBilling && !await onSaveBilling(next.billing, next.items)) return false;
            if (!onSaveBilling) { setBillingFormData(next.billing); setOrderLineItems(next.items); }
            return true;
          }}
          onOpenHistory={openPaymentHistory}
          paymentMenu={paymentMenu}
        />
        <DiscountPicker open={discountPickerOpen} onClose={() => setDiscountPickerOpen(false)} clinicId={discountClinicId} currency={billingCurrency} onSelect={addDiscount} disabled={compactDisabled || addingDiscount || !isEditing} />
        {paymentHistoryModal}
      </div>
    );
  }

  return (
    <div
      className="pt-4 pb-10"
      style={{ scrollbarWidth: "none", msOverflowStyle: "none" }}
    >
      <Card className="shadow-md">
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">{t("orderGroupBillingItems")}</CardTitle>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              addNewLineItem();
            }}
            disabled={!isEditing}
            className="h-8"
          >
            <Plus className="ml-1 h-4 w-4" />
            {t("orderGroupAddItem")}
          </Button>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-md border-x border-t">
            <table className="w-full table-fixed rounded-md">
              <colgroup>
                <col style={{ width: "32%" }} />
                <col style={{ width: "10%" }} />
                <col style={{ width: "10%" }} />
                <col style={{ width: "8%" }} />
                <col style={{ width: "10%" }} />
                <col style={{ width: "8%" }} />
                <col style={{ width: "22%" }} />
              </colgroup>
              <thead>
                <tr className="border-b">
                  <th className="p-2 text-right text-sm font-medium">{t("orderGroupDescription")}</th>
                  <th className="p-2 text-right text-sm font-medium">{t("orderGroupSku")}</th>
                  <th className="p-2 text-right text-sm font-medium">{t("orderGroupPrice")}</th>
                  <th className="p-2 text-right text-sm font-medium">{t("orderGroupQuantity")}</th>
                  <th className="p-2 text-right text-sm font-medium">{t("orderGroupDiscount")}</th>
                  <th className="p-2 text-right text-sm font-medium">{t("orderGroupSupplied")}</th>
                  <th className="p-2 text-right text-sm font-medium">{t("orderGroupTotal")}</th>
                </tr>
              </thead>
              <tbody>
                {orderLineItems.map((item) => (
                  <tr key={item.id} className="rounded-md border-b">
                    <td className="p-2">
                      {isEditing ? (
                        <Input
                          value={item.description || ""}
                          onChange={(e) =>
                            handleLineItemChange(
                              item.id!,
                              "description",
                              e.target.value,
                            )
                          }
                          className="h-8 w-full text-xs"
                        />
                      ) : (
                        <span className="block w-full truncate text-sm">
                          {item.description}
                        </span>
                      )}
                    </td>
                    <td className="p-2">
                      {isEditing ? (
                        <Input
                          value={item.sku || ""}
                          onChange={(e) =>
                            handleLineItemChange(
                              item.id!,
                              "sku",
                              e.target.value,
                            )
                          }
                          className="h-8 w-full text-xs"
                        />
                      ) : (
                        <span className="block w-full truncate text-sm">
                          {item.sku}
                        </span>
                      )}
                    </td>
                    <td className="p-2">
                      {isEditing ? (
                        <Input
                          type="number"
                          step={MONEY_STEP}
                          value={formatNumberInputValue(billingLineDisplayPrice(item), true)}
                          onChange={(e) =>
                            handleLineItemChange(
                              item.id!,
                              "price",
                              e.target.value,
                            )
                          }
                          className="h-8 w-full text-xs"
                        />
                      ) : (
                        <span className="block w-full truncate text-sm">
                          {formatCurrency(billingLineDisplayPrice(item), item.currency)}
                        </span>
                      )}
                    </td>
                    <td className="p-2">
                      {isEditing ? (
                        <Input
                          type="number"
                          step={WHOLE_NUMBER_STEP}
                          value={formatNumberInputValue(item.quantity, true)}
                          onChange={(e) =>
                            handleLineItemChange(
                              item.id!,
                              "quantity",
                              e.target.value,
                            )
                          }
                          className="h-8 w-full text-xs"
                        />
                      ) : (
                        <span className="block w-full truncate text-sm">
                          {item.quantity}
                        </span>
                      )}
                    </td>
                    <td className="p-2">
                      {isEditing ? (
                        <Input
                          type="number"
                          step={MONEY_STEP}
                          value={formatNumberInputValue(item.discount, true)}
                          onChange={(e) =>
                            handleLineItemChange(
                              item.id!,
                              "discount",
                              e.target.value,
                            )
                          }
                          className="h-8 w-full text-xs"
                        />
                      ) : (
                        <span className="block w-full truncate text-sm">
                          {formatCurrency(item.discount, item.currency)}
                        </span>
                      )}
                    </td>
                    <td className="p-2">
                      {isEditing ? (
                        <Select
                          value={item.supplied ? "true" : "false"}
                          onValueChange={(value) =>
                            handleLineItemChange(item.id!, "supplied", value)
                          }
                        >
                          <SelectTrigger className="h-8 w-full text-xs">
                            <SelectValue placeholder={t("orderGroupChoose")} />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="true" className="text-sm">
                              {t("orderGroupYes")}
                            </SelectItem>
                            <SelectItem value="false" className="text-sm">
                              {t("orderGroupNo")}
                            </SelectItem>
                          </SelectContent>
                        </Select>
                      ) : (
                        <span className="block w-full truncate text-sm">
                          {item.supplied ? t("orderGroupYes") : t("orderGroupNo")}
                        </span>
                      )}
                    </td>
                    <td className="p-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="block min-w-0 flex-1 truncate text-sm">
                          {isFiniteNumber(item.line_total)
                            ? formatCurrency(item.line_total, item.currency)
                            : ""}
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => deleteLineItem(item.id!)}
                          disabled={!isEditing}
                          className="h-6 w-6 shrink-0 p-0"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <div className="mt-4 grid grid-cols-3 gap-4 md:grid-cols-3">
        <Card className="col-span-1 h-full py-5 shadow-md">
          <CardContent>
            <div className="grid grid-cols-2 items-end gap-3 md:grid-cols-3">
              <div>
                <Label className="text-sm">{t("orderGroupInstallments")}</Label>
                <div className="mt-1.5">
                  <Input
                    name="installment_count"
                    type="number"
                    step={WHOLE_NUMBER_STEP}
                    value={formatNumberInputValue(
                      billingFormData.installment_count,
                      true,
                    )}
                    onChange={handleBillingInputChange}
                    disabled={!isEditing}
                    placeholder="1"
                  />
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between">
                  <Label className="text-sm">{t("orderGroupPaid")}</Label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 w-7 p-0"
                    onClick={openPaymentHistory}
                    aria-label={t("orderGroupPaymentHistory")}
                  >
                    <History className="h-4 w-4" />
                  </Button>
                </div>
                <div className="mt-1.5">
                  <Input
                    name="prepayment_amount"
                    type="number"
                    step={MONEY_STEP}
                    value={formatNumberInputValue(
                      billingFormData.prepayment_amount,
                      true,
                    )}
                    onChange={handleBillingInputChange}
                    disabled={!isEditing}
                    placeholder="0.00"
                  />
                </div>
              </div>
              <div>
                <Label className="text-sm">{t("orderGroupBeforeDiscount")}</Label>
                <div className="mt-1.5">
                  <Input
                    name="total_before_discount"
                    type="number"
                    step={MONEY_STEP}
                    value={formatNumberInputValue(
                      billingFormData.total_before_discount,
                      true,
                    )}
                    onChange={handleBillingInputChange}
                    disabled
                    placeholder="0.00"
                  />
                </div>
              </div>
              <div>
                <Label className="text-sm">{t("discount")}</Label>
                <Input
                  name="discount_amount"
                  type="number"
                  step={MONEY_STEP}
                  value={formatNumberInputValue(
                    billingFormData.discount_amount ?? 0,
                    true,
                  )}
                  onChange={handleBillingInputChange}
                  disabled={!isEditing}
                  className="flex-1"
                  placeholder="0.00"
                />
              </div>
              <div>
                <Label className="text-sm">{t("orderGroupDiscountPercent")}</Label>
                <Input
                  name="discount_percent"
                  type="number"
                  step={PERCENT_STEP}
                  value={formatNumberInputValue(
                    billingFormData.discount_percent ?? 0,
                    true,
                  )}
                  onChange={handleBillingInputChange}
                  disabled={!isEditing}
                  className="flex-1"
                  placeholder="0%"
                />
              </div>

              <div>
                <Label className="text-sm">{t("orderGroupAfterDiscount")}</Label>
                <div className="mt-1.5">
                  <Input
                    name="total_after_discount"
                    type="number"
                    step={MONEY_STEP}
                    value={formatNumberInputValue(
                      billingFormData.total_after_discount,
                      true,
                    )}
                    onChange={handleBillingInputChange}
                    disabled
                    placeholder="0.00"
                  />
                </div>
              </div>
              <div className="md:col-span-3">
                <div>
                  {paymentMenu}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
        <div className="col-span-2 h-full">
          <NotesCard
            height="full"
            title={t("orderGroupNotes")}
            value={billingFormData.notes || ""}
            onChange={(value) =>
              setBillingFormData((prev) => ({ ...prev, notes: value }))
            }
            disabled={!isEditing}
            placeholder={t("orderGroupNotesPlaceholder")}
          />
        </div>
      </div>

      {paymentHistoryModal}
    </div>
  );
}

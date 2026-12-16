import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { BillingTab, type BillingTabProps } from "@/components/BillingTab";
import { OrderField, OrderSection, OrderSheet } from "@/components/orders/layout/OrderSheet";
import { OrderSheetSkeleton } from "@/components/orders/OrderSheetSkeleton";
import { DateInput } from "@/components/ui/date";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { apiClient } from "@/lib/api-client";
import type { CatalogVariant, InventorySelection } from "@/lib/inventory";
import type { EntryWorkspace, GroupEntry, GroupLineItem } from "@/lib/order-groups";
import { ORDER_STATUS_LABEL_KEYS, type OrderStatusValue } from "@/lib/order-status";
import { addCatalogProduct, addFreeProduct, PRODUCTS_ORDER_STATUSES, PRODUCTS_ORDER_TYPE, productSelections } from "@/lib/products-order";
import { useAppLocale } from "@/localization/use-app-locale";
import { ProductPicker } from "./ProductPicker";
import { ProductsTable } from "./ProductsTable";

type Details = { order_status?: string; notes?: string; [key: string]: unknown };
const orderFields = (record: Record<string, any>) => {
  const { order_data: _data, ...fields } = record;
  return { ...fields, type: PRODUCTS_ORDER_TYPE } as Record<string, any>;
};
const isHeld = (selection: InventorySelection) => selection.lifecycle_state !== "released" && selection.lifecycle_state !== "detached";

const reserved = (selection: InventorySelection) => selection.lifecycle_state === "reserved" ? selection.quantity : 0;
/** A saved allocation comes back without its product: keep the one picked here, less what is now reserved. */
function keepVariant(saved: InventorySelection, previous?: InventorySelection): InventorySelection {
  const { variant } = previous || {};
  if (!variant?.balance) return { ...saved, variant };
  return { ...saved, variant: { ...variant, balance: { ...variant.balance,
    available: variant.balance.available + reserved(previous!) - reserved(saved) } } };
}

interface ProductsOrderEntryProps {
  workspace: EntryWorkspace;
  clinicId?: number;
  /** The group holds only this order, so the order's page also shows the whole invoice. */
  sole: boolean;
  billing: Omit<BillingTabProps, "compact" | "sheet" | "isEditing">;
}

/** An order of products only. The group workspace saves, prints and guards it like any other order. */
export function ProductsOrderEntry({ workspace, clinicId, sole, billing }: ProductsOrderEntryProps) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const { key, editing, register, onChange } = workspace;
  const orderId: number | undefined = workspace.record.id;
  const [fields, setFields] = useState(() => orderFields(workspace.record));
  const [details, setDetails] = useState<Details>(() => workspace.record.order_data?.details || {});
  const [selections, setSelections] = useState<InventorySelection[]>([]);
  const [load, setLoad] = useState<"loading" | "ready" | "failed">(orderId ? "loading" : "ready");
  const [saves, setSaves] = useState(0);
  const [focusSlot, setFocusSlot] = useState<string>();
  const lines = billing.orderLineItems as GroupLineItem[];
  const state = useRef({ workspace, fields, details, selections, lines });
  state.current = { workspace, fields, details, selections, lines };

  useEffect(() => {
    // An order saved from this page already has its products' stock.
    if (!orderId || load !== "loading") return;
    let cancelled = false;
    void apiClient.getOrderInventoryAllocations("regular", orderId).catch(() => null).then(response => {
      if (cancelled) return;
      if (!response?.data) { setLoad("failed"); toast.error(t("productsOrder.loadError")); return; }
      setSelections((response.data.items as InventorySelection[]).filter(isHeld));
      setLoad("ready");
    });
    return () => { cancelled = true; };
  }, [orderId, load]);

  useEffect(() => {
    register(key, {
      ready: load === "ready",
      serialize: (): GroupEntry => {
        const { workspace, fields, details, selections, lines } = state.current;
        return {
          client_key: key, position: 0, kind: "regular",
          order: { ...workspace.record, ...fields, client_id: workspace.client.id, order_data: { ...workspace.record.order_data, details } },
          inventory_selections: productSelections(lines, selections, key),
        };
      },
      applySaved: entry => {
        setFields(orderFields(entry.order));
        setDetails(entry.order.order_data?.details || {});
        if (entry.inventory_selections) setSelections(previous => entry.inventory_selections!.filter(isHeld)
          .map(saved => keepVariant(saved, previous.find(item => item.component === saved.component))));
        setSaves(count => count + 1);
      },
      setMetadata: patch => setFields(previous => ({ ...previous, ...patch })),
    });
    return () => register(key, null);
  }, [key, register, load]);

  const snapshot = JSON.stringify({ formData: fields, details,
    sources: selections.map(item => `${item.component}:${item.fulfillment_source}`).sort() });
  // Saving clears the workspace's copy, so report again even when nothing changed.
  useEffect(() => { if (load === "ready") onChange(key, snapshot); }, [key, onChange, load, snapshot, saves]);

  // Saving closes the fields for a moment; the last typed product must not take the focus again.
  useEffect(() => { if (!editing) setFocusSlot(undefined); }, [editing]);

  const pick = (variant: CatalogVariant) => {
    const current = state.current;
    const currency = billing.billingFormData.currency || "ILS";
    // The first product sets the currency of a new order.
    if (variant.currency !== currency) {
      if (billing.billingFormData.id || current.lines.length) { toast.error(t("cannotMixCurrencies")); return; }
      billing.setBillingFormData(previous => ({ ...previous, currency: variant.currency }));
    }
    const next = addCatalogProduct(current.lines, current.selections, key, variant);
    // Keep up with a scanner that adds several products between two renders.
    state.current = { ...current, ...next };
    setSelections(next.selections);
    billing.setOrderLineItems(next.lines);
  };
  const addFree = (description: string) => {
    const next = addFreeProduct(state.current.lines, key, description, billing.billingFormData.currency || "ILS");
    setFocusSlot(next[next.length - 1].source_slot || undefined);
    billing.setOrderLineItems(next);
  };

  if (load === "loading") return <OrderSheetSkeleton />;
  if (load === "failed") return (
    <div role="alert" className="flex flex-col items-center gap-3 py-16 text-sm">
      {t("productsOrder.loadError")}
      <button type="button" className="text-primary underline underline-offset-2" onClick={() => setLoad("loading")}>{t("orderGroupReload")}</button>
    </div>
  );

  const items = sole ? lines : lines.filter(item => item.source_client_key === key);
  const status = details.order_status || "";
  const statuses: string[] = [...PRODUCTS_ORDER_STATUSES];
  if (status && !statuses.includes(status)) statuses.unshift(status);

  return (
    <OrderSheet dir={direction}>
      <div className="grid grid-cols-2 gap-3 px-4 py-3 sm:max-w-md">
        <OrderField label={t("orderGroupDate")}>
          <DateInput name="order_date" aria-label={t("orderGroupDate")} value={fields.order_date} disabled={!editing}
            onChange={event => setFields(previous => ({ ...previous, order_date: event.target.value }))} />
        </OrderField>
        <OrderField label={t("orderGroupStatus")}>
          <Select dir={direction} disabled={!editing} value={status} onValueChange={order_status => setDetails(previous => ({ ...previous, order_status }))}>
            <SelectTrigger aria-label={t("orderGroupStatus")}><SelectValue placeholder="" /></SelectTrigger>
            <SelectContent>
              {statuses.map(value => <SelectItem key={value} value={value}>
                {ORDER_STATUS_LABEL_KEYS[value as OrderStatusValue] ? t(ORDER_STATUS_LABEL_KEYS[value as OrderStatusValue]) : value}
              </SelectItem>)}
            </SelectContent>
          </Select>
        </OrderField>
      </div>
      <BillingTab {...billing} compact isEditing={editing} sheet={{
        summary: sole,
        items: controls => (
          <OrderSection title={t("productsOrder.title")}>
            {editing && <div className="mb-3"><ProductPicker clinicId={clinicId} autoFocus={!orderId && !items.length} onPick={pick} onAddFree={addFree} /></div>}
            <ProductsTable items={items} selections={selections} editing={editing} focusSlot={focusSlot} controls={controls}
              onOrderFromSupplier={component => setSelections(previous => previous.map(item => item.component === component ? { ...item, fulfillment_source: "supplier_ordered" } : item))} />
          </OrderSection>
        ),
        aside: (
          <OrderField label={t("orderGroupNotes")}>
            <Textarea dir={direction} aria-label={t("orderGroupNotes")} rows={4} value={details.notes || ""} disabled={!editing}
              className="resize-y disabled:cursor-default disabled:opacity-100"
              onChange={event => setDetails(previous => ({ ...previous, notes: event.target.value }))} />
          </OrderField>
        ),
      }} />
    </OrderSheet>
  );
}

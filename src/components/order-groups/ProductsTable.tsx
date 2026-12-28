import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { OrderSegmented } from "@/components/orders/layout/OrderSheet";
import type { BillingSheetControls } from "@/components/BillingTab";
import type { InventorySelection } from "@/lib/inventory";
import type { GroupLineItem } from "@/lib/order-groups";
import { isDiscountLine } from "@/lib/discounts";
import { useAppLocale } from "@/localization/use-app-locale";
import { cn } from "@/utils/tailwind";

// One row per product where the sheet is wide; on a phone each product is a small card.
const columns = "@2xl/products:grid-cols-[minmax(0,1fr)_5rem_6.5rem_10.5rem_6.5rem_2rem]";

interface ProductRowProps {
  item: GroupLineItem;
  selection?: InventorySelection;
  editing: boolean;
  autoFocusPrice: boolean;
  controls: BillingSheetControls;
  onOrderFromSupplier: () => void;
}

function ProductRow({ item, selection, editing, autoFocusPrice, controls, onOrderFromSupplier }: ProductRowProps) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const { formatCurrency, formatNumber, onItemChange } = controls;
  const id = item.id!;
  const [mode, setMode] = useState(item.discount_percent ? "percent" : "amount");
  // A discount added to the list has no price or quantity of its own.
  const discountOnly = isDiscountLine(item) && !item.source_slot;
  const delivered = selection?.lifecycle_state === "consumed";
  const balance = selection?.variant?.balance;
  // What this order already holds is free for it to use.
  const inStock = balance && balance.available + (selection.lifecycle_state === "reserved" ? selection.quantity : 0);
  const short = editing && !delivered && selection?.fulfillment_source === "inventory" && inStock != null && (item.quantity || 0) > inStock;
  const gross = (Number(item.price) || 0) * (Number(item.quantity) || 0);
  const percent = item.discount_percent ?? (gross ? Math.round((Number(item.discount) || 0) / gross * 10000) / 100 : 0);
  const changeMode = (next: string) => {
    setMode(next);
    if (next === "amount") onItemChange(id, "discount", String(item.discount || 0));
    else onItemChange(id, "discount_percent", String(Math.min(100, percent)));
  };

  const cell = (label: string, children: React.ReactNode, className?: string) => (
    <div className={cn("min-w-0", className)}>
      <div className="text-muted-foreground mb-1 text-xs @2xl/products:hidden">{label}</div>
      {children}
    </div>
  );
  const text = (value: React.ReactNode, className?: string) =>
    <div className={cn("flex h-9 items-center text-sm tabular-nums @2xl/products:justify-center", className)}>{value}</div>;
  const number = (field: "quantity" | "price" | "discount" | "discount_percent", label: string, value: number | null | undefined, rest?: React.ComponentProps<typeof Input>) => (
    <Input type="number" min="0" step={field === "quantity" ? "1" : "0.01"} dir="ltr" aria-label={label}
      value={formatNumber(value)} onChange={event => onItemChange(id, field, event.target.value)}
      onFocus={event => event.target.select()} className="text-center tabular-nums" {...rest} />
  );

  return (
    <li className={cn("grid grid-cols-3 items-start gap-x-3 gap-y-2 py-3 @2xl/products:gap-y-0 @2xl/products:py-2", columns)}>
      <div className="col-span-3 flex min-w-0 items-start gap-1 @2xl/products:col-span-1">
        <div className="min-w-0 flex-1">
          {editing
            ? <Input dir={direction} aria-label={t("orderGroupDescription")} value={item.description || ""}
                onChange={event => onItemChange(id, "description", event.target.value)} />
            : <div className="flex min-h-9 items-center text-sm font-medium break-words">{item.description}</div>}
          {(selection || short) && (
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              {selection && <Badge variant={selection.fulfillment_source === "inventory" ? "outline" : "secondary"} className="font-normal">
                {t(delivered ? "productsOrder.delivered" : selection.fulfillment_source === "inventory" ? "productsOrder.fromStock" : "productsOrder.supplierOrder")}
              </Badge>}
              {item.sku && <bdi dir="ltr" className="text-muted-foreground">{item.sku}</bdi>}
              {short && <span role="alert" className="text-destructive">
                {t("productsOrder.short", { count: inStock })} · <button type="button" className="underline underline-offset-2" onClick={onOrderFromSupplier}>{t("productsOrder.orderFromSupplier")}</button>
              </span>}
            </div>
          )}
        </div>
        {editing && !delivered && <RemoveButton className="@2xl/products:hidden" onClick={() => controls.onDeleteItem(id)} />}
      </div>
      {discountOnly ? <div className="hidden @2xl/products:col-span-2 @2xl/products:block" /> : <>
        {cell(t("orderGroupQuantity"), editing
          ? number("quantity", t("orderGroupQuantity"), item.quantity, { min: 1, disabled: delivered })
          : text(item.quantity ?? 1))}
        {cell(t("orderGroupPrice"), editing
          ? number("price", t("orderGroupPrice"), item.price, { autoFocus: autoFocusPrice })
          : text(formatCurrency(item.price, item.currency)))}
      </>}
      {cell(t("orderGroupDiscount"), editing
        ? <div className="flex items-center gap-1">
            <div className="min-w-0 flex-1">{!discountOnly && mode === "percent"
              ? number("discount_percent", t("orderWorkspace.discountPercent"), percent, { max: 100 })
              : number("discount", t("orderGroupDiscount"), item.discount)}</div>
            {!discountOnly && <OrderSegmented dir={direction} size="field" className="w-auto shrink-0 [&_button]:px-2" value={mode}
              ariaLabel={t("orderWorkspace.discountMode")} onValueChange={changeMode}
              options={[{ value: "amount", label: controls.currencySymbol }, { value: "percent", label: "%" }]} />}
          </div>
        : text(Number(item.discount) ? <>{formatCurrency(item.discount, item.currency)}{item.discount_percent ? <span className="text-muted-foreground ms-1 text-xs">(<bdi dir="ltr">{item.discount_percent}%</bdi>)</span> : null}</> : "—"),
        cn("order-last col-span-2 @2xl/products:order-none @2xl/products:col-span-1", discountOnly && "order-none"))}
      {cell(t("orderGroupTotal"), text(<span className="font-medium">{formatCurrency(item.line_total, item.currency)}</span>))}
      <div className="hidden h-9 items-center justify-center @2xl/products:flex">
        {editing && !delivered && <RemoveButton onClick={() => controls.onDeleteItem(id)} />}
      </div>
    </li>
  );
}

function RemoveButton({ onClick, className }: { onClick: () => void; className?: string }) {
  const { t } = useTranslation();
  return (
    <Button type="button" variant="ghost" size="icon" className={cn("text-muted-foreground hover:text-destructive size-8 shrink-0", className)}
      aria-label={t("productsOrder.remove")} title={t("productsOrder.remove")} onClick={onClick}>
      <Trash2 className="size-4" />
    </Button>
  );
}

interface ProductsTableProps {
  items: GroupLineItem[];
  selections: InventorySelection[];
  editing: boolean;
  /** The line that was just typed by hand, which still needs a price. */
  focusSlot?: string;
  controls: BillingSheetControls;
  onOrderFromSupplier: (component: string) => void;
}

export function ProductsTable({ items, selections, editing, focusSlot, controls, onOrderFromSupplier }: ProductsTableProps) {
  const { t } = useTranslation();
  if (!items.length) return (
    <div className="text-muted-foreground rounded-lg border border-dashed px-4 py-8 text-center text-sm">
      {t(editing ? "productsOrder.hint" : "productsOrder.none")}
    </div>
  );
  return (
    <div className="@container/products">
      <div aria-hidden="true" className={cn("text-muted-foreground hidden gap-x-3 border-b pb-2 text-center text-xs @2xl/products:grid", columns)}>
        <span className="text-start">{t("orderGroupDescription")}</span>
        <span>{t("orderGroupQuantity")}</span><span>{t("orderGroupPrice")}</span>
        <span>{t("orderGroupDiscount")}</span><span>{t("orderGroupTotal")}</span><span />
      </div>
      <ul className="divide-y">
        {items.map(item => (
          <ProductRow key={item.source_slot || item.id} item={item} editing={editing} controls={controls}
            selection={selections.find(selection => selection.component === item.source_slot)}
            autoFocusPrice={Boolean(focusSlot) && item.source_slot === focusSlot}
            onOrderFromSupplier={() => onOrderFromSupplier(item.source_slot!)} />
        ))}
      </ul>
    </div>
  );
}

import React, { useEffect, useId, useRef, useState } from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { Loader2, PackageCheck, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { FieldClearButton } from "@/components/ui/field-clear-button";
import { Input } from "@/components/ui/input";
import { ProductBarcodeScan } from "@/components/inventory/BarcodeScanButton";
import { catalogProductName } from "@/components/inventory/InventoryCatalogCombobox";
import { apiClient } from "@/lib/api-client";
import { formatBillingAmount } from "@/lib/billing-payment-status";
import { inventoryVariantDescription, type CatalogVariant } from "@/lib/inventory";
import { useAppLocale } from "@/localization/use-app-locale";
import { cn } from "@/utils/tailwind";

interface ProductPickerProps {
  clinicId?: number;
  autoFocus?: boolean;
  onPick: (variant: CatalogVariant) => void;
  onAddFree: (description: string) => void;
}

const RESULT_LIMIT = 20;

/** One field that adds products: pick from the catalogue, scan or type a code, or type any name and press Enter. */
export function ProductPicker({ clinicId, autoFocus, onPick, onAddFree }: ProductPickerProps) {
  const { t } = useTranslation();
  const { direction, locale } = useAppLocale();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [items, setItems] = useState<CatalogVariant[]>([]);
  const [highlighted, setHighlighted] = useState(-1);
  const name = query.trim();

  useEffect(() => {
    if (!open || !clinicId) return;
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(async () => {
      const response = await apiClient.getInventoryVariants(clinicId, { search: name || undefined, limit: RESULT_LIMIT }).catch(() => null);
      if (cancelled) return;
      setItems(response?.data?.items || []);
      setHighlighted(-1);
      setLoading(false);
    }, name ? 250 : 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [open, clinicId, name]);

  // The options are the catalogue's matches and then the text itself.
  const optionCount = items.length + (name ? 1 : 0);
  const reset = () => { setQuery(""); setHighlighted(-1); setOpen(false); };
  const pick = (variant: CatalogVariant) => { onPick(variant); reset(); input.current?.focus(); };
  const addFree = () => { if (name) { onAddFree(name); reset(); } };

  const submit = async () => {
    if (highlighted >= 0 && highlighted < items.length) return pick(items[highlighted]);
    if (!name || adding) return;
    if (highlighted < 0 && clinicId && !/\s/.test(name) && /\d/.test(name)) {
      // A scanner types the code and presses Enter before the list has loaded.
      setAdding(true);
      const response = await apiClient.getInventoryVariants(clinicId, { barcode: name }).catch(() => null);
      setAdding(false);
      const matches = (response?.data?.items || []).filter(item => item.barcode === name);
      if (matches.length === 1) return pick(matches[0]);
    }
    addFree();
  };

  const changeText = (text: string) => { setQuery(text); setHighlighted(-1); setOpen(true); };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (optionCount) setHighlighted(current => event.key === "ArrowDown"
        ? (current + 1) % optionCount : (current <= 0 ? optionCount : current) - 1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      void submit();
    } else if (event.key === "Escape" && open) {
      event.stopPropagation();
      setOpen(false);
    }
  };

  const optionClass = (index: number) => cn(
    "hover:bg-accent flex w-full items-center gap-3 rounded-md px-2 py-2 text-start text-sm",
    highlighted === index && "bg-accent",
  );

  return (
    <div className="flex items-center gap-2">
      <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
        <PopoverPrimitive.Anchor asChild>
          <div className="relative min-w-0 flex-1">
            <Input
              ref={input}
              autoFocus={autoFocus}
              role="combobox"
              aria-expanded={open}
              aria-controls={listId}
              aria-activedescendant={highlighted >= 0 ? `${listId}-${highlighted}` : undefined}
              aria-label={t("productsOrder.add")}
              placeholder={t("productsOrder.add")}
              autoComplete="off"
              dir={direction}
              value={query}
              readOnly={adding}
              className={query && !adding ? "pe-8" : undefined}
              onChange={event => changeText(event.target.value)}
              onClick={() => setOpen(true)}
              onKeyDown={onKeyDown}
            />
            {query && !adding && <FieldClearButton fieldRef={input} onClear={() => changeText("")} label={t("productsOrder.add")} className="end-0 w-8" />}
          </div>
        </PopoverPrimitive.Anchor>
        <PopoverPrimitive.Portal>
          <PopoverPrimitive.Content
            sideOffset={6}
            align="start"
            collisionPadding={16}
            dir={direction}
            onOpenAutoFocus={event => event.preventDefault()}
            onCloseAutoFocus={event => event.preventDefault()}
            onInteractOutside={event => { if (input.current?.contains(event.target as Node)) event.preventDefault(); }}
            className="bg-popover text-popover-foreground z-50 w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border shadow-lg outline-none"
          >
            <div id={listId} role="listbox" aria-label={t("productsOrder.add")}
              className="catalog-dropdown-scroll max-h-[min(18rem,var(--radix-popover-content-available-height,100vh))] touch-pan-y overflow-y-auto overscroll-contain p-1.5">
              {loading && !items.length ? (
                <div className="flex h-12 items-center justify-center" role="status" aria-label={t("productsOrder.loading")}>
                  <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                </div>
              ) : items.length ? items.map((variant, index) => {
                const available = variant.balance?.available || 0;
                const details = inventoryVariantDescription(variant);
                return (
                  <button key={variant.id} id={`${listId}-${index}`} type="button" role="option" tabIndex={-1}
                    aria-selected={highlighted === index} className={optionClass(index)} onClick={() => pick(variant)}>
                    <PackageCheck aria-hidden="true" className="text-primary size-4 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium break-words">{catalogProductName(variant)}</span>
                      {details && <span className="text-muted-foreground block truncate text-xs">{details}</span>}
                    </span>
                    {variant.default_retail != null && (
                      <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{formatBillingAmount(variant.default_retail, variant.currency, locale)}</span>
                    )}
                    <Badge variant={available > 0 ? "outline" : "secondary"} className="shrink-0">
                      {available > 0 ? t("orderWorkspace.catalogAvailable", { count: available }) : t("productsOrder.supplierOrder")}
                    </Badge>
                  </button>
                );
              }) : (
                <p className="text-muted-foreground px-2 py-3 text-center text-xs">{t("productsOrder.noMatch")}</p>
              )}
              {name && (
                <button id={`${listId}-${items.length}`} type="button" role="option" tabIndex={-1}
                  aria-selected={highlighted === items.length} className={cn(optionClass(items.length), "text-primary")} onClick={addFree}>
                  <Plus aria-hidden="true" className="size-4 shrink-0" />
                  <span className="min-w-0 truncate">{t("productsOrder.addFree", { name })}</span>
                </button>
              )}
            </div>
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      </PopoverPrimitive.Root>
      <ProductBarcodeScan clinicId={clinicId} keepOpen onSelect={onPick} />
    </div>
  );
}

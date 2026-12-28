import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Eye, Glasses, Package, Plus, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ClientSelectModal } from "@/components/ClientSelectModal";
import { PrescriptionSourceModal } from "@/components/exam/PrescriptionSourceModal";
import { clientFullName } from "@/lib/client-name";
import { getClientById } from "@/lib/db/clients-db";
import type { Client, Order } from "@/lib/db/schema-interface";
import { formatIsoDate } from "@/lib/iso-date";
import type { EntrySource, OrderKind } from "@/lib/order-groups";
import {
  asNewOrderSource,
  isEmptyPrescription,
  latestExamPrescription,
  loadOrders,
  orderCardFill,
  orderGlassesTypeName,
  orderPrescription,
  prescriptionSummary,
  type PrescriptionKind,
} from "@/lib/prescription-sources";
import type { NewOrderKind } from "@/lib/products-order";

/** The order on screen, with its unsaved changes. */
export interface OrderOnScreen {
  kind: OrderKind;
  order: Order;
}

const cardOf = (kind: OrderKind): PrescriptionKind => (kind === "contact" ? "contact" : "glasses");
const hasPrescription = (order: Order, kind: OrderKind) => !isEmptyPrescription(orderPrescription(order, cardOf(kind)), cardOf(kind));

/** A menu row: what the prescription is from, the glasses it is for, its date, and its powers underneath. */
function SourceRow({ title, typeName, detail, summary, disabled, onSelect }: {
  title: string; typeName?: string; detail?: string; summary?: string; disabled?: boolean; onSelect: () => void;
}) {
  return (
    <DropdownMenuItem disabled={disabled} onSelect={onSelect} className="flex-col items-stretch gap-0.5 px-2.5 py-2">
      <span className="flex items-baseline justify-between gap-4">
        <span>{title}{typeName && <span className="text-muted-foreground"> · {typeName}</span>}</span>
        {detail && <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{detail}</span>}
      </span>
      {summary && (
        <span className="text-muted-foreground text-start text-xs whitespace-nowrap tabular-nums">
          <bdi dir="ltr">{summary}</bdi>
        </span>
      )}
    </DropdownMenuItem>
  );
}

/** What a new order of a kind can start from. Mounted only while shown, so a kind is read when it is asked for. */
function SourceRows({ kind, client, onScreen, onPick, onBrowse }: {
  kind: OrderKind;
  client: Client;
  onScreen: OrderOnScreen | null;
  onPick: (source?: EntrySource) => void;
  onBrowse: () => void;
}) {
  const { t } = useTranslation();
  const card = cardOf(kind);
  const exam = useQuery({ queryKey: ["add-order-exam", client.id, card], queryFn: () => latestExamPrescription(client.id!, card), retry: false });
  const orders = useQuery({ queryKey: ["add-order-orders", client.id, card], queryFn: () => loadOrders(client.id!, card), retry: false });
  const current = onScreen?.kind === kind && hasPrescription(onScreen.order, kind) ? onScreen.order : null;
  const others = orders.data?.filter((order) => onScreen?.kind !== kind || order.id !== onScreen.order.id);
  const order = others?.find((candidate) => hasPrescription(candidate, kind));
  // The order on screen is often the latest one; the next is then an earlier one.
  const orderTitle = order && orders.data![0] !== others![0] ? "orderAdd.previousOrder" : "orderAdd.fromOrder";

  const describe = (source: Order) => ({
    typeName: card === "glasses" ? orderGlassesTypeName(source) : "",
    summary: prescriptionSummary(orderPrescription(source, card)),
  });
  const missing = (query: { isPending: boolean; isError: boolean }) => (query.isPending ? "…" : t(query.isError ? "orderAdd.failed" : "orderAdd.none"));

  return (
    <>
      {current && (
        <SourceRow title={t("orderAdd.thisOrder")} {...describe(current)} onSelect={() => onPick({ type: "order-prescription", order: current })} />
      )}
      <SourceRow
        title={t("orderAdd.fromExam")}
        detail={exam.data ? formatIsoDate(exam.data.exam.exam_date) : missing(exam)}
        typeName={exam.data?.typeName}
        summary={exam.data ? prescriptionSummary(exam.data.prescription) : undefined}
        disabled={!exam.data}
        onSelect={() => onPick({ type: "exam", id: exam.data!.exam.id })}
      />
      <SourceRow
        title={t(orderTitle)}
        detail={order ? formatIsoDate(order.order_date) : missing(orders)}
        {...(order && describe(order))}
        disabled={!order}
        onSelect={() => onPick({ type: "order-prescription", order })}
      />
      <SourceRow title={t("orderAdd.other")} onSelect={onBrowse} />
      <SourceRow title={t("orderAdd.empty")} onSelect={() => onPick()} />
    </>
  );
}

/**
 * The plus beside the order tabs: adds an order to the group, with the prescription it starts from.
 * The kind on screen is open in the menu, its own prescription first; the other kind opens beside it.
 */
export function AddEntryMenu({ client, getOnScreen, disabled, direction, onAdd }: {
  /** Whose order is on screen; the added one is for them unless another client is chosen. */
  client?: Client;
  getOnScreen: () => OrderOnScreen | null;
  disabled: boolean;
  direction: "rtl" | "ltr";
  onAdd: (kind: NewOrderKind, client: Client, source?: EntrySource) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [onScreen, setOnScreen] = useState<OrderOnScreen | null>(null);
  const [otherClient, setOtherClient] = useState<Client | null>(null);
  const [choosingClient, setChoosingClient] = useState(false);
  const [browsing, setBrowsing] = useState<{ kind: OrderKind; client: Client } | null>(null);

  const target = otherClient ?? client;
  const shownOrder = otherClient && otherClient.id !== client?.id ? null : onScreen;
  const main: OrderKind = onScreen?.kind ?? "regular";
  const second: OrderKind = main === "regular" ? "contact" : "regular";
  const title = (kind: OrderKind) => t(kind === "regular" ? "orderGroupGlasses" : "orderGroupContact");
  const icon = (kind: OrderKind) => (kind === "regular" ? <Glasses className="size-4" /> : <Eye className="size-4" />);

  const changeOpen = (next: boolean) => {
    if (next) {
      setOnScreen(getOnScreen());
      setOtherClient(null);
    }
    setOpen(next);
  };
  const chooseClient = async (id: number) => {
    setChoosingClient(false);
    try {
      const chosen = await getClientById(id);
      if (!chosen) throw new Error("orderGroupClientMissing");
      setOtherClient(chosen);
      setOpen(true);
    } catch {
      toast.error(t("orderGroupClientMissing"));
    }
  };
  const rows = (kind: OrderKind) => target && (
    <SourceRows
      kind={kind}
      client={target}
      onScreen={shownOrder}
      onPick={(source) => onAdd(kind, target, source)}
      onBrowse={() => setBrowsing({ kind, client: target })}
    />
  );

  return (
    <>
      <DropdownMenu dir={direction} open={open} onOpenChange={changeOpen}>
        <DropdownMenuTrigger asChild>
          <Button size="icon" variant="ghost" className="mb-1 size-8 shrink-0" disabled={disabled} aria-label={t("orderGroupAddOrder")} title={t("orderGroupAddOrder")}>
            <Plus className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-80">
          {target && (
            <>
              <DropdownMenuLabel className="text-muted-foreground flex items-center gap-2 px-2.5 text-xs font-medium">
                {icon(main)}
                <span className="shrink-0">{title(main)}</span>
                {otherClient && <span className="text-foreground ms-auto truncate">{t("orderAdd.forClient", { name: clientFullName(otherClient) })}</span>}
              </DropdownMenuLabel>
              {rows(main)}
              <DropdownMenuSeparator />
              <DropdownMenuSub>
                <DropdownMenuSubTrigger className="gap-2 px-2.5 py-2">
                  {icon(second)}
                  {title(second)}
                </DropdownMenuSubTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuSubContent className="w-80">{rows(second)}</DropdownMenuSubContent>
                </DropdownMenuPortal>
              </DropdownMenuSub>
              <DropdownMenuItem className="px-2.5 py-2" onSelect={() => onAdd("products", target)}>
                <Package className="size-4" />
                {t("orderGroupProducts")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem className="px-2.5 py-2" onSelect={() => setChoosingClient(true)}>
            <UserRound className="size-4" />
            {t("orderAdd.otherClient")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ClientSelectModal isOpen={choosingClient} onClose={() => setChoosingClient(false)} onClientSelect={(id) => void chooseClient(id)} />
      {browsing && (
        <PrescriptionSourceModal
          isOpen
          onClose={() => setBrowsing(null)}
          clientId={browsing.client.id!}
          kind={cardOf(browsing.kind)}
          onSelect={(source) => {
            const card = cardOf(browsing.kind);
            if (!orderCardFill(source, card)) {
              toast.info(t("prescriptionSourceEmpty"));
              return;
            }
            setBrowsing(null);
            onAdd(browsing.kind, browsing.client, { type: "order-prescription", order: asNewOrderSource(source, card) });
          }}
        />
      )}
    </>
  );
}

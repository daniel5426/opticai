import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { OrdersHistoryButton } from "@/components/exam/shared/OrdersHistoryButton";
import { PrescriptionSourceModal } from "@/components/exam/PrescriptionSourceModal";
import { inputSyncManager } from "@/components/exam/shared/OptimizedInputs";
import { orderCardFill, type PrescriptionKind } from "@/lib/prescription-sources";

export interface OrderPrescriptionSource {
  clientId: number;
  /** The order being edited, left out of the list. */
  orderId?: number;
}

/** The client's earlier orders and exam prescriptions, filling an order's prescription card from the one picked. */
export function OrderPrescriptionSourceModal({
  source,
  kind,
  onClose,
  onChange,
}: {
  source: OrderPrescriptionSource;
  kind: PrescriptionKind;
  onClose: () => void;
  onChange: (field: string, value: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <PrescriptionSourceModal
      isOpen
      onClose={onClose}
      clientId={source.clientId}
      excludeOrderId={source.orderId}
      kind={kind}
      onSelect={(order) => {
        const values = orderCardFill(order, kind);
        if (!values) {
          toast.info(t("prescriptionSourceEmpty"));
          return;
        }
        onClose();
        inputSyncManager.flush();
        Object.entries(values).forEach(([field, value]) => onChange(field, value));
      }}
    />
  );
}

/** Beside an order's prescription title: fills the card from the client's earlier orders or exam prescriptions. */
export function OrderPrescriptionSourceButton({
  source,
  kind,
  onChange,
}: {
  source: OrderPrescriptionSource;
  kind: PrescriptionKind;
  onChange: (field: string, value: string) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <OrdersHistoryButton onClick={() => setIsOpen(true)} />
      {isOpen && <OrderPrescriptionSourceModal source={source} kind={kind} onClose={() => setIsOpen(false)} onChange={onChange} />}
    </>
  );
}

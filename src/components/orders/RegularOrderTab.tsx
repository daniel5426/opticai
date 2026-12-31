import React from "react";
import { OpticPlusImportedItems } from "@/components/migration/OpticPlusImportedItems";
import { useTranslation } from "react-i18next";
import { ExamToolbox } from "@/components/exam/ExamToolbox";
import { OrderFinalPrescriptionTab } from "@/components/orders/OrderFinalPrescriptionTab";
import { normalizeDominantEye, useClientDominantEye } from "@/hooks/client/useClientDominantEye";
import { useGlassesTypeNames } from "@/hooks/useGlassesTypeNames";
import type { FinalPrescriptionExam, Order, User } from "@/lib/db/schema-interface";
import type { CatalogVariant, FulfillmentSource, InventorySelection } from "@/lib/inventory";
import { useClientSidebar } from "@/contexts/ClientSidebarContext";
import { cn } from "@/utils/tailwind";
import { OrderSheet, OrderSheetRow } from "./layout/OrderSheet";
import { OrderNotesRow } from "./layout/OrderNotesRow";
import { OrderMetaStrip } from "./OrderMetaStrip";
import { LensSection } from "./regular/LensSection";
import { FrameSection } from "./regular/FrameSection";
import { FulfillmentSection } from "./regular/FulfillmentSection";
import type { Frame, LensFrameTab, OrderDetails, OrderLens } from "./regular/types";

interface RegularOrderTabProps {
  hideMetadata?: boolean;
  formRef: React.RefObject<HTMLFormElement | null>;
  isEditing: boolean;
  users: User[];
  formData: Order;
  setFormData: React.Dispatch<React.SetStateAction<Order>>;
  onSelectChange: (value: string, name: string) => void;
  finalPrescriptionData: FinalPrescriptionExam;
  onFinalPrescriptionChange: (field: keyof FinalPrescriptionExam, value: string) => void;
  currentCard: { id: string; type: any };
  allRows: any;
  clipboardSourceType: any;
  onToolboxClearData: () => void;
  onToolboxCopy: () => void;
  onToolboxPaste: () => void;
  lensFrameTab: LensFrameTab;
  onLensFieldChange: (field: keyof OrderLens, value: string) => void;
  onFrameFieldChange: (field: keyof Frame, value: string) => void;
  framePrice?: number;
  billingCurrency?: string;
  onFramePriceChange?: (value: string) => void;
  lensPrices?: { right?: number; left?: number; both?: number };
  onLensPriceChange?: (side: "right" | "left" | "both", value: string) => void;
  lensBillingLayout?: "both" | "split";
  canCombineLensBilling?: boolean;
  onLensBillingLayoutChange?: (split: boolean, explicit?: boolean) => void;
  lensInventory?: InventorySelection[];
  onLensInventorySelect?: (side: "right" | "left" | "both", variant: CatalogVariant, source: FulfillmentSource) => void;
  onLensInventoryClear?: (side: "right" | "left" | "both") => void;
  onLensInventoryUnlink?: (side: "right" | "left" | "both") => void;
  selectedFrameInventory?: InventorySelection | null;
  onFrameInventorySelect: (variant: CatalogVariant, source: FulfillmentSource) => void;
  onFrameInventoryClear: () => void;
  onFrameInventoryUnlink?: () => void;
  orderDetailsFormData: OrderDetails;
  setOrderDetailsFormData: React.Dispatch<React.SetStateAction<OrderDetails>>;
  clientOrderIndex?: number | null;
}

const noop = () => {};

export default function RegularOrderTab({
  hideMetadata = false,
  formRef,
  isEditing,
  users,
  formData,
  setFormData,
  finalPrescriptionData,
  onFinalPrescriptionChange,
  currentCard,
  allRows,
  clipboardSourceType,
  onToolboxClearData,
  onToolboxCopy,
  onToolboxPaste,
  lensFrameTab,
  onLensFieldChange,
  onFrameFieldChange,
  selectedFrameInventory, framePrice, billingCurrency, onFramePriceChange, lensInventory, onLensInventorySelect, onLensInventoryClear, onLensInventoryUnlink,
  lensPrices, onLensPriceChange,
  lensBillingLayout, canCombineLensBilling, onLensBillingLayoutChange,
  onFrameInventorySelect,
  onFrameInventoryClear, onFrameInventoryUnlink,
  orderDetailsFormData,
  setOrderDetailsFormData,
  clientOrderIndex,
}: RegularOrderTabProps) {
  const { t } = useTranslation();
  const { currentClient } = useClientSidebar();
  const orderDominantEye = normalizeDominantEye(formData.dominant_eye);
  const { data: examDominantEye } = useClientDominantEye(formData.client_id || currentClient?.id);
  const glassesTypeNames = useGlassesTypeNames();
  const lens = lensFrameTab?.lens || ({ order_id: 0 } as OrderLens);
  const frame = lensFrameTab?.frame || ({ order_id: 0 } as Frame);
  const sourceClientId = Number(formData.client_id || currentClient?.id) || 0;
  // The client's earlier orders, which the prescription, lens and frame cards can each be filled from.
  const orderSource = sourceClientId ? { clientId: sourceClientId, orderId: formData.id } : undefined;

  return (
    <form
      ref={formRef}
      data-clinical-nav-scope="true"
      data-clinical-nav-order="tab"
      className={cn("no-scrollbar", hideMetadata ? "order-group-content" : "pt-4 pb-10")}
      style={{ scrollbarWidth: "none", msOverflowStyle: "none" }}
    >
      <OrderSheet
        className={cn(!hideMetadata && "border-border/50 rounded-xl border shadow-sm")}
      >
        {!hideMetadata && (
          <OrderMetaStrip
            client={currentClient}
            caption={
              clientOrderIndex
                ? t("orderWorkspace.clientOrderIndex", { index: clientOrderIndex })
                : undefined
            }
            values={formData}
            editing={isEditing}
            onChange={(patch) => setFormData((previous) => ({ ...previous, ...patch }))}
          />
        )}

        <OpticPlusImportedItems orderData={(formData as any).order_data} />

        <div className="bg-card relative" data-clinical-nav-card="true">
          {isEditing && (
            <ExamToolbox
              isEditing={isEditing}
              mode="detail"
              currentCard={currentCard}
              allRows={allRows}
              currentRowIndex={0}
              currentCardIndex={0}
              clipboardSourceType={clipboardSourceType}
              onClearData={onToolboxClearData}
              onCopy={onToolboxCopy}
              onPaste={onToolboxPaste}
              onCopyLeft={noop}
              onCopyRight={noop}
              onCopyBelow={noop}
            />
          )}
          <OrderFinalPrescriptionTab
            finalPrescriptionData={finalPrescriptionData}
            onFinalPrescriptionChange={(field, value) =>
              onFinalPrescriptionChange(field as keyof FinalPrescriptionExam, value)
            }
            isEditing={isEditing}
            prescriptionSource={orderSource}
            dominantEye={orderDominantEye ?? examDominantEye}
            dominantEyeFromExam={!orderDominantEye && Boolean(examDominantEye)}
            glassesTypeNames={glassesTypeNames}
          />
        </div>

        <OrderSheetRow className="lg:grid-cols-2">
          <LensSection
            clinicId={formData.clinic_id} orderId={formData.id}
            selections={lensInventory} onInventorySelect={onLensInventorySelect} onInventoryClear={onLensInventoryClear} onInventoryUnlink={onLensInventoryUnlink}
            prices={lensPrices} currency={billingCurrency} onPriceChange={onLensPriceChange}
            billingLayout={lensBillingLayout} canCombineBilling={canCombineLensBilling} onBillingLayoutChange={onLensBillingLayoutChange}
            lens={lens}
            layoutKey={lensFrameTab?.id || ""}
            isEditing={isEditing}
            onLensFieldChange={onLensFieldChange}
            itemSource={orderSource}
          />
          <FrameSection
            clinicId={formData.clinic_id}
            orderId={formData.id}
            frame={frame}
            price={framePrice} currency={billingCurrency} onPriceChange={onFramePriceChange}
            isEditing={isEditing}
            onFrameFieldChange={onFrameFieldChange}
            selectedInventory={selectedFrameInventory}
            onInventorySelect={onFrameInventorySelect}
            onInventoryClear={onFrameInventoryClear} onInventoryUnlink={onFrameInventoryUnlink}
            itemSource={orderSource}
          />
        </OrderSheetRow>

        <FulfillmentSection
          orderId={formData.id}
          details={orderDetailsFormData}
          setDetails={setOrderDetailsFormData}
          lens={lens}
          frame={frame}
          onLensFieldChange={onLensFieldChange}
          onFrameFieldChange={onFrameFieldChange}
          users={users}
          clientOrderIndex={clientOrderIndex}
          isEditing={isEditing}
        />

        <OrderNotesRow
          disabled={!isEditing}
          notes={[
            {
              key: "notes",
              title: t("orderWorkspace.notes"),
              value: orderDetailsFormData.notes || "",
              onChange: (notes) =>
                setOrderDetailsFormData((previous) => ({ ...previous, notes })),
            },
            {
              key: "lens_order_notes",
              title: t("orderWorkspace.supplierNotes"),
              value: orderDetailsFormData.lens_order_notes || "",
              onChange: (lens_order_notes) =>
                setOrderDetailsFormData((previous) => ({ ...previous, lens_order_notes })),
            },
          ]}
        />
      </OrderSheet>
    </form>
  );
}

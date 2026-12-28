import { findExamComponentData } from "@/lib/exam-component-data";
import { OrderGroupGate } from "@/components/order-groups/OrderGroupWorkspace";
import { applySourcePrice, billingLineDisplayPrice, mergeLensLines, serializeEntry, setLensBillingLayout, type BillingSourceSlot, type EntryWorkspace } from "@/lib/order-groups";
import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  useParams,
  useNavigate,
  useSearch,
  useBlocker,
} from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { SiteHeader } from "@/components/site-header";
import { getExamById, getExamPageData } from "@/lib/db/exams-db";
import {
  getOrderById,
  upsertOrderFull,
  upsertContactLensOrderFull,
  getContactLensOrderById,
  getNextBagNumber,
  getOrdersByClientId,
} from "@/lib/db/orders-db";
import {
  getBillingByOrderId,
  getOrderLineItemsByBillingId,
  getBillingByContactLensId,
} from "@/lib/db/billing-db";
import {
  Order,
  OpticalExam,
  Billing,
  OrderLineItem,
  User,
  FinalPrescriptionExam,
} from "@/lib/db/schema-interface";
import {
  extractAdditionAddSourcesFromExamPageData,
  isAdditionAddType,
  isSphAddType,
  prescriptionAddSource,
  normalizeOrderGlassesType,
  sphWithAddition,
} from "@/lib/addition-add-sources";
type OrderLens = {
  _scan_provenance?: string;
  billing_layout?: "split";
  order_id: number;
  right_model?: string;
  left_model?: string;
  right_supplier?: string;
  left_supplier?: string;
  right_material?: string;
  left_material?: string;
  right_coating?: string;
  left_coating?: string;
  right_color?: string;
  left_color?: string;
  right_diameter?: string;
  left_diameter?: string;
  // Legacy fields
  color?: string;
  coating?: string;
  material?: string;
  supplier?: string;
  manufacturer?: string;
  width?: string;
};

type Frame = {
  _scan_provenance?: string;
  order_id: number;
  color?: string;
  supplier?: string;
  model?: string;
  manufacturer?: string;
  supplied_by?: string;
  bridge?: number;
  width?: number;
  height?: number;
  length?: number;
  warranty_expiration?: string;
};

type LensFrameTab = {
  id: string;
  type: string;
  lens: OrderLens;
  frame: Frame;
  created_at?: string;
  updated_at?: string;
};

type OrderDetails = {
  order_id: number;
  supplier_status?: string;
  bag_number?: string;
  advisor?: string;
  delivered_by?: string;
  technician?: string;
  delivered_at?: string;
  warranty_expiration?: string;
  delivery_clinic_id?: number;
  delivery_location?: string;
  manufacturing_lab?: string;
  order_status?: string;
  priority?: string;
  promised_date?: string;
  approval_date?: string;
  notes?: string;
  lens_order_notes?: string;
};
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { FileDown, FileText, Loader2, Save, Edit, Printer } from "lucide-react";
import { BillingTab } from "@/components/BillingTab";
import { useUser } from "@/contexts/UserContext";
import { useSettings } from "@/hooks/useSettings";
import { useTranslation } from "react-i18next";
import { getAllUsers } from "@/lib/db/users-db";
import {
  ExamToolbox,
  createToolboxActions,
} from "@/components/exam/ExamToolbox";
import { ExamFieldMapper, ExamComponentType } from "@/lib/exam-field-mappings";
import {
  copyToClipboard,
  pasteFromClipboard,
  getClipboardContentType,
} from "@/lib/exam-clipboard";
import { ClientSpaceLayout } from "@/layouts/ClientSpaceLayout";
import { useClientSidebar } from "@/contexts/ClientSidebarContext";
import { Skeleton } from "@/components/ui/skeleton";
import { OrderSheetSkeleton } from "@/components/orders/OrderSheetSkeleton";
import RegularOrderTab from "@/components/orders/RegularOrderTab";
import ContactOrderTab from "@/components/orders/ContactOrderTab";
import { exportOrderToDocx, exportOrderToPdf, printOrderPdf } from "@/lib/order-docx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { withOptitechOrderGlassesType } from "@/lib/optitech-order-glasses-type";
import { optitechExamOrderFill } from "@/lib/optitech-exam-order-fill";
import { useUnsavedChanges } from "@/hooks/shared/useUnsavedChanges";
import { useKeyboardSave } from "@/hooks/shared/useKeyboardSave";
import { UI_CONFIG } from "@/config/ui-config";
import { inputSyncManager } from "@/components/exam/shared/OptimizedInputs";
import { flushSync } from "react-dom";
import { syncSavedClientOrder } from "@/hooks/client/clientTabCache";
import { ImportedSourceDataDialog } from "@/components/migration/ImportedSourceDataDialog";
import { OrderPrescriptionSourceModal } from "@/components/orders/OrderPrescriptionSourceButton";
import { isEmptyPrescription } from "@/lib/prescription-sources";
import { apiClient } from "@/lib/api-client";
import { LoadError } from "@/components/LoadError";
import {
  CatalogVariant,
  FulfillmentSource,
  InventoryComponent,
  InventorySelection,
} from "@/lib/inventory";

export interface OrderDetailPageProps {
  workspace?: EntryWorkspace;
  mode?: "view" | "edit" | "new";
  clientId?: string;
  orderId?: string;
  examId?: string;
  onSave?: (order: Order) => void;
  onCancel?: () => void;
}

const createLensFrameTabId = () =>
  `lf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const createEmptyLensFrameTab = (
  type = "רחוק",
  id = createLensFrameTabId(),
): LensFrameTab => ({
  id,
  type,
  lens: { order_id: 0 },
  frame: { order_id: 0 },
});

const hydrateLensFrameTab = (
  tab: Partial<LensFrameTab> | undefined,
  orderId = 0,
): LensFrameTab => ({
  id: tab?.id || createLensFrameTabId(),
  type: tab?.type || "רחוק",
  lens: { order_id: orderId, ...(tab?.lens || {}) },
  frame: { order_id: orderId, ...(tab?.frame || {}) },
  created_at: tab?.created_at,
  updated_at: tab?.updated_at,
});

const normalizeOrderDetails = (
  details: Partial<OrderDetails> | undefined,
  orderId?: number,
): OrderDetails => {
  const next = { ...(details || {}) } as Record<string, unknown>;
  delete next.branch;
  if (
    next.delivery_clinic_id !== undefined &&
    next.delivery_clinic_id !== null
  ) {
    const parsed =
      typeof next.delivery_clinic_id === "number"
        ? next.delivery_clinic_id
        : Number(next.delivery_clinic_id);
    next.delivery_clinic_id = Number.isFinite(parsed) ? parsed : undefined;
  }
  return {
    ...(next as OrderDetails),
    order_id: orderId || Number(next.order_id) || 0,
  };
};

const isIncompleteSignedNumber = (value: string) =>
  value === "-" ||
  value === "+" ||
  value === "." ||
  value === "-." ||
  value === "+.";

export function LegacyOrderDetailPage({
  workspace,
  mode = "view",
  clientId: propClientId,
  orderId: propOrderId,
  examId: propExamId,
  onSave,
  onCancel,
}: OrderDetailPageProps = {}) {
  let routeClientId: string | undefined, routeOrderId: string | undefined;

  try {
    const params = useParams({ from: "/clients/$clientId/orders/$orderId" });
    routeClientId = params.clientId;
    routeOrderId = params.orderId;
  } catch {
    try {
      const params = useParams({ from: "/clients/$clientId/orders/new" });
      routeClientId = params.clientId;
    } catch {
      routeClientId = undefined;
      routeOrderId = undefined;
    }
  }

  const clientId = workspace ? String(workspace.client.id) : propClientId || routeClientId;
  const orderId = workspace ? workspace.record.id?.toString() : propOrderId || (routeOrderId === "new" ? undefined : routeOrderId);

  let searchTypeParam: string | undefined,
    examIdFromSearch: string | null = null,
    importSourceId: string | null = null,
    importSourceType: string | null = null,
    addTypeFromSearch: string | null = null;
  try {
    const search = useSearch({ from: "/clients/$clientId/orders/$orderId" });
    searchTypeParam = search?.type as string | undefined;
    examIdFromSearch = (search?.examId as string | undefined) ?? null;
    importSourceId = (search?.importSourceId as string | undefined) ?? null;
    importSourceType = (search?.importSourceType as string | undefined) ?? null;
    addTypeFromSearch = (search?.addType as string | undefined) ?? null;
  } catch {
    try {
      const search = useSearch({ from: "/clients/$clientId/orders/new" });
      searchTypeParam = search?.type as string | undefined;
      examIdFromSearch = (search?.examId as string | undefined) ?? null;
      importSourceId = (search?.importSourceId as string | undefined) ?? null;
      importSourceType =
        (search?.importSourceType as string | undefined) ?? null;
      addTypeFromSearch = (search?.addType as string | undefined) ?? null;
    } catch {
      searchTypeParam = undefined;
      examIdFromSearch = null;
      importSourceId = null;
      importSourceType = null;
      addTypeFromSearch = null;
    }
  }
  if (workspace && workspace.key !== "initial") {
    // An order added to the group brings its own source; the address is the first order's.
    importSourceId = workspace.source ? String(workspace.source.id ?? "given") : null;
    importSourceType = workspace.source?.type ?? null;
    examIdFromSearch = null;
    addTypeFromSearch = null;
  }
  const isContactMode = workspace ? workspace.kind === "contact" : searchTypeParam === "contact";
  const selectedGlassesType = normalizeOrderGlassesType(addTypeFromSearch);
  const examId = propExamId || examIdFromSearch || undefined;

  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [order, setOrder] = useState<Order | null>(null);
  const [exam, setExam] = useState<OpticalExam | null>(null);
  const [billing, setBilling] = useState<Billing | null>(null);
  const [orderLineItems, setOrderLineItems] = useState<OrderLineItem[]>([]);
  const [deletedOrderLineItemIds, setDeletedOrderLineItemIds] = useState<
    number[]
  >([]);
  const [clientOrderIndex, setClientOrderIndex] = useState<number | null>(null);

  // Debug wrapper for setOrderLineItems
  const setOrderLineItemsWithLogging = (
    value: OrderLineItem[] | ((prev: OrderLineItem[]) => OrderLineItem[]),
  ) => {
    if (typeof value === "function") {
      setOrderLineItems((prev) => {
        const newValue = value(prev);
        console.log("Order line items updated (function):", {
          before: prev,
          after: newValue,
        });
        return newValue;
      });
    } else {
      console.log("Order line items updated (direct):", value);
      setOrderLineItems(value);
    }
  };
  const [users, setUsers] = useState<User[]>([]);
  const [finalPrescription, setFinalPrescription] =
    useState<FinalPrescriptionExam | null>(null);
  const { currentUser, currentClinic } = useUser();
  const { company } = useSettings();
  const { t } = useTranslation();
  const { currentClient: sidebarClient } = useClientSidebar();
  const currentClient = workspace?.client || sidebarClient;
  const [orderIdForData, setOrderIdForData] = useState<number | null>(null);

  const isNewMode = mode === "new" || (!orderId && !workspace?.record.id);
  const [isEditing, setIsEditing] = useState(isNewMode);
  const [activeTab, setActiveTab] = useState("orders");

  const [contactFormData, setContactFormData] = useState<any>(() => {
    if (isNewMode && isContactMode) {
      return {
        client_id: Number(clientId),
        clinic_id: currentClinic?.id,
        supply_in_clinic_id: currentClinic?.id,
        order_date: new Date().toISOString().split("T")[0],
        type: workspace?.record.type || "עדשות מגע",
        dominant_eye: "",
        user_id: currentUser?.id,
        advisor: currentUser?.full_name || currentUser?.username,
        notes: "",
        supplier_notes: "",
      };
    }
    return {};
  });
  const [contactLensExamData, setContactLensExamData] = useState<any>({});
  // The pull dialog, offered when the latest order or exam the order was opened from has no prescription.
  const [isOlderSourceOpen, setIsOlderSourceOpen] = useState(false);
  const [contactLensDetailsData, setContactLensDetailsData] = useState<any>({});
  const [keratoCLData, setKeratoCLData] = useState<any>({});
  const [schirmerData, setSchirmerData] = useState<any>({});
  const [diametersData, setDiametersData] = useState<any>({});
  const [inventorySelections, setInventorySelections] = useState<
    InventorySelection[]
  >([]);
  const [inventorySelectionsLoaded, setInventorySelectionsLoaded] =
    useState(isNewMode);
  const [stockLoadFailed, setStockLoadFailed] = useState(false);
  // The selections as the server holds them; the same list is never an unsaved change.
  const storedSelectionsRef = useRef<InventorySelection[] | null>(null);

  const [formData, setFormData] = useState<Order>(() => {
    if (isNewMode) {
      return {
        client_id: Number(clientId),
        order_date: new Date().toISOString().split("T")[0],
        type: workspace?.record.type || "",
        dominant_eye: "",
        user_id: currentUser?.id,
        comb_va: undefined,
        comb_high: undefined,
        comb_pd: undefined,
      } as Order;
    }
    return {} as Order;
  });
  const [lensFrameTab, setLensFrameTab] = useState<LensFrameTab>(
    createEmptyLensFrameTab("רחוק"),
  );
  const [orderDetailsFormData, setOrderDetailsFormData] =
    useState<OrderDetails>(
      isNewMode
        ? ({
            order_id: 0,
            advisor: currentUser?.full_name || currentUser?.username,
            delivery_clinic_id: currentClinic?.id,
          } as OrderDetails)
        : ({} as OrderDetails),
    );
  const [billingFormData, setBillingFormData] = useState<Billing>(
    isNewMode ? ({} as Billing) : ({} as Billing),
  );
  useEffect(() => {
    if (!isNewMode) return;
    setBillingFormData((current) =>
      current.currency
        ? current
        : { ...current, currency: company?.default_currency || "ILS" },
    );
  }, [company?.default_currency, isNewMode]);
  const [finalPrescriptionFormData, setFinalPrescriptionFormData] =
    useState<FinalPrescriptionExam>(
      isNewMode
        ? ({ order_id: 0 } as FinalPrescriptionExam)
        : ({} as FinalPrescriptionExam),
    );

  // Use refs to ensure handleSave (which is a stable callback) can access the
  // MOST RECENT data even after calling inputSyncManager.flush().
  const formDataRef = useRef(formData);
  const lensFrameTabRef = useRef(lensFrameTab);
  const orderDetailsFormDataRef = useRef(orderDetailsFormData);
  const billingFormDataRef = useRef(billingFormData);
  const finalPrescriptionFormDataRef = useRef(finalPrescriptionFormData);
  const contactFormDataRef = useRef(contactFormData);
  const contactLensExamDataRef = useRef(contactLensExamData);
  const contactLensDetailsDataRef = useRef(contactLensDetailsData);
  const keratoCLDataRef = useRef(keratoCLData);
  const schirmerDataRef = useRef(schirmerData);
  const diametersDataRef = useRef(diametersData);
  const orderLineItemsRef = useRef(orderLineItems);
  const inventorySelectionsRef = useRef(inventorySelections);

  useEffect(() => {
    formDataRef.current = formData;
  }, [formData]);
  useEffect(() => {
    lensFrameTabRef.current = lensFrameTab;
  }, [lensFrameTab]);
  // The bag number the form offered, until the user changes the field.
  const suggestedBagNumber = useRef<string | undefined>(undefined);
  useEffect(() => {
    orderDetailsFormDataRef.current = orderDetailsFormData;
    if (orderDetailsFormData.bag_number !== suggestedBagNumber.current) suggestedBagNumber.current = undefined;
  }, [orderDetailsFormData]);
  useEffect(() => {
    billingFormDataRef.current = billingFormData;
  }, [billingFormData]);
  useEffect(() => {
    finalPrescriptionFormDataRef.current = finalPrescriptionFormData;
  }, [finalPrescriptionFormData]);
  useEffect(() => {
    contactFormDataRef.current = contactFormData;
  }, [contactFormData]);

  useEffect(() => {
    if (!isNewMode || !isContactMode) return;

    setContactFormData((prev: any) => {
      const next = { ...prev };

      if (!next.clinic_id && currentClinic?.id) {
        next.clinic_id = currentClinic.id;
      }
      if (!next.supply_in_clinic_id && currentClinic?.id) {
        next.supply_in_clinic_id = currentClinic.id;
      }
      if (!next.user_id && currentUser?.id) {
        next.user_id = currentUser.id;
      }
      if (!next.advisor && (currentUser?.full_name || currentUser?.username)) {
        next.advisor = currentUser?.full_name || currentUser?.username;
      }

      return next;
    });
  }, [
    currentClinic?.id,
    currentUser?.full_name,
    currentUser?.id,
    currentUser?.username,
    isContactMode,
    isNewMode,
  ]);
  useEffect(() => {
    contactLensExamDataRef.current = contactLensExamData;
  }, [contactLensExamData]);
  useEffect(() => {
    contactLensDetailsDataRef.current = contactLensDetailsData;
  }, [contactLensDetailsData]);
  useEffect(() => {
    keratoCLDataRef.current = keratoCLData;
  }, [keratoCLData]);
  useEffect(() => {
    schirmerDataRef.current = schirmerData;
  }, [schirmerData]);
  useEffect(() => {
    diametersDataRef.current = diametersData;
  }, [diametersData]);
  useEffect(() => {
    orderLineItemsRef.current = orderLineItems;
  }, [orderLineItems]);
  useEffect(() => {
    inventorySelectionsRef.current = inventorySelections;
  }, [inventorySelections]);

  const type: ExamComponentType = "final-prescription";
  const getExamFormData = useCallback(
    () => ({ [type]: finalPrescriptionFormDataRef.current }),
    [type],
  );

  const getSerializedState = useCallback(
    () =>
      JSON.stringify({
        isContactMode,
        formData,
        lensFrameTab,
        orderDetailsFormData,
        billingFormData,
        finalPrescriptionFormData,
        contactFormData,
        contactLensExamData,
        contactLensDetailsData,
        keratoCLData,
        schirmerData,
        diametersData,
        orderLineItems,
        deletedOrderLineItemIds,
        inventorySelections: inventorySelections === storedSelectionsRef.current ? null : inventorySelections,
      }),
    [
      isContactMode,
      formData,
      lensFrameTab,
      orderDetailsFormData,
      billingFormData,
      finalPrescriptionFormData,
      contactFormData,
      contactLensExamData,
      contactLensDetailsData,
      keratoCLData,
      schirmerData,
      diametersData,
      orderLineItems,
      deletedOrderLineItemIds,
      inventorySelections,
    ],
  );

  const {
    hasUnsavedChanges,
    showUnsavedDialog,
    isSaveInFlight,
    setIsSaveInFlight,
    handleNavigationAttempt,
    handleUnsavedConfirm,
    handleUnsavedCancel,
    setBaseline,
    baselineInitializedRef,
    allowNavigationRef,
  } = useUnsavedChanges({
    getSerializedState,
    isEditing,
    isNewMode,
    enabled: !workspace,
  });
  const [isExportInFlight, setIsExportInFlight] = useState(false);
  const [isPdfExportInFlight, setIsPdfExportInFlight] = useState(false);
  const [isPrintInFlight, setIsPrintInFlight] = useState(false);

  const fieldHandlers = {
    [type]: (field: string, value: string) =>
      handleFinalPrescriptionChange(
        field as keyof FinalPrescriptionExam,
        value,
      ),
  };
  const toolboxActions = createToolboxActions(getExamFormData, fieldHandlers);
  const [clipboardSourceType, setClipboardSourceType] =
    useState<ExamComponentType | null>(null);

  useEffect(() => {
    setClipboardSourceType(getClipboardContentType());
  }, []);

  const currentCard = { id: "final-prescription", type };
  const allRows = [[currentCard]];

  const handleCopy = () => {
    inputSyncManager.flush();
    copyToClipboard(type, finalPrescriptionFormDataRef.current);
    setClipboardSourceType(type);
    toast.success("נתוני המרשם הועתקו");
  };

  const handlePaste = () => {
    inputSyncManager.flush();
    const clipboardContent = pasteFromClipboard();
    if (!clipboardContent) {
      toast.error("אין נתונים בלוח ההעתקה");
      return;
    }

    const { type: sourceType, data: sourceData } = clipboardContent;
    const isCompatible =
      sourceType === type ||
      ExamFieldMapper.getAvailableTargets(sourceType, [type]).includes(type);

    if (!isCompatible) {
      toast.error("נתונים לא תואמים");
      return;
    }

    const copiedData = ExamFieldMapper.copyData(
      sourceData as Record<string, unknown>,
      finalPrescriptionFormDataRef.current as Record<string, unknown>,
      sourceType,
      type,
    );

    Object.entries(copiedData).forEach(([key, value]) => {
      if (key !== "id" && value !== undefined) {
        handleFinalPrescriptionChange(
          key as keyof FinalPrescriptionExam,
          String(value),
        );
      }
    });

    toast.success("נתונים הודבקו בהצלחה");
  };

  const formRef = useRef<HTMLFormElement>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const handleTabChange = (value: string) => {
    if (clientId && value !== "orders") {
      handleNavigationAttempt(() => {
        navigate({
          to: "/clients/$clientId",
          params: { clientId: String(clientId) },
          search: { tab: value },
        });
      });
    }
  };

  const openOrderRef = useRef(orderId);
  openOrderRef.current = orderId;
  const requestStock = () => apiClient.getOrderInventoryAllocations(isContactMode ? "contact" : "regular", Number(orderId))
    .catch((error: unknown) => ({ data: undefined, error: String(error), status: undefined }));
  const applyStock = (response: Awaited<ReturnType<typeof requestStock>>) => {
    const activeAllocations = ((response.error ? undefined : response.data?.items) || []).filter(
      (selection) =>
        selection.lifecycle_state !== "released" &&
        selection.lifecycle_state !== "detached",
    );
    storedSelectionsRef.current = activeAllocations;
    setInventorySelections(activeAllocations);
    inventorySelectionsRef.current = activeAllocations;
    setInventorySelectionsLoaded(!response.error);
    // An older server has no stock; any other failure must not read as "nothing is reserved".
    setStockLoadFailed(Boolean(response.error) && response.status !== 404 && response.status !== 405);
  };
  const retryStock = async () => {
    const response = await requestStock();
    if (openOrderRef.current === orderId) applyStock(response);
  };
  // A change made without knowing the reservations would release the order's other ones when it is saved.
  const stockReady = () => {
    if (stockLoadFailed) toast.error(t("orderWorkspace.stockLoadError"), { id: "order-stock" });
    return !stockLoadFailed;
  };

  const loadedWorkspaceKey = useRef<string>();
  const loadRun = useRef(0);
  const retryLoad = () => {
    loadedWorkspaceKey.current = undefined;
    setLoadAttempt((attempt) => attempt + 1);
  };
  useEffect(() => {
    if (workspace && loadedWorkspaceKey.current === workspace.key) return;
    if (workspace) loadedWorkspaceKey.current = workspace.key;
    baselineInitializedRef.current = false;
    const run = ++loadRun.current;
    const loadData = async () => {
      // An answer for an order that is no longer open must not reach the form.
      const fresh = async <T,>(request: Promise<T>) => {
        const value = await request;
        if (run !== loadRun.current) throw new Error("stale");
        return value;
      };
      try {
        setLoading(true);
        setLoadFailed(false);

        // Independent requests start together and are awaited where they are used, so the
        // page waits for the slowest one instead of their sum.
        const usersRequest = getAllUsers(undefined, true).catch(() => [] as User[]);
        const allocationsRequest = orderId ? requestStock() : null;
        const orderRequest: Promise<any> | null = orderId && !workspace?.record
          ? (isContactMode ? getContactLensOrderById(Number(orderId)) : getOrderById(Number(orderId)))
          : null;
        const billingRequest = orderId && !workspace
          ? (isContactMode ? getBillingByContactLensId(Number(orderId)) : getBillingByOrderId(Number(orderId)))
          : null;
        // Only counts the client's orders, so it does not stop this one from opening.
        const clientOrdersRequest = clientId ? getOrdersByClientId(Number(clientId)).catch(() => null) : null;
        // A request that fails while an earlier one is awaited is still reported where it is used.
        orderRequest?.catch(() => undefined);
        billingRequest?.catch(() => undefined);

        // Load users for display purposes
        const usersData = await fresh(usersRequest);
        setUsers(usersData);

        if (orderId) {
          setInventorySelectionsLoaded(false);
          applyStock(await fresh(allocationsRequest!));
        } else {
          applyStock({ data: { items: [] }, error: undefined, status: undefined });
        }

        if (orderId && !isContactMode) {
          const orderData = workspace?.record || await fresh(orderRequest!);
          setOrder((orderData as Order) || null);

          if (orderData) {
            // OptiTech orders keep their glasses type as the lens role; show it in the prescription's type field.
            const fp = withOptitechOrderGlassesType(
              (orderData as any).order_data?.["final-prescription"],
              (orderData as any).order_data,
            );
            if (fp) {
              setFinalPrescription(fp as FinalPrescriptionExam);
              setFinalPrescriptionFormData({
                ...(fp as FinalPrescriptionExam),
              });
            }
            const od = (orderData as any).order_data || {};
            const persistedTabs = Array.isArray(od.lens_frame_tabs)
              ? (od.lens_frame_tabs as LensFrameTab[])
              : [];
            if (persistedTabs.length > 0) {
              setLensFrameTab(
                hydrateLensFrameTab(persistedTabs[0], orderData.id!),
              );
            } else if (od.lens || od.frame) {
              setLensFrameTab(
                hydrateLensFrameTab(
                  {
                    id: `legacy-${orderData.id}`,
                    type: "רחוק",
                    lens: od.lens || {},
                    frame: od.frame || {},
                  },
                  orderData.id!,
                ),
              );
            } else {
              setLensFrameTab(createEmptyLensFrameTab("רחוק"));
            }
            if (od.details) {
              setOrderDetailsFormData(
                normalizeOrderDetails(
                  od.details as Partial<OrderDetails>,
                  orderData.id!,
                ),
              );
            }
            const billingData = workspace ? null : await fresh(billingRequest!);
            setBilling(billingData || null);
            if (billingData) {
              setBillingFormData((prev) => ({
                ...prev,
                ...billingData,
              }));
            }
            if (billingData && billingData.id) {
              const orderLineItemsData = await fresh(getOrderLineItemsByBillingId(
                billingData.id,
              ));
              console.log("Loaded line items from server:", orderLineItemsData);
              setOrderLineItems(orderLineItemsData || []);
            } else {
              console.log(
                "No billing found, resetting line items to empty array",
              );
              setOrderLineItems([]);
            }
          }
        } else if (orderId && isContactMode) {
          const clOrder = workspace?.record || await fresh(orderRequest!);
          if (clOrder) {
            setContactFormData({ ...clOrder });
            const od = (clOrder as any).order_data || {};
            if (od["contact-lens-exam"])
              setContactLensExamData({ ...(od["contact-lens-exam"] as any) });
            if (od["contact-lens-details"]) {
              setContactLensDetailsData({
                ...(od["contact-lens-details"] as any),
              });
            }
            if (od["keratometer-contact-lens"])
              setKeratoCLData({ ...(od["keratometer-contact-lens"] as any) });
            if (od["schirmer-test"])
              setSchirmerData({ ...(od["schirmer-test"] as any) });
            if (od["contact-lens-diameters"])
              setDiametersData({ ...(od["contact-lens-diameters"] as any) });
            const billingData = workspace ? null : await fresh(billingRequest!);
            setBilling(billingData || null);
            if (billingData) {
              setBillingFormData((prev) => ({
                ...prev,
                ...billingData,
              }));
            }
            if (billingData && billingData.id) {
              const orderLineItemsData = await fresh(getOrderLineItemsByBillingId(
                billingData.id,
              ));
              console.log(
                "Loaded CL line items from server:",
                orderLineItemsData,
              );
              setOrderLineItems(orderLineItemsData || []);
            } else {
              console.log(
                "No CL billing found, resetting line items to empty array",
              );
              setOrderLineItems([]);
            }
            setIsEditing(false);
          }
        } else if (examId) {
          const examData = await fresh(getExamById(Number(examId)).catch(() => undefined));
          setExam(examData || null);
        }

        // Load client's order index
        const allClientOrders = clientOrdersRequest && await fresh(clientOrdersRequest);
        if (allClientOrders) {
          const sortedOrders = [...allClientOrders].sort(
            (a, b) =>
              new Date(a.order_date).getTime() -
              new Date(b.order_date).getTime(),
          );

          if (isNewMode) {
            setClientOrderIndex(sortedOrders.length + 1);
          } else if (orderId) {
            const idx = sortedOrders.findIndex((o) => o.id === Number(orderId));
            if (idx !== -1) setClientOrderIndex(idx + 1);
          }
        }

        // Handle Import from Last Exam or Order
        if (isNewMode && importSourceId && importSourceType) {
          console.log(
            `Importing from ${importSourceType} with ID ${importSourceId}`,
          );
          // The prescription the order took from its source, to tell when there was none.
          let importedPrescription: Record<string, any> | null = null;
          if (importSourceType === "exam") {
            const pageData = await fresh(getExamPageData(Number(importSourceId)));
            if (!pageData) throw new Error("orderGroupSourceLoadError");
            if (pageData) {
              const exam = pageData.exam;
              // Set base fields
              if (exam.dominant_eye) {
                if (isContactMode) {
                  setContactFormData((prev: any) => ({
                    ...prev,
                    dominant_eye: exam.dominant_eye,
                  }));
                } else {
                  setFormData((prev) => ({
                    ...prev,
                    dominant_eye: exam.dominant_eye,
                  }));
                }
              }
              if (exam.user_id) {
                if (!isContactMode) {
                  setFormData((prev) => ({ ...prev, user_id: exam.user_id }));
                }
                setContactFormData((prev: any) => ({
                  ...prev,
                  user_id: exam.user_id,
                }));
              }

              // An imported OptiTech exam keeps some of what an order takes in its own blocks.
              const optitechFill = optitechExamOrderFill(pageData, selectedGlassesType);
              if (isContactMode) {
                const clExam = findExamComponentData(pageData, "contact-lens-exam");
                importedPrescription = clExam;
                if (clExam) setContactLensExamData({ ...clExam });

                const kerato = findExamComponentData(pageData, "keratometer-contact-lens") ?? optitechFill.keratometer;
                if (kerato) setKeratoCLData({ ...kerato });

                const schirmer = findExamComponentData(pageData, "schirmer-test");
                if (schirmer || optitechFill.schirmer) setSchirmerData({ ...(optitechFill.schirmer || {}), ...(schirmer || {}) });

                if (optitechFill.contactDetails) {
                  setContactLensDetailsData((prev: any) => ({ ...prev, ...optitechFill.contactDetails }));
                }

                const diam = findExamComponentData(pageData, "contact-lens-diameters");
                if (diam) setDiametersData({ ...diam });
              } else {
                const fp = findExamComponentData(pageData, "final-prescription");
                importedPrescription = fp;
                const additionSources =
                  extractAdditionAddSourcesFromExamPageData(pageData);
                // The type chosen when opening the order, else the one the OptiTech exam's glasses stand for.
                const glassesType = selectedGlassesType ?? optitechFill.glassesType;
                const selectedAdditionSource = glassesType && isAdditionAddType(glassesType)
                  ? additionSources[glassesType]
                  : undefined;

                if (optitechFill.lens) {
                  setLensFrameTab((prev) => ({ ...prev, lens: { ...prev.lens, ...optitechFill.lens } }));
                }
                if (optitechFill.lensNotes) {
                  setOrderDetailsFormData((prev) => ({
                    ...prev,
                    lens_order_notes: prev.lens_order_notes || optitechFill.lensNotes,
                  }));
                }

                if (fp || glassesType) {
                  const nextFinalPrescription = {
                    ...(fp || {}),
                    ...(Object.keys(additionSources).length > 0
                      ? { addition_add_sources: additionSources }
                      : {}),
                    ...(glassesType
                      ? { add_type: glassesType }
                      : {}),
                    ...(selectedAdditionSource?.r_ad !== undefined
                      ? { r_ad: selectedAdditionSource.r_ad }
                      : {}),
                    ...(selectedAdditionSource?.l_ad !== undefined
                      ? { l_ad: selectedAdditionSource.l_ad }
                      : {}),
                  } as FinalPrescriptionExam;

                  // Near and intermediate glasses: SPH is the far SPH plus the chosen addition.
                  const sphPatch = isSphAddType(glassesType)
                    ? sphWithAddition(
                        nextFinalPrescription as Record<string, unknown>,
                        glassesType,
                        // Without one in the Addition card, the prescription's own ADD, as when the type is changed on the order.
                        selectedAdditionSource ?? prescriptionAddSource(nextFinalPrescription as Record<string, unknown>),
                        Boolean(selectedAdditionSource),
                      )
                    : null;
                  if (sphPatch) {
                    Object.assign(nextFinalPrescription, sphPatch, {
                      ...(sphPatch.r_sph ? { r_sph: Number(sphPatch.r_sph) } : {}),
                      ...(sphPatch.l_sph ? { l_sph: Number(sphPatch.l_sph) } : {}),
                    });
                  }

                  importedPrescription = nextFinalPrescription;
                  setFinalPrescriptionFormData(nextFinalPrescription);
                }
              }
            }
          } else if (importSourceType === "order" || importSourceType === "order-prescription") {
            const prescriptionOnly = importSourceType === "order-prescription";
            let sourceOrder: any = workspace?.source?.order ?? null;
            if (sourceOrder) {
              // Given with the new order, unsaved changes included.
            } else if (isContactMode) {
              sourceOrder = await fresh(getContactLensOrderById(
                Number(importSourceId),
              ));
            } else {
              sourceOrder = await fresh(getOrderById(Number(importSourceId)));
            }

            if (!sourceOrder) {
              throw new Error(t("orderGroupSourceLoadError"));
            }

            if (sourceOrder) {
              // Set base fields
              if (!prescriptionOnly && sourceOrder.type) {
                if (isContactMode) {
                  setContactFormData((prev: any) => ({
                    ...prev,
                    type: sourceOrder.type,
                  }));
                } else {
                  setFormData((prev) => ({
                    ...prev,
                    type: sourceOrder.type,
                  }));
                }
              }
              if (!prescriptionOnly && sourceOrder.dominant_eye) {
                if (isContactMode) {
                  setContactFormData((prev: any) => ({
                    ...prev,
                    dominant_eye: sourceOrder.dominant_eye,
                  }));
                } else {
                  setFormData((prev) => ({
                    ...prev,
                    dominant_eye: sourceOrder.dominant_eye,
                  }));
                }
              }
              if (!prescriptionOnly && sourceOrder.user_id) {
                if (!isContactMode) {
                  setFormData((prev) => ({
                    ...prev,
                    user_id: sourceOrder.user_id,
                  }));
                }
                setContactFormData((prev) => ({
                  ...prev,
                  user_id: sourceOrder.user_id,
                }));
              }

              const od = sourceOrder.order_data || {};
              importedPrescription = isContactMode ? od["contact-lens-exam"] : withOptitechOrderGlassesType(od["final-prescription"], od);
              if (isContactMode) {
                if (od["contact-lens-exam"])
                  setContactLensExamData({ ...od["contact-lens-exam"] });
                // A new contact lens order from the last one takes its lenses too, not only the prescription.
                // Prices and the old order's scan record stay with the old order.
                if (od["contact-lens-details"]) {
                  const details = Object.fromEntries(
                    Object.entries(od["contact-lens-details"] as Record<string, unknown>).filter(
                      ([key]) => key !== "_scan_provenance" && !/price|cost|discount|total/.test(key),
                    ),
                  );
                  setContactLensDetailsData(details);
                }
                if (od["keratometer-contact-lens"])
                  setKeratoCLData({ ...od["keratometer-contact-lens"] });
                if (od["schirmer-test"])
                  setSchirmerData({ ...od["schirmer-test"] });
                if (od["contact-lens-diameters"])
                  setDiametersData({ ...od["contact-lens-diameters"] });
              } else {
                const sourcePrescription = withOptitechOrderGlassesType(od["final-prescription"], od);
                if (sourcePrescription)
                  setFinalPrescriptionFormData({ ...sourcePrescription });
                if (!prescriptionOnly && od.details) {
                  setOrderDetailsFormData((prev) =>
                    normalizeOrderDetails(
                      {
                        ...prev,
                        ...(od.details as Partial<OrderDetails>),
                      },
                      prev.order_id,
                    ),
                  );
                }

                if (
                  !prescriptionOnly &&
                  Array.isArray(od.lens_frame_tabs) &&
                  od.lens_frame_tabs.length > 0
                ) {
                  setLensFrameTab(
                    hydrateLensFrameTab(
                      {
                        ...(od.lens_frame_tabs[0] as LensFrameTab),
                        id: createLensFrameTabId(),
                      },
                      0,
                    ),
                  );
                }
              }
            }
          }
          if (isEmptyPrescription(importedPrescription, isContactMode ? "contact" : "glasses")) {
            toast.info(t(importSourceType === "exam" ? "orderImportExamNoPrescription" : "orderImportOrderNoPrescription"), {
              duration: 10000,
              action: { label: t("orderImportPullOlder"), onClick: () => setIsOlderSourceOpen(true) },
            });
          } else {
            toast.info("נתונים יובאו בהצלחה");
          }
        }

        if (isNewMode && !isContactMode) {
          const nextBagNumber = await fresh(getNextBagNumber(currentClinic?.id));
          suggestedBagNumber.current = nextBagNumber;
          setOrderDetailsFormData((prev) => ({
            ...prev,
            bag_number: nextBagNumber,
          }));
        }
      } catch (error) {
        if (run !== loadRun.current) return;
        console.error("Error loading data:", error);
        setLoadFailed(true);
      } finally {
        if (run === loadRun.current) setLoading(false);
      }
    };

    loadData();
  }, [
    clientId,
    orderId,
    examId,
    currentClinic?.id,
    isNewMode,
    isContactMode,
    selectedGlassesType,
    loadAttempt,
  ]);

  useEffect(() => {
    if (!loading && !baselineInitializedRef.current) {
      setBaseline();
    }
  }, [loading, setBaseline]);

  useEffect(() => {
    if (order && Object.keys(order).length > 0) {
      setFormData({ ...order });
    }

    if (billing) {
      setBillingFormData({ ...billing });
    }
    if (finalPrescription) {
      setFinalPrescriptionFormData({ ...finalPrescription });
    }
  }, [order, billing, finalPrescription]);

  const selectionFor = (component: InventoryComponent) =>
    inventorySelections.find((selection) => selection.component === component) ||
    null;

  const replaceSuggestedBillingLine = (
    previous: InventorySelection | null,
    variant: CatalogVariant | null,
    quantity: number,
    slot?: BillingSourceSlot,
  ) => {
    if (workspace && slot) { workspace.suggest(workspace.key, slot, variant, quantity); return; }
    setOrderLineItems((currentItems) => {
      const previousSku = previous?.variant?.sku;
      const previousDescription = previous?.variant?.display_name;
      const matchesPrevious = (item: OrderLineItem) =>
        previousSku
          ? item.sku === previousSku
          : Boolean(previousDescription && item.description === previousDescription);
      const sourceIndex = currentItems.findIndex(item => slot && item.source_slot === slot);
      const previousIndex = sourceIndex >= 0 ? sourceIndex : currentItems.findIndex(item =>
        !item.source_slot && previous && matchesPrevious(item));
      if (slot?.startsWith("lens_") && variant && currentItems[previousIndex]?.manually_edited) return currentItems;
      let nextItems = [...currentItems];

      if (!variant || variant.default_retail == null) {
        if (previousIndex >= 0) nextItems.splice(previousIndex, 1);
        orderLineItemsRef.current = nextItems;
        return nextItems;
      }

      const otherItems =
        previousIndex >= 0
          ? nextItems.filter((_, index) => index !== previousIndex)
          : nextItems;
      const billingCurrency = billingFormDataRef.current.currency || "ILS";
      if (otherItems.length > 0 && billingCurrency !== variant.currency) {
        toast.error(t("cannotMixCurrencies"));
        return currentItems;
      }
      if (!billingFormDataRef.current.id && otherItems.length === 0) {
        setBillingFormData((current) => ({
          ...current,
          currency: variant.currency,
        }));
      }

      const suggestedItem: OrderLineItem = {
        source_slot: slot,
        id:
          previousIndex >= 0
            ? nextItems[previousIndex].id
            : -(
                Math.max(
                  0,
                  ...nextItems.map((item) => Math.abs(item.id || 0)),
                ) + 1
              ),
        billings_id:
          previousIndex >= 0
            ? nextItems[previousIndex].billings_id
            : billingFormDataRef.current.id || 0,
        sku: variant.sku || "",
        description: variant.display_name,
        supplied_by: "חנות",
        supplied: false,
        price: variant.default_retail,
        quantity,
        discount: 0,
        line_total: Math.round(variant.default_retail * quantity * 100) / 100,
        currency: variant.currency,
      };
      if (previousIndex >= 0) nextItems[previousIndex] = suggestedItem;
      else nextItems.push(suggestedItem);
      orderLineItemsRef.current = nextItems;
      return nextItems;
    });
  };

  const commitInventorySelection = (
    component: InventoryComponent,
    variant: CatalogVariant,
    fulfillmentSource: FulfillmentSource,
    quantity: number,
    updateBilling = true,
  ) => {
    const previous =
      inventorySelectionsRef.current.find(
        (selection) => selection.component === component,
      ) || null;
    const nextSelection: InventorySelection = {
      component,
      variant_id: variant.id,
      quantity,
      fulfillment_source: fulfillmentSource,
      lifecycle_state:
        fulfillmentSource === "inventory" ? "reserved" : "supplier_ordered",
      variant,
    };
    const next = [
      ...inventorySelectionsRef.current.filter(
        (selection) => selection.component !== component,
      ),
      nextSelection,
    ];
    inventorySelectionsRef.current = next;
    setInventorySelections(next);
    if (updateBilling) replaceSuggestedBillingLine(previous, variant, quantity, component);
  };

  const clearInventorySelection = (component: InventoryComponent, keepPrice = false) => {
    if (!stockReady()) return false;
    const previous =
      inventorySelectionsRef.current.find(
        (selection) => selection.component === component,
      ) || null;
    if (previous?.lifecycle_state === "consumed") {
      toast.error("לא ניתן לשנות פריט מלאי לאחר מסירת ההזמנה");
      return false;
    }
    const next = inventorySelectionsRef.current.filter(
      (selection) => selection.component !== component,
    );
    inventorySelectionsRef.current = next;
    setInventorySelections(next);
    if (!keepPrice) replaceSuggestedBillingLine(previous, null, 1, component);
    else if (!workspace && previous) {
      setOrderLineItems(items => {
        if (items.some(item => item.source_slot === component)) return items;
        const index = items.findIndex(item => !item.source_slot && (previous.variant?.sku
          ? item.sku === previous.variant.sku
          : previous.variant?.display_name && item.description === previous.variant.display_name));
        if (index < 0) return items;
        const next = items.map((item, i) => i === index ? { ...item, source_slot: component } : item);
        orderLineItemsRef.current = next;
        return next;
      });
    }
    return true;
  };

  const handleFrameInventorySelect = (
    variant: CatalogVariant,
    fulfillmentSource: FulfillmentSource,
  ) => {
    if (!stockReady()) return;
    const attributes = variant.attributes || {};
    const numberOrUndefined = (value: unknown) => {
      const number = Number(value);
      return value === "" || value == null || Number.isNaN(number)
        ? undefined
        : number;
    };
    setLensFrameTab((current) => ({
      ...current,
      frame: {
        ...current.frame,
        manufacturer: variant.product.brand || undefined,
        model: variant.product.model,
        supplier:
          variant.product.preferred_supplier || current.frame.supplier,
        color: String(attributes.color || "") || undefined,
        width: numberOrUndefined(attributes.eye_size),
        bridge: numberOrUndefined(attributes.bridge),
        height: numberOrUndefined(attributes.height),
        length: numberOrUndefined(attributes.temple_length),
        supplied_by: "חנות",
      },
    }));
    commitInventorySelection("frame", variant, fulfillmentSource, 1);
  };

  const handleLensInventorySelect = (side: "right" | "left" | "both", variant: CatalogVariant, source: FulfillmentSource) => {
    if (!stockReady()) return;
    const sides = side === "both" ? ["right", "left"] as const : [side];
    if (sides.some(eye => inventorySelectionsRef.current.some(item => item.component === `lens_${eye}` && item.lifecycle_state === "consumed"))) {
      toast.error(t("orderWorkspace.consumedLens")); return;
    }
    let available = variant.balance?.available || 0;
    for (const eye of sides) {
      const attributes = variant.attributes || {};
      setLensFrameTab(current => ({ ...current, lens: { ...current.lens,
        [`${eye}_supplier`]: variant.product.preferred_supplier || "",
        [`${eye}_material`]: variant.product.material || "",
        [`${eye}_model`]: variant.product.model,
        [`${eye}_coating`]: String(attributes.coating || ""),
        [`${eye}_color`]: String(attributes.color || ""),
        [`${eye}_diameter`]: String(attributes.diameter || ""),
      } }));
      const fulfillment = source === "inventory" && available < 1 ? "supplier_ordered" : source;
      commitInventorySelection(`lens_${eye}`, variant, fulfillment, 1, side !== "both");
      if (fulfillment === "inventory") available--;
    }
    if (side === "both") replaceSuggestedBillingLine(null, variant, 2, "lens_both");
  };

  const handleLensInventoryClear = (side: "right" | "left" | "both", keepPrice = false) => {
    if (!stockReady()) return;
    const sides = side === "both" ? ["right", "left"] as const : [side];
    if (sides.some(eye => inventorySelectionsRef.current.some(item => item.component === `lens_${eye}` && item.lifecycle_state === "consumed"))) {
      toast.error(t("orderWorkspace.consumedLens")); return;
    }
    for (const eye of sides) clearInventorySelection(`lens_${eye}`, keepPrice);
    if (side === "both" && !keepPrice) replaceSuggestedBillingLine(null, null, 2, "lens_both");
  };

  const sourceBillingLines = workspace ? (workspace.lines || []).filter(item => item.source_client_key === workspace.key) : orderLineItems;
  const sourceLine = (slot: BillingSourceSlot) => sourceBillingLines.find(item => item.source_slot === slot);
  const sourcePrice = (slot: BillingSourceSlot) => sourceLine(slot)?.price ?? undefined;
  const billingCurrency = workspace?.currency || workspace?.lines?.[0]?.currency || billingFormData.currency || "ILS";
  const bothLensLine = sourceLine("lens_both");
  const rightLensLine = sourceLine("lens_right");
  const leftLensLine = sourceLine("lens_left");
  const lensBillingLayout = bothLensLine ? "both" : rightLensLine || leftLensLine ? "split" : undefined;
  const canCombineLensBilling = lensBillingLayout !== "split" || Boolean(mergeLensLines(rightLensLine, leftLensLine, true));
  const lensPrices = {
    right: rightLensLine?.price ?? bothLensLine?.price,
    left: leftLensLine?.price ?? bothLensLine?.price,
    both: bothLensLine && billingLineDisplayPrice(bothLensLine),
  };
  const handleLensBillingLayout = (split: boolean, explicit?: boolean) => {
    if (explicit) setLensFrameTab(current => ({ ...current, lens: { ...current.lens, billing_layout: split ? "split" : undefined } }));
    if (workspace?.setLensBillingLayout) workspace.setLensBillingLayout(workspace.key, split);
    else setOrderLineItems(current => setLensBillingLayout(current, undefined, split, true));
  };
  const setSourcePrice = (slot: BillingSourceSlot, value: string, description: string) => {
    if (value === "" && sourcePrice(slot) == null) return;
    const price = value === "" ? 0 : Number(value);
    if (!Number.isFinite(price) || price < 0) return;
    if (workspace?.setPrice) workspace.setPrice(workspace.key, slot, price, description);
    else setOrderLineItems(current => applySourcePrice(current, undefined, slot, price, description, billingCurrency));
  };

  const handleFramePriceChange = (value: string) => {
    const frame = lensFrameTab.frame;
    const description = [frame.manufacturer, frame.model, frame.color].filter(Boolean).join(" ") || t("orderWorkspace.frame");
    setSourcePrice("frame", value, description);
  };

  const handleLensPriceChange = (side: "right" | "left" | "both", value: string) => {
    const eye = side === "both" ? "right" : side;
    const variant = selectionFor(`lens_${eye}`)?.variant;
    const name = variant?.display_name || lensFrameTab.lens[`${eye}_model`] || t("orderWorkspace.lenses");
    setSourcePrice(`lens_${side}`, value, name);
  };

  const handleContactInventorySelect = (
    side: "right" | "left",
    variant: CatalogVariant,
    fulfillmentSource: FulfillmentSource,
  ) => {
    if (!stockReady()) return;
    const prefix = side === "right" ? "r" : "l";
    const component: InventoryComponent =
      side === "right" ? "contact_right" : "contact_left";
    const attributes = variant.attributes || {};
    const existingQuantity = Number(
      contactLensDetailsDataRef.current?.[`${prefix}_quantity`],
    );
    const quantity =
      Number.isInteger(existingQuantity) && existingQuantity > 0
        ? existingQuantity
        : 1;
    setContactLensDetailsData((current: any) => ({
      ...current,
      [`${prefix}_type`]: variant.product.product_type || "",
      [`${prefix}_model`]: variant.product.model,
      [`${prefix}_supplier`]:
        variant.product.preferred_supplier || current[`${prefix}_supplier`] || "",
      [`${prefix}_material`]: variant.product.material || "",
      [`${prefix}_color`]: attributes.color || "",
      [`${prefix}_quantity`]: quantity,
    }));
    commitInventorySelection(component, variant, fulfillmentSource, quantity);
  };

  const handleContactInventoryRelevantFieldChange = (
    field: string,
    value: unknown,
  ) => {
    const side = field.startsWith("r_")
      ? "right"
      : field.startsWith("l_")
        ? "left"
        : null;
    if (!side) return true;
    const suffix = field.slice(2);
    const identityFields = new Set([
      "type",
      "model",
      "supplier",
      "material",
      "color",
    ]);
    if (suffix !== "quantity" && !identityFields.has(suffix)) return true;
    if (!stockReady()) return false;

    const component: InventoryComponent =
      side === "right" ? "contact_right" : "contact_left";
    const selection =
      inventorySelectionsRef.current.find(
        (entry) => entry.component === component,
      ) || null;
    if (!selection) return true;
    const currentValue =
      contactLensExamDataRef.current?.[field] ??
      contactLensDetailsDataRef.current?.[field];
    if (String(currentValue ?? "") === String(value ?? "")) return true;
    if (selection.lifecycle_state === "consumed") {
      toast.error("לא ניתן לשנות פריט מלאי לאחר מסירת ההזמנה");
      return false;
    }
    if (suffix === "quantity") {
      const quantity = Number(value);
      if (!Number.isInteger(quantity) || quantity <= 0) {
        toast.error("כמות מלאי חייבת להיות מספר שלם וחיובי");
        return false;
      }
      commitInventorySelection(
        component,
        selection.variant!,
        selection.fulfillment_source,
        quantity,
      );
      return true;
    }
    clearInventorySelection(component);
    return true;
  };

  const applySavedInventoryAllocations = (saved: unknown) => {
    if (!Array.isArray(saved)) return inventorySelectionsRef.current;
    const active = (saved as InventorySelection[]).filter(
      (selection) =>
        selection.lifecycle_state !== "released" &&
        selection.lifecycle_state !== "detached",
    );
    const next = active.map((selection) => ({
      ...selection,
      variant:
        inventorySelectionsRef.current.find(
          (current) => current.variant_id === selection.variant_id,
        )?.variant || selection.variant,
    }));
    inventorySelectionsRef.current = next;
    storedSelectionsRef.current = next;
    setInventorySelections(next);
    return next;
  };

  const handleInputChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    const { name, value } = e.target;

    const numericFields = ["comb_va", "comb_high", "comb_pd"];
    if (numericFields.includes(name)) {
      const numValue = parseFloat(value);
      setFormData((prev) => ({
        ...prev,
        [name]: value === "" || isNaN(numValue) ? undefined : numValue,
      }));
    } else {
      setFormData((prev) => ({ ...prev, [name]: value }));
    }
  };

  const handleSelectChange = (value: string, name: string) => {
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleLensFieldChange = (field: keyof OrderLens, value: string) => {
    const side = field.startsWith("right_") ? "right" : field.startsWith("left_") ? "left" : null;
    if (side && !stockReady()) return;
    const selection = side && inventorySelectionsRef.current.find(item => item.component === `lens_${side}`);
    if (selection?.lifecycle_state === "consumed") { toast.error(t("orderWorkspace.consumedLens")); return; }
    if (side && selection && String(lensFrameTab.lens[field] ?? "") !== String(value ?? "")) clearInventorySelection(`lens_${side}`);
    setLensFrameTab((prev) => ({
      ...prev,
      lens: {
        ...prev.lens,
        [field]: value,
      },
    }));
  };

  useEffect(() => {
    const edit = () => { if (!loading && !isSaveInFlight && formRef.current?.getClientRects().length) setIsEditing(true); };
    window.addEventListener('prysm:scan-edit-order', edit);
    return () => window.removeEventListener('prysm:scan-edit-order', edit);
  }, [loading, isSaveInFlight]);

  const handleFrameFieldChange = (field: keyof Frame, value: string) => {
    if (field !== "warranty_expiration" && field !== "_scan_provenance") {
      if (!stockReady()) return;
      const currentFrameSelection =
        inventorySelectionsRef.current.find(
          (selection) => selection.component === "frame",
        ) || null;
      if (currentFrameSelection?.lifecycle_state === "consumed") {
        toast.error("לא ניתן לשנות מסגרת מהמלאי לאחר מסירת ההזמנה");
        return;
      }
      if (currentFrameSelection) clearInventorySelection("frame");
    }
    const numericFields: (keyof Frame)[] = [
      "bridge",
      "width",
      "height",
      "length",
    ];
    const processedValue =
      numericFields.includes(field) && value !== ""
        ? Number.isNaN(parseFloat(value))
          ? undefined
          : parseFloat(value)
        : value === ""
          ? undefined
          : value;

    setLensFrameTab((prev) => ({
      ...prev,
      frame: {
        ...prev.frame,
        [field]: processedValue,
      },
    }));
  };

  const handleOrderFieldChange = (field: keyof Order, rawValue: string) => {
    let processedValue: string | number | undefined = rawValue;

    const numericFields: (keyof Order)[] = ["comb_va", "comb_high", "comb_pd"];

    if (numericFields.includes(field)) {
      const val = parseFloat(rawValue);
      processedValue = rawValue === "" || isNaN(val) ? undefined : val;
    }

    setFormData((prev) => ({ ...prev, [field]: processedValue }));
  };

  const handleDeleteOrderLineItem = (id: number) => {
    if (id > 0) {
      setDeletedOrderLineItemIds((prev) => [...prev, id]);
    }
    setOrderLineItems((prev) => prev.filter((item) => item.id !== id));
  };

  const handleFinalPrescriptionChange = (
    field: keyof FinalPrescriptionExam,
    rawValue: string,
  ) => {
    let processedValue: string | number | undefined = rawValue;

    const numericFields: (keyof FinalPrescriptionExam)[] = [
      "r_sph",
      "l_sph",
      "r_cyl",
      "l_cyl",
      "r_ax",
      "l_ax",
      "r_pris",
      "l_pris",
      "r_ad",
      "l_ad",
      "r_pd_far",
      "l_pd_far",
      "r_pd_close",
      "l_pd_close",
      "r_pd",
      "l_pd",
      "r_high",
      "l_high",
      "r_diam",
      "l_diam",
      "comb_pd_far",
      "comb_pd_close",
      "comb_pd",
      "comb_high",
    ];
    const integerFields: (keyof FinalPrescriptionExam)[] = ["r_ax", "l_ax"];

    if (numericFields.includes(field)) {
      const val = parseFloat(rawValue);
      processedValue =
        rawValue === ""
          ? undefined
          : isIncompleteSignedNumber(rawValue)
            ? rawValue
            : isNaN(val)
              ? (field === "r_sph" || field === "l_sph" ? rawValue : undefined)
              : val;
    } else if (integerFields.includes(field)) {
      const val = parseInt(rawValue, 10);
      processedValue = rawValue === "" || isNaN(val) ? undefined : val;
    } else if (rawValue === "") {
      processedValue = undefined;
    }

    setFinalPrescriptionFormData((prev) => ({
      ...prev,
      [field]: processedValue,
    }));
  };

  const handleSave = async () => {
    // A form whose order did not load would be saved over the stored one.
    if (loading || loadFailed) return;
    console.log("Starting save process...");

    // Flush any pending updates from optimized components
    inputSyncManager.flush();

    // After flush, we MUST read from the refs because the local state variables
    // still hold the "old" values from the previous render.
    const currentFormData = formDataRef.current;
    const currentLensFrameTab = lensFrameTabRef.current;
    const currentOrderDetailsFormData = orderDetailsFormDataRef.current;
    const currentBillingFormData = billingFormDataRef.current;
    const currentFinalPrescriptionFormData =
      finalPrescriptionFormDataRef.current;
    const currentContactFormData = contactFormDataRef.current;
    const currentContactLensExamData = contactLensExamDataRef.current;
    const currentContactLensDetailsData = contactLensDetailsDataRef.current;
    const currentKeratoCLData = keratoCLDataRef.current;
    const currentSchirmerData = schirmerDataRef.current;
    const currentDiametersData = diametersDataRef.current;
    const currentOrderLineItems = orderLineItemsRef.current;
    const serializedInventorySelections = inventorySelectionsRef.current.map(
      ({ component, variant_id, quantity, fulfillment_source }) => ({
        component,
        variant_id,
        quantity,
        fulfillment_source,
      }),
    );
    const existingRegularOrderId =
      Number(currentFormData.id || order?.id || orderId) || undefined;
    const existingContactOrderId =
      Number((currentContactFormData as any).id || orderId) || undefined;

    if (!isContactMode) {
      if (!currentFormData.type) {
        toast.error("אנא בחר סוג הזמנה");
        return;
      }
    } else if (!currentContactFormData.type) {
      toast.error("אנא בחר סוג הזמנה");
      return;
    }

    if (!isNewMode) {
      const existingOrderId = isContactMode
        ? existingContactOrderId
        : existingRegularOrderId;
      if (!existingOrderId) {
        toast.error("לא ניתן לעדכן הזמנה ללא מזהה הזמנה");
        return;
      }
    }

    if (isSaveInFlight) return;

    setIsSaveInFlight(true);

    try {
      if (isContactMode) {
        const hasExam = Object.values(currentContactLensExamData || {}).some(
          (v) => v !== undefined && v !== null && v !== "",
        );
        const hasKerato = Object.values(currentKeratoCLData || {}).some(
          (v) => v !== undefined && v !== null && v !== "",
        );
        const hasSchirmer = Object.values(currentSchirmerData || {}).some(
          (v) => v !== undefined && v !== null && v !== "",
        );
        const hasDiam = Object.values(currentDiametersData || {}).some(
          (v) => v !== undefined && v !== null && v !== "",
        );
        const hasDetails = Object.values(
          currentContactLensDetailsData || {},
        ).some((v) => v !== undefined && v !== null && v !== "");

        const mergedOrderData: any = isNewMode
          ? {
              client_id: Number(clientId),
              clinic_id: currentClinic?.id,
              order_date: currentContactFormData.order_date,
              type: currentContactFormData.type,
              user_id: currentContactFormData.user_id,
              notes: currentContactFormData.notes,
              supplier_notes: currentContactFormData.supplier_notes,
              order_data: {
                ...(hasDetails
                  ? {
                      "contact-lens-details": {
                        ...currentContactLensDetailsData,
                      },
                    }
                  : {}),
                ...(hasExam
                  ? { "contact-lens-exam": { ...currentContactLensExamData } }
                  : {}),
                ...(hasKerato
                  ? { "keratometer-contact-lens": { ...currentKeratoCLData } }
                  : {}),
                ...(hasSchirmer
                  ? { "schirmer-test": { ...currentSchirmerData } }
                  : {}),
                ...(hasDiam
                  ? { "contact-lens-diameters": { ...currentDiametersData } }
                  : {}),
              },
            }
          : {
              ...(currentContactFormData as any),
              id: existingContactOrderId,
              order_data: {
                ...((currentContactFormData as any)?.order_data || {}),
                ...(hasDetails
                  ? {
                      "contact-lens-details": {
                        ...currentContactLensDetailsData,
                      },
                    }
                  : {}),
                ...(hasExam
                  ? { "contact-lens-exam": { ...currentContactLensExamData } }
                  : {}),
                ...(hasKerato
                  ? { "keratometer-contact-lens": { ...currentKeratoCLData } }
                  : {}),
                ...(hasSchirmer
                  ? { "schirmer-test": { ...currentSchirmerData } }
                  : {}),
                ...(hasDiam
                  ? { "contact-lens-diameters": { ...currentDiametersData } }
                  : {}),
              },
            };

        const hasBillingData = Object.entries(currentBillingFormData).some(
          ([field, value]) =>
            field !== "currency" && value !== undefined && value !== null && value !== "",
        );
        const shouldCreateBilling =
          hasBillingData || currentOrderLineItems.length > 0;
        const payload: any = {
          order: mergedOrderData,
          billing: shouldCreateBilling ? { ...currentBillingFormData } : null,
          line_items: currentOrderLineItems.map(
            ({ id, billings_id, ...rest }) => {
              if (!id || id <= 0) {
                return { ...rest } as any;
              }
              return { id, ...rest } as any;
            },
          ),
        };
        if (inventorySelectionsLoaded) {
          payload.inventory_selections = serializedInventorySelections;
        }
        console.log(
          "Contact lens order payload:",
          JSON.stringify(payload, null, 2),
        );
        console.log("Contact order line items count:", orderLineItems.length);
        console.log("Contact should create billing:", shouldCreateBilling);
        try {
          const upsertResult = await upsertContactLensOrderFull(payload);
          if (!upsertResult || !upsertResult.order) {
            toast.error("שגיאה בשמירת ההזמנה (שרת)");
            setIsEditing(true);
            return;
          }

          toast.success(
            isNewMode ? "הזמנה נשמרה בהצלחה" : "פרטי ההזמנה עודכנו בהצלחה",
          );
          setIsEditing(false);
          const updatedOrder = upsertResult.order as any;
          const updatedBilling = upsertResult.billing as any | undefined;
          const updatedLineItems =
            (upsertResult.line_items as any[] | undefined) || [];
          setContactFormData((prev: any) => ({ ...prev, ...updatedOrder }));
          const od = (updatedOrder as any).order_data || {};
          if (od["contact-lens-details"]) {
            setContactLensDetailsData({
              ...(od["contact-lens-details"] as any),
            });
          }
          if (od["contact-lens-exam"]) {
            setContactLensExamData({ ...(od["contact-lens-exam"] as any) });
          }
          if (od["keratometer-contact-lens"]) {
            setKeratoCLData({ ...(od["keratometer-contact-lens"] as any) });
          }
          if (od["schirmer-test"]) {
            setSchirmerData({ ...(od["schirmer-test"] as any) });
          }
          if (od["contact-lens-diameters"]) {
            setDiametersData({ ...(od["contact-lens-diameters"] as any) });
          }
          if (updatedBilling) {
            setBilling(updatedBilling);
            setBillingFormData((prev) => ({
              ...prev,
              ...(updatedBilling as any),
            }));
          }
          console.log(
            "Setting line items after save (contact):",
            updatedLineItems,
          );
          setOrderLineItems(updatedLineItems as any);
          setDeletedOrderLineItemIds([]);
          const nextInventorySelections = applySavedInventoryAllocations(
            upsertResult.inventory_allocations,
          );

          const nextBillingFormData = updatedBilling
            ? { ...billingFormData, ...(updatedBilling as any) }
            : billingFormData;
          const nextContactFormData = { ...contactFormData, ...updatedOrder };
          const nextContactLensExamData = od["contact-lens-exam"]
            ? { ...(od["contact-lens-exam"] as any) }
            : contactLensExamData;
          const nextContactLensDetailsData = od["contact-lens-details"]
            ? { ...(od["contact-lens-details"] as any) }
            : contactLensDetailsData;
          const nextKeratoCLData = od["keratometer-contact-lens"]
            ? { ...(od["keratometer-contact-lens"] as any) }
            : keratoCLData;
          const nextSchirmerData = od["schirmer-test"]
            ? { ...(od["schirmer-test"] as any) }
            : schirmerData;
          const nextDiametersData = od["contact-lens-diameters"]
            ? { ...(od["contact-lens-diameters"] as any) }
            : diametersData;

          setBaseline({
            isContactMode,
            formData: currentFormData,
            lensFrameTab: currentLensFrameTab,
            orderDetailsFormData: currentOrderDetailsFormData,
            billingFormData: nextBillingFormData,
            finalPrescriptionFormData: currentFinalPrescriptionFormData,
            contactFormData: nextContactFormData,
            contactLensExamData: nextContactLensExamData,
            contactLensDetailsData: nextContactLensDetailsData,
            keratoCLData: nextKeratoCLData,
            schirmerData: nextSchirmerData,
            diametersData: nextDiametersData,
            orderLineItems: updatedLineItems as any,
            deletedOrderLineItemIds: [],
            inventorySelections: nextInventorySelections === storedSelectionsRef.current ? null : nextInventorySelections,
          });

          syncSavedClientOrder(queryClient, {
            ...nextContactFormData,
            __contact: true,
          } as any);
          if (onSave) onSave(updatedOrder);
          if (isNewMode && clientId) {
            allowNavigationRef.current = true;
            navigate({
              to: "/clients/$clientId",
              params: { clientId: String(clientId) },
              search: { tab: "orders" },
            });
            setTimeout(() => {
              allowNavigationRef.current = false;
            }, 0);
          }
        } catch (error) {
          console.error("Error saving contact order:", error);
          const message = error instanceof Error ? error.message : "";
          toast.error(
            message.includes("Insufficient available stock")
              ? "המלאי השתנה ואין עוד כמות זמינה. פתח את בחירת הקטלוג ובחר הזמנה מספק."
              : message || "שגיאה בשמירת ההזמנה",
          );
          setIsEditing(true);
        }
        return;
      }

      const hasFinalPrescriptionData = Object.values(
        currentFinalPrescriptionFormData,
      ).some(
        (value) =>
          value !== undefined && value !== null && value !== "" && value !== 0,
      );
      const normalizedLensFrameTab = currentLensFrameTab?.id
        ? currentLensFrameTab
        : createEmptyLensFrameTab("רחוק");
      const activeLensFrameTabId = normalizedLensFrameTab.id;
      const existingRegularOrderData = {
        ...((order as any)?.order_data || {}),
      } as Record<string, unknown>;
      delete existingRegularOrderData.lens;
      delete existingRegularOrderData.frame;

      const normalizedOrderDetails = normalizeOrderDetails(
        currentOrderDetailsFormData,
        currentOrderDetailsFormData.order_id,
      );
      const mergedOrderData = isNewMode
        ? {
            client_id: Number(clientId),
            clinic_id: currentClinic?.id,
            order_date: currentFormData.order_date,
            type: currentFormData.type,
            dominant_eye: currentFormData.dominant_eye,
            user_id: currentFormData.user_id,
            comb_va: currentFormData.comb_va,
            comb_high: currentFormData.comb_high,
            comb_pd: currentFormData.comb_pd,
            order_data: {
              ...(hasFinalPrescriptionData
                ? {
                    "final-prescription": {
                      ...currentFinalPrescriptionFormData,
                    },
                  }
                : {}),
              lens_frame_tabs: [
                {
                  ...normalizedLensFrameTab,
                  lens: { ...normalizedLensFrameTab.lens },
                  frame: { ...normalizedLensFrameTab.frame },
                },
              ],
              active_lens_frame_tab_id: activeLensFrameTabId,
              details: { ...normalizedOrderDetails },
            },
          }
        : {
            ...(currentFormData as Order),
            id: existingRegularOrderId,
            order_date: currentFormData.order_date,
            type: currentFormData.type,
            dominant_eye: currentFormData.dominant_eye,
            user_id: currentFormData.user_id,
            comb_va: currentFormData.comb_va,
            comb_high: currentFormData.comb_high,
            comb_pd: currentFormData.comb_pd,
            order_data: {
              ...existingRegularOrderData,
              ...(hasFinalPrescriptionData
                ? {
                    "final-prescription": {
                      ...currentFinalPrescriptionFormData,
                    },
                  }
                : {}),
              lens_frame_tabs: [
                {
                  ...normalizedLensFrameTab,
                  lens: { ...normalizedLensFrameTab.lens },
                  frame: { ...normalizedLensFrameTab.frame },
                },
              ],
              active_lens_frame_tab_id: activeLensFrameTabId,
              details: { ...normalizedOrderDetails },
            },
          };

      const hasBillingData = Object.entries(currentBillingFormData).some(
        ([field, value]) =>
          field !== "currency" && value !== undefined && value !== null && value !== "",
      );
      const shouldCreateBilling =
        hasBillingData || currentOrderLineItems.length > 0;
      const payload: any = {
        order: mergedOrderData,
        billing: shouldCreateBilling ? { ...currentBillingFormData } : null,
        line_items: currentOrderLineItems.map(
          ({ id, billings_id, ...rest }) => {
            if (!id || id <= 0) {
              return { ...rest } as any;
            }
            return { id, ...rest } as any;
          },
        ),
      };
      if (inventorySelectionsLoaded) {
        payload.inventory_selections = serializedInventorySelections;
      }

      console.log("Regular order payload:", JSON.stringify(payload, null, 2));
      console.log("Order line items count:", orderLineItems.length);
      console.log("Should create billing:", shouldCreateBilling);
      console.log("Billing form data:", billingFormData);

      try {
        const upsertResult = await upsertOrderFull(payload);
        console.log("Regular order upsert result:", upsertResult);
        if (!upsertResult || !upsertResult.order) {
          toast.error("שגיאה בשמירת ההזמנה (שרת)");
          setIsEditing(true);
          return;
        }

        toast.success(
          isNewMode ? "הזמנה נשמרה בהצלחה" : "פרטי ההזמנה עודכנו בהצלחה",
        );
        setIsEditing(false);
        const updatedOrder = upsertResult.order as Order;
        const updatedBilling = upsertResult.billing as Billing | undefined;
        const updatedLineItems =
          (upsertResult.line_items as OrderLineItem[] | undefined) || [];
        console.log("Updated billing:", updatedBilling);
        console.log("Updated line items:", updatedLineItems);
        console.log("Updated line items length:", updatedLineItems.length);

        // Merge server response with local state to prevent rollback/data loss
        // We trust the server for IDs and system fields, but we trust local state (formData)
        // for the content fields we just edited, in case the server response is stale.
        const od = (updatedOrder as any).order_data || {};
        const nextLensFrameTabSource = Array.isArray(od.lens_frame_tabs)
          ? (od.lens_frame_tabs[0] as LensFrameTab | undefined)
          : undefined;
        const nextLensFrameTab = hydrateLensFrameTab(
          nextLensFrameTabSource || normalizedLensFrameTab,
          updatedOrder.id!,
        );

        const nextOrderDetailsFormData = normalizeOrderDetails(
          {
            ...(od.details || {}),
            ...currentOrderDetailsFormData,
          } as Partial<OrderDetails>,
          updatedOrder.id!,
        );

        const fp2 = od["final-prescription"];
        const nextFinalPrescriptionFormData = {
          ...((fp2 as FinalPrescriptionExam) || {}),
          ...currentFinalPrescriptionFormData,
        } as FinalPrescriptionExam;
        const {
          lens: _legacyLens,
          frame: _legacyFrame,
          ...odWithoutLegacy
        } = od as Record<string, unknown>;

        const nextOrderData = {
          ...odWithoutLegacy,
          lens_frame_tabs: [nextLensFrameTab],
          active_lens_frame_tab_id: nextLensFrameTab.id,
          details: nextOrderDetailsFormData,
          "final-prescription": nextFinalPrescriptionFormData,
        };

        const nextFormData = {
          ...updatedOrder,
          ...currentFormData, // Local overrides
          id: updatedOrder.id!,
          order_data: nextOrderData,
        } as Order;

        setOrder(nextFormData);
        setFormData(nextFormData);

        setLensFrameTab(nextLensFrameTab);
        setOrderDetailsFormData(nextOrderDetailsFormData);

        if (fp2 || Object.keys(currentFinalPrescriptionFormData).length > 0) {
          setFinalPrescription(nextFinalPrescriptionFormData);
          setFinalPrescriptionFormData(nextFinalPrescriptionFormData);
        }

        if (updatedBilling) {
          setBilling(updatedBilling as any);
          setBillingFormData((prev) => ({
            ...prev,
            ...(updatedBilling as any),
          }));
        }
        console.log(
          "Setting line items after save (regular):",
          updatedLineItems,
        );
        setOrderLineItems(updatedLineItems);
        setDeletedOrderLineItemIds([]);
        const nextInventorySelections = applySavedInventoryAllocations(
          upsertResult.inventory_allocations,
        );

        const nextBillingFormData = updatedBilling
          ? { ...billingFormData, ...(updatedBilling as any) }
          : billingFormData;

        setBaseline({
          isContactMode,
          formData: nextFormData,
          lensFrameTab: nextLensFrameTab,
          orderDetailsFormData: nextOrderDetailsFormData,
          billingFormData: nextBillingFormData,
          finalPrescriptionFormData: nextFinalPrescriptionFormData,
          contactFormData,
          contactLensExamData,
          contactLensDetailsData,
          keratoCLData,
          schirmerData,
          diametersData,
          orderLineItems: updatedLineItems,
          deletedOrderLineItemIds: [],
          inventorySelections: nextInventorySelections === storedSelectionsRef.current ? null : nextInventorySelections,
        });

        syncSavedClientOrder(queryClient, nextFormData);
        if (onSave) onSave(updatedOrder);
        if (isNewMode && clientId) {
          allowNavigationRef.current = true;
          navigate({
            to: "/clients/$clientId",
            params: { clientId: String(clientId) },
            search: { tab: "orders" },
          });
          setTimeout(() => {
            allowNavigationRef.current = false;
          }, 0);
        }
      } catch (error) {
        console.error("Error saving regular order:", error);
        const message = error instanceof Error ? error.message : "";
        toast.error(
          message.includes("Insufficient available stock")
            ? "המלאי השתנה ואין עוד כמות זמינה. פתח את בחירת הקטלוג ובחר הזמנה מספק."
            : message || "שגיאה בשמירת ההזמנה",
        );
        setIsEditing(true);
      }
    } finally {
      setIsSaveInFlight(false);
    }
  };

  useKeyboardSave({
    enabled: !workspace && !loading && !loadFailed && (isEditing || isNewMode),
    isSaving: isSaveInFlight,
    canSave: Boolean(currentClinic?.id && currentUser),
    onSave: handleSave,
  });

  const handleExportDocx = async () => {
    if (isExportInFlight) return;

    try {
      const orderIdToExport = Number(
        isContactMode ? contactFormData?.id || orderId : formData?.id || order?.id || orderId,
      );
      if (!orderIdToExport) {
        toast.error("לא ניתן לייצא הזמנה לפני שמירה");
        return;
      }

      setIsExportInFlight(true);
      await exportOrderToDocx({
        orderId: orderIdToExport,
        kind: isContactMode ? "contact" : "regular",
      });
      toast.success("הדוח יוצא בהצלחה");
    } catch (error) {
      console.error("Error exporting DOCX:", error);
      toast.error("שגיאה ביצירת הדוח");
    } finally {
      setIsExportInFlight(false);
    }
  };

  const handleExportPdf = async () => {
    if (isPdfExportInFlight) return;

    try {
      const orderIdToExport = Number(
        isContactMode ? contactFormData?.id || orderId : formData?.id || order?.id || orderId,
      );
      if (!orderIdToExport) {
        toast.error("לא ניתן לייצא הזמנה לפני שמירה");
        return;
      }

      setIsPdfExportInFlight(true);
      const result = await exportOrderToPdf({
        orderId: orderIdToExport,
        kind: isContactMode ? "contact" : "regular",
      });
      if (result.success) {
        toast.success("PDF נוצר בהצלחה");
      } else if (!result.canceled) {
        throw new Error(result.error || "PDF export failed");
      }
    } catch (error) {
      console.error("Error exporting PDF:", error);
      toast.error("שגיאה ביצירת PDF");
    } finally {
      setIsPdfExportInFlight(false);
    }
  };

  const handlePrintPdf = async () => {
    if (isPrintInFlight) return;

    try {
      const orderIdToExport = Number(
        isContactMode ? contactFormData?.id || orderId : formData?.id || order?.id || orderId,
      );
      if (!orderIdToExport) {
        toast.error("לא ניתן להדפיס הזמנה לפני שמירה");
        return;
      }

      setIsPrintInFlight(true);
      await printOrderPdf({
        orderId: orderIdToExport,
        kind: isContactMode ? "contact" : "regular",
      });
    } catch (error) {
      console.error("Error printing PDF:", error);
      toast.error("שגיאה בהדפסה");
    } finally {
      setIsPrintInFlight(false);
    }
  };

  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  useEffect(() => {
    if (workspace) setIsEditing(workspace.editing);
  }, [workspace?.editing]);

  useEffect(() => {
    if (!workspace) return;
    const snapshot = () => ({
      formData: formDataRef.current, contactFormData: contactFormDataRef.current,
      lensFrameTab: lensFrameTabRef.current, orderDetailsFormData: orderDetailsFormDataRef.current,
      finalPrescriptionFormData: finalPrescriptionFormDataRef.current,
      contactLensExamData: contactLensExamDataRef.current, contactLensDetailsData: contactLensDetailsDataRef.current,
      keratoCLData: keratoCLDataRef.current, schirmerData: schirmerDataRef.current, diametersData: diametersDataRef.current,
      inventorySelections: inventorySelectionsRef.current, inventorySelectionsLoaded,
      bagNumberSuggested: suggestedBagNumber.current !== undefined,
    });
    workspace.register(workspace.key, {
      ready: !loading && !loadFailed,
      serialize: () => serializeEntry(workspaceRef.current!, snapshot()),
      stockChanged: () => inventorySelectionsRef.current !== storedSelectionsRef.current,
      applySaved: entry => {
        const saved = entry.order;
        const data = saved.order_data || {};
        if (isContactMode) {
          setContactFormData(previous => ({ ...previous, ...saved }));
          setContactLensExamData(previous => ({ ...previous, ...(data['contact-lens-exam'] || {}) }));
          setContactLensDetailsData(previous => ({ ...previous, ...(data['contact-lens-details'] || {}) }));
          setKeratoCLData(previous => ({ ...previous, ...(data['keratometer-contact-lens'] || {}) }));
          setSchirmerData(previous => ({ ...previous, ...(data['schirmer-test'] || {}) }));
          setDiametersData(previous => ({ ...previous, ...(data['contact-lens-diameters'] || {}) }));
        } else {
          // Set the form copies too: left to the [order] effect they change a render later, after the
          // workspace has taken its saved baseline, and the saved order reads as unsaved changes.
          setOrder(saved as Order);
          setFormData({ ...(saved as Order) });
          const savedPrescription = withOptitechOrderGlassesType(data['final-prescription'], data);
          if (savedPrescription) {
            setFinalPrescription(savedPrescription);
            setFinalPrescriptionFormData({ ...savedPrescription });
          }
          if (data.lens_frame_tabs?.[0]) setLensFrameTab(hydrateLensFrameTab(data.lens_frame_tabs[0], saved.id));
          // The server numbers an order whose suggested number was taken meanwhile; say so, the bag is marked by hand.
          const shownNumber = orderDetailsFormDataRef.current.bag_number;
          if (data.details?.bag_number && data.details.bag_number !== shownNumber && (suggestedBagNumber.current || shownNumber == null))
            toast.info(t("orderWorkspace.bagNumberAssigned", { number: data.details.bag_number }));
          suggestedBagNumber.current = undefined;
          if (data.details) setOrderDetailsFormData(normalizeOrderDetails(data.details, saved.id));
        }
        if (entry.inventory_selections) applySavedInventoryAllocations(entry.inventory_selections);
      },
      setMetadata: patch => {
        if (isContactMode) setContactFormData((previous: any) => ({ ...previous, ...patch }));
        else setFormData(previous => ({ ...previous, ...patch }));
      },
    });
    return () => workspace.register(workspace.key, null);
  }, [workspace?.key, workspace?.register, loading, loadFailed, inventorySelectionsLoaded, isContactMode]);

  useEffect(() => {
    if (workspace && !loading) workspace.onChange(workspace.key, getSerializedState());
  }, [workspace?.key, workspace?.onChange, loading, getSerializedState]);

  const olderSourceModal = isOlderSourceOpen && clientId ? (
    <OrderPrescriptionSourceModal
      source={{ clientId: Number(clientId) }}
      kind={isContactMode ? "contact" : "glasses"}
      onClose={() => setIsOlderSourceOpen(false)}
      onChange={(field, value) =>
        isContactMode
          ? setContactLensExamData((previous: any) => ({ ...previous, [field]: value }))
          : handleFinalPrescriptionChange(field as keyof FinalPrescriptionExam, value)
      }
    />
  ) : null;
  const loadError = <LoadError message={t("orderGroupLoadError")} onRetry={retryLoad} className="flex-1 py-16" />;
  const stockError = stockLoadFailed ? <LoadError message={t("orderWorkspace.stockLoadError")} onRetry={() => void retryStock()} className="shrink-0 border-b" /> : null;

  if (workspace) {
    if (workspace.active === false) return null;
    if (loadFailed) return loadError;
    if (loading) return <OrderSheetSkeleton />;
    return <>{olderSourceModal}{stockError}{isContactMode ? (
                <ContactOrderTab hideMetadata
                  formRef={formRef}
                  isEditing={isEditing}
                  users={users}
                  contactFormData={contactFormData}
                  setContactFormData={setContactFormData}
                  contactLensDetailsData={contactLensDetailsData}
                  setContactLensDetailsData={setContactLensDetailsData}
                  contactLensExamData={contactLensExamData}
                  setContactLensExamData={setContactLensExamData}
                  clinicId={Number(
                    contactFormData.clinic_id || currentClinic?.id || 0,
                  )}
                  rightInventorySelection={selectionFor("contact_right")}
                  leftInventorySelection={selectionFor("contact_left")}
                  onInventorySelect={handleContactInventorySelect}
                  onInventoryClear={(side) =>
                    clearInventorySelection(
                      side === "right" ? "contact_right" : "contact_left",
                    )
                  }
                  onInventoryRelevantFieldChange={
                    handleContactInventoryRelevantFieldChange
                  }
                  clientOrderIndex={clientOrderIndex}
                />
    ) : (
                <RegularOrderTab hideMetadata
                  formRef={formRef}
                  isEditing={isEditing}
                  users={users}
                  formData={formData}
                  setFormData={setFormData}
                  onSelectChange={handleSelectChange}
                  finalPrescriptionData={finalPrescriptionFormData}
                  onFinalPrescriptionChange={handleFinalPrescriptionChange}
                  currentCard={currentCard}
                  allRows={allRows}
                  clipboardSourceType={clipboardSourceType}
                  onToolboxClearData={() => toolboxActions.clearData(type)}
                  onToolboxCopy={handleCopy}
                  onToolboxPaste={handlePaste}
                  lensFrameTab={lensFrameTab}
                  onLensFieldChange={handleLensFieldChange}
                  onFrameFieldChange={handleFrameFieldChange}
                  framePrice={sourcePrice("frame")} billingCurrency={billingCurrency}
                  onFramePriceChange={handleFramePriceChange}
                  lensPrices={lensPrices} onLensPriceChange={handleLensPriceChange}
                  lensBillingLayout={lensBillingLayout} canCombineLensBilling={canCombineLensBilling} onLensBillingLayoutChange={handleLensBillingLayout}
                  lensInventory={inventorySelections} onLensInventorySelect={handleLensInventorySelect} onLensInventoryClear={handleLensInventoryClear} onLensInventoryUnlink={side => handleLensInventoryClear(side, true)}
                  selectedFrameInventory={selectionFor("frame")}
                  onFrameInventorySelect={handleFrameInventorySelect}
                  onFrameInventoryClear={() => clearInventorySelection("frame")} onFrameInventoryUnlink={() => clearInventorySelection("frame", true)}
                  orderDetailsFormData={orderDetailsFormData}
                  setOrderDetailsFormData={setOrderDetailsFormData}
                  clientOrderIndex={clientOrderIndex}
                />
    )}</>;
  }

  if (loadFailed) {
    return (
      <>
        <SiteHeader title={t("clients")} backLink="/clients" tabs={{ activeTab, onTabChange: handleTabChange }} />
        <ClientSpaceLayout>{loadError}</ClientSpaceLayout>
      </>
    );
  }

  if (loading || !currentClient) {
    return (
      <>
        <SiteHeader
          title="לקוחות"
          backLink="/clients"
          tabs={{
            activeTab,
            onTabChange: handleTabChange,
          }}
        />
        <ClientSpaceLayout>
          <div
            className="no-scrollbar mb-10 flex flex-1 flex-col p-4 lg:p-6"
            dir="rtl"
            style={{ scrollbarWidth: "none", msOverflowStyle: "none" }}
          >
            {!isContactMode ? (
              <>
                <div className="mb-5 flex items-center justify-between">
                  <Tabs defaultValue="order" dir="rtl">
                    <TabsList className="grid w-auto grid-cols-2">
                      <TabsTrigger value="order">הזמנה</TabsTrigger>
                      <TabsTrigger value="billing">חיובים</TabsTrigger>
                    </TabsList>
                  </Tabs>
                  <div className="flex gap-2">
                    {isNewMode && onCancel && (
                      <Button variant="outline" disabled>
                        ביטול
                      </Button>
                    )}
                    <Button variant="default" disabled>
                      {isNewMode
                        ? "שמור הזמנה"
                        : isEditing
                          ? "שמור שינויים"
                          : "ערוך הזמנה"}
                    </Button>
                  </div>
                </div>

                {/* Header card (order fields) */}
                <div className="mt-1">
                  <Skeleton className="h-23 w-full rounded-md" />
                </div>

                {/* Final Prescription big card */}
                <div className="mt-4">
                  <Skeleton className="h-51 w-full rounded-md" />
                </div>

                {/* Two side cards: Lens details + Frame details */}
                <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-11">
                  <Skeleton className="col-span-1 h-23 w-full rounded-md" />
                  <Skeleton className="col-span-5 h-84 w-full rounded-md" />
                  <Skeleton className="col-span-5 h-84 w-full rounded-md" />
                </div>
              </>
            ) : (
              <>
                <div className="mb-5 flex items-center justify-between">
                  <Tabs defaultValue="order" dir="rtl">
                    <TabsList className="grid w-auto grid-cols-2">
                      <TabsTrigger value="order">הזמנת עדשות</TabsTrigger>
                      <TabsTrigger value="billing">חיובים</TabsTrigger>
                    </TabsList>
                  </Tabs>
                  <div className="flex gap-2">
                    {isNewMode && onCancel && (
                      <Button variant="outline" disabled>
                        ביטול
                      </Button>
                    )}
                    <Button variant="default" disabled>
                      {isNewMode
                        ? "שמור הזמנה"
                        : isEditing
                          ? "שמור שינויים"
                          : "ערוך הזמנה"}
                    </Button>
                  </div>
                </div>

                {/* Header card (order fields) */}
                <div className="mt-2">
                  <Skeleton className="h-23 w-full rounded-md" />
                </div>

                {/* Contact lens details card */}
                <div className="mt-4">
                  <Skeleton className="h-40 w-full rounded-md" />
                </div>

                {/* Contact lens exam card */}
                <div className="mt-4">
                  <Skeleton className="h-50 w-full rounded-md" />
                </div>

                {/* Exams row: Keratometer (5/9), Schirmer (2/9), Diameters (2/9) */}
                <div className="mt-4 grid grid-cols-10 gap-4" dir="ltr">
                  <div className="col-span-9 lg:col-span-5">
                    <Skeleton className="h-50 w-full rounded-md" />
                  </div>
                  <div className="col-span-9 lg:col-span-2">
                    <Skeleton className="h-50 w-full rounded-md" />
                  </div>
                  <div className="col-span-9 lg:col-span-2">
                    <Skeleton className="h-50 w-full rounded-md" />
                  </div>
                  <div className="col-span-2 lg:col-span-1">
                    <Skeleton className="ml-3 h-25 rounded-md" />
                  </div>
                </div>
              </>
            )}
          </div>
        </ClientSpaceLayout>
      </>
    );
  }

  if (!isNewMode) {
    const showNotFound = isContactMode
      ? !Boolean((contactFormData as any)?.id)
      : !Boolean(order);
    if (showNotFound) {
      return (
        <>
          <SiteHeader
            title="לקוחות"
            backLink="/clients"
            tabs={{
              activeTab,
              onTabChange: handleTabChange,
            }}
          />
          <div className="flex h-full flex-col items-center justify-center">
            <h1 className="text-2xl">הזמנה לא נמצאה</h1>
          </div>
        </>
      );
    }
  }

  return (
    <>
      <SiteHeader
        title="לקוחות"
        backLink="/clients"
        clientBackLink={`/clients/${clientId}`}
        examInfo={isNewMode ? "הזמנה חדשה" : `הזמנה מס' ${orderId}`}
        hasUnsavedChanges={hasUnsavedChanges}
        tabs={{
          activeTab,
          onTabChange: handleTabChange,
        }}
      />
      <ClientSpaceLayout>
        <div
          className="no-scrollbar flex h-full min-h-0 flex-1 flex-col overflow-hidden p-4 lg:p-6"
          dir="rtl"
          style={{
            scrollbarWidth: "none",
            msOverflowStyle: "none",
            maxWidth: UI_CONFIG.pageMaxWidth,
            margin: "0 auto",
          }}
        >
          <Tabs
            defaultValue={isContactMode ? "contact" : "order"}
            className="h-full min-h-0 w-full flex-1"
            dir="rtl"
          >
            <div className="flex shrink-0 items-center justify-between">
              <TabsList className="grid w-auto grid-cols-2">
                {!isContactMode ? (
                  <TabsTrigger value="order">הזמנה</TabsTrigger>
                ) : (
                  <TabsTrigger value="contact">הזמנת עדשות</TabsTrigger>
                )}
                <TabsTrigger value="billing">חיובים</TabsTrigger>
              </TabsList>
              <div className="flex gap-2">
                {isNewMode && onCancel && (
                  <Button
                    variant="outline"
                    onClick={(e) => {
                      e.preventDefault();
                      handleNavigationAttempt(() => {
                        if (onCancel) onCancel();
                      });
                    }}
                  >
                    ביטול
                  </Button>
                )}
                {!isNewMode && (
                  <>
                    <ImportedSourceDataDialog
                      recordType={isContactMode ? "contact_lens_order" : "order"}
                      recordId={isContactMode ? (contactFormData as any)?.id : order?.id}
                    />
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={handlePrintPdf}
                      disabled={isPrintInFlight}
                      title="הדפסה"
                    >
                      {isPrintInFlight ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Printer className="h-4 w-4" />
                      )}
                    </Button>
                    <DropdownMenu dir="rtl">
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="outline"
                          size="icon"
                          disabled={isExportInFlight || isPdfExportInFlight}
                          title="הורדה"
                        >
                          {isExportInFlight || isPdfExportInFlight ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <FileDown className="h-4 w-4" />
                          )}
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={handleExportPdf}>
                          <FileDown className="ml-2 h-4 w-4" />
                          PDF
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={handleExportDocx}>
                          <FileText className="ml-2 h-4 w-4" />
                          DOCX
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                )}
                <Button
                  variant={isEditing ? "outline" : "default"}
                  disabled={isSaveInFlight}
                  className="h-9 px-4"
                  onClick={() => {
                    if (isNewMode || isEditing) {
                      handleSave();
                    } else {
                      setIsEditing(true);
                    }
                  }}
                >
                  {isSaveInFlight ? (
                    <Loader2 className="h-[18px] w-[18px] animate-spin" />
                  ) : isNewMode || isEditing ? (
                    <Save size={18} />
                  ) : (
                    <Edit size={18} />
                  )}
                </Button>
              </div>
            </div>

            {!isContactMode && (
              <TabsContent
                value="order"
                className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pb-14"
              >
                {stockError}
                <RegularOrderTab
                  formRef={formRef}
                  isEditing={isEditing}
                  users={users}
                  formData={formData}
                  setFormData={setFormData}
                  onSelectChange={handleSelectChange}
                  finalPrescriptionData={finalPrescriptionFormData}
                  onFinalPrescriptionChange={handleFinalPrescriptionChange}
                  currentCard={currentCard}
                  allRows={allRows}
                  clipboardSourceType={clipboardSourceType}
                  onToolboxClearData={() => toolboxActions.clearData(type)}
                  onToolboxCopy={handleCopy}
                  onToolboxPaste={handlePaste}
                  lensFrameTab={lensFrameTab}
                  onLensFieldChange={handleLensFieldChange}
                  onFrameFieldChange={handleFrameFieldChange}
                  framePrice={sourcePrice("frame")} billingCurrency={billingCurrency}
                  onFramePriceChange={handleFramePriceChange}
                  lensPrices={lensPrices} onLensPriceChange={handleLensPriceChange}
                  lensBillingLayout={lensBillingLayout} canCombineLensBilling={canCombineLensBilling} onLensBillingLayoutChange={handleLensBillingLayout}
                  lensInventory={inventorySelections} onLensInventorySelect={handleLensInventorySelect} onLensInventoryClear={handleLensInventoryClear} onLensInventoryUnlink={side => handleLensInventoryClear(side, true)}
                  selectedFrameInventory={selectionFor("frame")}
                  onFrameInventorySelect={handleFrameInventorySelect}
                  onFrameInventoryClear={() => clearInventorySelection("frame")} onFrameInventoryUnlink={() => clearInventorySelection("frame", true)}
                  orderDetailsFormData={orderDetailsFormData}
                  setOrderDetailsFormData={setOrderDetailsFormData}
                  clientOrderIndex={clientOrderIndex}
                />
              </TabsContent>
            )}

            {isContactMode && (
              <TabsContent
                value="contact"
                className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pb-14"
              >
                {stockError}
                <ContactOrderTab
                  formRef={formRef}
                  isEditing={isEditing}
                  users={users}
                  contactFormData={contactFormData}
                  setContactFormData={setContactFormData}
                  contactLensDetailsData={contactLensDetailsData}
                  setContactLensDetailsData={setContactLensDetailsData}
                  contactLensExamData={contactLensExamData}
                  setContactLensExamData={setContactLensExamData}
                  clinicId={Number(
                    contactFormData.clinic_id || currentClinic?.id || 0,
                  )}
                  rightInventorySelection={selectionFor("contact_right")}
                  leftInventorySelection={selectionFor("contact_left")}
                  onInventorySelect={handleContactInventorySelect}
                  onInventoryClear={(side) =>
                    clearInventorySelection(
                      side === "right" ? "contact_right" : "contact_left",
                    )
                  }
                  onInventoryRelevantFieldChange={
                    handleContactInventoryRelevantFieldChange
                  }
                  clientOrderIndex={clientOrderIndex}
                />
              </TabsContent>
            )}

            <TabsContent
              value="billing"
              className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pb-14"
            >
              <BillingTab
                billingFormData={billingFormData}
                setBillingFormData={setBillingFormData}
                orderLineItems={orderLineItems}
                setOrderLineItems={setOrderLineItemsWithLogging}
                isEditing={isEditing}
                handleDeleteOrderLineItem={handleDeleteOrderLineItem}
                terminalChargeDisabled={isEditing}
              />
            </TabsContent>
          </Tabs>
        </div>
      </ClientSpaceLayout>
      {olderSourceModal}
      <UnsavedChangesDialog
        open={showUnsavedDialog}
        onConfirm={handleUnsavedConfirm}
        onCancel={handleUnsavedCancel}
      />
    </>
  );
}

export default function OrderDetailPage(props: OrderDetailPageProps = {}) {
  return <OrderGroupGate {...props} />;
}

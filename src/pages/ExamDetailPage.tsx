import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LoadError } from "@/components/LoadError";
import { SaveStatus } from "@/components/SaveStatus";
import { useLayoutWidth } from "@/hooks/exam/useLayoutWidth";
import { useExamContentZoom } from "@/hooks/exam/useExamContentZoom";
import { inputSyncManager } from "@/lib/input-sync-manager";
import React, {
  useState,
  useRef,
  useEffect,
  useCallback,
  useMemo,
  useLayoutEffect,
} from "react";
import { useParams, useNavigate, useSearch } from "@tanstack/react-router";
import { SiteHeader } from "@/components/site-header";
import { findLatestContactLensOrderLenses, fillOldContactLenses } from "@/lib/old-contact-lenses-source";
import { examPageDataQueryKey, getExamPageData, getExamsByClientId } from "@/lib/db/exams-db";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getOrdersByClientId } from "@/lib/db/orders-db";
import { isProductsOrder } from "@/lib/products-order";
import { OpticalExam, Client, ExamLayout } from "@/lib/db/schema-interface";
import { getAllExamLayouts, getExamLayoutById } from "@/lib/db/exam-layouts-db";
import { Button } from "@/components/ui/button";
import { Edit, Save, Loader2 } from "lucide-react";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import { useUser } from "@/contexts/UserContext";
import {
  createDetailProps,
  DetailProps,
} from "@/components/exam/ExamCardRenderer";
import { createToolboxActions } from "@/components/exam/ExamToolbox";
import { examComponentRegistry } from "@/lib/exam-component-registry";
import { hasTabContent, type ExamComponentType } from "@/lib/exam-field-mappings";
import { getClipboardContentType } from "@/lib/exam-clipboard";
import { ClientSpaceLayout } from "@/layouts/ClientSpaceLayout";
import { useClientSidebar } from "@/contexts/ClientSidebarContext";
import { apiClient } from "@/lib/api-client";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { useUnsavedChanges } from "@/hooks/shared/useUnsavedChanges";
import { useKeyboardSave } from "@/hooks/shared/useKeyboardSave";
import { useRowWidthTracking } from "@/hooks/shared/useRowWidthTracking";
import { ExamBreadcrumbFields } from "@/components/exam/ExamBreadcrumbFields";
import { useAppLocale } from "@/localization/use-app-locale";
import { useTranslation } from "react-i18next";
import { hasOpticPlusLayout, importedExamName } from '@/lib/opticplus-cards';
import { LayoutSelectorDropdown } from "@/components/exam/LayoutSelectorDropdown";
import { ImportedSourceDataDialog } from "@/components/migration/ImportedSourceDataDialog";
import { ExamDetailPageProps, CardRow, LayoutTab } from "./exam-detail/types";
import { pageConfig } from "./exam-detail/constants";
import {
  flattenExamLayouts,
  collectLeafLayouts,
  sortKeysDeep,
  normalizeFieldValue,
  shallowEqual,
  isNonEmptyComponent,
  parseLayoutData,
  serializeGridLayoutData,
  type GridLayoutItem,
  legacyRowsToGridItems,
  VIRTUAL_FULL_DATA_TAB_ID,
  isVirtualFullDataTabId,
  isPersistableLayoutTab,
  resolveFullDataSourceInstanceId,
} from "./exam-detail/utils";
import {
  EXAM_DATA_UI_KEY,
  ensureLayoutDataForRows,
  getTabsForCard,
} from "@/lib/exam-ui-metadata";

// Import new hooks
import { useLayoutTabs } from "@/hooks/exam/useLayoutTabs";
import { IMPORTED_COPY_FLAG, seedLayoutFromImportedData } from "@/lib/imported-exam-seed";
import { fillPd, hasPd, hasPdCard, isOldGlassesCard, parsePdField, readPd, spreadPd, withOldGlassesTab, withoutSharedPd, type PdEdit, type PdValues } from "@/lib/exam-pd";
import { findLatestPd } from "@/lib/client-latest-pd";
import { inheritedDominantEye } from "@/lib/inherited-dominant-eye";
import { normalizeDominantEye } from "@/hooks/client/useClientDominantEye";
import { examPageView } from "@/lib/optitech-exam-notes";
import { useCoverTestTabs } from "@/hooks/exam/useCoverTestTabs";
import { useOldRefractionTabs } from "@/hooks/exam/useOldRefractionTabs";
import { useExamClipboard } from "@/hooks/exam/useExamClipboard";
import { useExamSave, type ExamSession } from "@/hooks/exam/useExamSave";
import { useExamRecovery, type ExamCopy } from "@/hooks/exam/useExamRecovery";
import { ExamRecoveryNotice } from "@/components/recovery/ExamRecoveryNotice";
import { diffExamDraft, draftAsPage, hasExamChanges, mergeExamChanges, type ExamPage } from "@/lib/exam-draft";
import { clashToConflict } from "@/lib/exam-draft-labels";
import { askSaveConflicts } from "@/lib/save-conflicts";
import { clientFullName } from "@/lib/client-name";
import { isRoleAtLeast, ROLE_LEVELS } from "@/lib/role-levels";

// Import new components
import {
  ExamLoadingState,
  ExamNotFoundState,
} from "@/components/exam/ExamLoadingState";
import { ExamLayoutTabs, examLayoutFolderTabStyle } from "@/components/exam/ExamLayoutTabs";
import { OptitechExamTabs } from "@/components/exam/OptitechExamTabs";
import { SoftopticExamTabs } from "@/components/exam/SoftopticExamTabs";
import { buildSoftopticFitTabs, buildSoftopticTabs, defaultSoftopticTab, oldRefTabId, type SoftopticTabKey } from "@/lib/softoptic-exam-tabs";
import { SoftopticContactLensTab } from "@/components/exam/SoftopticContactLensTab";
import { packSoftopticCards } from "@/lib/softoptic-exam-layout";
import { SoftopticContactCheckList, type SoftopticContactEntry } from "@/components/exam/SoftopticContactCheckList";
import { optitechExamKind } from "@/lib/optitech-exam-tabs";
import { ExamLayoutRenderer } from "@/components/exam/ExamLayoutRenderer";

// Sync imports
import { PrismAxisCompatibility } from "@/lib/prism-axis-compatibility";
import { ExamSyncManager } from "@/lib/exam-sync/ExamSyncManager";
import { SubjectiveToFinalSyncRule } from "@/lib/exam-sync/rules/SubjectiveToFinalSyncRule";
import { SyncContext } from "@/lib/exam-sync/types";
import {
  extractAdditionAddSourcesFromExamData,
  getAdditionAddTypeOptions,
  type AdditionAddSourceMap,
  type AdditionAddType,
  type OrderGlassesType,
} from "@/lib/addition-add-sources";
import { ExamOrderMenu } from "@/components/exam/ExamOrderMenu";
import { buildFullDataLayoutDataFromExamData } from "./exam-detail/imported-layout";

function makeImportedExamView(data: Record<string, any>, instanceId: number, softoptic: boolean) {
  const sources: Record<string, number> = {};
  const bucket = Object.fromEntries(Object.entries(data).map(([key, value]) => {
    if (!value || typeof value !== "object") return [key, value];
    sources[key] = instanceId;
    return [key, { ...value, layout_instance_id: VIRTUAL_FULL_DATA_TAB_ID, source_layout_instance_id: instanceId }];
  }));
  const layout = parseLayoutData(buildFullDataLayoutDataFromExamData(data, softoptic));
  return { sources, bucket, layout };
}

/** A layout tab the exam was recorded in, as opposed to one drawn from imported data. */
const isOwnLayoutTab = (tab: LayoutTab) => isPersistableLayoutTab(tab) && !tab.instance_layout;

// A copy this recent is opened as is; an older one is shown while the stored exam is checked.
const FRESH_COPY_MS = 5_000;

/**
 * One form per exam. Opening another client, another exam or a new exam mounts a new form, so nothing of the previous
 * one can be shown under it or saved into it. Only the exam a new form has just created keeps that form.
 */
export default function ExamDetailPage(props: ExamDetailPageProps = {}) {
  const { clientId, examId } = useExamRoute(props);
  const { layoutId } = useSearch({ strict: false }) as { layoutId?: string };
  const record = `${clientId}:${examId ?? `new:${layoutId ?? ""}`}`;
  const form = useRef({ record, created: "", key: 0 });
  if (form.current.record !== record) {
    form.current = { record, created: "", key: form.current.created === record ? form.current.key : form.current.key + 1 };
  }
  return <ExamForm key={form.current.key} {...props} clientId={clientId} examId={examId}
    onCreated={id => { form.current.created = `${clientId}:${id}`; }} />;
}

function useExamRoute({ clientId: propClientId, examId: propExamId }: ExamDetailPageProps) {
  // Move all useParams calls to the top level, outside of any conditionals
  let routeClientId: string | undefined, routeExamId: string | undefined;
  try {
    const params = useParams({ from: "/clients/$clientId/exams/$examId" });
    routeClientId = params.clientId;
    routeExamId = params.examId;
  } catch {
    try {
      const params = useParams({ from: "/clients/$clientId/exams/new" });
      routeClientId = params.clientId;
    } catch {
      routeClientId = undefined;
      routeExamId = undefined;
    }
  }

  return { clientId: propClientId || routeClientId, examId: propExamId || (routeExamId === 'new' ? undefined : routeExamId) };
}

function ExamForm({
  mode = "view",
  clientId,
  examId: openedExamId,
  pageType: propPageType,
  onSave,
  onCancel,
  onCreated,
}: ExamDetailPageProps & { onCreated: (id: number) => void }) {
  const { direction, locale } = useAppLocale();
  const { t } = useTranslation();
  const pageType = propPageType || "exam";
  const config = pageConfig[pageType];

  const [createdExamId, setCreatedExamId] = useState<number | null>(null);
  const examId = openedExamId || createdExamId?.toString();
  const isNewMode = (mode === "new" && !createdExamId) || !examId;
  const reconciledExamId = useRef<number | null>(null);
  const preserveSaveScroll = useRef(false);
  const [reloadVersion, setReloadVersion] = useState(0);
  const session = useRef<ExamSession>({});
  // Set when a save stored this user's work together with somebody else's, to show the combined exam.
  const mergedPage = useRef<ExamPage | null>(null);
  // Set to show recovered work. The stored exam stays in the session, so the work still counts as unsaved.
  const restoredPage = useRef<ExamPage | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const search = useSearch({ strict: false }) as { layoutId?: string };
  const layoutIdFromSearch = isNewMode ? search.layoutId : undefined;

  // State declarations
  const [loading, setLoading] = useState(true);
  // Set by the loader when only imported (layout-less) data exists, so the page opens on it.
  const openImportedDataOnLoadRef = useRef(false);
  // Imported (layout-less) exam data is shown in its source system's tabs.
  const [softopticSourceId, setSoftopticSourceId] = useState<number | null>(null);
  const [softopticTab, setSoftopticTab] = useState<SoftopticTabKey | null>(null);
  const [contactEntry, setContactEntry] = useState<SoftopticContactEntry | null>(null);
  const [showEmptySoftopticSections, setShowEmptySoftopticSections] = useState(false);
  const [importedLayoutWidth, setImportedLayoutWidth] = useState<{ layoutWidthPx?: number; sideInsetPx?: number }>({});
  // Bumped after every load, so post-load effects also run when a prefetched exam swaps in without a loading state.
  const [loadVersion, setLoadVersion] = useState(0);
  const [client, setClient] = useState<Client | null>(null);
  const [exam, setExam] = useState<OpticalExam | null>(null);
  const [availableLayouts, setAvailableLayouts] = useState<ExamLayout[]>([]);
  const [activeInstanceId, setActiveInstanceId] = useState<number | null>(null);
  const [layoutTabs, setLayoutTabs] = useState<LayoutTab[]>([]);
  const [isAddingLayouts, setIsAddingLayouts] = useState(false);
  const layoutTabsRef = useRef<LayoutTab[]>([]);
  const lastLayoutTabIdRef = useRef<number | null>(null);
  const tempLayoutIdCounterRef = useRef(0);
  const latestLoadIdRef = useRef(0);
  const { currentUser, currentClinic } = useUser();
  const autoImportAttemptedRef = useRef(false);

  useEffect(() => {
    layoutTabsRef.current = layoutTabs;
  }, [layoutTabs]);

  // Sync Manager Initialization
  const syncManager = useMemo(() => {
    const manager = new ExamSyncManager();
    manager.registerRule(new SubjectiveToFinalSyncRule());
    return manager;
  }, []);

  // Form data state
  const [examComponentData, setExamComponentData] = useState<
    Record<string, any>
  >({});
  const [examFormData, setExamFormData] = useState<Record<string, any>>({});
  const [examFormDataByInstance, setExamFormDataByInstance] = useState<
    Record<number | string, Record<string, any>>
  >({});
  const fullDataSourcesRef = useRef<
    Record<number, Record<string, number | string | null>>
  >({});

  const [isEditing, setIsEditing] = useState(isNewMode);
  const [activeTab, setActiveTab] = useState(config.sidebarTab);
  const layoutContentRef = useRef<HTMLDivElement>(null);
  const activeLayoutTab = layoutTabs.find(tab => tab.id === activeInstanceId);
  const usesTemplateLayout = activeLayoutTab?.layout_id != null;
  const examContentZoom = useExamContentZoom(layoutContentRef, !usesTemplateLayout);

  useEffect(() => {
    const content = layoutContentRef.current;
    if (preserveSaveScroll.current) { preserveSaveScroll.current = false; return; }
    if (content) content.scrollTop = 0;
  }, [activeInstanceId]);

  const [formDraft, setFormData] = useState<Partial<OpticalExam>>(
    isNewMode
      ? {
          client_id: Number(clientId),
          exam_date: new Date().toISOString().split("T")[0],
          test_name: "",
          user_id: currentUser?.id,
          type: config.dbType,
        }
      : {},
  );
  // An exam that recorded no dominant eye shows the client's (see inheritedDominantEye).
  const needsInheritedDominantEye = !isNewMode && Boolean(formDraft.id) && !normalizeDominantEye(formDraft.dominant_eye);
  const { data: clientExamsForDominantEye } = useQuery({
    queryKey: ["exam-dominant-eye-history", clientId, currentClinic?.id],
    queryFn: () => getExamsByClientId(Number(clientId)),
    enabled: (isNewMode || needsInheritedDominantEye) && Boolean(clientId),
  });
  const defaultDominantEye = clientExamsForDominantEye?.find((exam) => exam.dominant_eye)?.dominant_eye;
  const formData = useMemo(() => {
    if (isNewMode) {
      return formDraft.dominant_eye === undefined && defaultDominantEye
        ? { ...formDraft, dominant_eye: defaultDominantEye }
        : formDraft;
    }
    const inherited = needsInheritedDominantEye
      ? inheritedDominantEye(formDraft, clientExamsForDominantEye)
      : undefined;
    return inherited ? { ...formDraft, dominant_eye: inherited } : formDraft;
  }, [isNewMode, formDraft, defaultDominantEye, needsInheritedDominantEye, clientExamsForDominantEye]);

  const initialCardRows: CardRow[] = [
    {
      id: "row-2",
      cards: [{ id: "old-refraction-1", type: "old-refraction" }],
    },
    { id: "row-3", cards: [{ id: "objective-1", type: "objective" }] },
    { id: "row-4", cards: [{ id: "subjective-1", type: "subjective" }] },
    {
      id: "row-5",
      cards: [{ id: "final-subjective-1", type: "final-subjective" }],
    },
    { id: "row-6", cards: [{ id: "addition-1", type: "addition" }] },
    { id: "row-7", cards: [{ id: "notes-1", type: "notes" }] },
  ];

  const [cardRows, setCardRows] = useState<CardRow[]>(initialCardRows);
  const [gridItems, setGridItems] = useState<GridLayoutItem[]>(() =>
    legacyRowsToGridItems(initialCardRows),
  );

  const [customWidths, setCustomWidths] = useState<
    Record<string, Record<string, number>>
  >({});

  // Computed values
  const flattenedAvailableLayouts = useMemo(
    () => flattenExamLayouts(availableLayouts),
    [availableLayouts],
  );
  const leafLayouts = useMemo(
    () => flattenedAvailableLayouts.filter((layout) => !layout.is_group),
    [flattenedAvailableLayouts],
  );
  const layoutMap = useMemo(() => {
    const map = new Map<number, ExamLayout>();
    flattenedAvailableLayouts.forEach((layout) => {
      if (layout.id != null) {
        map.set(layout.id, layout);
      }
    });
    return map;
  }, [flattenedAvailableLayouts]);

  // Unsaved changes hook
  const getSerializedState = useCallback(
    () =>
      JSON.stringify({
        formData: sortKeysDeep(formDraft),
        examFormData: sortKeysDeep(examFormData),
        examFormDataByInstance: sortKeysDeep(examFormDataByInstance),
        layouts: layoutTabs.filter(isPersistableLayoutTab).map(tab => ({ id: tab.id, layout_id: tab.layout_id, layout_data: tab.layout_data })),
      }),
    [formDraft, examFormData, examFormDataByInstance, layoutTabs],
  );

  const {
    hasUnsavedChanges,
    checkDirty,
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
  });

  const dirtyRef = useRef(checkDirty);
  dirtyRef.current = checkDirty;

  const formRef = useRef<HTMLFormElement>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Helper functions
  const createInitialFormDataBucket = (
    instanceKey: number,
    layoutData?: string,
  ) => {
    const initialData: Record<string, any> = {};
    const baseDataByInstance: Record<string, any> = {
      layout_instance_id: instanceKey,
    };

    if (layoutData) {
      const rows = parseLayoutData(layoutData).rows;

      rows.forEach((row: any) => {
        row.cards?.forEach((card: any) => {
          const type = card.type as ExamComponentType;
          const cardId = card.id;
          const key = `${type}-${cardId}`;

          const instanceData: any = {
            ...baseDataByInstance,
            card_instance_id: cardId,
          };
          if (card.title) {
            instanceData.title = card.title;
          }
          initialData[key] = instanceData;

          if (!initialData[type]) {
            initialData[type] = instanceData;
          }
        });
      });
    }

    examComponentRegistry.getAllTypes().forEach((type) => {
      if (!initialData[type]) {
        initialData[type] = { layout_instance_id: instanceKey };
      }
    });

    return layoutData
      ? withOldGlassesTab(initialData, parseLayoutData(layoutData).rows.flatMap(row => row.cards), instanceKey)
      : initialData;
  };

  const initializeFormData = (instanceKey: number, layoutData?: string, setCurrent = true) => {
    let initialData = createInitialFormDataBucket(instanceKey, layoutData);
    const source = softopticSourceId == null ? null : examFormDataByInstance[softopticSourceId];
    if (source) {
      const rows = parseLayoutData(layoutData).rows;
      const seeded = seedLayoutFromImportedData(source, rows.flatMap(row => row.cards), instanceKey);
      initialData = ensureLayoutDataForRows({ ...initialData, ...seeded }, rows, instanceKey).examData;
    }
    // A layout added later shows the PD the exam already has; without any PD card so far, the client's last one.
    const examBuckets = layoutTabs.filter(isOwnLayoutTab).map(tab => tab.id === activeInstanceId ? examFormData : examFormDataByInstance[tab.id]);
    initialData = fillPd(initialData, readPd(examBuckets));
    const needsLatestPd = !examBuckets.some(hasPdCard);

    if (setCurrent) setExamFormData(initialData);
    setExamFormDataByInstance((prev) => ({
      ...prev,
      [instanceKey]: initialData,
    }));
    if (isNewMode) void fillAddedLayout(instanceKey, initialData, needsLatestPd);
  };

  /** The client's last ordered lenses, when a new exam's layout has a card for them. */
  const findLensesFor = async (initialData: Record<string, any>) =>
    clientId && Object.keys(initialData).some((key) => key.startsWith("old-contact-lenses-"))
      ? queryClient.fetchQuery({
          queryKey: ["exam-old-contact-lenses-source", clientId, currentClinic?.id],
          queryFn: () => findLatestContactLensOrderLenses(Number(clientId)),
        })
      : null;

  /** The client's last PD, looked up once per new exam. Without an answer the exam starts with an empty PD. */
  const latestPd = useRef<Promise<PdValues | null> | null>(null);
  const loadLatestPd = () => (latestPd.current ??= findLatestPd(Number(clientId)).catch((error) => {
    console.error("Error loading the client's last PD:", error);
    latestPd.current = null;
    return null;
  }));

  const prepareNewExamFormData = async (instanceKey: number, layoutData?: string) => {
    const initialData = createInitialFormDataBucket(instanceKey, layoutData);
    const [lenses, pd] = await Promise.all([findLensesFor(initialData), hasPdCard(initialData) ? loadLatestPd() : null]);
    return fillPd(lenses ? fillOldContactLenses(initialData, lenses) : initialData, pd);
  };

  /** A layout added to a new exam gets the values it would have had if the exam had opened with it. */
  const fillAddedLayout = async (instanceKey: number, initialData: Record<string, any>, needsLatestPd: boolean) => {
    const [lenses, pd] = await Promise.all([
      findLensesFor(initialData).catch((error) => {
        console.error("Error loading the client's last lenses:", error);
        return null;
      }),
      needsLatestPd && hasPdCard(initialData) ? loadLatestPd() : null,
    ]);
    if (!lenses && !hasPd(pd)) return;
    const fill = (bucket: Record<string, any>) => fillPd(lenses ? fillOldContactLenses(bucket, lenses) : bucket, pd);
    // The tab is already open: what was typed into it meanwhile stays.
    inputSyncManager.flush();
    setExamFormDataByInstance((prev) => prev[instanceKey]
      ? { ...prev, [instanceKey]: fill(prev[instanceKey]) }
      : prev);
    // The answer may come before the tab is drawn, so the data itself tells whether it is the tab on screen.
    setExamFormData((prev) => Object.values(prev).some((block) => block?.layout_instance_id === instanceKey) ? fill(prev) : prev);
  };

  const applyLayoutStructure = (layoutData?: string) => {
    const parsed = parseLayoutData(layoutData);
    setCardRows(parsed.rows);
    setCustomWidths(parsed.customWidths);
    setGridItems(parsed.items);
  };

  const loadExamComponentData = async (
    layoutInstanceId: number,
    layoutData?: string,
    setCurrent: boolean = false,
  ) => {
    try {
      const data = await examComponentRegistry.loadAllData(layoutInstanceId);
      setExamComponentData(data);

      const formDataLocal: Record<string, any> = {};
      const layoutTitles: Record<string, string> = {};

      if (layoutData) {
        try {
          const rows = parseLayoutData(layoutData).rows;

          rows.forEach((row: any) => {
            row.cards?.forEach((card: any) => {
              const type = card.type as ExamComponentType;
              const cardId = card.id;
              const key = `${type}-${cardId}`;

              layoutTitles[cardId] = card.title || "";

              let instanceData = data[key];

              if (!instanceData && !formDataLocal[type]) {
                instanceData = data[type];
              }

              if (instanceData) {
                formDataLocal[key] = {
                  ...(instanceData as Record<string, any>),
                  card_instance_id: cardId,
                  layout_instance_id: layoutInstanceId,
                };

                if (!formDataLocal[type]) {
                  formDataLocal[type] = formDataLocal[key];
                }
              } else {
                const emptyData = {
                  layout_instance_id: layoutInstanceId,
                  card_instance_id: cardId,
                  title: card.title,
                };
                formDataLocal[key] = emptyData;
                if (!formDataLocal[type]) formDataLocal[type] = emptyData;
              }

              if (type === "cover-test") {
                Object.keys(data).forEach((k) => {
                  if (k.startsWith(`cover-test-${cardId}-`)) {
                    formDataLocal[k] = (data as any)[k];
                  }
                });
              } else if (type === "old-refraction") {
                Object.keys(data).forEach((k) => {
                  if (k.startsWith(`old-refraction-${cardId}-`)) {
                    formDataLocal[k] = (data as any)[k];
                  }
                });
              } else if (type === "old-refraction-extension") {
                Object.keys(data).forEach((k) => {
                  if (k.startsWith(`old-refraction-extension-${cardId}-`)) {
                    formDataLocal[k] = (data as any)[k];
                  }
                });
              }
            });
          });
        } catch (error) {
          console.error(
            "Error parsing layout data in loadExamComponentData:",
            error,
          );
        }
      }

      examComponentRegistry.getAllTypes().forEach((type) => {
        if (!formDataLocal[type]) {
          formDataLocal[type] = data[type] || {
            layout_instance_id: layoutInstanceId,
          };
        }
      });

      setExamFormDataByInstance((prev) => ({
        ...prev,
        [layoutInstanceId]: formDataLocal,
      }));
      if (setCurrent || activeInstanceId === layoutInstanceId) {
        setExamFormData(formDataLocal);
      }
    } catch (error) {
      console.error("Error loading exam component data:", error);
    }
  };

  // Cover test tabs hook
  const {
    computedCoverTestTabs,
    activeCoverTestTabs,
    setActiveCoverTestTabs,
    addCoverTestTab,
    removeCoverTestTab,
  } = useCoverTestTabs({
    cardRows,
    examFormData,
    setExamFormData,
    activeInstanceId,
    loading,
  });

  // Old refraction tabs hook
  const {
    computedOldRefractionTabs,
    activeOldRefractionTabs,
    setActiveOldRefractionTabs,
    addOldRefractionTab,
    removeOldRefractionTab,
    duplicateOldRefractionTab,
    updateOldRefractionTabType,
    computedOldRefractionExtensionTabs,
    activeOldRefractionExtensionTabs,
    setActiveOldRefractionExtensionTabs,
    addOldRefractionExtensionTab,
    removeOldRefractionExtensionTab,
    duplicateOldRefractionExtensionTab,
    updateOldRefractionExtensionTabType,
  } = useOldRefractionTabs({
    cardRows,
    examFormData,
    setExamFormData,
    activeInstanceId,
    loading,
  });

  // An imported SoftOptic exam's data view is split into OpticSoft's tabs. It only filters which of the
  // loaded cards are on screen; handlers, tab state and saving still work on all of them.
  const sourceData = softopticSourceId == null ? undefined : examFormDataByInstance[softopticSourceId];
  const isSoftopticView = softopticSourceId != null && isVirtualFullDataTabId(activeInstanceId);
  const isContactOrderEntry = exam?.type === "softoptic_contact_order";
  const contactOrderPanelId = React.useId();
  const orderId = contactEntry?.order_id;
  const { data: linkedOrder, isFetching: isFetchingContactOrder } = useQuery({
    queryKey: ["softoptic-linked-contact-order", orderId],
    queryFn: async () => (await apiClient.getContactLensOrder(orderId!)).data,
    enabled: Boolean(orderId),
  });
  const sourceViewData = isSoftopticView ? examFormData : sourceData;
  const activeSourceRows = isSoftopticView ? cardRows : undefined;
  const softopticTabs = useMemo(() => {
    if (!sourceViewData) return null;
    const sourceRows = activeSourceRows
      ?? parseLayoutData(buildFullDataLayoutDataFromExamData(sourceViewData, true)).rows;
    const buildTabs = exam?.type === "contact_fit" ? buildSoftopticFitTabs : buildSoftopticTabs;
    const tabs = buildTabs(sourceRows.flatMap((row) => row.cards), (card) => {
      if (card.type === "old-refraction-extension" || card.type === "old-refraction") {
        return getTabsForCard(sourceViewData, card.type, card.id).map(tab => tab.id);
      }
    }, isEditing && showEmptySoftopticSections);
    return tabs.length ? tabs : null;
  }, [sourceViewData, activeSourceRows, exam?.type, isEditing, showEmptySoftopticSections]);
  const activeSoftopticTab = isSoftopticView && softopticTabs
    ? softopticTabs.find(tab => tab.key === softopticTab) ?? softopticTabs.find(tab => tab.key === defaultSoftopticTab(softopticTabs))
    : undefined;
  const activateSoftopticSource = useCallback(() => {
    if (softopticSourceId == null || !sourceData) return;
    ++latestLoadIdRef.current;
    const { sources, bucket, layout } = makeImportedExamView(sourceData, softopticSourceId, true);
    fullDataSourcesRef.current[VIRTUAL_FULL_DATA_TAB_ID] = sources;
    setActiveInstanceId(VIRTUAL_FULL_DATA_TAB_ID);
    setLayoutTabs(tabs => tabs.map(tab => ({ ...tab, isActive: false })));
    setCardRows(layout.rows);
    setCustomWidths(layout.customWidths);
    setGridItems(layout.items);
    setExamFormData(bucket);
  }, [softopticSourceId, sourceData]);
  const displayedLayout = useMemo(() => {
    if (!activeSoftopticTab) return { rows: cardRows, customWidths, items: gridItems };
    return parseLayoutData(serializeGridLayoutData(packSoftopticCards(activeSoftopticTab.cards)));
  }, [activeSoftopticTab, cardRows, customWidths, gridItems]);
  const activeLayoutWidth = useMemo(() =>
    parseLayoutData(activeLayoutTab?.layout_data),
    [activeLayoutTab?.layout_data],
  );
  const usesImportedWidth = isSoftopticView ||
    (exam?.type === "softoptic_contact_check" && isVirtualFullDataTabId(activeInstanceId));
  const effectiveWidth = usesImportedWidth ? importedLayoutWidth : activeLayoutWidth;
  const { ref: layoutWidthRef, maxWidth: preferredLayoutWidth } = useLayoutWidth(
    effectiveWidth.layoutWidthPx ?? ((usesImportedWidth || contactEntry) && !effectiveWidth.sideInsetPx ? 1280 : undefined),
    effectiveWidth.sideInsetPx, activeInstanceId,
  );
  const layoutMaxWidth = preferredLayoutWidth ? `${preferredLayoutWidth}px` : usesTemplateLayout ? "var(--exam-layout-default-width)" : undefined;

  // Empty OpticSoft sections save into the imported instance, like the imported cards around them.
  useEffect(() => {
    if (!isSoftopticView || softopticSourceId == null || !softopticTabs) return;
    const sources = (fullDataSourcesRef.current[VIRTUAL_FULL_DATA_TAB_ID] ||= {});
    for (const tab of softopticTabs) {
      for (const type of tab.placeholders ?? []) sources[type] ??= softopticSourceId;
    }
  }, [isSoftopticView, softopticSourceId, softopticTabs]);

  // OpticSoft's Old Ref tabs (and its summary, which shows Old Ref 1) open that old refraction.
  const softopticOldRef = activeSoftopticTab?.oldRef ?? (activeSoftopticTab?.key === "summary" ? 1 : undefined);
  useEffect(() => {
    if (!activeSoftopticTab || !softopticOldRef) return;
    activeSoftopticTab.cards.forEach((card) => {
      const isExtension = card.type === "old-refraction-extension";
      if (!isExtension && card.type !== "old-refraction") return;
      const tabId = oldRefTabId((isExtension ? computedOldRefractionExtensionTabs : computedOldRefractionTabs)[card.id], softopticOldRef);
      if (!tabId) return;
      const setActive = isExtension ? setActiveOldRefractionExtensionTabs : setActiveOldRefractionTabs;
      setActive((current) => (current[card.id] === tabId ? current : { ...current, [card.id]: tabId }));
    });
  }, [activeSoftopticTab, softopticOldRef, computedOldRefractionTabs, computedOldRefractionExtensionTabs, setActiveOldRefractionTabs, setActiveOldRefractionExtensionTabs]);

  const { rowWidths, rowRefs } = useRowWidthTracking(displayedLayout.rows, [
    activeInstanceId,
    activeSoftopticTab?.key,
  ]);

  const examFormDataByInstanceRef = useRef(examFormDataByInstance);
  const activeInstanceIdRef = useRef(activeInstanceId);

  useEffect(() => {
    examFormDataByInstanceRef.current = examFormDataByInstance;
  }, [examFormDataByInstance]);

  useEffect(() => {
    activeInstanceIdRef.current = activeInstanceId;
  }, [activeInstanceId]);

  // Create field handlers
  // OptiTech previous-prescription blocks, joined so the handlers below rebuild only when the set changes.
  const optitechPreviousSlotKeys = useMemo(
    () => Object.keys(examFormData).filter((key) => /^optitech-prescription-optitech-prescription-previous-\d+$/.test(key)).join("|"),
    [examFormData],
  );
  // Every stored card needs a handler for its own key: composite cards (OptiTech, OpticPlus) read and write cards that
  // are not on screen. Without one, the edit went to the card's type and the value read back was the old one.
  const storedCardKeys = useMemo(
    () => Object.keys(examFormData).filter((key) => {
      const type = examComponentRegistry.matchExamComponentType(key);
      return type && type !== key && type !== "cover-test" && !type.startsWith("old-refraction");
    }).join("|"),
    [examFormData],
  );
  const fieldHandlers = useMemo(() => {
    const handlers: Record<string, (field: string, value: string) => void> = {};

    const generateHandler = (key: string, baseType: string) => {
      return (field: string, value: string) => {
        setExamFormData((prev) => {
          const prevEntry = prev[key] || prev[baseType] || {};
          const prevValue = prevEntry[field];
          const normalized = normalizeFieldValue(prevValue, value);
          const nextEntry = { ...prevEntry };
          // An edited copy of imported data is the user's own data from now on.
          delete nextEntry[IMPORTED_COPY_FLAG];

          const currentActiveInstanceId = activeInstanceIdRef.current;

          if (
            nextEntry.layout_instance_id == null &&
            currentActiveInstanceId != null
          ) {
            nextEntry.layout_instance_id = currentActiveInstanceId;
          }

          // The horizontal prism is stored under two names, and saving would restore the one left behind.
          const linkedField = PrismAxisCompatibility.linkedField(baseType, field);
          for (const name of linkedField ? [field, linkedField] : [field]) {
            if (normalized === undefined) delete nextEntry[name];
            else nextEntry[name] = normalized;
          }

          const result = { ...prev, [key]: nextEntry };
          if (
            key !== baseType &&
            (!prev[baseType] ||
              prev[baseType].card_instance_id === nextEntry.card_instance_id)
          ) {
            result[baseType] = nextEntry;
          }

          // Sync Logic
          if (currentUser?.sync_subjective_to_final_subjective) {
            try {
              const context: SyncContext = {
                userSettings: currentUser as any,
                activeInstanceData: result, // result is the new active state
                otherInstancesData: examFormDataByInstanceRef.current,
                activeInstanceId: activeInstanceIdRef.current,
              };

              const change = {
                modelName: baseType,
                fieldName: field,
                newValue: normalized,
                instanceId: key,
                layoutInstanceId: activeInstanceIdRef.current || 0,
              };

              // Process sync rules
              const syncUpdates = syncManager.process(change, context);

              // Apply updates
              Object.entries(syncUpdates).forEach(([instId, components]) => {
                const instanceIdNum = Number(instId);

                // If update is for ACTIVE instance, merge into `result`
                if (instanceIdNum === activeInstanceIdRef.current) {
                  Object.entries(components).forEach(([compKey, fields]) => {
                    if (!result[compKey])
                      result[compKey] = {
                        layout_instance_id: activeInstanceIdRef.current,
                      };
                    result[compKey] = { ...result[compKey], ...fields };
                  });
                } else {
                  // Queue external update
                  setTimeout(() => {
                    setExamFormDataByInstance((prevInstance) => {
                      const next = { ...prevInstance };
                      if (!next[instanceIdNum]) next[instanceIdNum] = {};

                      Object.entries(components).forEach(
                        ([compKey, fields]) => {
                          if (!next[instanceIdNum][compKey])
                            next[instanceIdNum][compKey] = {
                              layout_instance_id: instanceIdNum,
                            };
                          next[instanceIdNum][compKey] = {
                            ...next[instanceIdNum][compKey],
                            ...fields,
                          };
                        },
                      );
                      return next;
                    });
                  }, 0);
                }
              });
            } catch (e) {
              console.error("Error in sync logic:", e);
            }
          }

          return result;
        });
      };
    };

    examComponentRegistry.getAllTypes().forEach((type) => {
      handlers[type] = generateHandler(type, type);
    });

    if (cardRows) {
      cardRows.forEach((row) => {
        row.cards.forEach((card) => {
          const type = card.type as ExamComponentType;
          const cardId = card.id;
          const key = `${type}-${cardId}`;

          if (type === "cover-test") {
            const tabIds = computedCoverTestTabs[cardId] || [];
            tabIds.forEach((tabId) => {
              const coverKey = `cover-test-${cardId}-${tabId}`;
              handlers[coverKey] = (field, value) => {
                setExamFormData((prev) => {
                  const tabIndex = (
                    computedCoverTestTabs[cardId] || []
                  ).indexOf(tabId);
                  const prevTab = prev[coverKey] || {};
                  const normalized = normalizeFieldValue(prevTab[field], value);
                  const nextTab = {
                    ...prevTab,
                    card_instance_id: tabId,
                    card_id: cardId,
                    tab_index: tabIndex,
                    layout_instance_id:
                      prevTab.layout_instance_id ?? activeInstanceId,
                  };
                  if (normalized === undefined) {
                    delete nextTab[field];
                  } else {
                    nextTab[field] = normalized;
                  }
                  return { ...prev, [coverKey]: nextTab };
                });
              };
            });
          } else if (type === "old-refraction") {
            const tabIds = computedOldRefractionTabs[cardId] || [];
            tabIds.forEach((tabId) => {
              const oldRefKey = `old-refraction-${cardId}-${tabId}`;
              handlers[oldRefKey] = (field, value) => {
                setExamFormData((prev) => {
                  const tabIndex = (
                    computedOldRefractionTabs[cardId] || []
                  ).indexOf(tabId);
                  const prevTab = prev[oldRefKey] || {};
                  const normalized = normalizeFieldValue(prevTab[field], value);
                  const nextTab = {
                    ...prevTab,
                    card_instance_id: tabId,
                    card_id: cardId,
                    tab_index: tabIndex,
                    layout_instance_id:
                      prevTab.layout_instance_id ?? activeInstanceId,
                  };
                  if (normalized === undefined) {
                    delete nextTab[field];
                  } else {
                    nextTab[field] = normalized;
                  }
                  return { ...prev, [oldRefKey]: nextTab };
                });
              };
            });
          } else if (type === "old-refraction-extension") {
            const tabIds = computedOldRefractionExtensionTabs[cardId] || [];
            tabIds.forEach((tabId) => {
              const key = `old-refraction-extension-${cardId}-${tabId}`;
              handlers[key] = (field, value) => {
                setExamFormData((prev) => {
                  const tabIndex = tabIds.indexOf(tabId);
                  const prevTab = prev[key] || {};
                  const normalized = normalizeFieldValue(prevTab[field], value);
                  const nextTab = {
                    ...prevTab,
                    card_instance_id: tabId,
                    card_id: cardId,
                    tab_index: tabIndex,
                    layout_instance_id:
                      prevTab.layout_instance_id ?? activeInstanceId,
                  };
                  if (normalized === undefined) delete nextTab[field];
                  else nextTab[field] = normalized;
                  return { ...prev, [key]: nextTab };
                });
              };
            });
          } else {
            handlers[key] = generateHandler(key, type);
          }
          // The OptiTech cards embed the exam notes, so it needs their handler too.
          if ((type === "optitech-glasses-check" || type === "optitech-contact-check") && !handlers["notes-notes-1"]) {
            handlers["notes-notes-1"] = generateHandler("notes-notes-1", "notes");
          }
          // Its previous-prescriptions section edits the rows' comments, whose own cards step aside.
          if (type === "optitech-glasses-check") {
            optitechPreviousSlotKeys.split("|").filter(Boolean).forEach((slotKey) => {
              handlers[slotKey] ??= generateHandler(slotKey, "optitech-prescription");
            });
          }
        });
      });
    }

    storedCardKeys.split("|").filter(Boolean).forEach((key) => {
      handlers[key] ??= generateHandler(key, examComponentRegistry.matchExamComponentType(key)!);
    });

    return handlers;
  }, [
    currentUser,
    syncManager,
    cardRows,
    storedCardKeys,
    optitechPreviousSlotKeys,
    computedCoverTestTabs,
    computedOldRefractionTabs,
    computedOldRefractionExtensionTabs,
  ]);

  // The exam has one PD: editing it in a card updates the exam's other cards, in every layout tab. Imported data and
  // the copies shown of it keep their values.
  const pdEdits = useRef<Array<PdEdit & { instanceId: number | null }>>([]);
  const ownLayoutIds = useRef(new Set<string>());
  ownLayoutIds.current = new Set(layoutTabs.filter(isOwnLayoutTab).map(tab => String(tab.id)));
  const isOwnPdBlock = useCallback((block: Record<string, any>) => ownLayoutIds.current.has(String(
    isVirtualFullDataTabId(activeInstanceIdRef.current) ? block.source_layout_instance_id : activeInstanceIdRef.current)), []);
  const { cardHandlers, transferHandlers } = useMemo(() => {
    const syncPd = (transfer: boolean) => Object.fromEntries(Object.entries(fieldHandlers).map(([key, handler]) => [
      key,
      (field: string, value: string) => {
        handler(field, value);
        const pd = parsePdField(field);
        // Clearing a card, or pasting into the old glasses, says nothing about the client's PD.
        if (!pd || (transfer && (!String(value ?? "").trim() || isOldGlassesCard(key)))) return;
        const edit = { key, ...pd };
        pdEdits.current.push({ ...edit, instanceId: activeInstanceIdRef.current });
        setExamFormData(prev => prev[key] && isOwnPdBlock(prev[key]) ? spreadPd(prev, prev[key], [edit], isOwnPdBlock) : prev);
      },
    ])) as typeof fieldHandlers;
    return { cardHandlers: syncPd(false), transferHandlers: syncPd(true) };
  }, [fieldHandlers, isOwnPdBlock]);

  const examFormDataRef = useRef(examFormData);
  useLayoutEffect(() => {
    examFormDataRef.current = examFormData;
  }, [examFormData]);

  const getExamFormData = useCallback(() => examFormDataRef.current, []);

  // const fieldHandlers = createFieldHandlers(); (removed)
  const toolboxActions = useMemo(
    () => createToolboxActions(getExamFormData, transferHandlers),
    [getExamFormData, transferHandlers],
  );

  // Clipboard hook
  const {
    clipboardContentType,
    setClipboardContentType,
    handleCopy,
    handlePaste,
  } = useExamClipboard({
    getExamFormData,
    fieldHandlers: transferHandlers,
    activeCoverTestTabs,
    computedCoverTestTabs,
    activeOldRefractionTabs,
    computedOldRefractionTabs,
    activeOldRefractionExtensionTabs,
    computedOldRefractionExtensionTabs,
  });

  // Layout tabs hook
  const {
    handleLayoutTabChange,
    handleLayoutTabDrop,
    handleSelectLayoutOption,
    handleAddFullDataTab: handleActivateFullDataTab,
    handleRemoveLayoutTab,
  } = useLayoutTabs({
    exam,
    isNewMode,
    layoutTabs,
    setLayoutTabs,
    layoutTabsRef,
    activeInstanceId,
    setActiveInstanceId,
    examFormData,
    examFormDataByInstance,
    setExamFormDataByInstance,
    setExamFormData,
    setCardRows,
    setCustomWidths,
    setGridItems,
    layoutMap,
    fullDataSourcesRef,
    loadExamComponentData,
    initializeFormData,
    onReturnToImported: softopticSourceId == null ? undefined : activateSoftopticSource,
    applyLayoutStructure,
    setIsAddingLayouts,
    tempLayoutIdCounterRef,
    latestLoadIdRef,
  });

  // Save hook
  const recoveryRef = useRef<ReturnType<typeof useExamRecovery> | null>(null);
  const { handleSave, readDraft, saveState } = useExamSave({
    hasUnsavedChanges,
    checkDirty,
    session,
    onMerged: page => { mergedPage.current = page; reconciledExamId.current = null; setReloadVersion(version => version + 1); },
    onCreated: id => { reconciledExamId.current = id; setCreatedExamId(id); onCreated(id); },
    onReconcile: () => { preserveSaveScroll.current = true; },
    onAttempt: () => recoveryRef.current?.write(),
    onStored: () => recoveryRef.current?.close("saved"),
    formRef,
    isSaveInFlight,
    setIsSaveInFlight,
    isNewMode,
    setIsEditing,
    formData,
    setFormData,
    exam,
    setExam,
    examFormData,
    examFormDataByInstance,
    setExamFormDataByInstance,
    fullDataSourcesRef,
    layoutTabs,
    setLayoutTabs,
    activeInstanceId,
    setActiveInstanceId,
    setExamFormData,
    clientId,
    currentClinic,
    currentUser,
    config,
    setBaseline,
    allowNavigationRef,
    navigate,
    onSave,
  });

  useKeyboardSave({
    enabled: !loading && (isEditing || isNewMode),
    isSaving: isSaveInFlight,
    canSave: Boolean(currentClinic?.id && currentUser),
    onSave: handleSave,
  });

  const { currentClient, setActiveTab: setSidebarActiveTab } =
    useClientSidebar();

  const restoreCopy = async (copy: ExamCopy) => {
    const stored = session.current.page;
    const { draft } = readDraft();
    const current = draftAsPage(stored, draft, activeInstanceId);
    // A new exam's copy brings its own layout tabs, so they replace the empty ones this page opened with.
    const untouched = isNewMode && !hasUnsavedChanges ? undefined : current;
    let result = mergeExamChanges(untouched, copy.changes);
    if (result.clashes.length) {
      const choices = await askSaveConflicts(result.clashes.map((clash) => clashToConflict(clash, t, locale)), "restore");
      if (!choices) return false;
      result = mergeExamChanges(untouched, copy.changes, choices);
    }
    if (!hasExamChanges(diffExamDraft(stored, result.draft))) {
      toast.info(t("recovery.nothing"));
      return true;
    }
    if (isNewMode) session.current.creation ??= copy.creation;
    restoredPage.current = draftAsPage(stored, result.draft, copy.changes.components[0]?.instanceId ?? result.draft.tabs[0]?.id);
    reconciledExamId.current = null;
    setReloadVersion((version) => version + 1);
    toast.success(t("recovery.restored"));
    return true;
  };
  const mayRecover = !loading && !loadFailed && Boolean(currentClinic?.id && clientId && (isNewMode || exam?.id)) &&
    isRoleAtLeast(currentUser?.role_level, ROLE_LEVELS.worker);
  const recovery = useExamRecovery({
    details: mayRecover ? {
      clinicId: currentClinic!.id!,
      clientId: Number(clientId),
      clientName: clientFullName(currentClient),
      recordId: isNewMode ? null : exam!.id!,
      title: importedExamName(t, formDraft.test_name) || "",
      userName: currentUser?.full_name?.trim() || currentUser?.username || "",
    } : null,
    session,
    readDraft,
    dirty: hasUnsavedChanges && !isSaveInFlight,
    revision: [formDraft, examFormData, examFormDataByInstance, layoutTabs],
    onRestore: restoreCopy,
  });
  recoveryRef.current = recovery;

  // Auto-import order data to old refraction
  useEffect(() => {
    const performAutoImport = async () => {
      if (
        !isNewMode ||
        !clientId ||
        !currentUser?.import_order_to_old_refraction_default ||
        !activeInstanceId ||
        autoImportAttemptedRef.current
      )
        return;

      const hasOldRefraction =
        Object.keys(computedOldRefractionTabs).length > 0;
      if (!hasOldRefraction) return;

      autoImportAttemptedRef.current = true;

      try {
        const orders = (await getOrdersByClientId(Number(clientId)))?.filter((order) => !isProductsOrder(order));
        if (!orders || orders.length === 0) return;

        const sortedOrders = orders.sort((a, b) => {
          const dateA = a.order_date ? new Date(a.order_date).getTime() : 0;
          const dateB = b.order_date ? new Date(b.order_date).getTime() : 0;
          return dateB - dateA;
        });

        const latestOrder = sortedOrders[0];
        if (!latestOrder.order_data) return;

        const isContact =
          latestOrder.type === "עדשות מגע" || (latestOrder as any).__contact;
        let orderDataRaw = latestOrder.order_data || {};
        if (typeof orderDataRaw === "string") {
          try {
            orderDataRaw = JSON.parse(orderDataRaw);
          } catch (e) {}
        }
        const orderData = orderDataRaw as Record<string, any>;

        let sourceData: any = {};
        if (isContact) {
          sourceData =
            orderData["contact-lens-exam"] &&
            Object.keys(orderData["contact-lens-exam"]).length > 0
              ? orderData["contact-lens-exam"]
              : orderData["final-prescription"] &&
                  Object.keys(orderData["final-prescription"]).length > 0
                ? orderData["final-prescription"]
                : orderData;
        } else {
          sourceData =
            orderData["final-prescription"] &&
            Object.keys(orderData["final-prescription"]).length > 0
              ? orderData["final-prescription"]
              : orderData["contact-lens-exam"] &&
                  Object.keys(orderData["contact-lens-exam"]).length > 0
                ? orderData["contact-lens-exam"]
                : orderData;
        }

        setExamFormData((prev) => {
          const nextState = { ...prev };
          let changed = false;

          Object.keys(computedOldRefractionTabs).forEach((cardId) => {
            // Find existing tabs in PREV state to ensure we target the correct one
            const prefix = `old-refraction-${cardId}-`;
            const tabKeys = Object.keys(prev).filter((k) =>
              k.startsWith(prefix),
            );

            if (tabKeys.length === 0) return;

            // Sort by tab_index to find the first/default tab
            tabKeys.sort((a, b) => {
              const idxA = prev[a]?.tab_index ?? 0;
              const idxB = prev[b]?.tab_index ?? 0;
              return idxA - idxB;
            });

            const targetKey = tabKeys[0];
            const prevTab = prev[targetKey] || {};
            const nextTab = { ...prevTab };

            if (nextTab.layout_instance_id == null) {
              nextTab.layout_instance_id = activeInstanceId;
            }

            const updateFieldRaw = (key: string, value: any) => {
              if (value !== undefined && value !== null) {
                nextTab[key] = String(value);
                changed = true;
              }
            };

            ["r_sph", "l_sph", "r_cyl", "l_cyl", "r_ax", "l_ax"].forEach(
              (key) => {
                updateFieldRaw(key, sourceData[key]);
              },
            );

            if (!isContact) {
              ["r_pris", "l_pris", "r_base", "l_base"].forEach((key) => {
                updateFieldRaw(key, sourceData[key]);
              });
            }

            if (isContact) {
              if (sourceData["r_read_ad"] !== undefined)
                updateFieldRaw("r_ad", sourceData["r_read_ad"]);
              if (sourceData["l_read_ad"] !== undefined)
                updateFieldRaw("l_ad", sourceData["l_read_ad"]);
            } else {
              ["r_ad", "l_ad"].forEach((key) => {
                updateFieldRaw(key, sourceData[key]);
              });
            }

            if (changed) {
              nextState[targetKey] = nextTab;
            }
          });

          if (changed) {
            return nextState;
          }
          return prev;
        });
      } catch (error) {
        console.error("Failed to auto-import order data", error);
      }
    };

    performAutoImport();
  }, [
    isNewMode,
    clientId,
    currentUser,
    activeInstanceId,
    computedOldRefractionTabs,
    activeOldRefractionTabs,
  ]);

  // Effects
  useEffect(() => {
    setSidebarActiveTab(config.sidebarTab);
  }, [setSidebarActiveTab, config.sidebarTab]);

  // Before paint, so an exam this computer already has replaces the previous one without a blank frame.
  useLayoutEffect(() => {
    if (reconciledExamId.current && Number(examId) === reconciledExamId.current) return;
    let cancelled = false;
    baselineInitializedRef.current = false;
    setSoftopticSourceId(null);
    setSoftopticTab(null);
    setContactEntry(null);
    setShowEmptySoftopticSections(false);
    setImportedLayoutWidth({});
    // The stored exam, when it turned out to be newer than the copy shown first.
    let refreshed: any;
    const checkStoredExam = async (shown: string | undefined) => {
      try {
        const stored = await getExamPageData(Number(examId));
        // Saved here while this answer was on its way: what is on screen is newer.
        if (session.current.page?.save_token !== shown) return;
        if (cancelled || (!stored && dirtyRef.current())) return;
        if (stored && stored.save_token === session.current.page?.save_token) {
          queryClient.setQueryData(examPageDataQueryKey(Number(examId)), session.current.page);
          return;
        }
        // Work already typed stays; saving it will combine it with the newer exam.
        if (dirtyRef.current()) return;
        const onScreen = activeInstanceIdRef.current;
        refreshed = stored?.instances?.some((row: any) => row.instance.id === onScreen)
          ? { ...stored, chosen_active_instance_id: onScreen } : stored;
        // Deleted on another computer.
        if (!stored) queryClient.removeQueries({ queryKey: examPageDataQueryKey(Number(examId)) });
        baselineInitializedRef.current = false;
        await loadData();
      } catch {
        if (!cancelled) toast.warning(t("saveStatus.staleCopy"));
      }
    };
    /** Puts an exam on screen: the stored one, or recovered work on top of it. */
    const showPage = async (pageData: any, restored = false) => {
      const {
        exam: examData,
        instances,
        chosen_active_instance_id,
        available_layouts,
      } = pageData;
      if (!restored) setExam(examData || null);
      if (examData) setFormData({ ...examData });
      setContactEntry(pageData.softoptic_contact_entry ?? null);
      if (Array.isArray(available_layouts)) {
        setAvailableLayouts(available_layouts as any);
      }
      const regularInstances = (instances || []).filter(
        (e: any) => e?.instance?.layout_id != null || hasOpticPlusLayout(e),
      );
      const noLayoutInstances = (instances || []).filter(
        (e: any) => e?.instance?.layout_id == null && !hasOpticPlusLayout(e),
      );
      const hasData = (entry: any) =>
        Boolean(entry?.exam_data) &&
        Object.entries(entry.exam_data).some(([key, value]) => isNonEmptyComponent(key, value));
      const preferredSource = noLayoutInstances.find(
        entry => entry.instance.id === chosen_active_instance_id && hasData(entry),
      ) ?? noLayoutInstances.find(hasData);
      session.current.importedInstanceId =
        (preferredSource ?? noLayoutInstances[0] ?? regularInstances[0])?.instance.id;
      if (preferredSource?.instance.id && !optitechExamKind(examData) && examData?.type !== "softoptic_contact_check") {
        const { layoutWidthPx, sideInsetPx } = parseLayoutData(preferredSource.instance.layout_data);
        setSoftopticSourceId(preferredSource.instance.id);
        setImportedLayoutWidth({ layoutWidthPx, sideInsetPx });
      }
      const layoutInstances = regularInstances.map(
        (e: any) => e.instance,
      );
      const layoutMapLocal: Record<number, any> = Object.fromEntries(
        regularInstances.map((e: any) => [
          e.instance.layout_id,
          e.layout,
        ]),
      );
      if (layoutInstances && layoutInstances.length > 0) {
        const tabs = layoutInstances.map((instance: any) => {
          const layout = layoutMapLocal[instance.layout_id];
          const layoutDataStr =
            layout?.layout_data || instance?.layout_data || "";
          const name = layout?.name || importedExamName(t, examData?.test_name) || "OpticPlus";
          return {
            id: instance.id || 0,
            layout_id: instance.layout_id,
            name,
            layout_data: layoutDataStr,
            isActive: instance.id === chosen_active_instance_id,
            instance_layout: hasOpticPlusLayout(regularInstances.find((entry: any) => entry.instance.id === instance.id) || {}),
          };
        });
        const chosenInstId = chosen_active_instance_id as
          | number
          | undefined;
        const chosen =
          regularInstances.find(
            (e: any) => e?.instance?.id === chosenInstId,
          ) || regularInstances[0];
        if (
          chosen &&
          chosen.instance &&
          (chosen.layout || chosen.instance?.layout_data)
        ) {
          setLayoutTabs(
            tabs.map((tab) => ({
              ...tab,
              isActive: tab.id === chosen.instance.id,
            })),
          );
          setActiveInstanceId(chosen.instance.id || 0);
          const layoutDataStr =
            chosen.layout?.layout_data ||
            chosen.instance?.layout_data ||
            "[]";
          const parsedLayout = parseLayoutData(layoutDataStr);
          setCardRows(parsedLayout.rows);
          setCustomWidths(parsedLayout.customWidths);
          setGridItems(parsedLayout.items);

          const initialFormDataByInstance: Record<number, any> = {};
          regularInstances.forEach((instanceData: any) => {
            if (
              instanceData.exam_data &&
              typeof instanceData.exam_data === "object"
            ) {
              const instanceLayoutData =
                instanceData.layout?.layout_data ||
                instanceData.instance?.layout_data ||
                "[]";
              const instanceRows =
                parseLayoutData(instanceLayoutData).rows;
              const normalized = ensureLayoutDataForRows(
                instanceData.exam_data,
                instanceRows,
                instanceData.instance.id,
              );
              initialFormDataByInstance[instanceData.instance.id] =
                normalized.examData;
            }
          });
          noLayoutInstances.forEach((instanceData: any) => {
            if (
              instanceData?.instance?.id &&
              instanceData.exam_data &&
              typeof instanceData.exam_data === "object" &&
              Object.keys(instanceData.exam_data).length > 0
            ) {
              const sourceLayoutRows = parseLayoutData(
                instanceData.instance?.layout_data || "[]",
              ).rows;
              const normalized = ensureLayoutDataForRows(
                instanceData.exam_data,
                sourceLayoutRows,
                instanceData.instance.id,
              );
              initialFormDataByInstance[instanceData.instance.id] =
                normalized.examData;
            }
          });
          // Layout tabs added to an imported exam start empty; show the imported values in them.
          const hasComponents = (bucket: any) =>
            Boolean(bucket) && Object.entries(bucket).some(([key, value]) => isNonEmptyComponent(key, value));
          const importedData = preferredSource && initialFormDataByInstance[preferredSource.instance.id];
          if (importedData) {
            regularInstances.forEach((instanceData: any) => {
              const instanceId = instanceData.instance.id;
              if (hasComponents(initialFormDataByInstance[instanceId])) return;
              const rows = parseLayoutData(
                instanceData.layout?.layout_data || instanceData.instance?.layout_data || "[]",
              ).rows;
              const cards = rows.flatMap((row: any) => row.cards || []);
              initialFormDataByInstance[instanceId] = ensureLayoutDataForRows(
                seedLayoutFromImportedData(importedData, cards, instanceId),
                rows,
                instanceId,
              ).examData;
            });
          }
          setExamFormDataByInstance(initialFormDataByInstance);
          // OptiTech exams show their source tabs instead of layout tabs, so they always open on the imported data.
          openImportedDataOnLoadRef.current =
            (Boolean(optitechExamKind(examData)) || !regularInstances.some(hasData)) &&
            noLayoutInstances.some(hasData);
          if (openImportedDataOnLoadRef.current) {
            // Don't paint the default layout for a frame before the imported view replaces it.
            setCardRows([]);
            setCustomWidths({});
            setGridItems([]);
          }

          const activeExamData =
            initialFormDataByInstance[chosen.instance.id];

          if (activeExamData && Object.keys(activeExamData).length > 0) {
            setExamFormData(activeExamData);
          } else if (chosen.layout && chosen.layout.layout_data) {
            await loadExamComponentData(
              chosen.instance.id,
              layoutDataStr,
              true,
            );
          }
        }
      } else {
        const source =
          preferredSource ?? noLayoutInstances.find(
            (e: any) => e?.instance?.id === chosen_active_instance_id,
            ) ?? noLayoutInstances[0];
        if (
          source?.instance?.id &&
          source.exam_data &&
          typeof source.exam_data === "object"
        ) {
          const sourceInstanceId = source.instance.id;
          const sourceLayoutDataStr = source.instance.layout_data || "[]";
          const sourceParsedLayout = parseLayoutData(sourceLayoutDataStr);
          setImportedLayoutWidth({
            layoutWidthPx: sourceParsedLayout.layoutWidthPx,
            sideInsetPx: sourceParsedLayout.sideInsetPx,
          });
          const normalized = ensureLayoutDataForRows(
            source.exam_data,
            sourceParsedLayout.rows,
            sourceInstanceId,
          );
          const { sources, bucket: fullDataBucket, layout: parsedFullDataLayout } =
            makeImportedExamView(normalized.examData, sourceInstanceId, !optitechExamKind(examData));
          fullDataSourcesRef.current[VIRTUAL_FULL_DATA_TAB_ID] = sources;
          setLayoutTabs([]);
          setActiveInstanceId(VIRTUAL_FULL_DATA_TAB_ID);
          setCardRows(parsedFullDataLayout.rows);
          setCustomWidths(parsedFullDataLayout.customWidths);
          setGridItems(parsedFullDataLayout.items);
          setExamFormData(fullDataBucket);
          setExamFormDataByInstance({
            [sourceInstanceId]: normalized.examData,
            [VIRTUAL_FULL_DATA_TAB_ID]: fullDataBucket,
          });
          return;
        }
        setLayoutTabs([]);
        setActiveInstanceId(VIRTUAL_FULL_DATA_TAB_ID);
        setCardRows([]);
        setCustomWidths({});
        setGridItems([]);
        setExamFormData({});
        setExamFormDataByInstance({});
      }
    };
    const loadData = async () => {
      if (!clientId) return;
      setLoadFailed(false);
      const merged = mergedPage.current;
      mergedPage.current = null;
      const restored = restoredPage.current;
      restoredPage.current = null;
      try {
        if (restored) {
          await showPage(restored, true);
          if (cancelled) return;
          setIsEditing(true);
          // Nothing is stored yet: the form differs from any saved state until the user saves.
          setBaseline({ restored: true });
          return;
        }
        // A copy this computer already has (e.g. the next OptiTech tab) swaps in place instead of blanking the page.
        // It may be out of date, so the stored exam is checked right after.
        const pageDataKey = examPageDataQueryKey(Number(examId));
        const copy = examId && !isNewMode ? queryClient.getQueryState<any>(pageDataKey) : undefined;
        const prefetched = merged ?? copy?.data;
        if (!prefetched) setLoading(true);
        setClipboardContentType(getClipboardContentType());
        if (examId && !isNewMode) {
          if (refreshed || !prefetched) {
            refreshed ??= await getExamPageData(Number(examId));
            if (cancelled) return;
            if (refreshed) queryClient.setQueryData(pageDataKey, refreshed);
          } else if (!merged && (copy!.isInvalidated || Date.now() - copy!.dataUpdatedAt > FRESH_COPY_MS)) {
            void checkStoredExam(prefetched.save_token);
          }
          // Every view of the exam (layout tabs, imported data, OptiTech cards) reads the notes without the import's label.
          const pageData = examPageView(refreshed ?? prefetched);
          session.current = { page: pageData };
          if (pageData) await showPage(pageData);
        } else {
          if (layoutIdFromSearch) void loadLatestPd();
          const layoutsTree = await getAllExamLayouts(currentClinic?.id, true);
          if (cancelled) return;
          setAvailableLayouts(layoutsTree as ExamLayout[]);

          if (layoutIdFromSearch) {
            const selectedLayoutId = Number(layoutIdFromSearch);
            const flattened = flattenExamLayouts(layoutsTree as ExamLayout[]);
            const map = new Map<number, ExamLayout>();
            flattened.forEach((layout) => {
              if (layout.id != null) map.set(layout.id, layout);
            });
            const resolvedLayout = map.get(selectedLayoutId) ?? await getExamLayoutById(selectedLayoutId);
            const selectedLayout = resolvedLayout?.id ? map.get(resolvedLayout.id) : undefined;
            if (cancelled) return;

            if (selectedLayout) {
              setFormData((prev) => ({
                ...prev,
                test_name: selectedLayout.name || prev.test_name,
              }));

              const layoutsToOpen = selectedLayout.is_group
                ? collectLeafLayouts(selectedLayout).filter(
                    (layout) => layout.id && !layout.is_group,
                  )
                : [selectedLayout];

              if (layoutsToOpen.length > 0) {
                const openedAt = Date.now();
                const tempTabs: LayoutTab[] = layoutsToOpen.map((layout, index) => ({
                  id: -openedAt - index,
                  layout_id: layout.id || 0,
                  name: layout.name || "",
                  layout_data: layout.layout_data || "[]",
                  isActive: index === 0,
                }));
                const entries = await Promise.all(
                  tempTabs.map(async (tab) => [
                    tab.id,
                    await prepareNewExamFormData(tab.id, tab.layout_data),
                  ] as const),
                );
                if (cancelled) return;

                const buckets = Object.fromEntries(entries);
                const activeTab = tempTabs[0];
                applyLayoutStructure(activeTab.layout_data);
                setLayoutTabs(tempTabs);
                setActiveInstanceId(activeTab.id);
                // Replace, not merge: a repeated load would otherwise leave the earlier tabs' data, saved as layout-less instances.
                setExamFormDataByInstance(buckets);
                setExamFormData(buckets[activeTab.id]);
              }
            }
          }
        }
      } catch (error) {
        console.error("Error loading exam:", error);
        if (!cancelled) setLoadFailed(true);
      } finally {
        if (!cancelled) {
          setLoading(false);
          setLoadVersion((version) => version + 1);
        }
      }
    };
    loadData();
    return () => {
      cancelled = true;
      ++latestLoadIdRef.current;
    };
  }, [
    clientId,
    examId,
    isNewMode,
    config.dbType,
    currentClinic?.id,
    layoutIdFromSearch,
    reloadVersion,
  ]);

  useLayoutEffect(() => {
    if (loading || !openImportedDataOnLoadRef.current) return;
    openImportedDataOnLoadRef.current = false;
    if (softopticSourceId != null) activateSoftopticSource();
    else handleActivateFullDataTab();
  }, [loading, loadVersion, softopticSourceId, activateSoftopticSource, handleActivateFullDataTab]);

  useEffect(() => {
    if (loading || baselineInitializedRef.current) return;
    const settle = () => {
      if (!baselineInitializedRef.current) setBaseline();
    };
    const timer = setTimeout(settle, 100);
    // Somebody may type sooner than that. What they type must count as a change, not as part of the loaded exam.
    const inputs = ["keydown", "beforeinput", "pointerdown", "paste"];
    inputs.forEach((name) => window.addEventListener(name, settle, true));
    return () => {
      clearTimeout(timer);
      inputs.forEach((name) => window.removeEventListener(name, settle, true));
    };
  }, [loading, loadVersion, setBaseline]);

  useEffect(() => {
    const prefetch = async () => {
      const types = [
        "old-refraction",
        "objective",
        "subjective",
        "final-subjective",
        "addition",
        "notes",
        "final-prescription",
      ] as const;
      await Promise.all(
        types.map((t) => {
          const cfg = examComponentRegistry.get(t as any);
          return cfg?.component
            ? cfg.component().catch(() => null)
            : Promise.resolve(null);
        }),
      );
    };
    prefetch();
  }, []);

  useEffect(() => {
    if (activeInstanceId != null && !isVirtualFullDataTabId(activeInstanceId)) lastLayoutTabIdRef.current = Number(activeInstanceId);
  }, [activeInstanceId]);

  useEffect(() => {
    if (activeInstanceId != null && !isVirtualFullDataTabId(activeInstanceId)) {
      const currentBucket = examFormDataByInstance[activeInstanceId] || {};
      if (!shallowEqual(currentBucket, examFormData)) {
        setExamFormDataByInstance((prev) => ({
          ...prev,
          [activeInstanceId]: examFormData,
        }));
      }
    }
  }, [examFormData]);

  useEffect(() => {
    if (!isVirtualFullDataTabId(activeInstanceId)) return;
    const sources = fullDataSourcesRef.current[VIRTUAL_FULL_DATA_TAB_ID] || {};
    setExamFormDataByInstance((prev) => {
      const nextState: Record<number | string, Record<string, any>> = {
        ...prev,
      };
      let changed = false;

      const keys = new Set([
        ...Object.keys(sources),
        ...Object.keys(examFormData),
      ]);

      keys.forEach((componentKey) => {
        const currentValue = examFormData[componentKey];
        const mappedSource = resolveFullDataSourceInstanceId(
          componentKey,
          currentValue,
          sources,
        ) ?? (isNonEmptyComponent(componentKey, currentValue) ? session.current.importedInstanceId : null);
        if (mappedSource == null) {
          if (sources[componentKey] != null) {
            delete sources[componentKey];
          }
          return;
        }

        if (sources[componentKey] == null) {
          sources[componentKey] = mappedSource;
        }

        const resolvedKey =
          typeof mappedSource === "number"
            ? mappedSource
            : Number(mappedSource);
        if (!Number.isFinite(resolvedKey)) return;
        if (isVirtualFullDataTabId(resolvedKey)) return;

        const existingBucket =
          nextState[resolvedKey] || prev[resolvedKey] || {};

        if (!currentValue) {
          if (existingBucket && existingBucket[componentKey]) {
            const updatedBucket = { ...existingBucket };
            delete updatedBucket[componentKey];
            nextState[resolvedKey] = updatedBucket;
            changed = true;
          }
          delete sources[componentKey];
          return;
        }

        if ((currentValue as any).__deleted) {
          const deletedValue = {
            ...currentValue,
            layout_instance_id: resolvedKey,
          };
          delete (deletedValue as any).source_layout_instance_id;
          const previousValue = existingBucket[componentKey];
          if (!shallowEqual(previousValue || {}, deletedValue)) {
            nextState[resolvedKey] = {
              ...existingBucket,
              [componentKey]: deletedValue,
            };
            changed = true;
          }
          return;
        }

        const updatedValue = {
          ...currentValue,
          layout_instance_id: resolvedKey,
        };
        delete (updatedValue as any).source_layout_instance_id;
        const previousValue = existingBucket[componentKey];
        if (!shallowEqual(previousValue || {}, updatedValue)) {
          nextState[resolvedKey] = {
            ...existingBucket,
            [componentKey]: updatedValue,
          };
          changed = true;
        }
      });

      const fullDataTabsByCard = (examFormData as any)?.[EXAM_DATA_UI_KEY]
        ?.tabsByCard;
      if (fullDataTabsByCard && typeof fullDataTabsByCard === "object") {
        Object.entries(fullDataTabsByCard).forEach(([tabsKey, tabs]) => {
          if (!Array.isArray(tabs)) return;
          const [type, cardId] = tabsKey.split(":");
          if ((type !== "old-refraction" && type !== "cover-test") || !cardId) {
            return;
          }

          const sourceKey = Object.keys(sources).find((key) =>
            key.startsWith(`${type}-${cardId}-`),
          );
          const mappedSource = sourceKey ? sources[sourceKey] : null;
          if (mappedSource == null) return;

          const resolvedKey =
            typeof mappedSource === "number"
              ? mappedSource
              : Number(mappedSource);
          if (!Number.isFinite(resolvedKey)) return;
          if (isVirtualFullDataTabId(resolvedKey)) return;

          const existingBucket =
            nextState[resolvedKey] || prev[resolvedKey] || {};
          const existingUi =
            existingBucket[EXAM_DATA_UI_KEY] &&
            typeof existingBucket[EXAM_DATA_UI_KEY] === "object"
              ? existingBucket[EXAM_DATA_UI_KEY]
              : {};
          const existingTabsByCard =
            existingUi.tabsByCard && typeof existingUi.tabsByCard === "object"
              ? existingUi.tabsByCard
              : {};
          const currentTabs = existingTabsByCard[tabsKey];

          if (JSON.stringify(currentTabs || null) === JSON.stringify(tabs)) {
            return;
          }

          nextState[resolvedKey] = {
            ...existingBucket,
            [EXAM_DATA_UI_KEY]: {
              ...existingUi,
              tabsByCard: {
                ...existingTabsByCard,
                [tabsKey]: tabs.map((tab: any, index: number) => ({
                  id: tab.id,
                  index: Number.isFinite(Number(tab.index))
                    ? Number(tab.index)
                    : index,
                  ...(tab.type ? { type: tab.type } : {}),
                })),
              },
            },
          };
          changed = true;
        });
      }

      return changed ? nextState : prev;
    });
  }, [examFormData, activeInstanceId]);

  // The layout tabs that are not on screen take the same PD.
  useEffect(() => {
    const edits = pdEdits.current.splice(0).filter(edit => edit.instanceId === activeInstanceId);
    const sources = edits.filter(edit => examFormData[edit.key] && isOwnPdBlock(examFormData[edit.key]));
    if (!sources.length) return;
    setExamFormDataByInstance(prev => {
      const next = { ...prev };
      for (const id of ownLayoutIds.current) {
        if (id === String(activeInstanceId) || !next[id]) continue;
        for (const key of new Set(sources.map(edit => edit.key))) {
          next[id] = spreadPd(next[id], examFormData[key], sources.filter(edit => edit.key === key));
        }
      }
      return next;
    });
  }, [examFormData]);

  // Event handlers
  const handleInputChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleSelectChange = (value: string, name: string) => {
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleEditButtonClick = () => {
    if (isEditing) {
      handleSave();
    } else {
      setIsEditing(true);
      setTimeout(() => {
        setBaseline();
      }, 0);
    }
  };

  useEffect(() => {
    const edit = () => { if (!loading && !isSaveInFlight && !isEditing) handleEditButtonClick(); };
    window.addEventListener('prysm:scan-edit-exam', edit);
    return () => window.removeEventListener('prysm:scan-edit-exam', edit);
  }, [loading, isSaveInFlight, isEditing]);

  const handleTabChange = (value: string) => {
    if (clientId && value !== config.sidebarTab) {
      handleNavigationAttempt(() => {
        navigate({
          to: "/clients/$clientId",
          params: { clientId: String(clientId) },
          search: { tab: value },
        });
      });
    }
  };

  // Build detail props
  const detailProps = useMemo(
    () =>
      createDetailProps(
        isEditing,
        isNewMode,
        exam,
        formData,
        examFormData,
        cardHandlers,
        handleInputChange,
        handleSelectChange,
        setFormData,
        (value: string) => {},
        toolboxActions,
        cardRows.map((row) => row.cards),
        {
          handleMultifocalOldRefraction: () => {},
          handleMultifocalSubjective: () => {},
          handleMultifocalOldRefractionExtension: () => {},
          coverTestTabs: computedCoverTestTabs as any,
          activeCoverTestTabs: activeCoverTestTabs as any,
          setActiveCoverTestTabs: setActiveCoverTestTabs as any,
          addCoverTestTab: addCoverTestTab as any,
          removeCoverTestTab: removeCoverTestTab as any,
          oldRefractionTabs: computedOldRefractionTabs as any,
          activeOldRefractionTabs: activeOldRefractionTabs as any,
          setActiveOldRefractionTabs: setActiveOldRefractionTabs as any,
          addOldRefractionTab: addOldRefractionTab as any,
          removeOldRefractionTab: removeOldRefractionTab as any,
          duplicateOldRefractionTab: duplicateOldRefractionTab as any,
          updateOldRefractionTabType: updateOldRefractionTabType as any,
          oldRefractionExtensionTabs:
            computedOldRefractionExtensionTabs as any,
          activeOldRefractionExtensionTabs:
            activeOldRefractionExtensionTabs as any,
          setActiveOldRefractionExtensionTabs:
            setActiveOldRefractionExtensionTabs as any,
          addOldRefractionExtensionTab: ((cardId: string, type: string) => {
            addOldRefractionExtensionTab(cardId, type);
            if (ownLayoutIds.current.has(String(activeInstanceId))) setExamFormData(prev => fillPd(prev, readPd([prev]),
              key => isOldGlassesCard(key) && prev[key].card_id === cardId && !hasTabContent(prev[key])));
          }) as any,
          removeOldRefractionExtensionTab:
            removeOldRefractionExtensionTab as any,
          duplicateOldRefractionExtensionTab:
            duplicateOldRefractionExtensionTab as any,
          updateOldRefractionExtensionTabType:
            updateOldRefractionExtensionTabType as any,
          layoutInstanceId: activeInstanceId,
          setExamFormData: setExamFormData,
        } as any,
      ),
    [
      isEditing,
      isNewMode,
      exam,
      formData,
      examFormData,
      cardHandlers,
      toolboxActions,
      cardRows,
      computedCoverTestTabs,
      activeCoverTestTabs,
      computedOldRefractionTabs,
      activeOldRefractionTabs,
      computedOldRefractionExtensionTabs,
      activeOldRefractionExtensionTabs,
      activeInstanceId,
    ],
  );

  const detailPropsWithOverrides: DetailProps = {
    ...detailProps,
    softopticView: Boolean(softopticTabs),
    isEditing: detailProps.isEditing && !isSaveInFlight,
    coverTestTabs: computedCoverTestTabs,
    availableExamLayouts: availableLayouts,
    onSelectLayout: id => {if (!isSaveInFlight) {setIsEditing(true); return handleSelectLayoutOption(id)}},
    isLayoutSelectionLoading: isAddingLayouts,
  };

  const handleRequestLayouts = useCallback(async () => {
    const clinicId = exam?.clinic_id ?? currentClinic?.id;
    if (leafLayouts.length === 0 && clinicId) {
      const res = await apiClient.getExamLayouts(clinicId, true);
      if (!res.error) {
        setAvailableLayouts((res.data || []) as ExamLayout[]);
      }
    }
  }, [leafLayouts.length, exam?.clinic_id, currentClinic?.id, setAvailableLayouts]);

  const currentExamAdditionSources = useMemo(() => {
    const sources: AdditionAddSourceMap = {};
    const buckets = [
      ...Object.values(examFormDataByInstance || {}),
      examFormData,
    ];

    buckets.forEach((bucket) => {
      const bucketSources = extractAdditionAddSourcesFromExamData(
        bucket as Record<string, unknown>,
      );

      Object.entries(bucketSources).forEach(([type, source]) => {
        const addType = type as AdditionAddType;
        sources[addType] = {
          ...(sources[addType] || {}),
          ...source,
        };
      });
    });

    return sources;
  }, [examFormDataByInstance, examFormData]);

  const currentExamAddTypeOptions = useMemo(
    () => getAdditionAddTypeOptions(currentExamAdditionSources),
    [currentExamAdditionSources],
  );

  const navigateToOrderFromCurrentExam = useCallback(
    (search: Record<string, string>) => {
      if (!clientId || !exam?.id) return;

      handleNavigationAttempt(() => {
        navigate({
          to: "/clients/$clientId/orders/new",
          params: { clientId: String(clientId) },
          search,
        });
      });
    },
    [clientId, exam?.id, handleNavigationAttempt, navigate],
  );

  const openRegularOrderFromCurrentExam = useCallback(
    (addType: OrderGlassesType) => {
      if (!exam?.id) return;

      navigateToOrderFromCurrentExam({
        importSourceId: String(exam.id),
        importSourceType: "exam",
        addType,
      });
    },
    [exam?.id, navigateToOrderFromCurrentExam],
  );

  const openContactLensOrderFromCurrentExam = useCallback(() => {
    if (!exam?.id) return;

    navigateToOrderFromCurrentExam({
      type: "contact",
      importSourceId: String(exam.id),
      importSourceType: "exam",
    });
  }, [exam?.id, navigateToOrderFromCurrentExam]);

  // Header actions
  const headerActions = isContactOrderEntry
    ? <ImportedSourceDataDialog recordType="exam" recordId={exam?.id} />
    : (
    <>
      <Select
        dir={direction}
        disabled={!isEditing || isSaveInFlight}
        value={formData.dominant_eye || ""}
        onValueChange={(value) => detailPropsWithOverrides.handleSelectChange(value, "dominant_eye")}
      >
        <SelectTrigger className="w-auto min-w-24 shrink-0 gap-2 px-2" aria-label={t("dominantEye")} title={t("dominantEye")}>
          <SelectValue placeholder={t("dominantEye")} />
        </SelectTrigger>
        <SelectContent dir={direction}>
          <SelectItem value="R">{t("rightEye")}</SelectItem>
          <SelectItem value="L">{t("leftEye")}</SelectItem>
        </SelectContent>
      </Select>
      {!isNewMode && (
        <>
          <ImportedSourceDataDialog recordType="exam" recordId={exam?.id} />
          {exam?.id && (
            <ExamOrderMenu
              additionTypes={currentExamAddTypeOptions}
              onGlassesOrder={openRegularOrderFromCurrentExam}
              onEmptyGlassesOrder={() => navigateToOrderFromCurrentExam({})}
              onContactLensOrder={openContactLensOrderFromCurrentExam}
            />
          )}
        </>
      )}

      {isNewMode && onCancel && (
        <Button
          variant="outline"
          className="h-9 px-4"
          onClick={(e) => {
            e.preventDefault();
            handleNavigationAttempt(() => {
              if (onCancel) onCancel();
            });
          }}
        >
          {t("cancel")}
        </Button>
      )}
      <SaveStatus state={saveState} onRetry={() => void handleSave()} />
      <Button
        variant={isEditing ? "outline" : "default"}
        className="h-9 px-4"
        onClick={handleEditButtonClick}
        disabled={isSaveInFlight}
        aria-label={t(isNewMode || isEditing ? "saveExam" : "editExam")}
        title={t(isNewMode || isEditing ? "saveExam" : "editExam")}
      >
        {isSaveInFlight ? (
          <Loader2 className="h-[18px] w-[18px] animate-spin" />
        ) : isNewMode || isEditing ? (
          <Save size={18} />
        ) : (
          <Edit size={18} />
        )}
      </Button>
    </>
  );

  // Render loading state
  if (loading || !currentClient) {
    return (
      <ExamLoadingState activeTab={activeTab} onTabChange={handleTabChange} actions={headerActions} />
    );
  }

  // Nothing may be typed into, or saved over, an exam that did not load.
  if (loadFailed) {
    return (
      <ExamNotFoundState activeTab={activeTab} onTabChange={handleTabChange}
        error={<LoadError onRetry={() => setReloadVersion(version => version + 1)} />} />
    );
  }

  // Render not found state
  if (!isNewMode && !loading && !exam) {
    return (
      <ExamNotFoundState activeTab={activeTab} onTabChange={handleTabChange} />
    );
  }

  const isOptitechExam = Boolean(exam && !isNewMode && Number(clientId) > 0 && optitechExamKind(exam));
  // The OptiTech tabs start with "glasses"; when it is active it joins the card's corner.
  const edgeLayoutTab = isContactOrderEntry || (isOptitechExam
    ? optitechExamKind(exam) === "glasses"
    : softopticTabs
      ? activeSoftopticTab?.key === softopticTabs[0]?.key
      : activeInstanceId != null && activeInstanceId === (direction === "rtl"
        ? layoutTabs.filter(isPersistableLayoutTab).at(-1)?.id
        : layoutTabs.find(isPersistableLayoutTab)?.id));

  // Main render
  return (
    <>
      <SiteHeader
        title={t("clients")}
        backLink="/clients"
        examInfo={<ExamBreadcrumbFields detailProps={detailPropsWithOverrides} />}
        hasUnsavedChanges={hasUnsavedChanges}
        tabs={{ activeTab, onTabChange: handleTabChange }}
      />
      <ClientSpaceLayout>
        <div
          ref={layoutWidthRef}
          className={`no-scrollbar flex h-full min-h-0 flex-1 flex-col overflow-hidden px-(--exam-page-padding) py-4 lg:py-5 ${usesTemplateLayout ? "exam-layout-page" : "[--exam-page-padding:1rem] lg:[--exam-page-padding:1.25rem]"}`}
          dir={direction}
          style={{
            scrollbarWidth: "none",
            msOverflowStyle: "none",
            marginInline: "auto",
            width: "100%",
            maxWidth: layoutMaxWidth ? `calc(${layoutMaxWidth} + 2 * var(--exam-page-padding))` : undefined,
          }}
        >
          <ExamRecoveryNotice found={recovery.found} onRestore={recovery.restore} onDiscard={(info) => void recovery.discard(info)} />
          {/* Layout Tabs */}
          <div className="shrink-0">
            <ExamLayoutTabs
              layoutTabs={layoutTabs}
              activeInstanceId={activeInstanceId}
              onTabClick={id => {if (!isSaveInFlight) handleLayoutTabChange(id)}}
              onTabDrop={(id,index) => {if (!isSaveInFlight) {setIsEditing(true); void handleLayoutTabDrop(id,index)}}}
              onFullDataClick={() => {
                if (isSaveInFlight) return
                // A second click on the active All data tab returns to the layout tab it replaced.
                if (isVirtualFullDataTabId(activeInstanceId)) {
                  const layoutTabsOnly = layoutTabs.filter((tab) => !isVirtualFullDataTabId(tab.id))
                  const back = layoutTabsOnly.find((tab) => tab.id === lastLayoutTabIdRef.current) || layoutTabsOnly[0]
                  if (back) handleLayoutTabChange(back.id)
                  return
                }
                handleActivateFullDataTab()
              }}
              hasTabData={(tab) =>
                Object.entries(withoutSharedPd(
                  tab.id === activeInstanceId
                    ? examFormData
                    : examFormDataByInstance[tab.id] || {},
                  layoutTabs.filter(other => other.id !== tab.id && isOwnLayoutTab(other))
                    .map(other => other.id === activeInstanceId ? examFormData : examFormDataByInstance[other.id]),
                )).some(([key, value]) => isNonEmptyComponent(key, value))
              }
              onRemoveTab={id => {if (!isSaveInFlight) {setIsEditing(true); void handleRemoveLayoutTab(id)}}}
              actions={headerActions}
              tabsSlot={isOptitechExam ? <OptitechExamTabs clientId={Number(clientId)} exam={exam!} /> : undefined}
              importedTabs={isContactOrderEntry ? (
                <div role="tablist" aria-label={t("softoptic.examTabs.label")}>
                  <button type="button" role="tab" aria-selected="true" id={`${contactOrderPanelId}-tab`}
                    aria-controls={contactOrderPanelId} style={examLayoutFolderTabStyle(true)}>
                    {t("softoptic.examTabs.contactLens")}
                  </button>
                </div>
              ) : softopticTabs ? (
                <SoftopticExamTabs tabs={softopticTabs} activeTab={activeSoftopticTab?.key ?? null}
                  onTabChange={tab => {
                    if (isSaveInFlight) return;
                    setSoftopticTab(tab);
                    if (!isSoftopticView) activateSoftopticSource();
                  }}
                />
              ) : undefined}
              addLayoutAction={!isOptitechExam && !isContactOrderEntry ? (
                <LayoutSelectorDropdown
                  availableLayouts={availableLayouts}
                  onSelectLayout={id => {if (!isSaveInFlight) {setIsEditing(true); return handleSelectLayoutOption(id)}}}
                  onRequestLayouts={handleRequestLayouts}
                  isLoading={isAddingLayouts || isSaveInFlight}
                  disabled={isSaveInFlight}
                  extraMenuItems={isEditing && isSoftopticView ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuCheckboxItem checked={showEmptySoftopticSections} onCheckedChange={setShowEmptySoftopticSections}>
                        {t("softoptic.visit.showEmpty")}
                      </DropdownMenuCheckboxItem>
                    </>
                  ) : undefined}
                  iconOnly
                />
              ) : undefined}
            />
          </div>

          <div data-exam-surface
            {...(isContactOrderEntry ? { role: "tabpanel", id: contactOrderPanelId, "aria-labelledby": `${contactOrderPanelId}-tab` } : {})}
            className={`bg-card min-h-0 flex-1 rounded-xl border-0 shadow-sm ${edgeLayoutTab ? "rounded-ss-none" : ""}`}>
            <div
              ref={layoutContentRef}
              className="no-scrollbar h-full overflow-y-auto overscroll-contain rounded-[inherit]"
              style={{ scrollbarWidth: "none", msOverflowStyle: "none" }}
            >
              <form ref={formRef} className="flex min-h-full flex-col" style={{ zoom: examContentZoom }} aria-busy={isSaveInFlight} onSubmit={event => {event.preventDefault(); void handleSave();}}><fieldset disabled={isSaveInFlight} className="contents">
                {isContactOrderEntry ? (
                  <>
                    {linkedOrder && <SoftopticContactLensTab orders={[linkedOrder]} />}
                    {contactEntry && <SoftopticContactCheckList checks={contactEntry.checks} />}
                    {!linkedOrder && !isFetchingContactOrder && !contactEntry?.checks.length && (
                      <p className="text-muted-foreground p-10 text-center text-sm">{t("softoptic.examTabs.empty")}</p>
                    )}
                  </>
                ) : activeSoftopticTab && !activeSoftopticTab.cards.length ? (
                  <p className="text-muted-foreground p-10 text-center text-sm">{t("softoptic.examTabs.empty")}</p>
                ) : (
                <ExamLayoutRenderer
                  cardRows={displayedLayout.rows}
                  customWidths={displayedLayout.customWidths}
                  gridItems={displayedLayout.items}
                  rowWidths={rowWidths}
                  rowRefs={rowRefs}
                  isEditing={isEditing && !isSaveInFlight}
                  detailProps={detailPropsWithOverrides}
                  clipboardContentType={clipboardContentType}
                  activeCoverTestTabs={activeCoverTestTabs}
                  computedCoverTestTabs={computedCoverTestTabs}
                  activeOldRefractionTabs={activeOldRefractionTabs}
                  computedOldRefractionTabs={computedOldRefractionTabs}
                  activeOldRefractionExtensionTabs={
                    activeOldRefractionExtensionTabs
                  }
                  computedOldRefractionExtensionTabs={
                    computedOldRefractionExtensionTabs
                  }
                  examFormData={examFormData}
                  setExamFormData={setExamFormData}
                  toolboxActions={toolboxActions}
                  onCopy={handleCopy}
                  onPaste={handlePaste}
                />
                )}
              </fieldset></form>
            </div>
          </div>
        </div>
      </ClientSpaceLayout>
      <UnsavedChangesDialog
        open={showUnsavedDialog}
        onConfirm={() => { recovery.close("discarded"); handleUnsavedConfirm(); }}
        onCancel={handleUnsavedCancel}
      />
    </>
  );
}

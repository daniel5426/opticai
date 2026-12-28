import { useTranslation } from "react-i18next";
import { importedExamName } from "@/lib/opticplus-cards";
import { arrangeOpticPlusExam } from "@/lib/opticplus-exam-layout";
import React, { useState, useEffect, useMemo, useRef } from "react";
import { CustomModal } from "@/components/ui/custom-modal";
import { useQueryClient } from "@tanstack/react-query";
import { examPageDataQueryKey, getExamPageData } from "@/lib/db/exams-db";
import { normalizeDominantEye, useClientDominantEye } from "@/hooks/client/useClientDominantEye";
import { withOptitechNotesUnlabeled } from "@/lib/optitech-exam-notes";
import { optitechExamKind } from "@/lib/optitech-exam-tabs";
import { buildFullDataLayoutDataFromExamData } from "@/pages/exam-detail/imported-layout";
import {
  ExamCardRenderer,
  CardItem,
} from "@/components/exam/ExamCardRenderer";
import Tabs, { Tab } from "@uiw/react-tabs-draggable";
import { Combine, Loader2 } from "lucide-react";
import { ExamGridLayout } from "@/components/exam/ExamGridLayout";
import {
  GridLayoutItem,
  legacyRowsToGridItems,
  parseLayoutData,
} from "@/pages/exam-detail/utils";
import {
  ensureLayoutDataForRows,
  getTabsForCard,
} from "@/lib/exam-ui-metadata";

interface ExamPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  examId: number | null;
  onNext?: () => void;
  onPrev?: () => void;
  hasNext?: boolean;
  hasPrev?: boolean;
  /** Adds a button that opens the previewed exam. */
  onOpenExam?: () => void;
}

interface LayoutTab {
  id: number;
  layout_id: number;
  name: string;
  layout_data: string;
  isActive: boolean;
}

interface CardRow {
  id: string;
  cards: CardItem[];
}

const FULL_DATA_NAME = "כל הנתונים";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAppLocale } from "@/localization/use-app-locale";
import { LoadError } from "@/components/LoadError";

export function ExamPreviewModal({
  isOpen,
  onClose,
  examId,
  onNext,
  onPrev,
  hasNext,
  hasPrev,
  onOpenExam,
}: ExamPreviewModalProps) {
  const { t, i18n } = useTranslation();
  const { direction } = useAppLocale();
  const queryClient = useQueryClient();
  // The exam asked for last: a slower answer for an earlier one must not replace it.
  const requestedId = useRef<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [examData, setExamData] = useState<any>(null);
  const [activeInstanceId, setActiveInstanceId] = useState<number | null>(null);
  const [layoutTabs, setLayoutTabs] = useState<LayoutTab[]>([]);
  const [cardRows, setCardRows] = useState<CardRow[]>([]);
  const [gridItems, setGridItems] = useState<GridLayoutItem[]>([]);
  const [examFormData, setExamFormData] = useState<Record<string, any>>({});
  const [examFormDataByInstance, setExamFormDataByInstance] = useState<
    Record<number, Record<string, any>>
  >({});
  const [activeOldRefractionTabs, setActiveOldRefractionTabs] = useState<
    Record<string, string>
  >({});
  const [
    activeOldRefractionExtensionTabs,
    setActiveOldRefractionExtensionTabs,
  ] = useState<Record<string, string>>({});
  const [activeCoverTestTabs, setActiveCoverTestTabs] = useState<
    Record<string, number>
  >({});

  const oldRefractionTabs = useMemo(
    () => buildOldRefractionTabs(cardRows, examFormData),
    [cardRows, examFormData],
  );

  const coverTestTabs = useMemo(
    () => buildCoverTestTabs(cardRows, examFormData),
    [cardRows, examFormData],
  );

  const oldRefractionExtensionTabs = useMemo(
    () => buildOldRefractionExtensionTabs(cardRows, examFormData),
    [cardRows, examFormData],
  );

  const resolvedActiveOldRefractionTabs = useMemo(() => {
    return Object.fromEntries(
      Object.entries(oldRefractionTabs).map(([cardId, tabs]) => [
        cardId,
        activeOldRefractionTabs[cardId] &&
        tabs.includes(activeOldRefractionTabs[cardId])
          ? activeOldRefractionTabs[cardId]
          : tabs[0],
      ]),
    );
  }, [oldRefractionTabs, activeOldRefractionTabs]);

  const resolvedActiveOldRefractionExtensionTabs = useMemo(() => {
    return Object.fromEntries(
      Object.entries(oldRefractionExtensionTabs).map(([cardId, tabs]) => [
        cardId,
        activeOldRefractionExtensionTabs[cardId] &&
        tabs.includes(activeOldRefractionExtensionTabs[cardId])
          ? activeOldRefractionExtensionTabs[cardId]
          : tabs[0],
      ]),
    );
  }, [oldRefractionExtensionTabs, activeOldRefractionExtensionTabs]);

  const previewItems = useMemo(() => {
    const items = gridItems.length ? gridItems : legacyRowsToGridItems(cardRows);
    return items.some(item => item.type.startsWith("opticplus-")) ? arrangeOpticPlusExam(items) : items;
  }, [gridItems, cardRows]);

  const previewLanes = useMemo(() => {
    const maxLane = previewItems.reduce(
      (max, item) => Math.max(max, item.y),
      -1,
    );
    return Array.from(
      { length: Math.max(0, maxLane + 1) },
      (_, index) => index,
    );
  }, [previewItems]);

  useEffect(() => {
    if (isOpen && examId) {
      loadData(examId);
    } else {
      // Reset state when closed
      setExamData(null);
      setLayoutTabs([]);
      setCardRows([]);
      setGridItems([]);
      setExamFormData({});
      setExamFormDataByInstance({});
      setActiveOldRefractionTabs({});
      setActiveOldRefractionExtensionTabs({});
      setActiveCoverTestTabs({});
      setActiveInstanceId(null);
    }
  }, [isOpen, examId]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;
      if (e.key === "ArrowLeft" && hasNext) {
        onNext?.();
      } else if (e.key === "ArrowRight" && hasPrev) {
        onPrev?.();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, hasNext, hasPrev, onNext, onPrev]);

  const loadData = async (id: number) => {
    requestedId.current = id;
    setLoading(true);
    setLoadFailed(false);
    try {
      // Shared with the exam page, so an exam loaded ahead shows at once.
      const pageData = await queryClient.fetchQuery({ queryKey: examPageDataQueryKey(id), queryFn: () => getExamPageData(id), staleTime: 60_000 });
      if (requestedId.current !== id) return;
      if (pageData) {
        setExamData(pageData.exam);

        const instances = pageData.instances || [];
        // Imported exams (SoftOptic) keep no layout: show a card for every filled component, as the exam page does.
        const layoutOf = (inst: any) =>
          inst.instance.layout_data ||
          inst.layout?.layout_data ||
          buildFullDataLayoutDataFromExamData(
            withOptitechNotesUnlabeled(pageData.exam, inst.exam_data || {}) || {},
            !optitechExamKind(pageData.exam),
          );
        const tabs: LayoutTab[] = instances.map((inst: any) => ({
          id: inst.instance.id,
          layout_id: inst.instance.layout_id,
          name: inst.layout?.name || importedExamName(t, pageData.exam?.test_name) || "ללא שם",
          layout_data: layoutOf(inst),
          isActive: inst.instance.id === pageData.chosen_active_instance_id,
        }));

        setLayoutTabs(tabs);

        const dataByInstance: Record<number, Record<string, any>> = {};
        instances.forEach((inst: any) => {
          const rawExamData = withOptitechNotesUnlabeled(pageData.exam, inst.exam_data || {});
          const rows = parseLayoutData(layoutOf(inst)).rows;
          dataByInstance[inst.instance.id] =
            rawExamData && typeof rawExamData === "object"
              ? ensureLayoutDataForRows(rawExamData, rows, inst.instance.id)
                  .examData
              : {};
        });
        setExamFormDataByInstance(dataByInstance);

        const activeTab = tabs.find((t) => t.isActive) || tabs[0];
        if (activeTab) {
          setActiveInstanceId(activeTab.id);
          applyLayoutStructure(activeTab.layout_data);
          setExamFormData(dataByInstance[activeTab.id] || {});
        }
      }
    } catch (error) {
      if (requestedId.current !== id) return;
      console.error("Error loading preview data:", error);
      setLoadFailed(true);
    } finally {
      if (requestedId.current === id) setLoading(false);
    }
  };

  const applyLayoutStructure = (layoutData?: string) => {
    if (!layoutData) {
      setCardRows([]);
      setGridItems([]);
      return;
    }
    const parsed = parseLayoutData(layoutData);
    setCardRows(parsed.rows);
    setGridItems(parsed.items);
  };

  const handleLayoutTabChange = (id: number) => {
    const tab = layoutTabs.find((t) => t.id === id);
    if (!tab) return;

    setLayoutTabs((prev) => prev.map((t) => ({ ...t, isActive: t.id === id })));
    setActiveInstanceId(id);
    applyLayoutStructure(tab.layout_data);
    setExamFormData(examFormDataByInstance[id] || {});
    setActiveOldRefractionTabs({});
    setActiveOldRefractionExtensionTabs({});
    setActiveCoverTestTabs({});
  };

  const headerContent = useMemo(
    () => (
      <div className="flex items-center gap-4">
        {/* A single layout has nothing to switch to, and the title already names the exam. */}
        {layoutTabs.length > 1 && (
          <div dir={direction} className="relative max-w-[40vw] overflow-x-auto whitespace-nowrap" style={{ scrollbarWidth: "none" }}>
            <Tabs
              activeKey={activeInstanceId?.toString() || ""}
              style={{
                gap: 6,
                position: "relative",
                backgroundColor: "hsl(var(--card))",
                padding: "4px",
                borderRadius: "8px",
              }}
              onTabClick={(id) => handleLayoutTabChange(Number(id))}
            >
              {layoutTabs.map((tab) => (
                <Tab
                  key={tab.id}
                  id={tab.id.toString()}
                  style={{
                    backgroundColor: tab.isActive
                      ? "hsl(var(--primary))"
                      : "hsl(var(--card))",
                    color: tab.isActive
                      ? "hsl(var(--primary-foreground))"
                      : "hsl(var(--foreground))",
                    padding: "4px 12px",
                    borderRadius: "6px",
                    fontSize: "13px",
                    fontWeight: "500",
                    cursor: "pointer",
                  }}
                >
                  {tab.name === FULL_DATA_NAME ? (
                    <Combine size={16} />
                  ) : (
                    tab.name
                  )}
                </Tab>
              ))}
            </Tabs>
          </div>
        )}
        {onOpenExam && <Button size="sm" className="h-8" onClick={onOpenExam}>{t("examList.history.openExam")}</Button>}
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            disabled={!hasPrev}
            onClick={onPrev}
            title="הקודם"
            className="h-8 w-8"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            disabled={!hasNext}
            onClick={onNext}
            title="הבא"
            className="h-8 w-8"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
        </div>
      </div>
    ),
    [layoutTabs, activeInstanceId, onNext, onPrev, hasNext, hasPrev, onOpenExam, t, direction],
  );

  // An exam that recorded no dominant eye shows the client's, as the client sidebar does.
  const { data: clientDominantEye } = useClientDominantEye(examData?.client_id);
  const dominantEye = normalizeDominantEye(examData?.dominant_eye) ?? clientDominantEye;

  return (
    <CustomModal
      isOpen={isOpen}
      onClose={onClose}
      title={importedExamName(t, examData?.test_name, examData?.type) || t("examDetails")}
      subtitle={
        examData
          ? `${examData.exam_date ? new Date(examData.exam_date).toLocaleDateString(i18n.language) : ""}${dominantEye ? ` · ${t("dominantEye")}: ${t(dominantEye === "R" ? "rightEye" : "leftEye")}` : ""}`
          : undefined
      }
      width="!w-[95vw] max-w-[95vw]"
      className="h-[85vh]"
      headerContent={headerContent}
    >
      {loading ? (
        <div className="flex flex-col items-center justify-center gap-4 py-20">
          <Loader2 className="text-primary h-8 w-8 animate-spin" />
          <p className="text-muted-foreground">טוען נתונים...</p>
        </div>
      ) : loadFailed ? (
        <LoadError className="py-20" onRetry={() => { if (examId) void loadData(examId); }} />
      ) : (
        <div className="space-y-6 pb-6" dir="ltr">
          {/* Cards Container */}
          <div className="mt-4 overflow-x-hidden">
            {cardRows.length > 0 ? (
              <ExamGridLayout
                items={previewItems}
                lanes={previewLanes}
                renderItem={(item, cardIndex, laneItems) => (
                  <ExamCardRenderer
                    item={item}
                    rowCards={laneItems}
                    isEditing={false}
                    mode="detail"
                    detailProps={{
                      isEditing: false,
                      isNewMode: false,
                      exam: examData,
                      formData: {},
                      examFormData: examFormData,
                      fieldHandlers: {},
                      handleInputChange: () => {},
                      handleSelectChange: () => {},
                      setFormData: () => {},
                      setExamFormData,
                      layoutInstanceId: activeInstanceId || undefined,
                      handleNotesChange: () => {},
                      allRows: cardRows.map((r) => r.cards),
                      oldRefractionTabs,
                      activeOldRefractionTabs: resolvedActiveOldRefractionTabs,
                      setActiveOldRefractionTabs,
                      oldRefractionExtensionTabs,
                      activeOldRefractionExtensionTabs:
                        resolvedActiveOldRefractionExtensionTabs,
                      setActiveOldRefractionExtensionTabs,
                      coverTestTabs,
                      activeCoverTestTabs,
                      setActiveCoverTestTabs,
                    }}
                    hideEyeLabels={item.showEyeLabels === false}
                    currentCardIndex={cardIndex}
                  />
                )}
              />
            ) : (
              <div className="flex flex-col items-center justify-center py-10 opacity-50">
                <p>אין נתונים להצגה בפריסה זו</p>
              </div>
            )}
          </div>
        </div>
      )}
    </CustomModal>
  );
}

function buildTabsByCard(
  cardRows: CardRow[],
  examFormData: Record<string, any>,
  type: "cover-test" | "old-refraction" | "old-refraction-extension",
): Record<string, string[]> {
  const cardIds = cardRows.flatMap((row) =>
    row.cards.filter((card) => card.type === type).map((card) => card.id),
  );

  return Object.fromEntries(
    cardIds
      .map((cardId) => {
        const tabs = getTabsForCard(examFormData, type, cardId).map(
          (tab) => tab.id,
        );
        return [cardId, tabs] as const;
      })
      .filter(([, tabs]) => tabs.length > 0),
  );
}

function buildCoverTestTabs(
  cardRows: CardRow[],
  examFormData: Record<string, any>,
): Record<string, string[]> {
  return buildTabsByCard(cardRows, examFormData, "cover-test");
}

function buildOldRefractionTabs(
  cardRows: CardRow[],
  examFormData: Record<string, any>,
): Record<string, string[]> {
  return buildTabsByCard(cardRows, examFormData, "old-refraction");
}

function buildOldRefractionExtensionTabs(
  cardRows: CardRow[],
  examFormData: Record<string, any>,
): Record<string, string[]> {
  return buildTabsByCard(cardRows, examFormData, "old-refraction-extension");
}

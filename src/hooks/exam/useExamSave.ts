import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { useSaveController } from "@/hooks/shared/useSaveController";
import { saveExamWorkspace, stableSaveJson, type ExamWorkspacePayload, type ExamWorkspaceResponse } from "@/lib/exam-workspace";
import { buildExamSubmission, diffExamDraft, mergeExamChanges, submissionStored, type ExamDraft, type ExamPage } from "@/lib/exam-draft";
import { cardName, clashToConflict } from "@/lib/exam-draft-labels";
import { examPageView } from "@/lib/optitech-exam-notes";
import { askSaveConflicts } from "@/lib/save-conflicts";
import { getExamPageData } from "@/lib/db/exams-db";
import { useCallback, useEffect, useRef, useLayoutEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { examPageDataQueryKey } from "@/lib/db/exams-db";
import { toast } from "sonner";
import { OpticalExam } from "@/lib/db/schema-interface";
import { LayoutTab } from "@/pages/exam-detail/types";
import { inputSyncManager } from "@/components/exam/shared/OptimizedInputs";
import {
  parseLayoutData,
  VIRTUAL_FULL_DATA_TAB_ID,
  isNonEmptyComponent,
  isPersistableLayoutTab,
  isVirtualFullDataTabId,
  resolveFullDataSourceInstanceId,
} from "@/pages/exam-detail/utils";
import { ensureTabsMetadataForRows } from "@/lib/exam-ui-metadata";
import { syncSavedClientExam } from "@/hooks/client/clientTabCache";

interface ExamPageConfig {
  dbType: "exam" | "opticlens";
  sidebarTab: string;
  paramName: string;
  newTitle: string;
  detailTitle: string;
  headerInfo: (id: string) => string;
  saveSuccessNew: string;
  saveSuccessUpdate: string;
  saveErrorNew: string;
  saveErrorNewData: string;
}

/** The exam as this form loaded it. It belongs to the form: the query cache can drop or replace its copy at any time. */
export interface ExamSession {
  page?: ExamPage;
  /** The imported instance that receives values typed into a card it has no data for. */
  importedInstanceId?: number | null;
  /** A creation the server may have carried out although its reply never arrived. It is repeated as it was. */
  creation?: { key: string; payload: ExamWorkspacePayload };
}

interface UseExamSaveParams {
  session: React.MutableRefObject<ExamSession>;
  /** Shows an exam that now also holds somebody else's changes. */
  onMerged?: (page: ExamPage) => void;
  hasUnsavedChanges?: boolean;
  checkDirty?: () => boolean;
  onCreated?: (id: number) => void;
  onReconcile?: () => void;
  /** Runs before a request leaves, and after the exam is stored. */
  onAttempt?: () => void;
  onStored?: () => void;
  formRef: React.RefObject<HTMLFormElement | null>;
  isSaveInFlight: boolean;
  setIsSaveInFlight: (value: boolean) => void;
  isNewMode: boolean;
  setIsEditing: (value: boolean) => void;
  formData: Partial<OpticalExam>;
  setFormData: React.Dispatch<React.SetStateAction<Partial<OpticalExam>>>;
  exam: OpticalExam | null;
  setExam: React.Dispatch<React.SetStateAction<OpticalExam | null>>;
  examFormData: Record<string, any>;
  examFormDataByInstance: Record<number | string, Record<string, any>>;
  setExamFormDataByInstance: React.Dispatch<
    React.SetStateAction<Record<number | string, Record<string, any>>>
  >;
  fullDataSourcesRef: React.MutableRefObject<
    Record<number, Record<string, number | string | null>>
  >;
  layoutTabs: LayoutTab[];
  setLayoutTabs: React.Dispatch<React.SetStateAction<LayoutTab[]>>;
  activeInstanceId: number | null;
  setActiveInstanceId: React.Dispatch<React.SetStateAction<number | null>>;
  setExamFormData: React.Dispatch<React.SetStateAction<Record<string, any>>>;
  clientId: string | undefined;
  currentClinic: { id?: number } | null | undefined;
  currentUser: { id?: number } | null | undefined;
  config: ExamPageConfig;
  setBaseline: (data?: any) => void;
  allowNavigationRef: React.MutableRefObject<boolean>;
  navigate: (options: any) => void;
  onSave?: (exam: OpticalExam, ...examData: any[]) => void;
}

const asPage = (saved: ExamWorkspaceResponse, base: ExamPage | undefined, tabs: LayoutTab[]): ExamPage => {
  const instances = new Map((base?.instances || []).map(row => [row.instance.id, row]));
  for (const id of saved.removed_instance_ids) instances.delete(id);
  for (const row of saved.instances) {
    const tab = tabs.find(item => (saved.client_keys[String(item.id)] ?? item.id) === row.instance.id);
    instances.set(row.instance.id, {
      ...(tab && { layout: { id: tab.layout_id, name: tab.name, layout_data: tab.layout_data } }), ...instances.get(row.instance.id), ...row });
  }
  return { ...base, exam: saved.exam, instances: [...instances.values()], save_token: saved.save_token };
};

const withServerIds = (draft: ExamDraft, keys: Record<string, number>): ExamDraft => ({
  ...draft,
  tabs: draft.tabs.map(tab => ({ ...tab, id: keys[String(tab.id)] ?? tab.id })),
  buckets: Object.fromEntries(Object.entries(draft.buckets).map(([id, data]) => [keys[id] ?? id, data])),
});

const statusOf = (reason: unknown) => (reason as { status?: number })?.status;

/** The server looked at the request and said no. An ended sign-in or a busy server says nothing about the request. */
const isRefusal = (status = 500) => status >= 400 && status < 500 && ![401, 403, 408, 425, 429].includes(status);

export function useExamSave({
  session,
  onMerged,
  hasUnsavedChanges = true,
  checkDirty,
  onCreated,
  onReconcile,
  onAttempt,
  onStored,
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
}: UseExamSaveParams) {
  const queryClient = useQueryClient();
  const { t, i18n } = useTranslation();
  const controller = useSaveController({ dirty: hasUnsavedChanges, identity: clientId });
  // An update the server may have carried out although its reply never arrived.
  const unconfirmed = useRef<ExamWorkspacePayload | null>(null);
  // This form edits one exam. After it closes, a late reply may refresh lists but never another form.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);

  // Use refs to ensure handleSave (which is a stable callback) can access the
  // MOST RECENT data even after calling inputSyncManager.flush().
  const formDataRef = useRef(formData);
  const examFormDataRef = useRef(examFormData);
  const examFormDataByInstanceRef = useRef(examFormDataByInstance);
  const layoutTabsRef = useRef(layoutTabs);

  useLayoutEffect(() => {
    formDataRef.current = formData;
  }, [formData]);
  useLayoutEffect(() => {
    examFormDataRef.current = examFormData;
  }, [examFormData]);
  useLayoutEffect(() => {
    examFormDataByInstanceRef.current = examFormDataByInstance;
  }, [examFormDataByInstance]);
  useLayoutEffect(() => {
    layoutTabsRef.current = layoutTabs;
  }, [layoutTabs]);

  /** Everything the form holds now, with the values of the combined view put back into the instances they came from. */
  const readDraft = useCallback(() => {
    // Read from the refs: the local state variables (formData, examFormData, etc.) still hold the values of the
    // previous render right after inputSyncManager.flush().
    const currentFormData = formDataRef.current;
    const currentExamFormData = examFormDataRef.current;
    const currentExamFormDataByInstance = examFormDataByInstanceRef.current;
    const currentLayoutTabs = layoutTabsRef.current;
    const currentActiveInstanceId = activeInstanceId;
    const realLayoutTabs = currentLayoutTabs.filter(isPersistableLayoutTab);
    const saveBuckets: Record<number | string, Record<string, any>> = {
      ...currentExamFormDataByInstance,
    };
    const unplaced: Record<string, any> = {};

    if (
      currentActiveInstanceId != null &&
      !isVirtualFullDataTabId(currentActiveInstanceId)
    ) {
      saveBuckets[currentActiveInstanceId] = currentExamFormData;
    }

    if (isVirtualFullDataTabId(currentActiveInstanceId)) {
      const sources =
        fullDataSourcesRef.current[VIRTUAL_FULL_DATA_TAB_ID] || {};
      const keys = new Set([
        ...Object.keys(sources),
        ...Object.keys(currentExamFormData),
      ]);

      keys.forEach((componentKey) => {
        const currentValue = currentExamFormData[componentKey];
        const mappedSource = resolveFullDataSourceInstanceId(
          componentKey,
          currentValue,
          sources,
        ) ?? (isNonEmptyComponent(componentKey, currentValue) ? session.current.importedInstanceId : null);
        const resolvedKey = mappedSource == null ? NaN : Number(mappedSource);
        if (!Number.isFinite(resolvedKey) || isVirtualFullDataTabId(resolvedKey)) {
          // Never report "Saved" for a value that has nowhere to go.
          if (isNonEmptyComponent(componentKey, currentValue)) unplaced[componentKey] = currentValue;
          return;
        }

        const existingBucket = saveBuckets[resolvedKey] || {};

        if (!currentValue) {
          if (existingBucket[componentKey]) {
            const updatedBucket = { ...existingBucket };
            delete updatedBucket[componentKey];
            saveBuckets[resolvedKey] = updatedBucket;
          }
          return;
        }

        const updatedValue = {
          ...currentValue,
          layout_instance_id: resolvedKey,
        };
        delete (updatedValue as any).source_layout_instance_id;
        saveBuckets[resolvedKey] = {
          ...existingBucket,
          [componentKey]: updatedValue,
        };
      });
    }

    delete saveBuckets[VIRTUAL_FULL_DATA_TAB_ID];

    realLayoutTabs.forEach((tab) => {
      const bucket = saveBuckets[tab.id];
      if (!bucket) return;
      const normalized = ensureTabsMetadataForRows(
        bucket,
        parseLayoutData(tab.layout_data).rows,
      );
      if (normalized.changed) {
        saveBuckets[tab.id] = normalized.examData;
      }
    });

    const draft: ExamDraft = {
      fields: { ...currentFormData, type: currentFormData.type ?? config.dbType },
      buckets: saveBuckets,
      tabs: realLayoutTabs,
    };
    return { draft, unplaced, currentActiveInstanceId, currentExamFormData };
  }, [activeInstanceId, config.dbType, fullDataSourcesRef, session]);

  const handleSave = useCallback(async () => {
    if (isSaveInFlight || controller.busy.current) return;

    // Flush any pending updates from optimized components
    flushSync(() => inputSyncManager.flush());
    if (!isNewMode && !(checkDirty ? checkDirty() : hasUnsavedChanges)) return;
    if (formRef.current && !formRef.current.reportValidity()) return;

    const { draft, unplaced, currentActiveInstanceId, currentExamFormData } = readDraft();
    const { buckets: saveBuckets, tabs: realLayoutTabs } = draft;
    const [unplacedCard] = Object.keys(unplaced);
    if (unplacedCard) {
      toast.error(t('saveStatus.missingTarget', { card: cardName(unplacedCard, i18n.language) }));
      return;
    }

    const askAbout = (clashes: ReturnType<typeof mergeExamChanges>['clashes']) =>
      askSaveConflicts(clashes.map(clash => clashToConflict(clash, t, i18n.language)));

    /** Creates the exam. A retry after a lost reply returns the first one, because it repeats the same request and key. */
    const create = async (payload: ExamWorkspacePayload) => {
      const { key, payload: submitted } = session.current.creation ??= { key: crypto.randomUUID(), payload };
      onAttempt?.();
      try {
        let saved: ExamWorkspaceResponse;
        try {
          saved = await saveExamWorkspace(undefined, submitted, key);
        } catch (reason) {
          if (statusOf(reason)) throw reason;
          saved = await saveExamWorkspace(undefined, submitted, key);
        }
        session.current.creation = undefined;
        return { saved, complete: stableSaveJson(submitted) === stableSaveJson(payload) };
      } catch (reason) {
        // A refusal is final: the next attempt is a new request. Otherwise the exam may exist, so the request stays the same.
        if (isRefusal(statusOf(reason))) session.current.creation = undefined;
        throw reason;
      }
    };

    /** Updates the exam, keeping what other people stored in the meantime. Undefined when there is nothing to send. */
    const update = async (examId: number, loaded: ExamPage, edited: ExamDraft) => {
      let base = loaded;
      let mine = edited;
      let merged = false;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const payload = buildExamSubmission(base, mine, { isNew: false, activeInstanceId: currentActiveInstanceId });
        if (!payload) return { saved: undefined, base, mine, merged };
        try {
          const saved = await saveExamWorkspace(examId, payload, crypto.randomUUID());
          unconfirmed.current = null;
          return { saved, base, mine, merged };
        } catch (reason) {
          const status = statusOf(reason);
          const uncertain = !status || status >= 500;
          if (!uncertain && status !== 409) throw reason;
          if (uncertain) unconfirmed.current = payload;
          const latest: ExamPage | undefined = examPageView(await getExamPageData(examId).catch(() => { throw reason; }));
          if (!latest) throw reason;
          const stored = submissionStored(latest, payload);
          if (stored) {
            unconfirmed.current = null;
            return { saved: { ...latest, removed_instance_ids: payload.removed_instance_ids, client_keys: stored } as unknown as ExamWorkspaceResponse, base, mine, merged };
          }
          if (uncertain || latest.save_token === base.save_token) throw reason;
          const earlier = unconfirmed.current && submissionStored(latest, unconfirmed.current);
          if (earlier) {
            // The newer copy is this form's own earlier save, whose reply was lost.
            unconfirmed.current = null;
            base = latest;
            mine = withServerIds(mine, earlier);
            continue;
          }
          const changes = diffExamDraft(base, mine);
          let next = mergeExamChanges(latest, changes);
          if (next.clashes.length) {
            const choices = await askAbout(next.clashes);
            if (!choices) throw reason;
            next = mergeExamChanges(latest, changes, choices);
          }
          base = latest;
          mine = next.draft;
          merged = true;
        }
      }
      throw new Error('exam_save_conflict');
    };

    setIsSaveInFlight(true);
    try {
      await controller.run(async () => {
        let saved: ExamWorkspaceResponse | undefined;
        let base = isNewMode ? undefined : session.current.page;
        let mine = draft;
        let merged = false;
        const keys: Record<string, number> = {};
        if (isNewMode) {
          mine = { ...draft, fields: { ...draft.fields, client_id: Number(clientId), clinic_id: currentClinic?.id,
            user_id: draft.fields.user_id || currentUser?.id, exam_date: draft.fields.exam_date || new Date().toISOString().split('T')[0] } };
          const created = await create(buildExamSubmission(undefined, mine, { isNew: true, activeInstanceId: currentActiveInstanceId })!);
          saved = created.saved;
          Object.assign(keys, saved.client_keys);
          if (!created.complete) {
            // The form changed after the first attempt: store the rest as an edit of the exam that attempt created.
            base = asPage(saved, undefined, realLayoutTabs);
            mine = withServerIds(mine, saved.client_keys);
          }
        }
        if (!isNewMode || base) {
          const examId = saved?.exam.id ?? exam?.id;
          if (!examId || !base) throw new Error('exam_not_loaded');
          const result = await update(examId, base, mine);
          if (!result.saved && !saved && !result.merged) { setBaseline(); return; }
          saved = result.saved ?? { exam: result.base.exam, instances: [], removed_instance_ids: [], client_keys: {}, save_token: result.base.save_token } as unknown as ExamWorkspaceResponse;
          ({ base, mine, merged } = result);
          Object.assign(keys, saved.client_keys);
        }
        if (!saved) return;
        const remap = (id: number | string) => keys[String(id)] ?? Number(id);
        const nextActive = currentActiveInstanceId != null ? remap(currentActiveInstanceId) : null;
        // The "all data" view keeps where each card is stored; a layout saved for the first time has a new id now.
        const sources = fullDataSourcesRef.current[VIRTUAL_FULL_DATA_TAB_ID] || {};
        for (const key of Object.keys(sources)) if (sources[key] != null) sources[key] = remap(sources[key]!);
        const page: ExamPage = { ...asPage(saved, base, mine.tabs), chosen_active_instance_id: nextActive };
        queryClient.setQueryData(examPageDataQueryKey(saved.exam.id!), page);
        syncSavedClientExam(queryClient, saved.exam, config.dbType);
        onStored?.();
        if (!open.current) return;
        session.current.page = page;
        onReconcile?.();
        if (merged) {
          onMerged?.(page);
          toast.success(t('saveStatus.merged'));
        } else {
          const buckets: Record<number | string, Record<string, any>> = {};
          const removed = new Set(saved.removed_instance_ids);
          for (const [key, value] of Object.entries(saveBuckets)) if (!removed.has(remap(key))) buckets[remap(key)] = value;
          for (const row of saved.instances) buckets[row.instance.id] = row.exam_data;
          const nextData = isVirtualFullDataTabId(currentActiveInstanceId) ? currentExamFormData : buckets[nextActive!] || currentExamFormData;
          flushSync(() => {
            setExam(saved!.exam);
            setFormData({ ...saved!.exam });
            setExamFormDataByInstance(buckets);
            setLayoutTabs(realLayoutTabs.map(tab => ({ ...tab, id: remap(tab.id), clientKey: (tab as any).clientKey || String(tab.id) })));
            setActiveInstanceId(nextActive); setExamFormData(nextData); setIsEditing(true);
          });
          setBaseline();
        }
        onSave?.(saved.exam);
        if (isNewMode) {
          onCreated?.(saved.exam.id!);
          allowNavigationRef.current = true;
          await navigate({ to: '/clients/$clientId/exams/$examId', params: { clientId: String(saved.exam.client_id ?? clientId), examId: String(saved.exam.id) }, replace: true });
          allowNavigationRef.current = false;
        }
      });
    } catch (reason) {
      const status = statusOf(reason);
      toast.error(t(/conflict|409/.test(String(reason)) ? 'saveStatus.conflict' : status ? 'saveStatus.error' : 'saveStatus.unknown'));
    } finally { if (open.current) setIsSaveInFlight(false); }

  }, [
    formRef,
    hasUnsavedChanges,
    onCreated,
    isSaveInFlight,
    setIsSaveInFlight,
    isNewMode,
    setIsEditing,
    // formData, // Removed from dependencies as we use refs
    // setFormData,
    exam,
    setExam,
    // examFormData, // Removed
    // examFormDataByInstance, // Removed
    setExamFormDataByInstance,
    fullDataSourcesRef,
    // layoutTabs, // Removed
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
    queryClient,
    readDraft,
  ]);

  return { handleSave, readDraft, saveState: controller.state };
}

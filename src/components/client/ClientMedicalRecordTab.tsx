import { useKeyboardSave } from "@/hooks/shared/useKeyboardSave";
import { SaveStatus } from "@/components/SaveStatus";
import { useSaveController } from "@/hooks/shared/useSaveController";
import { ListPageHeader } from "@/components/list-page-header"
import { ImportedSourceDataDialog } from "@/components/migration/ImportedSourceDataDialog";
import React, { useState, ChangeEvent, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { PencilIcon, Plus, SaveIcon, TrashIcon } from "lucide-react";
import { useParams } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  createMedicalLog as createMedicalLogApi,
  updateMedicalLog as updateMedicalLogApi,
  deleteMedicalLog as deleteMedicalLogApi,
  getMedicalLogsByClientId,
} from "@/lib/db/medical-logs-db";
import { LoadError } from "@/components/LoadError";
import { ClientMergedNotice } from "@/components/client/ClientMergedNotice";
import { changedFields } from "@/lib/field-changes";
import { saveRecordChanges } from "@/lib/client-records";
import { mergedIntoClient, requireValidDates, saveErrorMessage } from "@/lib/save-error-message";
import { MedicalLog } from "@/lib/db/schema-interface";
import { useUser } from "@/contexts/UserContext";
import { DateInput } from "@/components/ui/date";
import {
  clientQueryKeys,
  removeQueryItemById,
  replaceQueryItemById,
  upsertQueryItemById,
  useClientMedicalLogsQuery,
} from "@/hooks/client/useClientTabQueries";
import { useAppLocale } from "@/localization/use-app-locale";
import { CustomModal } from "@/components/ui/custom-modal";
import { useTranslation } from "react-i18next";

const EMPTY_MEDICAL_LOGS: MedicalLog[] = [];
const NOTE_FIELDS = ["log", "log_date"] as const;

type MedicalRecord = MedicalLog & {
  isEditing?: boolean;
  uiKey?: number;
  /** The note as it was when it was opened for editing. */
  loaded?: MedicalLog;
  /** Sent with a new note, so a repeated save never stores it twice. */
  requestKey?: string;
};

interface ClientMedicalRecordTabProps {
  enabled?: boolean;
  /** Reports whether any open note has text that was not saved yet. */
  onDirtyChange?: (dirty: boolean) => void;
}

export const hasUnsavedMedicalRecords = (records: MedicalRecord[], saved: MedicalLog[]) => {
  const savedById = new Map(saved.map((log) => [log.id, log]));
  return records.some((record) => {
    if (!record.isEditing || record.id === undefined) return false;
    if (record.id < 0) return Boolean(record.log?.trim());
    const original = record.loaded ?? savedById.get(record.id);
    return !original || Boolean(changedFields(original, record, NOTE_FIELDS));
  });
};

const MedicalRecordsSkeleton = ({ direction }: { direction: "rtl" | "ltr" }) => (
  <div className="relative ms-6" dir={direction}>
    <div className="space-y-8">
      {[0, 1, 2].map((item) => (
        <div key={item} className="relative">
          {item < 2 && (
            <div className="bg-primary/10 absolute top-6 start-3 h-[calc(100%+2rem-6px)] w-0.5" />
          )}
          <div className="relative h-6">
            <Skeleton className="absolute top-1/2 start-0 h-6 w-6 -translate-y-1/2 rounded-full" />
            <Skeleton className="absolute top-1/2 start-10 h-4 w-36 -translate-y-1/2" />
          </div>
          <div className="mt-4 ms-14 space-y-2">
            <Skeleton className="h-4 w-full max-w-3xl" />
            <Skeleton className="h-4 w-4/5 max-w-2xl" />
            <Skeleton className="h-4 w-3/5 max-w-xl" />
          </div>
        </div>
      ))}
    </div>
  </div>
);

export const ClientMedicalRecordTab = ({
  enabled = true,
  onDirtyChange,
}: ClientMedicalRecordTabProps) => {
  const { t } = useTranslation();
  const { direction, locale } = useAppLocale();
  const { clientId } = useParams({ from: "/clients/$clientId" });
  const clientIdNum = Number(clientId);
  const queryClient = useQueryClient();
  const medicalLogsQuery = useClientMedicalLogsQuery(clientIdNum, enabled);
  const medicalLogs = medicalLogsQuery.data ?? EMPTY_MEDICAL_LOGS;
  const queryKey = clientQueryKeys.medicalLogs(clientIdNum);
  const { currentClinic } = useUser();
  const [records, setRecords] = useState<MedicalRecord[]>([]);
  const [tempIdCounter, setTempIdCounter] = useState(-1);
  const [recordToDelete, setRecordToDelete] = useState<MedicalRecord | null>(null);
  const [mergedInto, setMergedInto] = useState<number | null>(null);
  const recordsRef = useRef(records);
  recordsRef.current = records;

  const recordsClientRef = useRef(clientIdNum);
  const savingRecords = useRef(new Set<number>());
  const [savingRecordIds, setSavingRecordIds] = useState<number[]>([]);
  const saveController = useSaveController({identity:clientIdNum});
  const [statusRecordId, setStatusRecordId] = useState<number | null>(null);

  useEffect(() => {
    const sameClient = recordsClientRef.current === clientIdNum;
    if (!sameClient) setMergedInto(null);
    recordsClientRef.current = clientIdNum;
    const sortedLogs = [...medicalLogs].sort((a, b) => {
      const dateA = new Date(a.log_date || "").getTime();
      const dateB = new Date(b.log_date || "").getTime();
      if (dateB !== dateA) {
        return dateB - dateA;
      }
      return (b.id || 0) - (a.id || 0);
    });
    setRecords((prev) => {
      const drafts = sameClient ? prev.filter(record => record.isEditing) : [];
      const draftById = new Map(drafts.map(record => [record.id, record]));
      const savedIds = new Set(sortedLogs.map(log => log.id));
      const retainedDrafts = drafts.filter(record => !savedIds.has(record.id));
      const normalizedSaved = sortedLogs.map(log => draftById.get(log.id) || { ...log, isEditing: false });
      if (sameClient && prev.length) {
        const incoming = new Map(normalizedSaved.map(record => [record.id, record]));
        const existing = new Set(prev.map(record => record.id));
        return [...prev.filter(record => record.isEditing || incoming.has(record.id)).map(record => record.isEditing ? record : {...incoming.get(record.id)!, uiKey:record.uiKey}),
          ...normalizedSaved.filter(record => !existing.has(record.id))];
      }
      return [...retainedDrafts, ...normalizedSaved];
    });
  }, [medicalLogs, clientIdNum]);

  const isDirty = hasUnsavedMedicalRecords(records, medicalLogs);
  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;
  useEffect(() => {
    onDirtyChangeRef.current?.(isDirty);
  }, [isDirty]);
  // Unmounting drops the drafts, so the page must stop treating them as unsaved.
  useEffect(() => () => onDirtyChangeRef.current?.(false), []);

  const addNewRecord = () => {
    const newTempId = tempIdCounter - 1;
    setTempIdCounter(newTempId);

    const newRecord: MedicalRecord = {
      id: newTempId,
      client_id: Number(clientId),
      log_date: new Date().toISOString().split("T")[0],
      log: "",
      isEditing: true,
      requestKey: crypto.randomUUID(),
    };
    setRecords((prev) => {
      const updatedRecords = [newRecord, ...prev];
      return updatedRecords;
    });
  };

  const handleContentChange = (id: number, content: string) => {
    setRecords(
      records.map((record) =>
        record.id === id ? { ...record, log: content } : record,
      ),
    );
  };

  const saveRecord = async (id: number) => {
    if (savingRecords.current.has(id) || saveController.busy.current) return;
    setStatusRecordId(id);
    savingRecords.current.add(id);
    setSavingRecordIds([...savingRecords.current]);

    try {
      await saveController.run(async () => {
        // Read here: saving first commits a date that is still being typed.
        const record = recordsRef.current.find((r) => r.id === id);
        if (!record) return;
        requireValidDates();
        const showSaved = (saved: MedicalLog) => setRecords((prev) =>
          prev.map((r) => r.id === id ? { ...saved, uiKey: record.uiKey ?? id, isEditing: true, loaded: saved } : r),
        );
        if (id < 0) {
          const newLog = await createMedicalLogApi({
            client_id: clientIdNum,
            clinic_id: currentClinic?.id,
            log_date: record.log_date || new Date().toISOString().split("T")[0],
            log: record.log || "",
          }, record.requestKey);
          showSaved(newLog);
          queryClient.setQueryData<MedicalLog[]>(queryKey, (current) =>
            upsertQueryItemById(current, newLog),
          );
          if (recordsClientRef.current === clientIdNum) setStatusRecordId(newLog.id!);
          toast.success("הרשומה נשמרה בהצלחה");
          return;
        }
        const loaded = record.loaded ?? medicalLogs.find((log) => log.id === id)!;
        if (!changedFields(loaded, record, NOTE_FIELDS)) return;
        const updatedLog = await saveRecordChanges<MedicalLog>({
          base: loaded,
          draft: record,
          fields: NOTE_FIELDS,
          send: (body) => updateMedicalLogApi(id, body),
          load: async () => (await getMedicalLogsByClientId(clientIdNum)).find((log) => log.id === id),
        });
        showSaved(updatedLog);
        queryClient.setQueryData<MedicalLog[]>(queryKey, (current) =>
          replaceQueryItemById(current, updatedLog),
        );
        toast.success("הרשומה עודכנה בהצלחה");
      });
    } catch (error) {
      if (recordsClientRef.current === clientIdNum) setMergedInto(mergedIntoClient(error));
      toast.error(saveErrorMessage(error, "שגיאה בשמירת הרשומה"));
    } finally {
      savingRecords.current.delete(id);
      setSavingRecordIds([...savingRecords.current]);
    }
  };

  useKeyboardSave({enabled:enabled && records.some(record=>record.isEditing), isSaving:saveController.isSaving, onSave:()=>{
    const focused = document.activeElement?.closest<HTMLElement>('[data-medical-record-id]');
    const id = focused?.dataset.medicalRecordId;
    if (id) return saveRecord(Number(id));
    // Nothing focused: save the open note that has unsaved text.
    const dirty = records.find(record => record.id !== undefined && hasUnsavedMedicalRecords([record], medicalLogs));
    if (dirty) return saveRecord(dirty.id!);
  }});

  const editRecord = (id: number) => {
    setRecords(
      records.map((record) =>
        record.id === id ? { ...record, isEditing: true, loaded: record } : record,
      ),
    );
  };

  const deleteRecord = async (id: number) => {
    try {
      if (id < 0) {
        setRecords((prev) => prev.filter((record) => record.id !== id));
        toast.success(t("trashDraftRemoved"));
      } else {
        // Other notes may be typed in meanwhile, so the list is not put back after a refusal.
        const success = await deleteMedicalLogApi(id);
        if (success) {
          setRecords((prev) => prev.filter((record) => record.id !== id));
          queryClient.setQueryData<MedicalLog[]>(queryKey, (current) =>
            removeQueryItemById(current, id),
          );
        } else {
          toast.error("שגיאה במחיקת הרשומה");
        }
      }
    } catch (error) {
      toast.error("שגיאה במחיקת הרשומה");
    }
  };

  const handleDateInputChange = (
    id: number,
    e: ChangeEvent<HTMLInputElement>,
  ) => {
    const inputValue = e.target.value;
    setRecords((prevRecords) =>
      prevRecords.map((record) =>
        record.id === id ? { ...record, log_date: inputValue } : record,
      ),
    );
  };

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return new Intl.DateTimeFormat(
      locale === "he" ? "he-IL" : locale === "fr" ? "fr-FR" : "en-US",
      {
      year: "numeric",
      month: "long",
      day: "numeric",
      },
    ).format(date);
  };

  return (
    <div className="mx-auto flex w-full max-w-[1024px] flex-col" dir={direction}>
      <ListPageHeader
        title={t("medicalRecord")}
        className="mb-6 items-center"
        actions={<Button onClick={addNewRecord} dir={direction}>
          {t("newMedicalRecord")}
          <Plus className="ms-2 h-4 w-4" />
        </Button>}
      />

      {mergedInto && <ClientMergedNotice clientId={mergedInto} />}
      {medicalLogsQuery.isError && !medicalLogsQuery.data && <LoadError onRetry={() => void medicalLogsQuery.refetch()} />}
      {medicalLogsQuery.isLoading ? (
        <MedicalRecordsSkeleton direction={direction} />
      ) : records.length === 0 ? (medicalLogsQuery.isError ? null :
        <div className="text-muted-foreground py-10 text-center" dir={direction}>
          אין רשומות רפואיות להצגה. לחץ על "הוספת רשומה חדשה" כדי להתחיל.
        </div>
      ) : (
        <div className="relative ms-6">
          <div className="space-y-8">
            {records.map((record, index) => (
              <div key={record.id ?? `new-${index}`} data-medical-record-id={record.id} className="group/record relative">
                {index < records.length - 1 && (
                  <div className="bg-primary/30 absolute top-6 start-3 h-[calc(100%+2rem-6px)] w-0.5" />
                )}

                <div
                  className={
                    record.isEditing ? "relative h-10" : "relative h-6"
                  }
                >
                  <div className="bg-primary absolute top-1/2 start-3 z-10 -ms-3 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full">
                    <div className="bg-background h-2 w-2 rounded-full" />
                  </div>

                  <div className="absolute top-1/2 start-10 flex -translate-y-1/2 items-center">
                    <div className="ms-3">
                      {record.isEditing && record.id !== undefined ? (
                        <DateInput
                          disabled={savingRecordIds.includes(record.id!)}
                          name={`medical-log-date-${record.id}`}
                          value={record.log_date || ""}
                          onChange={(e) => handleDateInputChange(record.id!, e)}
                          className="w-40 text-sm"
                        />
                      ) : (
                        <span
                          className="text-muted-foreground hover:text-primary cursor-pointer text-sm"
                          onClick={() =>
                            record.id !== undefined && editRecord(record.id)
                          }
                        >
                          {record.log_date
                            ? formatDate(record.log_date)
                            : "תאריך לא זמין"}
                        </span>
                      )}
                    </div>

                    <div className={`ms-1 flex gap-1 ${record.isEditing ? "" : "pointer-events-none opacity-0 group-hover/record:pointer-events-auto group-hover/record:opacity-100 group-focus-within/record:pointer-events-auto group-focus-within/record:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100"}`}>
                      {!record.isEditing && <ImportedSourceDataDialog recordType="medical_log" recordId={record.id} />}
                      {statusRecordId === record.id && <SaveStatus state={saveController.state} onRetry={() => void saveRecord(record.id!)}/>}
                      {record.isEditing ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={t("saveStatus.save")}
                          disabled={savingRecordIds.includes(record.id!)}
                          onClick={() =>
                            record.id !== undefined && saveRecord(record.id)
                          }
                          className="h-8 w-8 p-0"
                        >
                          <SaveIcon className="h-4 w-4" />
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={t("editMedicalRecord")}
                          onClick={() =>
                            record.id !== undefined && editRecord(record.id)
                          }
                          className="h-8 w-8 p-0"
                        >
                          <PencilIcon className="size-3.5" />
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={savingRecordIds.includes(record.id!)}
                        onClick={() => setRecordToDelete(record)}
                        aria-label={t("trashMoveConfirm")}
                        className="text-destructive hover:text-destructive h-8 w-8 p-0"
                      >
                        <TrashIcon className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>

                <div className="mt-4 ms-14 text-foreground">
                    {record.isEditing ? (
                      <Textarea
                        value={record.log || ""}
                        disabled={savingRecordIds.includes(record.id!)}
                        onChange={(e) =>
                          record.id !== undefined &&
                          handleContentChange(record.id, e.target.value)
                        }
                        placeholder="הזן את תוכן הרשומה הרפואית..."
                        className="min-h-[100px] resize-none"
                        dir={direction}
                      />
                    ) : (
                      <div className="text-sm whitespace-pre-wrap break-words" dir={direction}>
                        {record.log || "אין תוכן"}
                      </div>
                    )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      <CustomModal
        isOpen={Boolean(recordToDelete)}
        onClose={() => setRecordToDelete(null)}
        title={t("trashMoveTitle")}
        description={t("trashMoveDescription", { item: t("trashTypeMedicalNote") })}
        onConfirm={() => {
          if (recordToDelete?.id !== undefined) void deleteRecord(recordToDelete.id)
          setRecordToDelete(null)
        }}
        confirmText={t("trashMoveConfirm")}
        cancelText={t("cancel")}
        direction={direction}
      />
    </div>
  );
};

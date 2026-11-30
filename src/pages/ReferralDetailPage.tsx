import { flushSync } from "react-dom";
import { SaveStatus } from "@/components/SaveStatus";
import { useSaveController } from "@/hooks/shared/useSaveController";
import React, {
  useState,
  useEffect,
  useRef,
  useLayoutEffect,
  useCallback,
} from "react";
import { FileDown, FileText, Loader2, Save, Edit, Printer } from "lucide-react";
import { useParams, useNavigate, useLocation } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { SiteHeader } from "@/components/site-header";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Card } from "@/components/ui/card";
import { Referral, Client } from "@/lib/db/schema-interface";
import {
  getReferralById,
  updateReferral,
  createReferral,
} from "@/lib/db/referral-db";
import { getClientById } from "@/lib/db/clients-db";
import { toast } from "sonner";
import { ReferralOldPrescription } from "@/components/ReferralOldPrescription";
import { latestOldPrescription, type OldPrescription } from "@/lib/old-refraction-source";
import { CompactPrescriptionTab } from "@/components/exam/CompactPrescriptionTab";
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
import { CompactPrescriptionExam } from "@/lib/db/schema-interface";
import { apiClient } from "@/lib/api-client";
import { ClientSpaceLayout } from "@/layouts/ClientSpaceLayout";
import { Skeleton } from "@/components/ui/skeleton";
import { useClientSidebar } from "@/contexts/ClientSidebarContext";
import { useUser } from "@/contexts/UserContext";
import { inputSyncManager } from "@/components/exam/shared/OptimizedInputs";
import { useKeyboardSave } from "@/hooks/shared/useKeyboardSave";
import { useUnsavedChanges } from "@/hooks/shared/useUnsavedChanges";
import { NotesCard } from "@/components/ui/notes-card";
import { DateInput } from "@/components/ui/date";
import { syncSavedClientReferral } from "@/hooks/client/clientTabCache";
import { exportReferralToDocx, exportReferralToPdf, printReferralPdf } from "@/lib/referral-docx";
import { sortKeysDeep } from "./exam-detail/utils";
import { clientFullName } from "@/lib/client-name";

export default function ReferralDetailPage() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { currentClinic } = useUser();
  const [loading, setLoading] = useState(true);
  const [client, setClient] = useState<Client | null>(null);
  const [activeTab, setActiveTab] = useState("referrals");

  // Check if we're on the create route
  const isNewReferral = location.pathname.endsWith("/referrals/new");
  const [isEditing, setIsEditing] = useState(isNewReferral);

  // Get params for nested referral routes
  const routeParams = useParams({ strict: false }) as {clientId?: string; referralId?: string};
  const savedReferralId = useRef<number | null>(null);
  const clientIdFromRoute = routeParams.clientId as string | undefined;
  const referralId = isNewReferral
    ? undefined
    : ((routeParams as any).referralId as string | undefined);

  const [formData, setFormData] = useState<Referral>({
    client_id: 0,
    referral_notes: "",
    prescription_notes: "",
    date: "",
    type: "",
    urgency_level: "",
    recipient: "",
    referral_data: {
      "clinical-findings": {
        r_iop: "",
        l_iop: "",
        clinical_impression: "",
      },
    },
  });
  const [fieldErrors, setFieldErrors] = useState<{ date?: string }>({});
  const [isExportInFlight, setIsExportInFlight] = useState(false);
  const [isPdfExportInFlight, setIsPdfExportInFlight] = useState(false);
  const [isPrintInFlight, setIsPrintInFlight] = useState(false);

  const [compactPrescription, setCompactPrescription] =
    useState<CompactPrescriptionExam | null>(null);
  const [compactPrescriptionFormData, setCompactPrescriptionFormData] =
    useState<CompactPrescriptionExam>({
      referral_id: 0,
    });

  const type: ExamComponentType = "compact-prescription";
  const compactPrescriptionFormDataRef = useRef(compactPrescriptionFormData);
  useLayoutEffect(() => {
    compactPrescriptionFormDataRef.current = compactPrescriptionFormData;
  }, [compactPrescriptionFormData]);

  const [oldPrescription, setOldPrescription] = useState<OldPrescription>({});
  // What was loaded, saved or filled in by itself: only a change from it is unsaved work.
  const [oldPrescriptionBase, setOldPrescriptionBase] = useState<OldPrescription>({});
  const oldPrescriptionRef = useRef(oldPrescription);
  useLayoutEffect(() => {
    oldPrescriptionRef.current = oldPrescription;
  }, [oldPrescription]);
  const oldPrescriptionChanges =
    JSON.stringify(sortKeysDeep(oldPrescription)) === JSON.stringify(sortKeysDeep(oldPrescriptionBase))
      ? null
      : oldPrescription;

  const getSerializedState = useCallback(
    () =>
      JSON.stringify({
        formData: sortKeysDeep(formData),
        compactPrescriptionFormData: sortKeysDeep(compactPrescriptionFormData),
        oldPrescription: oldPrescriptionChanges && sortKeysDeep(oldPrescriptionChanges),
      }),
    [formData, compactPrescriptionFormData, oldPrescriptionChanges],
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
    isNewMode: isNewReferral,
  });

  const saveController = useSaveController({dirty: hasUnsavedChanges, identity: clientIdFromRoute});
  const formDataRef = useRef(formData); formDataRef.current = formData;

  const getExamFormData = useCallback(
    () => ({ [type]: compactPrescriptionFormDataRef.current }),
    [type],
  );

  const fieldHandlers = {
    [type]: (field: string, value: string) =>
      handleCompactPrescriptionChange(
        field as keyof CompactPrescriptionExam,
        value,
      ),
  };
  const toolboxActions = createToolboxActions(getExamFormData, fieldHandlers);
  const [clipboardSourceType, setClipboardSourceType] =
    useState<ExamComponentType | null>(null);

  useEffect(() => {
    setClipboardSourceType(getClipboardContentType());
  }, []);

  const currentCard = { id: "compact-prescription", type };
  const allRows = [[currentCard]];

  const handleCopy = () => {
    inputSyncManager.flush();
    copyToClipboard(type, compactPrescriptionFormDataRef.current);
    setClipboardSourceType(type);
    toast.success("נתוני הממרשם הועתקו");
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
      sourceData as any,
      compactPrescriptionFormDataRef.current as any,
      sourceType,
      type,
    );

    Object.entries(copiedData).forEach(([key, value]) => {
      if (key !== "id" && value !== undefined) {
        handleCompactPrescriptionChange(
          key as keyof CompactPrescriptionExam,
          String(value),
        );
      }
    });

    toast.success("נתונים הודבקו בהצלחה");
  };

  const { currentClient } = useClientSidebar();

  useEffect(() => {
    if (savedReferralId.current && Number(referralId) === savedReferralId.current) return;
    const loadReferralData = async () => {
      try {
        setLoading(true);

        // Load client data first
        const clientId = isNewReferral
          ? clientIdFromRoute
          : formData.client_id?.toString();
        if (clientId) {
          const clientData = await getClientById(Number(clientId));
          setClient(clientData || null);
        } else if (currentClient) {
          setClient(currentClient);
        }

        if (isNewReferral) {
          if (clientIdFromRoute) {
            setFormData((prev: Referral) => ({
              ...prev,
              client_id: Number(clientIdFromRoute),
            }));
          }
          setLoading(false);
          return;
        }

        if (!referralId) {
          setLoading(false);
          return;
        }

        const referral = await getReferralById(Number(referralId));
        if (referral) {
          setFormData(referral);

          // Load client if not already loaded
          if (!client && referral.client_id) {
            const clientData = await getClientById(referral.client_id);
            setClient(clientData || null);
          }

          const old = (referral as any).referral_data?.["old-refraction"] || {};
          setOldPrescription(old);
          setOldPrescriptionBase(old);

          const cp = (referral as any).referral_data?.["compact-prescription"];
          if (cp) {
            setCompactPrescription(cp);
            setCompactPrescriptionFormData(cp);
          } else {
            setCompactPrescriptionFormData((prev: CompactPrescriptionExam) => ({
              ...prev,
              referral_id: Number(referralId),
            }));
          }

          // Ensure referral_data has the expected structure
          setFormData((prev) => ({
            ...prev,
            referral_data: {
              ...prev.referral_data,
              "clinical-findings": {
                r_iop:
                  (prev.referral_data as any)?.["clinical-findings"]?.r_iop ||
                  "",
                l_iop:
                  (prev.referral_data as any)?.["clinical-findings"]?.l_iop ||
                  "",
                clinical_impression:
                  (prev.referral_data as any)?.["clinical-findings"]
                    ?.clinical_impression || "",
              },
            },
          }));
        }
      } catch (error) {
        console.error("Error loading referral:", error);
        toast.error("שגיאה בטעינת ההפניה");
      } finally {
        setLoading(false);
      }
    };

    loadReferralData();
  }, [referralId, isNewReferral, clientIdFromRoute, currentClient]);

  // A new referral starts with the client's latest prescription, unless the card was filled meanwhile.
  useEffect(() => {
    if (!isNewReferral || !clientIdFromRoute) return;
    let cancelled = false;
    void latestOldPrescription(Number(clientIdFromRoute))
      .then((latest) => {
        if (cancelled || !latest || savedReferralId.current || Object.keys(oldPrescriptionRef.current).length) return;
        setOldPrescription(latest);
        setOldPrescriptionBase(latest);
      })
      .catch((error) => console.error("Error loading the latest prescription:", error));
    return () => {
      cancelled = true;
    };
  }, [isNewReferral, clientIdFromRoute]);

  useEffect(() => {
    if (!loading && !baselineInitializedRef.current) {
      const timer = window.setTimeout(() => setBaseline(), 100);
      return () => window.clearTimeout(timer);
    }
  }, [loading, setBaseline, baselineInitializedRef]);

  const handleInputChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    if (name === "date" && value) {
      setFieldErrors((prev) => ({ ...prev, date: undefined }));
    }
  };

  const handleCompactPrescriptionChange = (
    field: keyof CompactPrescriptionExam,
    value: any,
  ) => {
    setCompactPrescriptionFormData((prev) => ({ ...prev, [field]: value }));
  };

  const handleClinicalFindingsChange = (field: string, value: string) => {
    setFormData((prev) => ({
      ...prev,
      referral_data: {
        ...(prev.referral_data || {}),
        "clinical-findings": {
          ...((prev.referral_data as any)?.["clinical-findings"] || {}),
          [field]: value,
        },
      },
    }));
  };

  const handleTabChange = (value: string) => {
    const clientId = isNewReferral
      ? clientIdFromRoute
      : formData.client_id?.toString();
    if (clientId && value !== "referrals") {
      handleNavigationAttempt(() => {
        navigate({
          to: "/clients/$clientId",
          params: { clientId: String(clientId) },
          search: { tab: value },
        });
      });
    }
  };

  const handleSave = async () => {
    if (isSaveInFlight || saveController.busy.current) return;
    flushSync(() => inputSyncManager.flush());
    if (!isNewReferral && !checkDirty()) return;
    const currentForm = formDataRef.current;
    const currentPrescription = compactPrescriptionFormDataRef.current;
    const currentOldPrescription = oldPrescriptionRef.current;

    try {
      setIsSaveInFlight(true);
      await saveController.run(async () => {

      // Flush any pending updates from optimized components
      inputSyncManager.flush();

      if (!currentForm.date?.trim()) {
        setFieldErrors((prev) => ({
          ...prev,
          date: "תאריך הוא שדה חובה",
        }));
        throw new Error('validation_failed');
      }

      // Prepare the referral_data by merging current clinical findings with current prescription form data
      const finalReferralData = {
        ...(currentForm.referral_data || {}),
        "compact-prescription": { ...currentPrescription },
        "old-refraction": { ...currentOldPrescription },
      };

      const basePayload = {
        ...currentForm,
        referral_data: finalReferralData,
        date:
          currentForm.date && currentForm.date.trim() !== ""
            ? currentForm.date
            : undefined,
      };

      if (isNewReferral) {
        const createPayload = {
          ...basePayload,
          clinic_id: currentClinic?.id,
        };

        const created = await createReferral(createPayload as any);

        if (created && created.id) {
          syncSavedClientReferral(queryClient, created);
          toast.success("ההפניה נשמרה בהצלחה");
          setIsEditing(true);
          allowNavigationRef.current = true;
          setBaseline({
            formData: sortKeysDeep(created),
            compactPrescriptionFormData: sortKeysDeep(
              finalReferralData["compact-prescription"],
            ),
            oldPrescription: null,
          });
          setOldPrescriptionBase(currentOldPrescription);
          savedReferralId.current = created.id;
          flushSync(() => setFormData(created));
          if (clientIdFromRoute) await navigate({to:'/clients/$clientId/referrals/$referralId', params:{clientId:String(clientIdFromRoute), referralId:String(created.id)}, replace:true});
          allowNavigationRef.current = false;
        } else {
          throw new Error('save_failed');
        }
      } else {
        const savedReferral = await updateReferral(basePayload as any);
        if (savedReferral) {
          flushSync(() => setFormData(savedReferral));
          syncSavedClientReferral(queryClient, savedReferral);
          toast.success("ההפניה נשמרה בהצלחה");
          setIsEditing(true);
          setBaseline({
            formData: sortKeysDeep(savedReferral),
            compactPrescriptionFormData: sortKeysDeep(
              finalReferralData["compact-prescription"],
            ),
            oldPrescription: null,
          });
          setOldPrescriptionBase(currentOldPrescription);
        } else {
          throw new Error('save_failed');
        }
      }
      });
    } catch (error) {
      console.error("Error in handleSave:", error);
      toast.error("שגיאה בשמירת ההפניה");
      setIsEditing(true);
    } finally {
      setIsSaveInFlight(false);
    }
  };

  const handleEditButtonClick = () => {
    if (isEditing) {
      handleSave();
    } else {
      setIsEditing(true);
    }
  };

  const handleCancel = () => {
    handleNavigationAttempt(() => {
      if (isNewReferral && clientIdFromRoute) {
        navigate({
          to: `/clients/${clientIdFromRoute}`,
          search: { tab: "referrals" },
        });
      } else if (formData.client_id) {
        navigate({
          to: `/clients/${formData.client_id}`,
          search: { tab: "referrals" },
        });
      } else {
        navigate({ to: "/clients" });
      }
    });
  };

  useKeyboardSave({
    enabled: !loading && (isEditing || isNewReferral),
    isSaving: isSaveInFlight,
    canSave: Boolean(currentClinic?.id || !isNewReferral),
    onSave: handleSave,
  });

  // Printing and exporting read the saved referral, so unsaved changes would be left out without a word.
  const askToSaveFirst = () => {
    if (!checkDirty()) return false;
    toast.info(t("referralSaveBeforePrint"));
    return true;
  };

  const handleExportDocx = async () => {
    if (isExportInFlight || askToSaveFirst()) return;

    try {
      const referralIdToExport = Number(formData.id || referralId);
      if (!referralIdToExport) {
        toast.error("לא ניתן לייצא הפניה לפני שמירה");
        return;
      }

      setIsExportInFlight(true);
      await exportReferralToDocx({ referralId: referralIdToExport });
      toast.success("הדוח יוצא בהצלחה");
    } catch (error) {
      console.error("Error exporting referral DOCX:", error);
      toast.error("שגיאה ביצירת הדוח");
    } finally {
      setIsExportInFlight(false);
    }
  };

  const handleExportPdf = async () => {
    if (isPdfExportInFlight || askToSaveFirst()) return;

    try {
      const referralIdToExport = Number(formData.id || referralId);
      if (!referralIdToExport) {
        toast.error("לא ניתן לייצא הפניה לפני שמירה");
        return;
      }

      setIsPdfExportInFlight(true);
      await exportReferralToPdf({ referralId: referralIdToExport });
      toast.success("הדוח יוצא בהצלחה");
    } catch (error) {
      console.error("Error exporting referral PDF:", error);
      toast.error("שגיאה ביצירת PDF");
    } finally {
      setIsPdfExportInFlight(false);
    }
  };

  const handlePrintPdf = async () => {
    if (isPrintInFlight || askToSaveFirst()) return;

    try {
      const referralIdToExport = Number(formData.id || referralId);
      if (!referralIdToExport) {
        toast.error("לא ניתן להדפיס הפניה לפני שמירה");
        return;
      }

      setIsPrintInFlight(true);
      await printReferralPdf({ referralId: referralIdToExport });
    } catch (error) {
      console.error("Error printing referral PDF:", error);
      toast.error("שגיאה בהדפסה");
    } finally {
      setIsPrintInFlight(false);
    }
  };

  if (loading) {
    return (
      <>
        <SiteHeader
          title="לקוחות"
          backLink="/clients"
          clientBackLink={
            clientIdFromRoute || formData.client_id
              ? `/clients/${clientIdFromRoute || formData.client_id}`
              : "/clients"
          }
          examInfo="הפניה"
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
            <div className="mb-10 flex items-center justify-between">
              <div></div>
              <div className="flex gap-2">
                {isNewReferral && (
                  <Button variant="outline" disabled>
                    ביטול
                  </Button>
                )}
                <Button variant="default" disabled>
                  {isNewReferral
                    ? "שמור הפניה"
                    : isEditing
                      ? "שמור שינויים"
                      : "ערוך הפניה"}
                </Button>
              </div>
            </div>

            <div className="mb-8">
              <div className="bg-muted/40 w-full rounded-md p-4">
                <div className="grid grid-cols-4 gap-3">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="space-y-2">
                      <Skeleton className="ml-auto h-4 w-20" />
                      <Skeleton className="h-9 w-full" />
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="mb-6">
              <div className="bg-muted/40 rounded-md p-4">
                <div className="space-y-3">
                  <div className="flex justify-center">
                    <Skeleton className="h-5 w-36" />
                  </div>
                  <div className="grid grid-cols-10 gap-2">
                    {Array.from({ length: 30 }).map((_, i) => (
                      <Skeleton key={i} className="h-6 w-full" />
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-6">
              <div className="bg-muted/40 rounded-md p-4">
                <div className="mb-3 space-y-2">
                  <Skeleton className="ml-auto h-5 w-28" />
                  <Skeleton className="ml-auto h-3 w-40" />
                </div>
                <Skeleton className="h-28 w-full" />
              </div>
              <div className="bg-muted/40 rounded-md p-4">
                <div className="mb-3 space-y-2">
                  <Skeleton className="ml-auto h-5 w-32" />
                  <Skeleton className="ml-auto h-3 w-44" />
                </div>
                <Skeleton className="h-28 w-full" />
              </div>
            </div>
          </div>
        </ClientSpaceLayout>
      </>
    );
  }

  const fullName = client
    ? clientFullName(client)
    : "";

  return (
    <>
      <SiteHeader
        title="לקוחות"
        backLink="/clients"
        clientBackLink={
          currentClient?.id ? `/clients/${currentClient.id}` : "/clients"
        }
        examInfo={isNewReferral ? "הפניה חדשה" : `הפניה מס' ${referralId}`}
        hasUnsavedChanges={hasUnsavedChanges}
        tabs={{
          activeTab,
          onTabChange: handleTabChange,
        }}
      />
      <ClientSpaceLayout>
        <div
          className="flex flex-1 flex-col p-4 lg:p-6"
          dir="rtl"
          style={{ scrollbarWidth: "none" }}
        >
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h1 className="text-2xl font-bold">
                {isNewReferral ? "הפניה חדשה" : "פרטי הפניה"}
              </h1>
              <div className="flex gap-2">
                {isNewReferral && (
                  <Button variant="outline" onClick={handleCancel}>
                    ביטול
                  </Button>
                )}
                {!isNewReferral && (
                  <>
                    <DropdownMenu dir="rtl">
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="outline"
                          size="icon"
                          disabled={isPrintInFlight || isExportInFlight}
                          title="הדפסה"
                        >
                          {isPrintInFlight || isExportInFlight ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Printer className="h-4 w-4" />
                          )}
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={handlePrintPdf}>
                          <Printer className="ml-2 h-4 w-4" />
                          הדפסה
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={handleExportDocx}>
                          <FileText className="ml-2 h-4 w-4" />
                          {t("referralExportWord")}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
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
                <SaveStatus state={saveController.state} onRetry={() => void handleSave()}/>
                <Button
                  variant={isEditing ? "outline" : "default"}
                  onClick={handleEditButtonClick}
                  disabled={isSaveInFlight}
                  className="h-9 px-4"
                >
                  {isSaveInFlight ? (
                    <Loader2 className="h-[18px] w-[18px] animate-spin" />
                  ) : isNewReferral || isEditing ? (
                    <Save size={18} />
                  ) : (
                    <Edit size={18} />
                  )}
                </Button>
              </div>
            </div>

            <div className="@container">
            <div className="grid grid-cols-1 items-stretch gap-6 @[56rem]:grid-cols-9">
            <Card className="w-full p-4 pt-3 shadow-md @[56rem]:col-span-4">
              <div
                className="grid w-full grid-cols-4 gap-x-3 gap-y-4 @[56rem]:grid-cols-2"
                dir="rtl"
              >
                <div className="col-span-1">
                  <label className="text-base font-semibold">תאריך</label>
                  <div className="h-1"></div>
                  <DateInput
                    name="date"
                    value={formData.date || ""}
                    onChange={handleInputChange}
                    disabled={!isEditing || isSaveInFlight}
                    className={`h-9 text-sm ${fieldErrors.date ? "border-destructive focus-visible:ring-destructive" : ""} ${isEditing ? "bg-white" : "bg-accent/50"} disabled:cursor-default disabled:opacity-100`}
                  />
                  {fieldErrors.date && isEditing && (
                    <p className="mt-1 text-xs font-medium text-destructive">
                      {fieldErrors.date}
                    </p>
                  )}
                </div>
                <div className="col-span-1">
                  <label className="text-base font-semibold">סוג הפניה</label>
                  <div className="h-1"></div>
                  <Input
                    name="type"
                    value={formData.type || ""}
                    onChange={handleInputChange}
                    placeholder="סוג ההפניה"
                    disabled={!isEditing || isSaveInFlight}
                    className={`h-9 text-sm ${isEditing ? "bg-white" : "bg-accent/50"} disabled:cursor-default disabled:opacity-100`}
                  />
                </div>
                <div className="col-span-1">
                  <label className="text-base font-semibold">רמת דחיפות</label>
                  <div className="h-1"></div>
                  <Select
                    value={formData.urgency_level || ""}
                    onValueChange={(value) =>
                      setFormData((prev) => ({ ...prev, urgency_level: value }))
                    }
                    disabled={!isEditing || isSaveInFlight}
                  >
                    <SelectTrigger
                      className={`h-9 text-sm ${isEditing ? "bg-white" : "bg-accent/50"} disabled:cursor-default disabled:opacity-100`}
                    >
                      <SelectValue placeholder="בחר רמת דחיפות" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="routine">שגרתי</SelectItem>
                      <SelectItem value="urgent">דחוף</SelectItem>
                      <SelectItem value="emergency">חירום</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="col-span-1">
                  <label className="text-base font-semibold">נמען</label>
                  <div className="h-1"></div>
                  <Input
                    name="recipient"
                    value={formData.recipient || ""}
                    onChange={handleInputChange}
                    placeholder="נמען ההפניה"
                    disabled={!isEditing || isSaveInFlight}
                    className={`h-9 text-sm ${isEditing ? "bg-white" : "bg-accent/50"} disabled:cursor-default disabled:opacity-100`}
                  />
                </div>
              </div>
            </Card>
              <div className="@[56rem]:col-span-5">
                <ReferralOldPrescription
                  clientId={Number(clientIdFromRoute || formData.client_id) || 0}
                  data={oldPrescription}
                  isEditing={isEditing && !isSaveInFlight}
                  onChange={(changes) => setOldPrescription((previous) => ({ ...previous, ...changes }))}
                  clipboardSourceType={clipboardSourceType}
                  onCopied={setClipboardSourceType}
                />
              </div>
            </div>
            </div>

            <div className="relative grid grid-cols-1 items-stretch gap-6 lg:grid-cols-9">
              <div className="flex flex-col gap-6 lg:col-span-6">
                <Card className="w-full gap-4 p-4 pt-3 shadow-md">
                  <div className="flex items-center gap-2">
                    <div className="bg-muted rounded-md p-1.5">
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="text-foreground"
                      >
                        <path d="M22 12h-4l-3 9L9 3l-3 9H2"></path>
                      </svg>
                    </div>
                    <h3 className="text-base font-semibold">ממצאים קליניים</h3>
                  </div>
                  <div
                    className="grid w-full grid-cols-9 gap-x-4 gap-y-2"
                    dir="rtl"
                  >
                    <div className="col-span-7">
                      <label className="text-muted-foreground justify-center text-sm font-medium">
                        הערכה קלינית / אבחנה משוערת
                      </label>
                      <div className="h-1"></div>
                      <Input
                        value={
                          (formData.referral_data as any)?.["clinical-findings"]
                            ?.clinical_impression || ""
                        }
                        onChange={(e) =>
                          handleClinicalFindingsChange(
                            "clinical_impression",
                            e.target.value,
                          )
                        }
                        placeholder="למשל: חשד לגלאוקומה, קטרקט..."
                        disabled={!isEditing || isSaveInFlight}
                        className={`h-9 text-sm ${isEditing ? "bg-white" : "bg-accent/50"} disabled:cursor-default disabled:opacity-100`}
                      />
                    </div>
                    <div className="col-span-1">
                      <label className="text-muted-foreground block w-full text-center text-sm font-medium">
                        R-IOP
                      </label>
                      <div className="h-1"></div>
                      <Input
                        type="number"
                        dir="ltr"
                        min={0}
                        max={70}
                        value={
                          (formData.referral_data as any)?.["clinical-findings"]
                            ?.r_iop || ""
                        }
                        onChange={(e) =>
                          handleClinicalFindingsChange("r_iop", e.target.value)
                        }
                        suffix="mmHg"
                        disabled={!isEditing || isSaveInFlight}
                        className={`h-9 text-sm ${isEditing ? "bg-white" : "bg-accent/50"} disabled:cursor-default disabled:opacity-100`}
                      />
                    </div>
                    <div className="col-span-1">
                      <label className="text-muted-foreground block w-full text-center text-sm font-medium">
                        L-IOP
                      </label>
                      <div className="h-1"></div>
                      <Input
                        dir="ltr"
                        type="number"
                        min={0}
                        max={70}
                        value={
                          (formData.referral_data as any)?.["clinical-findings"]
                            ?.l_iop || ""
                        }
                        onChange={(e) =>
                          handleClinicalFindingsChange("l_iop", e.target.value)
                        }
                        suffix="mmHg"
                        disabled={!isEditing || isSaveInFlight}
                        className={`h-9 text-sm ${isEditing ? "bg-white" : "bg-accent/50"} disabled:cursor-default disabled:opacity-100`}
                      />
                    </div>
                  </div>
                </Card>

                <div
                  className="relative"
                  data-clinical-nav-scope="true"
                  data-clinical-nav-card="true"
                >
                  <CompactPrescriptionTab
                    data={compactPrescriptionFormData}
                    title={String((formData.referral_data as any)?.["compact-prescription-title"] || "")}
                    onTitleChange={(title) =>
                      setFormData((prev) => ({
                        ...prev,
                        referral_data: { ...(prev.referral_data || {}), "compact-prescription-title": title },
                      }))
                    }
                    onChange={(field, value) =>
                      handleCompactPrescriptionChange(
                        field as keyof CompactPrescriptionExam,
                        value,
                      )
                    }
                    isEditing={isEditing && !isSaveInFlight}
                  />
                  {isEditing && (
                    <ExamToolbox
                      isEditing={isEditing && !isSaveInFlight}
                      mode="detail"
                      currentCard={currentCard}
                      allRows={allRows}
                      currentRowIndex={0}
                      currentCardIndex={0}
                      clipboardSourceType={clipboardSourceType}
                      onClearData={() => toolboxActions.clearData(type)}
                      onCopy={handleCopy}
                      onPaste={handlePaste}
                      onCopyLeft={() => {}}
                      onCopyRight={() => {}}
                      onCopyBelow={() => {}}
                      showClear={true}
                    />
                  )}
                </div>
              </div>

              <div className="lg:col-span-3">
                <NotesCard
                  title="הערות"
                  value={formData.referral_notes || ""}
                  onChange={(value) =>
                    setFormData((prev) => ({ ...prev, referral_notes: value }))
                  }
                  disabled={!isEditing || isSaveInFlight}
                  placeholder="הערות להפניה..."
                  height="293px"
                />
              </div>
            </div>
          </div>
        </div>
      </ClientSpaceLayout>
      <UnsavedChangesDialog
        open={showUnsavedDialog}
        onConfirm={handleUnsavedConfirm}
        onCancel={handleUnsavedCancel}
      />
    </>
  );
}

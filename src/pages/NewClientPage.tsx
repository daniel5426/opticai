import React, { useCallback, useEffect, useRef, useState } from "react"
import { useNavigate } from "@tanstack/react-router"
import { SiteHeader } from "@/components/site-header"
import { Button } from "@/components/ui/button"
import { createClient } from "@/lib/db/clients-db"
import { Client } from "@/lib/db/schema-interface"
import { toast } from "sonner"
import { ClientDetailsTab } from "@/components/client"
import { useUser } from "@/contexts/UserContext"
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog"
import { useUnsavedChanges } from "@/hooks/shared/useUnsavedChanges"
import { clientFormValues, requireWholeDiscount, serializeClientDraftForUnsavedChanges } from "@/lib/client-details-editor"
import { flushSync } from "react-dom"
import { useTranslation } from "react-i18next"
import { ApiError } from "@/lib/api-error"
import { requireValidDates, saveErrorMessage } from "@/lib/save-error-message"
import { inputSyncManager } from "@/lib/input-sync-manager"
import { useRequestKey } from "@/hooks/shared/useRequestKey"
import { useDuplicateClientQuestion } from "@/hooks/client/useDuplicateClientQuestion"
import { ClientWarningModal } from "@/components/ClientWarningModal"
import { todayIsoDate } from "@/lib/iso-date"

export default function NewClientPage() {
  const navigate = useNavigate()
  const { t } = useTranslation()
  const { currentClinic } = useUser()
  // No default gender: it stays empty ("בחר מגדר") until chosen.
  const [formData, setFormData] = useState<Client>({
    blocked_checks: false,
    blocked_credit: false,
    send_notifications: false,
    file_creation_date: todayIsoDate()
  } as Client)
  const [isSaving, setIsSaving] = useState(false)
  const isSavingRef = useRef(false)
  const formDataRef = useRef<Client>(formData)
  const formRef = useRef<HTMLFormElement>(null!);
  const requestKey = useRequestKey()
  const unansweredRef = useRef(false)
  const { question, ask } = useDuplicateClientQuestion()

  const getSerializedState = useCallback(
    () => serializeClientDraftForUnsavedChanges(formData),
    [formData],
  )

  const {
    showUnsavedDialog,
    handleNavigationAttempt,
    handleUnsavedConfirm,
    handleUnsavedCancel,
    setBaseline,
    baselineInitializedRef,
    allowNavigationRef,
  } = useUnsavedChanges({
    getSerializedState,
    isEditing: false,
    isNewMode: true,
  })

  useEffect(() => {
    if (baselineInitializedRef.current) return
    const timer = setTimeout(() => {
      setBaseline()
    }, 0)
    return () => clearTimeout(timer)
  }, [baselineInitializedRef, setBaseline])

  const updateFormData = (updater: (prev: Client) => Client) => {
    const next = updater(formDataRef.current)
    formDataRef.current = next
    setFormData(next)
  }

  const handleFieldChange = (name: string, value: string | boolean | number | null) => {
    updateFormData((prev: Client) => ({
      ...prev,
      [name]: value,
      ...(name === 'health_fund' ? { status: '' } : {})
    }))
  }

  const handleSubmit = async () => {
    if (isSavingRef.current) return
    flushSync(() => inputSyncManager.flush())

    const latestFormData = formDataRef.current
    if (!latestFormData.first_name?.trim() || !latestFormData.last_name?.trim()) { toast.error(t("clientRecords.nameRequired")); return }

    isSavingRef.current = true
    setIsSaving(true)
    const openClient = (clientId: number) => {
      shouldResetSaving = false
      allowNavigationRef.current = true
      navigate({ to: "/clients/$clientId", params: { clientId: String(clientId) }, search: { tab: "details" } })
      setTimeout(() => {
        allowNavigationRef.current = false
      }, 0)
    }

    let shouldResetSaving = true
    try {
      requireValidDates()
      const client = clientFormValues(latestFormData)
      requireWholeDiscount(client)
      const clientData = {
        ...client,
        clinic_id: currentClinic?.id,
        file_creation_date: client.file_creation_date || todayIsoDate()
      }
      // After a save without an answer, the retry must not warn about the file that save may have created.
      const answer = unansweredRef.current ? "new" : await ask(clientData)
      if (answer === "new") {
        const newClient = await createClient(clientData, requestKey.current())
        toast.success(t("clientRecords.clientCreated"))
        openClient(newClient.id!)
      } else if (answer?.id) {
        openClient(answer.id)
      }
    } catch (error) {
      if (error instanceof ApiError && error.outcomeUnknown) unansweredRef.current = true
      toast.error(saveErrorMessage(error, t("clientRecords.clientCreateFailed")))
    } finally {
      if (shouldResetSaving) {
        isSavingRef.current = false
        setIsSaving(false)
      }
    }
  }

  const handleCancel = () => {
    handleNavigationAttempt(() => {
      navigate({ to: "/clients" })
    })
  }

  return (
    <>
      <SiteHeader 
        title="לקוח חדש" 
        backLink="/clients"
      />
      <div 
        className="container mx-auto p-6 max-w-7xl pb-30 overflow-y-auto" 
        style={{
          scrollbarWidth: 'none'
        }}
      >
        
        <div className="flex justify-between items-center mb-6">
          <div dir="rtl">
            <h1 className="text-2xl font-bold">יצירת לקוח חדש</h1>
            <p className="text-sm text-muted-foreground mt-1">
              שדות המסומנים ב<span className="text-red-500">*</span> הם חובה
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={handleCancel}>
              ביטול
            </Button>
            <Button onClick={handleSubmit} disabled={isSaving}>
              {isSaving ? "שומר..." : "שמירה"}
            </Button>
          </div>
        </div>
        <div className="flex flex-col gap-4" dir="ltr">
          <ClientDetailsTab
            draft={formData}
            isEditing={false}
            mode="new"
            onFieldChange={handleFieldChange}
            formRef={formRef}
            isSaving={isSaving}
          />
        </div>
      </div>
      <ClientWarningModal question={question} existingLabel={t("clientRecords.duplicates.open")} />
      <UnsavedChangesDialog
        open={showUnsavedDialog}
        onConfirm={handleUnsavedConfirm}
        onCancel={handleUnsavedCancel}
      />
    </>
  )
}

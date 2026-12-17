import { useKeyboardSave } from "@/hooks/shared/useKeyboardSave"
import { SaveStatus } from "@/components/SaveStatus"
import React, { useState, useRef, useEffect, useCallback } from "react"
import { useNavigate, useParams, useSearch } from "@tanstack/react-router"
import { useQueryClient } from "@tanstack/react-query"
import { SiteHeader } from "@/components/site-header"
import { Button } from "@/components/ui/button"
import { Client } from "@/lib/db/schema-interface"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import { toast } from "sonner"
import {
  ClientDetailsTab,
  ClientExamsTab,
  ClientOrdersTab,
  ClientMedicalRecordTab,
  ClientReferralTab,
  ClientAppointmentsTab,
  ClientFilesTab
} from "@/components/client"
import { ClientSpaceLayout } from "@/layouts/ClientSpaceLayout"
import { useClientSidebar } from "@/contexts/ClientSidebarContext"
import { useUser } from "@/contexts/UserContext"
import { useClientDetailsEditor } from "@/hooks/client/useClientDetailsEditor"
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog"
import { useUnsavedChanges } from "@/hooks/shared/useUnsavedChanges"
import { serializeClientDraftForUnsavedChanges } from "@/lib/client-details-editor"
import { ClientTabName, prefetchClientTab } from "@/hooks/client/useClientTabQueries"
import { useAppLocale } from "@/localization/use-app-locale"
import { useTranslation } from "react-i18next"
import { mergedIntoClient, saveErrorMessage } from "@/lib/save-error-message"
import { ClientMergedNotice } from "@/components/client/ClientMergedNotice"
import { isComputerOnlyClientTab } from "@/mobile/computer-only"
import { usePhoneShell } from "@/mobile/phone-shell-context"

const CLIENT_TABS: ClientTabName[] = ["details", "exams", "medical", "orders", "referrals", "appointments", "files"]

/** Each client gets its own page state, so nothing typed or still saving for one client shows on another. */
export default function ClientDetailPage() {
  const { clientId } = useParams({ from: "/clients/$clientId" })
  return <ClientPage key={clientId} clientId={clientId} />
}

function ClientPage({ clientId }: { clientId: string }) {
  const { direction } = useAppLocale()
  const { t } = useTranslation()
  const clientIdNum = Number(clientId)

  // Get search params to check for tab parameter
  let initialTab = 'details'
  try {
    const searchParams = useSearch({ from: "/clients/$clientId" })
    const urlTab = (searchParams as any)?.tab

    if (urlTab) {
      // If URL specifies a tab, use it
      initialTab = urlTab
    } else {
      // If no URL tab, check localStorage for remembered tab
      const rememberedTab = localStorage.getItem(`client-${clientId}-last-tab`)
      initialTab = rememberedTab || 'details'
    }
  } catch {
    // Fallback to URL search params or localStorage
    const urlSearchParams = new URLSearchParams(window.location.search)
    const urlTab = urlSearchParams.get('tab')

    if (urlTab) {
      initialTab = urlTab
    } else {
      const rememberedTab = localStorage.getItem(`client-${clientId}-last-tab`)
      initialTab = rememberedTab || 'details'
    }
  }

  if (usePhoneShell() && isComputerOnlyClientTab(initialTab)) initialTab = 'details'

  const { updateCurrentClient, setActiveTab: setSidebarActiveTab } = useClientSidebar()
  const { currentClinic } = useUser()
  const queryClient = useQueryClient()
  const editor = useClientDetailsEditor(clientIdNum)
  const [activeTab, setActiveTab] = useState(initialTab)
  const [medicalDirty, setMedicalDirty] = useState(false)
  const navigate = useNavigate()
  const formRef = useRef<HTMLFormElement>(null)
  const isDetailsLoading = editor.isLoading
  const hasDetailsError = !editor.isLoading && !editor.draftClient
  const [mergedInto, setMergedInto] = useState<number | null>(null)
  const isOpenRef = useRef(true)
  useEffect(() => {
    isOpenRef.current = true
    return () => { isOpenRef.current = false }
  }, [])

  const getSerializedState = useCallback(
    () => serializeClientDraftForUnsavedChanges(editor.draftClient),
    [editor.draftClient],
  )

  const {
    showUnsavedDialog,
    handleNavigationAttempt,
    handleUnsavedConfirm,
    handleUnsavedCancel,
    setBaseline,
    baselineInitializedRef,
  } = useUnsavedChanges({
    getSerializedState,
    isEditing: editor.isEditing,
    isNewMode: false,
    externalDirty: medicalDirty,
  })

  useEffect(() => {
    // Save current tab to localStorage for this client
    if (clientId && activeTab) {
      localStorage.setItem(`client-${clientId}-last-tab`, activeTab)
    }

    // Update the sidebar context with the active tab
    setSidebarActiveTab(activeTab)
  }, [activeTab, clientId, setSidebarActiveTab])

  useEffect(() => {
    prefetchClientTab(
      queryClient,
      clientIdNum,
      activeTab as ClientTabName,
      currentClinic?.id,
    )
  }, [activeTab, clientIdNum, currentClinic?.id, queryClient])

  // Warm all tabs in parallel once the client opens (in-flight and fresh queries are deduped),
  // so switching tabs reads from cache instead of waiting on the network.
  useEffect(() => {
    CLIENT_TABS.forEach((tab) => {
      prefetchClientTab(queryClient, clientIdNum, tab, currentClinic?.id)
    })
  }, [clientIdNum, currentClinic?.id, queryClient])

  const serverClientId = editor.serverClient?.id
  useEffect(() => {
    if (editor.serverClient && serverClientId === clientIdNum) updateCurrentClient(editor.serverClient)
  }, [clientIdNum, editor.serverClient, serverClientId, updateCurrentClient])

  // A link to a file that was merged shows the file that stayed, at its own address.
  useEffect(() => {
    if (!serverClientId || serverClientId === clientIdNum || editor.isEditing) return
    void navigate({ to: "/clients/$clientId", params: { clientId: String(serverClientId) }, search: { tab: activeTab }, replace: true })
  }, [activeTab, clientIdNum, editor.isEditing, navigate, serverClientId])

  useEffect(() => {
    if (!editor.isEditing) {
      baselineInitializedRef.current = false
      return
    }
    if (isDetailsLoading || baselineInitializedRef.current) return

    const timer = setTimeout(() => {
      setBaseline()
    }, 0)
    return () => clearTimeout(timer)
  }, [baselineInitializedRef, editor.isEditing, isDetailsLoading, setBaseline])

  const handleSave = async () => {
    try {
      const updated = await editor.saveDraft()
      // Another client may have been opened while this one was saving.
      if (!updated || !isOpenRef.current) return
      setBaseline()
      setMergedInto(null)
      updateCurrentClient(updated)
      toast.success(t("clientRecords.clientSaved"))
    } catch (error) {
      if (isOpenRef.current) setMergedInto(mergedIntoClient(error))
      toast.error(saveErrorMessage(error, t("saveStatus.error")))
    }
  }

  useKeyboardSave({enabled:activeTab === 'details' && editor.isEditing, isSaving:editor.isSaving, onSave:handleSave})

  const handleStartEdit = () => {
    editor.startEdit()
    baselineInitializedRef.current = false
  }

  const handleTabChange = (value: string) => {
    if (value === activeTab) return
    handleNavigationAttempt(() => {
      if (activeTab === "details" && value !== "details" && editor.isEditing) {
        editor.cancelEdit()
      }
      setActiveTab(value)
      // Keep the tab in this history entry, so going back from an exam or order returns to it.
      void navigate({ to: "/clients/$clientId", params: { clientId }, search: { tab: value }, replace: true })
    })
  }

  return (
    <>
      <SiteHeader
        title="לקוחות"
        backLink="/clients"
        tabs={{
          activeTab,
          onTabChange: handleTabChange
        }}
      />
      <ClientSpaceLayout>
        <div className="flex h-full min-h-0 flex-1 flex-col p-2 lg:p-5" dir={direction} style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
          <Tabs
            value={activeTab}
            className="w-full min-h-0 flex-1"
            onValueChange={handleTabChange}
          >
            <TabsContent value="details" className="min-h-0 overflow-y-auto">
              {hasDetailsError ? (
                <div className="bg-card examcard rounded-lg p-6 text-start" dir={direction}>
                  <p>לא הצלחנו לטעון את פרטי הלקוח</p>
                  <Button
                    className="mt-4"
                    variant="outline"
                    onClick={() => void editor.refetchClient()}
                  >
                    נסה שוב
                  </Button>
                </div>
              ) : (
                <><div className="flex justify-end px-4"><SaveStatus state={editor.saveState} onRetry={() => void handleSave()}/></div>{mergedInto && <ClientMergedNotice clientId={mergedInto} />}<ClientDetailsTab
                  draft={editor.draftClient || {} as Client}
                  isEditing={editor.isEditing}
                  isLoading={isDetailsLoading}
                  isSaving={editor.isSaving}
                  onFieldChange={editor.updateDraftField}
                  formRef={formRef as React.RefObject<HTMLFormElement>}
                  onStartEdit={handleStartEdit}
                  onCancelEdit={editor.cancelEdit}
                  onSave={handleSave}
                /></>
              )}
            </TabsContent>

            <TabsContent value="exams" className="flex min-h-0 flex-1 flex-col">
              <ClientExamsTab enabled={activeTab === "exams"} />
            </TabsContent>

            <TabsContent value="medical" className="min-h-0 overflow-y-auto">
              <ClientMedicalRecordTab enabled={activeTab === "medical"} onDirtyChange={setMedicalDirty} />
            </TabsContent>

            <TabsContent value="orders" className="flex min-h-0 flex-1 flex-col">
              <ClientOrdersTab enabled={activeTab === "orders"} />
            </TabsContent>


            <TabsContent value="referrals" className="flex min-h-0 flex-1 flex-col">
              <ClientReferralTab enabled={activeTab === "referrals"} />
            </TabsContent>

            <TabsContent value="appointments" className="flex min-h-0 flex-1 flex-col">
              <ClientAppointmentsTab enabled={activeTab === "appointments"} />
            </TabsContent>

            <TabsContent value="files" className="flex min-h-0 flex-1 flex-col">
              <ClientFilesTab enabled={activeTab === "files"} />
            </TabsContent>

          </Tabs>
        </div>
      </ClientSpaceLayout>
      <UnsavedChangesDialog
        open={showUnsavedDialog}
        onConfirm={handleUnsavedConfirm}
        onCancel={handleUnsavedCancel}
      />
    </>
  )
} 

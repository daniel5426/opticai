import { useSaveController } from "@/hooks/shared/useSaveController"
import { stableSaveJson } from "@/lib/exam-workspace"
import { flushSync } from "react-dom"
import { useCallback, useMemo, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { getClientById, updateClient } from "@/lib/db/clients-db"
import { Client } from "@/lib/db/schema-interface"
import { saveRecordChanges } from "@/lib/client-records"
import {
  changedClientFields,
  normalizeClientForDraft,
  requireWholeDiscount,
  shouldClearStatusForHealthFund,
} from "@/lib/client-details-editor"
import { requireValidDates } from "@/lib/save-error-message"
import { clientQueryKeys } from "@/hooks/client/useClientTabQueries"

type ClientFieldValue = string | boolean | number | null

/** An open edit: the client as it was loaded into the form, and what was typed since. */
interface ClientEdit {
  clientId: number
  loaded: Client
  draft: Client
}

export function useClientDetailsEditor(clientId: number) {
  const queryClient = useQueryClient()
  const queryKey = useMemo(() => clientQueryKeys.client(clientId), [clientId])
  const [openEdit, setOpenEdit] = useState<ClientEdit | null>(null)
  // An edit belongs to one client. Another client's page never shows it.
  const edit = openEdit?.clientId === clientId ? openEdit : null
  const editRef = useRef(edit)
  editRef.current = edit
  const changeEdit = useCallback((next: ClientEdit | null) => {
    editRef.current = next
    setOpenEdit(next)
  }, [])

  const clientQuery = useQuery({
    queryKey,
    queryFn: async () => {
      const client = await getClientById(clientId)
      if (!client) throw new Error("Client not found")
      return client
    },
    enabled: Number.isFinite(clientId) && clientId > 0,
    retry: false,
  })

  const serverClient = clientQuery.data || null
  const serverDraft = useMemo(() => serverClient && normalizeClientForDraft(serverClient), [serverClient])
  const draftClient = edit?.draft ?? serverDraft
  const isEditing = Boolean(edit)
  const controller = useSaveController({identity:clientId, dirty: Boolean(edit) && stableSaveJson(edit!.draft) !== stableSaveJson(normalizeClientForDraft(edit!.loaded))})

  const startEdit = useCallback(() => {
    if (serverClient) changeEdit({ clientId, loaded: serverClient, draft: normalizeClientForDraft(serverClient) })
  }, [changeEdit, clientId, serverClient])

  const cancelEdit = useCallback(() => changeEdit(null), [changeEdit])

  const updateDraftField = useCallback((name: string, value: ClientFieldValue) => {
    const current = editRef.current
    if (!current) return
    const prev = current.draft
    const processedValue = name === "family_id" && typeof value === "string"
      ? value === "" ? null : parseInt(value, 10)
      : value

    const next = { ...prev, [name]: processedValue } as Client
    if (
      name === "health_fund" &&
      processedValue !== prev.health_fund &&
      shouldClearStatusForHealthFund(prev.status, processedValue)
    ) {
      next.status = ""
    }
    changeEdit({ ...current, draft: next })
  }, [changeEdit])

  /**
   * Saves the fields that changed since the form was opened. Returns the stored client, or undefined when another
   * client was opened meanwhile or a save is already running. Throws when the save was refused; the form keeps its values.
   */
  const saveDraft = useCallback(() => controller.run(async () => {
    const current = editRef.current
    if (!current) return undefined
    const id = current.loaded.id!
    const { draft, fields } = changedClientFields(current.loaded, current.draft)
    requireValidDates()
    requireWholeDiscount(draft)
    const saved = await saveRecordChanges<Client>({
      base: current.loaded,
      draft,
      fields,
      send: body => updateClient(id, body),
      load: () => getClientById(id),
    })
    queryClient.setQueryData(clientQueryKeys.client(id), saved)
    if (editRef.current?.clientId !== current.clientId) return undefined
    flushSync(() => changeEdit({ clientId: current.clientId, loaded: saved, draft: normalizeClientForDraft(saved) }))
    return saved
  }), [changeEdit, controller.run, queryClient])

  return {
    serverClient: serverDraft,
    draftClient,
    isEditing,
    isLoading: clientQuery.isLoading,
    isError: clientQuery.isError && !draftClient,
    isSaving: controller.isSaving,
    saveState: controller.state,
    startEdit,
    cancelEdit,
    updateDraftField,
    saveDraft,
    refetchClient: clientQuery.refetch,
  }
}

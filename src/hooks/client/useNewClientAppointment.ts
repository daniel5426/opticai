import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { ApiError } from "@/lib/api-error"
import { appointmentSaveErrorMessage, bookAppointment, bookForNewClient } from "@/lib/db/appointments-db"
import type { Appointment, Client } from "@/lib/db/schema-interface"
import { requireValidDates } from "@/lib/save-error-message"
import { useRequestKey } from "@/hooks/shared/useRequestKey"
import { type DuplicateClientAnswer, useDuplicateClientQuestion } from "@/hooks/client/useDuplicateClientQuestion"

type NewClient = { first_name: string; last_name: string; phone_mobile: string; email?: string }
type FirstAppointment = Omit<Appointment, "id" | "client_id">

/**
 * "New client and appointment", shared by the calendar, the phone, the appointment lists and the sidebar.
 * Render `question` with `ClientWarningModal` (or its phone version).
 */
export function useNewClientAppointment({ open, clinicId, onSaved }: {
  open: boolean
  clinicId?: number
  onSaved: (saved: { client: Client; appointment: Appointment }) => void
}) {
  const { t } = useTranslation()
  const { question, ask, reset } = useDuplicateClientQuestion()
  const { current: currentKey, renew } = useRequestKey()
  // Set when a save got no answer: the retry must repeat that choice, and not warn about the file it may have created.
  const unanswered = useRef<DuplicateClientAnswer>(null)
  const busy = useRef(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    renew()
    reset()
    unanswered.current = null
  }, [open, renew, reset])

  /** True when saved. Every other outcome has been explained and leaves the form as it is. */
  const save = useCallback(async (typed: NewClient, appointment: FirstAppointment): Promise<boolean> => {
    if (busy.current) return false
    const client = {
      first_name: typed.first_name.trim(),
      last_name: typed.last_name.trim(),
      phone_mobile: typed.phone_mobile.trim(),
      email: typed.email?.trim() ?? "",
      clinic_id: clinicId,
    }
    if (!client.first_name || !client.last_name) {
      toast.error(t("clientRecords.nameRequired"))
      return false
    }
    const details = { ...appointment, clinic_id: clinicId }
    let answer: DuplicateClientAnswer = null
    busy.current = true
    setSaving(true)
    try {
      requireValidDates()
      answer = unanswered.current ?? await ask(client)
      if (!answer) return false
      const saved = answer === "new"
        ? await bookForNewClient(client, details, currentKey())
        : { client: answer, appointment: await bookAppointment({ ...details, client_id: answer.id! }, currentKey()) }
      renew()
      unanswered.current = null
      toast.success(t(answer === "new" ? "clientRecords.clientAppointmentSaved" : "clientRecords.existingAppointmentSaved"))
      onSaved(saved)
      return true
    } catch (reason) {
      if (reason instanceof ApiError && reason.outcomeUnknown) unanswered.current = answer
      toast.error(appointmentSaveErrorMessage(t("clientRecords.clientAppointmentFailed"), reason))
      return false
    } finally {
      busy.current = false
      setSaving(false)
    }
  }, [ask, clinicId, currentKey, onSaved, renew, t])

  return { save, saving, question }
}

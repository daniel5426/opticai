import { useCallback, useRef, useState } from "react"
import { apiClient } from "@/lib/api-client"
import { expectData } from "@/lib/api-error"
import type { ClientDuplicate } from "@/lib/client-identity"
import type { Client } from "@/lib/db/schema-interface"
import { SaveStopped } from "@/lib/save-error-message"

/** `new`: open a file. A client: use that one. Null: back to the form. */
export type DuplicateClientAnswer = "new" | Client | null

export interface DuplicateClientQuestion {
  clients: ClientDuplicate[]
  answer: (answer: DuplicateClientAnswer) => void
}

/**
 * Before a client file is created: looks across the company for the same ID, name, phone or email, and asks when there
 * is a match. Every screen that creates a client goes through here. Throws when the check itself fails.
 */
export function useDuplicateClientQuestion() {
  const [question, setQuestion] = useState<DuplicateClientQuestion | null>(null)
  // Within one form the same details are asked about once, so a retry after a refused save goes straight on.
  const checked = useRef("")

  const ask = useCallback(async (candidate: Partial<Client>): Promise<DuplicateClientAnswer> => {
    const { first_name, last_name, national_id, phone_mobile, phone_home, phone_work, additional_phone, email } = candidate
    const details = JSON.stringify([first_name, last_name, national_id, phone_mobile, phone_home, phone_work, additional_phone, email])
    if (checked.current === details) return "new"
    let clients: ClientDuplicate[]
    try {
      clients = expectData(await apiClient.findClientDuplicates(candidate)).items
    } catch {
      throw new SaveStopped("clientRecords.duplicates.checkFailed")
    }
    const answer = clients.length
      ? await new Promise<DuplicateClientAnswer>(resolve => setQuestion({ clients, answer: resolve }))
      : "new"
    setQuestion(null)
    if (answer === "new") checked.current = details
    return answer
  }, [])

  /** For a form that stays mounted: call when it opens for another client. */
  const reset = useCallback(() => { checked.current = "" }, [])

  return { question, ask, reset }
}

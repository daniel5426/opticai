import React from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { CustomModal } from "@/components/ui/custom-modal"
import { Skeleton } from "@/components/ui/skeleton"
import { LoadError } from "@/components/LoadError"
import { apiClient } from "@/lib/api-client"
import { ApiError, expectData } from "@/lib/api-error"
import type { ClientMergePreview, MergeChoices, MergeOption } from "@/lib/client-identity"
import { clientFullName } from "@/lib/client-name"
import { recordFieldLabel, recordFieldText } from "@/lib/client-records"
import type { Client } from "@/lib/db/schema-interface"
import { mergedIntoClient, saveErrorMessage } from "@/lib/save-error-message"

type T = ReturnType<typeof useTranslation>["t"]

function optionText(field: string, { value, asked_at }: MergeOption, families: Record<string, string>, t: T): string {
  if (field === "send_notifications") {
    const answer = recordFieldText(field, value)
    return asked_at ? `${answer} (${t("clientRecords.merge.askedAt", { date: recordFieldText(field, asked_at) })})` : answer
  }
  if (!value || typeof value !== "object") return recordFieldText(field, value)
  const group = value as Record<string, string | number>
  if (field === "family") return [families[group.family_id], group.family_role].filter(Boolean).join(" · ")
  if (field === "address") {
    const street = [group.address_street, group.address_number].filter(Boolean).join(" ")
    return [street, group.address_city, group.postal_code].filter(Boolean).join(", ")
  }
  return Object.values(group).filter(Boolean).join(" · ")
}

/** Shows what a merge moves and fills in, and asks about every detail in which the files differ, before anything changes. */
export function ClientMergeDialog({ clients, onClose, onMerged }: {
  clients: Client[]
  onClose: () => void
  onMerged: (survivingClientId: number) => void
}) {
  const { t } = useTranslation()
  const [included, setIncluded] = React.useState(clients)
  const [survivorId, setSurvivorId] = React.useState(clients[0].id!)
  const [preview, setPreview] = React.useState<ClientMergePreview | null>(null)
  const [previewError, setPreviewError] = React.useState<unknown>(null)
  const [attempt, setAttempt] = React.useState(0)
  const [choices, setChoices] = React.useState<MergeChoices>({})
  const [showMissing, setShowMissing] = React.useState(false)
  const [merging, setMerging] = React.useState(false)
  const conflictsRef = React.useRef<HTMLDivElement>(null)
  const others = React.useMemo(() => included.map(client => client.id!).filter(id => id !== survivorId), [included, survivorId])

  React.useEffect(() => {
    let current = true
    setPreview(null)
    setPreviewError(null)
    setChoices({})
    setShowMissing(false)
    apiClient.previewClientMerge(survivorId, others).then(expectData).then(
      result => { if (current) setPreview(result) },
      reason => { if (current) setPreviewError(reason) },
    )
    return () => { current = false }
  }, [attempt, others, survivorId])

  const missing = preview?.conflicts.filter(({ field }) => choices[field] === undefined) ?? []

  const finish = () => {
    toast.success(t("clientRecords.merge.done"))
    onMerged(survivorId)
  }

  /** A merge whose answer was lost may have been done: then the other files already point to the one that stays. */
  const wasMerged = async () => {
    const check = await apiClient.previewClientMerge(survivorId, others)
    return mergedIntoClient(new ApiError(check)) === survivorId
  }

  const merge = async () => {
    if (!preview || merging) return
    if (missing.length) {
      setShowMissing(true)
      conflictsRef.current?.querySelector<HTMLInputElement>(`input[name="merge-${missing[0].field}"]`)?.focus()
      return
    }
    setMerging(true)
    try {
      expectData(await apiClient.mergeClients(survivorId, others, choices))
      finish()
    } catch (reason) {
      if (reason instanceof ApiError && reason.outcomeUnknown && await wasMerged()) return finish()
      if (reason instanceof ApiError && reason.code === "merge_choices_required") {
        toast.error(t("clientRecords.merge.changed"))
        setAttempt(value => value + 1)
        return
      }
      toast.error(saveErrorMessage(reason, t("clientRecords.merge.failed")))
    } finally {
      setMerging(false)
    }
  }

  const fileName = (id: number) => t("clientRecords.merge.file", { id })
  const counts = Object.entries(preview?.counts ?? {}).filter(([, count]) => count > 0)

  return (
    <CustomModal
      isOpen
      onClose={() => { if (!merging) onClose() }}
      title={t("clientRecords.merge.title")}
      onConfirm={previewError ? undefined : merge}
      confirmText={t("clientRecords.merge.title")}
      isLoading={merging || !preview}
      width="max-w-3xl"
    >
      <fieldset className="space-y-2" disabled={merging}>
        <legend className="text-sm font-medium">{t("clientRecords.merge.survivor")}</legend>
        <p className="text-muted-foreground text-sm">{t("clientRecords.merge.survivorHint")}</p>
        <div className="divide-y rounded-md border">
          {included.map(client => (
            <div key={client.id} className="flex items-center gap-3 p-3">
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-sm">
                <input type="radio" name="merge-survivor" checked={survivorId === client.id} onChange={() => setSurvivorId(client.id!)} />
                <span className="min-w-0">
                  <span className="block truncate font-medium"><bdi>{clientFullName(client) || fileName(client.id!)}</bdi></span>
                  <span className="text-muted-foreground flex flex-wrap gap-x-3 text-xs">
                    <span>{fileName(client.id!)}</span>
                    {client.national_id && <span>{recordFieldLabel("national_id")}: <bdi dir="ltr">{client.national_id}</bdi></span>}
                    {client.phone_mobile && <bdi dir="ltr">{client.phone_mobile}</bdi>}
                    {client.date_of_birth && <bdi dir="ltr">{recordFieldText("date_of_birth", client.date_of_birth)}</bdi>}
                  </span>
                </span>
              </label>
              {included.length > 2 && client.id !== survivorId && (
                <Button type="button" variant="ghost" size="sm" onClick={() => setIncluded(current => current.filter(({ id }) => id !== client.id))}>
                  {t("clientRecords.merge.notSame")}
                </Button>
              )}
            </div>
          ))}
        </div>
      </fieldset>

      {previewError ? (
        mergedIntoClient(previewError)
          ? <p role="alert" className="text-muted-foreground py-4 text-center text-sm">{t("clientRecords.merge.alreadyMerged")}</p>
          : <LoadError onRetry={() => setAttempt(value => value + 1)} />
      ) : !preview ? (
        <div className="space-y-2" aria-busy="true"><Skeleton className="h-5 w-1/3" /><Skeleton className="h-24 w-full" /></div>
      ) : (
        <div className={preview.conflicts.length ? "grid gap-5 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" : ""}>
          {preview.conflicts.length > 0 && (
            <div ref={conflictsRef} className="space-y-3">
              <h3 className="text-sm font-medium">{t("clientRecords.merge.choose")}</h3>
              {showMissing && missing.length > 0 && <p role="alert" className="text-destructive text-sm">{t("clientRecords.merge.chooseMissing")}</p>}
              {preview.conflicts.map(({ field, both, options }) => {
                const choice = (value: number | "both", text: React.ReactNode, caption?: string) => (
                  <label key={value} className={`flex min-w-0 cursor-pointer items-start gap-2 rounded-md border p-2 text-sm ${choices[field] === value ? "border-primary bg-primary/5" : ""}`}>
                    <input type="radio" className="mt-1" name={`merge-${field}`} checked={choices[field] === value} disabled={merging}
                      onChange={() => setChoices(current => ({ ...current, [field]: value }))} />
                    <span className="min-w-0">
                      {caption && <span className="text-muted-foreground block text-xs">{caption}</span>}
                      <span className="block break-words whitespace-pre-wrap"><bdi>{text}</bdi></span>
                    </span>
                  </label>
                )
                return (
                  <fieldset key={field} className="space-y-1">
                    <legend className={`text-sm ${showMissing && choices[field] === undefined ? "text-destructive font-medium" : ""}`}>{recordFieldLabel(field)}</legend>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {options.map(option => choice(option.client_id,
                        field === "profile_picture" ? <img src={String(option.value)} alt="" className="size-14 rounded-full object-cover" /> : optionText(field, option, preview.families, t),
                        fileName(option.client_id)))}
                      {both && choice("both", t("clientRecords.merge.keepAll"))}
                    </div>
                  </fieldset>
                )
              })}
            </div>
          )}
          <div className={`space-y-4 text-sm ${preview.conflicts.length ? "" : "grid gap-5 space-y-0 sm:grid-cols-2"}`}>
            <section className="space-y-1">
              <h3 className="font-medium">{t("clientRecords.merge.moves")}</h3>
              {counts.length === 0 ? <p className="text-muted-foreground">{t("clientRecords.merge.nothingMoves")}</p> : (
                <ul className="text-muted-foreground">
                  {counts.map(([table, count]) => <li key={table}>{t(`clientRecords.merge.counts.${table}`)}: <bdi className="tabular-nums">{count}</bdi></li>)}
                </ul>
              )}
            </section>
            {preview.filled.length > 0 && (
              <section className="space-y-1">
                <h3 className="font-medium">{t("clientRecords.merge.filled")}</h3>
                <ul className="text-muted-foreground">
                  {preview.filled.map(item => <li key={item.field} className="break-words">{recordFieldLabel(item.field)}: <bdi>{optionText(item.field, item, preview.families, t)}</bdi></li>)}
                </ul>
              </section>
            )}
          </div>
        </div>
      )}
    </CustomModal>
  )
}

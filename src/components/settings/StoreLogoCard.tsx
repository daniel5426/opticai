import React, { useEffect, useRef, useState } from "react"
import { ImageIcon, Loader2, Trash2, Upload } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { LogoFileError, prepareLogoFile } from "@/lib/print/print-logo"

interface StoreLogoCardProps {
  /** The logo as edited: an address, or a newly chosen image not saved yet. */
  value?: string | null
  savedValue?: string | null
  /** Printed while the branch has no logo of its own. */
  companyLogo?: string | null
  onChange: (value: string) => void
}

/** The logo that printouts carry. Like the rest of the page, a change is stored by the page's Save button. */
export function StoreLogoCard({ value, savedValue, companyLogo, onChange }: StoreLogoCardProps) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const mounted = useRef(true)
  const [processing, setProcessing] = useState(false)
  const [brokenImage, setBrokenImage] = useState<string | null>(null)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const choose = async (file?: File) => {
    if (!file) return
    setProcessing(true)
    try {
      const image = await prepareLogoFile(file)
      if (mounted.current) onChange(image)
    } catch (reason) {
      toast.error(t(`storeLogo.${reason instanceof LogoFileError ? reason.problem : "unreadable"}`))
    } finally {
      if (mounted.current) setProcessing(false)
    }
  }

  const shown = value || companyLogo
  const image = shown && shown !== brokenImage ? shown : null
  const status = processing ? "processing"
    : (value || "") !== (savedValue || "") ? "unsaved"
    : !value && image ? "company" : "hint"

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-start">{t("storeLogo.title")}</CardTitle>
        <CardDescription className="text-start">{t("storeLogo.description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-6">
        {/* Always white, like the paper the logo is printed on. */}
        <div className="flex h-28 w-64 shrink-0 items-center justify-center rounded-lg border bg-white p-3">
          {image ? (
            <img
              src={image}
              alt={t("storeLogo.alt")}
              onError={() => setBrokenImage(image)}
              className={`max-h-full max-w-full object-contain ${value ? "" : "opacity-60"}`}
            />
          ) : (
            <div className="flex flex-col items-center gap-2 text-sm text-neutral-500">
              <ImageIcon className="h-6 w-6" aria-hidden />
              {t("storeLogo.empty")}
            </div>
          )}
        </div>
        <div className="min-w-56 flex-1 space-y-3 text-start">
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={processing} onClick={() => input.current?.click()}>
              {t(value ? "storeLogo.replace" : "storeLogo.upload")}
              {processing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            </Button>
            {value && (
              <Button type="button" variant="ghost" disabled={processing} onClick={() => onChange("")}>
                {t("storeLogo.remove")}
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>
          <p className="text-muted-foreground text-sm" role="status">{t(`storeLogo.${status}`, { save: t("saveAll") })}</p>
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/svg+xml"
            aria-label={t("storeLogo.upload")}
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0]
              // Choosing the same file again must count as a new choice.
              event.target.value = ""
              void choose(file)
            }}
          />
        </div>
      </CardContent>
    </Card>
  )
}

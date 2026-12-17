import React from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { CustomModal } from '@/components/ui/custom-modal'
import { recordFieldText } from '@/lib/client-records'
import type { ClientDuplicate } from '@/lib/client-identity'
import type { DuplicateClientQuestion } from '@/hooks/client/useDuplicateClientQuestion'
import { clientFullName } from "@/lib/client-name";

/** What the existing file has in common with the typed details, and enough of it to recognise the person. */
export function DuplicateClientSummary({ client }: { client: ClientDuplicate }) {
  const { t } = useTranslation()
  const phones = [client.phone_mobile, client.phone_home, client.phone_work, client.additional_phone].filter(Boolean)
  return (
    <div className="min-w-0 text-start">
      <div className="truncate font-medium"><bdi>{clientFullName(client)}</bdi></div>
      <div className="text-xs text-orange-800 dark:text-orange-200">
        {client.matched_on.map(reason => t(`clientRecords.duplicates.reason.${reason}`)).join(' · ')}
      </div>
      <div className="text-muted-foreground flex flex-wrap gap-x-3 text-xs">
        {phones.length > 0 && <bdi dir="ltr">{phones.join(', ')}</bdi>}
        {client.national_id && <span>{t('clientRecords.fields.national_id')}: <bdi dir="ltr">{client.national_id}</bdi></span>}
        {client.date_of_birth && <span>{t('clientRecords.fields.date_of_birth')}: <bdi dir="ltr">{recordFieldText('date_of_birth', client.date_of_birth)}</bdi></span>}
      </div>
    </div>
  )
}

/** Asks whether a client about to be created is one of the files that already exist. Answering closes it. */
export function ClientWarningModal({ question, existingLabel }: {
  question: DuplicateClientQuestion | null
  /** What choosing an existing file does; by default it continues with that client. */
  existingLabel?: string
}) {
  const { t } = useTranslation()
  const cancel = React.useCallback(() => question?.answer(null), [question])
  return (
    <CustomModal
      isOpen={Boolean(question)}
      onClose={cancel}
      title={t('clientRecords.duplicates.title')}
      description={t('clientRecords.duplicates.description')}
      className="sm:max-w-[500px]"
    >
      <div className="space-y-4">
        <div className="no-scrollbar max-h-[45vh] space-y-2 overflow-y-auto">
          {question?.clients.map((client) => (
            <div key={client.id} className="bg-muted/50 flex items-center justify-between gap-3 rounded-lg p-3 text-sm">
              <DuplicateClientSummary client={client} />
              <Button size="sm" variant="outline" className="shrink-0 text-xs" onClick={() => question.answer(client)}>
                {existingLabel ?? t('clientRecords.duplicates.use')}
              </Button>
            </div>
          ))}
        </div>

        <div className="flex gap-3 pt-2">
          <Button variant="outline" onClick={cancel} className="flex-1">
            {t('clientRecords.duplicates.cancel')}
          </Button>
          <Button onClick={() => question?.answer('new')} className="flex-1">
            {t('clientRecords.duplicates.createAnyway')}
          </Button>
        </div>
      </div>
    </CustomModal>
  )
}

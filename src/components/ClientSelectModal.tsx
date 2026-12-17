import { LoadError } from "@/components/LoadError"
import { useCompanyClinicSelect } from "@/components/CompanyClinicFilter"
import { useCompanyClinicFilter } from "@/hooks/client/useCompanyClinicFilter"
import { useTranslation } from "react-i18next"
import { useAppLocale } from "@/localization/use-app-locale"
import React, { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { TableFiltersBar } from "@/components/table-filters-bar"
import { getPaginatedClients } from "@/lib/db/clients-db"
import { Client } from "@/lib/db/schema-interface"
import { CustomModal } from "@/components/ui/custom-modal"
import { useUser } from "@/contexts/UserContext"
import { Skeleton } from "@/components/ui/skeleton"
import { clientFullName } from "@/lib/client-name";
import { ClientSearchFields } from "@/components/client-search-fields"
import { EMPTY_CLIENT_SEARCH, useClientSearchFields, type ClientSearchFields as ClientSearchValues } from "@/lib/client-search-fields"

interface ClientSelectModalProps {
  preferredClient?: Client | null
  triggerText?: string
  onClientSelect: (clientId: number) => void
  triggerVariant?: "secondary" | "link" | "default" | "destructive" | "outline" | "ghost" | null | undefined
  isOpen?: boolean
  onClose?: () => void
}

export function ClientSelectModal({ preferredClient, triggerText, onClientSelect, triggerVariant = "default", isOpen, onClose }: ClientSelectModalProps) {
  const { t } = useTranslation()
  const { direction } = useAppLocale()
  const { currentClinic } = useUser()
  const clinicFilter = useCompanyClinicFilter()
  const clinicSelect = useCompanyClinicSelect({ filter: clinicFilter, allClients: true })
  const [clients, setClients] = useState<Client[]>([])
  const [loadFailed, setLoadFailed] = useState(false)
  const [total, setTotal] = useState(0)
  const [offset, setOffset] = useState(0)
  const [internalOpen, setInternalOpen] = useState(false)
  // First name, last name, ID and phone; committed after a short pause while typing.
  const [committedSearch, setCommittedSearch] = useState<ClientSearchValues>(EMPTY_CLIENT_SEARCH)
  const clientSearch = useClientSearchFields(committedSearch, setCommittedSearch)
  const resetSearch = () => { clientSearch.clear(); setCommittedSearch(EMPTY_CLIENT_SEARCH) }
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const listRef = React.useRef<HTMLDivElement | null>(null)
  const pageSize = 25
  const requestSequence = React.useRef(0)

  const isControlled = isOpen !== undefined
  const modalOpen = isControlled ? !!isOpen : internalOpen

  // Start in the first search field. The modal takes focus for itself shortly after opening, and a menu
  // that opened it gives focus back to its button once it has closed, so hold the field through both.
  const contentRef = React.useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!modalOpen) return
    const focusFirstField = () => contentRef.current?.querySelector("input")?.focus()
    const keepFocus = (event: FocusEvent) => {
      if (!contentRef.current?.contains(event.target as Node)) focusFirstField()
    }
    focusFirstField()
    document.addEventListener("focusin", keepFocus)
    const timer = setTimeout(() => document.removeEventListener("focusin", keepFocus), 500)
    return () => {
      clearTimeout(timer)
      document.removeEventListener("focusin", keepFocus)
    }
  }, [modalOpen])

  const fetchPage = async (nextOffset: number, isLoadMore: boolean = false) => {
    if (!currentClinic) return
    const requestId = ++requestSequence.current
    try {
      if (isLoadMore) {
        setLoadingMore(true)
      } else {
        setLoading(true)
      }
      const { items, total } = await getPaginatedClients(clinicFilter.clinicId, {
        limit: pageSize,
        offset: nextOffset,
        order: 'id_desc',
        clientFields: committedSearch,
      })
      if (requestId !== requestSequence.current) return
      setClients(prev => (nextOffset === 0 ? items : [...prev, ...items]))
      setTotal(total ?? 0)
      setOffset(nextOffset + items.length)
      setLoadFailed(false)
    } catch (error) {
      console.error('Error loading clients:', error)
      if (requestId === requestSequence.current && !isLoadMore) setLoadFailed(true)
    } finally {
      if (requestId !== requestSequence.current) return
      if (isLoadMore) {
        setLoadingMore(false)
      } else {
        setLoading(false)
      }
    }
  }

  // Initial load and when modal opens or clinic changes
  useEffect(() => {
    if (modalOpen && currentClinic) {
      setClients([])
      setTotal(0)
      setOffset(0)
      setLoadFailed(false)
      fetchPage(0)
    }
    return () => { requestSequence.current += 1 }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modalOpen, currentClinic, committedSearch, clinicFilter.clinicId])

  // Cleanup when component unmounts or modal closes
  useEffect(() => {
    if (!modalOpen) {
      resetSearch()
      setLoading(false)
    }
  }, [modalOpen])

  // Infinite scroll handler
  useEffect(() => {
    const el = listRef.current
    if (!el) return
    const onScroll = () => {
      if (loadingMore || loading) return
      if (clients.length >= total) return
      const threshold = 64
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - threshold) {
        fetchPage(offset, true)
      }
    }
    el.addEventListener('scroll', onScroll)
    return () => el.removeEventListener('scroll', onScroll)
  }, [clients.length, total, offset, loading, loadingMore])

  const handleClientSelect = (clientId: number) => {
    resetSearch()
    onClientSelect(clientId)
    // Close the modal after selection
    if (isControlled) {
      onClose?.()
    } else {
      setInternalOpen(false)
    }
  }

  const handleModalClose = () => {
    if (isControlled) {
      onClose?.()
    } else {
      setInternalOpen(false)
    }
    resetSearch()
  }

  const handleTriggerClick = () => {
    if (!isControlled) {
      setInternalOpen(true)
    }
  }

  return (
    <>
      {triggerText && (
        <Button onClick={handleTriggerClick} variant={triggerVariant}>{triggerText}</Button>
      )}
      
      <CustomModal
        isOpen={modalOpen}
        onClose={handleModalClose}
        title={t("orderGroupSelectClient")} direction={direction}
      >
        <div ref={contentRef} className="space-y-4 w-md">
          <TableFiltersBar searchFields={<ClientSearchFields layout="grid" values={clientSearch.values} onChange={clientSearch.setField} />} filters={[clinicSelect]} compact />
          {preferredClient && (
            <button type="button" className="mb-2 w-full rounded-md border border-primary/40 bg-primary/5 p-3 text-start" onClick={() => handleClientSelect(preferredClient.id!)}>
              <span className="font-medium">{clientFullName(preferredClient)}</span>
              <span className="ms-2 text-xs text-muted-foreground">{t("orderGroupCurrentClient")}</span>
            </button>
          )}
          <div ref={listRef} className="h-[300px] overflow-y-auto" style={{scrollbarWidth: 'none'}}>
            {loading ? (
              <div className="space-y-2 p-1">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={`skeleton-${i}`} className="p-3 border rounded-md mb-2">
                    <div className="flex items-center gap-3">
                      <Skeleton className="h-10 w-10 rounded-full" />
                      <div className="flex-1 space-y-2">
                        <Skeleton className="h-4 w-2/3" />
                        <Skeleton className="h-3 w-1/3" />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : clients.length === 0 && loadFailed ? (
              <LoadError className="h-full" onRetry={() => void fetchPage(0)} />
            ) : clients.length === 0 ? (
              <div className="flex justify-center items-center h-full">
                <div className="text-gray-500">{t("orderGroupNoClients")}</div>
              </div>
            ) : (
              clients.filter(client => client.id !== preferredClient?.id).map((client) => (
                <div
                  key={`client-${client.id}`}
                  className="p-3 border rounded-md cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800 mb-2"
                  onClick={() => handleClientSelect(client.id!)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      handleClientSelect(client.id!)
                    }
                  }}
                  tabIndex={0}
                >
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{clientFullName(client)}</span>
                    {client.national_id && (
                      <span className="text-sm text-gray-500">{t("orderGroupNationalId")}: <span dir="ltr">{client.national_id}</span></span>
                    )}
                  </div>
                  {client.phone_mobile && (
                    <div className="text-sm text-gray-500">{client.phone_mobile}</div>
                  )}
                </div>
              ))
            )}
            {loadingMore && (
              <div className="space-y-2 p-2">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={`skeleton-more-${i}`} className="p-3 border rounded-md mb-2">
                    <div className="flex items-center gap-3">
                      <Skeleton className="h-8 w-8 rounded-full" />
                      <div className="flex-1 space-y-2">
                        <Skeleton className="h-3 w-1/2" />
                        <Skeleton className="h-3 w-1/4" />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </CustomModal>
    </>
  )
} 

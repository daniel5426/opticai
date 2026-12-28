import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { ImportedProfileHistory } from "@/components/migration/ImportedProfileHistory"
import React from "react"
import { useTranslation } from "react-i18next"
import { Client, Family } from "@/lib/db/schema-interface"
import { useDuplicateNationalId } from "@/hooks/client/useDuplicateNationalId"
import { GuardedRouterLink } from "@/components/GuardedRouterLink"

import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Calendar } from "@/components/ui/calendar"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { getPaginatedFamilies, getFamilyById, createFamily } from "@/lib/db/family-db"
import { LoadError } from "@/components/LoadError"
import { useRequestKey } from "@/hooks/shared/useRequestKey"
import { saveErrorMessage } from "@/lib/save-error-message"
import { toast } from "sonner"
import { useUser } from "@/contexts/UserContext"
import { SaveIcon, XIcon, ChevronDownIcon, CheckIcon, ChevronsUpDownIcon } from "lucide-react"
import { Skeleton } from "@/components/ui/skeleton"
import { CityLookupInput } from "@/components/ui/city-lookup-input"
import { StreetLookupInput } from "@/components/ui/street-lookup-input"
import { hebrewKeysToEnglish } from "@/lib/hebrew-keys-to-english"
import { DateInput } from "@/components/ui/date"
import { NotesCard } from "@/components/ui/notes-card"
import { ImportedSourceDataDialog } from "@/components/migration/ImportedSourceDataDialog"
import {
  CLIENT_GENDER_OPTIONS,
  CLIENT_HEALTH_FUNDS,
  getClientStatusOptions,
} from "@/lib/client-details-editor"
import { useAppLocale } from "@/localization/use-app-locale"
import { todayIsoDate } from "@/lib/iso-date"
import { clientFullName } from "@/lib/client-name";
import { completeIsraeliId, hasInvalidIsraeliIdCheckDigit } from "@/lib/israeli-id";


// Custom label component
function ModernLabel({ children }: { children: React.ReactNode }) {
  return (
    <Label className="text-xs font-normal text-muted-foreground uppercase tracking-wide mb-1.5 block">
      {children}
    </Label>
  )
}

type FamilyMember = NonNullable<Family["clients"]>[number]


interface ClientDetailsTabProps {
  draft: Client;
  isEditing: boolean;
  mode?: 'view' | 'edit' | 'new';
  isLoading?: boolean;
  isSaving?: boolean;
  onFieldChange: (name: string, value: string | boolean | number | null) => void;
  formRef: React.RefObject<HTMLFormElement>;
  onStartEdit?: () => void;
  onCancelEdit?: () => void;
  onSave?: () => void;
}

export function ClientDetailsTab({
  draft,
  isEditing,
  mode = 'view',
  isLoading = false,
  isSaving = false,
  onFieldChange,
  formRef,
  onStartEdit,
  onCancelEdit,
  onSave,
}: ClientDetailsTabProps) {
  const { direction } = useAppLocale()
  const { t } = useTranslation()
  const [phoneTab, setPhoneTab] = React.useState<'home' | 'work'>(() => draft.phone_home || !draft.phone_work ? 'home' : 'work')
  React.useEffect(() => { setPhoneTab(draft.phone_home || !draft.phone_work ? 'home' : 'work') }, [draft.id])
  const isNewMode = mode === 'new'
  const showEditableFields = isEditing || isNewMode
  const { currentClinic } = useUser()
  const formData = draft
  // Shown when the client has a fax: decided outside editing, so clearing it while editing keeps the field.
  const faxShown = React.useRef(Boolean(draft.fax))
  faxShown.current = showEditableFields ? faxShown.current || Boolean(draft.fax) : Boolean(draft.fax)
  const savedFax = faxShown.current
  // Checked live while the ID is typed, when opening a client or editing one.
  const duplicateClient = useDuplicateNationalId(formData.national_id, currentClinic?.id, {
    enabled: showEditableFields,
    excludeClientId: draft.id,
  })
  // An ID typed without its check digit, as the old systems were used, gets an offer to complete it.
  const completedNationalId = completeIsraeliId(formData.national_id)
  const invalidCheckDigit = hasInvalidIsraeliIdCheckDigit(formData.national_id)
  const healthFundValue = formData.health_fund || ''
  const statusValue = formData.status || ''
  const statusOptions = getClientStatusOptions(healthFundValue)

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target
    onFieldChange(name, value)
  }

  const handleSelectChange = (value: string | boolean | number | null, name: string) => {
    const processedValue = name === 'family_id' && typeof value === 'string'
      ? value === '' ? null : parseInt(value, 10)
      : value
    onFieldChange(name, processedValue)
  }

  const [families, setFamilies] = React.useState<Family[]>([])
  const [isFamiliesLoading, setIsFamiliesLoading] = React.useState(false)
  const [familySearchTerm, setFamilySearchTerm] = React.useState('')
  const [isFamilySelectOpen, setIsFamilySelectOpen] = React.useState(false)
  const [selectedFamily, setSelectedFamily] = React.useState<Family | null>(null)
  const [openFamilyTooltipId, setOpenFamilyTooltipId] = React.useState<number | null>(null)
  const [isCreatingFamily, setIsCreatingFamily] = React.useState(false)
  const [newFamilyName, setNewFamilyName] = React.useState('')
  const [newFamilyRole, setNewFamilyRole] = React.useState('אחר')
  const familyRequestId = React.useRef(0)
  const [familiesFailed, setFamiliesFailed] = React.useState(false)
  const [familiesAttempt, setFamiliesAttempt] = React.useState(0)
  const [selectedFamilyFailed, setSelectedFamilyFailed] = React.useState(false)
  const [isSavingFamily, setIsSavingFamily] = React.useState(false)
  const familyKey = useRequestKey()

  React.useEffect(() => {
    setFamilies([])
    setFamilySearchTerm('')
    setOpenFamilyTooltipId(null)
  }, [currentClinic?.id])

  React.useEffect(() => {
    if (formData.family_id) {
      loadSelectedFamily(formData.family_id)
    } else {
      setSelectedFamily(null)
    }
  }, [formData.family_id])

  React.useEffect(() => {
    if (!isFamilySelectOpen || !currentClinic?.id) {
      return
    }

    const requestId = ++familyRequestId.current
    setIsFamiliesLoading(true)
    setFamiliesFailed(false)
    const timeoutId = window.setTimeout(() => {
      void getPaginatedFamilies(undefined, {
        limit: 25,
        offset: 0,
        order: 'name_asc',
        search: familySearchTerm.trim() || undefined,
        includeTotal: false,
      }).then(({ items }) => {
        if (requestId === familyRequestId.current) {
          setFamilies(items)
          setIsFamiliesLoading(false)
        }
      }).catch(() => {
        if (requestId !== familyRequestId.current) return
        setFamilies([])
        setIsFamiliesLoading(false)
        setFamiliesFailed(true)
      })
    }, familySearchTerm ? 250 : 0)

    return () => {
      window.clearTimeout(timeoutId)
      familyRequestId.current += 1
    }
  }, [currentClinic?.id, familySearchTerm, isFamilySelectOpen, familiesAttempt])

  React.useEffect(() => {
    if (isNewMode && !formData.file_creation_date) {
      handleSelectChange(todayIsoDate(), 'file_creation_date')
    }
  }, [isNewMode, formData.file_creation_date])

  const selectedFamilyIdRef = React.useRef(formData.family_id)
  selectedFamilyIdRef.current = formData.family_id
  const loadSelectedFamily = async (familyId: number) => {
    setSelectedFamilyFailed(false)
    try {
      const family = await getFamilyById(familyId)
      // Another family may have been chosen meanwhile.
      if (selectedFamilyIdRef.current === familyId) setSelectedFamily(family || null)
    } catch (error) {
      console.error('Error loading selected family:', error)
      if (selectedFamilyIdRef.current === familyId) setSelectedFamilyFailed(true)
    }
  }

  const handleCreateFamily = async () => {
    if (!newFamilyName.trim() || isSavingFamily) return
    setIsSavingFamily(true)
    try {
      const created = await createFamily({
        name: newFamilyName.trim(),
        clinic_id: currentClinic?.id as number,
        company_id: currentClinic?.company_id as number
      }, familyKey.current())
      familyKey.renew()
      setFamilies(prev => [...prev, created])
      setSelectedFamily(created)
      handleSelectChange(created.id!, 'family_id')
      handleSelectChange(newFamilyRole, 'family_role')
      setIsCreatingFamily(false)
      setNewFamilyName('')
    } catch (error) {
      toast.error(saveErrorMessage(error, t('clientRecords.familyCreateFailed')))
    } finally {
      setIsSavingFamily(false)
    }
  }

  const handleFamilyChange = async (familyId: string) => {
    setIsFamilySelectOpen(false)
    setFamilySearchTerm('')
    if (familyId === 'none') {
      handleSelectChange('', 'family_id')
      handleSelectChange('', 'family_role')
      setSelectedFamily(null)
    } else {
      const nextFamilyId = parseInt(familyId, 10)
      handleSelectChange(nextFamilyId, 'family_id')
      if (!formData.family_role) handleSelectChange('אחר', 'family_role')
      setSelectedFamily(families.find(family => family.id === nextFamilyId) || null)
    }
  }

  const handleRoleChange = (role: string) => {
    handleSelectChange(role, 'family_role')
  }

  const getSelectedFamilyName = () => {
    if (!formData.family_id) return 'בחר משפחה'
    const family = families.find(f => f.id === formData.family_id)
    return family?.name || selectedFamily?.name || (selectedFamilyFailed ? t('clientRecords.familyLoadFailed') : 'בחר משפחה')
  }

  const getFamilyMembersForDisplay = (family: Family) => {
    return family.clients || []
  }

  const getClientDisplayName = (client: FamilyMember) => {
    return clientFullName(client) || 'ללא שם'
  }

  const getFamilyMemberPreview = (family: Family) => {
    const members = getFamilyMembersForDisplay(family)
    if (members.length === 0) return 'אין חברים'
    return getClientDisplayName(members[0])
  }

  if (isLoading) {
    return (
      <div className="no-scrollbar space-y-6" dir={direction} style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-semibold">פרטים אישיים</h2>
          <Button
            type="button"
            variant={isEditing ? "outline" : "default"}
          >
            {isEditing ? "שמור שינויים" : "ערוך פרטים"}
          </Button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6" dir={direction}>
          <div className="bg-card rounded-lg p-6 shadow-md lg:order-3" dir={direction}>
            <div className="flex items-center gap-3 mb-10" dir={direction}>
              <Skeleton className="h-7 w-7 rounded-lg" />
              <Skeleton className="h-5 w-32" />
            </div>
            <div className="grid grid-cols-2 @[900px]:grid-cols-2 gap-4" dir={direction}>
              {Array.from({ length: 8 }).map((_, i) => (
                <div className="space-y-2" key={`contact-skel-${i}`}>
                  <Skeleton className="h-3 w-16" />
                  <Skeleton className="h-9 w-full" />
                </div>
              ))}
            </div>
          </div>

          <div className="bg-card rounded-lg p-6 shadow-md lg:order-2" dir={direction}>
            <div className="flex items-center gap-3 mb-10" dir={direction}>
              <Skeleton className="h-7 w-7 rounded-lg" />
              <Skeleton className="h-5 w-40" />
            </div>
            <div className="grid grid-cols-2 @[900px]:grid-cols-2 gap-4" dir={direction}>
              {Array.from({ length: 7 }).map((_, i) => (
                <div className="space-y-2" key={`membership-skel-${i}`}>
                  <Skeleton className="h-3 w-20" />
                  <Skeleton className="h-9 w-full" />
                </div>
              ))}
            </div>
          </div>

          <div className="bg-card rounded-lg p-6 shadow-md lg:order-1" dir={direction}>
            <div className="flex items-center gap-3 mb-10" dir={direction}>
              <Skeleton className="h-7 w-7 rounded-lg" />
              <Skeleton className="h-5 w-28" />
            </div>
            <div className="grid grid-cols-2 @[900px]:grid-cols-2 gap-4" dir={direction}>
              {Array.from({ length: 8 }).map((_, i) => (
                <div className="space-y-2" key={`personal-skel-${i}`}>
                  <Skeleton className="h-3 w-16" />
                  <Skeleton className="h-9 w-full" />
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-23 gap-6 items-start" dir={direction}>
          <div className={`lg:col-span-10 bg-card rounded-lg p-5 pb-14 shadow-md ${direction === "ltr" ? "lg:order-3" : ""}`} dir={direction}>
            <div className="flex items-center gap-3 mb-4 justify-between">
              <div className="flex items-center gap-3">
                <Skeleton className="h-6 w-6 rounded-lg" />
                <Skeleton className="h-4 w-16" />
              </div>
            </div>
            <div className="grid grid-cols-1 @[500px]:grid-cols-3 gap-3">
              <div className="col-span-1 @[500px]:col-span-2 space-y-2">
                <Skeleton className="h-3 w-14" />
                <Skeleton className="h-9 w-full" />
              </div>
            </div>
          </div>

          <div className={`lg:col-span-9 bg-card rounded-lg p-6 shadow-md ${direction === "ltr" ? "lg:order-2" : ""}`} dir={direction}>
            <div className="flex items-center gap-3 mb-4">
              <Skeleton className="h-6 w-6 rounded-lg" />
              <Skeleton className="h-4 w-16" />
            </div>
            <Skeleton className="h-[84px] w-full" />
          </div>

          <div className={`lg:col-span-4 bg-transparent rounded-lg flex justify-center items-center ${direction === "ltr" ? "lg:order-1" : ""}`}>
            <div className="flex justify-center items-center">
              <div className="relative">
                <div className="w-full h-full shadow-md rounded-lg bg-card overflow-hidden">
                  <Skeleton className="w-44 h-44 rounded-lg" />
                </div>
                <Skeleton className="absolute bottom-0 end-0 h-6 w-6 rounded-full" />
              </div>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <form ref={formRef} className="no-scrollbar" dir={direction} style={{ containerType: 'inline-size', scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
      {mode === 'view' && onStartEdit && onSave && (
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-semibold">פרטים אישיים</h2>
          <div className="flex gap-2">
            <ImportedProfileHistory clientId={draft.id} />
            <ImportedSourceDataDialog recordType="client" recordId={draft.id} />
            {isEditing && onCancelEdit && (
              <Button
                type="button"
                variant="outline"
                onClick={onCancelEdit}
                disabled={isSaving}
              >
                ביטול
              </Button>
            )}
            <Button
              type="button"
              variant={isEditing ? "outline" : "default"}
              onClick={() => isEditing ? onSave() : onStartEdit()}
              disabled={isSaving}
            >
              {isEditing ? "שמור שינויים" : "ערוך פרטים"}
            </Button>
          </div>
        </div>
      )}
      <div className="space-y-6">

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6" dir={direction}>
          <div className="bg-card rounded-lg examcard p-6 lg:order-3" dir={direction}>
            <div className="flex items-center gap-3 mb-6" dir={direction}>
              <div className="p-2 bg-muted rounded-lg">
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-foreground">
                  <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"></path>
                  <rect x="8" y="2" width="8" height="4" rx="1" ry="1"></rect>
                </svg>
              </div>
              <h3 className="text-lg font-semibold">פרטי חברות ושירות</h3>
            </div>
            <div className="grid grid-cols-1 @[900px]:grid-cols-2 gap-4" dir={direction}>
              <div className="space-y-2">
                <ModernLabel>תאריך פתיחת תיק</ModernLabel>
                <DateInput
                  name="file_creation_date"
                  value={formData.file_creation_date}
                  onChange={handleInputChange}
                  disabled={!showEditableFields || isSaving}
                />
              </div>
              <div className="space-y-2">
                <ModernLabel>תום חברות</ModernLabel>
                <DateInput
                  name="membership_end"
                  value={formData.membership_end}
                  clearable
                  onChange={handleInputChange}
                  disabled={!showEditableFields || isSaving}
                />
              </div>
              <div className="space-y-2">
                <ModernLabel>תום שירות</ModernLabel>
                <DateInput
                  name="service_end"
                  value={formData.service_end}
                  clearable
                  onChange={handleInputChange}
                  disabled={!showEditableFields || isSaving}
                />
              </div>
              <div className="space-y-2">
                <ModernLabel>מחירון</ModernLabel>
                <Input
                  type="text"
                  name="price_list"
                  value={formData.price_list || ''}
                  onChange={handleInputChange}
                  disabled={!showEditableFields || isSaving}
                  className={`text-sm h-9 disabled:opacity-100 disabled:cursor-default ${direction === 'rtl' ? 'text-right' : 'text-left'}`}
                  placeholder={showEditableFields ? "הכנס מחירון" : ""}
                />
              </div>
              <div className="space-y-2">
                <ModernLabel>הנחה באחוזים</ModernLabel>
                <Input
                  type="number"
                  name="discount_percent"
                  value={formData.discount_percent || ''}
                  onChange={handleInputChange}
                  disabled={!showEditableFields || isSaving}
                  className={`text-sm h-9 disabled:opacity-100 disabled:cursor-default ${direction === 'rtl' ? 'text-right' : 'text-left'}`}
                  placeholder={showEditableFields ? "הכנס אחוז הנחה" : ""}
                />
              </div>
              <div className="space-y-2">
                <ModernLabel>קבוצת מיון</ModernLabel>
                <Input
                  type="text"
                  name="sorting_group"
                  value={formData.sorting_group || ''}
                  onChange={handleInputChange}
                  disabled={!showEditableFields || isSaving}
                  className={`text-sm h-9 disabled:opacity-100 disabled:cursor-default ${direction === 'rtl' ? 'text-right' : 'text-left'}`}
                  placeholder={showEditableFields ? "הכנס קבוצת מיון" : ""}
                />
              </div>
              <div className="space-y-2">
                <ModernLabel>גורם מפנה</ModernLabel>
                <Input
                  type="text"
                  name="referring_party"
                  value={formData.referring_party || ''}
                  onChange={handleInputChange}
                  disabled={!showEditableFields || isSaving}
                  className={`text-sm h-9 disabled:opacity-100 disabled:cursor-default ${direction === 'rtl' ? 'text-right' : 'text-left'}`}
                  placeholder={showEditableFields ? "הכנס גורם מפנה" : ""}
                />
              </div>
              <div className="space-y-2">
                <div className="grid grid-cols-1 @[400px]:grid-cols-2 gap-3">
                  <div>
                    <ModernLabel>צ'ק חסום</ModernLabel>
                    <Select
                      disabled={!showEditableFields || isSaving}
                      value={formData.blocked_checks ? 'true' : 'false'}
                      onValueChange={(value) => handleSelectChange(value === 'true' ? true : false, 'blocked_checks')}
                    >
                      <SelectTrigger dir={direction} disabled={!showEditableFields || isSaving}>
                        <SelectValue placeholder="בחר" />
                      </SelectTrigger>
                      <SelectContent dir={direction}>
                        <SelectItem value="true">כן</SelectItem>
                        <SelectItem value="false">לא</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <ModernLabel>אשראי חסום</ModernLabel>
                    <Select
                      disabled={!showEditableFields || isSaving}
                      value={formData.blocked_credit ? 'true' : 'false'}
                      onValueChange={(value) => handleSelectChange(value === 'true' ? true : false, 'blocked_credit')}
                    >
                      <SelectTrigger dir={direction} disabled={!showEditableFields || isSaving}>
                        <SelectValue placeholder="בחר" />
                      </SelectTrigger>
                      <SelectContent dir={direction}>
                        <SelectItem value="true">כן</SelectItem>
                        <SelectItem value="false">לא</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="bg-card rounded-lg examcard p-6 lg:order-2" dir={direction}>
            <div className="@container mb-6" dir={direction}>
            <div className="flex flex-wrap items-center gap-3 @[22rem]:flex-nowrap">
              <div className="p-2 bg-muted rounded-lg">
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-foreground">
                  <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"></path>
                </svg>
              </div>
              <h3 className="text-lg font-semibold whitespace-nowrap">פרטי התקשרות</h3>
              {/* Narrower cards drop the yes/no word, then break the label into two lines, then move it below the title. */}
              <label className="text-muted-foreground ms-auto flex items-center gap-2 text-xs">
                <span className="leading-tight">{t("clientSendNotifications")}</span>
                <span className="text-foreground hidden min-w-5 shrink-0 font-medium @[24rem]:inline">
                  {t(formData.send_notifications ? "clientSendNotificationsOn" : "clientSendNotificationsOff")}
                </span>
                <Switch
                  checked={Boolean(formData.send_notifications)}
                  onCheckedChange={(checked) => handleSelectChange(checked, 'send_notifications')}
                  disabled={!showEditableFields || isSaving}
                  aria-label={t("clientSendNotifications")}
                  className="shrink-0"
                />
              </label>
            </div>
            </div>
            <div className="grid grid-cols-1 @[900px]:grid-cols-2 gap-4" dir={direction}>
              <div className="space-y-2">
                <ModernLabel>עיר</ModernLabel>
                <CityLookupInput
                  value={formData.address_city || ''}
                  onChange={(v) => handleSelectChange(v, 'address_city')}
                  placeholder={showEditableFields ? "בחר או הקלד..." : ''}
                  className="h-9"
                  disabled={!showEditableFields || isSaving}
                  dir={direction}
                />
              </div>
              <div className="space-y-2">
                <ModernLabel>רחוב</ModernLabel>
                <StreetLookupInput
                  value={formData.address_street || ''}
                  onChange={(v) => onFieldChange('address_street', v)}
                  city={formData.address_city || ''}
                  placeholder={showEditableFields ? "הכנס רחוב" : ""}
                  disabled={!showEditableFields || isSaving}
                  dir={direction}
                />
              </div>
              <div className="space-y-2">
                <ModernLabel>דירה/מספר בית</ModernLabel>
                <Input
                  type="text"
                  name="address_number"
                  value={formData.address_number || ''}
                  onChange={handleInputChange}
                  disabled={!showEditableFields || isSaving}
                  className={`text-sm h-9 disabled:opacity-100 disabled:cursor-default ${direction === 'rtl' ? 'text-right' : 'text-left'}`}
                  placeholder={showEditableFields ? "הכנס דירה/מספר בית" : ""}
                />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 mb-1.5! [&>label]:mb-0">
                  <ModernLabel>מיקוד</ModernLabel>
                  {showEditableFields && (
                    // Israel Post has no open postal code service, so its own page is the reliable source.
                    <a href="https://doar.israelpost.co.il/locatezip" target="_blank" rel="noopener noreferrer" tabIndex={-1}
                      title={t("streetLookup.findPostalCode")}
                      className="text-primary truncate text-xs leading-none underline-offset-4 hover:underline">
                      {t("streetLookup.findShort")}
                    </a>
                  )}
                </div>
                <Input
                  type="text"
                  name="postal_code"
                  value={formData.postal_code || ''}
                  onChange={handleInputChange}
                  disabled={!showEditableFields || isSaving}
                  className={`text-sm h-9 disabled:opacity-100 disabled:cursor-default ${direction === 'rtl' ? 'text-right' : 'text-left'}`}
                  placeholder={showEditableFields ? "הכנס מיקוד" : ""}
                />
              </div>
              <div className="space-y-2">
                <ModernLabel>טלפון נייד</ModernLabel>
                <Input
                  type="tel"
                  name="phone_mobile"
                  dir="ltr"
                  value={formData.phone_mobile || ''}
                  onChange={handleInputChange}
                  disabled={!showEditableFields || isSaving}
                  className={`text-sm h-9 disabled:opacity-100 disabled:cursor-default ${direction === 'rtl' ? 'text-right' : 'text-left'}`}
                  placeholder={showEditableFields ? "הכנס טלפון נייד" : ""}
                />
              </div>
              <Tabs value={phoneTab} onValueChange={value => setPhoneTab(value as 'home' | 'work')} dir={direction} className="gap-0">
                <div className="mb-2 flex min-h-4 items-center gap-2">
                  <span className="text-xs text-muted-foreground">{t('clientContact.phone')}</span>
                  <TabsList aria-label={t('clientContact.phoneKind')} className="h-auto bg-transparent p-0 gap-2">
                    {(['home', 'work'] as const).map(kind => <TabsTrigger key={kind} value={kind}
                      className="h-4 flex-none rounded-none border-0 border-b-2 border-transparent p-0 text-xs leading-3 text-muted-foreground shadow-none data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none">
                      {t(`clientContact.${kind}`)}
                    </TabsTrigger>)}
                  </TabsList>
                </div>
                {(['home', 'work'] as const).map(kind => <TabsContent key={kind} value={kind} className="mt-0">
                  <Input type="tel" name={`phone_${kind}`} aria-label={t(`clientContact.${kind}Phone`)} dir="ltr"
                    value={formData[kind === 'home' ? 'phone_home' : 'phone_work'] || ''}
                    onChange={handleInputChange} disabled={!showEditableFields || isSaving}
                    className={`h-9 text-sm disabled:opacity-100 disabled:cursor-default ${direction === 'rtl' ? 'text-right' : 'text-left'}`} />
                </TabsContent>)}
              </Tabs>
              {savedFax && <div className="space-y-2">
                <ModernLabel>{t('opticplusCards.fields.fax')}</ModernLabel>
                <Input type="tel" name="fax" aria-label={t('opticplusCards.fields.fax')} dir="ltr"
                  value={formData.fax || ''} onChange={handleInputChange} disabled={!showEditableFields || isSaving}
                  className={`h-9 text-sm disabled:cursor-default disabled:opacity-100 ${direction === 'rtl' ? 'text-right' : 'text-left'}`} />
              </div>}
              <div className="space-y-2">
                <ModernLabel>{t('clientContact.email')}</ModernLabel>
                <Input
                  type="email"
                  name="email"
                  dir="ltr"
                  value={formData.email || ''}
                  onChange={(e) => onFieldChange('email', hebrewKeysToEnglish(e.target.value))}
                  disabled={!showEditableFields || isSaving}
                  className={`text-sm h-9 disabled:opacity-100 disabled:cursor-default ${direction === 'rtl' ? 'text-right' : 'text-left'}`}
                  placeholder={showEditableFields ? "הכנס אימייל" : ""}
                />
              </div>
            </div>
          </div>

          <div className="bg-card rounded-lg examcard p-6 lg:order-1" dir={direction}>
            <div className="flex items-center gap-3 mb-6" dir={direction}>
              <div className="p-2 bg-muted rounded-lg">
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-foreground">
                  <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
                  <circle cx="12" cy="7" r="4"></circle>
                </svg>
              </div>
              <h3 className="text-lg font-semibold">פרטים אישיים</h3>
            </div>
            <div className="grid grid-cols-1 @[900px]:grid-cols-2 gap-4" dir={direction}>
              <div className="space-y-2">
                <ModernLabel>
                  שם משפחה
                  {isNewMode && <span className="text-red-500 ms-1">*</span>}
                </ModernLabel>
                <Input
                  type="text"
                  name="last_name"
                  value={formData.last_name || ''}
                  onChange={handleInputChange}
                  disabled={!showEditableFields || isSaving}
                  className={`text-sm h-9 disabled:opacity-100 disabled:cursor-default ${direction === 'rtl' ? 'text-right' : 'text-left'}`}
                  placeholder={showEditableFields ? "הכנס שם משפחה" : ""}
                  required={isNewMode}
                />
              </div>

              <div className="space-y-2">
                <ModernLabel>
                  שם פרטי
                  {isNewMode && <span className="text-red-500 ms-1">*</span>}
                </ModernLabel>
                <Input
                  type="text"
                  name="first_name"
                  value={formData.first_name || ''}
                  onChange={handleInputChange}
                  disabled={!showEditableFields || isSaving}
                  className={`text-sm h-9 disabled:opacity-100 disabled:cursor-default ${direction === 'rtl' ? 'text-right' : 'text-left'}`}
                  placeholder={showEditableFields ? "הכנס שם פרטי" : ""}
                  required={isNewMode}
                />
              </div>
              <div className="space-y-2">
                <ModernLabel>מגדר</ModernLabel>
                <Select dir={direction}
                  disabled={!showEditableFields || isSaving}
                  value={formData.gender || ''}
                  onValueChange={(value) => handleSelectChange(value, 'gender')}
                >
                  <SelectTrigger disabled={!showEditableFields || isSaving}>
                    <SelectValue placeholder="בחר מגדר" />
                  </SelectTrigger>
                  <SelectContent>
                    {CLIENT_GENDER_OPTIONS.map(option => (
                      <SelectItem key={option} value={option}>{option}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <ModernLabel>תעודת זהות</ModernLabel>
                <Input
                  type="text"
                  name="national_id"
                  value={formData.national_id || ''}
                  onChange={handleInputChange}
                  disabled={!showEditableFields || isSaving}
                  aria-describedby={duplicateClient ? "national-id-duplicate" : undefined}
                  className={`text-sm h-9 disabled:opacity-100 disabled:cursor-default ${duplicateClient ? "border-amber-500 focus-visible:ring-amber-500/30" : ""}`}
                  placeholder={showEditableFields ? "הכנס תעודת זהות" : ""}
                />
                {showEditableFields && completedNationalId && (
                  <p role="status" className="flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
                    <span>{t("clientNationalIdMissingCheckDigit")}</span>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => onFieldChange('national_id', completedNationalId)}
                      className="font-medium text-primary underline underline-offset-2"
                    >
                      {t("clientNationalIdComplete", { id: completedNationalId })}
                    </button>
                  </p>
                )}
                {showEditableFields && invalidCheckDigit && (
                  <p role="status" className="text-xs text-amber-700 dark:text-amber-400">
                    {t("clientNationalIdInvalidCheckDigit")}
                  </p>
                )}
                {duplicateClient && (
                  <p id="national-id-duplicate" role="status" className="flex flex-wrap items-center gap-x-1 text-xs text-amber-700 dark:text-amber-400">
                    <span>{t("clientNationalIdExists")}</span>
                    <GuardedRouterLink
                      to="/clients/$clientId"
                      params={{ clientId: String(duplicateClient.id) }}
                      className="font-medium underline underline-offset-2"
                    >
                      <bdi dir="auto">{clientFullName(duplicateClient) || t("clientCardsNoName")}</bdi>
                    </GuardedRouterLink>
                  </p>
                )}
              </div>
              <div className="text-start space-y-2" dir={direction}>
                <ModernLabel>תאריך לידה</ModernLabel>
                <DateInput
                  name="date_of_birth"
                  value={formData.date_of_birth}
                  clearable
                  past
                  onChange={handleInputChange}
                  disabled={!showEditableFields || isSaving}
                />
              </div>
              <div className="space-y-2">
                <ModernLabel>קופת חולים</ModernLabel>
                <Select dir={direction}
                  disabled={!showEditableFields || isSaving}
                  value={healthFundValue}
                  onValueChange={(value) => handleSelectChange(value, 'health_fund')}
                >
                  <SelectTrigger disabled={!showEditableFields || isSaving}>
                    <SelectValue placeholder="בחר קופת חולים" />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.keys(CLIENT_HEALTH_FUNDS).map(fund => (
                      <SelectItem key={fund} value={fund}>{fund}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <ModernLabel>תעסוקה</ModernLabel>
                <Input
                  type="text"
                  name="occupation"
                  value={formData.occupation || ''}
                  onChange={handleInputChange}
                  disabled={!showEditableFields || isSaving}
                  className={`text-sm h-9 disabled:opacity-100 disabled:cursor-default ${direction === 'rtl' ? 'text-right' : 'text-left'}`}
                  placeholder={showEditableFields ? "הכנס תעסוקה" : ""}
                />
              </div>
              <div className="space-y-2">
                <ModernLabel>סטטוס</ModernLabel>
                <Select dir={direction}
                  disabled={!showEditableFields || isSaving || !healthFundValue}
                  value={statusValue}
                  onValueChange={(value) => handleSelectChange(value, 'status')}
                >
                  <SelectTrigger disabled={!showEditableFields || isSaving || !healthFundValue}>
                    <SelectValue placeholder={healthFundValue ? "בחר סטטוס" : "בחר קופת חולים תחילה"} />
                  </SelectTrigger>
                  <SelectContent>
                    {statusValue && !statusOptions.includes(statusValue) && (
                      <SelectItem value={statusValue}>{statusValue}</SelectItem>
                    )}
                    {statusOptions.map(plan => (
                      <SelectItem key={plan} value={plan}>{plan}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-23 gap-6 items-start" dir={direction}>
          <div className={`lg:col-span-10 bg-card rounded-lg examcard p-5 ${direction === "ltr" ? "lg:order-3" : ""}`} dir={direction}>
            <div className="flex items-center gap-3 mb-4 justify-between">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-muted rounded-lg">
                  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-foreground">
                    <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path>
                    <circle cx="9" cy="7" r="4"></circle>
                    <path d="M23 21v-2a4 4 0 0 0-3-3.87"></path>
                    <path d="M16 3.13a4 4 0 0 1 0 7.75"></path>
                  </svg>
                </div>
                <h3 className="text-base font-medium text-muted-foreground">משפחה</h3>
              </div>
              {showEditableFields && (
                <Button
                  type="button"
                  variant="outline"
                  className="bg-card "
                  size="sm"
                  onClick={() => setIsCreatingFamily(true)}
                >
                  +
                </Button>
              )}

            </div>
            <div className="space-y-4">
              <div className="grid grid-cols-1 @[500px]:grid-cols-3 gap-3">
                <div className="col-span-1 @[500px]:col-span-2 space-y-2">
                  <ModernLabel>משפחה</ModernLabel>
                  <div className="flex gap-2">
                    <Popover open={isFamilySelectOpen} onOpenChange={setIsFamilySelectOpen}>
                      <PopoverTrigger asChild>
                        <Button
                          variant="outline"
                          role="combobox"
                          aria-label="משפחה"
                          aria-expanded={isFamilySelectOpen}
                          className="w-full justify-between h-9 text-sm font-normal shadow-none"
                          disabled={!showEditableFields || isSaving}
                          dir={direction}
                        >
                          {getSelectedFamilyName()}
                          <ChevronDownIcon className="ms-2 h-4 w-4 shrink-0 opacity-50" />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-[min(92vw,36rem)] p-0 shadow-none" align="start">
                        <div className="p-2">
                          <Input
                            placeholder="חפש משפחה..."
                            value={familySearchTerm}
                            onChange={(e) => setFamilySearchTerm(e.target.value)}
                            className=""
                          />
                        </div>
                        <div className="grid grid-cols-[minmax(7rem,1fr)_minmax(10rem,1.35fr)_2rem] gap-3 border-y bg-muted/40 px-3 py-1.5 pe-8 text-xs font-medium text-muted-foreground" dir={direction}>
                          <span className="border-e border-border ps-3">שם משפחה</span>
                          <span>בן משפחה</span>
                          <span aria-hidden="true" />
                        </div>
                        <div className="max-h-60 overflow-y-auto" style={{ scrollbarWidth: 'none' }}>
                          <div dir={direction}
                            className="relative flex cursor-default items-center gap-2 rounded-sm py-1.5 pe-8 ps-2 text-sm hover:bg-accent hover:text-accent-foreground"
                            onClick={() => handleFamilyChange('none')}
                          >
                            {!formData.family_id && (
                              <CheckIcon className="absolute end-2 h-4 w-4" />
                            )}
                            ללא משפחה
                          </div>
                          {families.map(family => (
                            <div
                              dir={direction}
                              key={family.id}
                              className="relative flex cursor-default items-center gap-2 rounded-sm py-1.5 pe-8 ps-2 text-start text-sm hover:bg-accent hover:text-accent-foreground"
                              onClick={() => handleFamilyChange(family.id!.toString())}
                            >
                              {formData.family_id === family.id && (
                                <CheckIcon className="absolute end-2 h-4 w-4" />
                              )}
                              <div className="grid w-full grid-cols-[minmax(7rem,1fr)_minmax(10rem,1.35fr)_2rem] items-center gap-3">
                                <span className="truncate border-e border-border/70 ps-3 font-medium">
                                  {family.name}
                                </span>
                                <span className="truncate text-muted-foreground">
                                  {getFamilyMemberPreview(family)}
                                </span>
                                <Tooltip
                                  open={openFamilyTooltipId === family.id}
                                  onOpenChange={(open) => setOpenFamilyTooltipId(open ? family.id || null : null)}
                                >
                                  <TooltipTrigger asChild>
                                    <button
                                      type="button"
                                      className="flex h-7 w-7 items-center justify-center rounded-sm text-muted-foreground hover:bg-background hover:text-foreground"
                                      aria-label={`הצג חברי משפחת ${family.name}`}
                                      onClick={(event) => {
                                        event.stopPropagation()
                                        setOpenFamilyTooltipId(openFamilyTooltipId === family.id ? null : family.id || null)
                                      }}
                                    >
                                      <ChevronsUpDownIcon className="h-4 w-4" />
                                    </button>
                                  </TooltipTrigger>
                                  <TooltipContent
                                    side="left"
                                    align="center"
                                    className="max-w-72 border bg-popover px-3 py-2 text-start text-popover-foreground shadow-lg"
                                    dir={direction}
                                  >
                                    {getFamilyMembersForDisplay(family).length > 0 ? (
                                      <div className="space-y-1">
                                        {getFamilyMembersForDisplay(family).map((member) => (
                                          <div key={member.id || getClientDisplayName(member)} className="whitespace-nowrap">
                                            {getClientDisplayName(member)}
                                          </div>
                                        ))}
                                      </div>
                                    ) : (
                                      <div className="whitespace-nowrap">אין חברים</div>
                                    )}
                                  </TooltipContent>
                                </Tooltip>
                              </div>
                            </div>
                          ))}
                          {isFamiliesLoading && (
                            <div className="py-2 px-4 text-sm text-muted-foreground text-center">
                              טוען משפחות...
                            </div>
                          )}
                          {familiesFailed && <LoadError onRetry={() => setFamiliesAttempt(attempt => attempt + 1)} />}
                          {!isFamiliesLoading && !familiesFailed && families.length === 0 && (
                            <div className="py-2 px-4 text-sm text-muted-foreground text-center">
                              {familySearchTerm ? 'לא נמצאו משפחות' : 'אין משפחות להצגה'}
                            </div>
                          )}
                        </div>
                      </PopoverContent>
                    </Popover>
                  </div>
                </div>

                {formData.family_id && (
                  <div className="space-y-2">
                    <ModernLabel>תפקיד במשפחה</ModernLabel>
                    <Select
                      disabled={!showEditableFields || isSaving}
                      value={formData.family_role || ''}
                      onValueChange={handleRoleChange}
                    >
                      <SelectTrigger dir={direction} disabled={!showEditableFields || isSaving}>
                        <SelectValue placeholder="בחר תפקיד" />
                      </SelectTrigger>
                      <SelectContent dir={direction}>
                        <SelectItem value="אב">אב</SelectItem>
                        <SelectItem value="אם">אם</SelectItem>
                        <SelectItem value="ילד">ילד</SelectItem>
                        <SelectItem value="אחר">אחר</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>

              {isCreatingFamily && (
                <div className="space-y-3 p-3 border rounded-lg bg-muted/50">
                  <div className="grid grid-cols-1 @[600px]:grid-cols-6 gap-3 items-end">
                    <div className="col-span-1 @[600px]:col-span-3 space-y-2">
                      <ModernLabel>שם משפחה חדשה</ModernLabel>
                      <Input
                        value={newFamilyName}
                        onChange={(e) => setNewFamilyName(e.target.value)}
                        placeholder="הכנס שם משפחה"
                        className="text-sm"
                      />
                    </div>
                    <div className="col-span-1 @[600px]:col-span-2 space-y-2">
                      <ModernLabel>תפקיד במשפחה</ModernLabel>
                      <Select
                        value={newFamilyRole}
                        onValueChange={setNewFamilyRole}
                      >
                        <SelectTrigger dir={direction}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent dir={direction}>
                          <SelectItem value="אב">אב</SelectItem>
                          <SelectItem value="אם">אם</SelectItem>
                          <SelectItem value="ילד">ילד</SelectItem>
                          <SelectItem value="אחר">אחר</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="flex gap-1 items-center">
                      <button
                        type="button"
                        className="p-1 hover:bg-muted rounded-sm transition-colors"
                        onClick={() => {
                          setIsCreatingFamily(false)
                          setNewFamilyName('')
                          setNewFamilyRole('אחר')
                          familyKey.renew()
                        }}
                      >
                        <XIcon className="w-4 h-4 text-muted-foreground hover:text-foreground" />
                      </button>
                      <button
                        type="button"
                        className="p-1 hover:bg-muted rounded-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        onClick={handleCreateFamily}
                        disabled={!newFamilyName.trim() || isSavingFamily}
                      >
                        <SaveIcon className="w-4 h-4 text-muted-foreground hover:text-foreground" />
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {!isCreatingFamily && (
                <div className="text-sm h-[0.786rem] text-muted-foreground">
                </div>
              )}


            </div>
          </div>


          <div className={`lg:col-span-9 ${direction === "ltr" ? "lg:order-2" : ""}`}>
            <NotesCard
              title="הערות"
              value={formData.notes || ''}
              onChange={(value) => handleSelectChange(value, 'notes')}
              hiddenValue={formData.hidden_note || ''}
              onHiddenChange={(value) => handleSelectChange(value, 'hidden_note')}
              disabled={!showEditableFields || isSaving}
              height="108px"
              placeholder={showEditableFields ? "הכנס הערות כלליות על הלקוח..." : ""}
            />
          </div>

          <div className={`lg:col-span-4 bg-transparent rounded-lg flex justify-center items-center ${direction === "ltr" ? "lg:order-1" : ""}`}>

            <div className="flex justify-center items-center">
              <div className="relative">
                <div className="w-full h-full rounded-lg bg-card examcard overflow-hidden">
                  {formData.profile_picture ? (
                    <img
                      src={formData.profile_picture}
                      alt="תמונת פרופיל"
                      className="w-full h-full object-cover rounded-lg"
                    />
                  ) : (
                    <div className="w-44 h-44 items-center rounded-lg content-center">
                      <div className="flex flex-col items-center justify-center">
                        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-muted-foreground m-auto self-center justify-center">
                          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
                          <circle cx="12" cy="7" r="4"></circle>
                        </svg>
                        <div className="text-sm text-muted-foreground mt-2">תמונת הלקוח</div>
                      </div>
                    </div>
                  )}
                </div>
                {showEditableFields && (
                  <>
                    <label className="absolute bottom-0 end-0 w-6 h-6 bg-primary rounded-full cursor-pointer flex items-center justify-center">
                      <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-primary-foreground">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                        <polyline points="17,8 12,3 7,8"></polyline>
                        <line x1="12" y1="3" x2="12" y2="15"></line>
                      </svg>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            const reader = new FileReader();
                            reader.onload = (event) => {
                              const result = event.target?.result as string;
                              handleSelectChange(result, 'profile_picture');
                            };
                            reader.readAsDataURL(file);
                          }
                        }}
                      />
                    </label>
                    {formData.profile_picture && (
                      <button
                        type="button"
                        onClick={() => handleSelectChange('', 'profile_picture')}
                        className="absolute bottom-0 start-0 w-6 h-6 bg-destructive rounded-full cursor-pointer flex items-center justify-center hover:bg-destructive/90 transition-colors"
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-destructive-foreground">
                          <path d="M3 6h18"></path>
                          <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path>
                          <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>
                          <line x1="10" y1="11" x2="10" y2="17"></line>
                          <line x1="14" y1="11" x2="14" y2="17"></line>
                        </svg>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>

      </div>

    </form>
  )
} 

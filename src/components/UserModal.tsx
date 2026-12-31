import { askConfirm } from "@/lib/confirm-dialog";
import React, { useState, useEffect } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { User } from '@/lib/db/schema-interface'
import { createUser, updateUser } from '@/lib/db/users-db'
import { apiClient } from '@/lib/api-client'
import { CustomModal } from '@/components/ui/custom-modal'
import { ROLE_LEVELS, getRoleLabel, isRoleAtLeast } from '@/lib/role-levels'
import { ApiError, expectData } from '@/lib/api-error'
import { changedFields, saveChangedFields } from '@/lib/field-changes'
import { settingsFieldText, settingsSaveError } from '@/lib/settings-save'
import { useUnsavedChanges } from '@/hooks/shared/useUnsavedChanges'
import { UnsavedChangesDialog } from '@/components/unsaved-changes-dialog'
import { LoadError } from '@/components/LoadError'

const USER_FORM_FIELDS = ['full_name', 'username', 'email', 'phone', 'role_level', 'clinic_id', 'national_id', 'password'] as const
 

interface UserModalProps {
  isOpen: boolean
  onClose: () => void
  editingUser: User | null
  currentUser: User | null
  clinics?: Array<{ id: number; name: string }>
  companyId?: number
  defaultClinicId?: number
  onUserSaved: (user: User) => void
  onUserUpdated: (user: User) => void
  disableRoleChange?: boolean
}

export function UserModal({
  isOpen,
  onClose,
  editingUser,
  currentUser,
  clinics = [],
  companyId,
  defaultClinicId,
  onUserSaved,
  onUserUpdated,
  disableRoleChange = false
}: UserModalProps) {
  const { t } = useTranslation()
  const [userForm, setUserForm] = useState({
    full_name: '',
    username: '',
    email: '',
    phone: '',
    national_id: '',
    hasPassword: false,
    password: '',
    role_level: ROLE_LEVELS.worker as 1 | 2 | 3 | 4,
    clinic_id: ''
  })
  const [isSaving, setIsSaving] = useState(false)
  const [usernameError, setUsernameError] = useState('')
  const [emailError, setEmailError] = useState('')

  // The employee as stored when the form opened. The list the form is opened from may be older.
  const [record, setRecord] = useState<User & { national_id?: string | null }>()
  const [nationalIdLoaded, setNationalIdLoaded] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    setUserForm({
      full_name: '',
      username: '',
      email: '',
      phone: '',
      national_id: '',
      hasPassword: false,
      password: '',
      role_level: ROLE_LEVELS.worker,
      clinic_id: !editingUser && defaultClinicId ? String(defaultClinicId) : ''
    })
    setUsernameError('')
    setEmailError('')
    setRecord(undefined)
    setLoadFailed(false)
    setNationalIdLoaded(false)
    if (!isOpen || !editingUser?.id) return
    const id = editingUser.id
    let active = true
    void Promise.all([apiClient.getUser(id), apiClient.getNationalIds([id])]).then(([user, ids]) => {
      if (!active) return
      const stored = expectData(user)
      const nationalIdKnown = !ids.error && !!ids.data && String(id) in ids.data
      const national_id = (nationalIdKnown && ids.data![String(id)]) || ''
      setUserForm({
        full_name: stored.full_name || '',
        username: stored.username,
        email: stored.email || '',
        phone: stored.phone || '',
        national_id,
        hasPassword: !!stored.has_password,
        password: '',
        role_level: (stored.role_level as 1 | 2 | 3 | 4) || ROLE_LEVELS.worker,
        clinic_id: stored.clinic_id?.toString() || ''
      })
      setNationalIdLoaded(nationalIdKnown)
      setRecord({ ...stored, national_id })
    }).catch(() => { if (active) setLoadFailed(true) })
    return () => { active = false }
  }, [editingUser, defaultClinicId, isOpen, attempt])

  const handleUserFormChange = async (field: string, value: any) => {
    // Show warning when user is changing their own role
    if (field === 'role_level' && editingUser && currentUser && editingUser.id === currentUser.id) {
      const confirmed = await askConfirm({ title: t('confirmDialog.ownRole.title'), description: t('confirmDialog.ownRole.description'), confirmText: t('confirmDialog.ownRole.confirm') })
      if (!confirmed) {
        return // Don't change the role
      }
    }
    
    setUserForm(prev => ({ ...prev, [field]: value }))
    if (field === 'username') {
      setUsernameError('')
    }
    if (field === 'email') {
      setEmailError('')
    }
  }

  // A password is never returned: typing one sets it, switching it off removes the stored one.
  const base = {
    ...(record ?? { role_level: ROLE_LEVELS.worker, clinic_id: defaultClinicId }),
    password: record?.has_password && !userForm.hasPassword ? 'set' : null,
  }
  const draft = {
    full_name: userForm.full_name.trim(),
    username: userForm.username.trim(),
    email: userForm.email.trim(),
    phone: userForm.phone.trim(),
    role_level: userForm.role_level,
    clinic_id: userForm.clinic_id && userForm.clinic_id !== 'global' ? parseInt(userForm.clinic_id) : null,
    national_id: userForm.national_id.trim(),
    password: userForm.hasPassword ? userForm.password.trim() : null,
  }
  const ready = isOpen && (!editingUser || record?.id === editingUser.id)
  const dirty = ready && changedFields(base, draft, USER_FORM_FIELDS) !== null
  const guard = useUnsavedChanges({
    // Only whether something changed: staff details stay out of the assistant's page context.
    getSerializedState: () => String(dirty), isEditing: dirty, isNewMode: false, enabled: isOpen,
  })
  useEffect(() => guard.setBaseline(), [])
  const close = () => guard.handleNavigationAttempt(onClose)

  const handleUserSave = async () => {
    setIsSaving(true)
    try {
      if (!draft.username) {
        setUsernameError(t('settingsSave.requiredField'))
        toast.error(`${t('saveStatus.required')} ${t('settingsSave.fields.user.username')}`)
        setIsSaving(false)
        return
      }
      if (userForm.national_id.trim() && !/^\d{1,9}$/.test(userForm.national_id.trim())) {
        toast.error(t('attendanceNationalIdInvalid'))
        setIsSaving(false)
        return
      }
      if (!draft.full_name) {
        toast.error(`${t('saveStatus.required')} ${t('settingsSave.fields.user.full_name')}`)
        setIsSaving(false)
        return
      }

      if (editingUser) {
        if (!record) return
        const text = settingsFieldText(t)
        const updatedUser = await saveChangedFields({
          base, draft, fields: USER_FORM_FIELDS,
          send: changes => updateUser({ ...changes, id: record.id! }),
          label: field => text.label(`user.${field}`),
          format: (field, value) => field === 'role_level' ? getRoleLabel(value as number)
            : field === 'clinic_id' ? clinics.find(clinic => clinic.id === value)?.name ?? String(value)
            : text.format(`user.${field}`, value),
        })
        if (updatedUser) onUserUpdated(updatedUser)
        toast.success(t('settingsSave.userUpdated'))
        onClose()
      } else {
        const newUserData = {
          ...draft,
          national_id: draft.national_id || null,
          email: draft.email || undefined,
          phone: draft.phone || undefined,
          password: userForm.hasPassword ? draft.password || undefined : null,
          clinic_id: draft.clinic_id ?? undefined,
          company_id: companyId || currentUser?.company_id || undefined,
          is_active: true
        }
        const newUser = await createUser(newUserData)
        if (newUser) {
          onUserSaved(newUser)
          toast.success(t('settingsSave.userCreated'))
          onClose()
        } else {
          toast.error(t('saveStatus.error'))
        }
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : ''
      
      // Check if it's a username already exists error
      if (errorMessage.includes('Username already exists') || errorMessage.includes('already exists')) {
        setUsernameError(t('settingsSave.usernameInUse'))
      } else if (errorMessage.includes('Email already exists') || errorMessage.includes('EMAIL_ALREADY_REGISTERED')) {
        setEmailError(t('settingsSave.emailInUse'))
      } else if (!editingUser && error instanceof ApiError && error.outcomeUnknown) {
        toast.error(t('settingsSave.checkList'))
      } else {
        const key = settingsSaveError(error)
        toast.error(t(key), key === 'saveStatus.error' ? { description: errorMessage } : undefined)
      }
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <CustomModal
      isOpen={isOpen}
      onClose={close}
      title={editingUser ? 'ערוך משתמש' : 'הוסף משתמש חדש'}
      className="max-w-lg"
    >
      {editingUser && loadFailed ? <LoadError onRetry={() => setAttempt(current => current + 1)} /> : !ready ? (
        <div className="flex justify-center py-16"><Loader2 className="size-5 animate-spin" aria-label={t('loading')} /></div>
      ) : <div className="space-y-4" dir="rtl">
        <div className="grid grid-cols-1 gap-4">
          <div className="space-y-2">
            <Label htmlFor="full_name" className="text-right block">שם מלא *</Label>
            <Input
              id="full_name"
              value={userForm.full_name}
              onChange={(e) => handleUserFormChange('full_name', e.target.value)}
              placeholder="הזן שם מלא"
              className="text-right"
              dir="rtl"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="username" className="text-right block">שם משתמש *</Label>
            {usernameError && (
              <div className="text-sm text-destructive bg-destructive/10 border border-destructive/30 rounded-md px-3 py-2 text-right">
                {usernameError}
              </div>
            )}
            <Input
              id="username"
              value={userForm.username}
              onChange={(e) => handleUserFormChange('username', e.target.value)}
              placeholder="הזן שם משתמש"
              className={`text-right ${usernameError ? 'border-destructive focus-visible:ring-destructive' : ''}`}
              dir="rtl"
            />
          </div>
          
          <div className="space-y-2">
            <Label htmlFor="email" className="text-right block">אימייל</Label>
            {emailError && (
              <div className="text-sm text-destructive bg-destructive/10 border border-destructive/30 rounded-md px-3 py-2 text-right">
                {emailError}
              </div>
            )}
            <Input
              id="email"
              type="email"
              value={userForm.email}
              onChange={(e) => handleUserFormChange('email', e.target.value)}
              placeholder="example@email.com"
              className={`text-right ${emailError ? 'border-destructive focus-visible:ring-destructive' : ''}`}
              dir="rtl"
              disabled={editingUser?.auth_provider === 'google'}
            />
            {editingUser?.auth_provider === 'google' && (
              <p className="text-xs text-muted-foreground text-right mt-1">
                לא ניתן לשנות אימייל למשתמש המחובר דרך Google
              </p>
            )}
          </div>
          
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="role_level" className="text-right block">תפקיד *</Label>
              {isRoleAtLeast(currentUser?.role_level, ROLE_LEVELS.manager) && !disableRoleChange ? (
                <Select
                  value={String(userForm.role_level)}
                  onValueChange={(value) => handleUserFormChange('role_level', parseInt(value, 10) as 1 | 2 | 3 | 4)}
                  dir="rtl"
                >
                  <SelectTrigger className="text-right" dir="rtl">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {isRoleAtLeast(currentUser?.role_level, ROLE_LEVELS.ceo) && (
                      <SelectItem value={String(ROLE_LEVELS.ceo)}>מנכ"ל החברה</SelectItem>
                    )}
                    <SelectItem value={String(ROLE_LEVELS.manager)}>מנהל מרפאה</SelectItem>
                    <SelectItem value={String(ROLE_LEVELS.worker)}>עובד מרפאה</SelectItem>
                    <SelectItem value={String(ROLE_LEVELS.viewer)}>צופה מרפאה</SelectItem>
                  </SelectContent>
                </Select>
              ) : (
                <div className="px-3 py-2 bg-muted rounded-md text-right">
                  {getRoleLabel(userForm.role_level)}
                  {disableRoleChange && (
                    <span className="text-xs text-muted-foreground mr-2">(מנכ"ל יחיד)</span>
                  )}
                  {!disableRoleChange && !isRoleAtLeast(currentUser?.role_level, ROLE_LEVELS.manager) && (
                    <span className="text-xs text-muted-foreground mr-2">(לא ניתן לשינוי)</span>
                  )}
                </div>
              )}
            </div>
            
            <div className="space-y-2">
              <Label htmlFor="phone" className="text-right block">טלפון</Label>
              <Input
                id="phone"
                value={userForm.phone}
                onChange={(e) => handleUserFormChange('phone', e.target.value)}
                placeholder="050-1234567"
                className="text-right"
                dir="rtl"
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="national_id" className="text-start block">{t("attendanceReportNationalId")}</Label>
            <Input
              disabled={Boolean(editingUser && !nationalIdLoaded)}
              id="national_id"
              value={userForm.national_id}
              onChange={(e) => handleUserFormChange('national_id', e.target.value)}
              inputMode="numeric"
              maxLength={9}
              className="text-right"
              dir="ltr"
            />
          </div>

          {clinics.length > 0 && userForm.role_level !== ROLE_LEVELS.ceo && (
            <div className="space-y-2">
              <Label htmlFor="clinic" className="text-right block">מרפאה</Label>
              <Select
                value={userForm.clinic_id}
                onValueChange={(value) => handleUserFormChange('clinic_id', value)}
                dir="rtl"
              >
                <SelectTrigger className="text-right" dir="rtl">
                  <SelectValue placeholder="בחר מרפאה (אופציונלי)" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="global">גלובלי</SelectItem>
                  {clinics.map((clinic) => (
                    <SelectItem key={clinic.id} value={clinic.id.toString()}>
                      {clinic.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-1">
            <Label htmlFor="hasPassword" className="font-medium">הגדר סיסמה</Label>
            <div className="flex items-center justify-between rounded-lg">
              <div className="text-right">
                <p className="text-sm text-muted-foreground">אם לא תוגדר סיסמה, המשתמש יוכל להתחבר ללא סיסמה</p>
              </div>
              <Switch
                dir="ltr"
                className=""
                id="hasPassword"
                checked={userForm.hasPassword}
                onCheckedChange={(checked) => handleUserFormChange('hasPassword', checked)}
              />
            </div>
          </div>
          
          {userForm.hasPassword && (
            <div className="space-y-2">
              <Label htmlFor="password" className="text-right block">סיסמה</Label>
              <Input
                id="password"
                type="password"
                value={userForm.password}
                onChange={(e) => handleUserFormChange('password', e.target.value)}
                placeholder="הזן סיסמה"
                className="text-right"
                dir="rtl"
              />
            </div>
          )}
        </div>
        
        <div className="flex justify-start gap-2 pt-4">
          <Button onClick={handleUserSave} disabled={isSaving}>
            {isSaving ? (
              <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin ml-2" />
            ) : null}
            {editingUser ? 'עדכן משתמש' : 'צור משתמש'}
          </Button>
          <Button variant="outline" onClick={close} disabled={isSaving}>
            ביטול
          </Button>
        </div>
      </div>}
      <UnsavedChangesDialog
        open={guard.showUnsavedDialog}
        onConfirm={guard.handleUnsavedConfirm}
        onCancel={guard.handleUnsavedCancel}
      />
    </CustomModal>
  )
}

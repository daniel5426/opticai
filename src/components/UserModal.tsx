import React, { useState, useEffect } from 'react'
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

  useEffect(() => {
    if (editingUser) {
      setUserForm({
        full_name: editingUser.full_name || '',
        username: editingUser.username,
        email: editingUser.email || '',
        phone: editingUser.phone || '',
        national_id: '',
        hasPassword: !!editingUser.has_password,
        password: '',
        role_level: (editingUser.role_level as 1 | 2 | 3 | 4) || ROLE_LEVELS.worker,
        clinic_id: editingUser.clinic_id?.toString() || ''
      })
    } else {
      setUserForm({
        full_name: '',
        username: '',
        email: '',
        phone: '',
        national_id: '',
        hasPassword: false,
        password: '',
        role_level: ROLE_LEVELS.worker,
        clinic_id: defaultClinicId ? String(defaultClinicId) : ''
      })
    }
    setUsernameError('')
    setEmailError('')
  }, [editingUser, defaultClinicId, isOpen])

  const handleUserFormChange = async (field: string, value: any) => {
    // Show warning when user is changing their own role
    if (field === 'role_level' && editingUser && currentUser && editingUser.id === currentUser.id) {
      const confirmed = window.confirm(
        'אתה עומד לשנות את התפקיד שלך. פעולה זו עלולה להגביל את הגישה שלך למערכת. האם אתה בטוח?'
      )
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

  const [loadedIdFor, setLoadedIdFor] = useState<number>()
  const [savedNationalId, setSavedNationalId] = useState('')
  useEffect(() => {
    setLoadedIdFor(undefined)
    if (!isOpen || !editingUser?.id) return
    const id = editingUser.id
    let active = true
    void apiClient.getNationalIds([id]).then(({ data, error }) => {
      if (!active || error || !data || !(String(id) in data)) return
      const value = data[String(id)] || ''
      setUserForm(previous => ({ ...previous, national_id: value }))
      setSavedNationalId(value)
      setLoadedIdFor(id)
    })
    return () => { active = false }
  }, [isOpen, editingUser, defaultClinicId])

  const handleUserSave = async () => {
    setIsSaving(true)
    try {
      if (!userForm.username.trim()) {
        toast.error('שם המשתמש הוא שדה חובה')
        setIsSaving(false)
        return
      }
      if (userForm.national_id.trim() && !/^\d{1,9}$/.test(userForm.national_id.trim())) {
        toast.error(t('attendanceNationalIdInvalid'))
        setIsSaving(false)
        return
      }
      if (!userForm.full_name.trim()) {
        toast.error('שם מלא הוא שדה חובה')
        setIsSaving(false)
        return
      }

      const userData = {
        ...((!editingUser || (loadedIdFor === editingUser.id && userForm.national_id !== savedNationalId))
          ? { national_id: userForm.national_id.trim() || null } : {}),
        full_name: userForm.full_name.trim(),
        username: userForm.username.trim(),
        email: userForm.email.trim() || undefined,
        phone: userForm.phone.trim() || undefined,
        password: userForm.hasPassword ? (userForm.password.trim() || undefined) : null,
        role_level: userForm.role_level,
        clinic_id: userForm.clinic_id && userForm.clinic_id !== 'global' ? parseInt(userForm.clinic_id) : undefined,
        company_id: companyId || currentUser?.company_id || undefined,
        is_active: true
      }

      if (editingUser) {
        const updatedUser = await updateUser({ ...userData, id: editingUser.id })
        if (updatedUser) {
          onUserUpdated(updatedUser)
          toast.success('המשתמש עודכן בהצלחה')
          onClose()
        } else {
          toast.error('שגיאה בעדכון המשתמש')
        }
      } else {
        const newUser = await createUser(userData)
        if (newUser) {
          onUserSaved(newUser)
          toast.success('המשתמש נוצר בהצלחה')
          onClose()
        } else {
          toast.error('שגיאה ביצירת המשתמש')
        }
      }
    } catch (error) {
      console.error('Error saving user:', error)
      const errorMessage = error instanceof Error ? error.message : 'שגיאה בשמירת המשתמש'
      
      // Check if it's a username already exists error
      if (errorMessage.includes('Username already exists') || errorMessage.includes('already exists')) {
        setUsernameError('שם המשתמש כבר קיים במערכת')
      } else if (errorMessage.includes('Email already exists') || errorMessage.includes('EMAIL_ALREADY_REGISTERED')) {
        setEmailError('האימייל הזה כבר נמצא בשימוש במערכת')
      } else {
        toast.error(errorMessage)
      }
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <CustomModal
      isOpen={isOpen}
      onClose={onClose}
      title={editingUser ? 'ערוך משתמש' : 'הוסף משתמש חדש'}
      className="max-w-lg"
    >
      <div className="space-y-4" dir="rtl">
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
              disabled={Boolean(editingUser && loadedIdFor !== editingUser.id)}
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
          <Button variant="outline" onClick={onClose} disabled={isSaving}>
            ביטול
          </Button>
        </div>
      </div>
    </CustomModal>
  )
}

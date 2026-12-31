import { askConfirm } from "@/lib/confirm-dialog";
import { useSearch } from "@tanstack/react-router";
import { messagingTopupIdFromSearch } from "@/lib/messaging-topup-return";
import { GoogleCalendarIntegration } from "@/components/settings/GoogleCalendarIntegration";
import { campaignsEnabled } from "@/lib/feature-flags";
import { useClientMessagesEnabled } from "@/lib/client-messages";
import { MessagingTab } from "@/components/settings/MessagingTab";
import React, { useState, useEffect } from "react"
import { SiteHeader } from "@/components/site-header"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { toast } from "sonner"
import { User, Company } from "@/lib/db/schema-interface"
import { getUsersByCompanyId, deleteUser } from "@/lib/db/users-db"
import { expectData } from "@/lib/api-error"
import { LoadError } from "@/components/LoadError"
import { useSettingsForm } from "@/components/settings/useSettingsForm"
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog"
import { cacheCompanyThemeColors, applyCompanyThemeColors } from "@/helpers/theme_helpers"
import { Badge } from "@/components/ui/badge"
import { IconPlus, IconEdit, IconTrash, IconCalendar, IconBrandGoogle, IconCamera, IconX } from "@tabler/icons-react"
import { useUser } from "@/contexts/UserContext"
import { UserModal } from "@/components/UserModal"
import { apiClient } from "@/lib/api-client"
import { ImageInput } from "@/components/ui/image-input"
import { ColorInput } from "@/components/ui/color-input"
import { AboutTab } from "@/components/settings/AboutTab"
import { WhatsAppTab } from "@/components/settings/WhatsAppTab"
import { SubscriptionTab } from "@/components/settings/SubscriptionTab"
import { ROLE_LEVELS, getRoleBadgeVariant, getRoleLabel, isRoleAtLeast } from "@/lib/role-levels"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useTranslation } from "react-i18next"
import { useAppLocale } from "@/localization/use-app-locale"

const CONTROL_CENTER_FORM_FIELDS = [
  "company.name",
  "company.owner_full_name",
  "company.contact_email",
  "company.contact_phone",
  "company.address",
  "company.logo_path",
  "company.primary_theme_color",
  "company.secondary_theme_color",
  "company.default_currency",
  "user.full_name",
  "user.email",
  "user.phone",
  "user.profile_picture",
  "user.primary_theme_color",
  "user.secondary_theme_color",
]

/** The company chosen for the control center; its stored copy only says which one to load. */
async function openCompanyId(clinicId?: number | null): Promise<number | undefined> {
  try {
    const stored = JSON.parse(localStorage.getItem('controlCenterCompany') || 'null')
    if (stored?.id) return stored.id
  } catch {}
  if (clinicId) return expectData(await apiClient.getClinic(clinicId)).company_id
  return expectData(await apiClient.getCompanies())[0]?.id
}

export default function ControlCenterSettingsPage() {
  const { messaging_topup } = useSearch({ from: "/control-center/settings" });
  const returnedTopupId = messagingTopupIdFromSearch(messaging_topup);
  const messagesEnabled = useClientMessagesEnabled();
  const messagingAvailable = campaignsEnabled || messagesEnabled;
  const [section, setSection] = useState(campaignsEnabled && returnedTopupId ? "messaging" : "company-profile");
  useEffect(() => {
    if (messagingAvailable && returnedTopupId) setSection("messaging");
  }, [messagingAvailable, returnedTopupId]);
  const { t } = useTranslation()
  const { direction } = useAppLocale()
  const { currentUser, setCurrentUser } = useUser()
  const [saveSuccess, setSaveSuccess] = useState(false)
  
  const [users, setUsers] = useState<User[]>([])
  const [usersLoading, setUsersLoading] = useState(false)
  const [usersFailed, setUsersFailed] = useState(false)
  const [showUserModal, setShowUserModal] = useState(false)
  const [editingUser, setEditingUser] = useState<User | null>(null)
  const [profileColorUpdateTimeout, setProfileColorUpdateTimeout] = useState<NodeJS.Timeout | null>(null)

  const form = useSettingsForm(
    currentUser?.id ? String(currentUser.id) : null,
    async () => {
      const companyId = await openCompanyId(currentUser!.clinic_id)
      if (!companyId) throw new Error('No company to open')
      const [company, user] = await Promise.all([
        apiClient.getCompany(companyId).then(expectData),
        apiClient.getUser(currentUser!.id!).then(expectData),
      ])
      localStorage.setItem('controlCenterCompany', JSON.stringify(company))
      return { company, user }
    },
    CONTROL_CENTER_FORM_FIELDS,
  )
  const { saving } = form
  const companyId = form.records?.company?.id as number | undefined

  const loadUsers = async () => {
    if (!companyId) return
    try {
      setUsersLoading(true)
      setUsersFailed(false)
      setUsers(await getUsersByCompanyId(companyId))
    } catch (error) {
      console.error('Error loading users:', error)
      setUsersFailed(true)
    } finally {
      setUsersLoading(false)
    }
  }
  useEffect(() => {
    void loadUsers()
  }, [companyId])

  const handleCompanyChange = (field: string, value: string) => form.change('company', field, value)

  // Note: primary_theme_color is now only used for appointment coloring, not for app theme
  // App theme colors come from company settings
  const handlePersonalProfileChange = (field: keyof User, value: string) => form.change('user', field, value)

  const handleSave = async () => {
    setSaveSuccess(false)
    const saved = await form.save()
    if (!saved) return
    if (saved.company) {
      const company = saved.company as Company
      localStorage.setItem('controlCenterCompany', JSON.stringify(company))
      // Cache and apply new company theme colors
      cacheCompanyThemeColors(company)
      applyCompanyThemeColors(company)
      try { window.dispatchEvent(new CustomEvent('companyUpdated', { detail: company })) } catch {}
    }
    if (saved.user) {
      const updatedUser = saved.user as User
      await setCurrentUser(updatedUser, true) // Skip navigation when just updating profile
      localStorage.setItem('currentUser', JSON.stringify(updatedUser))
      // Reflect change in users list immediately
      setUsers(prev => prev.map(u => u.id === updatedUser.id ? updatedUser : u))
    }
    setSaveSuccess(true)
    setTimeout(() => {
      setSaveSuccess(false)
    }, 2000)
    toast.success(t('settingsSave.saved'))
  }

  // Image uploads are handled via ImageInput component

  const openCreateUserModal = () => {
    setEditingUser(null)
    setShowUserModal(true)
  }

  const openEditUserModal = (user: User) => {
    if (!isRoleAtLeast(currentUser?.role_level, ROLE_LEVELS.ceo) && user.id !== currentUser?.id) {
      toast.error('אין לך הרשאה לערוך משתמש זה')
      return
    }
    
    setEditingUser(user)
    setShowUserModal(true)
  }

  const handleUserDelete = async (userId: number) => {
    if (!isRoleAtLeast(currentUser?.role_level, ROLE_LEVELS.ceo)) {
      toast.error('אין לך הרשאה למחוק משתמשים')
      return
    }
    
    if (userId === currentUser?.id) {
      toast.error('לא ניתן למחוק את המשתמש הנוכחי')
      return
    }
    
    if (await askConfirm({ title: t('confirmDialog.deleteUser.title'), description: t('confirmDialog.deleteUser.description'), confirmText: t('confirmDialog.deleteUser.confirm') })) {
      try {
        const success = await deleteUser(userId)
        if (success) {
          setUsers(prev => prev.filter(u => u.id !== userId))
          toast.success('המשתמש נמחק בהצלחה')
        } else {
          toast.error('שגיאה במחיקת המשתמש')
        }
      } catch (error) {
        console.error('Error deleting user:', error)
        toast.error('שגיאה במחיקת המשתמש')
      }
    }
  }

  if (form.loadFailed) {
    return (
      <>
        <SiteHeader title="הגדרות מרכז הבקרה" />
        <LoadError className="h-full" onRetry={form.retry} />
      </>
    )
  }

  if (!form.records) {
    return (
      <>
        <SiteHeader title="הגדרות מרכז הבקרה" />
        <div className="flex flex-col items-center justify-center h-full" dir="rtl">
          <div className="text-lg">טוען הגדרות...</div>
        </div>
      </>
    )
  }
  const localCompany = form.records.company as Partial<Company>
  const personalProfile = form.records.user as Partial<User>
  const fieldError = (field: string) => form.errors[field] && (
    <p className="text-destructive text-start text-xs">{form.errors[field]}</p>
  )

  return (
    <>
      <SiteHeader title="הגדרות מרכז הבקרה" />
      <div className="h-[calc(100vh-4rem)] flex flex-col" dir="rtl">
        <div className="shrink-0 bg-transparent pt-5 pb-2">
          <div className="max-w-4xl mx-auto flex justify-between items-start">
            <div className="text-right space-y-2">
              <h1 className="text-2xl font-bold">הגדרות מרכז הבקרה</h1>
              <p className="text-muted-foreground">נהל את פרטי החברה והגדרות המערכת</p>
            </div>
            <div className="flex items-center gap-3 pt-6 pl-1">
              <Button 
                onClick={handleSave} 
                disabled={saving}
                size="lg"
                className="px-8 shadow-md w-[140px] h-10 relative"
              >
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className={`transition-opacity duration-150 ${saving ? 'opacity-0' : 'opacity-100'}`}>
                    <span>שמור הכל</span>
                  </div>
                  <div className={`absolute transition-opacity duration-150 ${saving ? 'opacity-100' : 'opacity-0'}`}>
                    <div className="w-5 h-5 border-2 border-current border-t-transparent rounded-full animate-spin"></div>
                  </div>
                </div>
              </Button>
              
              {saveSuccess && (
                <div className="flex items-center text-green-600 animate-fade-in">
                  <svg 
                    className="w-5 h-5" 
                    fill="none" 
                    stroke="currentColor" 
                    viewBox="0 0 24 24"
                  >
                    <path 
                      strokeLinecap="round" 
                      strokeLinejoin="round" 
                      strokeWidth={2} 
                      d="M5 13l4 4L19 7" 
                    />
                  </svg>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-hidden">
          <div className="max-w-[950px] mx-auto h-full">
            <Tabs value={section} onValueChange={setSection} className="h-full flex" orientation="vertical">
              <div className="flex h-full gap-6 p-6">
                <div className="flex-1 overflow-y-auto pr-2 pb-8" style={{scrollbarWidth: 'none'}}>
                  
                  <TabsContent value="company-profile" className="space-y-6 mt-0">
                    <Card className="shadow-md border-none" dir={direction}>
                      <CardHeader>
                        <CardTitle className="text-start">{t("currencySettings")}</CardTitle>
                        <p className="text-sm text-muted-foreground text-start">
                          {t("currencySettingsDescription")}
                        </p>
                      </CardHeader>
                      <CardContent>
                        <div className="max-w-sm space-y-2">
                          <Label htmlFor="company-default-currency" className="text-start block">
                            {t("defaultCurrency")}
                          </Label>
                          <Select
                            dir={direction}
                            value={localCompany.default_currency || "ILS"}
                            onValueChange={(value) => handleCompanyChange("default_currency", value)}
                          >
                            <SelectTrigger id="company-default-currency" className="text-start">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent align={direction === "rtl" ? "end" : "start"}>
                              <SelectItem value="ILS">{t("israeliShekel")}</SelectItem>
                              <SelectItem value="USD">{t("usDollar")}</SelectItem>
                              <SelectItem value="EUR">{t("euro")}</SelectItem>
                            </SelectContent>
                          </Select>
                          <p className="text-muted-foreground text-start text-xs">
                            {t("currencyChangeNotice")}
                          </p>
                        </div>
                      </CardContent>
                    </Card>
                    <Card className="shadow-md border-none">
                      <CardHeader>
                        <CardTitle className="text-right">פרטים בסיסיים</CardTitle>
                        <p className="text-sm text-muted-foreground text-right">מידע כללי על החברה והבעלים</p>
                      </CardHeader>
                      <CardContent>
                        <div className="grid grid-cols-3 gap-6 items-center">
                          <div className="flex items-center justify-center">
                            <div className="flex flex-col items-center space-y-2">
                              <ImageInput
                                value={localCompany.logo_path || ''}
                                onChange={(val) => handleCompanyChange('logo_path', val)}
                                onRemove={() => handleCompanyChange('logo_path', '')}
                                size={112}
                                shape="circle"
                                fit="contain"
                                alt="לוגו החברה"
                              />
                              <Label className="text-sm text-center">לוגו החברה</Label>
                            </div>
                          </div>
                          <div className="space-y-4 col-span-2">
                            <div className="space-y-2">
                              <Label htmlFor="company_name" className="text-right block text-sm">שם החברה</Label>
                              <Input
                                id="company_name"
                                value={localCompany.name || ''}
                                onChange={(e) => handleCompanyChange('name', e.target.value)}
                                placeholder="הזן שם החברה"
                                className="text-right h-9"
                                dir="rtl"
                                aria-invalid={Boolean(form.errors['company.name'])}
                              />
                              {fieldError('company.name')}
                            </div>
                            <div className="space-y-2">
                              <Label htmlFor="owner_full_name" className="text-right block text-sm">שם הבעלים</Label>
                              <Input
                                id="owner_full_name"
                                value={localCompany.owner_full_name || ''}
                                onChange={(e) => handleCompanyChange('owner_full_name', e.target.value)}
                                placeholder="הזן שם הבעלים"
                                className="text-right h-9"
                                dir="rtl"
                                aria-invalid={Boolean(form.errors['company.owner_full_name'])}
                              />
                              {fieldError('company.owner_full_name')}
                            </div>
                          </div>
                        </div>
                      </CardContent>
                    </Card>

                    <Card className="shadow-md border-none">
                      <CardHeader>
                        <CardTitle className="text-right">פרטי קשר וכתובת</CardTitle>
                        <p className="text-sm text-muted-foreground text-right">דרכי יצירת קשר ומיקום החברה</p>
                      </CardHeader>
                      <CardContent>
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                          <div className="space-y-4">
                            <h3 className="text-sm font-medium text-right text-muted-foreground">פרטי קשר</h3>
                            <div className="space-y-3">
                              <div className="space-y-2">
                                <Label htmlFor="contact_email" className="text-right block text-sm">אימייל</Label>
                                <Input
                                  id="contact_email"
                                  type="email"
                                  value={localCompany.contact_email || ''}
                                  onChange={(e) => handleCompanyChange('contact_email', e.target.value)}
                                  placeholder="company@example.com"
                                  className="text-right h-9"
                                  dir="rtl"
                                />
                              </div>
                              <div className="space-y-2">
                                <Label htmlFor="contact_phone" className="text-right block text-sm">טלפון</Label>
                                <Input
                                  id="contact_phone"
                                  value={localCompany.contact_phone || ''}
                                  onChange={(e) => handleCompanyChange('contact_phone', e.target.value)}
                                  placeholder="050-1234567"
                                  className="text-right h-9"
                                  dir="rtl"
                                />
                              </div>
                            </div>
                          </div>

                          <div className="space-y-4">
                            <h3 className="text-sm font-medium text-right text-muted-foreground">כתובת</h3>
                            <div className="space-y-3">
                              <div className="space-y-2">
                                <Label htmlFor="address" className="text-right block text-sm">כתובת החברה</Label>
                                <Input
                                  id="address"
                                  value={localCompany.address || ''}
                                  onChange={(e) => handleCompanyChange('address', e.target.value)}
                                  placeholder="רחוב הרצל 123, תל אביב"
                                  className="text-right h-9"
                                  dir="rtl"
                                />
                              </div>
                            </div>
                          </div>
                        </div>
                      </CardContent>
                    </Card>

                    <Card className="shadow-md border-none">
                      <CardHeader>
                        <CardTitle className="text-right">צבעי המערכת</CardTitle>
                        <p className="text-sm text-muted-foreground text-right">התאם את צבעי המערכת עבור כל משתמשי החברה</p>
                      </CardHeader>
                      <CardContent>
                        <div className="space-y-6">
                          <div className="space-y-2">
                            <Label className="text-right block text-sm font-medium">צבע ראשי</Label>
                            <div className="flex items-center gap-4">
                              <ColorInput
                                value={localCompany.primary_theme_color || '#3f3f46'}
                                onChange={(e) => {
                                  handleCompanyChange('primary_theme_color', e.target.value);
                                  // Apply preview immediately
                                  if (profileColorUpdateTimeout) clearTimeout(profileColorUpdateTimeout);
                                  const timeout = setTimeout(() => {
                                    const root = document.documentElement;
                                    if (!root.classList.contains('dark')) {
                                      const r = parseInt(e.target.value.slice(1, 3), 16) / 255;
                                      const g = parseInt(e.target.value.slice(3, 5), 16) / 255;
                                      const b = parseInt(e.target.value.slice(5, 7), 16) / 255;
                                      const max = Math.max(r, g, b);
                                      const min = Math.min(r, g, b);
                                      let h = 0, s = 0;
                                      const l = (max + min) / 2;
                                      if (max !== min) {
                                        const d = max - min;
                                        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
                                        switch (max) {
                                          case r: h = (g - b) / d + (g < b ? 6 : 0); break;
                                          case g: h = (b - r) / d + 2; break;
                                          case b: h = (r - g) / d + 4; break;
                                        }
                                        h /= 6;
                                      }
                                      root.style.setProperty('--primary', `${Math.round(h * 360)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`);
                                    }
                                  }, 150);
                                  setProfileColorUpdateTimeout(timeout);
                                }}
                                fallbackColor="#3f3f46"
                              />
                              <div className="flex-1">
                                <Input
                                  value={localCompany.primary_theme_color || '#3f3f46'}
                                  onChange={(e) => {
                                    handleCompanyChange('primary_theme_color', e.target.value);
                                    // Apply preview immediately
                                    if (profileColorUpdateTimeout) clearTimeout(profileColorUpdateTimeout);
                                    const timeout = setTimeout(() => {
                                      const root = document.documentElement;
                                      if (!root.classList.contains('dark') && /^#[0-9A-F]{6}$/i.test(e.target.value)) {
                                        const r = parseInt(e.target.value.slice(1, 3), 16) / 255;
                                        const g = parseInt(e.target.value.slice(3, 5), 16) / 255;
                                        const b = parseInt(e.target.value.slice(5, 7), 16) / 255;
                                        const max = Math.max(r, g, b);
                                        const min = Math.min(r, g, b);
                                        let h = 0, s = 0;
                                        const l = (max + min) / 2;
                                        if (max !== min) {
                                          const d = max - min;
                                          s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
                                          switch (max) {
                                            case r: h = (g - b) / d + (g < b ? 6 : 0); break;
                                            case g: h = (b - r) / d + 2; break;
                                            case b: h = (r - g) / d + 4; break;
                                          }
                                          h /= 6;
                                        }
                                        root.style.setProperty('--primary', `${Math.round(h * 360)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`);
                                      }
                                    }, 150);
                                    setProfileColorUpdateTimeout(timeout);
                                  }}
                                  className="font-mono text-center shadow-sm h-9"
                                  dir="ltr"
                                />
                              </div>
                            </div>
                          </div>
                          
                          <div className="space-y-2">
                            <Label className="text-right block text-sm font-medium">צבע משני</Label>
                            <div className="flex items-center gap-4">
                              <ColorInput
                                value={localCompany.secondary_theme_color || '#f4f4f5'}
                                onChange={(e) => {
                                  handleCompanyChange('secondary_theme_color', e.target.value);
                                  // Apply preview immediately
                                  if (profileColorUpdateTimeout) clearTimeout(profileColorUpdateTimeout);
                                  const timeout = setTimeout(() => {
                                    const root = document.documentElement;
                                    if (!root.classList.contains('dark')) {
                                      const r = parseInt(e.target.value.slice(1, 3), 16) / 255;
                                      const g = parseInt(e.target.value.slice(3, 5), 16) / 255;
                                      const b = parseInt(e.target.value.slice(5, 7), 16) / 255;
                                      const max = Math.max(r, g, b);
                                      const min = Math.min(r, g, b);
                                      let h = 0, s = 0;
                                      const l = (max + min) / 2;
                                      if (max !== min) {
                                        const d = max - min;
                                        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
                                        switch (max) {
                                          case r: h = (g - b) / d + (g < b ? 6 : 0); break;
                                          case g: h = (b - r) / d + 2; break;
                                          case b: h = (r - g) / d + 4; break;
                                        }
                                        h /= 6;
                                      }
                                      root.style.setProperty('--secondary', `${Math.round(h * 360)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`);
                                    }
                                  }, 150);
                                  setProfileColorUpdateTimeout(timeout);
                                }}
                                fallbackColor="#f4f4f5"
                              />
                              <div className="flex-1">
                                <Input
                                  value={localCompany.secondary_theme_color || '#f4f4f5'}
                                  onChange={(e) => {
                                    handleCompanyChange('secondary_theme_color', e.target.value);
                                    // Apply preview immediately
                                    if (profileColorUpdateTimeout) clearTimeout(profileColorUpdateTimeout);
                                    const timeout = setTimeout(() => {
                                      const root = document.documentElement;
                                      if (!root.classList.contains('dark') && /^#[0-9A-F]{6}$/i.test(e.target.value)) {
                                        const r = parseInt(e.target.value.slice(1, 3), 16) / 255;
                                        const g = parseInt(e.target.value.slice(3, 5), 16) / 255;
                                        const b = parseInt(e.target.value.slice(5, 7), 16) / 255;
                                        const max = Math.max(r, g, b);
                                        const min = Math.min(r, g, b);
                                        let h = 0, s = 0;
                                        const l = (max + min) / 2;
                                        if (max !== min) {
                                          const d = max - min;
                                          s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
                                          switch (max) {
                                            case r: h = (g - b) / d + (g < b ? 6 : 0); break;
                                            case g: h = (b - r) / d + 2; break;
                                            case b: h = (r - g) / d + 4; break;
                                          }
                                          h /= 6;
                                        }
                                        root.style.setProperty('--secondary', `${Math.round(h * 360)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`);
                                      }
                                    }, 150);
                                    setProfileColorUpdateTimeout(timeout);
                                  }}
                                  className="font-mono text-center shadow-sm h-9"
                                  dir="ltr"
                                />
                              </div>
                            </div>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                    
                  </TabsContent>

                  <TabsContent value="personal-profile" className="space-y-6 mt-0">
                    <Card className="shadow-md border-none">
                      <CardHeader>
                        <CardTitle className="text-right">פרטים אישיים</CardTitle>
                        <p className="text-sm text-muted-foreground text-right">תמונת פרופיל ופרטי יצירת קשר</p>
                      </CardHeader>
                      <CardContent>
                        <div className="flex gap-8 items-start">
                          <div className="flex flex-col items-center space-y-3 min-w-[140px]">
                            <ImageInput
                              value={personalProfile.profile_picture || ''}
                              onChange={(val) => handlePersonalProfileChange('profile_picture', val)}
                              onRemove={() => handlePersonalProfileChange('profile_picture', '')}
                              size={96}
                              shape="circle"
                              alt="תמונת פרופיל"
                            />
                            <div className="text-center">
                              <Label className="text-sm font-medium">תמונת פרופיל</Label>
                            </div>
                          </div>
                          
                          <div className="flex-1 space-y-4">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                              <div className="space-y-2">
                                <Label htmlFor="personal_full_name" className="text-right block text-sm">שם מלא</Label>
                                <Input
                                  id="personal_full_name"
                                  value={personalProfile.full_name || ''}
                                  onChange={(e) => handlePersonalProfileChange('full_name', e.target.value)}
                                  placeholder="הזן שם מלא"
                                  className="text-right h-9"
                                  dir="rtl"
                                  aria-invalid={Boolean(form.errors['user.full_name'])}
                                />
                                {fieldError('user.full_name')}
                              </div>
                              <div className="space-y-2">
                                <Label htmlFor="personal_email" className="text-right block text-sm">אימייל</Label>
                                <Input
                                  id="personal_email"
                                  type="email"
                                  value={personalProfile.email || ''}
                                  onChange={(e) => handlePersonalProfileChange('email', e.target.value)}
                                  placeholder="example@email.com"
                                  className="text-right h-9"
                                  dir="rtl"
                                  aria-invalid={Boolean(form.errors['user.email'])}
                                />
                                {fieldError('user.email')}
                              </div>
                              <div className="space-y-2 md:col-span-2">
                                <Label htmlFor="personal_phone" className="text-right block text-sm">טלפון</Label>
                                <Input
                                  id="personal_phone"
                                  value={personalProfile.phone || ''}
                                  onChange={(e) => handlePersonalProfileChange('phone', e.target.value)}
                                  placeholder="050-1234567"
                                  className="text-right h-9"
                                  dir="rtl"
                                />
                              </div>
                            </div>
                          </div>
                        </div>
                      </CardContent>
                    </Card>

                    <Card className="shadow-md border-none">
                      <CardHeader>
                        <CardTitle className="text-right">צבע אישי</CardTitle>
                        <p className="text-sm text-muted-foreground text-right">צבע אישי לסימון התורים שלך ביומן</p>
                      </CardHeader>
                      <CardContent>
                        <div className="space-y-2">
                          <Label className="text-right block text-sm font-medium">צבע לתורים ביומן</Label>
                          <div className="flex items-center gap-4">
                            <ColorInput
                              value={personalProfile.primary_theme_color ?? '#3f3f46'}
                              onChange={(e) => handlePersonalProfileChange('primary_theme_color', e.target.value)}
                              fallbackColor="#3f3f46"
                            />
                            <div className="flex-1">
                              <Input
                                value={personalProfile.primary_theme_color ?? '#3f3f46'}
                                onChange={(e) => handlePersonalProfileChange('primary_theme_color', e.target.value)}
                                className="font-mono text-center shadow-sm h-9"
                                dir="ltr"
                              />
                            </div>
                          </div>
                          <p className="text-xs text-muted-foreground text-right mt-2">
                            הצבע הזה ישמש לסימון התורים שלך באפליקציה וביומן Google Calendar
                          </p>
                        </div>
                      </CardContent>
                    </Card>

                    <GoogleCalendarIntegration />
                  </TabsContent>

                  <TabsContent value="users" className="space-y-6 mt-0">
                    <Card className="shadow-md border-none">
                      <CardHeader>
                        <div className="flex justify-between">
                          <Button 
                            onClick={openCreateUserModal} 
                            size="icon"
                            className="mr-4 bg-default text-default-foreground hover:bg-accent/90"
                            title="הוסף משתמש חדש"
                          >
                            <IconPlus className="h-4 w-4" />
                          </Button>
                          <div></div>
                          <div className="text-right ">
                            <CardTitle className="text-right">ניהול משתמשים</CardTitle>
                            <p className="text-sm text-muted-foreground text-right">הוסף, ערוך ומחק משתמשים במערכת</p>
                          </div>
                        </div>
                      </CardHeader>
                      <CardContent>
                        {usersLoading ? (
                          <div className="flex justify-center py-8">
                            <div className="w-6 h-6 border-2 border-current border-t-transparent rounded-full animate-spin"></div>
                          </div>
                        ) : usersFailed ? (
                          <LoadError onRetry={loadUsers} />
                        ) : (
                          <div className="space-y-4">
                            {users.length === 0 ? (
                              <div className="text-center py-8 text-muted-foreground">
                                אין משתמשים במערכת
                              </div>
                            ) : (
                              users.map((user) => (
                                <div key={user.id} className={`flex items-center justify-between p-4 border rounded-lg ${
                                  user.id === currentUser?.id ? 'border-primary/50 border-2' : ''
                                }`}>
                                  <div className="flex items-center gap-2">
                                    {user.id !== currentUser?.id && (
                                      <Button 
                                        variant="outline" 
                                        size="icon"
                                        onClick={() => handleUserDelete(user.id!)}
                                        className="text-red-600 hover:text-red-700 h-8 w-8"
                                      >
                                        <IconTrash className="h-4 w-4" />
                                      </Button>
                                    )}
                                    <Button 
                                      variant="outline" 
                                      size="icon"
                                      onClick={() => openEditUserModal(user)}
                                      className="h-8 w-8"
                                    >
                                      <IconEdit className="h-4 w-4" />
                                    </Button>
                                  </div>
                                  <div className="text-right flex-1">
                                    <div className="flex items-center gap-2 justify-end">
                                      <Badge variant={getRoleBadgeVariant(user.role_level)}>
                                        {getRoleLabel(user.role_level)}
                                      </Badge>
                                      <h3 className="font-medium">{user.full_name || user.username}</h3>
                                    </div>
                                    <div className="text-sm text-muted-foreground mt-1">
                                      {user.email && <span>אימייל: {user.email}</span>}
                                      {user.email && user.phone && <span> • </span>}
                                      {user.phone && <span>טלפון: {user.phone}</span>}
                                      {!user.email && !user.phone && <span>אין פרטי יצירת קשר</span>}
                                    </div>
                                    <div className="text-xs text-muted-foreground mt-1">
                                      {user.has_password ? 'מוגן בסיסמה' : 'ללא סיסמה'}
                                    </div>
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  </TabsContent>

                  <TabsContent value="about" className="space-y-6 mt-0">
                    <AboutTab />
                  </TabsContent>

                  {messagingAvailable && <TabsContent value="messaging" className="space-y-6 mt-0"><MessagingTab company returnedTopupId={returnedTopupId} /></TabsContent>}
                  <TabsContent value="subscription" className="space-y-6 mt-0">
                    <SubscriptionTab />
                  </TabsContent>

                  <TabsContent value="whatsapp" className="space-y-6 mt-0">
                    <WhatsAppTab 
                      formData={localCompany}
                      onChange={handleCompanyChange}
                    />
                  </TabsContent>
                </div>

                <div className="shrink-0">
                  <TabsList className="flex flex-col h-fit w-48 p-1">
                    <TabsTrigger value="company-profile" className="w-full justify-end text-right">פרופיל החברה</TabsTrigger>
                    <TabsTrigger value="whatsapp" className="w-full justify-end text-right text-green-600 dark:text-green-500">הגדרות WhatsApp</TabsTrigger>
                    <TabsTrigger value="personal-profile" className="w-full justify-end text-right">פרופיל אישי</TabsTrigger>
                    {isRoleAtLeast(currentUser?.role_level, ROLE_LEVELS.ceo) && (
                      <TabsTrigger value="users" className="w-full justify-end text-right">ניהול משתמשים</TabsTrigger>
                    )}
                    {isRoleAtLeast(currentUser?.role_level, ROLE_LEVELS.ceo) && (
                      <TabsTrigger value="subscription" className="w-full justify-end text-right">תוכנית ומנוי</TabsTrigger>
                    )}
                    {messagingAvailable && <TabsTrigger value="messaging" className="w-full justify-start text-start">{t("campaign.usageTitle")}</TabsTrigger>}
                    <TabsTrigger value="about" className="w-full justify-end text-right">אודות האפליקציה</TabsTrigger>
                  </TabsList>
                </div>
              </div>
            </Tabs>
          </div>
        </div>
      </div>

      <UserModal
        isOpen={showUserModal}
        onClose={() => setShowUserModal(false)}
        editingUser={editingUser}
        currentUser={currentUser}
        companyId={companyId}
        onUserSaved={(newUser) => {
          setUsers(prev => [...prev, newUser])
        }}
        onUserUpdated={(updatedUser) => {
          setUsers(prev => prev.map(u => u.id === updatedUser.id ? updatedUser : u))
          if (updatedUser.id === currentUser?.id) form.adopt({ user: updatedUser })
        }}
      />
      <UnsavedChangesDialog
        open={form.guard.showUnsavedDialog && form.dirty}
        onConfirm={form.guard.handleUnsavedConfirm}
        onCancel={form.guard.handleUnsavedCancel}
      />
    </>
  )
} 

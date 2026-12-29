import { askConfirm } from "@/lib/confirm-dialog";
import React, { useState, useEffect, useRef } from 'react';
import { SiteHeader } from "@/components/site-header";
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { CustomModal } from '@/components/ui/custom-modal';
import { Switch } from '@/components/ui/switch';
import { useRouter } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useUser } from '@/contexts/UserContext';
import { 
  Building2, 
  Plus, 
  Edit3, 
  Trash2, 
  MapPin,
  Phone,
  Mail,
  User,
  Settings,
  Eye,
  EyeOff,
  Users,
  Calendar,
  CheckCircle,
  XCircle,
  Copy,
  BarChart3
} from 'lucide-react';
import { toast } from 'sonner';
import type { Company, Clinic } from '@/lib/db/schema-interface';
import { apiClient } from '@/lib/api-client';
import { Skeleton } from '@/components/ui/skeleton';
import { authService } from '@/lib/auth/AuthService';
import { useNavigationGuard } from '@/contexts/NavigationGuardContext';
import { ApiError, expectData } from '@/lib/api-error';
import { changedFields, saveChangedFields } from '@/lib/field-changes';
import { settingsFieldText, settingsSaveError } from '@/lib/settings-save';
import { useUnsavedChanges } from '@/hooks/shared/useUnsavedChanges';
import { UnsavedChangesDialog } from '@/components/unsaved-changes-dialog';
import { LoadError } from '@/components/LoadError';

const CLINIC_FORM_FIELDS = [
  'name', 'clinic_name', 'clinic_position', 'clinic_address', 'clinic_city', 'clinic_postal_code', 'clinic_directions',
  'clinic_website', 'manager_name', 'license_number', 'phone_number', 'email', 'entry_pin', 'remove_entry_pin',
] as const;

interface ClinicModalProps {
  isOpen: boolean;
  onClose: () => void;
  clinic?: Clinic;
  /** `stored` is the clinic as it was when the form opened; missing for a new clinic. */
  onSave: (data: Clinic, stored?: Clinic) => void;
  isSaving: boolean;
}

function ClinicModal({ isOpen, onClose, clinic, onSave, isSaving }: ClinicModalProps) {
  const { t } = useTranslation();
  const [name, setName] = useState(clinic?.name || '');
  const [clinicName, setClinicName] = useState(clinic?.clinic_name || '');
  const [clinicPosition, setClinicPosition] = useState(clinic?.clinic_position || '');
  const [clinicAddress, setClinicAddress] = useState(clinic?.clinic_address || '');
  const [clinicCity, setClinicCity] = useState(clinic?.clinic_city || '');
  const [clinicPostalCode, setClinicPostalCode] = useState(clinic?.clinic_postal_code || '');
  const [clinicDirections, setClinicDirections] = useState(clinic?.clinic_directions || '');
  const [clinicWebsite, setClinicWebsite] = useState(clinic?.clinic_website || '');
  const [managerName, setManagerName] = useState(clinic?.manager_name || '');
  const [licenseNumber, setLicenseNumber] = useState(clinic?.license_number || '');
  const [phoneNumber, setPhoneNumber] = useState(clinic?.phone_number || '');
  const [email, setEmail] = useState(clinic?.email || '');
  const [entryPin, setEntryPin] = useState('');
  const [removeEntryPin, setRemoveEntryPin] = useState(false);
  const [showEntryPin, setShowEntryPin] = useState(false);
  const [stored, setStored] = useState<Clinic>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [nameError, setNameError] = useState('');

  const handleConfirm = () => {
    if (isSaving) return;

    const cleanEntryPin = entryPin.trim();
    if (cleanEntryPin && cleanEntryPin.length < 4) {
      toast.error('יש להזין PIN למרפאה באורך 4 תווים לפחות');
      return;
    }

    if (!name.trim()) {
      setNameError(t('settingsSave.requiredField'));
      toast.error(`${t('saveStatus.required')} ${t('settingsSave.fields.clinic.name')}`);
      return;
    }
    onSave(formData as Clinic, stored);
  };

  const formData = {
      name,
      clinic_name: clinicName,
      clinic_position: clinicPosition,
      clinic_address: clinicAddress,
      clinic_city: clinicCity,
      clinic_postal_code: clinicPostalCode,
      clinic_directions: clinicDirections,
      clinic_website: clinicWebsite,
      manager_name: managerName,
      license_number: licenseNumber,
      phone_number: phoneNumber,
      email,
      entry_pin: entryPin.trim() || undefined,
      remove_entry_pin: removeEntryPin || undefined,
  };
  const ready = isOpen && (!clinic || stored?.id === clinic.id);
  const serialized = JSON.stringify(ready ? changedFields(stored ?? {}, formData, CLINIC_FORM_FIELDS)?.changes ?? null : null);
  const dirty = serialized !== 'null';
  const guard = useUnsavedChanges({ getSerializedState: () => serialized, isEditing: dirty, isNewMode: false, enabled: isOpen });
  // A form without changes always reads as `null`, so one baseline is enough.
  useEffect(() => guard.setBaseline(), []);
  const close = () => guard.handleNavigationAttempt(onClose);

  const reset = (clinic?: Clinic) => {
    setName(clinic?.name || '');
    setClinicName(clinic?.clinic_name || '');
    setClinicPosition(clinic?.clinic_position || '');
    setClinicAddress(clinic?.clinic_address || '');
    setClinicCity(clinic?.clinic_city || '');
    setClinicPostalCode(clinic?.clinic_postal_code || '');
    setClinicDirections(clinic?.clinic_directions || '');
    setClinicWebsite(clinic?.clinic_website || '');
    setManagerName(clinic?.manager_name || '');
    setLicenseNumber(clinic?.license_number || '');
    setPhoneNumber(clinic?.phone_number || '');
    setEmail(clinic?.email || '');
    setEntryPin('');
    setRemoveEntryPin(false);
    setShowEntryPin(false);
    setNameError('');
  };

  useEffect(() => {
    if (!isOpen) return;
    reset();
    setStored(undefined);
    setLoadFailed(false);
    if (!clinic?.id) return;
    let active = true;
    // The list this form is opened from may be older than the stored clinic.
    apiClient.getClinic(clinic.id).then(expectData).then(
      (current) => {
        if (!active) return;
        reset(current);
        setStored(current);
      },
      () => { if (active) setLoadFailed(true); },
    );
    return () => { active = false; };
  }, [isOpen, clinic, attempt]);

  return (
    <CustomModal 
      isOpen={isOpen} 
      onClose={() => !isSaving && close()} 
      title={clinic ? "עריכת מרפאה" : "מרפאה חדשה"} 
      onConfirm={ready ? handleConfirm : undefined} 
      confirmText="שמירה" 
      cancelText="ביטול"
      width="max-w-2xl"
      isLoading={isSaving}
    >
      {loadFailed ? <LoadError onRetry={() => setAttempt(current => current + 1)} /> : !ready ? (
        <div className="space-y-4" aria-busy="true">{Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-9 w-full" />)}</div>
      ) : <div className="space-y-6" dir="rtl">
        <div className="space-y-2">
          <Label htmlFor="name" className="text-sm font-medium">שם המרפאה להצגה</Label>
          <Input
            id="name"
            value={name}
            onChange={(e) => { setName(e.target.value); setNameError(''); }}
            placeholder="שם המרפאה כפי שמוצג באפליקציה"
            className="w-full"
            aria-invalid={Boolean(nameError)}
          />
          {nameError && <p className="text-destructive text-start text-xs">{nameError}</p>}
        </div>
        <div className="space-y-2">
          <Label htmlFor="clinic_name" className="text-sm font-medium">שם המרפאה למסמכים</Label>
          <Input
            id="clinic_name"
            value={clinicName}
            onChange={(e) => setClinicName(e.target.value)}
            placeholder="שם המרפאה כפי שיופיע במסמכים"
            className="w-full"
          />
        </div>

        <div className="rounded-lg border bg-muted/25 p-4">
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="space-y-1 text-right">
              <Label htmlFor="entry_pin" className="text-sm font-medium">
                {clinic?.has_entry_pin ? 'PIN חדש לכניסה למרפאה' : 'PIN לכניסה למרפאה'}
              </Label>
              <p className="text-xs text-muted-foreground">
                נדרש לאישור מכשירים ולכניסה ללא סיסמה למשתמשים שהוגדרו כך
              </p>
            </div>
            <div className="w-full md:w-[280px]">
              <div className="relative">
                <Input
                  id="entry_pin"
                  type={showEntryPin ? 'text' : 'password'}
                  value={entryPin}
                  onChange={(e) => {
                    setEntryPin(e.target.value);
                    if (e.target.value.trim()) setRemoveEntryPin(false);
                  }}
                  placeholder={clinic?.has_entry_pin ? 'השאר ריק כדי לא לשנות' : 'אופציונלי, לפחות 4 תווים'}
                  autoComplete="new-password"
                  maxLength={32}
                  className="h-10 pl-10 text-right"
                  dir="rtl"
                  disabled={removeEntryPin}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowEntryPin((value) => !value)}
                  className="absolute left-1 top-1 h-8 w-8 p-0"
                  aria-label={showEntryPin ? 'הסתר PIN' : 'הצג PIN'}
                >
                  {showEntryPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
              </div>
              {clinic?.has_entry_pin && (
                <Button
                  type="button"
                  variant={removeEntryPin ? 'destructive' : 'outline'}
                  size="sm"
                  className="mt-2 w-full"
                  onClick={() => {
                    setRemoveEntryPin((value) => !value);
                    setEntryPin('');
                  }}
                >
                  {removeEntryPin ? 'PIN יוסר בשמירה' : 'הסר PIN מהמרפאה'}
                </Button>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="manager_name" className="text-sm font-medium">שם המנהל</Label>
            <Input
              id="manager_name"
              value={managerName}
              onChange={(e) => setManagerName(e.target.value)}
              placeholder="שם המנהל"
              className="w-full"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="license_number" className="text-sm font-medium">מספר רישיון</Label>
            <Input
              id="license_number"
              value={licenseNumber}
              onChange={(e) => setLicenseNumber(e.target.value)}
              placeholder="OPT-12345"
              className="w-full"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="phone" className="text-sm font-medium">טלפון</Label>
            <Input
              id="phone"
              value={phoneNumber}
              onChange={(e) => setPhoneNumber(e.target.value)}
              placeholder="מספר טלפון"
              className="w-full"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="email" className="text-sm font-medium">אימייל</Label>
            <Input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="כתובת אימייל"
              className="w-full"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="clinic_city" className="text-sm font-medium">עיר</Label>
            <Input
              id="clinic_city"
              value={clinicCity}
              onChange={(e) => setClinicCity(e.target.value)}
              placeholder="עיר"
              className="w-full"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="clinic_address" className="text-sm font-medium">רחוב ומספר</Label>
            <Input
              id="clinic_address"
              value={clinicAddress}
              onChange={(e) => setClinicAddress(e.target.value)}
              placeholder="רחוב ומספר"
              className="w-full"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="clinic_postal_code" className="text-sm font-medium">מיקוד</Label>
            <Input
              id="clinic_postal_code"
              value={clinicPostalCode}
              onChange={(e) => setClinicPostalCode(e.target.value)}
              placeholder="מיקוד"
              className="w-full"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="clinic_position" className="text-sm font-medium">מיקום במבנה</Label>
            <Input
              id="clinic_position"
              value={clinicPosition}
              onChange={(e) => setClinicPosition(e.target.value)}
              placeholder="קומה/חדר"
              className="w-full"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="clinic_directions" className="text-sm font-medium">הוראות הגעה</Label>
            <Input
              id="clinic_directions"
              value={clinicDirections}
              onChange={(e) => setClinicDirections(e.target.value)}
              placeholder="לדוגמה: ליד הפארק, קומה 2"
              className="w-full"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="clinic_website" className="text-sm font-medium">אתר אינטרנט</Label>
            <Input
              id="clinic_website"
              value={clinicWebsite}
              onChange={(e) => setClinicWebsite(e.target.value)}
              placeholder="https://clinic.example.com"
              className="w-full"
            />
          </div>
        </div>

      </div>}
      <UnsavedChangesDialog
        open={guard.showUnsavedDialog}
        onConfirm={guard.handleUnsavedConfirm}
        onCancel={guard.handleUnsavedCancel}
      />
    </CustomModal>
  );
}

const ControlCenterClinicsPage: React.FC = () => {
  const router = useRouter();
  const { t } = useTranslation();
  const [company, setCompany] = useState<Company | null>(null);
  const [clinics, setClinics] = useState<Clinic[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingClinic, setEditingClinic] = useState<Clinic | undefined>(undefined);
  const [isSavingClinic, setIsSavingClinic] = useState(false);
  const isSavingClinicRef = useRef(false);
  const { refreshClinics, currentUser } = useUser();
  const { runGuard, hasGuard } = useNavigationGuard();

  const loadData = async (keepForm = false) => {
    try {
      setLoading(!keepForm);
      setLoadFailed(false);
      
      const companyData = localStorage.getItem('controlCenterCompany');
      if (!companyData) {
        router.navigate({ to: '/control-center' });
        return;
      }
      
      const parsedCompany = JSON.parse(companyData) as Company;
      setCompany(parsedCompany);

      const clinicsData = (expectData(await apiClient.getControlCenterClinics(parsedCompany.id!)) as any)?.clinics || [];
      setClinics(clinicsData);
    } catch (error) {
      console.error('Error loading clinics data:', error);
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleSave = async (data: Clinic, stored?: Clinic) => {
    if (isSavingClinicRef.current) return;

    isSavingClinicRef.current = true;
    setIsSavingClinic(true);
    try {
      if (stored) {
        const text = settingsFieldText(t);
        const result = await saveChangedFields({
          base: stored, draft: data, fields: CLINIC_FORM_FIELDS,
          send: async changes => expectData(await apiClient.updateClinic(stored.id!, changes)),
          label: field => text.label(`clinic.${field}`),
          format: (field, value) => text.format(`clinic.${field}`, value),
        });
        if (result) setClinics(current => current.map(c => c.id === stored.id ? result : c));
        toast.success(t('settingsSave.clinicUpdated'));
      } else {
        if (!company) {
          toast.error('לא נמצאו נתוני החברה');
          return;
        }

        const clinicData = {
          ...data,
          unique_id: 'CLINIC_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9),
          is_active: true,
          company_id: company.id
        };

        const result = expectData(await apiClient.createClinic(clinicData)) as Clinic;
        setClinics(current => [result, ...current]);
        toast.success(t('settingsSave.clinicCreated'));
      }
      setIsModalOpen(false);
      setEditingClinic(undefined);
      refreshClinics();
    } catch (error) {
      console.error('Error saving clinic:', error);
      // A lost reply may mean the clinic was created, so show the stored list before another attempt.
      if (!stored && error instanceof ApiError && error.outcomeUnknown) {
        toast.error(t('settingsSave.checkList'));
        void loadData(true);
      } else {
        toast.error(t(settingsSaveError(error)));
      }
    } finally {
      isSavingClinicRef.current = false;
      setIsSavingClinic(false);
    }
  };

  const handleDelete = async (id: number) => {
    if (await askConfirm({ title: t("confirmDialog.disableClinic.title"), description: t("confirmDialog.disableClinic.description"), confirmText: t("confirmDialog.disableClinic.confirm") })) {
      const originalClinics = clinics;
      setClinics(clinics.filter(c => c.id !== id));
      
      try {
        const resultResponse = await apiClient.deleteClinic(id);
        const result = resultResponse.data;
        if (!result) {
          throw new Error('Failed to delete clinic');
        }
        toast.success("מרפאה הושבתה בהצלחה");
      } catch (error) {
        console.error('Error deleting clinic:', error);
        setClinics(originalClinics);
        toast.error("שגיאה בהשבתת המרפאה");
      }
      refreshClinics();
    }
  };

  const handleToggleStatus = async (clinic: Clinic) => {
    const optimisticClinics = clinics.map(c => 
      c.id === clinic.id 
        ? { ...c, is_active: !c.is_active }
        : c
    );
    setClinics(optimisticClinics);

    try {
      const is_active = !clinic.is_active;
      expectData(await apiClient.updateClinic(clinic.id!, { is_active }));
      
      toast.success(is_active ? "מרפאה הופעלה" : "מרפאה הושבתה");
    } catch (error) {
      console.error('Error toggling clinic status:', error);
      setClinics(clinics);
      toast.error("שגיאה בעדכון סטטוס המרפאה");
    }
    refreshClinics();
  };

  const openModal = (clinic?: Clinic) => {
    setEditingClinic(clinic);
    setIsModalOpen(true);
  };

  const getClinicStats = async (clinicId: number) => {
    try {
      const usersResponse = await apiClient.getUsersByClinic(clinicId);
      const appointmentsResponse = await apiClient.getAppointments(clinicId);
      const users = usersResponse.data || [];
      const appointments = appointmentsResponse.data || [];
      return {
        users: users.length,
        appointments: appointments.length
      };
    } catch {
      return { users: 0, appointments: 0 };
    }
  };

  if (loading) {
    return (
      <>
        <SiteHeader title="ניהול מרפאות" />
        <div className="h-full overflow-auto bg-muted/30" style={{scrollbarWidth: 'none'}} dir="rtl">
          <div className="max-w-7xl mx-auto p-6 pb-20 space-y-6">
            <div className="flex justify-between items-center">
              <div>
                <h1 className="text-2xl font-bold">מרפאות</h1>
                <p className="text-muted-foreground">נהל את כל מרפאות החברה</p>
              </div>
              <Button size="lg" className="gap-2" disabled>
                <Plus className="h-5 w-5" />
                מרפאה חדשה
              </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {Array.from({ length: 6 }).map((_, idx) => (
                <Card key={idx} className="border-0 shadow-sm">
                  <CardContent className="px-4 py-4 space-y-3">
                    <div className="flex items-start justify-between">
                      <div className="flex-1 space-y-2 pr-2">
                        <Skeleton className="h-4 w-40 ml-auto" />
                        <div className="flex items-center gap-2 justify-end">
                          <Skeleton className="h-3 w-20" />
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <Skeleton className="h-6 w-6 rounded-md" />
                        <Skeleton className="h-6 w-6 rounded-md" />
                      </div>
                    </div>

                    <div className="flex items-center justify-between p-2 rounded-lg">
                      <div className="flex items-center gap-2">
                        <Skeleton className="h-2 w-2 rounded-full" />
                        <Skeleton className="h-3 w-14" />
                      </div>
                      <Skeleton className="h-5 w-10 rounded-full" />
                    </div>

                    <div className="mb-1">
                      <div className="text-center p-2 py-3 rounded-md relative">
                        <Skeleton className="h-4 w-48 mx-auto" />
                      </div>
                    </div>

                    <div className="flex items-center gap-4 justify-end">
                      <Skeleton className="h-3 w-24" />
                      <Skeleton className="h-3 w-28" />
                    </div>

                    <Skeleton className="h-8 w-full rounded-md" />
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <SiteHeader title="ניהול מרפאות" />
      <div className="h-full overflow-auto bg-muted/30" style={{scrollbarWidth: 'none'}} dir="rtl">
        <div className="max-w-7xl mx-auto p-6 pb-20 space-y-6">
          <div className="flex justify-between items-center">
            <div>
              <h1 className="text-2xl font-bold">מרפאות</h1>
              <p className="text-muted-foreground">נהל את כל מרפאות החברה</p>
            </div>
            <Button onClick={() => openModal()} size="lg" className="gap-2">
              <Plus className="h-5 w-5" />
              מרפאה חדשה
            </Button>
          </div>

          {loadFailed ? <LoadError className="py-16" onRetry={() => void loadData()} /> : clinics.length === 0 ? (
            <Card className="border-dashed">
              <CardContent className="flex flex-col items-center justify-center py-16">
                <Building2 className="h-12 w-12 text-muted-foreground mb-4" />
                <h3 className="text-lg font-semibold mb-2">אין מרפאות</h3>
                <p className="text-muted-foreground text-center mb-4">
                  צור מרפאה ראשונה כדי להתחיל לנהל את הפעילות
                </p>
                <Button onClick={() => openModal()}>
                  <Plus className="h-4 w-4 mr-2" />
                  צור מרפאה ראשונה
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {clinics.map(clinic => (
                <Card key={clinic.id} className="group hover:shadow-lg transition-all duration-300 border-0 shadow-sm bg-gradient-to-br from-white to-gray-50/50">
                  <CardContent className="px-4">
                    <div className="flex items-start justify-between mb-3">
                      <div className="flex-1">
                        <h3 className="font-semibold text-gray-900 text-sm mb-1 truncate pr-2">
                          {clinic.name}
                        </h3>
                        <div className="flex items-center gap-2 text-xs text-gray-500">
                          <MapPin className="h-3 w-3" />
                          {(() => {
                            const loc = clinic.clinic_city && clinic.clinic_address ? `${clinic.clinic_city}, ${clinic.clinic_address}` : (clinic.clinic_city || clinic.clinic_address || 'ללא כתובת');
                            return loc.length > 30 ? loc.substring(0,30) + '...' : loc;
                          })()}
                        </div>
                      </div>
                      
                      <div className="flex items-center gap-2">
                        <div className="flex gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => router.navigate({ to: '/control-center/clinics/$clinicId/reports', params: { clinicId: String(clinic.id) }, search: { name: clinic.name } })}
                            className="h-6 w-6 p-0 hover:bg-blue-50 hover:text-blue-600"
                            aria-label={t('clinicReports.openReports')}
                            title={t('clinicReports.openReports')}
                          >
                            <BarChart3 className="h-3 w-3" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openModal(clinic)}
                            className="h-6 w-6 p-0 hover:bg-blue-50 hover:text-blue-600"
                          >
                            <Edit3 className="h-3 w-3" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleDelete(clinic.id!)}
                            className="h-6 w-6 p-0 hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between mb-3 p-2 rounded-lg bg-gray-50/50">
                      <div className="flex items-center gap-2">
                        <div className={`w-2 h-2 rounded-full ${clinic.is_active ? 'bg-green-500' : 'bg-gray-300'}`}></div>
                        <span className="text-xs font-medium text-gray-600">
                          {clinic.is_active ? 'פעילה' : 'לא פעילה'}
                        </span>
                      </div>
                      <Switch dir="ltr"
                        checked={clinic.is_active}
                        onCheckedChange={() => handleToggleStatus(clinic)}
                        className="scale-75"
                      />
                    </div>

                    <div className="mb-3">
                      <div className="text-center p-2 py-3 rounded-md bg-blue-50/50 relative">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            navigator.clipboard.writeText(clinic.unique_id);
                          }}
                          className="absolute left-2 top-1/2 transform -translate-y-1/2 h-6 w-6 p-0 hover:bg-blue-100 hover:text-blue-700"
                        >
                          <Copy className="h-3 w-3" />
                        </Button>
                        <div className="text-xs font-semibold text-blue-600">
                          {clinic.unique_id}
                        </div>
                      </div>
                      
                    </div>

                    <div className="flex items-center gap-4">
                      {clinic.phone_number && (
                        <div className="flex items-center gap-2 text-xs text-gray-600">
                          <Phone className="h-3 w-3" />
                          {clinic.phone_number}
                        </div>
                      )}
                      {clinic.email && (
                        <div className="flex items-center gap-2 text-xs text-gray-600">
                          <Mail className="h-3 w-3" />
                          {clinic.email}
                        </div>
                      )}
                    </div>

                    <div className="w-full mt-3">
                      <Button 
                        variant="outline" 
                        size="sm" 
                        className="w-full h-8 bg-gradient-to-r from-blue-50 to-green-50 hover:from-blue-100 hover:to-green-100 border-blue-200 text-blue-700 hover:text-blue-800 text-xs font-medium"
                        onClick={() => {
                          if (!currentUser) return;
                          
                          const executeSwitch = () => {
                            authService.setClinicSession(clinic, currentUser);
                          };
                          
                          if (hasGuard()) {
                            runGuard(executeSwitch);
                          } else {
                            executeSwitch();
                          }
                        }}
                      >
                        <Eye className="h-3 w-3 mr-1" />
                        כניסה למרפאה
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      </div>

      <ClinicModal 
        isOpen={isModalOpen} 
        onClose={() => !isSavingClinic && setIsModalOpen(false)} 
        clinic={editingClinic} 
        onSave={handleSave} 
        isSaving={isSavingClinic}
      />
    </>
  );
};

export default ControlCenterClinicsPage;

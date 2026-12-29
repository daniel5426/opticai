import { askConfirm } from "@/lib/confirm-dialog";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { START_TOPUP, messagingTopupIdFromSearch } from "@/lib/messaging-topup-return";
import { TerminalPaymentsTab } from "@/components/settings/TerminalPaymentsTab";
import { campaignsEnabled } from "@/lib/feature-flags";
import { MessagingTab } from "@/components/settings/MessagingTab";
import React, {
  useCallback,
  useRef,
  useState,
  useEffect,
} from "react";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePhoneShell } from "@/mobile/phone-shell-context";
import { toast } from "sonner";
import { Settings, User, Clinic } from "@/lib/db/schema-interface";
import { getUsersByClinic, deleteUser } from "@/lib/db/users-db";
import { getSettings } from "@/lib/db/settings-db";
import { expectData } from "@/lib/api-error";
import { LoadError } from "@/components/LoadError";
import { useSettingsForm } from "@/components/settings/useSettingsForm";
import { lookupTables } from "@/lib/db/lookup-db";
import { EXAM_TYPES_CHANGED, LAYOUT_NAME_TABLES } from "@/lib/record-changes";
import { UserModal } from "@/components/UserModal";
import { useSettings } from "@/hooks/useSettings";
import { useUser } from "@/contexts/UserContext";
import { apiClient } from "@/lib/api-client";
import { StoreLogoCard } from "@/components/settings/StoreLogoCard";
import { ProfileTab } from "@/components/settings/ProfileTab";
import { PreferencesTab } from "@/components/settings/PreferencesTab";
import { ClientMessagesTab } from "@/components/settings/ClientMessagesTab";
import { useClientMessagesEnabled } from "@/lib/client-messages";
import { ROLE_LEVELS, isRoleAtLeast } from "@/lib/role-levels";
import { useQueryClient } from "@tanstack/react-query";

import { UsersTab } from "@/components/settings/UsersTab";
import { FieldDataTab } from "@/components/settings/FieldDataTab";
import { PersonalProfileTab } from "@/components/settings/PersonalProfileTab";
import { DiscountsTab } from "@/components/settings/DiscountsTab";
import { AppearanceTab } from "@/components/settings/AppearanceTab";
import { AboutTab } from "@/components/settings/AboutTab";
import { MigrationTab } from "@/components/settings/MigrationTab";
import { ClinicHolidaysTab } from "@/components/settings/ClinicHolidaysTab";
import { ClinicDataPruneTab } from "@/components/settings/ClinicDataPruneTab";
import { TrashTab } from "@/components/settings/TrashTab";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { useAppLocale } from "@/localization/use-app-locale";
import { useTranslation } from "react-i18next";

const SETTINGS_FORM_FIELDS = [
  "settings.clinic_logo_path",
  "settings.primary_theme_color",
  "settings.secondary_theme_color",
  "settings.work_start_time",
  "settings.work_end_time",
  "settings.appointment_duration",
  "settings.working_days",
  "settings.break_start_time",
  "settings.break_end_time",
  "settings.max_appointments_per_day",
  "settings.va_test_distance",
  "settings.quick_pick_enabled",
  "clinic.clinic_position",
  "clinic.email",
  "clinic.phone_number",
  "clinic.clinic_name",
  "clinic.clinic_address",
  "clinic.clinic_city",
  "clinic.clinic_postal_code",
  "clinic.clinic_directions",
  "clinic.clinic_website",
  "clinic.manager_name",
  "clinic.license_number",
  "clinic.entry_pin",
  "clinic.remove_entry_pin",
  "user.full_name",
  "user.email",
  "user.phone",
  "user.profile_picture",
  "user.primary_theme_color",
  "user.secondary_theme_color",
  "user.system_vacation_dates",
  "user.added_vacation_dates",
  "user.va_format",
  "user.cyl_format",
  "user.sync_subjective_to_final_subjective",
  "user.import_order_to_old_refraction_default",
  "user.clinical_auto_advance_enabled",
];

export default function SettingsPage() {
  const { messaging_topup } = useSearch({ from: "/settings" });
  const returnedTopupId = messagingTopupIdFromSearch(messaging_topup);
  const startTopup = messaging_topup === START_TOPUP;
  // On a phone: only what a manager changes on the go. The rest stays on the computer.
  const onPhone = usePhoneShell();
  const messagesEnabled = useClientMessagesEnabled();
  const messagingAvailable = campaignsEnabled || messagesEnabled;
  const [section, setSection] = useState(campaignsEnabled && (returnedTopupId || startTopup) ? "messaging" : onPhone ? "preferences" : "personal-profile");
  useEffect(() => {
    if (messagingAvailable && (returnedTopupId || startTopup)) setSection("messaging");
  }, [messagingAvailable, returnedTopupId, startTopup]);
  const navigate = useNavigate();
  const clearTopupStart = useCallback(() => void navigate({ to: "/settings", search: {}, replace: true }), [navigate]);
  const { direction } = useAppLocale();
  const { t } = useTranslation();
  const { company, updateSettings: updateBaseSettings } = useSettings();
  const { currentUser, currentClinic, setCurrentUser } = useUser();
  const queryClient = useQueryClient();
  const isWindowsElectron = window.electronAPI?.platform === "win32";
  const [saveSuccess, setSaveSuccess] = useState(false);

  // User management state
  const [users, setUsers] = useState<User[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersFailed, setUsersFailed] = useState(false);
  const [showUserModal, setShowUserModal] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);

  // Field data management state
  const [currentLookupTable, setCurrentLookupTable] = useState<string | null>(
    null,
  );
  const [lookupData, setLookupData] = useState<{ [key: string]: any[] }>({});
  const [loadingLookup, setLoadingLookup] = useState(false);
  const [failedLookup, setFailedLookup] = useState<string | null>(null);
  const openClinicId = useRef(currentClinic?.id);
  openClinicId.current = currentClinic?.id;

  const loadLookupData = async (tableName: string) => {
    const tableKey = tableName as keyof typeof lookupTables;
    const clinicId = currentClinic?.id;
    if (!lookupTables[tableKey] || !clinicId) return;

    try {
      setLoadingLookup(true);
      setFailedLookup(null);
      const data = await lookupTables[tableKey].getAll(clinicId);
      if (openClinicId.current === clinicId) setLookupData((prev) => ({ ...prev, [tableName]: data }));
    } catch (error) {
      console.error(`Error loading ${tableName} data:`, error);
      if (openClinicId.current === clinicId) setFailedLookup(tableName);
    } finally {
      setLoadingLookup(false);
    }
  };

  const refreshLookupData = () => {
    if (currentLookupTable) {
      if (currentClinic?.id) {
        void queryClient.invalidateQueries({
          queryKey: ["lookup", currentClinic.id, currentLookupTable],
        });
      }
      loadLookupData(currentLookupTable);
    }
  };

  const selectLookupTable = (tableName: string) => {
    setCurrentLookupTable(tableName);
    if (!lookupData[tableName]) {
      loadLookupData(tableName);
    }
  };

  useEffect(() => {
    setLookupData({});
    if (currentLookupTable && currentClinic?.id) {
      loadLookupData(currentLookupTable);
    }
  }, [currentClinic?.id]);

  // The appointment types and exam names follow the exam layouts, which change outside this list and on other computers.
  const refreshExamTypes = useRef(() => {});
  refreshExamTypes.current = () => {
    // The open list is read again; the others are read when they are next opened.
    setLookupData((prev) => Object.fromEntries(Object.entries(prev).filter(([table]) => table === currentLookupTable || !LAYOUT_NAME_TABLES.includes(table))));
    if (currentLookupTable && LAYOUT_NAME_TABLES.includes(currentLookupTable)) void loadLookupData(currentLookupTable);
  };
  useEffect(() => {
    const refresh = () => refreshExamTypes.current();
    window.addEventListener(EXAM_TYPES_CHANGED, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener(EXAM_TYPES_CHANGED, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  const clinicId = currentClinic?.id;
  const userId = currentUser?.id;
  const form = useSettingsForm(
    userId ? `${clinicId ?? ""}:${userId}` : null,
    async () => {
      const [settings, clinic, user] = await Promise.all([
        clinicId ? getSettings(clinicId) : null,
        clinicId ? apiClient.getClinic(clinicId).then(expectData) : null,
        apiClient.getUser(userId!).then(expectData),
      ]);
      return { settings: settings ?? {}, clinic: clinic ?? {}, user };
    },
    SETTINGS_FORM_FIELDS,
  );
  const { saving, dirty: hasSettingsUnsavedChanges } = form;

  const loadUsers = async () => {
    if (!clinicId) {
      setUsers([]);
      return;
    }
    try {
      setUsersLoading(true);
      setUsersFailed(false);
      // Other users can only see users in their clinic
      const usersData = await getUsersByClinic(clinicId);
      if (openClinicId.current === clinicId) setUsers(usersData);
    } catch (error) {
      console.error("Error loading users:", error);
      if (openClinicId.current === clinicId) setUsersFailed(true);
    } finally {
      setUsersLoading(false);
    }
  };
  useEffect(() => {
    void loadUsers();
  }, [clinicId]);

  // Note: the profile's primary_theme_color is only used for appointment coloring, not for app theme
  // App theme colors come from company settings
  const handleSave = async () => {
    setSaveSuccess(false);
    const saved = await form.save();
    if (!saved) return;
    if (saved.settings) updateBaseSettings(saved.settings as Settings);
    if (saved.user) {
      const updatedUser = saved.user as User;
      setCurrentUser(updatedUser, true);
      // Reflect changes immediately in users list (if present)
      setUsers((prev) =>
        prev.map((u) => (u.id === updatedUser.id ? updatedUser : u)),
      );
    }
    setSaveSuccess(true);
    setTimeout(() => {
      setSaveSuccess(false);
    }, 2000);
    toast.success(t("settingsSave.saved"));
  };

  // Image upload handled via ImageInput component

  // User management handlers
  const openCreateUserModal = () => {
    setEditingUser(null);
    setShowUserModal(true);
  };

  const openEditUserModal = (user: User) => {
    if (
      !isRoleAtLeast(currentUser?.role_level, ROLE_LEVELS.ceo) &&
      user.id !== currentUser?.id
    ) {
      toast.error("אין לך הרשאה לערוך משתמש זה");
      return;
    }

    setEditingUser(user);
    setShowUserModal(true);
  };

  const handleUserDelete = async (userId: number) => {
    if (!isRoleAtLeast(currentUser?.role_level, ROLE_LEVELS.ceo)) {
      toast.error("אין לך הרשאה למחוק משתמשים");
      return;
    }

    if (userId === currentUser?.id) {
      toast.error("לא ניתן למחוק את המשתמש הנוכחי");
      return;
    }

    if (await askConfirm({ title: t("confirmDialog.deleteUser.title"), description: t("confirmDialog.deleteUser.description"), confirmText: t("confirmDialog.deleteUser.confirm") })) {
      try {
        const success = await deleteUser(userId);
        if (success) {
          setUsers((prev) => prev.filter((u) => u.id !== userId));
          toast.success("המשתמש נמחק בהצלחה");
        } else {
          toast.error("שגיאה במחיקת המשתמש");
        }
      } catch (error) {
        console.error("Error deleting user:", error);
        toast.error("שגיאה במחיקת המשתמש");
      }
    }
  };

  if (form.loadFailed) {
    return (
      <>
        <SiteHeader title={t("settingsTitle")} />
        <LoadError className="h-full" onRetry={form.retry} />
      </>
    );
  }

  const records = form.records;
  if (!records) {
    return (
      <>
        <SiteHeader title={t("settingsTitle")} />
        <div
          className="flex h-full flex-col items-center justify-center"
          dir={direction}
        >
          <div className="text-lg">{t("loadingSettings")}</div>
        </div>
      </>
    );
  }

  return (
    <>
      <SiteHeader title={t("settingsTitle")} />
      <div className="flex h-[calc(100vh-4rem)] flex-col max-sm:h-full" dir={direction}>
        {/* Fixed Header */}
        <div className="shrink-0 bg-transparent pt-5 pb-2">
          <div className="mx-auto flex max-w-4xl items-start justify-between max-sm:items-center max-sm:px-4 max-sm:[&_p]:hidden">
            <div className="space-y-2 text-start">
              <h1 className="text-2xl font-bold">{t("clinicSettings")}</h1>
              <p className="text-muted-foreground">
                {t("clinicSettingsDescription")}
              </p>
            </div>
            <div className={(section === "messaging" || section === "client-messages") && !hasSettingsUnsavedChanges ? "hidden" : "flex items-center gap-3 pt-6 pl-1 max-sm:p-0"}>
              {hasSettingsUnsavedChanges && !saving && (
                <div className="animate-fade-in flex items-center gap-1.5 text-xs font-medium text-amber-600">
                  <span className="h-2 w-2 rounded-full bg-amber-500" />
                  <span>{t("unsavedChanges")}</span>
                </div>
              )}

              <Button
                onClick={handleSave}
                disabled={saving}
                size="lg"
                className="relative h-10 w-[140px] px-8 shadow-md"
              >
                <div className="absolute inset-0 flex items-center justify-center">
                  <div
                    className={`transition-opacity duration-150 ${saving ? "opacity-0" : "opacity-100"}`}
                  >
                    <span>{t("saveAll")}</span>
                  </div>
                  <div
                    className={`absolute transition-opacity duration-150 ${saving ? "opacity-100" : "opacity-0"}`}
                  >
                    <div className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent"></div>
                  </div>
                </div>
              </Button>

              {saveSuccess && (
                <div className="animate-fade-in flex items-center text-green-600">
                  <svg
                    className="h-5 w-5"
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

        {/* Main Content with Tabs */}
        <div className="flex-1 overflow-hidden">
          <div className={section === "messaging" ? "mx-auto h-full max-w-[1120px]" : "mx-auto h-full max-w-[950px]"}>
            <Tabs
              value={section}
              onValueChange={setSection}
              className="flex h-full"
              orientation="vertical"
              dir={direction}
            >
              <div
                className="flex h-full min-w-0 flex-1 flex-row-reverse gap-6 p-6 max-sm:flex-col-reverse max-sm:gap-3 max-sm:px-4 max-sm:py-2"
                dir={direction}
              >
                {/* Scrollable Content Area */}
                <div
                  className="min-w-0 flex-1 overflow-y-auto pe-2 pb-8 max-sm:min-h-0 max-sm:pe-0"
                  style={{ scrollbarWidth: "none" }}
                >
                  <TabsContent value="profile" className="mt-0 space-y-6">
                    {clinicId && (
                      <StoreLogoCard
                        value={records.settings?.clinic_logo_path}
                        savedValue={form.savedSettings?.clinic_logo_path}
                        companyLogo={company?.logo_path}
                        onChange={(value) => form.change("settings", "clinic_logo_path", value)}
                      />
                    )}
                    <ProfileTab
                      localClinic={records.clinic as Partial<Clinic>}
                      onClinicChange={(field, value) => form.change("clinic", field, value)}
                    />
                  </TabsContent>

                  <TabsContent value="preferences" className="mt-0 space-y-6">
                    <PreferencesTab
                      localSettings={records.settings as Settings}
                      onInputChange={(field, value) => form.change("settings", field, value)}
                    />
                  </TabsContent>

                  {messagesEnabled && <TabsContent value="client-messages" className="mt-0 space-y-6">
                    <ClientMessagesTab clinicId={currentClinic?.id} canManage={isRoleAtLeast(currentUser?.role_level, ROLE_LEVELS.manager)} />
                  </TabsContent>}

                  {messagingAvailable && <TabsContent value="messaging" className="mt-0 space-y-6"><MessagingTab returnedTopupId={returnedTopupId} startTopup={startTopup} onTopupStarted={clearTopupStart} /></TabsContent>}
                  {currentClinic?.id && isRoleAtLeast(currentUser?.role_level, ROLE_LEVELS.manager) && (
                    <TabsContent value="terminal-payments" className="mt-0 space-y-6">
                      <TerminalPaymentsTab clinicId={currentClinic.id} direction={direction} />
                    </TabsContent>
                  )}
                  <TabsContent value="users" className="mt-0 space-y-6">
                    <UsersTab
                      users={users}
                      currentUser={currentUser}
                      usersLoading={usersLoading}
                      loadFailed={usersFailed}
                      onRetry={loadUsers}
                      onCreateUser={openCreateUserModal}
                      onEditUser={openEditUserModal}
                      onDeleteUser={handleUserDelete}
                    />
                  </TabsContent>

                  {isWindowsElectron &&
                    isRoleAtLeast(
                      currentUser?.role_level,
                      ROLE_LEVELS.manager,
                    ) && (
                      <TabsContent value="migration" className="mt-0 space-y-6">
                        <MigrationTab clinicId={currentClinic?.id} />
                      </TabsContent>
                    )}

                  {isRoleAtLeast(
                    currentUser?.role_level,
                    ROLE_LEVELS.manager,
                  ) && (
                    <TabsContent
                      value="clinic-holidays"
                      className="mt-0 space-y-6"
                    >
                      <ClinicHolidaysTab clinicId={currentClinic?.id} />
                    </TabsContent>
                  )}

                  {isRoleAtLeast(currentUser?.role_level, ROLE_LEVELS.ceo) && (
                    <TabsContent value="danger-zone" className="mt-0 space-y-6">
                      <ClinicDataPruneTab
                        clinicId={currentClinic?.id}
                        clinicName={
                          currentClinic?.name || currentClinic?.clinic_name
                        }
                      />
                    </TabsContent>
                  )}

                  {isRoleAtLeast(currentUser?.role_level, ROLE_LEVELS.worker) && (
                    <TabsContent value="trash" className="mt-0 space-y-6">
                      <TrashTab
                        currentClinic={currentClinic}
                        currentUser={currentUser}
                      />
                    </TabsContent>
                  )}

                  <TabsContent value="field-data" className="mt-0 space-y-6">
                    <FieldDataTab
                      clinicId={currentClinic?.id}
                      currentLookupTable={currentLookupTable}
                      lookupData={lookupData}
                      isLoading={loadingLookup}
                      loadFailed={failedLookup === currentLookupTable}
                      onSelectTable={selectLookupTable}
                      onRefresh={refreshLookupData}
                    />
                  </TabsContent>

                  <TabsContent
                    value="personal-profile"
                    className="mt-0 space-y-6"
                  >
                    <PersonalProfileTab
                      personalProfile={{ ...records.user, primary_theme_color: records.user?.primary_theme_color ?? "#3f3f46" } as Partial<User>}
                      currentUser={currentUser}
                      nameError={form.errors["user.full_name"]}
                      emailError={form.errors["user.email"]}
                      onProfileChange={(field, value) => form.change("user", field, value)}
                      onProfilePictureRemove={() => form.change("user", "profile_picture", "")}
                    />
                  </TabsContent>

                  <TabsContent value="discounts" className="mt-0 space-y-6"><DiscountsTab /></TabsContent>

                  <TabsContent value="appearance" className="mt-0 space-y-6">
                    <AppearanceTab />
                  </TabsContent>

                  <TabsContent value="about" className="mt-0 space-y-6">
                    <AboutTab />
                  </TabsContent>
                </div>

                {/* Fixed vertical settings navigation */}
                <div className="shrink-0">
                  <TabsList
                    className="flex h-fit w-48 flex-col p-1 max-sm:no-scrollbar max-sm:w-full max-sm:flex-row max-sm:justify-start max-sm:overflow-x-auto max-sm:[&>button]:w-auto max-sm:[&>button]:shrink-0 max-sm:[&>button]:whitespace-nowrap"
                    dir={direction}
                  >
                    {!onPhone && (
                    <TabsTrigger
                      value="profile"
                      className="w-full justify-start text-start"
                    >
                      {t("clinicProfile")}
                    </TabsTrigger>
                    )}
                    <TabsTrigger
                      value="preferences"
                      className="w-full justify-start text-start"
                    >
                      {t("clinicSettings")}
                    </TabsTrigger>
                    {messagesEnabled && <TabsTrigger value="client-messages" className="w-full justify-start text-start">{t("clientMessages.settings.tab")}</TabsTrigger>}
                    {!onPhone && currentClinic?.id && isRoleAtLeast(currentUser?.role_level, ROLE_LEVELS.manager) && (
                      <TabsTrigger value="terminal-payments" className="w-full justify-start text-start">{t("terminal.title")}</TabsTrigger>
                    )}
                    {!onPhone && messagingAvailable && <TabsTrigger value="messaging" className="w-full justify-start text-start">{t("campaign.usageTitle")}</TabsTrigger>}
                    <TabsTrigger
                      value="personal-profile"
                      className="w-full justify-start text-start"
                    >
                      {t("personalProfile")}
                    </TabsTrigger>
                    {!onPhone && <TabsTrigger value="discounts" className="w-full justify-start text-start">{t("discounts.title")}</TabsTrigger>}
                    <TabsTrigger
                      value="appearance"
                      className="w-full justify-start text-start"
                    >
                      {t("appearanceMenu")}
                    </TabsTrigger>
                    {isRoleAtLeast(
                      currentUser?.role_level,
                      ROLE_LEVELS.manager,
                    ) && (
                      <TabsTrigger
                        value="users"
                        className="w-full justify-start text-start"
                      >
                        {t("userManagement")}
                      </TabsTrigger>
                    )}
                    {isWindowsElectron &&
                      isRoleAtLeast(
                        currentUser?.role_level,
                        ROLE_LEVELS.manager,
                      ) && (
                        <TabsTrigger
                          value="migration"
                          className="w-full justify-start text-start"
                        >
                          {t("dataMigration")}
                        </TabsTrigger>
                      )}
                    {isRoleAtLeast(
                      currentUser?.role_level,
                      ROLE_LEVELS.manager,
                    ) && (
                      <TabsTrigger
                        value="clinic-holidays"
                        className="w-full justify-start text-start"
                      >
                        {t("holidays")}
                      </TabsTrigger>
                    )}
                    {!onPhone && (
                    <TabsTrigger
                      value="field-data"
                      className="w-full justify-start text-start"
                    >
                      {t("fieldData")}
                    </TabsTrigger>
                    )}
                    {!onPhone && isRoleAtLeast(
                      currentUser?.role_level,
                      ROLE_LEVELS.worker,
                    ) && (
                      <TabsTrigger
                        value="trash"
                        className="w-full justify-start text-start"
                      >
                        {t("trashTitle")}
                      </TabsTrigger>
                    )}
                    {!onPhone && isRoleAtLeast(
                      currentUser?.role_level,
                      ROLE_LEVELS.ceo,
                    ) && (
                      <TabsTrigger
                        value="danger-zone"
                        className="text-destructive w-full justify-start text-start"
                      >
                        {t("dangerZone")}
                      </TabsTrigger>
                    )}
                    {!onPhone && (
                    <TabsTrigger
                      value="about"
                      className="w-full justify-start text-start"
                    >
                      {t("aboutApp")}
                    </TabsTrigger>
                    )}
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
        defaultClinicId={currentClinic?.id}
        onUserSaved={(newUser) => {
          setUsers((prev) => [...prev, newUser]);
        }}
        onUserUpdated={(updatedUser) => {
          setUsers((prev) =>
            prev.map((u) => (u.id === updatedUser.id ? updatedUser : u)),
          );
          if (updatedUser.id === userId) form.adopt({ user: updatedUser });
        }}
      />
      <UnsavedChangesDialog
        open={form.guard.showUnsavedDialog && hasSettingsUnsavedChanges}
        onConfirm={form.guard.handleUnsavedConfirm}
        onCancel={form.guard.handleUnsavedCancel}
      />
    </>
  );
}

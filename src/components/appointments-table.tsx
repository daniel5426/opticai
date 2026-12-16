import { useKeyboardSave } from "@/hooks/shared/useKeyboardSave";
import { SaveStatus } from "@/components/SaveStatus";
import { useSaveController } from "@/hooks/shared/useSaveController";
import { stableSaveJson } from "@/lib/exam-workspace";
import { tableLoadingRowCount } from "@/lib/table-loading";
import { ClinicTableHead, ClinicTableCell } from "@/components/RecordClinicColumn"
import React, { useRef, useState } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import {
  ChevronDown,
  UserPlus,
  Users,
  Plus,
  Trash2,
  Edit,
  Play,
} from "lucide-react";
import {
  Appointment,
  Client,
  ExamLayout,
  User,
} from "@/lib/db/schema-interface";
import { toast } from "sonner";
import { ClientSelectModal } from "@/components/ClientSelectModal";
import { cleanupModalArtifacts } from "@/lib/utils";
import { ClientWarningModal } from "@/components/ClientWarningModal";
import { useUser } from "@/contexts/UserContext";
import { Skeleton } from "@/components/ui/skeleton";
import {
  getClientById,
  getAllClients,
  createClient,
} from "@/lib/db/clients-db";
import { getAllUsers } from "@/lib/db/users-db";
import {
  appointmentSaveErrorMessage,
  changedAppointmentStatus,
  createAppointment,
  updateAppointment,
  deleteAppointment,
} from "@/lib/db/appointments-db";
import { durationAfterLayoutChange } from "@/lib/appointment-duration";
import { useAppointmentConflict } from "@/hooks/useAppointmentConflict";
import { getAllExamLayouts } from "@/lib/db/exam-layouts-db";
import { useNavigate } from "@tanstack/react-router";
import { TableFiltersBar } from "@/components/table-filters-bar";
import { TablePagination } from "@/components/table-pagination";
import {
  APPOINTMENT_DATE_SCOPE_OPTIONS,
  ALL_FILTER_VALUE,
} from "@/lib/table-filters";
import { SortableTableHead } from "@/components/sortable-table-head";
import { ActiveColumnFilters, ColumnFiltersProvider, useColumnFilterState } from "@/components/column-filter";
import { matchesColumnFilters, type ColumnFilterDefinition, type ColumnFilters } from "@/lib/column-filters";
import { SortColumns, SortState, sortRows } from "@/lib/table-sorting";
import { useSettings } from "@/hooks/useSettings";
import { DateSearchHelper } from "@/lib/date-search-helper";
import { AppointmentFormFields } from "@/components/appointments/appointment-form-fields";
import { flattenActiveExamLayouts } from "@/components/appointments/exam-layouts";
import { NewClientAppointmentModal } from "@/components/appointments/new-client-appointment-modal";
import { CustomModal } from "@/components/ui/custom-modal";
import { useTranslation } from "react-i18next";
import { clientFullName } from "@/lib/client-name";

interface AppointmentsTableProps {
  data: Appointment[];
  clientId: number;
  onAppointmentChange: (appointment?: Appointment) => void;
  onAppointmentDeleted: (appointmentId: number) => void;
  onAppointmentDeleteFailed: () => void;
  loading: boolean;
  pagination?: {
    page: number;
    pageSize: number;
    total: number | null;
    hasMore?: boolean;
    setPage: (p: number) => void;
  };
  searchQuery?: string;
  onSearchChange?: (q: string) => void;
  /** Dedicated client search fields shown before the free-text search. */
  searchFields?: React.ReactNode;
  searchFieldsActive?: boolean;
  onResetSearchFields?: () => void;
  serverFiltered?: boolean;
  examTypeFilter?: string;
  onExamTypeFilterChange?: (value: string) => void;
  dateScopeFilter?: string;
  onDateScopeFilterChange?: (value: string) => void;
  sort?: SortState;
  onSortChange?: (sort: SortState) => void;
  columnFilters?: ColumnFilters;
  onColumnFiltersChange?: (filters: ColumnFilters) => void;
  fillHeight?: boolean;
}

interface AppointmentTableRowProps {
  appointment: Appointment;
  onEdit: (appointment: Appointment) => void;
  onDelete: (appointment: Appointment) => void;
  onSendEmail: (id: number) => void;
  clientId: number;
}

const AppointmentTableRow = React.memo(function AppointmentTableRow({
  appointment,
  onEdit,
  onDelete,
  onSendEmail,
  clientId,
}: AppointmentTableRowProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  return (
    <TableRow>
      <TableCell onClick={() => onEdit(appointment)} className="cursor-pointer">
        {appointment.date
          ? new Date(appointment.date).toLocaleDateString("he-IL")
          : ""}
      </TableCell>
      <ClinicTableCell clinicId={appointment.clinic_id} />
      <TableCell onClick={() => onEdit(appointment)} className="cursor-pointer">
        {appointment.time}
      </TableCell>
      {clientId === 0 && (
        <TableCell>
          <button
            type="button"
            className="text-blue-600 hover:underline"
            onClick={(e) => {
              e.stopPropagation();
              navigate({
                to: "/clients/$clientId",
                params: { clientId: String(appointment.client_id) },
                search: { tab: "appointments" },
              });
            }}
          >
            {appointment.client_full_name || ""}
          </button>
        </TableCell>
      )}
      <TableCell onClick={() => onEdit(appointment)} className="cursor-pointer">
        {appointment.exam_name}
      </TableCell>
      <TableCell onClick={() => onEdit(appointment)} className="cursor-pointer">
        {appointment.examiner_name || ""}
      </TableCell>
      <TableCell onClick={() => onEdit(appointment)} className="cursor-pointer">
        {appointment.note}
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            className="h-8 w-8 p-0"
            onClick={(e) => {
              e.stopPropagation();
              onEdit(appointment);
            }}
            title="עריכה"
          >
            <Edit className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            className="h-8 w-8 p-0"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(appointment);
            }}
            title={t("trashMoveConfirm")}
          >
            <Trash2 className="h-4 w-4 text-red-600" />
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
});

export function AppointmentsTable({
  data,
  clientId,
  onAppointmentChange,
  onAppointmentDeleted,
  onAppointmentDeleteFailed,
  loading,
  pagination,
  searchQuery: externalSearch,
  onSearchChange,
  searchFields,
  searchFieldsActive = false,
  onResetSearchFields,
  serverFiltered = false,
  examTypeFilter: externalExamTypeFilter,
  onExamTypeFilterChange,
  dateScopeFilter: externalDateScopeFilter,
  onDateScopeFilterChange,
  sort,
  onSortChange,
  columnFilters: externalColumnFilters,
  onColumnFiltersChange,
  fillHeight = false,
}: AppointmentsTableProps) {
  const { t } = useTranslation();
  const columnFilters = useColumnFilterState(externalColumnFilters, onColumnFiltersChange);
  const [searchQuery, setSearchQuery] = useState("");
  const [localSort, setLocalSort] = useState<SortState | undefined>();
  const searchValue =
    externalSearch !== undefined ? externalSearch : searchQuery;
  const [isAppointmentDialogOpen, setIsAppointmentDialogOpen] = useState(false);
  const [isNewClientDialogOpen, setIsNewClientDialogOpen] = useState(false);
  const [isClientSelectOpen, setIsClientSelectOpen] = useState(false);
  const [editingAppointment, setEditingAppointment] =
    useState<Appointment | null>(null);
  const [selectedClient, setSelectedClient] = useState<Client | null>(null);
  const { currentUser, currentClinic } = useUser();
  const navigate = useNavigate();
  const { settings } = useSettings();
  const APPOINTMENT_DURATION = settings?.appointment_duration || 30;
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [appointmentToDelete, setAppointmentToDelete] =
    useState<Appointment | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [activeExamLayouts, setActiveExamLayouts] = useState<ExamLayout[]>([]);
  const [optimisticAppointments, setOptimisticAppointments] = useState<
    Appointment[]
  >([]);
  const [selectedExamType, setSelectedExamType] =
    useState<string>(ALL_FILTER_VALUE);
  const [selectedDateScope, setSelectedDateScope] =
    useState<string>(ALL_FILTER_VALUE);
  const [isSavingNewClientAppointment, setIsSavingNewClientAppointment] =
    useState(false);
  const [isSavingAppointment, setIsSavingAppointment] = useState(false);
  const isSavingAppointmentRef = useRef(false);
  const appointmentSave = useSaveController({identity: isAppointmentDialogOpen ? editingAppointment?.id || 'new' : 'closed'});
  const savedAppointment = useRef('');
  const examTypeFilter = externalExamTypeFilter ?? selectedExamType;
  const dateScopeFilter = externalDateScopeFilter ?? selectedDateScope;
  const activeSort = sort ?? localSort;
  const handleSortChange = onSortChange ?? setLocalSort;

  const handleExamTypeFilterChange = (value: string) => {
    if (onExamTypeFilterChange) {
      onExamTypeFilterChange(value);
      return;
    }
    setSelectedExamType(value);
  };

  const handleDateScopeFilterChange = (value: string) => {
    if (onDateScopeFilterChange) {
      onDateScopeFilterChange(value);
      return;
    }
    setSelectedDateScope(value);
  };

  const [appointmentFormData, setAppointmentFormData] = useState<
    Omit<Appointment, "id">
  >({
    client_id: clientId,
    user_id: currentUser?.id,
    date: "",
    time: "",
    duration: APPOINTMENT_DURATION,
    exam_name: "",
    exam_layout_id: null,
    note: "",
  });

  const [newClientFormData, setNewClientFormData] = useState<{
    first_name: string;
    last_name: string;
    phone_mobile: string;
    email: string;
    user_id?: number;
    date: string;
    time: string;
    duration: number;
    exam_name: string;
    exam_layout_id: number | null;
    note: string;
    confirmed?: boolean | null;
    arrived?: boolean | null;
  }>({
    first_name: "",
    last_name: "",
    phone_mobile: "",
    email: "",
    user_id: currentUser?.id,
    date: "",
    time: "",
    duration: APPOINTMENT_DURATION,
    exam_name: "",
    exam_layout_id: null as number | null,
    note: "",
  });

  React.useEffect(() => {
    if (editingAppointment) return;

    setAppointmentFormData((prev) =>
      prev.duration === APPOINTMENT_DURATION
        ? prev
        : { ...prev, duration: APPOINTMENT_DURATION },
    );
    setNewClientFormData((prev) =>
      prev.duration === APPOINTMENT_DURATION
        ? prev
        : { ...prev, duration: APPOINTMENT_DURATION },
    );
  }, [APPOINTMENT_DURATION, editingAppointment]);

  // Warn when the chosen time overlaps another appointment of the same examiner.
  const appointmentConflict = useAppointmentConflict(
    isAppointmentDialogOpen ? appointmentFormData : null,
    currentClinic?.id,
    editingAppointment?.id,
    APPOINTMENT_DURATION,
  );
  const newClientConflict = useAppointmentConflict(
    isNewClientDialogOpen ? newClientFormData : null,
    currentClinic?.id,
    undefined,
    APPOINTMENT_DURATION,
  );

  const [existingClientWarning, setExistingClientWarning] = useState<{
    show: boolean;
    clients: Client[];
    type: "name" | "phone" | "email" | "multiple";
  }>({
    show: false,
    clients: [],
    type: "name",
  });

  const allAppointments = React.useMemo(() => {
    const combined = [...optimisticAppointments, ...data];
    const seen = new Set<number>();
    const deduped: Appointment[] = [];
    for (const appt of combined) {
      if (typeof appt.id === "number") {
        if (seen.has(appt.id)) continue;
        seen.add(appt.id);
      }
      deduped.push(appt);
    }
    return deduped;
  }, [optimisticAppointments, data]);
  const columnFilterDefinitions = React.useMemo<ColumnFilterDefinition<Appointment>[]>(() => {
    const names = (values: (string | null | undefined)[]) =>
      Array.from(new Set(values.map((value) => value?.trim()).filter((value): value is string => Boolean(value))))
        .sort((a, b) => a.localeCompare(b, "he"))
        .map((value) => ({ value, label: value }));
    return [
      { key: "date", label: "תאריך", kind: "date", getValue: (appointment) => appointment.date },
      { key: "clinic", label: "companyClients.clinic", kind: "options", getValue: (appointment) => String(appointment.clinic_id ?? "__none__") },
      { key: "time", label: "שעה", kind: "text", getValue: (appointment) => appointment.time },
      ...(clientId === 0
        ? [{ key: "client", label: "לקוח", kind: "text" as const, getValue: (appointment: Appointment) => appointment.client_full_name }]
        : []),
      {
        key: "exam_name",
        label: "סוג בדיקה",
        kind: "options",
        options: names([...activeExamLayouts.map((layout) => layout.name), ...allAppointments.map((appointment) => appointment.exam_name)]),
        getValue: (appointment) => appointment.exam_name,
      },
      {
        key: "examiner",
        label: "בודק",
        kind: "options",
        options: names(users.map((user) => user.full_name || user.username)),
        getValue: (appointment) => String(appointment.user_id ?? ""),
      },
      { key: "note", label: "הערות", kind: "text", getValue: (appointment) => appointment.note },
    ];
  }, [activeExamLayouts, allAppointments, clientId, users]);

  const finalFilteredData = React.useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    return allAppointments.filter((appointment) => {
      if (
        !serverFiltered &&
        examTypeFilter !== ALL_FILTER_VALUE &&
        appointment.exam_name !== examTypeFilter
      ) {
        return false;
      }

      if (
        !serverFiltered &&
        dateScopeFilter !== ALL_FILTER_VALUE &&
        appointment.date
      ) {
        const appointmentDate = new Date(appointment.date);
        appointmentDate.setHours(0, 0, 0, 0);

        if (
          dateScopeFilter === "today" &&
          appointmentDate.getTime() !== today.getTime()
        ) {
          return false;
        }
        if (dateScopeFilter === "upcoming" && appointmentDate <= today) {
          return false;
        }
        if (dateScopeFilter === "past" && appointmentDate >= today) {
          return false;
        }
      }

      if (
        !serverFiltered &&
        !matchesColumnFilters(appointment, columnFilters.filters, columnFilterDefinitions)
      ) {
        return false;
      }

      const searchLower = serverFiltered
        ? ""
        : searchValue.toLowerCase().trim();
      if (!searchLower) {
        return true;
      }

      const searchableFields = [
        appointment.time || "",
        appointment.exam_name || "",
        appointment.note || "",
        appointment.client_full_name || "",
        appointment.examiner_name || "",
      ];

      return (
        searchableFields.some((field) =>
          field.toLowerCase().includes(searchLower),
        ) || DateSearchHelper.matchesDate(searchLower, appointment.date)
      );
    });
  }, [
    allAppointments,
    dateScopeFilter,
    examTypeFilter,
    searchValue,
    serverFiltered,
    columnFilters.filters,
    columnFilterDefinitions,
  ]);

  const uniqueExamTypes = React.useMemo(() => {
    const types = new Set(
      allAppointments.map((a) => a.exam_name).filter(Boolean),
    );
    return Array.from(types);
  }, [allAppointments]);

  const sortColumns = React.useMemo<SortColumns<Appointment>>(
    () => ({
      date: { getValue: (appointment) => appointment.date, type: "date" },
      time: { getValue: (appointment) => appointment.time },
      client: { getValue: (appointment) => appointment.client_full_name },
      exam_name: { getValue: (appointment) => appointment.exam_name },
      examiner: { getValue: (appointment) => String(appointment.user_id ?? "") },
      note: { getValue: (appointment) => appointment.note },
    }),
    [],
  );

  const dataToRender = React.useMemo(() => {
    return onSortChange
      ? finalFilteredData
      : sortRows(finalFilteredData, activeSort, sortColumns);
  }, [activeSort, finalFilteredData, onSortChange, sortColumns]);

  const resetAllForms = () => {
    setAppointmentFormData({
      client_id: clientId,
      user_id: currentUser?.id,
      date: "",
      time: "",
      duration: APPOINTMENT_DURATION,
      exam_name: "",
      exam_layout_id: null,
      note: "",
    });
    setNewClientFormData({
      first_name: "",
      last_name: "",
      phone_mobile: "",
      email: "",
      user_id: currentUser?.id,
      date: "",
      time: "",
      duration: APPOINTMENT_DURATION,
      exam_name: "",
      exam_layout_id: null,
      note: "",
    });
    setSelectedClient(null);
    setEditingAppointment(null);
    setExistingClientWarning({ show: false, clients: [], type: "name" });
  };

  const closeAllDialogs = () => {
    setIsAppointmentDialogOpen(false);
    setIsNewClientDialogOpen(false);
    setIsClientSelectOpen(false);
    resetAllForms();
    setTimeout(() => {
      cleanupModalArtifacts();
    }, 100);
  };

  const handleStartExam = () => {
    if (!appointmentFormData.client_id || !appointmentFormData.exam_layout_id) {
      toast.error("יש לבחור סוג בדיקה לפני התחלת בדיקה");
      return;
    }
    navigate({
      to: "/clients/$clientId/exams/new",
      params: { clientId: String(appointmentFormData.client_id) },
      search: { layoutId: String(appointmentFormData.exam_layout_id) },
    });
  };

  const openDirectAppointmentDialog = () => {
    resetAllForms();
    setIsAppointmentDialogOpen(true);
  };

  React.useEffect(() => {
    const loadUsersOnce = async () => {
      try {
        const data = await getAllUsers(undefined, true);
        setUsers(data || []);
      } catch {}
    };
    loadUsersOnce();
  }, []);

  React.useEffect(() => {
    if (!currentClinic?.id) {
      setActiveExamLayouts([]);
      return;
    }
    void getAllExamLayouts(currentClinic.id).then((layouts) =>
      setActiveExamLayouts(flattenActiveExamLayouts(layouts)),
    );
  }, [currentClinic?.id]);

  React.useEffect(() => {
    const handleOpenAppointmentModal = (e: CustomEvent) => {
      const appointmentId = e.detail?.appointmentId;
      if (appointmentId) {
        const appointment =
          dataToRender.find((a) => a.id === appointmentId) ||
          data.find((a) => a.id === appointmentId);
        if (appointment) {
          openEditDialog(appointment);
        }
      }
    };

    window.addEventListener(
      "openAppointmentModal",
      handleOpenAppointmentModal as EventListener,
    );
    return () =>
      window.removeEventListener(
        "openAppointmentModal",
        handleOpenAppointmentModal as EventListener,
      );
  }, [data]);

  const isVacation = (userId?: number, dateStr?: string) => {
    console.log("isVacation", userId, dateStr);
    if (!userId || !dateStr) return false;
    const u = users.find((x) => x.id === userId);
    if (!u) return false;
    const vacations = [
      ...(u.system_vacation_dates || []),
      ...(u.added_vacation_dates || []),
    ];
    console.log("vacations", vacations, vacations.includes(dateStr));
    return vacations.includes(dateStr);
  };

  const openNewClientDialog = () => {
    resetAllForms();
    setIsNewClientDialogOpen(true);
  };

  const openOldClientFlow = () => {
    resetAllForms();
    setIsClientSelectOpen(true);
  };

  const openEditDialog = (appointment: Appointment) => {
    setEditingAppointment(appointment);
    const draft = {
      client_id: appointment.client_id,
      user_id: appointment.user_id || currentUser?.id,
      date: appointment.date || "",
      time: appointment.time || "",
      duration: appointment.duration || APPOINTMENT_DURATION,
      exam_name: appointment.exam_name || "",
      exam_layout_id: appointment.exam_layout_id || null,
      note: appointment.note || "",
      confirmed: appointment.confirmed ?? null,
      arrived: appointment.arrived ?? null,
    };
    savedAppointment.current = stableSaveJson(draft);
    setAppointmentFormData(draft);
    setIsAppointmentDialogOpen(true);
  };

  const handleClientSelect = async (selectedClientId: number) => {
    try {
      const client = await getClientById(selectedClientId);
      if (client) {
        setSelectedClient(client);
        setAppointmentFormData((prev) => ({
          ...prev,
          client_id: selectedClientId,
          duration: APPOINTMENT_DURATION,
        }));
        setIsClientSelectOpen(false);
        setIsAppointmentDialogOpen(true);
      }
    } catch (error) {
      console.error("Error loading client:", error);
      toast.error("שגיאה בטעינת פרטי הלקוח");
    }
  };

  const handleSaveAppointment = async () => {
    if (isSavingAppointmentRef.current || appointmentSave.busy.current) return;
    if (editingAppointment && savedAppointment.current === stableSaveJson(appointmentFormData)) return;

    let optimisticAppointmentId: number | null = null;
    try {
      await appointmentSave.run(async () => {
      const dateStr = appointmentFormData.date;
      const userId = appointmentFormData.user_id;
      if (isVacation(userId, dateStr)) {
        toast.error("לא ניתן לקבוע תור ביום חופשה של המשתמש");
        return;
      }

      isSavingAppointmentRef.current = true;
      setIsSavingAppointment(true);

      if (editingAppointment) {
        const result = await updateAppointment({
          ...appointmentFormData,
          id: editingAppointment.id,
          client_id: appointmentFormData.client_id,
        }, changedAppointmentStatus(editingAppointment, appointmentFormData));
        if (result) {
          onAppointmentChange(result);
          toast.success("התור עודכן בהצלחה");
          setEditingAppointment(result);
          const savedForm = { ...appointmentFormData, confirmed: result.confirmed ?? null, arrived: result.arrived ?? null };
          setAppointmentFormData(savedForm);
          savedAppointment.current = stableSaveJson(savedForm);
        } else {
          throw new Error('save_failed');
        }
      } else {
        const examinerName = (() => {
          if (!appointmentFormData.user_id) return "";
          const u = users.find((x) => x.id === appointmentFormData.user_id);
          return (u?.full_name || u?.username || "").trim();
        })();

        const clientFullName = (() => {
          if (selectedClient?.first_name || selectedClient?.last_name) {
            const first = selectedClient?.first_name?.trim() || "";
            const last = selectedClient?.last_name?.trim() || "";
            return `${first} ${last}`.trim();
          }
          return "";
        })();

        // Optimistic create: add temporary appointment to the table immediately
        const tempId = -Date.now();
        optimisticAppointmentId = tempId;
        const tempAppointment: Appointment = {
          id: tempId,
          client_id: appointmentFormData.client_id,
          clinic_id: currentClinic?.id,
          user_id: appointmentFormData.user_id,
          date: appointmentFormData.date,
          time: appointmentFormData.time,
          duration: appointmentFormData.duration,
          exam_name: appointmentFormData.exam_name,
          exam_layout_id: appointmentFormData.exam_layout_id,
          note: appointmentFormData.note,
          examiner_name: examinerName,
          client_full_name: clientFullName,
        } as Appointment;
        setOptimisticAppointments((prev) => [tempAppointment, ...prev]);

        if (!clientFullName && appointmentFormData.client_id) {
          (async () => {
            try {
              const client = await getClientById(appointmentFormData.client_id);
              if (client) {
                const first = client.first_name?.trim() || "";
                const last = client.last_name?.trim() || "";
                const fullName = `${first} ${last}`.trim();
                if (fullName) {
                  setOptimisticAppointments((prev) =>
                    prev.map((a) =>
                      a.id === tempId
                        ? { ...a, client_full_name: fullName }
                        : a,
                    ),
                  );
                }
              }
            } catch {}
          })();
        }

        const result = await createAppointment({
          ...appointmentFormData,
          clinic_id: currentClinic?.id,
        });
        if (result) {
          toast.success("התור נוצר בהצלחה");
          const merged: Appointment = {
            ...(result as Appointment),
            examiner_name:
              (result as Appointment).examiner_name || examinerName,
            client_full_name:
              (result as Appointment).client_full_name || clientFullName,
          };
          setOptimisticAppointments((prev) =>
            prev.map((a) => (a.id === tempId ? merged : a)),
          );
          onAppointmentChange(merged);
          closeAllDialogs();
        } else {
          setOptimisticAppointments((prev) =>
            prev.filter((a) => a.id !== tempId),
          );
          toast.error(appointmentSaveErrorMessage("שגיאה ביצירת התור"));
        }
      }
      });
    } catch (error) {
      if (optimisticAppointmentId !== null) {
        setOptimisticAppointments((prev) =>
          prev.filter((a) => a.id !== optimisticAppointmentId),
        );
      }
      console.error("Error saving appointment:", error);
      toast.error(appointmentSaveErrorMessage("שגיאה בשמירת התור"));
    } finally {
      isSavingAppointmentRef.current = false;
      setIsSavingAppointment(false);
    }
  };

  useKeyboardSave({enabled:isAppointmentDialogOpen, isSaving:isSavingAppointment, onSave:handleSaveAppointment});

  const checkForExistingClients = async () => {
    if (
      !newClientFormData.first_name.trim() ||
      !newClientFormData.last_name.trim()
    ) {
      toast.error("שם פרטי ושם משפחה הם שדות חובה");
      return false;
    }

    try {
      const allClients = await getAllClients(currentClinic?.id);
      const existingClients: Client[] = [];
      let warningType: "name" | "phone" | "email" | "multiple" = "name";

      const nameMatches = allClients.filter(
        (client) =>
          client.first_name?.toLowerCase().trim() ===
            newClientFormData.first_name.toLowerCase().trim() &&
          client.last_name?.toLowerCase().trim() ===
            newClientFormData.last_name.toLowerCase().trim(),
      );

      const phoneMatches = newClientFormData.phone_mobile.trim()
        ? allClients.filter(
            (client) =>
              client.phone_mobile?.trim() ===
              newClientFormData.phone_mobile.trim(),
          )
        : [];

      const emailMatches = newClientFormData.email.trim()
        ? allClients.filter(
            (client) =>
              client.email?.toLowerCase().trim() ===
              newClientFormData.email.toLowerCase().trim(),
          )
        : [];

      const matchTypes = [];
      if (nameMatches.length > 0) {
        existingClients.push(...nameMatches);
        matchTypes.push("name");
      }
      if (phoneMatches.length > 0) {
        existingClients.push(...phoneMatches);
        matchTypes.push("phone");
      }
      if (emailMatches.length > 0) {
        existingClients.push(...emailMatches);
        matchTypes.push("email");
      }

      if (matchTypes.length > 1) {
        warningType = "multiple";
      } else if (matchTypes.length === 1) {
        warningType = matchTypes[0] as "name" | "phone" | "email";
      }

      if (existingClients.length > 0) {
        const uniqueClients = existingClients.filter(
          (client, index, self) =>
            index === self.findIndex((c) => c.id === client.id),
        );
        setExistingClientWarning({
          show: true,
          clients: uniqueClients,
          type: warningType,
        });
        return false;
      }

      return true;
    } catch (error) {
      console.error("Error checking for existing clients:", error);
      toast.error("שגיאה בבדיקת לקוחות קיימים");
      return false;
    }
  };

  const handleSaveNewClientAndAppointment = async (forceCreate = false) => {
    try {
      setIsSavingNewClientAppointment(true);
      if (!forceCreate) {
        const canProceed = await checkForExistingClients();
        if (!canProceed) {
          setIsSavingNewClientAppointment(false);
          return;
        }
      }

      if (isVacation(newClientFormData.user_id, newClientFormData.date)) {
        toast.error("לא ניתן לקבוע תור ביום חופשה של המשתמש");
        setIsSavingNewClientAppointment(false);
        return;
      }

      const newClient = await createClient({
        first_name: newClientFormData.first_name,
        last_name: newClientFormData.last_name,
        phone_mobile: newClientFormData.phone_mobile,
        email: newClientFormData.email,
        clinic_id: currentClinic?.id,
      });

      if (newClient && newClient.id) {
        const appointmentData = {
          client_id: newClient.id,
          clinic_id: currentClinic?.id,
          user_id: newClientFormData.user_id,
          date: newClientFormData.date,
          time: newClientFormData.time,
          duration: newClientFormData.duration,
          exam_name: newClientFormData.exam_name,
          exam_layout_id: newClientFormData.exam_layout_id,
          note: newClientFormData.note,
          confirmed: newClientFormData.confirmed ?? null,
          arrived: newClientFormData.arrived ?? null,
        };

        const result = await createAppointment(appointmentData);
        if (result) {
          toast.success("לקוח חדש ותור נוצרו בהצלחה");
          closeAllDialogs();
          onAppointmentChange(result);
        } else {
          toast.error(appointmentSaveErrorMessage("שגיאה ביצירת התור"));
        }
      } else {
        toast.error("שגיאה ביצירת הלקוח");
      }
    } catch (error) {
      console.error("Error creating client and appointment:", error);
      toast.error("שגיאה ביצירת לקוח ותור");
    } finally {
      setIsSavingNewClientAppointment(false);
    }
  };

  const handleUseExistingClient = async (existingClient: Client) => {
    try {
      if (isVacation(newClientFormData.user_id, newClientFormData.date)) {
        toast.error("לא ניתן לקבוע תור ביום חופשה של המשתמש");
        return;
      }
      const appointmentData = {
        client_id: existingClient.id!,
        clinic_id: currentClinic?.id,
        user_id: newClientFormData.user_id,
        date: newClientFormData.date,
        time: newClientFormData.time,
        duration: newClientFormData.duration,
        exam_name: newClientFormData.exam_name,
        exam_layout_id: newClientFormData.exam_layout_id,
        note: newClientFormData.note,
        confirmed: newClientFormData.confirmed ?? null,
        arrived: newClientFormData.arrived ?? null,
      };

      const result = await createAppointment(appointmentData);
      if (result) {
        toast.success("תור נוצר עם לקוח קיים בהצלחה");
        closeAllDialogs();
        onAppointmentChange(result);
      } else {
        toast.error(appointmentSaveErrorMessage("שגיאה ביצירת התור"));
      }
    } catch (error) {
      console.error("Error creating appointment with existing client:", error);
      toast.error("שגיאה ביצירת תור עם לקוח קיים");
    }
  };

  const handleDelete = (appointment: Appointment) => {
    setAppointmentToDelete(appointment);
    setIsDeleteModalOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (appointmentToDelete && appointmentToDelete.id !== undefined) {
      try {
        const deletedAppointmentId = appointmentToDelete.id;
        onAppointmentDeleted(deletedAppointmentId);
        const result = await deleteAppointment(deletedAppointmentId);
        if (result) {
          onAppointmentDeleted(deletedAppointmentId);
        } else {
          toast.error("שגיאה במחיקת התור");
          onAppointmentDeleteFailed();
        }
      } catch (error) {
        toast.error("שגיאה במחיקת התור");
        onAppointmentDeleteFailed();
      } finally {
        setAppointmentToDelete(null);
      }
    }
    setIsDeleteModalOpen(false);
  };

  const handleSendTestEmail = async (appointmentId: number) => {
    try {
      toast.info("שולח תזכורת...");
      const result =
        await window.electronAPI.emailSendTestReminder(appointmentId);
      if (result) {
        toast.success("תזכורת נשלחה בהצלחה");
      } else {
        toast.error("שגיאה בשליחת התזכורת");
      }
    } catch (error) {
      console.error("Error sending test email:", error);
      toast.error("שגיאה בשליחת התזכורת");
    }
  };

  const headerSelects = [
    {
      key: "date-scope",
      columnKey: "date",
      showInColumn: true,
      value: dateScopeFilter,
      onChange: handleDateScopeFilterChange,
      placeholder: t("tableExport.dates"),
      options: APPOINTMENT_DATE_SCOPE_OPTIONS.map(option => ({ ...option, label: t(option.value === ALL_FILTER_VALUE ? "tableExport.all" : `tableExport.value.${option.value}`) })),
      widthClassName: "w-[160px]",
    },
    {
      key: "exam-type",
      columnKey: "exam_name",
      value: examTypeFilter,
      onChange: handleExamTypeFilterChange,
      placeholder: t("tableExport.column.exam_name"),
      options: [
        { value: ALL_FILTER_VALUE, label: t("tableExport.all") },
        ...uniqueExamTypes.map((type) => ({
          value: type || "unknown",
          label: type || "unknown",
        })),
      ],
      widthClassName: "w-[190px]",
    },
  ]

  return (
    <ColumnFiltersProvider filters={columnFilters.filters} definitions={columnFilterDefinitions} onChange={columnFilters.setFilters} headerSelects={headerSelects}>
    <div
      className={
        fillHeight ? "flex min-h-0 flex-1 flex-col gap-2.5" : "space-y-2.5"
      }
      style={{ scrollbarWidth: "none" }}
    >
      <TableFiltersBar
          exportTable="appointments"
        searchValue={searchValue}
        onSearchChange={(value) =>
          onSearchChange ? onSearchChange(value) : setSearchQuery(value)
        }
        searchPlaceholder="חיפוש תורים…"
        filterSummary={<ActiveColumnFilters />}
        searchFields={searchFields}
        hasActiveFilters={Boolean(searchValue.trim()) || searchFieldsActive}
        onReset={() => {
          onResetSearchFields?.();
          if (onSearchChange) onSearchChange("");
          else setSearchQuery("");
        }}
        actions={
          clientId > 0 ? (
            <Button onClick={openDirectAppointmentDialog}>
              תור חדש
              <Plus className="mr-2 h-4 w-4" />
            </Button>
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button>
                  תור חדש <ChevronDown className="mr-2 h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={openNewClientDialog}>
                  <UserPlus className="ml-2 h-4 w-4" />
                  לקוח חדש
                </DropdownMenuItem>
                <DropdownMenuItem onClick={openOldClientFlow}>
                  <Users className="ml-2 h-4 w-4" />
                  לקוח קיים
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )
        }
      />

      {/* Client Select Modal */}
      <ClientSelectModal
        isOpen={isClientSelectOpen}
        onClientSelect={handleClientSelect}
        onClose={() => setIsClientSelectOpen(false)}
      />

      <NewClientAppointmentModal
        isOpen={isNewClientDialogOpen}
        onClose={closeAllDialogs}
        formData={newClientFormData}
        conflict={newClientConflict}
        users={users}
        examLayouts={activeExamLayouts}
        saving={isSavingNewClientAppointment}
        onChange={(field, value) => {
          if (field === "exam_layout_id") {
            const layout = activeExamLayouts.find((item) => item.id === value);
            setNewClientFormData((current) => ({
              ...current,
              exam_layout_id: layout?.id || null,
              exam_name: layout?.name || current.exam_name || "",
              duration: durationAfterLayoutChange(
                current.duration,
                current.exam_layout_id,
                layout?.id,
                activeExamLayouts,
                APPOINTMENT_DURATION,
              ),
            }));
            return;
          }
          setNewClientFormData((current) => ({ ...current, [field]: value }));
        }}
        onSave={() => handleSaveNewClientAndAppointment(false)}
        idPrefix="appointments-new-client-appointment"
      />

      {/* Appointment Modal */}
      <CustomModal
        isOpen={isAppointmentDialogOpen}
        onClose={() => !isSavingAppointment && closeAllDialogs()}
        title={
          editingAppointment
            ? "עריכת תור"
            : selectedClient
              ? `תור חדש - ${clientFullName(selectedClient)}`
              : "תור חדש"
        }
        className="w-md"
      >
        <fieldset disabled={isSavingAppointment} className="grid gap-4">
          {selectedClient && (
            <div className="rounded-md bg-gray-50 p-3 dark:bg-gray-800">
              <div className="text-sm font-medium">פרטי לקוח:</div>
              <div className="text-muted-foreground text-sm">
                {clientFullName(selectedClient)} •{" "}
                {selectedClient.phone_mobile}
              </div>
            </div>
          )}
          <AppointmentFormFields
            formData={appointmentFormData}
            conflict={appointmentConflict}
            users={users}
            examLayouts={activeExamLayouts}
            onChange={(field, value) => {
              if (field === "exam_layout_id") {
                const layout = activeExamLayouts.find(
                  (item) => item.id === value,
                );
                setAppointmentFormData((current) => ({
                  ...current,
                  exam_layout_id: layout?.id || null,
                  exam_name: layout?.name || current.exam_name || "",
                  duration: durationAfterLayoutChange(
                    current.duration,
                    current.exam_layout_id,
                    layout?.id,
                    activeExamLayouts,
                    APPOINTMENT_DURATION,
                  ),
                }));
                return;
              }
              setAppointmentFormData((current) => ({
                ...current,
                [field]: value,
              }));
            }}
            autoDefaultToCurrentUser={!editingAppointment}
            idPrefix="appointments-page"
          />
        </fieldset>
        <div className="mt-4 flex justify-start gap-2">
          {editingAppointment ? (
            <Button
              variant="secondary"
              onClick={handleStartExam}
              disabled={!appointmentFormData.exam_layout_id}
              title={
                !appointmentFormData.exam_layout_id
                  ? "יש לבחור סוג בדיקה"
                  : "התחל בדיקה"
              }
            >
              התחל בדיקה
              <Play className="h-4 w-4 -scale-x-100" />
            </Button>
          ) : null}
          <SaveStatus state={appointmentSave.state} onRetry={() => void handleSaveAppointment()}/>
          <Button
            onClick={handleSaveAppointment}
            disabled={isSavingAppointment}
          >
            שמור
          </Button>
          <Button
            variant="outline"
            onClick={closeAllDialogs}
            disabled={isSavingAppointment}
          >
            ביטול
          </Button>
        </div>
      </CustomModal>

      {/* Client Warning Modal */}
      <ClientWarningModal
        isOpen={existingClientWarning.show}
        onClose={() =>
          setExistingClientWarning({ show: false, clients: [], type: "name" })
        }
        clients={existingClientWarning.clients}
        warningType={existingClientWarning.type}
        onUseExistingClient={handleUseExistingClient}
        onCreateNewAnyway={() => handleSaveNewClientAndAppointment(true)}
      />

      <CustomModal
        isOpen={isDeleteModalOpen}
        onClose={() => setIsDeleteModalOpen(false)}
        title={t("trashMoveTitle")}
        description={t("trashMoveDescription", { item: appointmentToDelete?.exam_name || t("trashTypeAppointment") })}
        onConfirm={handleDeleteConfirm}
        confirmText={t("trashMoveConfirm")}
        cancelText={t("cancel")}
      />

      <div
        className={
          fillHeight
            ? "min-h-0 flex-1"
            : undefined
        }
      >
        <Table
          dir="rtl"
          containerClassName={
            fillHeight
              ? "h-full min-h-0 overflow-y-auto overscroll-contain"
              : "max-h-[70vh] overflow-y-auto overscroll-contain"
          }
          containerStyle={{ scrollbarWidth: "none" }}
          emptyState={
            !loading && dataToRender.length === 0 ? "לא נמצאו תורים" : undefined
          }
          showTrailingRowBorder={fillHeight}
        >
          <TableHeader className="bg-card sticky top-0">
            <TableRow>
              <SortableTableHead
                sortKey="date"
                sort={activeSort}
                onSortChange={handleSortChange}
                className="text-right"
              >
                תאריך
              </SortableTableHead>
              <ClinicTableHead />
              <SortableTableHead
                sortKey="time"
                sort={activeSort}
                onSortChange={handleSortChange}
                className="text-right"
              >
                שעה
              </SortableTableHead>
              {clientId === 0 && (
                <SortableTableHead
                  sortKey="client"
                  sort={activeSort}
                  onSortChange={handleSortChange}
                  className="text-right"
                >
                  לקוח
                </SortableTableHead>
              )}
              <SortableTableHead
                sortKey="exam_name"
                sort={activeSort}
                onSortChange={handleSortChange}
                className="text-right"
              >
                סוג בדיקה
              </SortableTableHead>
              <SortableTableHead
                sortKey="examiner"
                sort={activeSort}
                onSortChange={handleSortChange}
                className="text-right"
              >
                בודק
              </SortableTableHead>
              <SortableTableHead
                sortKey="note"
                sort={activeSort}
                onSortChange={handleSortChange}
                className="text-right"
              >
                הערות
              </SortableTableHead>
              <TableHead className="w-[50px] text-right"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading
              ? Array.from({ length: tableLoadingRowCount(pagination) }).map((_, i) => (
                  <TableRow key={i}><TableCell><Skeleton className="h-4 w-24" /></TableCell>
                    <TableCell>
                      <Skeleton className="my-2 h-4 w-[70%]" />
                    </TableCell>
                    <TableCell>
                      <Skeleton className="my-2 h-4 w-[70%]" />
                    </TableCell>
                    {clientId === 0 && (
                      <TableCell>
                        <Skeleton className="my-2 h-4 w-[70%]" />
                      </TableCell>
                    )}
                    <TableCell>
                      <Skeleton className="my-2 h-4 w-[70%]" />
                    </TableCell>
                    <TableCell>
                      <Skeleton className="my-2 h-4 w-[70%]" />
                    </TableCell>
                    <TableCell>
                      <Skeleton className="my-2 h-4 w-[70%]" />
                    </TableCell>
                    <TableCell>
                      <Skeleton className="my-2 h-4 w-[70%]" />
                    </TableCell>
                  </TableRow>
                ))
              : dataToRender.length > 0
                ? dataToRender.map((appointment) => (
                    <AppointmentTableRow
                      key={appointment.id}
                      appointment={appointment}
                      onEdit={openEditDialog}
                      onDelete={handleDelete}
                      onSendEmail={handleSendTestEmail}
                      clientId={clientId}
                    />
                  ))
                : null}
          </TableBody>
        </Table>
      </div>

      {pagination && (
        <TablePagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          hasMore={pagination.hasMore}
          onPageChange={pagination.setPage}
          loading={loading}
        />
      )}
    </div>
    </ColumnFiltersProvider>
  );
}

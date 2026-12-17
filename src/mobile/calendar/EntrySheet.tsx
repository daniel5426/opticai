import React from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Loader2, UserRound } from "lucide-react";
import { toast } from "sonner";
import { AppointmentStatusSwitches } from "@/components/appointments/appointment-status";
import { Button } from "@/components/ui/button";
import { useUser } from "@/contexts/UserContext";
import { MAX_APPOINTMENT_DURATION, MIN_APPOINTMENT_DURATION, durationAfterLayoutChange, findAppointmentConflict } from "@/lib/appointment-duration";
import { clientFullName } from "@/lib/client-name";
import { DuplicateClientSummary } from "@/components/ClientWarningModal";
import { useNewClientAppointment } from "@/hooks/client/useNewClientAppointment";
import { useRequestKey } from "@/hooks/shared/useRequestKey";
import { appointmentFormChanges, appointmentSaveErrorMessage, createAppointment, updateAppointment } from "@/lib/db/appointments-db";
import { saveCalendarEvent } from "@/lib/db/calendar-events-db";
import type { Client } from "@/lib/db/schema-interface";
import { cn } from "@/utils/tailwind";
import { PhoneField, PhoneSegments, PhoneSheet, phoneFieldClassName } from "../PhoneSheet";
import { ClientPicker } from "./ClientPicker";
import { clock, minutesOf, type CalendarItem } from "./day-layout";
import type { PhoneCalendar } from "./use-phone-calendar";

export type EntryDraft = { item?: CalendarItem; date: string; start: number };

const DURATIONS = [15, 30, 45, 60, 90, 120];
const EMPTY_CLIENT = { first_name: "", last_name: "", phone_mobile: "" };

/** Adds or edits an appointment or a general event. */
export function EntrySheet({ draft, calendar, onClose, onSaved }: {
  draft: EntryDraft;
  calendar: PhoneCalendar;
  onClose: () => void;
  onSaved: (date: string) => void;
}) {
  const { t } = useTranslation();
  const { currentUser } = useUser();
  const { item } = draft;
  const appointment = item?.kind === "appointment" ? item.source : undefined;
  const event = item?.kind === "event" ? item.source : undefined;
  const [kind, setKind] = React.useState<"appointment" | "event">(item?.kind ?? "appointment");
  const [client, setClient] = React.useState<Client | null>(() =>
    appointment ? calendar.clients.get(appointment.client_id) ?? { id: appointment.client_id } : null);
  const [newClient, setNewClient] = React.useState<typeof EMPTY_CLIENT | null>(null);
  const [choosing, setChoosing] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [initialStatus] = React.useState(() => {
    const current = calendar.appointments.find((row) => row.id === appointment?.id) ?? appointment;
    return { confirmed: current?.confirmed ?? null, arrived: current?.arrived ?? null };
  });
  const [form, setForm] = React.useState(() => ({
    date: item?.date ?? draft.date,
    time: clock(item?.start ?? draft.start),
    duration: item?.duration ?? calendar.defaultDuration,
    user_id: (item ? item.source.user_id : currentUser?.id) ?? undefined,
    exam_layout_id: appointment?.exam_layout_id ?? null,
    exam_name: appointment?.exam_name ?? "",
    note: appointment?.note ?? "",
    ...initialStatus,
    text: event?.text ?? "",
  }));
  // As it opened, so an edit saves only what the user changed.
  const [opened] = React.useState(form);
  const requestKey = useRequestKey();
  const newClientAppointment = useNewClientAppointment({
    open: true,
    clinicId: calendar.clinicId,
    onSaved: (created) => calendar.keep(created),
  });
  const set = (changes: Partial<typeof form>) => setForm((previous) => ({ ...previous, ...changes }));

  const isAppointment = kind === "appointment";
  const conflict = isAppointment ? findAppointmentConflict(form, calendar.appointments, appointment?.id, calendar.defaultDuration) : null;
  const conflictStart = minutesOf(conflict?.time) ?? 0;
  const clientReady = newClient ? Boolean(newClient.first_name.trim() && newClient.last_name.trim()) : Boolean(client?.id);
  const ready = Boolean(form.date && minutesOf(form.time) !== null && form.duration >= (isAppointment ? MIN_APPOINTMENT_DURATION : 5))
    && (isAppointment ? clientReady : Boolean(form.text.trim() || event?.from_google));
  const durations = DURATIONS.includes(form.duration) ? DURATIONS : [...DURATIONS, form.duration].sort((a, b) => a - b);

  const saveAppointment = async (): Promise<boolean> => {
    if (calendar.onVacation(form.user_id, form.date)) {
      toast.error(t("mobile.examinerOnVacation"));
      return false;
    }
    const { text: _text, ...fields } = form;
    if (newClient) return newClientAppointment.save(newClient, fields);
    const values = { ...fields, client_id: client!.id!, clinic_id: appointment?.clinic_id || calendar.clinicId };
    const saved = appointment
      ? await updateAppointment({ ...appointment, ...initialStatus }, appointmentFormChanges(
        { ...opened, client_id: appointment.client_id }, { ...fields, client_id: values.client_id }))
      : await createAppointment(values, requestKey.current());
    if (!saved) {
      toast.error(appointmentSaveErrorMessage(t("mobile.appointmentSaveFailed")));
      return false;
    }
    calendar.keep({ appointment: { ...appointment, ...values, ...saved }, client: client! });
    return true;
  };
  const saveEvent = async (): Promise<boolean> => {
    const { event: saved } = await saveCalendarEvent({
      ...event,
      clinic_id: event?.clinic_id ?? calendar.clinicId,
      user_id: event ? event.user_id : currentUser?.id ?? null,
      date: form.date,
      time: form.time,
      duration: form.duration,
      text: form.text.trim(),
    });
    if (!saved) {
      toast.error(t("calendarEventSaveFailed"));
      return false;
    }
    calendar.keep({ event: saved });
    return true;
  };
  const save = async () => {
    if (!ready || saving) return;
    setSaving(true);
    try {
      if (!(await calendar.whileSaving(isAppointment ? saveAppointment : saveEvent))) return;
      // A new client's appointment announces itself.
      if (!isAppointment || !newClient) toast.success(t(isAppointment ? "mobile.appointmentSaved" : "calendarEventSaved"), { id: "phone-calendar" });
      onSaved(form.date);
    } catch (error) {
      console.error("Error saving calendar entry:", error);
      toast.error(t(isAppointment ? "mobile.appointmentSaveFailed" : "calendarEventSaveFailed"));
    } finally {
      setSaving(false);
    }
  };

  if (choosing) {
    return (
      <PhoneSheet open onClose={() => setChoosing(false)} title={t("mobile.chooseClient")} bodyClassName="h-[75dvh]">
        <ClientPicker
          onPick={(picked) => {
            setClient(picked);
            setNewClient(null);
            setChoosing(false);
          }}
          onNew={(typed) => {
            setNewClient({ first_name: typed.firstName.trim(), last_name: typed.lastName.trim(), phone_mobile: typed.phone.trim() });
            setChoosing(false);
          }}
        />
      </PhoneSheet>
    );
  }

  const { question } = newClientAppointment;
  if (question) {
    return (
      <PhoneSheet
        open
        onClose={() => question.answer(null)}
        title={t("clientRecords.duplicates.title")}
        description={t("clientRecords.duplicates.description")}
        footer={
          <Button type="button" variant="outline" className="h-12 flex-1 rounded-lg text-base" onClick={() => question.answer("new")}>
            {t("clientRecords.duplicates.createAnyway")}
          </Button>
        }
      >
        <div className="space-y-2">
          {question.clients.map((match) => (
            <button key={match.id} type="button" onClick={() => question.answer(match)} className="bg-foreground/5 flex min-h-14 w-full items-center justify-between gap-3 rounded-lg px-3.5 py-2">
              <DuplicateClientSummary client={match} />
              <span className="text-primary shrink-0 text-sm font-medium">{t("clientRecords.duplicates.use")}</span>
            </button>
          ))}
        </div>
      </PhoneSheet>
    );
  }

  return (
    <PhoneSheet
      open
      onClose={onClose}
      locked={saving}
      title={t(item ? (isAppointment ? "mobile.editAppointment" : "calendarEventEditTitle") : "mobile.addToCalendar")}
      footer={
        <Button type="submit" form="phone-entry" disabled={!ready || saving} className="h-12 flex-1 rounded-lg text-base">
          {saving ? <Loader2 className="size-5 animate-spin" aria-label={t("loading")} /> : t(isAppointment ? "mobile.saveAppointment" : "mobile.saveEvent")}
        </Button>
      }
    >
      <form id="phone-entry" className="space-y-4" onSubmit={(submitEvent) => { submitEvent.preventDefault(); void save(); }}>
        {!item && (
          <PhoneSegments
            label={t("mobile.entryKind")}
            value={kind}
            onChange={setKind}
            options={[{ value: "appointment", label: t("mobile.appointment") }, { value: "event", label: t("calendarEventMenu") }]}
          />
        )}

        {isAppointment ? (
          <>
            <button type="button" onClick={() => setChoosing(true)} className="bg-foreground/5 flex min-h-14 w-full items-center gap-3 rounded-lg px-3.5 py-2 text-start">
              <UserRound className="text-muted-foreground size-5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className={cn("block truncate text-base", client || newClient ? "font-medium" : "text-muted-foreground")}>
                  {newClient ? t("mobile.newClient") : client ? clientFullName(client) || item?.title : t("mobile.chooseClient")}
                </span>
                {!newClient && client?.phone_mobile && <span className="text-muted-foreground block text-sm"><bdi dir="ltr">{client.phone_mobile}</bdi></span>}
              </span>
              {(client || newClient) && <span className="text-primary shrink-0 text-sm font-medium">{t("mobile.change")}</span>}
            </button>
            {newClient && (
              <div className="grid grid-cols-2 gap-3">
                <PhoneField label={t("mobile.firstName")} htmlFor="phone-first-name">
                  <input id="phone-first-name" className={phoneFieldClassName} value={newClient.first_name} required autoComplete="off" onChange={(change) => setNewClient({ ...newClient, first_name: change.target.value })} />
                </PhoneField>
                <PhoneField label={t("mobile.lastName")} htmlFor="phone-last-name">
                  <input id="phone-last-name" className={phoneFieldClassName} value={newClient.last_name} required autoComplete="off" onChange={(change) => setNewClient({ ...newClient, last_name: change.target.value })} />
                </PhoneField>
                <PhoneField label={t("mobile.mobilePhone")} htmlFor="phone-client-phone" className="col-span-2">
                  <input id="phone-client-phone" type="tel" inputMode="tel" dir="ltr" className={phoneFieldClassName} value={newClient.phone_mobile} autoComplete="off" onChange={(change) => setNewClient({ ...newClient, phone_mobile: change.target.value })} />
                </PhoneField>
              </div>
            )}
          </>
        ) : (
          <PhoneField label={t("calendarEventText")} htmlFor="phone-event-text">
            <textarea id="phone-event-text" rows={2} maxLength={2000} placeholder={t("calendarEventTextPlaceholder")} className={cn(phoneFieldClassName, "h-auto min-h-20 resize-none py-3")} value={form.text} onChange={(change) => set({ text: change.target.value })} />
          </PhoneField>
        )}

        <div className="grid grid-cols-[3fr_2fr] gap-3">
          <PhoneField label={t("calendarEventDate")} htmlFor="phone-entry-date">
            <input id="phone-entry-date" type="date" required className={phoneFieldClassName} value={form.date} onChange={(change) => set({ date: change.target.value })} />
          </PhoneField>
          <PhoneField label={t("calendarEventTime")} htmlFor="phone-entry-time">
            <input id="phone-entry-time" type="time" required className={phoneFieldClassName} value={form.time} onChange={(change) => set({ time: change.target.value.slice(0, 5) })} />
          </PhoneField>
        </div>

        {isAppointment && (
          <div className="grid grid-cols-2 gap-3">
            <PhoneField label={t("mobile.examType")} htmlFor="phone-exam-type">
              <select
                id="phone-exam-type"
                className={cn(phoneFieldClassName, "phone-select")}
                value={form.exam_layout_id ?? ""}
                onChange={(change) => {
                  const layout = calendar.layouts.find((candidate) => String(candidate.id) === change.target.value);
                  set({
                    exam_layout_id: layout?.id ?? null,
                    exam_name: layout?.name ?? "",
                    duration: durationAfterLayoutChange(form.duration, form.exam_layout_id, layout?.id, calendar.layouts, calendar.defaultDuration),
                  });
                }}
              >
                <option value="">{(!form.exam_layout_id && form.exam_name) || t("mobile.notChosen")}</option>
                {form.exam_layout_id && !calendar.layouts.some((layout) => layout.id === form.exam_layout_id) && <option value={form.exam_layout_id}>{form.exam_name}</option>}
                {calendar.layouts.map((layout) => <option key={layout.id} value={layout.id}>{layout.name}</option>)}
              </select>
            </PhoneField>
            <PhoneField label={t("mobile.examiner")} htmlFor="phone-examiner">
              <select id="phone-examiner" className={cn(phoneFieldClassName, "phone-select")} value={form.user_id ?? ""} onChange={(change) => set({ user_id: Number(change.target.value) || undefined })}>
                {!form.user_id && <option value="">{t("mobile.notChosen")}</option>}
                {calendar.users.filter((user) => user.id && (user.is_active !== false || user.id === form.user_id)).map((user) => (
                  <option key={user.id} value={user.id}>{user.full_name || user.username}</option>
                ))}
              </select>
            </PhoneField>
          </div>
        )}

        <div className="space-y-1.5">
          <span id="phone-duration" className="text-muted-foreground block text-sm">{t("mobile.durationMinutes")}</span>
          <div role="group" aria-labelledby="phone-duration" className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5">
            {durations.filter((minutes) => minutes <= MAX_APPOINTMENT_DURATION || minutes === form.duration).map((minutes) => (
              <button
                key={minutes}
                type="button"
                aria-pressed={form.duration === minutes}
                onClick={() => set({ duration: minutes })}
                className="bg-foreground/5 aria-pressed:bg-primary aria-pressed:text-primary-foreground min-h-11 min-w-14 shrink-0 rounded-lg px-3 text-base tabular-nums"
              >
                {minutes}
              </button>
            ))}
          </div>
        </div>

        {conflict && (
          <p role="alert" className="bg-destructive/10 text-destructive flex items-start gap-2 rounded-lg px-3.5 py-3 text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {(() => {
              const name = clientFullName(calendar.clients.get(conflict.client_id));
              const times = { client: name, start: clock(conflictStart), end: clock(conflictStart + (conflict.duration || calendar.defaultDuration)) };
              return t(name ? "appointmentSlotTaken" : "appointmentSlotTakenNoName", times);
            })()}
          </p>
        )}

        {isAppointment && (
          <>
            <PhoneField label={t("mobile.note")} htmlFor="phone-note">
              <textarea id="phone-note" rows={2} className={cn(phoneFieldClassName, "h-auto min-h-16 resize-none py-3")} value={form.note} onChange={(change) => set({ note: change.target.value })} />
            </PhoneField>
            <AppointmentStatusSwitches
              status={form}
              onChange={(field, value) => set({ [field]: value })}
              className="bg-foreground/5 divide-border/60 divide-y rounded-lg px-1.5 py-0.5 text-base [&_label]:min-h-12 [&_label]:hover:bg-transparent"
            />
          </>
        )}
      </form>
    </PhoneSheet>
  );
}

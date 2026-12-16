import React from "react";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { FileUser, Loader2, Pencil, Phone, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { deleteAppointment } from "@/lib/db/appointments-db";
import { deleteCalendarEvent } from "@/lib/db/calendar-events-db";
import { AppointmentStatusSwitches } from "@/components/appointments/appointment-status";
import { AppointmentReminder } from "@/components/client-messages/AppointmentReminder";
import { PhoneSheet } from "../PhoneSheet";
import { clock, type CalendarItem } from "./day-layout";
import type { PhoneCalendar } from "./use-phone-calendar";

const action = "bg-foreground/5 flex min-h-16 flex-col items-center justify-center gap-1 rounded-lg text-sm";

/** One appointment or event: what, when, with whom, and the things a manager does with it. */
export function ItemSheet({ item, dayLabel, calendar, onClose, onEdit }: {
  item: CalendarItem;
  dayLabel: string;
  calendar: PhoneCalendar;
  onClose: () => void;
  onEdit: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [confirming, setConfirming] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const isAppointment = item.kind === "appointment";
  const client = isAppointment ? calendar.clients.get(item.source.client_id) : undefined;
  // The sheet keeps the item it opened with; its status follows the saved appointment.
  const appointment = isAppointment ? calendar.appointments.find((row) => row.id === item.source.id) ?? item.source : undefined;

  const remove = async () => {
    setDeleting(true);
    const id = item.source.id!;
    const removed = await calendar.whileSaving(() => (isAppointment ? deleteAppointment(id) : deleteCalendarEvent(id)));
    setDeleting(false);
    if (!removed) {
      toast.error(t(isAppointment ? "mobile.deleteFailed" : "calendarEventDeleteFailed"));
      return;
    }
    calendar.keep(isAppointment ? { removeAppointment: id } : { removeEvent: id });
    // A deleted appointment goes to the trash, which shows its own message with an undo.
    if (!isAppointment) toast.success(t("calendarEventDeleted"));
    onClose();
  };

  return (
    <PhoneSheet
      open
      onClose={onClose}
      locked={deleting}
      title={item.title}
      description={<>{dayLabel} · <bdi dir="ltr" className="tabular-nums">{clock(item.start)}–{clock(item.start + item.duration)}</bdi></>}
      footer={confirming ? (
        <>
          <Button variant="outline" className="h-12 flex-1 rounded-lg text-base" disabled={deleting} onClick={() => setConfirming(false)}>{t("mobile.keepIt")}</Button>
          <Button variant="destructive" className="h-12 flex-1 rounded-lg text-base" disabled={deleting} onClick={() => void remove()}>
            {deleting ? <Loader2 className="size-5 animate-spin" aria-label={t("loading")} /> : t(isAppointment ? "mobile.deleteAppointment" : "calendarEventDelete")}
          </Button>
        </>
      ) : (
        <>
          <Button className="h-12 flex-1 rounded-lg text-base" onClick={onEdit}><Pencil className="size-4.5" aria-hidden="true" />{t("mobile.edit")}</Button>
          <Button variant="outline" className="text-destructive size-12 rounded-lg" aria-label={t(isAppointment ? "mobile.deleteAppointment" : "calendarEventDelete")} onClick={() => setConfirming(true)}>
            <Trash2 className="size-5" aria-hidden="true" />
          </Button>
        </>
      )}
    >
      <div className="space-y-4">
        {isAppointment && (
          <div className="grid grid-cols-2 gap-2">
            {client?.phone_mobile ? (
              <a href={`tel:${client.phone_mobile.replace(/[^\d+*#]/g, "")}`} className={action}>
                <Phone className="text-primary size-5" aria-hidden="true" /><bdi dir="ltr">{client.phone_mobile}</bdi>
              </a>
            ) : (
              <span className={`${action} text-muted-foreground`}><Phone className="size-5" aria-hidden="true" />{t("mobile.noPhone")}</span>
            )}
            <button type="button" className={action} onClick={() => {
              onClose();
              void navigate({ to: "/clients/$clientId", params: { clientId: String(item.source.client_id) }, search: { tab: "details" } });
            }}>
              <FileUser className="text-primary size-5" aria-hidden="true" />{t("mobile.clientFile")}
            </button>
          </div>
        )}
        {appointment && (
          <AppointmentStatusSwitches
            status={appointment}
            onChange={(field, value) => void calendar.setStatus(appointment, field, value)}
            className="bg-foreground/5 divide-border/60 divide-y rounded-lg px-1.5 py-0.5 text-base [&_label]:min-h-12 [&_label]:hover:bg-transparent"
          />
        )}
        <AppointmentReminder appointment={appointment} />
        {isAppointment && item.subtitle && <p className="text-base">{item.subtitle}</p>}
        {isAppointment && item.source.note && <p className="bg-foreground/5 rounded-lg px-3.5 py-3 text-base whitespace-pre-wrap">{item.source.note}</p>}
      </div>
    </PhoneSheet>
  );
}

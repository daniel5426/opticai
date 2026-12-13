import * as React from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";

import { DateInput } from "@/components/ui/date";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { TimeInput } from "@/components/ui/time";
import { UserSelect } from "@/components/ui/user-select";
import { Appointment, ExamLayout, User } from "@/lib/db/schema-interface";
import {
  MAX_APPOINTMENT_DURATION,
  MIN_APPOINTMENT_DURATION,
} from "@/lib/appointment-duration";
import { AppointmentStatusRow } from "@/components/appointments/appointment-status";

export type AppointmentFormValues = Pick<
  Appointment,
  "date" | "duration" | "exam_layout_id" | "exam_name" | "note" | "time" | "user_id" | "confirmed" | "arrived"
>;

function clockAfter(time: string | undefined, minutes: number): string {
  const [hours, mins] = (time || "0:0").split(":").map(Number);
  const total = (hours * 60 + mins + minutes) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function AppointmentFormFields({
  formData,
  users,
  examLayouts,
  onChange,
  autoDefaultToCurrentUser = false,
  idPrefix = "appointment",
  conflict = null,
}: {
  formData: AppointmentFormValues;
  users: User[];
  examLayouts: ExamLayout[];
  onChange: (
    field: keyof AppointmentFormValues,
    value: string | number | boolean | null | undefined,
  ) => void;
  autoDefaultToCurrentUser?: boolean;
  idPrefix?: string;
  /** Another appointment of the same examiner that overlaps the chosen time. */
  conflict?: Appointment | null;
}) {
  const { t } = useTranslation();
  const selectedLayoutId = formData.exam_layout_id
    ? String(formData.exam_layout_id)
    : "";

  return (
    <>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label
            htmlFor={`${idPrefix}-exam-layout`}
            className="block text-right"
          >
            סוג בדיקה
          </Label>
          <Select
            value={selectedLayoutId}
            onValueChange={(value) =>
              onChange("exam_layout_id", value ? Number(value) : null)
            }
          >
            <SelectTrigger
              id={`${idPrefix}-exam-layout`}
              className="w-full text-right"
            >
              <SelectValue
                placeholder={formData.exam_name || "בחר סוג בדיקה"}
              />
            </SelectTrigger>
            <SelectContent>
              {formData.exam_name && !formData.exam_layout_id ? (
                <SelectItem value="legacy-exam-name" disabled>
                  {formData.exam_name}
                </SelectItem>
              ) : null}
              {examLayouts.map((layout) => (
                <SelectItem key={layout.id} value={String(layout.id)}>
                  {layout.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-examiner`} className="block text-right">
            בודק
          </Label>
          <UserSelect
            value={formData.user_id}
            onValueChange={(userId) => onChange("user_id", userId)}
            users={users}
            autoDefaultToCurrentUser={autoDefaultToCurrentUser}
          />
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4">
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-time`} className="block text-right">
            שעה
          </Label>
          <TimeInput
            id={`${idPrefix}-time`}
            name="time"
            value={formData.time || ""}
            onChange={(event) => onChange("time", event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-duration`} className="block text-right">
            {t("appointmentDurationLabel")}
          </Label>
          <Input
            id={`${idPrefix}-duration`}
            name="duration"
            type="number"
            inputMode="numeric"
            min={MIN_APPOINTMENT_DURATION}
            max={MAX_APPOINTMENT_DURATION}
            step={5}
            dir="ltr"
            className="text-center tabular-nums"
            value={formData.duration ?? ""}
            onChange={(event) =>
              onChange(
                "duration",
                event.target.value === "" ? undefined : Number(event.target.value),
              )
            }
            onBlur={() => {
              if (!formData.duration) return;
              const clamped = Math.min(
                MAX_APPOINTMENT_DURATION,
                Math.max(MIN_APPOINTMENT_DURATION, Math.round(formData.duration)),
              );
              if (clamped !== formData.duration) onChange("duration", clamped);
            }}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-date`} className="block text-right">
            תאריך
          </Label>
          <DateInput
            name="date"
            value={formData.date || ""}
            onChange={(event) => onChange("date", event.target.value)}
            className="justify-end"
          />
        </div>
      </div>

      {conflict ? (
        <div
          role="alert"
          className="border-destructive/40 bg-destructive/10 text-destructive flex items-start gap-2 rounded-md border px-3 py-2 text-sm"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            {conflict.client_full_name
              ? t("appointmentSlotTaken", {
                  client: conflict.client_full_name,
                  start: conflict.time,
                  end: clockAfter(conflict.time, conflict.duration || 30),
                })
              : t("appointmentSlotTakenNoName", {
                  start: conflict.time,
                  end: clockAfter(conflict.time, conflict.duration || 30),
                })}
          </span>
        </div>
      ) : null}

      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-note`} className="block text-right">
          הערות
        </Label>
        <Textarea
          id={`${idPrefix}-note`}
          name="note"
          value={formData.note || ""}
          onChange={(event) => onChange("note", event.target.value)}
          dir="rtl"
        />
      </div>

      <AppointmentStatusRow status={formData} onChange={onChange} />
    </>
  );
}

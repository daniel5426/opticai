import { useEffect, useMemo, useState } from "react";

import { findAppointmentConflict } from "@/lib/appointment-duration";
import { getAppointmentsByDateRange } from "@/lib/db/appointments-db";
import { Appointment } from "@/lib/db/schema-interface";

type Candidate = Pick<Appointment, "date" | "time" | "duration" | "user_id">;

/**
 * The examiner's other appointment that overlaps an open form's date, time and duration.
 * Loads that day's appointments for forms that don't already have the calendar in memory.
 */
export function useAppointmentConflict(
  candidate: Candidate | null,
  clinicId: number | undefined,
  excludeId: number | undefined,
  fallbackDuration: number,
): Appointment | null {
  const day = candidate?.date?.slice(0, 10) || "";
  const [dayAppointments, setDayAppointments] = useState<Appointment[]>([]);

  useEffect(() => {
    setDayAppointments([]);
    if (!day || !clinicId) return;
    let cancelled = false;
    void getAppointmentsByDateRange(clinicId, day, day).then((rows) => {
      if (!cancelled) setDayAppointments(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [day, clinicId]);

  return useMemo(
    () =>
      candidate
        ? findAppointmentConflict(candidate, dayAppointments, excludeId, fallbackDuration)
        : null,
    [candidate, dayAppointments, excludeId, fallbackDuration],
  );
}

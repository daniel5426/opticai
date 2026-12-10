import { useEffect, useMemo, useState } from "react";

import { findAppointmentConflict } from "@/lib/appointment-duration";
import { apiClient } from "@/lib/api-client";
import { clientFullName } from "@/lib/client-name";
import { Appointment, Client } from "@/lib/db/schema-interface";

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
    void apiClient
      .getDashboardHome(clinicId, day, day)
      .then((response) => {
        const data = (response as { data?: { appointments?: Appointment[]; clients?: Client[] } }).data;
        const names = new Map((data?.clients || []).map((client) => [client.id, clientFullName(client)]));
        const rows = (data?.appointments || []).map((row) => ({
          ...row,
          client_full_name: row.client_full_name || names.get(row.client_id) || undefined,
        }));
        if (!cancelled) setDayAppointments(rows);
      })
      .catch(() => undefined);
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

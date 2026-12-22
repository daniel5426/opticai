import { useCallback, useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { flattenActiveExamLayouts } from "@/components/appointments/exam-layouts";
import { useUser } from "@/contexts/UserContext";
import { useLookupData } from "@/hooks/useLookupData";
import { layoutForExamType } from "@/lib/appointment-exam-type";
import { getAllExamLayouts, getExamLayoutById } from "@/lib/db/exam-layouts-db";
import type { Appointment, ExamLayout } from "@/lib/db/schema-interface";

const NO_LAYOUTS: ExamLayout[] = [];

// Changes made here refresh it at once (see App); the short stale time picks up other computers' changes.
const activeLayoutsQuery = (clinicId?: number) => ({
  queryKey: ["exam-layouts", "active", clinicId],
  queryFn: async () => flattenActiveExamLayouts(await getAllExamLayouts(clinicId!)),
  staleTime: 30_000,
});

/** The clinic's active exam layouts, shared by every appointment form and calendar. */
export function useActiveExamLayouts(clinicId?: number, enabled = true) {
  const { t } = useTranslation();
  const { data, isLoading, isError, refetch } = useQuery({ ...activeLayoutsQuery(clinicId), enabled: enabled && Boolean(clinicId) });
  const failed = isError && !data;
  useEffect(() => {
    if (failed) toast.error(t("saveStatus.loadError"), { id: "form-lists-load" });
  }, [failed, t]);
  return { layouts: data ?? NO_LAYOUTS, isLoading, refetch };
}

/** The appointment types the clinic added itself, without the ones its layouts already give. */
export function useOwnExamTypes() {
  const { data, createItem } = useLookupData("appointmentExamType");
  const names = useMemo(() => data.filter((item) => !item.layout_id).map((item) => item.name), [data]);
  return { names, createItem };
}

/** Opens a new exam with the appointment's layout, or says why it cannot: checked against the server's current layouts. */
export function useStartAppointmentExam() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { currentClinic } = useUser();
  const clinicId = currentClinic?.id;

  return useCallback(
    async (appointment: Pick<Appointment, "client_id" | "exam_layout_id" | "exam_name">): Promise<boolean> => {
      if (!appointment.client_id || (!appointment.exam_layout_id && !appointment.exam_name?.trim())) {
        toast.error(t("appointmentExamType.chooseFirst"));
        return false;
      }
      let layout: ExamLayout | undefined;
      try {
        const layouts = await queryClient.fetchQuery({ ...activeLayoutsQuery(clinicId), staleTime: 0 });
        layout = layoutForExamType(appointment, layouts);
        if (!layout && appointment.exam_layout_id) {
          // An old id of a layout that was merged into another one still leads to it.
          const merged = await getExamLayoutById(appointment.exam_layout_id);
          layout = layouts.find((item) => item.id === merged?.id);
        }
      } catch (error) {
        console.error("Error checking the appointment's exam layout:", error);
        toast.error(t("saveStatus.loadError"), { id: "form-lists-load" });
        return false;
      }
      if (!layout) {
        toast.error(t("appointmentExamType.noLayout", { name: appointment.exam_name?.trim() || "—" }), {
          id: "appointment-exam-no-layout",
          description: t("appointmentExamType.noLayoutHelp"),
          duration: 10_000,
        });
        return false;
      }
      void navigate({
        to: "/clients/$clientId/exams/new",
        params: { clientId: String(appointment.client_id) },
        search: { layoutId: String(layout.id) },
      });
      return true;
    },
    [clinicId, navigate, queryClient, t],
  );
}

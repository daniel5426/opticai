import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { SearchableSelect } from "@/components/ui/searchable-select";
import { useOwnExamTypes } from "@/hooks/useAppointmentExamTypes";
import { type AppointmentExamType, examTypeFromValue, examTypeKey, examTypeOptions } from "@/lib/appointment-exam-type";
import { ExamLayout } from "@/lib/db/schema-interface";

/** The appointment's type: searches the layouts and the clinic's own types, and adds a type that is not listed. */
export function AppointmentExamTypeField({
  id,
  type,
  examLayouts,
  onChange,
}: {
  id: string;
  type: AppointmentExamType;
  examLayouts: ExamLayout[];
  /** A layout fills its own name and length; any other type is no layout and a name. */
  onChange: (field: "exam_layout_id" | "exam_name", value: number | string | null) => void;
}) {
  const { t } = useTranslation();
  const { names, createItem } = useOwnExamTypes();
  const { options, value } = examTypeOptions(examLayouts, names, type);

  const choose = (next: string) => {
    const chosen = examTypeFromValue(next, examLayouts);
    onChange("exam_layout_id", chosen.exam_layout_id);
    if (!chosen.exam_layout_id) onChange("exam_name", chosen.exam_name);
  };

  const add = async (name: string) => {
    // The appointment takes the name at once, so saving it does not wait for the list.
    choose(`name:${name}`);
    try {
      await createItem(name);
      toast.success(t("appointmentExamType.added", { name }));
    } catch {
      toast.error(t("appointmentExamType.addFailed", { name }));
    }
  };

  return (
    <SearchableSelect
      id={id}
      searchable
      value={value}
      options={options}
      onValueChange={choose}
      showUnknown={false}
      placeholder={t("appointmentExamType.placeholder")}
      searchPlaceholder={t("appointmentExamType.search")}
      createLabel={(name) =>
        options.some((option) => examTypeKey(option.label) === examTypeKey(name)) ? undefined : t("appointmentExamType.add", { name })
      }
      onCreate={(name) => void add(name)}
    />
  );
}

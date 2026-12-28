import React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { useUser } from "@/contexts/UserContext";
import { useLookupData } from "@/hooks/useLookupData";
import type { OpticalExam } from "@/lib/db/schema-interface";
import { examNameToStore } from "@/lib/exam-names";
import { importedExamName } from "@/lib/opticplus-cards";
import { ROLE_LEVELS, isRoleAtLeast } from "@/lib/role-levels";

const nameKey = (name: string) => name.trim().toLowerCase();

/**
 * An exam's name while editing: chosen from the clinic's list (Settings, field data), or typed and added to it.
 * The exam keeps the name itself, so later changes to the list never change it.
 */
export function ExamNameField({
  exam,
  name,
  type,
  onChange,
  className,
  style,
}: {
  /** The exam as it was loaded. */
  exam?: Pick<OpticalExam, "test_name" | "type"> | null;
  name?: string;
  type?: string;
  onChange: (name: string) => void;
  className?: string;
  style?: React.CSSProperties;
}) {
  const { t } = useTranslation();
  const { currentUser } = useUser();
  const { data, createItem } = useLookupData("examName");
  // As on the server: a viewer cannot add to the list.
  const canAdd = isRoleAtLeast(currentUser?.role_level, ROLE_LEVELS.worker);

  const current = importedExamName(t, name, type)?.trim() ?? "";
  const loaded = importedExamName(t, exam?.test_name, exam?.type)?.trim() ?? "";
  // The exam's own names stay choices even when the list does not have them.
  const names = [...new Set([current, loaded, ...data.map((item) => item.name.trim())])].filter(Boolean);

  const choose = (next: string) => onChange(examNameToStore(t, next, exam));
  const create = async (typed: string) => {
    // The exam takes the name at once, so saving it does not wait for the list.
    choose(typed);
    if (!canAdd) return;
    try {
      await createItem(typed);
      toast.success(t("examList.names.added", { name: typed }));
    } catch {
      toast.error(t("examList.names.addFailed", { name: typed }));
    }
  };

  return (
    <div style={style} title={current}>
      <SearchableSelect
        searchable
        clearable={false}
        value={current}
        options={names.map((option) => ({ value: option, label: option }))}
        onValueChange={choose}
        aria-label={t("examName")}
        placeholder={t("examName")}
        searchPlaceholder={t("examList.names.search")}
        createLabel={(typed) =>
          names.some((option) => nameKey(option) === nameKey(typed)) ? undefined : t(canAdd ? "examList.names.add" : "examList.names.use", { name: typed })
        }
        onCreate={(typed) => void create(typed)}
        className={className}
      />
    </div>
  );
}

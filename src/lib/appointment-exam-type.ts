import type { Appointment, ExamLayout } from "@/lib/db/schema-interface";

/**
 * An appointment's type is an exam layout (its id and name) or a type the clinic added itself (a name
 * only). The name is kept on the appointment, so it survives the deletion of its layout or type.
 */
export type AppointmentExamType = Pick<Appointment, "exam_layout_id" | "exam_name">;

const LAYOUT = "layout:";
const NAME = "name:";

export const examTypeKey = (name?: string | null) => (name ?? "").trim().toLowerCase();

/** The active layout an appointment's exam opens with: its own, or one now carrying the type's name. */
export function layoutForExamType(type: AppointmentExamType, layouts: ExamLayout[]): ExamLayout | undefined {
  const own = type.exam_layout_id ? layouts.find((layout) => layout.id === type.exam_layout_id) : undefined;
  const name = examTypeKey(type.exam_name);
  return own ?? (name ? layouts.find((layout) => examTypeKey(layout.name) === name) : undefined);
}

/** The name to show in a calendar: a layout's current name, otherwise the one kept on the appointment. */
export function examTypeName(type: AppointmentExamType, layouts: ExamLayout[]): string | undefined {
  return layouts.find((layout) => type.exam_layout_id && layout.id === type.exam_layout_id)?.name || type.exam_name;
}

export function examTypeValue(type: AppointmentExamType, layouts: ExamLayout[]): string {
  const layout = layoutForExamType(type, layouts);
  if (layout) return `${LAYOUT}${layout.id}`;
  return type.exam_name?.trim() ? `${NAME}${type.exam_name.trim()}` : "";
}

/** Every choice: the active layouts, the clinic's own types, and the current type when it is no longer listed. */
export function examTypeOptions(layouts: ExamLayout[], ownNames: string[], current: AppointmentExamType) {
  const options = layouts.map((layout) => ({ value: `${LAYOUT}${layout.id}`, label: layout.name }));
  const taken = new Set(layouts.map((layout) => examTypeKey(layout.name)));
  for (const name of [...ownNames, current.exam_name ?? ""]) {
    const key = examTypeKey(name);
    if (!key || taken.has(key)) continue;
    taken.add(key);
    options.push({ value: `${NAME}${name.trim()}`, label: name.trim() });
  }
  // The current type matches its option even if the clinic writes the name in another case.
  const value = examTypeValue(current, layouts);
  const selected = options.find((option) => examTypeKey(option.value) === examTypeKey(value));
  return { options, value: selected?.value ?? "" };
}

/** What a chosen option stores on the appointment. */
export function examTypeFromValue(value: string, layouts: ExamLayout[]): Required<AppointmentExamType> {
  if (value.startsWith(LAYOUT)) {
    const layout = layouts.find((item) => String(item.id) === value.slice(LAYOUT.length));
    return { exam_layout_id: layout?.id ?? null, exam_name: layout?.name ?? "" };
  }
  return { exam_layout_id: null, exam_name: value.startsWith(NAME) ? value.slice(NAME.length) : "" };
}

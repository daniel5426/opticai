import { ADDITION_ADD_TYPE_LABELS, ORDER_GLASSES_TYPES, ORDER_GLASSES_TYPE_LABELS, normalizeOrderGlassesType } from "@/lib/addition-add-sources";

/**
 * The order card's glasses type choices come from the clinic's editable list (lookup_glasses_type).
 *
 * The order stores the chosen value itself in final-prescription.add_type: a built-in type keeps its
 * code ("far", "read", ...) so the addition logic and every reader keep working, and any other entry is
 * stored as its text. Renaming or deleting a list entry therefore never changes an existing order, and
 * an order whose value is not in the list still shows it, as an extra choice.
 */
export type GlassesTypeOption = { value: string; label: string; notInList?: boolean };

const CODE_BY_LABEL = new Map<string, string>(ORDER_GLASSES_TYPES.map((type) => [ORDER_GLASSES_TYPE_LABELS[type], type]));

const ADDITION_NAMES = new Set<string>(Object.values(ADDITION_ADD_TYPE_LABELS));

/** A list entry the exam's Addition card fills an ADD for (קרוב, ביניים, ביפוקל, מולטיפוקל): it cannot be deleted or renamed. */
export const isAdditionGlassesTypeName = (name: string): boolean => ADDITION_NAMES.has(name.trim());

/** What an order stores for a list entry: the built-in code for a built-in name, otherwise the name. */
export const glassesTypeValue = (name: string): string => {
  const trimmed = name.trim();
  return CODE_BY_LABEL.get(trimmed) ?? trimmed;
};

/** How a stored value reads: a built-in code by its name, anything else as written. */
export const glassesTypeLabel = (value: unknown): string => {
  const text = typeof value === "string" ? value.trim() : value == null ? "" : String(value);
  const type = normalizeOrderGlassesType(text);
  return type ? ORDER_GLASSES_TYPE_LABELS[type] : text;
};

/**
 * The choices to show: the clinic's list in its order (or the built-in types while the list is not
 * available), plus the order's own value when the list does not have it.
 */
export function glassesTypeOptions(listNames: string[] | undefined, current: unknown): GlassesTypeOption[] {
  const names = listNames ?? ORDER_GLASSES_TYPES.map((type) => ORDER_GLASSES_TYPE_LABELS[type]);
  const options: GlassesTypeOption[] = [];
  for (const name of names) {
    const value = glassesTypeValue(name);
    if (value && !options.some((option) => option.value === value)) options.push({ value, label: name.trim() });
  }
  const stored = typeof current === "string" ? current.trim() : current == null ? "" : String(current);
  if (stored) {
    const value = normalizeOrderGlassesType(stored) ?? stored;
    if (!options.some((option) => option.value === value)) options.push({ value, label: glassesTypeLabel(value), notInList: true });
  }
  return options;
}

/** The value the select should show for a stored add_type ("" when none). */
export const glassesTypeSelectValue = (current: unknown): string => {
  const stored = typeof current === "string" ? current.trim() : current == null ? "" : String(current);
  return normalizeOrderGlassesType(stored) ?? stored;
};

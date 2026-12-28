import { inputSyncManager } from "./OptimizedInputs"

export function copyEyeRowFields<T extends Record<string, any>>(
  data: T,
  onChange: (field: keyof T, value: string) => void,
  fromEye: "R" | "L",
) {
  inputSyncManager.flush()

  const sourcePrefix = fromEye === "R" ? "r_" : "l_"
  const targetPrefix = fromEye === "R" ? "l_" : "r_"

  Object.keys(data).forEach((field) => {
    if (!field.startsWith(sourcePrefix)) return

    const targetField = `${targetPrefix}${field.slice(2)}` as keyof T
    const value = data[field]
    if (value !== undefined) {
      onChange(targetField, String(value ?? ""))
    }
  })

  // Both eyes now have the same PD, so the combined one is twice it.
  for (const pd of ["pd", "pd_far", "pd_close"]) {
    const value = data[`${sourcePrefix}${pd}`]
    if (value === undefined) continue
    const eye = parseFloat(String(value ?? ""))
    onChange(`comb_${pd}` as keyof T, eye ? (eye * 2).toFixed(1) : "")
  }
}

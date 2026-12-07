/**
 * Shows imported OptiTech exams through the system's own exam cards.
 *
 * The migration already stores most OptiTech values in canonical cards (final-prescription,
 * addition, uncorrected-va, old-refraction, contact-lens-*, schirmer-test, notes). This
 * read-time adapter moves the few remaining values that have a native home into it, without
 * changing their meaning, and lays the exam out like a native one. Values with no native home
 * stay on the OptiTech cards (optitech-prescription / -examination / -contact-measurements),
 * which render them in the native R/L grid style. Nothing is dropped: a value is only removed
 * from its OptiTech card when the same value is placed in a native card.
 */

type Bucket = Record<string, any>
type CardDef = { id: string; type: string; title?: string }

const PRESCRIPTION = "optitech-prescription"
const EXAMINATION = "optitech-examination"
const MEASUREMENTS = "optitech-contact-measurements"

// OptiTech stores acuity as the 6/x denominator ("9.5-R"); the system cards expect "6/9.5-R".
const BARE_ACUITY = /^\d[^/]*$/
const ACUITY_FIELDS: Record<string, string[]> = {
  "uncorrected-va": ["r_fv", "l_fv"],
  "final-prescription": ["r_va", "l_va", "comb_va"],
  "old-refraction": ["r_va", "l_va", "comb_va"],
  "contact-lens-exam": ["r_va", "l_va", "comb_va"],
}

const present = (value: unknown) =>
  value != null && !["", "null", "none", "nan"].includes(String(value).trim().toLowerCase())

/** "+5.25" → 5.25 so number inputs show it; text that is not a plain number stays as is. */
export function toNativeNumber(value: unknown): unknown {
  const text = String(value ?? "").trim().replace(",", ".")
  return /^[-+]?\d+(?:\.\d+)?$/.test(text) ? Number(text) : value
}

export function toNativeAcuity(value: unknown): unknown {
  return typeof value === "string" && BARE_ACUITY.test(value.trim()) ? `6/${value.trim()}` : value
}

const componentOf = (key: string) =>
  Object.keys(ACUITY_FIELDS).find((type) => key === type || key.startsWith(`${type}-`))

export const isOptitechGlassesData = (data: Bucket) =>
  (PRESCRIPTION in data || EXAMINATION in data) &&
  ["final-prescription", "addition", "uncorrected-va"].some((key) => key in data) &&
  !Object.keys(data).some((key) => key.startsWith("contact-lens-"))

export const isOptitechContactData = (data: Bucket) =>
  MEASUREMENTS in data || (EXAMINATION in data && "contact-lens-exam" in data)

/** OptiTech objective refraction rows (autorefractor / retinoscopy) → the Objective card. */
const OBJECTIVE_FIELDS = { Sph: "sph", Cyl: "cyl", Ax: "ax" } as const

function moveRetinoscopyToObjective(data: Bucket) {
  const records = Object.keys(data).filter((key) => key.startsWith(PRESCRIPTION) && data[key]?.source_section === "retinoscopy-record")
  records.forEach((key, recordIndex) => {
    const block: Bucket = { ...data[key] }
    // A record holds up to two measurements: RefSphR… and RefSphR2….
    const slots = new Set<string>()
    for (const field of Object.keys(block)) {
      const match = field.match(/^Ref(?:Sph|Cyl|Ax)[RL](\d*)$/)
      if (match && present(block[field])) slots.add(match[1])
    }
    for (const slot of [...slots].sort()) {
      const cardId = `objective-optitech-${recordIndex + 1}${slot ? `-${slot}` : ""}`
      const target = `objective-${cardId}`
      if (data[target]) continue
      const objective: Bucket = {
        layout_instance_id: block.layout_instance_id,
        card_instance_id: cardId,
      }
      for (const [source, field] of Object.entries(OBJECTIVE_FIELDS)) {
        for (const eye of ["R", "L"] as const) {
          const name = `Ref${source}${eye}${slot}`
          if (!present(block[name])) continue
          objective[`${eye.toLowerCase()}_${field}`] = toNativeNumber(block[name])
          delete block[name]
        }
      }
      data[target] = objective
    }
    data[key] = block
  })
}

/** OptiTech contact-lens keratometry (rH / rV / AxH) → the contact-lens keratometer card. */
const KERATOMETRY_FIELDS = { rH: "rh", rV: "rv", AxH: "ax" } as const

function moveKeratometry(data: Bucket) {
  const source = data[MEASUREMENTS]
  if (!source || data["keratometer-contact-lens"]) return
  const block: Bucket = { ...source }
  const target: Bucket = { layout_instance_id: block.layout_instance_id, card_instance_id: "keratometer-contact-lens-1" }
  let moved = false
  for (const [name, field] of Object.entries(KERATOMETRY_FIELDS)) {
    for (const eye of ["R", "L"] as const) {
      const value = block[`${name}${eye}`]
      if (!present(value) || typeof toNativeNumber(value) !== "number") continue
      target[`${eye.toLowerCase()}_${field}`] = toNativeNumber(value)
      delete block[`${name}${eye}`]
      moved = true
    }
  }
  for (const eye of ["r", "l"] as const) {
    const h = Number(target[`${eye}_rh`]), v = Number(target[`${eye}_rv`])
    if (h > 0 && v > 0) {
      // Same derivation as the contact-lens keratometer card (337.5 keratometric index).
      const cyl = 337.5 / h - 337.5 / v
      target[`${eye}_avg`] = Number(((h + v) / 2).toFixed(2))
      target[`${eye}_cyl`] = Number(cyl.toFixed(2))
    }
  }
  if (!moved) return
  data[MEASUREMENTS] = block
  data["keratometer-contact-lens"] = target
}

/** The prescription's VA and High have canonical storage but no column on the native card; keep them bound on the OptiTech card. */
function ensureHiddenPrescriptionBindings(data: Bucket) {
  const prescription = data["final-prescription"]
  if (!prescription) return
  const wanted: Record<string, string> = { VAR: "r_va", VAL: "l_va", VA: "comb_va", HighR: "r_high", HighL: "l_high" }
  const block: Bucket = { ...(data[PRESCRIPTION] || { layout_instance_id: prescription.layout_instance_id, card_instance_id: `${PRESCRIPTION}-1` }) }
  const bindings: Bucket = { ...(block.bindings || {}) }
  let changed = false
  for (const [source, field] of Object.entries(wanted)) {
    if (!present(prescription[field]) || bindings[source] || present(block[source])) continue
    bindings[source] = { component: "final-prescription", field }
    changed = true
  }
  if (!changed) return
  data[PRESCRIPTION] = { ...block, bindings }
}

/** Returns a copy of an OptiTech exam's data, with every value that has a native card placed in it. */
export function adaptOptitechExamData(input: Bucket): Bucket {
  const data: Bucket = { ...input }
  for (const [key, value] of Object.entries(data)) {
    const component = componentOf(key)
    if (!component || !value || typeof value !== "object") continue
    const next = { ...value }
    for (const field of ACUITY_FIELDS[component]) {
      if (field in next) next[field] = toNativeAcuity(next[field])
    }
    data[key] = next
  }
  if (isOptitechGlassesData(data)) {
    moveRetinoscopyToObjective(data)
    ensureHiddenPrescriptionBindings(data)
  }
  if (isOptitechContactData(data)) moveKeratometry(data)
  return data
}

/** Native cards first, in the order an optometrist reads a glasses or contact-lens exam. */
const GLASSES_ORDER = ["uncorrected-va", "objective", "final-prescription", "addition", PRESCRIPTION, EXAMINATION, "old-refraction", "notes"]
const CONTACT_ORDER = [
  "keratometer-contact-lens", "contact-lens-diameters", "schirmer-test", "contact-lens-exam", "contact-lens-details",
  "contact-lens-order", MEASUREMENTS, EXAMINATION, "notes",
]

/** Orders an OptiTech exam's cards like a native exam and drops OptiTech cards that hold only empty source codes. */
export function orderOptitechNativeCards<T extends CardDef>(cardDefs: T[], data: Bucket): T[] {
  const order = isOptitechContactData(data) ? CONTACT_ORDER : isOptitechGlassesData(data) ? GLASSES_ORDER : null
  if (!order) return cardDefs
  const blockOf = (card: T) => data[`${card.type}-${card.id}`] ?? data[card.type]
  const visible = cardDefs.filter((card) =>
    !card.type.startsWith("optitech-") || optitechVisibleFields(blockOf(card) || {}).length > 0,
  )
  const rank = (card: T) => {
    const index = order.indexOf(card.type)
    return index < 0 ? order.length : index
  }
  return visible
    .map((card, index) => ({ card, index }))
    .sort((a, b) => rank(a.card) - rank(b.card) || a.index - b.index)
    .map(({ card }) => card)
}

const METADATA = new Set([
  "id", "tab_index", "layout_instance_id", "source_layout_instance_id", "card_instance_id", "card_id", "bindings",
  "source_section", "source_table", "source_provenance", "source_labels", "title",
])

/** OptiTech writes "no selection" lookups (bases, retinoscopy type/distance, tint, prism) as code 0. */
const isEmptySourceCode = (field: string, value: unknown) =>
  String(value).trim() === "0" && /Base|RetTypeId|RetDistId|Tint|^Pr[RL]$|ClensSol\w*Id/.test(field)

/** The fields an OptiTech card shows: stored values (minus empty source codes) and bound canonical values. */
export function optitechVisibleFields(block: Bucket): string[] {
  const stored = Object.entries(block)
    .filter(([field, value]) => {
      if (METADATA.has(field) || field.startsWith("__")) return false
      if (typeof value !== "string" && typeof value !== "number") return false
      return present(value) && !isEmptySourceCode(field, value)
    })
    .map(([field]) => field)
  return [...new Set([...stored, ...Object.keys(block.bindings || {})])]
}

/** Measures OptiTech keeps per eye, even when only one eye has a value. */
const EYE_MEASURES = new Set(["PH", "VA", "High", "AddPris", "AddBase", "Amsler", "NPA", "IOP", "Pris", "Base", "Sph", "Cyl", "Ax", "FV", "PFV", "PHigh", "PMul", "Shir"])

export type OptitechEyeColumn = { measure: string; R?: string; L?: string; C?: string }
export type OptitechCardLayout = { eyeColumns: OptitechEyeColumn[]; singles: string[] }

/**
 * Splits an OptiTech card's fields into R/L columns (PHR + PHL → "PH", with "VA" as the
 * combined value of VAR/VAL) and single fields, keeping the source order.
 */
export function optitechCardLayout(fields: string[]): OptitechCardLayout {
  const names = new Set(fields)
  const columns = new Map<string, OptitechEyeColumn>()
  const eyeField = new Map<string, { measure: string; eye: "R" | "L" }>()
  for (const field of fields) {
    const match = field.match(/^(.+?)([RL])(\d*)$/)
    if (!match) continue
    const [, base, eye, slot] = match
    const other = `${base}${eye === "R" ? "L" : "R"}${slot}`
    if (!names.has(other) && !EYE_MEASURES.has(base)) continue
    eyeField.set(field, { measure: `${base}${slot}`, eye: eye as "R" | "L" })
  }
  const singles: string[] = []
  for (const field of fields) {
    const eye = eyeField.get(field)
    if (eye) {
      const column = columns.get(eye.measure) ?? { measure: eye.measure }
      column[eye.eye] = field
      columns.set(eye.measure, column)
    }
  }
  for (const field of fields) {
    if (eyeField.has(field)) continue
    const column = columns.get(field)
    if (column && !column.C) column.C = field
    else singles.push(field)
  }
  return { eyeColumns: [...columns.values()], singles }
}

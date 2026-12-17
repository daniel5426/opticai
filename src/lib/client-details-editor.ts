import { Client } from "@/lib/db/schema-interface"
import { SaveStopped } from "@/lib/save-error-message"
import type { AppLocale } from "@/localization/locale"

export const CLIENT_HEALTH_FUNDS: Record<string, string[]> = {
  "כללית": ["רגיל", "מושלם זהב", "מושלם פלטינום"],
  "מכבי": ["רגיל", "זהב", "שלי"],
  "מאוחדת": ["רגיל", "עדיף", "שיא"],
  "לאומית": ["רגיל", "כסף", "זהב"],
}

export const CLIENT_GENDER_OPTIONS = ["זכר", "נקבה", "אחר"]

const GENDER_VALUE_MAP: Record<string, string> = {
  male: "זכר",
  m: "זכר",
  female: "נקבה",
  f: "נקבה",
  other: "אחר",
}

const CLIENT_GENDER_LABELS: Record<string, Record<AppLocale, string>> = {
  "זכר": { he: "זכר", en: "male", fr: "homme" },
  "נקבה": { he: "נקבה", en: "female", fr: "femme" },
  "אחר": { he: "אחר", en: "other", fr: "autre" },
}

const HEALTH_FUND_VALUE_MAP: Record<string, string> = {
  clalit: "כללית",
  "כללית": "כללית",
  maccabi: "מכבי",
  "מכבי": "מכבי",
  meuhedet: "מאוחדת",
  "מאוחדת": "מאוחדת",
  leumit: "לאומית",
  "לאומית": "לאומית",
}

export function getClientStatusOptions(healthFund?: string | null) {
  const normalizedHealthFund = normalizeHealthFund(healthFund)
  return normalizedHealthFund ? CLIENT_HEALTH_FUNDS[normalizedHealthFund] || [] : []
}

export function normalizeGender(value?: string | null) {
  return normalizeOptionValue(value, GENDER_VALUE_MAP, CLIENT_GENDER_OPTIONS)
}

/** Presents a persisted Hebrew gender value in the active interface locale. */
export function getClientGenderLabel(value: string | null | undefined, locale: AppLocale) {
  const normalized = normalizeGender(value)
  return CLIENT_GENDER_LABELS[normalized]?.[locale] || normalized
}

export function normalizeHealthFund(value?: string | null) {
  return normalizeOptionValue(value, HEALTH_FUND_VALUE_MAP, Object.keys(CLIENT_HEALTH_FUNDS))
}

export function normalizeClientForDraft(client: Client): Client {
  return trimClientStrings({
    ...client,
    gender: normalizeGender(client.gender),
    health_fund: normalizeHealthFund(client.health_fund),
    status: normalizeFreeText(client.status),
  })
}

/** The client fields a form can change. */
const CLIENT_FIELDS = [
  "first_name", "last_name", "gender", "national_id", "date_of_birth", "health_fund", "status",
  "address_city", "address_street", "address_number", "postal_code",
  "phone_home", "phone_work", "phone_mobile", "additional_phone", "fax", "email",
  "service_center", "file_creation_date", "membership_end", "service_end", "price_list", "discount_percent",
  "blocked_checks", "blocked_credit", "send_notifications", "sorting_group", "referring_party", "file_location",
  "occupation", "notes", "hidden_note", "profile_picture", "family_id", "family_role",
] as const

/** The client form as it is sent: trimmed, with stored option values and a numeric discount, or null when empty. */
export function clientFormValues(client: Client): Client {
  const values = normalizeClientForDraft(client) as Record<string, unknown>
  for (const field of CLIENT_FIELDS) if (values[field] === "") values[field] = null
  if (typeof values.discount_percent === "string") values.discount_percent = Number(values.discount_percent)
  return values as Client
}

/** What the user changed. Old spellings of a gender or health fund, shown in their current form, are not an edit. */
export function changedClientFields(loaded: Client, draft: Client) {
  const before = clientFormValues(loaded)
  const after = clientFormValues(draft)
  return { draft: after, fields: CLIENT_FIELDS.filter(field => (before[field] ?? null) !== (after[field] ?? null)) }
}

/** The client discount is stored as a whole number. Anything else is named, so it never blocks the form unexplained. */
export function requireWholeDiscount(client: Client) {
  if (client.discount_percent != null && !Number.isInteger(client.discount_percent)) throw new SaveStopped("clientRecords.wholeDiscount")
}

export function shouldClearStatusForHealthFund(status: unknown, healthFund: unknown) {
  const normalizedStatus = normalizeFreeText(status)
  if (!normalizedStatus) return false
  return !getClientStatusOptions(String(healthFund || "")).includes(normalizedStatus)
}

export function serializeClientDraftForUnsavedChanges(client: Client | null | undefined) {
  return JSON.stringify(sortClientValue(client || {}))
}

function normalizeOptionValue(
  value: string | null | undefined,
  valueMap: Record<string, string>,
  allowedValues: string[]
) {
  const rawValue = normalizeFreeText(value)
  if (!rawValue) return ""
  if (allowedValues.includes(rawValue)) return rawValue
  return valueMap[rawValue.toLowerCase()] || rawValue
}

function normalizeFreeText(value: unknown) {
  return typeof value === "string" ? value.trim() : ""
}

function trimClientStrings(client: Client): Client {
  return Object.fromEntries(
    Object.entries(client).map(([key, value]) => [
      key,
      typeof value === "string" ? value.trim() : value,
    ])
  ) as Client
}

function sortClientValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortClientValue).filter(item => item !== undefined)
  }

  if (value && typeof value === "object") {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((acc, key) => {
        const child = sortClientValue((value as Record<string, unknown>)[key])
        if (child !== undefined) acc[key] = child
        return acc
      }, {})
  }

  if (typeof value === "string") {
    const trimmed = value.trim()
    return trimmed === "" ? undefined : trimmed
  }

  return value
}

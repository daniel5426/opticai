import { useCallback, useEffect, useRef, useState } from "react"
import { TABLE_SEARCH_DEBOUNCE_MS } from "@/lib/list-page-search"

/** Dedicated client search fields shared by the client-based list pages. Keys are the URL params. */
export const CLIENT_SEARCH_KEYS = ["firstName", "lastName", "idNumber", "phone"] as const
export type ClientSearchKey = (typeof CLIENT_SEARCH_KEYS)[number]
export type ClientSearchFields = Record<ClientSearchKey, string>

export const EMPTY_CLIENT_SEARCH: ClientSearchFields = { firstName: "", lastName: "", idNumber: "", phone: "" }

const API_KEYS: Record<ClientSearchKey, "first_name" | "last_name" | "national_id" | "phone"> = {
  firstName: "first_name",
  lastName: "last_name",
  idNumber: "national_id",
  phone: "phone",
}

const MAX_LENGTH = 100

function readString(value: unknown) {
  if (typeof value === "number") return String(value)
  return typeof value === "string" ? value.slice(0, MAX_LENGTH) : ""
}

/** Route `validateSearch` helper: the fields as strings, empty when absent. */
export function parseClientSearchFields(search: Record<string, unknown>): ClientSearchFields {
  return {
    firstName: readString(search.firstName),
    lastName: readString(search.lastName),
    idNumber: readString(search.idNumber),
    phone: readString(search.phone),
  }
}

export function trimClientSearch(fields: ClientSearchFields): ClientSearchFields {
  return {
    firstName: fields.firstName.trim(),
    lastName: fields.lastName.trim(),
    idNumber: fields.idNumber.trim(),
    phone: fields.phone.trim(),
  }
}

export function hasClientSearch(fields: ClientSearchFields) {
  return CLIENT_SEARCH_KEYS.some((key) => fields[key].trim() !== "")
}

export function sameClientSearch(a: ClientSearchFields, b: ClientSearchFields) {
  return CLIENT_SEARCH_KEYS.every((key) => a[key].trim() === b[key].trim())
}

/** The filled fields keyed as the backend export request expects them. */
export function clientSearchExportFields(fields: ClientSearchFields) {
  const trimmed = trimClientSearch(fields)
  return Object.fromEntries(
    CLIENT_SEARCH_KEYS.filter((key) => trimmed[key]).map((key) => [API_KEYS[key], trimmed[key]]),
  ) as Partial<Record<(typeof API_KEYS)[ClientSearchKey], string>>
}

/** Query params for the list endpoints (`client_first_name`, …); empty fields are left out. */
export function clientSearchApiParams(fields: ClientSearchFields | undefined) {
  if (!fields) return {}
  return Object.fromEntries(
    Object.entries(clientSearchExportFields(fields)).map(([key, value]) => [`client_${key}`, value]),
  ) as Record<string, string>
}

/** Appends the filled fields to a URLSearchParams. */
export function appendClientSearchParams(params: URLSearchParams, fields: ClientSearchFields | undefined) {
  for (const [key, value] of Object.entries(clientSearchApiParams(fields))) params.set(key, value)
}

/** One string identifying a free-text search plus the client fields, for stale-response checks. */
export function tableSearchKey(q: string | undefined, fields: ClientSearchFields) {
  const trimmed = trimClientSearch(fields)
  const fieldPart = CLIENT_SEARCH_KEYS.map((key) => trimmed[key]).join("\u0001")
  return fieldPart.replace(/\u0001/g, "") ? `${(q || "").trim()}\u0002${fieldPart}` : (q || "").trim()
}

/** The URL search values for the fields: filled ones as strings, empty ones removed. */
export function clientSearchUrlValues(fields: ClientSearchFields) {
  const trimmed = trimClientSearch(fields)
  return Object.fromEntries(CLIENT_SEARCH_KEYS.map((key) => [key, trimmed[key] || undefined])) as Partial<ClientSearchFields>
}

/**
 * The typed values of the fields, committed (trimmed) after a short pause so results follow typing
 * without a request per key press. External changes to `committed` (back button, links) are adopted.
 */
export function useClientSearchFields(committed: ClientSearchFields, commit: (fields: ClientSearchFields) => void) {
  const [values, setValues] = useState<ClientSearchFields>(committed)
  const commitRef = useRef(commit)
  commitRef.current = commit

  const { firstName, lastName, idNumber, phone } = committed
  useEffect(() => {
    const next = { firstName, lastName, idNumber, phone }
    setValues((current) => (sameClientSearch(current, next) ? current : next))
  }, [firstName, lastName, idNumber, phone])

  useEffect(() => {
    if (sameClientSearch(values, { firstName, lastName, idNumber, phone })) return
    const timeout = window.setTimeout(() => commitRef.current(trimClientSearch(values)), TABLE_SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timeout)
  }, [values, firstName, lastName, idNumber, phone])

  const setField = useCallback((key: ClientSearchKey, value: string) => {
    setValues((current) => ({ ...current, [key]: value.slice(0, MAX_LENGTH) }))
  }, [])

  const clear = useCallback(() => setValues(EMPTY_CLIENT_SEARCH), [])

  return { values, setField, clear }
}

const digitsOf = (value: unknown) => String(value ?? "").replace(/\D/g, "")

/** Digits a phone must contain: no separators, no leading 0 and no +972/00972 prefix (as the backend). */
export function normalizePhoneSearch(value: string) {
  let digits = digitsOf(value)
  if (digits.startsWith("00")) digits = digits.slice(2)
  if (digits.startsWith("972") && digits.length > 9) digits = digits.slice(3)
  return digits.replace(/^0+/, "")
}

function israeliIdCheckDigitValid(digits: string) {
  if (!digits || digits.length > 9) return false
  const sum = digits.padStart(9, "0").split("").reduce((total, character, index) => {
    const product = Number(character) * (index % 2 === 0 ? 1 : 2)
    return total + (product > 9 ? product - 9 : product)
  }, 0)
  return sum % 10 === 0
}

type SearchableClient = { first_name?: string | null; last_name?: string | null; national_id?: string | null; phone_mobile?: string | null; phone_home?: string | null; phone_work?: string | null; additional_phone?: string | null }

/** The backend's client field match, for clients already on screen (e.g. current family members). */
export function clientMatchesSearch(client: SearchableClient, fields: ClientSearchFields) {
  const { firstName, lastName, idNumber, phone } = trimClientSearch(fields)
  const contains = (value: unknown, part: string) => String(value ?? "").toLowerCase().includes(part.toLowerCase())
  if (firstName && !contains(client.first_name, firstName)) return false
  if (lastName && !contains(client.last_name, lastName)) return false
  if (idNumber) {
    const typed = digitsOf(idNumber)
    if (!typed) {
      if (!contains(client.national_id, idNumber)) return false
    } else {
      const wanted = typed.replace(/^0+/, "")
      const stored = digitsOf(client.national_id).replace(/^0+/, "")
      const withoutCheckDigit = wanted.length >= 6 && israeliIdCheckDigitValid(typed) ? wanted.slice(0, -1).replace(/^0+/, "") : ""
      if (wanted ? !(stored.includes(wanted) || (withoutCheckDigit && stored === withoutCheckDigit)) : stored !== "") return false
    }
  }
  if (phone) {
    const wanted = normalizePhoneSearch(phone)
    const phones = [client.phone_mobile, client.phone_home, client.phone_work, client.additional_phone].map(digitsOf)
    if (!wanted || !phones.some((stored) => stored.includes(wanted))) return false
  }
  return true
}

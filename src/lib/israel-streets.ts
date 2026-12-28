/**
 * Streets of Israel, read live from the Population and Immigration Authority's lists on data.gov.il, which the
 * Authority keeps updating. Only a city's code is sent. The lists hold no postal codes.
 */
const API = "https://data.gov.il/api/3/action/datastore_search";
/** רשימת ישובים בישראל - מתעדכן */
const CITIES_RESOURCE = "5c78e9fa-c2e2-4771-93ff-7f400a12f7ba";
/** רשימת רחובות בישראל - קובץ עם סינונימיים - מתעדכן */
const STREETS_RESOURCE = "bf185c7f-1a4e-4662-88c5-fa118a244bda";
/** The code of a "street" that stands for the whole settlement. */
const WHOLE_SETTLEMENT = 9000;
const TIMEOUT_MS = 15_000;

export interface Street {
  name: string;
  /** Other names people use for it: "ז'בוטינסקי" for "ז'בוטינסקי זאב". */
  aliases: string[];
}

/** Compares names whatever their quotes, hyphens and spaces: כפר חב"ד, כפר חבד. */
export const normalizePlaceName = (name: string) =>
  name.replace(/["'`´׳״‘’“”]/g, "").replace(/[-־–—()./\s]+/g, " ").trim().toLowerCase();

const clean = (name: unknown) => String(name ?? "").replace(/\s+/g, " ").trim();

async function readList(resource: string, fields: string[], filters?: Record<string, unknown>): Promise<unknown[][]> {
  const query = new URLSearchParams({ resource_id: resource, fields: fields.join(","), records_format: "lists", limit: "32000" });
  if (filters) query.set("filters", JSON.stringify(filters));
  const response = await fetch(`${API}?${query}`, { signal: AbortSignal.timeout(TIMEOUT_MS), credentials: "omit", referrerPolicy: "no-referrer" });
  if (!response.ok) throw new Error(`data.gov.il ${response.status}`);
  const body = await response.json();
  if (!body?.success || !Array.isArray(body.result?.records)) throw new Error("data.gov.il: unexpected answer");
  return body.result.records;
}

/** Every settlement's code by its normalized name. */
export async function loadCityCodes(): Promise<Map<string, number>> {
  const rows = await readList(CITIES_RESOURCE, ["סמל_ישוב", "שם_ישוב"]);
  return new Map(rows.map(([code, name]) => [normalizePlaceName(clean(name)), Number(code)]));
}

/** A city's streets by their official names, in alphabetical order. */
export async function loadStreets(cityCode: number): Promise<Street[]> {
  const rows = await readList(STREETS_RESOURCE, ["street_name", "official_code", "street_name_status"], { city_code: cityCode });
  const streets = new Map<number, Street>();
  const aliases: [number, string][] = [];
  for (const [rawName, rawCode, status] of rows) {
    const name = clean(rawName);
    const code = Number(rawCode);
    if (!name || code === WHOLE_SETTLEMENT) continue;
    if (status === "official") streets.set(code, { name, aliases: [] });
    else aliases.push([code, name]);
  }
  for (const [code, name] of aliases) streets.get(code)?.aliases.push(name);
  return [...streets.values()].sort((a, b) => a.name.localeCompare(b.name, "he"));
}

/** Streets matching what was typed, best first: a name that starts with it, then a word that does, then the rest. */
export function searchStreets(streets: Street[], typed: string, limit = 50): Street[] {
  const term = normalizePlaceName(typed);
  if (!term) return streets.slice(0, limit);
  const rank = (name: string) => {
    const text = normalizePlaceName(name);
    if (text === term) return 0;
    if (text.startsWith(term)) return 1;
    if (text.includes(` ${term}`)) return 2;
    return text.includes(term) ? 4 : Infinity;
  };
  return streets
    // Another name for the street counts a little less than its own.
    .map((street) => ({ street, score: Math.min(rank(street.name), ...street.aliases.map((alias) => rank(alias) + 0.5)) }))
    .filter(({ score }) => score < Infinity)
    .sort((a, b) => a.score - b.score)
    .slice(0, limit)
    .map(({ street }) => street);
}

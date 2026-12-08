/**
 * OptiTech's "מרשמים קודמים" window: each previous-prescription row of a glasses exam holds two
 * retinoscopy sets and one previous glasses prescription with its comment.
 *
 * The importer spread a row over three kinds of blocks, all kept on the exam:
 * - "optitech-prescription-previous-N": the row's raw fields per slot ("…1", then "…2");
 * - "optitech-prescription-retinoscopy-N": a retinoscopy set, with its row's PrevId and slot;
 * - "old-refraction-old-refraction-1-optitech-N": the decoded prescription, when it had one.
 * This regroups them by row. A piece whose row cannot be told for sure stays on its own card.
 */

type Block = Record<string, unknown>

export interface OptitechPreviousPrescription {
  /** Data key of the row's old-refraction tab (Sph, Cyl, Ax, Pris, Base, VA, Add). */
  rx?: string
  /** Data keys of the row's raw slot blocks (comment, PH, PD). */
  slots: string[]
  /** Data keys of the row's retinoscopy records, by set. */
  retinoscopy: Partial<Record<1 | 2, string>>
}

const PREFIX = "optitech-prescription-"
const PREVIOUS = /^optitech-prescription-optitech-prescription-previous-(\d+)$/
const RETINOSCOPY = /^optitech-prescription-optitech-prescription-retinoscopy-(\d+)$/
const OLD_REFRACTION_TAB = /^old-refraction-old-refraction-1-optitech-(\d+)$/
const GLASSES_TEST = "optitech-prescription-optitech-prescription-glasses-check"
const METADATA = new Set(["layout_instance_id", "card_instance_id", "source_section", "source_provenance"])
// The glasses-check box's values that made the importer put it first among the old-refraction tabs.
const GLASSES_TEST_REFRACTION = /^P(Sph|Cyl|Ax|Pris|VA|Read|J)[RL]?$|^PBase[RL]$/

const byNumber = (pattern: RegExp, keys: string[]) =>
  keys.filter((key) => pattern.test(key)).sort((a, b) => Number(a.match(pattern)![1]) - Number(b.match(pattern)![1]))

const filled = (value: unknown) => value != null && String(value).trim() !== ""

const asBlock = (value: unknown): Block => (value && typeof value === "object" ? (value as Block) : {})

export function optitechPreviousPrescriptions(data: Record<string, unknown>): OptitechPreviousPrescription[] {
  const keys = Object.keys(data)
  const tagged = taggedRows(data, keys)
  if (tagged) return tagged

  // A slot-1 block opens a row; the slot-2 block after it belongs to the same row.
  const rows: OptitechPreviousPrescription[] = []
  for (const key of byNumber(PREVIOUS, keys)) {
    const fields = Object.keys(asBlock(data[key])).filter((field) => !METADATA.has(field))
    if (!rows.length || fields.some((field) => field.endsWith("1"))) rows.push({ slots: [], retinoscopy: {} })
    rows[rows.length - 1].slots.push(key)
  }
  if (!rows.length) return rows

  // Rows come in PrevId order, so the retinoscopy records' PrevIds name the rows in the same order
  // when every row has one.
  const records = byNumber(RETINOSCOPY, keys).map((key) => {
    const provenance = asBlock(asBlock(data[key]).source_provenance)
    return { key, prevId: String(provenance.PrevId ?? ""), slot: Number(provenance.slot) }
  })
  const prevIds = [...new Set(records.map((record) => record.prevId))].sort((a, b) => Number(a) - Number(b))
  if (rows.length === 1 || prevIds.length === rows.length) {
    for (const record of records) {
      const row = rows[rows.length === 1 ? 0 : prevIds.indexOf(record.prevId)]
      if ((record.slot === 1 || record.slot === 2) && !row.retinoscopy[record.slot]) row.retinoscopy[record.slot] = record.key
    }
  }

  // The tabs list the glasses-check box first (when it had a refraction), then each row that had a
  // prescription. Only when every row has one is it certain which tab is whose.
  const tabs = byNumber(OLD_REFRACTION_TAB, keys)
  const offset = glassesTestTab(data) ? 1 : 0
  if (tabs.length - offset === rows.length) rows.forEach((row, index) => (row.rx = tabs[offset + index]))

  return rows
}

/**
 * Newer imports name each slot block's row (PrevId) and old-refraction tab, so every piece is
 * placed for sure. Older imports carry no tag; the caller then infers the rows.
 */
function taggedRows(data: Record<string, unknown>, keys: string[]): OptitechPreviousPrescription[] | null {
  const slots = byNumber(PREVIOUS, keys).map((key) => ({ key, tag: asBlock(asBlock(data[key]).source_provenance) }))
  if (!slots.length || slots.some(({ tag }) => !filled(tag.PrevId))) return null
  const rows = new Map<string, OptitechPreviousPrescription>()
  for (const { key, tag } of slots) {
    const prevId = String(tag.PrevId)
    const row = rows.get(prevId) ?? { slots: [], retinoscopy: {} }
    rows.set(prevId, row)
    row.slots.push(key)
    const tab = `old-refraction-old-refraction-1-${tag.old_refraction_tab}`
    if (filled(tag.old_refraction_tab) && tab in data) row.rx = tab
  }
  for (const key of byNumber(RETINOSCOPY, keys)) {
    const provenance = asBlock(asBlock(data[key]).source_provenance)
    const row = rows.get(String(provenance.PrevId ?? ""))
    const slot = Number(provenance.slot)
    if (row && (slot === 1 || slot === 2) && !row.retinoscopy[slot]) row.retinoscopy[slot] = key
  }
  return [...rows.values()]
}

/** Whether the glasses-check box's refraction is the first old-refraction tab. */
function glassesTestTab(data: Record<string, unknown>) {
  return Object.entries(asBlock(data[GLASSES_TEST])).some(
    ([field, value]) => GLASSES_TEST_REFRACTION.test(field) && filled(value) && !(field.startsWith("PBase") && String(value).trim() === "0"),
  )
}

/**
 * True when every OptiTech old-refraction tab is shown elsewhere on the glasses card: the first
 * by the glasses-check box, the rest by their previous-prescription rows. The card can then step aside.
 */
export function optitechOldRefractionCovered(data: Record<string, unknown>, rows = optitechPreviousPrescriptions(data)) {
  const tabs = byNumber(OLD_REFRACTION_TAB, Object.keys(data))
  if (!tabs.length) return false
  const shown = new Set(rows.map((row) => row.rx).filter(Boolean))
  if (glassesTestTab(data)) shown.add(tabs[0])
  return tabs.every((tab) => shown.has(tab))
}

/** Layout card ids ("type:id") the previous-prescriptions section shows, so their own cards step aside. */
export function optitechPreviousPrescriptionCards(rows: OptitechPreviousPrescription[]) {
  return new Set(
    rows.flatMap((row) => [...row.slots, ...Object.values(row.retinoscopy)]).map((key) => `optitech-prescription:${key.slice(PREFIX.length)}`),
  )
}

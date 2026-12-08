/**
 * OptiTech's "מרשמים קודמים" window: each previous-prescription row of a glasses exam holds two
 * retinoscopy sets and one previous glasses prescription with its comment.
 *
 * The importer spread a row over three kinds of blocks, all kept on the exam:
 * - "optitech-prescription-previous-N": the row's raw fields per slot ("…1", then "…2");
 * - "optitech-prescription-retinoscopy-N": a retinoscopy set, with its row's PrevId and slot;
 * - "old-refraction-old-refraction-1-optitech-N": the decoded prescription, when it had one.
 * This groups explicitly tagged rows. The original cards retain editing and any fields outside the summary.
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

const PREVIOUS = /^optitech-prescription-optitech-prescription-previous-(\d+)$/
const RETINOSCOPY = /^optitech-prescription-optitech-prescription-retinoscopy-(\d+)$/

const byNumber = (pattern: RegExp, keys: string[]) =>
  keys.filter((key) => pattern.test(key)).sort((a, b) => Number(a.match(pattern)![1]) - Number(b.match(pattern)![1]))

const filled = (value: unknown) => value != null && String(value).trim() !== ""

const asBlock = (value: unknown): Block => (value && typeof value === "object" ? (value as Block) : {})

/** Legacy imports lack a reliable link between their raw fields and old-refraction tabs. */
export function optitechPreviousPrescriptions(data: Record<string, unknown>): OptitechPreviousPrescription[] {
  const keys = Object.keys(data)
  const slots = byNumber(PREVIOUS, keys).map((key) => ({ key, tag: asBlock(asBlock(data[key]).source_provenance) }))
  if (!slots.length || slots.some(({ tag }) => !filled(tag.PrevId))) return []
  const rows = new Map<string, OptitechPreviousPrescription>()
  for (const { key, tag } of slots) {
    const prevId = String(tag.PrevId)
    const row = rows.get(prevId) ?? { slots: [], retinoscopy: {} }
    rows.set(prevId, row)
    row.slots.push(key)
    const tab = `old-refraction-old-refraction-1-${tag.old_refraction_tab}`
    if (Number(tag.slot) === 1 && filled(tag.old_refraction_tab) && tab in data) row.rx = tab
  }
  for (const key of byNumber(RETINOSCOPY, keys)) {
    const provenance = asBlock(asBlock(data[key]).source_provenance)
    const row = rows.get(String(provenance.PrevId ?? ""))
    const slot = Number(provenance.slot)
    if (row && (slot === 1 || slot === 2) && !row.retinoscopy[slot]) row.retinoscopy[slot] = key
  }
  return [...rows.values()]
}

/** Data keys of the slot blocks the glasses card's section shows, so their own cards step aside. */
export function optitechPreviousSlotKeys(rows: OptitechPreviousPrescription[]) {
  return new Set(rows.flatMap((row) => row.slots))
}

const OLD_REFRACTION_TAB_PREFIX = "old-refraction-old-refraction-1-"
const OLD_REFRACTION_TAB = /^old-refraction-old-refraction-1-optitech-(\d+)$/
const GLASSES_TEST = "optitech-prescription-optitech-prescription-glasses-check"
// The glasses-check box's values that made the importer give it the first old-refraction tab.
const GLASSES_TEST_REFRACTION = /^P(Sph|Cyl|Ax|Pris|VA|Read|J)[RL]?$|^PBase[RL]$/

/** Whether the glasses-check box's refraction is the first old-refraction tab. */
function glassesTestTab(data: Record<string, unknown>) {
  return Object.entries(asBlock(data[GLASSES_TEST])).some(
    ([field, value]) => GLASSES_TEST_REFRACTION.test(field) && filled(value) && !(field.startsWith("PBase") && String(value).trim() === "0"),
  )
}

/**
 * True when every OptiTech old-refraction tab is shown elsewhere on the glasses card: the first by
 * the glasses-check box, the rest by their tagged previous-prescription rows. Old Refraction can then
 * step aside. Untagged imports never qualify while they have previous rows, nor a card with a tab of
 * the user's own.
 */
export function optitechOldRefractionCovered(data: Record<string, unknown>, rows = optitechPreviousPrescriptions(data)) {
  // Any tab of the card counts, so one the user added keeps the card visible.
  const allTabs = Object.keys(data).filter((key) => key.startsWith(OLD_REFRACTION_TAB_PREFIX))
  const tabs = byNumber(OLD_REFRACTION_TAB, allTabs)
  if (!tabs.length || tabs.length !== allTabs.length) return false
  const shown = new Set(rows.map((row) => row.rx).filter(Boolean))
  if (glassesTestTab(data) && !shown.has(tabs[0])) shown.add(tabs[0])
  return tabs.every((tab) => shown.has(tab))
}

import { describe, expect, it } from "vitest"
import {
  adaptOptitechExamData,
  optitechCardLayout,
  optitechVisibleFields,
  orderOptitechNativeCards,
} from "@/lib/optitech-native-view"

// Shape of a real migrated OptiTech glasses check (values altered).
const glasses = () => ({
  "final-prescription": {
    layout_instance_id: 7, card_instance_id: "final-prescription-1",
    r_sph: 5.25, l_sph: 4, r_cyl: -1, l_cyl: -1, r_ax: 90, l_ax: 75,
    r_va: "9.5-R", l_va: "6+R", comb_va: "5-R", comb_pd_far: 55, r_high: 25, l_high: 25,
  },
  "uncorrected-va": { layout_instance_id: 7, r_fv: "12", l_fv: "6/9" },
  "old-refraction-old-refraction-1-optitech-1": {
    layout_instance_id: 7, card_id: "old-refraction-1", card_instance_id: "optitech-1", r_sph: 5.75, r_va: "9.5-",
  },
  "notes-notes-1": { layout_instance_id: 7, card_instance_id: "notes-1", note: "R עצלה" },
  "optitech-examination": { layout_instance_id: 7, card_instance_id: "optitech-examination-1", ReCheckDate: "2025-12-22", CTD: "0", CTN: "2 EXO.PH" },
  "optitech-prescription": {
    layout_instance_id: 7, card_instance_id: "optitech-prescription-1",
    PHR: "12", AddBaseR: "0", AddBaseL: "0", ExtBaseR: "0",
    bindings: { VAR: { component: "final-prescription", field: "r_va" } },
  },
  "optitech-prescription-optitech-prescription-previous-2": {
    layout_instance_id: 7, card_instance_id: "optitech-prescription-previous-2", RetTypeId2: "0", RetDistId2: "0",
  },
  "optitech-prescription-optitech-prescription-retinoscopy-1": {
    layout_instance_id: 7, card_instance_id: "optitech-prescription-retinoscopy-1", source_section: "retinoscopy-record",
    RefSphR: "+5.25", RefSphL: "+4.00", RefCylR: "-0.75", RefCylL: "-1.25", RefAxR: "106", RefAxL: "77",
    RefSphR2: "-0.25", RetinoscopyComments: "אוטו",
  },
})

/** Every non-metadata value of the source must still be somewhere in the adapted data. */
function allValues(data: Record<string, any>) {
  const values: string[] = []
  for (const block of Object.values(data)) {
    if (!block || typeof block !== "object") continue
    for (const [field, value] of Object.entries(block)) {
      if (/layout_instance_id|card_instance_id|card_id|bindings|source_/.test(field)) continue
      if (typeof value === "string" || typeof value === "number") values.push(String(Number.isNaN(Number(value)) ? value : Number(value)))
    }
  }
  return values
}

describe("adaptOptitechExamData", () => {
  it("turns OptiTech 6/x denominators into the acuity the system cards use", () => {
    const data = adaptOptitechExamData(glasses())
    expect(data["final-prescription"]).toMatchObject({ r_va: "6/9.5-R", l_va: "6/6+R", comb_va: "6/5-R" })
    expect(data["uncorrected-va"]).toMatchObject({ r_fv: "6/12", l_fv: "6/9" })
    expect(data["old-refraction-old-refraction-1-optitech-1"].r_va).toBe("6/9.5-")
  })

  it("moves each retinoscopy/autorefractor measurement into its own Objective card", () => {
    const data = adaptOptitechExamData(glasses())
    expect(data["objective-objective-optitech-1"]).toMatchObject({
      card_instance_id: "objective-optitech-1", layout_instance_id: 7,
      r_sph: 5.25, l_sph: 4, r_cyl: -0.75, l_cyl: -1.25, r_ax: 106, l_ax: 77,
    })
    expect(data["objective-objective-optitech-1-2"]).toMatchObject({ r_sph: -0.25 })
    const record = data["optitech-prescription-optitech-prescription-retinoscopy-1"]
    expect(record.RefSphR).toBeUndefined()
    expect(record.RetinoscopyComments).toBe("אוטו")
  })

  it("loses no value", () => {
    const before = allValues(glasses()).map((value) => value.replace(/^6\//, ""))
    const after = allValues(adaptOptitechExamData(glasses())).map((value) => value.replace(/^6\//, ""))
    for (const value of before) expect(after).toContain(value)
  })

  it("is idempotent, so saving and reopening changes nothing", () => {
    const once = adaptOptitechExamData(glasses())
    expect(adaptOptitechExamData(once)).toEqual(once)
  })

  it("does not mutate the stored data", () => {
    const source = glasses()
    const copy = JSON.parse(JSON.stringify(source))
    adaptOptitechExamData(source)
    expect(source).toEqual(copy)
  })

  it("keeps VA and High (no column on the native prescription card) bound on the OptiTech card", () => {
    const bindings = adaptOptitechExamData(glasses())["optitech-prescription"].bindings
    expect(Object.keys(bindings).sort()).toEqual(["HighL", "HighR", "VA", "VAL", "VAR"])
    expect(bindings.HighR).toEqual({ component: "final-prescription", field: "r_high" })
  })

  it("does not overwrite an Objective card that already exists", () => {
    const source = { ...glasses(), "objective-objective-optitech-1": { layout_instance_id: 7, r_sph: 1 } }
    const data = adaptOptitechExamData(source)
    expect(data["objective-objective-optitech-1"]).toEqual({ layout_instance_id: 7, r_sph: 1 })
    expect(data["optitech-prescription-optitech-prescription-retinoscopy-1"].RefSphR).toBe("+5.25")
  })

  it("moves contact-lens keratometry into the contact-lens keratometer card", () => {
    const data = adaptOptitechExamData({
      "contact-lens-exam": { layout_instance_id: 3, r_sph: -2, r_va: "6" },
      "optitech-contact-measurements": { layout_instance_id: 3, rHR: "7.80", rVR: "7.60", AxHR: "180", rHL: "7.7", Ecolor: "חום" },
    })
    expect(data["keratometer-contact-lens"]).toMatchObject({ r_rh: 7.8, r_rv: 7.6, r_ax: 180, l_rh: 7.7, r_avg: 7.7, r_cyl: -1.14 })
    expect(data["optitech-contact-measurements"]).toMatchObject({ Ecolor: "חום" })
    expect(data["optitech-contact-measurements"].rHR).toBeUndefined()
    expect(data["contact-lens-exam"].r_va).toBe("6/6")
  })

  it("leaves non-OptiTech-shaped data alone apart from acuity", () => {
    const data = { "optitech-accommodation": { layout_instance_id: 1, NRA: "2" } }
    expect(adaptOptitechExamData(data)).toEqual(data)
  })
})

describe("orderOptitechNativeCards", () => {
  it("orders glasses cards like a native exam and drops OptiTech cards holding only empty codes", () => {
    const data = adaptOptitechExamData(glasses())
    const cards = [
      { id: "optitech-prescription-previous-2", type: "optitech-prescription" },
      { id: "notes-1", type: "notes" },
      { id: "optitech-examination-1", type: "optitech-examination" },
      { id: "optitech-prescription-1", type: "optitech-prescription" },
      { id: "final-prescription-1", type: "final-prescription" },
      { id: "objective-optitech-1", type: "objective" },
      { id: "uncorrected-va-1", type: "uncorrected-va" },
    ]
    expect(orderOptitechNativeCards(cards, data).map((card) => card.type)).toEqual([
      "uncorrected-va", "objective", "final-prescription", "optitech-prescription", "optitech-examination", "notes",
    ])
  })

  it("returns other exams' cards unchanged", () => {
    const cards = [{ id: "x", type: "optitech-accommodation" }]
    expect(orderOptitechNativeCards(cards, { "optitech-accommodation": {} })).toBe(cards)
  })
})

describe("OptiTech card layout", () => {
  it("shows bound values and hides empty source codes", () => {
    const fields = optitechVisibleFields(adaptOptitechExamData(glasses())["optitech-prescription"])
    expect(fields).toContain("PHR")
    expect(fields).toContain("HighL")
    expect(fields).not.toContain("AddBaseR")
  })

  it("groups R/L fields into eye columns with a combined value, keeping other fields single", () => {
    const layout = optitechCardLayout(["PHR", "VAR", "VAL", "VA", "NPCR", "CTD", "AddPrisR", "AddPrisL", "IOPTime"])
    expect(layout.eyeColumns).toEqual([
      { measure: "PH", R: "PHR" },
      { measure: "VA", R: "VAR", L: "VAL", C: "VA" },
      { measure: "AddPris", R: "AddPrisR", L: "AddPrisL" },
    ])
    expect(layout.singles).toEqual(["NPCR", "CTD", "IOPTime"])
  })
})

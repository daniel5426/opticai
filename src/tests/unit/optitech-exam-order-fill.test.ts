import { describe, expect, it } from "vitest"
import { optitechExamOrderFill } from "@/lib/optitech-exam-order-fill"
import { deriveKeratometerAvgAndCyl } from "@/utils/keratometer-utils"

const pair = (eye: string, derived: { avg: string; cyl: string } | null) => ({ [`${eye}_avg`]: derived!.avg, [`${eye}_cyl`]: derived!.cyl })

const lensRow = (RoleId: string, extra: Record<string, unknown> = {}) => ({
  source_section: "lens-specification", source_table: "tblCrdGlassChecksGlasses",
  RoleId, ModelId: "1.56 סופר", MaterId: "פלסטיק", CoatId: "א\"ר", BrandId: "שמיר מדף", ColorId: "0", Diam: "55", Com: "אקסלייט קוטר 55",
  ...extra,
})
const glassesPage = (rows: Record<string, unknown>) => ({
  exam: { test_name: "OptiTech Glasses Exam" },
  instances: [{ exam_data: { "final-prescription": { r_sph: 1 }, ...rows } }],
})

describe("optitechExamOrderFill — glasses", () => {
  it("takes the glasses type and lens from the exam's glasses row", () => {
    const fill = optitechExamOrderFill(glassesPage({ "optitech-prescription-a": lensRow("מרחק") }))
    expect(fill.glassesType).toBe("far")
    expect(fill.lens).toEqual({
      right_model: "1.56 סופר", left_model: "1.56 סופר", right_material: "פלסטיק", left_material: "פלסטיק",
      right_coating: "א\"ר", left_coating: "א\"ר", right_diameter: "55", left_diameter: "55", manufacturer: "שמיר מדף",
    })
    expect(fill.lensNotes).toBe("אקסלייט קוטר 55")
  })

  it("with two glasses, takes the lens of the chosen type and guesses no type", () => {
    const page = glassesPage({ a: lensRow("מרחק"), b: lensRow("קריאה", { ModelId: "1.6" }) })
    expect(optitechExamOrderFill(page).glassesType).toBeUndefined()
    expect(optitechExamOrderFill(page).lens).toBeUndefined()
    expect(optitechExamOrderFill(page, "read").lens).toMatchObject({ right_model: "1.6" })
  })

  it("leaves other exams alone", () => {
    expect(optitechExamOrderFill({ exam: { test_name: "בדיקה" }, instances: [{ exam_data: { a: lensRow("מרחק") } }] })).toEqual({})
    expect(optitechExamOrderFill(null)).toEqual({})
  })
})

describe("optitechExamOrderFill — contact lenses", () => {
  const page = {
    exam: { test_name: "OptiTech Contact Lens Exam" },
    instances: [{
      exam_data: {
        "contact-lens-exam": { r_sph: -10 },
        "contact-lens-details": { r_supplier: "J&J", l_supplier: "J&J", r_lens_type: "DISPO", r_price: 120, layout_instance_id: 1 },
        "optitech-contact-measurements": { rHR: "7.56", rVR: "7.27", AxHR: "180", rHL: "7.61", rVL: "7.32", ShirR: "12", ShirL: "0", PrR: "0" },
      },
    }],
  }

  it("takes keratometry, Schirmer and the lenses without prices", () => {
    const fill = optitechExamOrderFill(page)
    // AVG and CYL as the keratometer card derives them.
    expect(fill.keratometer).toEqual({
      r_rh: 7.56, r_rv: 7.27, r_ax: 180, ...pair("r", deriveKeratometerAvgAndCyl(7.56, 7.27, "mm")),
      l_rh: 7.61, l_rv: 7.32, ...pair("l", deriveKeratometerAvgAndCyl(7.61, 7.32, "mm")),
    })
    expect(fill.schirmer).toEqual({ r_mm: 12 })
    expect(fill.contactDetails).toEqual({ r_supplier: "J&J", l_supplier: "J&J", r_lens_type: "DISPO" })
  })
})

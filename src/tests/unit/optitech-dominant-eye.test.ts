import { describe, expect, it } from "vitest"
import { optitechInheritedDominantEye } from "@/lib/optitech-dominant-eye"

const glasses = (dominant_eye: string | null = null) => ({ test_name: "OptiTech Glasses Exam", dominant_eye })
const contact = { test_name: "OptiTech Contact Lens Exam", dominant_eye: null }
// Newest first, as the API returns a client's exams.
const history = [{ dominant_eye: null }, { dominant_eye: "ימין" }, { dominant_eye: "L" }]

describe("optitechInheritedDominantEye", () => {
  it("shows the client's most recent recorded dominant eye on an OptiTech exam that has none", () => {
    expect(optitechInheritedDominantEye(glasses(), history)).toBe("R")
    expect(optitechInheritedDominantEye(contact, history)).toBe("R")
  })

  it("keeps the exam's own dominant eye", () => {
    expect(optitechInheritedDominantEye(glasses("L"), history)).toBeUndefined()
  })

  it("leaves non-OptiTech exams alone", () => {
    expect(optitechInheritedDominantEye({ test_name: "בדיקה", dominant_eye: null }, history)).toBeUndefined()
  })

  it("shows nothing when no exam of the client records one", () => {
    expect(optitechInheritedDominantEye(glasses(), [{ dominant_eye: null }, { dominant_eye: "" }])).toBeUndefined()
    expect(optitechInheritedDominantEye(glasses(), undefined)).toBeUndefined()
  })
})

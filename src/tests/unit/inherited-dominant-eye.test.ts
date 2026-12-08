import { describe, expect, it } from "vitest"
import { inheritedDominantEye } from "@/lib/inherited-dominant-eye"

// Newest first, as the API returns a client's exams.
const history = [{ dominant_eye: null }, { dominant_eye: "ימין" }, { dominant_eye: "L" }]

describe("inheritedDominantEye", () => {
  it("shows the client's most recent recorded dominant eye on any exam that has none", () => {
    expect(inheritedDominantEye({ dominant_eye: null }, history)).toBe("R")
    expect(inheritedDominantEye({ dominant_eye: "" }, history)).toBe("R")
    expect(inheritedDominantEye({}, history)).toBe("R")
  })

  it("keeps the exam's own dominant eye", () => {
    expect(inheritedDominantEye({ dominant_eye: "L" }, history)).toBeUndefined()
    expect(inheritedDominantEye({ dominant_eye: "שמאל" }, history)).toBeUndefined()
  })

  it("shows nothing when no exam of the client records one", () => {
    expect(inheritedDominantEye({ dominant_eye: null }, [{ dominant_eye: null }, { dominant_eye: "" }])).toBeUndefined()
    expect(inheritedDominantEye({ dominant_eye: null }, undefined)).toBeUndefined()
  })
})

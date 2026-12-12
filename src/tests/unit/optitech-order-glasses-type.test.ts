import { describe, expect, it } from "vitest"
import { optitechOrderGlassesType, withOptitechOrderGlassesType } from "@/lib/optitech-order-glasses-type"

const order = (role: string | null, extra: Record<string, unknown> = {}) => ({
  "final-prescription": { r_sph: -1.5, l_sph: -1.25 },
  lens_frame_tabs: [{ id: "optitech-1", type: "מולטיפוקל", lens: {}, frame: {} }],
  legacy_source: { source_system: "optitech", resolved_lookups: { glass_role: role } },
  ...extra,
})

describe("optitechOrderGlassesType", () => {
  it("maps OptiTech lens roles to the prescription's glasses types", () => {
    expect(optitechOrderGlassesType(order("מרחק"))).toBe("far")
    expect(optitechOrderGlassesType(order("קריאה"))).toBe("read")
    expect(optitechOrderGlassesType(order("מחשב"))).toBe("int")
    expect(optitechOrderGlassesType(order("מולטיפוקל"))).toBe("mul")
    expect(optitechOrderGlassesType(order("ביפוקל"))).toBe("bif")
    expect(optitechOrderGlassesType(order("משרדיות"))).toBe("office")
    expect(optitechOrderGlassesType(order("מיסלאו"))).toBe("my_slow")
  })

  it("leaves the type empty for roles with no matching type, or no role", () => {
    expect(optitechOrderGlassesType(order("מייסייט"))).toBeUndefined()
    expect(optitechOrderGlassesType(order(null))).toBeUndefined()
  })

  it("ignores orders that did not come from OptiTech", () => {
    expect(optitechOrderGlassesType({ legacy_source: { source_system: "softoptic", resolved_lookups: { glass_role: "קריאה" } } })).toBeUndefined()
    expect(optitechOrderGlassesType({})).toBeUndefined()
    expect(optitechOrderGlassesType(null)).toBeUndefined()
  })
})

describe("withOptitechOrderGlassesType", () => {
  it("puts the type in the prescription without changing the stored order", () => {
    const data = order("מולטיפוקל")
    const stored = JSON.parse(JSON.stringify(data))
    expect(withOptitechOrderGlassesType(data["final-prescription"], data)).toEqual({ r_sph: -1.5, l_sph: -1.25, add_type: "mul" })
    expect(data).toEqual(stored)
  })

  it("keeps a type the user already chose", () => {
    const data = order("קריאה", { "final-prescription": { r_sph: 1, add_type: "office" } })
    expect(withOptitechOrderGlassesType(data["final-prescription"], data)).toBe(data["final-prescription"])
  })

  it("shows the type on an order with no prescription values", () => {
    const data = order("ביפוקל")
    expect(withOptitechOrderGlassesType(undefined, data)).toEqual({ add_type: "bif" })
  })

  it("shows a lens role with no matching type as written", () => {
    expect(withOptitechOrderGlassesType({ r_sph: 1 }, order(" אופטימי "))).toEqual({ r_sph: 1, add_type: "אופטימי" })
    expect(withOptitechOrderGlassesType(undefined, order("מייסייט"))).toEqual({ add_type: "מייסייט" })
  })

  it("returns the prescription as is when there is no type to add", () => {
    const fp = { r_sph: 1 }
    expect(withOptitechOrderGlassesType(fp, order("[ללא]"))).toBe(fp)
    expect(withOptitechOrderGlassesType(fp, order(null))).toBe(fp)
    expect(withOptitechOrderGlassesType(undefined, {})).toBeUndefined()
  })
})

describe("OptiTech exam glasses roles", () => {
  it("reads the roles of the exam's lens rows, skipping empty ones", async () => {
    const { optitechExamGlassesRoles, glassesTypeName } = await import("@/lib/optitech-order-glasses-type")
    const data = {
      "final-prescription": { r_sph: 1 },
      a: { source_section: "lens-specification", RoleId: "מולטיפוקל" },
      b: { source_section: "lens-specification", RoleId: "[ללא]" },
      c: { source_section: "lens-specification", RoleId: "מולטיפוקל" },
      d: { source_section: "retinoscopy-record", RoleId: "קריאה" },
    }
    expect(optitechExamGlassesRoles(data)).toEqual(["מולטיפוקל"])
    expect(glassesTypeName(["מרחק", "מחשב", "אופטימי"])).toBe("רחוק / ביניים / אופטימי")
  })
})

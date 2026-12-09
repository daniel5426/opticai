import { describe, expect, it } from "vitest";
import { completeIsraeliId, hasInvalidIsraeliIdCheckDigit } from "@/lib/israeli-id";

describe("Israeli ID check digit", () => {
  it("completes an ID typed without its check digit", () => {
    expect(completeIsraeliId("03967106")).toBe("039671060");
    expect(completeIsraeliId("30245771")).toBe("302457718");
    expect(completeIsraeliId(" 3967106 ")).toBe("039671060");
  });

  it("offers nothing for full, short or non-numeric values", () => {
    expect(completeIsraeliId("039671060")).toBeNull();
    expect(completeIsraeliId("1234")).toBeNull();
    expect(completeIsraeliId("12-34567")).toBeNull();
    expect(completeIsraeliId("")).toBeNull();
    expect(completeIsraeliId(null)).toBeNull();
  });

  it("flags only 9-digit IDs with a wrong check digit", () => {
    expect(hasInvalidIsraeliIdCheckDigit("039671060")).toBe(false);
    expect(hasInvalidIsraeliIdCheckDigit("345393839")).toBe(false);
    expect(hasInvalidIsraeliIdCheckDigit("039671061")).toBe(true);
    expect(hasInvalidIsraeliIdCheckDigit("03967106")).toBe(false);
    expect(hasInvalidIsraeliIdCheckDigit("A1234567")).toBe(false);
  });
});

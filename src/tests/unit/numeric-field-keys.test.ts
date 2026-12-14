// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { keepDigitsInNumericFields, numericKeyFallback } from "@/lib/numeric-field-keys";

function field(attrs: Record<string, string>) {
  const input = document.createElement("input");
  Object.entries(attrs).forEach(([name, value]) => input.setAttribute(name, value));
  document.body.appendChild(input);
  return input;
}

const shifted = (target: EventTarget, key: string, code: string, extra: KeyboardEventInit = {}) =>
  ({ key, code, target, ctrlKey: false, altKey: false, metaKey: false, isComposing: false, ...extra }) as unknown as KeyboardEvent;

describe("numeric fields with a stuck Shift key", () => {
  afterEach(() => { document.body.innerHTML = ""; });

  it("maps the shifted top-row symbol back to its digit, and - / .", () => {
    const sph = field({ type: "number" });
    expect(numericKeyFallback(shifted(sph, "!", "Digit1"))).toBe("1");
    expect(numericKeyFallback(shifted(sph, "(", "Digit9"))).toBe("9");
    expect(numericKeyFallback(shifted(sph, "_", "Minus"))).toBe("-");
    expect(numericKeyFallback(shifted(sph, ">", "Period"))).toBe(".");
    expect(numericKeyFallback(shifted(field({ type: "tel" }), "@", "Digit2"))).toBe("2");
    expect(numericKeyFallback(shifted(field({ type: "text", inputmode: "decimal" }), "#", "Digit3"))).toBe("3");
  });

  it("leaves plain digits, shortcuts and free-text fields alone", () => {
    const sph = field({ type: "number" });
    expect(numericKeyFallback(shifted(sph, "1", "Digit1"))).toBeNull();
    expect(numericKeyFallback(shifted(sph, "!", "Digit1", { ctrlKey: true }))).toBeNull();
    expect(numericKeyFallback(shifted(field({ type: "text" }), "!", "Digit1"))).toBeNull();
    expect(numericKeyFallback(shifted(document.createElement("textarea"), "!", "Digit1"))).toBeNull();
    expect(numericKeyFallback(shifted(field({ type: "number", readonly: "" }), "!", "Digit1"))).toBeNull();
  });

  it("types the digit into the field instead of the symbol", () => {
    const stop = keepDigitsInNumericFields();
    const pd = field({ type: "tel" });
    const changes = vi.fn();
    pd.addEventListener("input", changes);
    const event = new KeyboardEvent("keydown", { key: "!", code: "Digit1", shiftKey: true, bubbles: true, cancelable: true });
    pd.dispatchEvent(event);
    stop();

    expect(event.defaultPrevented).toBe(true);
    expect(pd.value).toBe("1");
    expect(changes).toHaveBeenCalledTimes(1);
  });
});

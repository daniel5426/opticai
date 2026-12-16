/**
 * A Shift key stuck by a remote-desktop session turns the top-row digits into
 * symbols (1 becomes "!", 2 becomes "@" ...). A field that only takes numbers
 * never wants those symbols, so there the physical key decides: the digit (or
 * "-" / ".") is typed instead. Free-text fields are left alone.
 */
const UNSHIFTED: Record<string, string> = {
  Digit0: "0", Digit1: "1", Digit2: "2", Digit3: "3", Digit4: "4",
  Digit5: "5", Digit6: "6", Digit7: "7", Digit8: "8", Digit9: "9",
  Minus: "-", Period: ".",
};

export function isNumericField(target: EventTarget | null): target is HTMLInputElement {
  if (!(target instanceof HTMLInputElement) || target.readOnly || target.disabled) return false;
  if (target.type === "number" || target.type === "tel") return true;
  return target.type === "text" && ["numeric", "decimal", "tel"].includes(target.inputMode);
}

/** The character a numeric field should get for this key, when it differs from what the key typed. */
export function numericKeyFallback(event: Pick<KeyboardEvent, "key" | "code" | "target" | "ctrlKey" | "altKey" | "metaKey" | "isComposing">) {
  if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return null;
  const intended = UNSHIFTED[event.code];
  if (!intended || event.key === intended || event.key.length !== 1) return null;
  return isNumericField(event.target) ? intended : null;
}

function insert(field: HTMLInputElement, text: string) {
  // insertText keeps the caret, undo history and React's onChange, like real typing.
  if (document.execCommand?.("insertText", false, text)) return;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(field, field.value + text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

export function keepDigitsInNumericFields(): () => void {
  const handle = (event: KeyboardEvent) => {
    const text = numericKeyFallback(event);
    if (!text) return;
    event.preventDefault();
    insert(event.target as HTMLInputElement, text);
  };
  document.addEventListener("keydown", handle, true);
  return () => document.removeEventListener("keydown", handle, true);
}

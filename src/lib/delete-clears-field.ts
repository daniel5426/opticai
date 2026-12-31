/** Single-line fields that hold typed text. Multi-line notes keep the usual Delete, so one key never wipes a long note. */
const TYPED_FIELDS = new Set(["text", "number", "tel", "email", "url", "search", "password"]);

function clear(field: HTMLInputElement) {
  field.select();
  // Like selecting all and deleting: one undo step, and React and the clinical fields get their usual input event.
  if (document.execCommand?.("delete")) return;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, "");
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Delete empties the field the cursor is in. Backspace, and Delete with Ctrl, Shift, Alt or Cmd, stay as they are. */
export function clearFieldsOnDelete(): () => void {
  const handle = (event: KeyboardEvent) => {
    if (event.key !== "Delete" || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || event.isComposing) return;
    const field = event.target;
    if (!(field instanceof HTMLInputElement) || !TYPED_FIELDS.has(field.type)) return;
    if (field.readOnly || field.matches(":disabled") || !field.value) return;
    event.preventDefault();
    clear(field);
  };
  // Capture: popovers and menus stop key events from bubbling up here.
  document.addEventListener("keydown", handle, true);
  return () => document.removeEventListener("keydown", handle, true);
}

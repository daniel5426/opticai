// @vitest-environment jsdom
import React from "react";
import { act, cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import "@/localization/i18n";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearFieldsOnDelete } from "@/lib/delete-clears-field";

vi.mock("@/hooks/useLookupData", () => ({
  useLookupData: () => ({ data: [], loading: false, error: null, refresh: vi.fn(), createItem: vi.fn(), isCreating: false }),
}));
vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ currentUser: null }) }));

import { Input } from "@/components/ui/input";
import { LookupSelect } from "@/components/ui/lookup-select";
import { FastInput, inputSyncManager } from "@/components/exam/shared/OptimizedInputs";

/** Presses the key and reports whether the browser's own action was stopped. */
function press(field: Element, key: string, init: KeyboardEventInit = {}) {
  const event = createEvent.keyDown(field, { key, ...init });
  fireEvent(field, event);
  return event.defaultPrevented;
}

describe("Delete empties the whole field", () => {
  let stop: () => void;
  beforeEach(() => { stop = clearFieldsOnDelete(); });
  afterEach(() => { stop(); cleanup(); });

  it("clears a number wherever the cursor stands, and tells React", () => {
    const onChange = vi.fn((event: React.ChangeEvent<HTMLInputElement>) => event.target.value);
    render(<Input type="number" step="0.1" defaultValue="1.1" onChange={onChange} />);
    const field = screen.getByRole<HTMLInputElement>("textbox");
    field.setSelectionRange(1, 1);
    expect(press(field, "Delete")).toBe(true);
    expect(field.value).toBe("");
    expect(onChange).toHaveReturnedWith("");
  });

  it("hands an exam field's empty value to the next save", () => {
    const onChange = vi.fn();
    render(<FastInput type="number" step="0.25" value="1.25" onChange={onChange} />);
    press(screen.getByRole("textbox"), "Delete");
    act(() => inputSyncManager.flush());
    expect(onChange).toHaveBeenCalledWith("");
  });

  it("clears a lookup's text for the next save", () => {
    const onChange = vi.fn();
    render(<LookupSelect lookupType="color" value="Black" onChange={onChange} />);
    press(screen.getByRole("textbox"), "Delete");
    act(() => inputSyncManager.flush());
    expect(onChange).toHaveBeenCalledWith("");
  });

  it("works inside a popover that keeps key events to itself", () => {
    render(<div onKeyDown={(event) => event.stopPropagation()}><input defaultValue="abc" /></div>);
    press(screen.getByRole("textbox"), "Delete");
    expect(screen.getByRole<HTMLInputElement>("textbox").value).toBe("");
  });

  it("asks the browser to delete, which undo brings back in one step", () => {
    const execCommand = vi.fn(() => true);
    Object.assign(document, { execCommand });
    render(<input defaultValue="abc" />);
    const field = screen.getByRole<HTMLInputElement>("textbox");
    press(field, "Delete");
    expect(execCommand).toHaveBeenCalledWith("delete");
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 3]);
    delete (document as { execCommand?: unknown }).execCommand;
  });

  it("leaves Backspace, Delete with another key, notes, choices and locked fields alone", () => {
    render(
      <>
        <input aria-label="text" defaultValue="1.1" />
        <textarea aria-label="notes" defaultValue="long note" />
        <input aria-label="readonly" readOnly value="1.1" />
        <input aria-label="disabled" disabled value="1.1" onChange={() => undefined} />
        <fieldset disabled><input aria-label="fieldset" defaultValue="1.1" /></fieldset>
        <input aria-label="check" type="checkbox" value="on" />
        <input aria-label="empty" />
      </>,
    );
    const text = screen.getByLabelText<HTMLInputElement>("text");
    expect(press(text, "Backspace")).toBe(false);
    for (const init of [{ ctrlKey: true }, { shiftKey: true }, { altKey: true }, { metaKey: true }]) expect(press(text, "Delete", init)).toBe(false);
    expect(text.value).toBe("1.1");
    for (const label of ["notes", "readonly", "disabled", "fieldset", "check", "empty"]) expect(press(screen.getByLabelText(label), "Delete")).toBe(false);
    expect(screen.getByLabelText<HTMLTextAreaElement>("notes").value).toBe("long note");
  });
});

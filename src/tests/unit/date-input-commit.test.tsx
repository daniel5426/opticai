import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));

import i18n from "@/localization/i18n";
import { DateInput } from "@/components/ui/date";
import { inputSyncManager } from "@/lib/input-sync-manager";

const onChange = vi.fn();
function Field({ initial = "1980-01-02", ...props }: { initial?: string; clearable?: boolean; past?: boolean; disabled?: boolean }) {
  const [value, setValue] = React.useState(initial);
  return (
    <DateInput name="date_of_birth" aria-label="date" value={value} {...props}
      onChange={(event) => { onChange(event.target.value); setValue(event.target.value); }} />
  );
}
const input = () => screen.getByLabelText("date") as HTMLInputElement;
const type = (value: string) => fireEvent.change(input(), { target: { value } });

describe("date field", () => {
  beforeEach(async () => {
    onChange.mockClear();
    toastError.mockClear();
    await i18n.changeLanguage("en");
  });

  test("hands a typed date to the form when it is saved from the keyboard", () => {
    render(<Field />);
    type("05/06/1981");
    expect(inputSyncManager.hasPendingChanges()).toBe(true);
    act(() => inputSyncManager.flush());
    expect(onChange).toHaveBeenLastCalledWith("1981-06-05");
    expect(inputSyncManager.hasPendingChanges()).toBe(false);
  });

  test("can be cleared where the date is optional", () => {
    render(<Field clearable />);
    type("");
    fireEvent.blur(input());
    expect(onChange).toHaveBeenLastCalledWith("");
    expect(input().value).toBe("");
  });

  test("returns to the saved date where one is needed", () => {
    render(<Field />);
    type("");
    fireEvent.blur(input());
    expect(onChange).not.toHaveBeenCalled();
    expect(input().value).toBe("02/01/1980");
  });

  test("reports text that is not a date, keeps it, and never hands it over as saved", () => {
    const { rerender } = render(<Field />);
    type("31/02/1981");
    fireEvent.blur(input());
    expect(toastError).toHaveBeenCalledWith(expect.stringContaining("31/02/1981"), expect.anything());
    expect(input().value).toBe("31/02/1981");
    expect(input()).toHaveAttribute("aria-invalid", "true");
    expect(onChange).not.toHaveBeenCalled();
    act(() => inputSyncManager.flush());
    expect(inputSyncManager.hasPendingChanges()).toBe(true);

    // Cancelling the edit drops it.
    rerender(<Field disabled />);
    expect(input().value).toBe("02/01/1980");
    expect(inputSyncManager.hasPendingChanges()).toBe(false);
  });

  test("reads a two-digit year of birth as the past, and other dates as this century", () => {
    const { unmount } = render(<Field past />);
    type("12/05/65");
    fireEvent.blur(input());
    expect(onChange).toHaveBeenLastCalledWith("1965-05-12");
    type("12/05/15");
    fireEvent.blur(input());
    expect(onChange).toHaveBeenLastCalledWith("2015-05-12");
    unmount();

    render(<Field />);
    type("12/05/65");
    fireEvent.blur(input());
    expect(onChange).toHaveBeenLastCalledWith("2065-05-12");
  });
});

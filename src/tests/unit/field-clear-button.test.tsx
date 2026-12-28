import React, { useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LookupSelect } from "@/components/ui/lookup-select";
import { CityLookupInput } from "@/components/ui/city-lookup-input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { InventoryCatalogCombobox } from "@/components/inventory/InventoryCatalogCombobox";
import { ProductPicker } from "@/components/order-groups/ProductPicker";
import { inputSyncManager } from "@/lib/input-sync-manager";
import i18n from "@/localization/i18n";

vi.mock("@/hooks/useLookupData", () => ({
  useLookupData: () => ({ data: [{ id: 1, name: "Hoya" }, { id: 2, name: "Zeiss" }], loading: false, createItem: vi.fn(), isCreating: false }),
}));
vi.mock("@/components/inventory/BarcodeScanButton", () => ({ ProductBarcodeScan: () => null }));

beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView = vi.fn();
});
beforeEach(async () => { await i18n.changeLanguage("he"); });
afterEach(cleanup);

const clearButton = () => screen.queryByRole("button", { name: /^ניקוי השדה/ });

type FieldProps = { value: string; onChange: (value: string) => void; disabled?: boolean };
const typedFields: [string, React.ComponentType<FieldProps>][] = [
  ["lookup", (props) => <LookupSelect lookupType="supplier" {...props} />],
  ["inline text lookup", (props) => <LookupSelect lookupType="supplier" variant="text" {...props} />],
  ["city", (props) => <CityLookupInput {...props} />],
  ["catalogue", (props) => (
    <InventoryCatalogCombobox lookupType="supplier" lookupLabel="ספק" catalogOptions={[]} suggestions={[]} onSelectProduct={vi.fn()} {...props} />
  )],
];

describe.each(typedFields)("the X of a %s field", (_name, Field) => {
  function Form({ onChange, disabled, initial }: { onChange: (value: string) => void; disabled?: boolean; initial: string }) {
    const [value, setValue] = useState(initial);
    return <Field value={value} disabled={disabled} onChange={(next) => { onChange(next); setValue(next); }} />;
  }

  it("empties the field and its form at once and keeps the cursor there", async () => {
    const onChange = vi.fn();
    render(<Form initial="Hoya" onChange={onChange} />);
    await userEvent.click(clearButton()!);
    expect(onChange.mock.calls).toEqual([[""]]);
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(screen.getByRole("textbox")).toHaveFocus();
    expect(clearButton()).toBeNull();
  });

  it("shows only while there is text that can be edited", async () => {
    const { rerender } = render(<Form key="empty" initial="" onChange={vi.fn()} />);
    expect(clearButton()).toBeNull();
    await userEvent.type(screen.getByRole("textbox"), "a");
    expect(clearButton()).not.toBeNull();
    rerender(<Form key="disabled" initial="Hoya" disabled onChange={vi.fn()} />);
    expect(clearButton()).toBeNull();
  });

  it("is skipped by Tab", () => {
    render(<Form initial="Hoya" onChange={vi.fn()} />);
    expect(clearButton()).toHaveAttribute("tabindex", "-1");
  });
});

it("clearing text that was just typed leaves nothing for the save or the typing pause to send", () => {
  vi.useFakeTimers();
  try {
    const onChange = vi.fn();
    render(<LookupSelect lookupType="supplier" value="Hoya" onChange={onChange} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Hoya L" } });
    fireEvent.click(clearButton()!);
    inputSyncManager.flush();
    vi.advanceTimersByTime(2000);
    expect(onChange.mock.calls).toEqual([[""]]);
  } finally {
    vi.useRealTimers();
  }
});

it("a cleared catalogue field lists every option again", async () => {
  function Form() {
    const [value, setValue] = useState("Hoya");
    return <InventoryCatalogCombobox lookupType="supplier" lookupLabel="ספק" value={value} catalogOptions={[]} suggestions={[]} onChange={setValue} onSelectProduct={vi.fn()} />;
  }
  render(<Form />);
  await userEvent.click(clearButton()!);
  expect(await screen.findByRole("button", { name: "Zeiss" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Hoya" })).toBeInTheDocument();
});

it("the product search of an order has the X", async () => {
  render(<ProductPicker onPick={vi.fn()} onAddFree={vi.fn()} />);
  expect(clearButton()).toBeNull();
  await userEvent.type(screen.getByRole("combobox"), "wipes");
  await userEvent.click(clearButton()!);
  expect(screen.getByRole("combobox")).toHaveValue("");
  expect(screen.getByRole("combobox")).toHaveFocus();
});

describe("a list chosen from", () => {
  const options = [{ value: "1", label: "בדיקת ראייה" }];

  it("has the X when it is always searched", async () => {
    const onChange = vi.fn();
    render(<SearchableSelect searchable aria-label="סוג" value="1" options={options} onValueChange={onChange} />);
    await userEvent.click(clearButton()!);
    expect(onChange.mock.calls).toEqual([[""]]);
    expect(screen.getByRole("combobox")).toHaveFocus();
  });

  it("has none when it must keep a value or is an ordinary list", () => {
    render(<><SearchableSelect searchable clearable={false} value="1" options={options} onValueChange={vi.fn()} />
      <SearchableSelect value="1" options={options} onValueChange={vi.fn()} /></>);
    expect(clearButton()).toBeNull();
  });
});

it.each([["he", "ניקוי השדה: ספק"], ["en", "Clear field: ספק"], ["fr", "Effacer le champ: ספק"]])("names the field in %s", async (locale, name) => {
  await i18n.changeLanguage(locale);
  render(<LookupSelect ariaLabel="ספק" lookupType="supplier" value="Hoya" onChange={vi.fn()} />);
  expect(screen.getByRole("button", { name })).toBeInTheDocument();
});

it("Tab in a lookup keeps the typed text, closes the list and goes straight to the next field", async () => {
  const onChange = vi.fn();
  render(<><LookupSelect lookupType="supplier" value="" onChange={onChange} /><input aria-label="next" /></>);
  await userEvent.click(screen.getAllByRole("textbox")[0]);
  expect(screen.getByText("Hoya")).toBeInTheDocument();
  await userEvent.keyboard("232{Tab}");
  expect(screen.getByLabelText("next")).toHaveFocus();
  expect(onChange.mock.calls).toEqual([["232"]]);
  expect(screen.queryByText(/232/)).toBeNull();
  await userEvent.tab({ shift: true });
  expect(screen.getAllByRole("textbox")[0]).toHaveFocus();
});

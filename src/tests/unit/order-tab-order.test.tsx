import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ currentUser: null, currentClinic: null }) }));
vi.mock("@/hooks/useLookupData", () => ({
  useLookupData: () => ({ data: [], loading: false, error: null, refresh: vi.fn(), createItem: vi.fn(), isCreating: false }),
}));

import { ContactLensExamTab } from "@/components/exam/ContactLensExamTab";
import { PDCalculationUtils } from "@/components/exam/data/exam-constants";
import { ExamToolbox } from "@/components/exam/ExamToolbox";
import { FastInput, inputSyncManager } from "@/components/exam/shared/OptimizedInputs";
import { OrderFinalPrescriptionTab } from "@/components/orders/OrderFinalPrescriptionTab";
import { OrderSheet } from "@/components/orders/layout/OrderSheet";
import { DateInput } from "@/components/ui/date";
import { InventoryCatalogCombobox } from "@/components/inventory/InventoryCatalogCombobox";
import { OrderGroupTabs } from "@/components/order-groups/OrderGroupChrome";

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  // The clinical navigation skips fields that are not laid out, which is all of them in jsdom.
  vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(document.body);
});
afterEach(() => {
  act(() => inputSyncManager.flush());
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const noop = vi.fn();
const rx = {
  add_type: "mul",
  r_sph: "1", r_cyl: "-1", r_ax: "10", r_pris: "1.5", r_ad: "1.25", r_pd_far: "31", r_pd_close: "29", r_high: "18",
  l_sph: "2", l_cyl: "-2", l_ax: "20", l_pris: "2.5", l_ad: "2.25", l_pd_far: "32", l_pd_close: "30", l_high: "19",
  comb_pd_far: "63", comb_pd_close: "59",
} as any;
const toolboxFor = (isEditing: boolean) => (
  <ExamToolbox isEditing={isEditing} mode="detail" currentCard={{ id: "c", type: "final-prescription" } as any} allRows={[]} currentRowIndex={0}
    currentCardIndex={0} clipboardSourceType={null} onClearData={noop} onCopy={noop} onPaste={noop} onCopyLeft={noop} onCopyRight={noop} onCopyBelow={noop} />
);
const toolbox = toolboxFor(true);
const Order = ({ children }: { children: React.ReactNode }) => (
  <form data-clinical-nav-scope="true" data-clinical-nav-order="tab"><OrderSheet>{children}</OrderSheet></form>
);

/** What Tab lands on, until it leaves the page. */
async function walk(shift = false) {
  const user = userEvent.setup();
  const visited: HTMLElement[] = [];
  for (let i = 0; i < 80; i++) {
    await user.tab({ shift });
    if (document.activeElement === document.body) break;
    visited.push(document.activeElement as HTMLElement);
  }
  return visited;
}
const numbers = (elements: HTMLElement[]) => elements.filter((el) => el instanceof HTMLInputElement).map((el) => Number((el as HTMLInputElement).value));

describe("glasses prescription in an order", () => {
  const order = [1, -1, 10, 1.5, 1.25, 31, 29, 18, 2, -2, 20, 2.5, 2.25, 32, 30, 19, 63, 59];
  const card = () => render(<Order>{toolbox}<OrderFinalPrescriptionTab finalPrescriptionData={rx} onFinalPrescriptionChange={noop} isEditing prescriptionSource={{ clientId: 1 }} /></Order>);

  test("Tab goes along the right eye, the left eye and the combined PD, and skips the small buttons", async () => {
    card();
    const visited = await walk();
    expect(numbers(visited)).toEqual(order);
    // The glasses type and the two bases are the only other stops.
    expect(visited).toHaveLength(order.length + 3);
    expect(visited.filter((el) => el.closest("[data-exam-toolbox]") || el.title)).toEqual([]);
  });

  test("Shift+Tab goes back the same way", async () => {
    card();
    expect(numbers(await walk(true))).toEqual([...order].reverse());
  });
});

test.each([[31, 29, 60, "60.0"], [31.1, 29.2, 60.3, "60.3"]])("passing the combined PD does not split %s and %s evenly", (right, left, sum, shown) => {
  const onChange = vi.fn();
  const change = (value: string) =>
    PDCalculationUtils.handlePDChange<any>({
      eye: "C", field: "pd_far", value, data: { r_pd_far: right, l_pd_far: left, comb_pd_far: sum }, onChange,
      getRValue: (data) => data.r_pd_far, getLValue: (data) => data.l_pd_far,
    });
  change(shown);
  expect(onChange).not.toHaveBeenCalled();
  change("62");
  expect(onChange.mock.calls).toEqual([["comb_pd_far", "62"], ["r_pd_far", "31.0"], ["l_pd_far", "31.0"]]);
});

describe("contact lens prescription", () => {
  const data = { r_bc: "8.1", r_sph: "1", l_bc: "8.2", l_sph: "2", r_va: "6/6", l_va: "6/9", comb_va: "6/5" } as any;
  const card = <ContactLensExamTab contactLensExamData={data} onContactLensExamChange={noop} isEditing />;
  const places = (visited: HTMLElement[]) => ["6/6", "6/9", "6/5"].map((va) => visited.findIndex((el) => el.tagName === "BUTTON" && el.textContent?.includes(va)));

  test("in an order the combined VA comes after both eyes", async () => {
    render(<Order>{card}</Order>);
    const visited = await walk();
    const [right, left, both] = places(visited);
    expect(right).toBeGreaterThan(-1);
    expect(right).toBeLessThan(left);
    expect(left).toBeLessThan(both);
    expect(visited[0]).toBeInstanceOf(HTMLInputElement);
  });

  test("in an exam the order stays: title, sign button, right eye, combined, left eye", async () => {
    render(<div>{card}</div>);
    const visited = await walk();
    const [right, left, both] = places(visited);
    expect(right).toBeLessThan(both);
    expect(both).toBeLessThan(left);
    expect(visited[1].title).toBe("Transpose Sign (Sph/Cyl/Ax)");
  });
});

test("the toolbox survives switching to editing", () => {
  const error = vi.spyOn(console, "error").mockImplementation(noop);
  const { rerender } = render(toolboxFor(false));
  rerender(toolbox);
  expect(error).not.toHaveBeenCalled();
});

test("the toolbox and the calendar button keep their Tab stop outside an order", async () => {
  render(<div>{toolbox}<DateInput name="d" value="2026-01-02" onChange={noop} /></div>);
  expect((await walk()).map((el) => el.tagName)).toEqual(["BUTTON", "BUTTON", "BUTTON", "INPUT", "BUTTON"]);
});

test("Tab goes from a date and a catalog field straight to the next field, and keeps what was typed", async () => {
  const Fields = () => {
    const [supplier, setSupplier] = React.useState("");
    return (
      <Order>
        <DateInput name="d" value="2026-01-02" onChange={noop} />
        <InventoryCatalogCombobox lookupType="supplier" lookupLabel="supplier" ariaLabel="supplier" value={supplier}
          catalogOptions={[]} suggestions={[]} onChange={setSupplier} onSelectProduct={noop} />
        <input aria-label="after" />
      </Order>
    );
  };
  const user = userEvent.setup();
  render(<Fields />);
  await user.tab();
  await user.tab();
  expect(screen.getByRole("textbox", { name: "supplier" })).toHaveFocus();
  await user.keyboard("Essilor");
  await user.tab();
  expect(screen.getByLabelText("after")).toHaveFocus();
  expect(screen.getByRole("textbox", { name: "supplier" })).toHaveValue("Essilor");
});

describe("typing in an order", () => {
  const SizeFields = ({ onWidth = noop, onBridge = noop }) => (
    <>
      <FastInput aria-label="width" type="number" min={0} step={1} value="54" onChange={onWidth} debounceMs={0} />
      <FastInput aria-label="bridge" type="number" min={0} step={1} value="" onChange={onBridge} debounceMs={0} />
      <FastInput aria-label="height" type="number" min={0} step={1} value="" onChange={noop} debounceMs={0} />
    </>
  );

  test("a size without a maximum takes all its digits and leaves the field before it alone", async () => {
    const user = userEvent.setup();
    const onWidth = vi.fn(), onBridge = vi.fn();
    render(<Order><SizeFields onWidth={onWidth} onBridge={onBridge} /></Order>);
    await user.click(screen.getByLabelText("bridge"));
    for (const digit of "18") {
      await user.keyboard(digit);
      await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
    }
    expect(screen.getByLabelText("bridge")).toHaveFocus();
    await user.tab();
    await waitFor(() => expect(onBridge).toHaveBeenLastCalledWith("18"));
    expect(screen.getByLabelText("width")).toHaveValue("54");
    expect(onWidth).not.toHaveBeenCalled();
  });

  test("a completed number goes on to the field Tab would reach", async () => {
    render(
      <Order>
        <FastInput aria-label="first" type="number" min={0} max={99} step={1} value="" onChange={noop} />
        <button type="button">not a field</button>
        <input aria-label="second" />
      </Order>,
    );
    await userEvent.click(screen.getByLabelText("first"));
    fireEvent.input(screen.getByLabelText("first"), { target: { value: "42" } });
    await waitFor(() => expect(screen.getByLabelText("second")).toHaveFocus());
  });
});

test("Tab moves through the fields of the order details menu", async () => {
  const user = userEvent.setup();
  render(
    <OrderGroupTabs entries={[{ key: "1", label: "order", client: { first_name: "A", last_name: "B" }, values: { type: "x", order_date: "2026-01-02" } } as any]}
      activeKey="1" editing direction="rtl" onSelect={noop} onReorder={noop} onRemove={noop} onMetadataChange={noop} />,
  );
  await user.click(document.querySelector("[aria-haspopup=menu]")!);
  const menu = await screen.findByRole("menu");
  const inputs = Array.from(menu.querySelectorAll<HTMLElement>("input"));
  expect(inputs.length).toBeGreaterThan(1);
  act(() => menu.focus());
  await user.tab();
  expect(inputs[0]).toHaveFocus();
  await user.tab();
  expect(inputs[1]).toHaveFocus();
});

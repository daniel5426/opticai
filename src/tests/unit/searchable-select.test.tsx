import React from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { FastSelect } from "@/components/exam/shared/OptimizedInputs";

vi.mock("@/lib/quick-pick-preference", () => ({ useQuickPick: () => true }));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = () => false;
});
afterEach(cleanup);

const options = [
  { value: "1", label: "מרב גרטנר" },
  { value: "2", label: "דנה כהן" },
  { value: "3", label: "יוסי גרטנר לוי" },
];
const shown = () => screen.getAllByRole("option").map((option) => option.textContent);

describe("SearchableSelect", () => {
  it("finds a word in the middle of the name and chooses with Enter", async () => {
    const onChange = vi.fn();
    render(<SearchableSelect aria-label="examiner" value="" options={options} onValueChange={onChange} />);
    fireEvent.click(screen.getByRole("combobox", { name: "examiner" }));
    expect(shown()).toHaveLength(3);
    const search = document.querySelector<HTMLInputElement>("[cmdk-input]")!;
    fireEvent.change(search, { target: { value: "לוי גר" } });
    await waitFor(() => expect(shown()).toEqual(["יוסי גרטנר לוי"]));
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("3");
    expect(document.querySelector("[cmdk-input]")).toBeNull();
  });

  it("starts searching from the letter typed on the closed field", async () => {
    render(<SearchableSelect aria-label="examiner" value="1" options={options} onValueChange={vi.fn()} />);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ד" });
    expect(document.querySelector<HTMLInputElement>("[cmdk-input]")!.value).toBe("ד");
    await waitFor(() => expect(shown()).toEqual(["דנה כהן"]));
    expect(document.querySelector("[cmdk-item][data-selected=true]")).toHaveTextContent("דנה כהן");
  });

  it("closing without choosing changes nothing, and clearing empties the field", () => {
    const onChange = vi.fn();
    render(<SearchableSelect aria-label="examiner" value="2" options={options} onValueChange={onChange} />);
    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.keyDown(document.querySelector("[cmdk-input]")!, { key: "Escape" });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.click(screen.getAllByRole("option")[0]);
    expect(onChange).toHaveBeenCalledWith("");
  });

  it("shows an imported value that is not in the list, but not an unknown id", () => {
    const { rerender } = render(<SearchableSelect value="עובד ישן" options={options} onValueChange={vi.fn()} />);
    expect(screen.getByRole("combobox")).toHaveTextContent("עובד ישן");
    rerender(<SearchableSelect value="99" options={options} onValueChange={vi.fn()} showUnknown={false} placeholder="choose" />);
    expect(screen.getByRole("combobox")).toHaveTextContent("choose");
  });
});

describe("clearing an exam select that keeps imported values", () => {
  it.each(["R", "LegacyValue"])("the clear row empties %s", async (value) => {
    const onChange = vi.fn();
    render(<FastSelect value={value} onChange={onChange} options={["R", "L"]} allowImportedValue debounceMs={0} />);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
    const clear = screen.getAllByRole("option")[0];
    expect(screen.getAllByRole("option")).toHaveLength(value === "R" ? 3 : 4);
    clear.focus();
    fireEvent.keyDown(clear, { key: "Enter" });
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(""));
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

it("choosing frees the page at once, without waiting for the list's closing animation", async () => {
  // jsdom has no stylesheet, so this stands in for Tailwind: a closing animation, and the class that skips it.
  const real = window.getComputedStyle.bind(window)
  const styles = vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
    const style = real(element, pseudo)
    const state = element.getAttribute("data-state")
    if (!element.className?.includes?.("animate-out")) return style
    const hidden = state === "closed" && element.className.includes("data-[state=closed]:hidden")
    return new Proxy(style, {
      get: (target, key) => {
        if (key === "animationName") return state === "closed" ? "exit" : "enter"
        if (key === "display" && hidden) return "none"
        const value = Reflect.get(target, key)
        return typeof value === "function" ? value.bind(target) : value
      },
    })
  })
  try {
    render(<SearchableSelect searchable value="" options={[{ value: "a", label: "Alpha" }]} onValueChange={() => {}} aria-label="Pick" />)
    fireEvent.click(screen.getByRole("combobox", { name: "Pick" }))
    fireEvent.click(await screen.findByRole("option", { name: "Alpha" }))
    expect(screen.queryByRole("option")).toBeNull()
    expect(document.body.style.pointerEvents).not.toBe("none")
  } finally {
    styles.mockRestore()
  }
})

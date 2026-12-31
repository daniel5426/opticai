// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@/localization/i18n";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chooseListSide } from "@/hooks/useListPlacement";

const names = Array.from({ length: 30 }, (_, index) => ({ id: index, name: `Option ${index}` }));
vi.mock("@/hooks/useLookupData", () => ({
  useLookupData: () => ({ data: names, loading: false, error: null, refresh: vi.fn(), createItem: vi.fn(), isCreating: false }),
}));
vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ currentUser: null }) }));

import { LookupSelect } from "@/components/ui/lookup-select";
import { CityLookupInput } from "@/components/ui/city-lookup-input";
import { ToggleTextNumberInput } from "@/components/exam/shared/ToggleTextNumberInput";

describe("chooseListSide", () => {
  it("opens down when the list fits there", () => {
    expect(chooseListSide({ top: 300, bottom: 330 }, 200, 800)).toEqual({ side: "down", maxHeight: 240 });
    expect(chooseListSide({ top: 700, bottom: 730 }, 40, 800).side).toBe("down");
  });

  it("opens up when it does not fit below and there is more room above", () => {
    expect(chooseListSide({ top: 700, bottom: 730 }, 900, 800)).toEqual({ side: "up", maxHeight: 240 });
  });

  it("stays down, only shorter, when below is still the roomier side", () => {
    expect(chooseListSide({ top: 60, bottom: 90 }, 900, 250)).toEqual({ side: "down", maxHeight: 148 });
  });

  it("keeps an upward list up while it gets shorter, and moves it when scrolling leaves no room above", () => {
    expect(chooseListSide({ top: 700, bottom: 730 }, 30, 800, "up").side).toBe("up");
    expect(chooseListSide({ top: 40, bottom: 70 }, 200, 800, "up").side).toBe("down");
  });
});

describe("lists near the bottom of the page", () => {
  let fieldTop = 700;
  beforeEach(() => {
    fieldTop = 700;
    Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 800 });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () => ({ top: fieldTop, bottom: fieldTop + 30, left: 100, right: 300, width: 200, height: 30, x: 100, y: fieldTop, toJSON: () => ({}) }));
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(900);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    delete (document.documentElement as unknown as { clientHeight?: number }).clientHeight;
  });

  const listOf = (text: string) => {
    let element: HTMLElement | null = screen.getByText(text);
    while (element && element.style.position !== "fixed") element = element.parentElement;
    return element!;
  };

  it("holds a lookup list by its bottom edge, and follows the field on scroll and resize", () => {
    render(<LookupSelect lookupType="color" onChange={vi.fn()} />);
    fireEvent.focus(screen.getByRole("textbox"));
    expect(listOf("Option 1").style.bottom).toBe("104px");
    expect(listOf("Option 1").style.top).toBe("");

    fieldTop = 600;
    fireEvent.scroll(document);
    expect(listOf("Option 1").style.bottom).toBe("204px");

    fieldTop = 20;
    fireEvent(window, new Event("resize"));
    expect(listOf("Option 1").style.top).toBe("54px");
    expect(listOf("Option 1").style.bottom).toBe("");
  });

  it("opens the city list up, and still picks from it", () => {
    const onChange = vi.fn();
    render(<CityLookupInput value="" onChange={onChange} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "חיפה" } });
    const option = screen.getAllByText("חיפה")[0];
    expect(listOf("חיפה").style.bottom).toBe("104px");
    fireEvent.mouseDown(option);
    fireEvent.click(option);
    expect(onChange).toHaveBeenLastCalledWith("חיפה");
    expect(screen.queryByText("חיפה")).toBeNull();
  });

  it("opens an exam field's ready-made values up", () => {
    render(<ToggleTextNumberInput value="" onChange={vi.fn()} textOptions={["Plano", "DS"]} />);
    fireEvent.click(screen.getByRole("button", { expanded: false }));
    expect(screen.getByRole("listbox").style.bottom).toBe("104px");
  });
});

import React from "react";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { RetinoscopTab } from "@/components/exam/RetinoscopTab";
import { RetinoscopDilationTab } from "@/components/exam/RetinoscopDilationTab";
import { ObjectiveTab } from "@/components/exam/ObjectiveTab";
import { KeratometerContactLensTab } from "@/components/exam/KeratometerContactLensTab";
import { inputSyncManager } from "@/components/exam/shared/OptimizedInputs";

beforeEach(() => {
  // The clinical navigation skips fields that are not laid out, which is all of them in jsdom.
  vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(document.body);
});
afterEach(() => {
  act(() => inputSyncManager.flush());
  cleanup();
  vi.restoreAllMocks();
});

const noop = vi.fn();
const data = { layout_instance_id: 1 } as any;
const RETINOSCOPY = [
  "r-sph", "r-cyl", "r-ax", "l-sph", "l-cyl", "l-ax", "c-pd_far", "c-pd_close",
  "r-reflex", "l-reflex", "r-pd_far", "r-pd_close", "l-pd_far", "l-pd_close",
];
const cards: Array<[string, React.ReactElement, string[]]> = [
  ["autorefractor", <RetinoscopTab retinoscopData={{ ...data, method: "auto_refractor" }} onRetinoscopChange={noop} isEditing />, RETINOSCOPY],
  ["retinoscopy", <RetinoscopTab retinoscopData={{ ...data, method: "retinoscopy" }} onRetinoscopChange={noop} isEditing />, RETINOSCOPY],
  ["dilation", <RetinoscopDilationTab retinoscopDilationData={data} onRetinoscopDilationChange={noop} isEditing />, RETINOSCOPY],
  ["objective", <ObjectiveTab objectiveData={data} onObjectiveChange={noop} isEditing />, ["r-sph", "r-cyl", "r-ax", "l-sph", "l-cyl", "l-ax", "r-se", "l-se"]],
  [
    "contact lens keratometer",
    <KeratometerContactLensTab keratometerContactLensData={data} onKeratometerContactLensChange={noop} isEditing />,
    ["r-rh", "r-rv", "r-ax", "r-ecc", "l-rh", "l-rv", "l-ax", "l-ecc", "r-avg", "r-cyl", "l-avg", "l-cyl"],
  ],
];

const stop = (name: string) => document.querySelector<HTMLElement>(`[data-tab-stop="${name}"]`)!;
const focused = () => (document.activeElement as HTMLElement).dataset.tabStop ?? document.activeElement?.textContent;

const show = (card: React.ReactElement) =>
  render(
    <div data-clinical-nav-scope="true">
      <div data-clinical-nav-card="true">{card}</div>
      <button data-clinical-nav-item="true">next card</button>
    </div>,
  );

describe.each(cards)("%s", (_, card, order) => {
  test("Tab visits every field once, in order, and leaves the card", async () => {
    const user = userEvent.setup();
    show(card);
    expect(Array.from(document.querySelectorAll<HTMLElement>("[data-tab-stop]")).map((el) => el.dataset.tabStop).sort()).toEqual([...order].sort());
    act(() => stop(order[0]).focus());
    const visited = [focused()];
    for (let i = 1; i < order.length; i++) {
      await user.tab();
      visited.push(focused());
    }
    expect(visited).toEqual(order);
    // The browser takes its own Tab step from the focused field: it has to be the card's last, or Tab would turn back.
    expect(fireEvent.keyDown(document.activeElement!, { key: "Tab" })).toBe(true);
    const stops = document.querySelectorAll("[data-tab-stop]");
    expect(document.activeElement).toBe(stops[stops.length - 1]);
  });

  test("Shift+Tab goes back the same way", async () => {
    const user = userEvent.setup();
    show(card);
    act(() => stop(order[order.length - 1]).focus());
    const visited = [focused()];
    for (let i = 1; i < order.length; i++) {
      await user.tab({ shift: true });
      visited.push(focused());
    }
    expect(visited).toEqual([...order].reverse());
  });
});

test.each([
  ["autorefractor", cards[0][1], "r-ax", "180", "l-sph"],
  ["objective", cards[3][1], "r-ax", "180", "l-sph"],
  ["contact lens keratometer", cards[4][1], "r-rv", "7.80", "r-ax"],
])("%s: a field that is typed in full moves on the way Tab does", async (_, card, from, typed, to) => {
  const user = userEvent.setup();
  show(card);
  await user.click(stop(from));
  await user.type(stop(from), typed);
  await waitFor(() => expect(focused()).toBe(to));
});

test("a completed last field goes on to the next card", async () => {
  const user = userEvent.setup();
  show(cards[4][1]);
  await user.click(stop("l-cyl"));
  await user.keyboard(" ");
  expect(focused()).toBe("next card");
});

import React, { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import i18n from "@/localization/i18n";
import { OrderFinalPrescriptionTab } from "@/components/orders/OrderFinalPrescriptionTab";

const near = { add_type: "read", sph_add_type: "read", r_sph: 3, r_sph_far: "1", r_sph_add: "2", r_ad: 2, l_sph: 2.5, l_sph_far: "0.5", l_sph_add: "2", l_ad: 2 };
let current: Record<string, unknown>;
let type: (patch: Record<string, unknown>) => void;
function Card({ data, editing = true }: { data: Record<string, unknown>; editing?: boolean }) {
  const [value, setValue] = useState(data);
  current = value;
  type = (patch) => setValue((previous) => ({ ...previous, ...patch }));
  return <OrderFinalPrescriptionTab finalPrescriptionData={value as any} isEditing={editing}
    onFinalPrescriptionChange={(field, next) => setValue((previous) => ({ ...previous, [field]: next }))} />;
}
const addHeading = () => screen.queryByText(/^ADD/);
const inputs = () => screen.getAllByRole("textbox") as HTMLInputElement[];

beforeEach(async () => { await i18n.changeLanguage("he"); });
afterEach(cleanup);

describe("an order's ADD beside a calculated SPH", () => {
  it.each([true, false])("is hidden, with its value kept (editing: %s)", (editing) => {
    render(<Card data={near} editing={editing} />);
    expect(screen.getByText("+ADD")).toBeVisible();
    expect(addHeading()).toBeNull();
    expect(current).toMatchObject({ r_ad: 2, l_ad: 2 });
  });

  it.each(["read", "bif", "mul", "far"])("is shown without a calculation (%s)", (add_type) => {
    render(<Card data={{ add_type, r_sph: 1, l_sph: 0.5, r_ad: 2, l_ad: 2 }} />);
    expect(addHeading()).not.toBeNull();
    expect(screen.queryByText("+ADD")).toBeNull();
  });

  it("stays only for the eye that did not take it", () => {
    render(<Card data={{ ...near, l_sph: 1.75 }} />);
    expect(addHeading()).not.toBeNull();
    expect(screen.getAllByText(i18n.t("orderAddInSph"))).toHaveLength(1);
  });

  it("comes back once a hand-typed SPH is left, not while it is typed", () => {
    render(<Card data={{ ...near, l_ad: undefined, l_sph_far: "", l_sph_add: "" }} />);
    const sph = inputs()[0];
    fireEvent.focus(sph);
    act(() => type({ r_sph: 4 }));
    expect(addHeading()).toBeNull();
    fireEvent.blur(sph);
    expect(addHeading()).not.toBeNull();
    expect(current.r_ad).toBe(2);
  });

  it("stays visible when it disagrees with the addition inside SPH, and while it is being corrected", () => {
    const { unmount } = render(<Card data={{ ...near, r_ad: 2.5, l_ad: "2.00" }} />);
    expect(addHeading()).not.toBeNull();
    expect(screen.getByText("+ADD")).toBeVisible();
    const add = inputs().find((input) => /2\.50?/.test(input.value))!;
    fireEvent.focus(add);
    act(() => type({ r_ad: 2 }));
    expect(addHeading()).not.toBeNull();
    expect(add).toBeInTheDocument();
    fireEvent.blur(add);
    expect(addHeading()).toBeNull();
    unmount();
    render(<Card data={{ ...near, r_ad: 2.5, l_ad: 2.5 }} editing={false} />);
    expect(addHeading()).not.toBeNull();
    expect(screen.queryByText(i18n.t("orderAddInSph"))).toBeNull();
  });
});

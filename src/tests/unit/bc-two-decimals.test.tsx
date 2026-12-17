import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Input } from "@/components/ui/input";
import { EXAM_FIELDS } from "@/components/exam/data/exam-field-definitions";

vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ currentUser: null }) }));
afterEach(cleanup);

describe.each([
  ["contact lens exam", EXAM_FIELDS.CONTACT_LENS_BC],
  ["old contact lenses", EXAM_FIELDS.BC],
])("BC in the %s card", (_name, { step, min, max }) => {
  it.each([["8.12", "8.12"], ["8.1", "8.10"]])("shows %s as %s and accepts it", (typed, shown) => {
    render(<Input aria-label="BC" type="number" step={step} min={min} max={max} defaultValue="" />);
    const input = screen.getByLabelText("BC");
    fireEvent.input(input, { target: { value: typed } });
    fireEvent.blur(input);
    expect(input).toHaveValue(shown);
    expect(input).toHaveAttribute("aria-invalid", "false");
  });

  it("starts an empty field at 7.50", () => {
    render(<Input aria-label="BC" type="number" step={step} min={min} max={max} defaultValue="" />);
    const input = screen.getByLabelText("BC");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input).toHaveValue("7.50");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input).toHaveValue("7.51");
  });
});

it("starts an empty DIAM in the old contact lenses card at 5.0", () => {
  const { step, min, max } = EXAM_FIELDS.DIAM;
  render(<Input aria-label="DIAM" type="number" step={step} min={min} max={max} defaultValue="" />);
  const input = screen.getByLabelText("DIAM");
  fireEvent.keyDown(input, { key: "ArrowUp" });
  expect(input).toHaveValue("5.0");
});

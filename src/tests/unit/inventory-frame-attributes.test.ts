import { expect, it } from "vitest";
import { frameAttributes } from "@/lib/inventory";

const form = { color: "Black", eye_size: "54/18", bridge: "18", temple_length: "", height: "" };

it("keeps an imported size that is not a number, and fields the form does not show", () => {
  const saved = JSON.parse(JSON.stringify(frameAttributes(form, { color: "Red", eye_size: "54/18", height: 40, gender: "Women" })));
  expect(saved).toEqual({ color: "Black", eye_size: "54/18", bridge: 18, gender: "Women" });
});

it("stores a typed size as a number", () => {
  expect(frameAttributes({ ...form, eye_size: "52" }).eye_size).toBe(52);
});

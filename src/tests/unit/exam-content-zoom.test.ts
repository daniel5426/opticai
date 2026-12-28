import { describe, expect, test } from "vitest";
import { EXAM_CONTENT_MIN_ZOOM, examContentZoom, largestFittingZoom } from "@/hooks/exam/useExamContentZoom";

describe("exam content zoom", () => {
  test("keeps laptop widths as they are and scales wider screens up to a limit", () => {
    expect(examContentZoom(1100)).toBe(1);
    expect(examContentZoom(1400)).toBe(1);
    expect(examContentZoom(1640)).toBe(1.17);
    expect(examContentZoom(4000)).toBe(1.6);
  });
});

describe("fitting the exam to the screen", () => {
  /** An area of `available` px and content whose unscaled height may depend on the zoom, as wrapping text does. */
  const page = (available: number, height: (zoom: number) => number) => {
    const tried: number[] = [];
    return { tried, overflow: (zoom: number) => { tried.push(zoom); return Math.max(1, zoom * height(zoom) / available); } };
  };

  test("leaves an exam that fits at its size, and never enlarges it", () => {
    const { tried, overflow } = page(900, () => 400);
    expect(largestFittingZoom(1, overflow)).toBe(1);
    expect(largestFittingZoom(1.17, overflow)).toBe(1.17);
    expect(tried).toEqual([1, 1.17]);
  });

  test("shrinks only as much as needed", () => {
    const { tried, overflow } = page(641, () => 888);
    expect(largestFittingZoom(1, overflow)).toBe(0.72);
    expect(tried.length).toBeLessThanOrEqual(3);
  });

  test.each([641, 700, 777, 853, 999])("finds the largest size when lines wrap differently at each size (%s px)", available => {
    const height = (zoom: number) => 1000 + 20 * Math.ceil(12 * zoom);
    const { tried, overflow } = page(available, height);
    const zoom = largestFittingZoom(1.3, overflow);
    expect(zoom * height(zoom)).toBeLessThanOrEqual(available);
    expect((zoom + 0.01) * height(zoom + 0.01)).toBeGreaterThan(available);
    expect(tried.length).toBeLessThanOrEqual(9);
  });

  test("stops at the smallest readable size, where the exam scrolls", () => {
    const { overflow } = page(300, () => 1842);
    expect(largestFittingZoom(1, overflow)).toBe(EXAM_CONTENT_MIN_ZOOM);
  });
});

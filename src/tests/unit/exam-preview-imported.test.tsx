import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ExamPreviewModal } from "@/components/exam/ExamPreviewModal";
import { buildFullDataLayoutDataFromExamData } from "@/pages/exam-detail/imported-layout";
import { parseLayoutData } from "@/pages/exam-detail/utils";

const fixture = vi.hoisted(() => ({ pageData: vi.fn() }));

vi.mock("@/lib/db/exams-db", () => ({ getExamPageData: fixture.pageData, examPageDataQueryKey: (id: number) => ["exam-page-data", id] }));
vi.mock("@/hooks/client/useClientDominantEye", () => ({
  normalizeDominantEye: (eye: string | null) => eye,
  useClientDominantEye: () => ({ data: null }),
}));
// The cards themselves are not under test: show which ones the preview lays out.
vi.mock("@/components/exam/ExamGridLayout", () => ({
  ExamGridLayout: ({ items }: { items: { type: string }[] }) => (
    <ul>{items.map((item) => <li key={item.type} data-testid="card">{item.type}</li>)}</ul>
  ),
}));

afterEach(cleanup);

const renderPreview = () => render(
  <QueryClientProvider client={new QueryClient()}>
    <ExamPreviewModal isOpen examId={5} onClose={() => {}} />
  </QueryClientProvider>,
);

// A SoftOptic glasses exam: no layout of its own, filled components only.
const softopticExam = {
  exam: { id: 5, client_id: 7, test_name: "ביקורת", type: "exam", exam_date: "2024-03-01", dominant_eye: "L" },
  chosen_active_instance_id: 11,
  instances: [{
    instance: { id: 11, layout_id: null, layout_data: null, is_active: true },
    layout: { id: null, name: null, layout_data: null },
    exam_data: {
      subjective: { r_sph: -1.25, l_sph: -1, card_instance_id: "subjective-1" },
      "final-subjective": { r_sph: -1.25, card_instance_id: "final-subjective-1" },
      notes: { note: "", card_instance_id: "notes-1" },
    },
  }],
};

test("lays out an imported exam that has no layout from its filled components", () => {
  const types = parseLayoutData(buildFullDataLayoutDataFromExamData(softopticExam.instances[0].exam_data, true)).items.map((item) => item.type);
  expect(types).toEqual(expect.arrayContaining(["subjective", "final-subjective"]));
  expect(types).not.toContain("notes");
});

test("does not show the imported copy of the final prescription as a second card", () => {
  const data = {
    "final-prescription": { r_sph: -1.25, card_instance_id: "final-prescription-1" },
    "compact-prescription": { r_sph: -1.25, card_instance_id: "compact-prescription-1" },
    "old-ref": { source: "x", card_instance_id: "old-ref-1" },
  };
  const types = parseLayoutData(buildFullDataLayoutDataFromExamData(data, true)).items.map((item) => item.type);
  expect(types).toEqual(["final-prescription"]);
});

test("the quick preview shows the cards of an imported exam without a layout", async () => {
  fixture.pageData.mockResolvedValue(softopticExam);
  renderPreview();
  const cards = await screen.findAllByTestId("card");
  expect(cards.map((card) => card.textContent)).toEqual(expect.arrayContaining(["subjective", "final-subjective"]));
});

test("names the dominant eye in the preview header in the app's language", async () => {
  const i18n = (await import("@/localization/i18n")).default;
  await i18n.changeLanguage("he");
  fixture.pageData.mockResolvedValue(softopticExam);
  renderPreview();
  expect(await screen.findByText(/עין שמאל/)).toBeTruthy();
  expect(screen.queryByText(/: left/)).toBeNull();
});

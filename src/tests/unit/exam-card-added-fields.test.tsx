import React, { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { FinalPrescriptionTab } from "@/components/exam/FinalPrescriptionTab";
import { ContactLensExamTab } from "@/components/exam/ContactLensExamTab";
import { ExamCardRenderer } from "@/components/exam/ExamCardRenderer";
import { inputSyncManager } from "@/components/exam/shared/OptimizedInputs";
import { ExamFieldMapper } from "@/lib/exam-field-mappings";
import { optitechExamOrderFill } from "@/lib/optitech-exam-order-fill";
import { orderCardFill, prescriptionAsOrder } from "@/lib/prescription-sources";
import { extractExamPrescription } from "@/lib/exam-prescription-print/model";
import i18n from "@/localization/i18n";

vi.mock("@/hooks/useLookupData", () => ({
  useLookupData: (type: string) => ({
    data: type === "contactLensType" ? [{ id: 1, name: "Toric" }] : type === "contactLensModel" ? [{ id: 2, name: "Acuvue Oasys" }] : [],
    loading: false, error: false, refresh: () => {}, createItem: async () => null, isCreating: false,
  }),
}));

afterEach(() => { act(() => inputSyncManager.flush()); cleanup(); });

const headers = (container: HTMLElement) =>
  Array.from(container.querySelectorAll(".exam-eye-grid > .h-4")).map((header) => header.textContent?.trim());

const VA_J = { r_va: "6/6", l_va: "6/9", comb_va: "6/5", r_j: "J1", l_j: "J2", comb_j: "J1+" };
const LENS = { r_type: "Toric", l_type: "Soft", r_model: "Acuvue Oasys", l_model: "Biofinity" };

test("the final prescription shows VA and J before the PDs, for each eye and for both", () => {
  const { container } = render(<FinalPrescriptionTab finalPrescriptionData={VA_J as any} onFinalPrescriptionChange={() => {}} isEditing />);
  expect(headers(container).slice(5)).toEqual(["ADD", "VA", "J", "PD FAR", "PD NEAR"]);
  const text = container.querySelector(".exam-eye-grid")!.textContent!;
  for (const value of ["J1", "J2", "J1+"]) expect(text).toContain(value);
  const inputs = Array.from(container.querySelectorAll("input")).map((input) => input.value).join(" ") + text;
  for (const value of ["6/6", "6/9", "6/5"]) expect(inputs).toContain(value);
});

function ContactCard({ onChange }: { onChange: (field: string, value: string) => void }) {
  const [data, setData] = useState<any>({ layout_instance_id: 1, l_type: "Soft" });
  return <ContactLensExamTab showLens isEditing contactLensExamData={data} onContactLensExamChange={(field, value) => {
    onChange(field, value);
    setData((current: any) => ({ ...current, [field]: value }));
  }} />;
}

test.each([["he", "סוג", "דגם"], ["en", "Type", "Model"], ["fr", "Type", "Modèle"]])(
  "%s: the contact lens prescription starts with the lens type and model, chosen from the clinic's lists", async (language, type, model) => {
    await act(async () => { await i18n.changeLanguage(language); });
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { container } = render(<ContactCard onChange={onChange} />);
    expect(headers(container).slice(0, 3)).toEqual([type, model, "BC"]);
    expect(screen.getByLabelText(`${type} L`)).toHaveValue("Soft");
    await user.click(screen.getByLabelText(`${type} R`));
    fireEvent.mouseDown(await screen.findByText("Toric"));
    await user.click(screen.getByLabelText(`${model} R`));
    fireEvent.mouseDown(await screen.findByText("Acuvue Oasys"));
    expect(onChange).toHaveBeenCalledWith("r_type", "Toric");
    expect(onChange).toHaveBeenCalledWith("r_model", "Acuvue Oasys");
    // Copying the row to the other eye takes the lens too.
    await user.click(container.querySelector('[title="Click to copy from R eye"]')!);
    expect(screen.getByLabelText(`${type} L`)).toHaveValue("Toric");
    expect(screen.getByLabelText(`${model} L`)).toHaveValue("Acuvue Oasys");
  },
);

test("the lens is on the card in an exam, and only in the lens details in an order", () => {
  const card = { id: "contact-lens-exam", type: "contact-lens-exam" } as any;
  const show = (exam: unknown) => render(
    <ExamCardRenderer item={card} rowCards={[card]} isEditing={false} mode="detail" hideEyeLabels={false} detailProps={{
      isEditing: false, isNewMode: false, exam, formData: {}, examFormData: { "contact-lens-exam": LENS }, fieldHandlers: {},
      handleInputChange: () => {}, handleSelectChange: () => {}, setFormData: () => {}, handleNotesChange: () => {}, allRows: [[card]],
    } as any} />,
  );
  const exam = show({ id: 3 });
  expect(exam.container.querySelector('input[value="Acuvue Oasys"]')).not.toBeNull();
  exam.unmount();
  expect(show(null).container.querySelector('input[value="Acuvue Oasys"]')).toBeNull();
});

test("copy and paste between cards takes VA, J and the lens", () => {
  expect(ExamFieldMapper.copyData(VA_J, {}, "final-subjective", "final-prescription")).toMatchObject(VA_J);
  expect(ExamFieldMapper.copyData(VA_J, {}, "final-prescription", "final-subjective")).toMatchObject(VA_J);
  expect(ExamFieldMapper.copyData(LENS, {}, "contact-lens-details", "contact-lens-exam")).toMatchObject(LENS);
  expect(ExamFieldMapper.copyData(LENS, {}, "contact-lens-exam", "contact-lens-details")).toMatchObject(LENS);
  // These cards name the same field differently.
  expect(ExamFieldMapper.copyData({ r_lens_type: "Toric" }, {}, "old-contact-lenses", "contact-lens-exam")).toMatchObject({ r_type: "Toric" });
  expect(ExamFieldMapper.copyData({ r_type: "Toric" }, {}, "contact-lens-exam", "new-contact-lenses")).toMatchObject({ r_lens_type: "Toric" });
  // A card without them leaves them as they are.
  expect(ExamFieldMapper.copyData({ r_sph: "-1" }, { ...LENS }, "over-refraction", "contact-lens-exam")).toMatchObject(LENS);
});

test("an order opened from an exam takes the prescribed lens into its lens details", () => {
  const page = (exam: any, exam_data: any) => ({ exam, instances: [{ exam_data }] }) as any;
  expect(optitechExamOrderFill(page({ test_name: "בדיקה" }, { "contact-lens-exam-c1": { r_sph: "-1", ...LENS } })).contactDetails).toEqual(LENS);
  expect(optitechExamOrderFill(page({ test_name: "בדיקה" }, { "contact-lens-exam-c1": { r_sph: "-1", r_type: "" } }))).toEqual({});
});

test("filling an order's prescription from another one replaces its VA and J too", () => {
  expect(orderCardFill(prescriptionAsOrder({ r_sph: -2, ...VA_J }, "glasses"), "glasses")).toMatchObject(VA_J);
  expect(orderCardFill(prescriptionAsOrder({ r_sph: -2 }, "glasses"), "glasses")).toMatchObject({ r_va: "", comb_va: "", l_j: "", comb_j: "" });
});

test("the printed prescription has the glasses VA, and the lens the prescription itself names", () => {
  const print = (exam: any, exam_data: any) => {
    const result = extractExamPrescription({ exam, instances: [{ exam_data }] });
    if (result.status !== "ok") throw new Error(result.status);
    return { ...result.data, column: (key: string) => result.data.columns.find((column) => column.key === key) };
  };
  const glasses = print({ type: "exam" }, { "final-prescription-f1": { r_sph: -1, ...VA_J } });
  expect(glasses.column("va")).toMatchObject({ r: "6/6", l: "6/9" });
  expect(glasses.combined).toContainEqual({ labelKey: "combinedVa", value: "6/5" });
  const contact = print({ type: "opticlens" }, {
    "contact-lens-exam-c1": { r_sph: -1, ...LENS },
    "contact-lens-details-d1": { r_model: "Trial lens", l_model: "Trial lens" },
  });
  expect(contact.column("brand")).toMatchObject({ r: "Acuvue Oasys", l: "Biofinity" });
  expect(contact.column("type")).toMatchObject({ r: "Toric", l: "Soft" });
});

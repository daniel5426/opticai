import { apiClient } from "@/lib/api-client";
import { clientFullName } from "@/lib/client-name";
import { getClientById } from "@/lib/db/clients-db";
import { getExamPageData } from "@/lib/db/exams-db";
import { getSettings } from "@/lib/db/settings-db";
import type { Clinic, Company, OpticalExam } from "@/lib/db/schema-interface";
import { formatAddress } from "@/lib/order-docx/formatters";
import { printHtml } from "@/lib/pdf-exporter";
import { extractExamPrescription, type ExamPrescriptionResult, type PrescriptionPrintKind } from "./model";
import { renderPrescriptionHtml, type Translate } from "./render";

export { extractExamPrescription, examHasComponent, examPrescriptionKind } from "./model";
export type { ExamPrescriptionResult, PrescriptionPrintKind } from "./model";
export { renderPrescriptionHtml } from "./render";

type PrintableExam = Pick<OpticalExam, "id" | "client_id" | "clinic_id" | "user_id" | "exam_date"> & {
  full_name?: string;
  username?: string;
};

/** The name of the card a message about the prescription refers to. */
export const prescriptionComponentName = (t: Translate, kind: PrescriptionPrintKind) =>
  t(kind === "contact" ? "examPrescriptionPrint.componentContact" : "examPrescriptionPrint.componentGlasses");

/** The message shown instead of printing, or null when the prescription printed. */
export function prescriptionPrintMessage(t: Translate, result: ExamPrescriptionResult): { title: string; description: string } | null {
  if (result.status === "ok") return null;
  const component = prescriptionComponentName(t, result.kind);
  return {
    title: t(`examPrescriptionPrint.${result.status}Title`),
    description: t(`examPrescriptionPrint.${result.status}`, { component, interpolation: { escapeValue: false } }),
  };
}

const dateText = (value: string | Date | undefined | null, language: string) => {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString({ he: "he-IL", en: "en-GB", fr: "fr-FR" }[language] || "he-IL");
};

async function examinerName(exam: PrintableExam) {
  if (exam.full_name || exam.username) return exam.full_name || exam.username || "";
  if (!exam.user_id) return "";
  const staff = await apiClient.getRecordStaff();
  const user = staff.data?.find((member) => member.id === exam.user_id);
  return user?.full_name || user?.username || "";
}

/**
 * Prints an exam's final prescription through the app's print preview.
 * Returns the result, so the caller can explain why nothing printed.
 */
export async function printExamPrescription(
  exam: PrintableExam,
  { t, language, dir }: { t: Translate; language: string; dir: "rtl" | "ltr" },
): Promise<ExamPrescriptionResult> {
  if (!exam.id) throw new Error("Exam has no id");
  const page = await getExamPageData(exam.id);
  if (!page) throw new Error("Exam data unavailable");
  const result = extractExamPrescription(page);
  if (result.status !== "ok") return result;

  const clinicId = page.exam?.clinic_id ?? exam.clinic_id;
  const [client, clinicResponse, settings, examiner] = await Promise.all([
    getClientById(exam.client_id),
    clinicId ? apiClient.getRecordClinic(clinicId) : Promise.resolve({ data: null }),
    clinicId ? getSettings(clinicId).catch(() => null) : Promise.resolve(null),
    examinerName(exam),
  ]);
  const clinic = (clinicResponse as { data?: Clinic | null }).data || null;
  const company = clinic?.company_id ? ((await apiClient.getCompany(clinic.company_id)).data as Company | undefined) : undefined;

  const html = renderPrescriptionHtml(
    {
      data: result.data,
      branch: {
        name: clinic?.clinic_name || clinic?.name || company?.name || "",
        company: company?.name,
        address: formatAddress([clinic?.clinic_address || clinic?.location, clinic?.clinic_city, clinic?.clinic_postal_code]),
        phone: clinic?.phone_number,
        email: clinic?.email,
        website: clinic?.clinic_website,
        license: clinic?.license_number,
        logo: settings?.clinic_logo_path || company?.logo_path,
      },
      clientName: clientFullName(client),
      clientIdNumber: client?.national_id || "",
      examDate: dateText(page.exam?.exam_date ?? exam.exam_date, language),
      examiner,
      printedDate: dateText(new Date(), language),
    },
    t,
    language,
    dir,
  );
  await printHtml(html, { kind: "prescription" });
  return result;
}

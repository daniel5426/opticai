import type { PrescriptionPrintData } from "./model";

export type Translate = (key: string, options?: Record<string, unknown>) => string;

export interface PrescriptionDocument {
  data: PrescriptionPrintData;
  branch: {
    name: string;
    company?: string;
    address?: string;
    phone?: string;
    email?: string;
    website?: string;
    license?: string;
    logo?: string;
  };
  clientName: string;
  clientIdNumber: string;
  examDate: string;
  examiner: string;
  printedDate: string;
}

function htmlText(value?: string | number | null): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// A logo the page can load on its own: a web address or an embedded image.
const printableLogo = (logo?: string) => (logo && /^(https?:|data:image\/)/i.test(logo.trim()) ? logo.trim() : "");

// The order and referral print styles: Arial, hairlines, muted labels, A4.
const CSS = `
  @page { size: A4; margin: 15mm 18mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; color: #1f2937; background: #fff; font: 11pt/1.45 Arial, Assistant, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .branch { display: flex; align-items: center; gap: 14px; padding-bottom: 10px; border-bottom: 2px solid #2256aa; }
  .branch .main { flex: 1; }
  .branch .printed { align-self: flex-start; text-align: end; white-space: nowrap; }
  .branch .printed .k { display: block; font-size: 8.5pt; color: #6b7280; }
  .branch .printed .v { font-size: 10.5pt; font-weight: 700; }
  .branch img { max-height: 60px; max-width: 150px; object-fit: contain; }
  .branch .name { font-size: 17pt; font-weight: 700; color: #2256aa; }
  .branch .company { font-size: 10pt; color: #6b7280; }
  .branch .lines { font-size: 9.5pt; color: #4b5563; margin-top: 2px; }
  .branch .lines span + span::before { content: " · "; color: #9ca3af; }
  h1 { text-align: center; font-size: 18pt; margin: 22px 0 16px; letter-spacing: .3px; }
  .details { display: grid; grid-template-columns: 1.4fr 1fr 1fr 1.2fr; background: #f5f7fb; border-radius: 10px; padding: 12px 0; margin-bottom: 22px; break-inside: avoid; }
  .details .item { padding: 0 16px; min-width: 0; text-align: center; }
  .details .item + .item { border-inline-start: 1px solid #dde3ec; }
  .details .k { display: block; font-size: 8.5pt; color: #6b7280; margin-bottom: 3px; }
  .details .v { display: block; font-size: 11.5pt; font-weight: 700; color: #111827; overflow-wrap: anywhere; }
  .rx { width: 100%; border-collapse: collapse; table-layout: fixed; direction: ltr; text-align: center; break-inside: avoid; }
  .rx th, .rx td { border: 1px solid #c9d1de; padding: 8px 4px; overflow-wrap: anywhere; }
  .rx th { background: #eef2f8; color: #374151; font-size: 9.5pt; font-weight: 700; }
  .rx th.eye, .rx td.eye { width: 34px; font-weight: 700; color: #1f2937; background: #eef2f8; }
  .rx td { font-size: 12pt; }
  .rx td.text { font-size: 10pt; }
  .extra { margin-top: 10px; font-size: 10.5pt; }
  .extra span { display: inline-block; margin-inline-end: 22px; }
  .extra .k { color: #6b7280; margin-inline-end: 4px; }
  .ltr { direction: ltr; unicode-bidi: isolate; }
`;

export function renderPrescriptionHtml(doc: PrescriptionDocument, t: Translate, language: string, dir: "rtl" | "ltr"): string {
  const k = (key: string, options?: Record<string, unknown>) => htmlText(t(`examPrescriptionPrint.${key}`, options));
  const { branch, data } = doc;
  const logo = printableLogo(branch.logo);
  const contact = [
    branch.address && htmlText(branch.address),
    branch.phone && `${k("phone")}: <span class="ltr">${htmlText(branch.phone)}</span>`,
    branch.email && `<span class="ltr">${htmlText(branch.email)}</span>`,
    branch.website && `<span class="ltr">${htmlText(branch.website)}</span>`,
    branch.license && `${k("license")}: ${htmlText(branch.license)}`,
  ]
    .filter(Boolean)
    .map((part) => `<span>${part}</span>`)
    .join("");
  const header = `<header class="branch">${logo ? `<img src="${htmlText(logo)}" alt="" />` : ""}<div class="main">
    <div class="name">${htmlText(branch.name)}</div>
    ${branch.company && branch.company !== branch.name ? `<div class="company">${htmlText(branch.company)}</div>` : ""}
    ${contact ? `<div class="lines">${contact}</div>` : ""}
  </div><div class="printed"><span class="k">${k("printed")}</span><span class="v ltr">${htmlText(doc.printedDate)}</span></div></header>`;

  const item = (key: string, value: string, ltr = false) =>
    `<div class="item"><span class="k">${k(key)}</span><span class="v"${ltr ? ' dir="ltr"' : ""}>${htmlText(value) || "—"}</span></div>`;
  const details = `<section class="details">${item("client", doc.clientName)}${item("idNumber", doc.clientIdNumber, true)}${item("examDate", doc.examDate, true)}${item("examiner", doc.examiner)}</section>`;

  const label = (column: PrescriptionPrintData["columns"][number]) => (column.labelKey ? k(column.labelKey) : htmlText(column.label));
  const row = (eye: "r" | "l") =>
    `<tr><td class="eye">${k(eye === "r" ? "right" : "left")}</td>${data.columns
      .map((column) => `<td${column.text ? ` class="text" dir="auto"` : ""}>${htmlText(column[eye])}</td>`)
      .join("")}</tr>`;
  const table = `<table class="rx"><thead><tr><th class="eye"></th>${data.columns.map((column) => `<th${column.labelKey ? ` dir="${dir}"` : ""}>${label(column)}</th>`).join("")}</tr></thead><tbody>${row("r")}${row("l")}</tbody></table>`;

  const extras = [
    ...(data.glassesType ? [[k("glassesType"), k(`glassesTypes.${data.glassesType}`)]] : []),
    ...data.combined.map((entry) => [k(entry.labelKey), `<span class="ltr">${htmlText(entry.value)}</span>`]),
  ];
  const extra = extras.length ? `<div class="extra">${extras.map(([name, value]) => `<span><span class="k">${name}:</span>${value}</span>`).join("")}</div>` : "";

  const title = k(data.kind === "contact" ? "titleContact" : "titleGlasses");
  return `<!doctype html><html dir="${dir}" lang="${htmlText(language)}"><head><meta charset="utf-8" /><title>${title}</title><style>${CSS}</style></head><body>${header}<h1>${title}</h1>${details}${table}${extra}</body></html>`;
}

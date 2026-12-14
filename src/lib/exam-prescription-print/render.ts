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
  issuedDate: string;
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
  .branch img { max-height: 60px; max-width: 150px; object-fit: contain; }
  .branch .name { font-size: 17pt; font-weight: 700; color: #2256aa; }
  .branch .company { font-size: 10pt; color: #6b7280; }
  .branch .lines { font-size: 9.5pt; color: #4b5563; margin-top: 2px; }
  .branch .lines span + span::before { content: " · "; color: #9ca3af; }
  h1 { text-align: center; font-size: 18pt; margin: 22px 0 16px; letter-spacing: .3px; }
  .details { width: 100%; border-collapse: collapse; margin-bottom: 18px; }
  .details td { padding: 6px 8px; border: 1px solid #d9dee7; width: 25%; vertical-align: top; }
  .details .k { display: block; font-size: 8.5pt; color: #6b7280; }
  .details .v { font-weight: 700; }
  .rx { width: 100%; border-collapse: collapse; table-layout: fixed; direction: ltr; text-align: center; break-inside: avoid; }
  .rx th, .rx td { border: 1px solid #c9d1de; padding: 8px 4px; overflow-wrap: anywhere; }
  .rx th { background: #eef2f8; color: #374151; font-size: 9.5pt; font-weight: 700; }
  .rx th.eye, .rx td.eye { width: 34px; font-weight: 700; color: #1f2937; background: #eef2f8; }
  .rx td { font-size: 12pt; }
  .rx td.text { font-size: 10pt; }
  .extra { margin-top: 10px; font-size: 10.5pt; }
  .extra span { display: inline-block; margin-inline-end: 22px; }
  .extra .k { color: #6b7280; margin-inline-end: 4px; }
  .sign { display: flex; justify-content: space-between; gap: 40px; margin-top: 70px; break-inside: avoid; }
  .sign div { flex: 1; text-align: center; border-top: 1px solid #1f2937; padding-top: 6px; font-size: 10pt; color: #374151; }
  .sign .who { display: block; font-weight: 700; color: #1f2937; }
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
  const header = `<header class="branch">${logo ? `<img src="${htmlText(logo)}" alt="" />` : ""}<div>
    <div class="name">${htmlText(branch.name)}</div>
    ${branch.company && branch.company !== branch.name ? `<div class="company">${htmlText(branch.company)}</div>` : ""}
    ${contact ? `<div class="lines">${contact}</div>` : ""}
  </div></header>`;

  const cell = (key: string, value: string, ltr = false) =>
    `<td><span class="k">${k(key)}</span><span class="v${ltr ? " ltr" : ""}">${htmlText(value) || "&nbsp;"}</span></td>`;
  const details = `<table class="details"><tr>${cell("client", doc.clientName)}${cell("idNumber", doc.clientIdNumber, true)}${cell("examDate", doc.examDate, true)}${cell("examiner", doc.examiner)}</tr></table>`;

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

  const sign = `<div class="sign"><div><span class="who">${htmlText(doc.examiner) || "&nbsp;"}</span>${k("signature")}</div><div><span class="who">&nbsp;</span>${k("stamp")}</div><div><span class="who ltr">${htmlText(doc.issuedDate)}</span>${k("issued")}</div></div>`;

  const title = k(data.kind === "contact" ? "titleContact" : "titleGlasses");
  return `<!doctype html><html dir="${dir}" lang="${htmlText(language)}"><head><meta charset="utf-8" /><title>${title}</title><style>${CSS}</style></head><body>${header}<h1>${title}</h1>${details}${table}${extra}${sign}</body></html>`;
}

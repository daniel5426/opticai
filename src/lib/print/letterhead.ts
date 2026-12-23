import type PizZip from "pizzip";
import type { PrintLogo } from "./print-logo";

/**
 * The top of a printout that carries the store's logo: logo and store details at the start,
 * the document's title at the end. Printouts without a logo keep their own plain heading.
 */
export interface Letterhead {
  logo: PrintLogo;
  storeName: string;
  /** Address, then phone and email. */
  storeLines: string[];
}

/** The store's contact details on two short lines. */
export const storeContactLines = (address: string, ...contact: string[]) =>
  [address, contact.filter(Boolean).join(" · ")].filter(Boolean);

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export const logoHtml = (logo: PrintLogo) =>
  `<img class="store-logo" src="${escapeHtml(logo.src)}" alt="" style="width:${logo.width}mm;height:${logo.height}mm" />`;

export const LETTERHEAD_CSS = `
  .letterhead { display: flex; align-items: center; gap: 5mm; }
  .letterhead .store-logo { display: block; flex: none; }
  .letterhead .store { flex: 1; min-width: 0; overflow-wrap: anywhere; line-height: 1.4; }
  .letterhead .store-name { font-size: 11.5pt; font-weight: 700; color: #111; }
  .letterhead .store-line { font-size: 8pt; color: #666; }
  .letterhead .document { flex: none; text-align: end; }
`;

/** `document` is the document's own title, already as HTML. */
export function letterheadHtml({ logo, storeName, storeLines }: Letterhead, document: string) {
  return `${logoHtml(logo)}<div class="store"><div class="store-name">${escapeHtml(storeName)}</div>${storeLines
    .map((line) => `<div class="store-line">${escapeHtml(line)}</div>`)
    .join("")}</div><div class="document">${document}</div>`;
}

const TWIPS_PER_MM = 1440 / 25.4;
const EMU_PER_MM = 36000;
const LOGO_REL = "rIdStoreLogo";

/** The logo as a run inside a Word paragraph; `addWordLogo` puts the picture itself in the file. */
function wordLogoRun({ width, height }: PrintLogo) {
  const size = `cx="${Math.round(width * EMU_PER_MM)}" cy="${Math.round(height * EMU_PER_MM)}"`;
  return `<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0"><wp:extent ${size}/><wp:docPr id="1" name="Logo"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="${LOGO_REL}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

/** The same heading for Word. `store` and `document` are paragraphs; `width` and `documentWidth` are in twips. */
export function wordLetterhead({ logo, store, document, width, documentWidth, rule }: {
  logo: PrintLogo;
  store: string;
  document: string;
  width: number;
  documentWidth: number;
  rule: string;
}) {
  const logoWidth = Math.ceil(logo.width * TWIPS_PER_MM) + 20;
  const widths = [logoWidth, width - logoWidth - documentWidth, documentWidth];
  const cell = (content: string, index: number, side: number) =>
    `<w:tc><w:tcPr><w:tcW w:w="${widths[index]}" w:type="dxa"/><w:tcBorders><w:bottom w:val="single" w:sz="12" w:space="0" w:color="${rule}"/></w:tcBorders><w:tcMar><w:left w:w="${side}" w:type="dxa"/><w:bottom w:w="120" w:type="dxa"/><w:right w:w="${side}" w:type="dxa"/></w:tcMar><w:vAlign w:val="center"/></w:tcPr>${content}</w:tc>`;
  const picture = `<w:p><w:pPr><w:bidi/><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:jc w:val="left"/></w:pPr>${wordLogoRun(logo)}</w:p>`;
  return `<w:tbl><w:tblPr><w:bidiVisual/><w:tblW w:w="${width}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths
    .map((value) => `<w:gridCol w:w="${value}"/>`)
    .join("")}</w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr>${cell(picture, 0, 0)}${cell(store, 1, 200)}${cell(document, 2, 0)}</w:tr></w:tbl>`;
}

/** Adds the picture to a Word file whose document uses `wordLetterhead`. */
export function addWordLogo(zip: PizZip, logo: PrintLogo) {
  const rels = "word/_rels/document.xml.rels";
  const relationships = zip.file(rels)?.asText()
    ?? '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  zip.file(rels, relationships.replace("</Relationships>", `<Relationship Id="${LOGO_REL}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/></Relationships>`));
  const types = "[Content_Types].xml";
  zip.file(types, zip.file(types)!.asText().replace("<Default ", '<Default Extension="png" ContentType="image/png"/><Default '));
  zip.file("word/media/logo.png", logo.src.slice(logo.src.indexOf(",") + 1), { base64: true });
}

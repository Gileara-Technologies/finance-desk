// Fills the official two-page "Internal Expenditure Request & Approval" form (a fillable
// PDF template) with pdf-lib, and re-brands its header and footer for the unit raising
// the request. The output stays fillable so approvers and Finance can complete page 2.
import { PDFCheckBox, PDFDocument, PDFFont, PDFImage, PDFPage, PDFTextField, StandardFonts, rgb } from "pdf-lib";
import { Dec } from "./money";
import type { ExpenseRequest } from "./expenditure";

const TYPE_BOXES: Record<string, string> = {
  allowance: "Type_Allowance",
  advance: "Type_Advance",
  reimbursement: "Type_Reimbursement",
  operational: "Type_Operational_Expense",
  other: "Type_Other",
};
const DOC_BOXES: Record<string, string> = { attached: "Docs_Attached", pending: "Docs_Pending", not_available: "Docs_Not_Available" };
const APPROVAL_PREFIX = { dept: "Dept", ops: "OpsReview" } as const;
const MIN_FONT = 5.5;
const MULTILINE_FLAG = 1 << 12;

// Template geometry (points, top-left origin as measured on the template).
const PAGE_H = 841.89; // A4 height in points
const HEADER_LOGO = { x: 54, top: 24, w: 115.2, h: 53.7 };
const TAGLINE = { x: 398, top: 34, w: 142, h: 12 };
const FOOTER_LOGO = { x: 54, top: 799.5, w: 60, h: 25 };
const FOOTER_TEXT = { x: 200, top: 798.5, w: 342, h: 13 };
const SLATE = rgb(0x66 / 255, 0x78 / 255, 0x82 / 255);
const INK = rgb(0x26 / 255, 0x39 / 255, 0x43 / 255);

export interface FormBrand {
  /** The unit's display name, e.g. "Gileara Marketing". */
  unitName: string;
  /** Optional strapline printed at the top right. */
  tagline?: string;
  /** PNG or JPEG bytes of the unit's wide logo. */
  logo?: Uint8Array;
}

export function ghanaDate(iso: string): string {
  if (!iso || iso.length !== 10) return iso || "";
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

function plainAmount(value: string): string {
  const d = Dec.parse(String(value || "").replaceAll(",", "").replace("GHS", "").trim());
  return d && !d.isNeg() ? d.toFixed(2) : value || "";
}

function plainQty(value: string): string {
  const d = Dec.parse(String(value || "").replaceAll(",", "").trim());
  if (!d) return value || "";
  return d.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
}

export function formValues(record: ExpenseRequest): Record<string, string | boolean> {
  const v: Record<string, string | boolean> = {
    Request_Reference: record.number || "DRAFT",
    Date_Submitted: ghanaDate(record.dateSubmitted),
    Department_Component: record.department,
    Project_Cost_Centre: record.project,
    Requesting_Officer_Position: record.requester,
    Approving_Line_Manager: record.lineManager,
    Payee_Recipient: record.payee,
    Date_Funds_Required: ghanaDate(record.dateRequired),
    Type_Other_Specify: record.typeOther,
    Reason_For_Request: record.reason,
    Payment_Route_Account_Details: record.paymentRoute,
    Budget_Line_Funding_Source: record.budgetLine,
    Missing_Evidence_Explanation: record.missingEvidence,
    Total_Requested_GHS: record.totals.requested,
  };
  record.items.forEach((item, i) => {
    const n = i + 1;
    v[`Item${n}_Description`] = item.description;
    v[`Item${n}_Qty`] = plainQty(item.qty);
    v[`Item${n}_Unit_GHS`] = plainAmount(item.unit);
    v[`Item${n}_Total_GHS`] = record.totals.items[i] || "";
  });
  for (const [key, prefix] of Object.entries(APPROVAL_PREFIX)) {
    const block = record.approvals[key as keyof typeof APPROVAL_PREFIX];
    v[`${prefix}_Name_Position`] = block?.name || "";
    v[`${prefix}_Decision_Remarks`] = block?.decision || "";
    v[`${prefix}_Date`] = ghanaDate(block?.date || "");
  }
  const ticked = new Set(record.types.map((t) => TYPE_BOXES[t]).filter(Boolean));
  if (DOC_BOXES[record.documents]) ticked.add(DOC_BOXES[record.documents]);
  for (const name of [...Object.values(TYPE_BOXES), ...Object.values(DOC_BOXES)]) v[name] = ticked.has(name);
  return v;
}

function wrappedLines(font: PDFFont, text: string, width: number, size: number): number {
  let lines = 0;
  for (const para of text.split("\n")) {
    lines += 1;
    let current = "";
    for (const word of para.split(" ")) {
      const trial = `${current} ${word}`.trim();
      if (font.widthOfTextAtSize(trial, size) <= width || !current) current = trial;
      else {
        lines += 1;
        current = word;
      }
    }
  }
  return lines;
}

function fitSize(font: PDFFont, text: string, w: number, h: number, size: number, multiline: boolean): number {
  if (!text) return size;
  const width = w - 4;
  while (size > MIN_FONT) {
    if (multiline ? wrappedLines(font, text, width, size) * size * 1.15 <= h - 2 : font.widthOfTextAtSize(text, size) <= width) return size;
    size = Math.round((size - 0.5) * 10) / 10;
  }
  return MIN_FONT;
}

function safe(font: PDFFont, text: string): string {
  let out = "";
  for (const ch of text) {
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      out += ch === "\u20B5" ? "GHS" : "?";
    }
  }
  return out;
}

async function embedImage(doc: PDFDocument, bytes?: Uint8Array): Promise<PDFImage | null> {
  if (!bytes || bytes.length < 4) return null;
  try {
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return await doc.embedPng(bytes);
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return await doc.embedJpg(bytes);
  } catch {
    return null;
  }
  return null;
}

function cover(page: PDFPage, box: { x: number; top: number; w: number; h: number }) {
  page.drawRectangle({ x: box.x, y: PAGE_H - box.top - box.h, width: box.w, height: box.h, color: rgb(1, 1, 1) });
}

function drawFitted(page: PDFPage, image: PDFImage, box: { x: number; top: number; w: number; h: number }) {
  const scale = Math.min(box.w / image.width, box.h / image.height);
  const w = image.width * scale;
  const h = image.height * scale;
  page.drawImage(image, { x: box.x, y: PAGE_H - box.top - box.h + (box.h - h) / 2, width: w, height: h });
}

function rebrand(page: PDFPage, index: number, font: PDFFont, bold: PDFFont, brand: FormBrand, logo: PDFImage | null) {
  cover(page, HEADER_LOGO);
  cover(page, TAGLINE);
  cover(page, FOOTER_LOGO);
  cover(page, FOOTER_TEXT);
  if (logo) {
    drawFitted(page, logo, HEADER_LOGO);
    drawFitted(page, logo, FOOTER_LOGO);
  } else {
    page.drawText(safe(bold, brand.unitName), { x: HEADER_LOGO.x, y: PAGE_H - HEADER_LOGO.top - 32, size: 16, font: bold, color: INK });
  }
  if (brand.tagline) {
    const t = safe(font, brand.tagline);
    page.drawText(t, { x: 538.2 - font.widthOfTextAtSize(t, 7), y: PAGE_H - 42.4, size: 7, font, color: SLATE });
  }
  const footer = safe(font, `${brand.unitName.toUpperCase()}  |  INTERNAL DOCUMENT`);
  page.drawText(footer, { x: 202.6, y: PAGE_H - 806.6, size: 7, font, color: SLATE });
  page.drawText("PAGE ", { x: 512, y: PAGE_H - 808.4, size: 7, font, color: SLATE });
  page.drawText(String(index + 1), { x: 533.3, y: PAGE_H - 808.4, size: 9, font, color: INK });
}

/** Fill the template for a request. `template` is the bytes of expenditure-form.pdf. */
export async function renderExpenseForm(record: ExpenseRequest, template: Uint8Array, brand: FormBrand): Promise<Uint8Array> {
  const doc = await PDFDocument.load(template);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const form = doc.getForm();
  const values = formValues(record);
  for (const field of form.getFields()) {
    const name = field.getName();
    if (!(name in values)) continue;
    const value = values[name];
    if (field instanceof PDFCheckBox) {
      if (value) field.check();
      else field.uncheck();
    } else if (field instanceof PDFTextField) {
      const text = safe(font, String(value ?? ""));
      const widget = field.acroField.getWidgets()[0];
      const rect = widget.getRectangle();
      const da = field.acroField.getDefaultAppearance() || "";
      const base = Number(/([\d.]+)\s+Tf/.exec(da)?.[1] || 9) || 9;
      const multiline = (field.acroField.getFlags() & MULTILINE_FLAG) !== 0;
      field.setText(text);
      field.setFontSize(fitSize(font, text, rect.width, rect.height, base, multiline));
    }
  }
  form.updateFieldAppearances(font);
  const logo = await embedImage(doc, brand.logo);
  doc.getPages().forEach((page, i) => rebrand(page, i, font, bold, brand, logo));
  doc.setTitle(`Expenditure request ${record.number || "draft"}`);
  doc.setAuthor(brand.unitName);
  doc.setSubject("Internal Expenditure Request & Approval");
  doc.setProducer("Finance Desk");
  doc.setCreator("Finance Desk");
  return doc.save();
}

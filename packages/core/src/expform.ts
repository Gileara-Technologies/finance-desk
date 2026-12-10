// Executive A4 "Internal Expenditure Request & Approval" fillable PDF, drawn with pdf-lib.
// Produces a crisp 2-page (+ schedule page when >4 items) AcroForm document styled to match
// the invoice PDF: dark navy headers, structured cards, clean signature boxes, and consistent
// Page X of Y footers. All form fields remain fillable so approvers and Finance can complete page 2.
import {
  PDFCheckBox,
  PDFDocument,
  PDFFont,
  PDFImage,
  PDFPage,
  PDFTextField,
  StandardFonts,
  TextAlignment,
  rgb,
  type RGB,
} from "pdf-lib";
import { Dec } from "./money";
import { ITEM_ROWS, type ExpenseRequest } from "./expenditure";
import { cedisInWords } from "./words";

const TYPE_BOXES: Record<string, string> = {
  allowance: "Type_Allowance",
  advance: "Type_Advance",
  reimbursement: "Type_Reimbursement",
  operational: "Type_Operational_Expense",
  other: "Type_Other",
};
const DOC_BOXES: Record<string, string> = {
  attached: "Docs_Attached",
  pending: "Docs_Pending",
  not_available: "Docs_Not_Available",
};
const APPROVAL_PREFIX = { dept: "Dept", ops: "OpsReview" } as const;
const MIN_FONT = 6;

// A4 geometry in points
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MX = 48;
const CW = PAGE_W - 2 * MX; // 499.28 pt
const FOOTER_RULE_Y = 40;

const hex = (h: string): RGB => {
  const clean = h.replace("#", "").trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return rgb(0.06, 0.16, 0.26);
  return rgb(parseInt(clean.slice(0, 2), 16) / 255, parseInt(clean.slice(2, 4), 16) / 255, parseInt(clean.slice(4, 6), 16) / 255);
};

// Shared executive palette (matches pdf.ts)
const DEFAULT_PRIMARY = hex("0F2942");
const DEFAULT_ACCENT = hex("00A896");
const INK = hex("0F172A");
const BODY = hex("334155");
const MUTED = hex("64748B");
const SUBTLE = hex("94A3B8");
const WHITE = hex("FFFFFF");
const SURFACE = hex("F8FAFC");
const SURFACE_ALT = hex("F1F5F9");
const BORDER = hex("E2E8F0");
const BORDER_STRONG = hex("CBD5E1");

const STATUS_STYLE: Record<string, { bg: RGB; fg: RGB; border: RGB; label: string }> = {
  draft: { bg: hex("F1F5F9"), fg: hex("475569"), border: hex("CBD5E1"), label: "DRAFT" },
  returned: { bg: hex("FEF3C7"), fg: hex("B45309"), border: hex("FDE68A"), label: "RETURNED" },
  submitted: { bg: hex("E0F2FE"), fg: hex("0369A1"), border: hex("BAE6FD"), label: "SUBMITTED" },
  endorsement: { bg: hex("E0F2FE"), fg: hex("0369A1"), border: hex("BAE6FD"), label: "ENDORSEMENT" },
  ops: { bg: hex("E0E7FF"), fg: hex("4338CA"), border: hex("C7D2FE"), label: "OPS REVIEW" },
  verification: { bg: hex("EDE9FE"), fg: hex("6D28D9"), border: hex("DDD6FE"), label: "FINANCE CHECK" },
  authorisation: { bg: hex("FEF3C7"), fg: hex("B45309"), border: hex("FDE68A"), label: "AUTHORISATION" },
  approved: { bg: hex("DCFCE7"), fg: hex("15803D"), border: hex("BBF7D0"), label: "APPROVED" },
  payment: { bg: hex("DBEAFE"), fg: hex("1D4ED8"), border: hex("BFDBFE"), label: "AWAITING PAYMENT" },
  paid: { bg: hex("DCFCE7"), fg: hex("15803D"), border: hex("BBF7D0"), label: "PAID" },
  reconciled: { bg: hex("D1FAE5"), fg: hex("047857"), border: hex("A7F3D0"), label: "RECONCILED" },
  rejected: { bg: hex("FEE2E2"), fg: hex("B91C1C"), border: hex("FECACA"), label: "REJECTED" },
  cancelled: { bg: hex("F1F5F9"), fg: hex("64748B"), border: hex("CBD5E1"), label: "CANCELLED" },
};

export interface FormBrand {
  /** The unit's display name, e.g. "Gileara Marketing". */
  unitName: string;
  /** Optional strapline printed at the top right. */
  tagline?: string;
  /** PNG or JPEG bytes of the unit's wide logo. */
  logo?: Uint8Array;
  /** Optional unit brand primary hex colour. */
  primary?: string;
  /** Optional unit brand accent hex colour. */
  accent?: string;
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
    // A supplier's bill in another currency is shown with the payee: the request is in cedis.
    Payee_Recipient: (() => {
      const b = record as ExpenseRequest & { billCurrency?: string; billRate?: string; billAmount?: string };
      return b.billCurrency && b.billAmount
        ? `${record.payee} (bill ${b.billCurrency} ${b.billAmount}${b.billRate ? ` at GHS ${b.billRate}` : ""})`
        : record.payee;
    })(),
    Date_Funds_Required: ghanaDate(record.dateRequired),
    Type_Other_Specify: record.typeOther,
    Reason_For_Request: record.reason,
    Payment_Route_Account_Details: record.paymentRoute,
    Budget_Line_Funding_Source: record.budgetLine,
    Missing_Evidence_Explanation: record.missingEvidence,
    Total_Requested_GHS: record.totals.requested,
  };
  const scheduled = needsSchedule(record);
  record.items.slice(0, scheduled ? ITEM_ROWS - 1 : ITEM_ROWS).forEach((item, i) => {
    const n = i + 1;
    v[`Item${n}_Description`] = item.description;
    v[`Item${n}_Qty`] = plainQty(item.qty);
    v[`Item${n}_Unit_GHS`] = plainAmount(item.unit);
    v[`Item${n}_Total_GHS`] = record.totals.items[i] || "";
  });
  if (scheduled) {
    // The form's last row carries the rest; the schedule page lists each line.
    const rest = record.totals.items
      .slice(ITEM_ROWS - 1)
      .reduce((sum, t) => sum.add(Dec.parse(t) ?? Dec.zero()), Dec.zero())
      .toFixed(2);
    const count = record.items.length - (ITEM_ROWS - 1);
    v[`Item${ITEM_ROWS}_Description`] = `Lines ${ITEM_ROWS} to ${record.items.length} (${count} lines): see the schedule attached`;
    v[`Item${ITEM_ROWS}_Qty`] = "1";
    v[`Item${ITEM_ROWS}_Unit_GHS`] = rest;
    v[`Item${ITEM_ROWS}_Total_GHS`] = rest;
  }
  for (const [key, prefix] of Object.entries(APPROVAL_PREFIX)) {
    const block = record.approvals[key as keyof typeof APPROVAL_PREFIX];
    v[`${prefix}_Name_Position`] = block?.name || "";
    v[`${prefix}_Decision_Remarks`] = block?.decision || "";
    v[`${prefix}_Date`] = ghanaDate(block?.date || "");
  }
  // Each signed step fills its block with who signed (by name when known), what they said and when.
  for (const [prefix, step] of signedBlocks(record)) {
    v[`${prefix}_Name_Position`] = step.byName || step.by;
    if (step.decision) v[`${prefix}_Decision_Remarks`] = step.decision;
    v[`${prefix}_Date`] = ghanaDate(step.on);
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
  const width = Math.max(12, w - 6);
  while (size > MIN_FONT) {
    if (multiline ? wrappedLines(font, text, width, size) * size * 1.2 <= h - 4 : font.widthOfTextAtSize(text, size) <= width) return size;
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
    return await doc.embedPng(bytes).catch(() => doc.embedJpg(bytes));
  } catch {
    return null;
  }
}

interface SignedStep {
  step: string;
  by: string;
  byName?: string;
  on: string;
  decision: string;
  signature?: string;
}

/** The form's four approval blocks and the step that fills each one: the latest of its kind. */
const BLOCK_OF_STEP: Record<string, string> = {
  endorse: "Dept",
  review: "OpsReview",
  verify: "Finance",
  authorise: "Authorisation",
};

export function signedBlocks(record: ExpenseRequest): [string, SignedStep][] {
  const steps = (record as ExpenseRequest & { steps?: SignedStep[] }).steps || [];
  const latest = new Map<string, SignedStep>();
  for (const st of steps) {
    const block = BLOCK_OF_STEP[st.step];
    if (block) latest.set(block, st);
    // Sent back or rejected after a block was signed: that signature no longer stands.
    if (st.step === "sendBack") latest.clear();
  }
  return [...latest.entries()];
}

function pngFromDataUrl(url?: string): Uint8Array | null {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/]+=*)$/.exec(String(url || ""));
  if (!m) return null;
  const bin = atob(m[1]);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** More lines than the form's rows: they go on a schedule page. */
export function needsSchedule(record: ExpenseRequest): boolean {
  return record.items.length > ITEM_ROWS;
}

interface FieldOpts {
  x: number;
  y: number;
  w: number;
  h: number;
  baseSize?: number;
  multiline?: boolean;
  align?: TextAlignment;
  fill?: RGB;
  border?: RGB;
}

function addTextField(
  doc: PDFDocument,
  page: PDFPage,
  font: PDFFont,
  name: string,
  value: string,
  opts: FieldOpts,
): PDFTextField {
  const form = doc.getForm();
  const field = form.createTextField(name);
  if (opts.multiline) field.enableMultiline();
  if (opts.align !== undefined) field.setAlignment(opts.align);
  field.addToPage(page, {
    x: opts.x,
    y: opts.y,
    width: opts.w,
    height: opts.h,
    borderWidth: opts.border ? 0.6 : 0,
    borderColor: opts.border,
    backgroundColor: opts.fill ?? WHITE,
    textColor: INK,
  });
  const text = safe(font, value);
  field.setText(text);
  field.setFontSize(fitSize(font, text, opts.w, opts.h, opts.baseSize ?? 9, Boolean(opts.multiline)));
  return field;
}

function addCheckBox(
  doc: PDFDocument,
  page: PDFPage,
  font: PDFFont,
  name: string,
  checked: boolean,
  label: string,
  x: number,
  y: number,
  size = 10,
): PDFCheckBox {
  const form = doc.getForm();
  const cb = form.createCheckBox(name);
  cb.addToPage(page, {
    x,
    y,
    width: size,
    height: size,
    borderWidth: 0.75,
    borderColor: BORDER_STRONG,
    backgroundColor: WHITE,
    textColor: DEFAULT_PRIMARY,
  });
  if (checked) cb.check();
  else cb.uncheck();
  page.drawText(safe(font, label), { x: x + size + 5, y: y + 1.8, size: 8.3, font, color: BODY });
  return cb;
}

function drawPill(page: PDFPage, bold: PDFFont, label: string, rightX: number, topY: number, bg: RGB, fg: RGB, border: RGB): number {
  const size = 7.5;
  const text = safe(bold, label);
  const tw = bold.widthOfTextAtSize(text, size);
  const padX = 8;
  const pillW = tw + 2 * padX;
  const pillH = 15;
  const px = rightX - pillW;
  const py = topY - pillH;
  page.drawRectangle({ x: px, y: py, width: pillW, height: pillH, color: bg, borderColor: border, borderWidth: 0.75 });
  page.drawText(text, { x: px + padX, y: py + 4.8, size, font: bold, color: fg });
  return pillH;
}

function drawChrome(
  page: PDFPage,
  index: number,
  total: number,
  font: PDFFont,
  bold: PDFFont,
  brand: FormBrand,
  logo: PDFImage | null,
  primary: RGB,
  accent: RGB,
  refText: string,
  subtitle?: string,
): void {
  // Top full-bleed executive brand accent bar
  const barH = index === 0 ? 5 : 3.5;
  page.drawRectangle({ x: 0, y: PAGE_H - barH, width: PAGE_W * 0.72, height: barH, color: primary });
  page.drawRectangle({ x: PAGE_W * 0.72, y: PAGE_H - barH, width: PAGE_W * 0.28, height: barH, color: accent });

  // Compact running header on page 2+
  if (index > 0) {
    const hy = PAGE_H - 34;
    let lx = MX;
    if (logo) {
      const ih = 18;
      const scale = Math.min(84 / logo.width, ih / logo.height);
      const iw = logo.width * scale;
      const dh = logo.height * scale;
      page.drawImage(logo, { x: MX, y: hy - dh / 2 + 2, width: iw, height: dh });
      lx += iw + 10;
    } else {
      page.drawText(safe(bold, brand.unitName), { x: MX, y: hy - 2, size: 9, font: bold, color: primary });
      lx += bold.widthOfTextAtSize(safe(bold, brand.unitName), 9) + 10;
    }
    if (subtitle) {
      page.drawText(safe(font, subtitle), { x: lx, y: hy - 1.5, size: 8, font, color: MUTED });
    }
    const rightText = safe(bold, `EXPENDITURE REQUEST  ·  ${refText}`);
    page.drawText(rightText, {
      x: MX + CW - bold.widthOfTextAtSize(rightText, 8),
      y: hy - 1.5,
      size: 8,
      font: bold,
      color: primary,
    });
    page.drawLine({ start: { x: MX, y: hy - 12 }, end: { x: MX + CW, y: hy - 12 }, thickness: 0.6, color: BORDER });
  }

  // Executive footer on every page
  page.drawLine({ start: { x: MX, y: FOOTER_RULE_Y }, end: { x: MX + CW, y: FOOTER_RULE_Y }, thickness: 0.6, color: BORDER });
  page.drawRectangle({ x: MX, y: FOOTER_RULE_Y - 0.5, width: 32, height: 1.5, color: accent });

  const fy = FOOTER_RULE_Y - 12;
  const footerLeft = safe(font, `${brand.unitName.toUpperCase()}  |  INTERNAL DOCUMENT`);
  page.drawText(footerLeft, { x: MX, y: fy, size: 7.5, font, color: MUTED });

  const pageLabel = `Page ${index + 1} of ${total}`;
  page.drawText(pageLabel, {
    x: MX + CW - bold.widthOfTextAtSize(pageLabel, 7.5),
    y: fy,
    size: 7.5,
    font: bold,
    color: SUBTLE,
  });
}

function drawSectionLabel(page: PDFPage, bold: PDFFont, text: string, x: number, y: number, primary: RGB, accent: RGB): void {
  page.drawRectangle({ x, y: y - 1, width: 3, height: 10, color: accent });
  page.drawText(safe(bold, text), { x: x + 8, y, size: 8.5, font: bold, color: primary });
}

function drawSchedule(
  doc: PDFDocument,
  record: ExpenseRequest,
  font: PDFFont,
  bold: PDFFont,
  primary: RGB,
): void {
  const cols = [
    { x: MX, w: 28, label: "#" },
    { x: MX + 28, w: 259.28, label: "Description" },
    { x: MX + 287.28, w: 54, label: "Qty", right: true },
    { x: MX + 341.28, w: 76, label: "Unit (GHS)", right: true },
    { x: MX + 417.28, w: 82, label: "Total (GHS)", right: true },
  ];

  let page = doc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - 68;

  const drawHeader = () => {
    page.drawText(safe(bold, "Schedule of expenditure lines"), { x: MX, y: PAGE_H - 72, size: 13.5, font: bold, color: primary });
    page.drawText(safe(font, `Request ${record.number || "DRAFT"}  ·  continues the expenditure lines on page 1`), {
      x: MX,
      y: PAGE_H - 87,
      size: 8.5,
      font,
      color: MUTED,
    });
    y = PAGE_H - 104;
    const hdrH = 22;
    page.drawRectangle({ x: MX, y: y - hdrH, width: CW, height: hdrH, color: primary });
    for (const c of cols) {
      const t = safe(bold, c.label);
      const tx = c.right ? c.x + c.w - 8 - bold.widthOfTextAtSize(t, 8) : c.x + 8;
      page.drawText(t, { x: tx, y: y - 14.5, size: 8, font: bold, color: WHITE });
    }
    y -= hdrH;
  };

  drawHeader();
  const size = 8.5;
  record.items.forEach((item, i) => {
    const words = safe(font, item.description || "").split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let cur = "";
    const maxDescW = cols[1].w - 16;
    for (const w of words) {
      const trial = cur ? `${cur} ${w}` : w;
      if (font.widthOfTextAtSize(trial, size) <= maxDescW || !cur) cur = trial;
      else {
        lines.push(cur);
        cur = w;
      }
    }
    lines.push(cur);

    const rowH = Math.max(20, lines.length * 11.5 + 10);
    if (y - rowH < 84) {
      page = doc.addPage([PAGE_W, PAGE_H]);
      drawHeader();
    }
    if (i % 2 === 1) {
      page.drawRectangle({ x: MX, y: y - rowH, width: CW, height: rowH, color: SURFACE });
    }
    const cells = [String(i + 1), "", plainQty(item.qty), plainAmount(item.unit), record.totals.items[i] || ""];
    cells.forEach((t, k) => {
      if (k === 1) return;
      const c = cols[k];
      const text = safe(font, t);
      const cellFont = k === 4 ? bold : font;
      const tx = c.right ? c.x + c.w - 8 - cellFont.widthOfTextAtSize(text, size) : c.x + 8;
      page.drawText(text, { x: tx, y: y - 13.5, size, font: cellFont, color: k === 0 ? MUTED : INK });
    });
    lines.forEach((l, k) => {
      page.drawText(l, { x: cols[1].x + 8, y: y - 13.5 - k * 11.5, size, font, color: INK });
    });
    y -= rowH;
    page.drawLine({ start: { x: MX, y }, end: { x: MX + CW, y }, thickness: 0.45, color: BORDER });
  });

  // Highlighted total banner
  if (y - 36 < 68) {
    page = doc.addPage([PAGE_W, PAGE_H]);
    drawHeader();
  }
  y -= 8;
  const barH = 26;
  page.drawRectangle({ x: MX, y: y - barH, width: CW, height: barH, color: primary });
  page.drawText("TOTAL REQUESTED", { x: MX + 10, y: y - 16.5, size: 8.5, font: bold, color: WHITE });
  const totalText = safe(bold, `GHS ${record.totals.requested || "0.00"}`);
  page.drawText(totalText, {
    x: MX + CW - 10 - bold.widthOfTextAtSize(totalText, 10.5),
    y: y - 17,
    size: 10.5,
    font: bold,
    color: WHITE,
  });
}

/**
 * Render an executive two-page (plus optional schedule page) Expenditure Request & Approval PDF.
 * Signature keeps `_template` for backward compatibility with existing callers; all 65 official
 * AcroForm fields are created cleanly and remain fillable.
 */
export async function renderExpenseForm(record: ExpenseRequest, _template: Uint8Array, brand: FormBrand): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const logo = await embedImage(doc, brand.logo);
  const primary = brand.primary ? hex(brand.primary) : DEFAULT_PRIMARY;
  const accent = brand.accent ? hex(brand.accent) : DEFAULT_ACCENT;

  const v = formValues(record);
  const str = (k: string) => String(v[k] ?? "");
  const bool = (k: string) => Boolean(v[k]);
  const refText = str("Request_Reference") || "DRAFT";

  // ============================================================================
  // PAGE 1: REQUEST SUMMARY, LINE ITEMS & SUPPORTING JUSTIFICATION
  // ============================================================================
  const p1 = doc.addPage([PAGE_W, PAGE_H]);
  const rightX = MX + CW;

  // --- Executive Header ---
  const hTop = PAGE_H - 22;
  if (logo) {
    const scale = Math.min(130 / logo.width, 34 / logo.height);
    const iw = logo.width * scale;
    const ih = logo.height * scale;
    p1.drawImage(logo, { x: MX, y: hTop - ih, width: iw, height: ih });
    if (brand.tagline) {
      p1.drawText(safe(italic, brand.tagline), { x: MX, y: hTop - ih - 12, size: 7.8, font: italic, color: MUTED });
    }
  } else {
    p1.drawText(safe(bold, brand.unitName), { x: MX, y: hTop - 18, size: 15, font: bold, color: primary });
    if (brand.tagline) {
      p1.drawText(safe(italic, brand.tagline), { x: MX, y: hTop - 32, size: 8, font: italic, color: MUTED });
    }
  }

  // Right: Title + Status pill + Ref & Date box
  const titleStr = "EXPENDITURE REQUEST";
  p1.drawText(titleStr, { x: rightX - bold.widthOfTextAtSize(titleStr, 15.5), y: hTop - 15, size: 15.5, font: bold, color: primary });

  const st = STATUS_STYLE[record.status] ?? STATUS_STYLE.draft;
  drawPill(p1, bold, st.label, rightX, hTop - 22, st.bg, st.fg, st.border);

  // Reference & Submission Date mini-grid
  const metaW = 215;
  const metaX = rightX - metaW;
  const metaTop = hTop - 42;
  const metaH = 34;
  p1.drawRectangle({ x: metaX, y: metaTop - metaH, width: metaW, height: metaH, color: SURFACE, borderColor: BORDER, borderWidth: 0.75 });
  p1.drawRectangle({ x: metaX, y: metaTop - 2, width: metaW, height: 2, color: accent });
  p1.drawLine({ start: { x: metaX + 122, y: metaTop - 5 }, end: { x: metaX + 122, y: metaTop - metaH + 4 }, thickness: 0.5, color: BORDER });

  p1.drawText("REFERENCE NO.", { x: metaX + 7, y: metaTop - 11, size: 6.5, font: bold, color: MUTED });
  addTextField(doc, p1, bold, "Request_Reference", refText, {
    x: metaX + 5,
    y: metaTop - 31,
    w: 112,
    h: 16,
    baseSize: 9,
    fill: SURFACE,
  });

  p1.drawText("DATE SUBMITTED", { x: metaX + 129, y: metaTop - 11, size: 6.5, font: bold, color: MUTED });
  addTextField(doc, p1, font, "Date_Submitted", str("Date_Submitted"), {
    x: metaX + 127,
    y: metaTop - 31,
    w: metaW - 132,
    h: 16,
    baseSize: 8.8,
    fill: SURFACE,
  });

  let y = metaTop - metaH - 10;
  p1.drawLine({ start: { x: MX, y }, end: { x: rightX, y }, thickness: 0.75, color: BORDER });
  y -= 10;

  // --- Transaction Type Strip ---
  const typeH = 40;
  p1.drawRectangle({ x: MX, y: y - typeH, width: CW, height: typeH, color: SURFACE, borderColor: BORDER, borderWidth: 0.75 });
  p1.drawRectangle({ x: MX, y: y - typeH, width: 3, height: typeH, color: accent });
  p1.drawText("TRANSACTION TYPE", { x: MX + 10, y: y - 11.5, size: 7, font: bold, color: MUTED });

  const cbY = y - 31;
  addCheckBox(doc, p1, font, "Type_Allowance", bool("Type_Allowance"), "Allowance", MX + 10, cbY);
  addCheckBox(doc, p1, font, "Type_Advance", bool("Type_Advance"), "Advance", MX + 82, cbY);
  addCheckBox(doc, p1, font, "Type_Reimbursement", bool("Type_Reimbursement"), "Reimbursement", MX + 148, cbY);
  addCheckBox(doc, p1, font, "Type_Operational_Expense", bool("Type_Operational_Expense"), "Operational", MX + 242, cbY);
  addCheckBox(doc, p1, font, "Type_Other", bool("Type_Other"), "Other:", MX + 322, cbY);
  addTextField(doc, p1, font, "Type_Other_Specify", str("Type_Other_Specify"), {
    x: MX + 368,
    y: cbY - 2,
    w: CW - 376,
    h: 15,
    baseSize: 8.2,
    border: BORDER_STRONG,
  });

  y -= typeH + 10;

  // --- Structured 2-Column Request Details Card ---
  const cardH = 166;
  const colGap = 14;
  const colW = (CW - 24 - colGap) / 2;
  const leftColX = MX + 12;
  const rightColX = leftColX + colW + colGap;

  p1.drawRectangle({ x: MX, y: y - cardH, width: CW, height: cardH, color: SURFACE, borderColor: BORDER, borderWidth: 0.75 });
  p1.drawRectangle({ x: MX, y: y - cardH, width: 3, height: cardH, color: primary });
  p1.drawLine({
    start: { x: leftColX + colW + colGap / 2, y: y - 10 },
    end: { x: leftColX + colW + colGap / 2, y: y - cardH + 10 },
    thickness: 0.5,
    color: BORDER,
  });

  const drawFieldCell = (label: string, name: string, x: number, topY: number, w: number, h = 18, multiline = false) => {
    p1.drawText(label, { x, y: topY - 8, size: 7, font: bold, color: MUTED });
    addTextField(doc, p1, font, name, str(name), {
      x,
      y: topY - 12 - h,
      w,
      h,
      baseSize: 8.8,
      multiline,
      border: BORDER,
    });
  };

  let cy = y - 8;
  drawFieldCell("DEPARTMENT / COMPONENT", "Department_Component", leftColX, cy, colW);
  drawFieldCell("PROJECT / COST CENTRE", "Project_Cost_Centre", rightColX, cy, colW);
  cy -= 36;
  drawFieldCell("REQUESTING OFFICER & POSITION", "Requesting_Officer_Position", leftColX, cy, colW);
  drawFieldCell("APPROVING LINE MANAGER", "Approving_Line_Manager", rightColX, cy, colW);
  cy -= 36;
  drawFieldCell("PAYEE / VENDOR RECIPIENT", "Payee_Recipient", leftColX, cy, colW);
  drawFieldCell("DATE FUNDS REQUIRED", "Date_Funds_Required", rightColX, cy, colW);
  cy -= 36;
  drawFieldCell("PAYMENT METHOD & ACCOUNT / MOMO DETAILS", "Payment_Route_Account_Details", leftColX, cy, colW, 34, true);
  drawFieldCell("BUDGET LINE / FUNDING SOURCE", "Budget_Line_Funding_Source", rightColX, cy, colW, 34, true);

  y -= cardH + 12;

  // --- Expenditure Breakdown Table ---
  drawSectionLabel(p1, bold, "EXPENDITURE BREAKDOWN", MX, y - 4, primary, accent);
  y -= 14;

  const cols = [
    { x: MX, w: 26, label: "#" },
    { x: MX + 26, w: 263.28, label: "Description" },
    { x: MX + 289.28, w: 52, label: "Qty", right: true },
    { x: MX + 341.28, w: 76, label: "Unit (GHS)", right: true },
    { x: MX + 417.28, w: 82, label: "Total (GHS)", right: true },
  ];

  const hdrH = 22;
  p1.drawRectangle({ x: MX, y: y - hdrH, width: CW, height: hdrH, color: primary });
  for (const c of cols) {
    const t = safe(bold, c.label);
    const tx = c.right ? c.x + c.w - 8 - bold.widthOfTextAtSize(t, 8) : c.x + 8;
    p1.drawText(t, { x: tx, y: y - 14.5, size: 8, font: bold, color: WHITE });
  }
  y -= hdrH;

  const itemRowH = 24;
  for (let i = 1; i <= ITEM_ROWS; i++) {
    const rowFill = i % 2 === 0 ? SURFACE : WHITE;
    p1.drawRectangle({ x: MX, y: y - itemRowH, width: CW, height: itemRowH, color: rowFill });
    p1.drawText(String(i), { x: cols[0].x + 9, y: y - 15.5, size: 8.5, font: bold, color: MUTED });

    addTextField(doc, p1, font, `Item${i}_Description`, str(`Item${i}_Description`), {
      x: cols[1].x + 3,
      y: y - itemRowH + 3,
      w: cols[1].w - 6,
      h: itemRowH - 6,
      baseSize: 8.5,
      fill: rowFill,
    });
    addTextField(doc, p1, font, `Item${i}_Qty`, str(`Item${i}_Qty`), {
      x: cols[2].x + 3,
      y: y - itemRowH + 3,
      w: cols[2].w - 6,
      h: itemRowH - 6,
      baseSize: 8.5,
      align: TextAlignment.Right,
      fill: rowFill,
    });
    addTextField(doc, p1, font, `Item${i}_Unit_GHS`, str(`Item${i}_Unit_GHS`), {
      x: cols[3].x + 3,
      y: y - itemRowH + 3,
      w: cols[3].w - 6,
      h: itemRowH - 6,
      baseSize: 8.5,
      align: TextAlignment.Right,
      fill: rowFill,
    });
    addTextField(doc, p1, bold, `Item${i}_Total_GHS`, str(`Item${i}_Total_GHS`), {
      x: cols[4].x + 3,
      y: y - itemRowH + 3,
      w: cols[4].w - 6,
      h: itemRowH - 6,
      baseSize: 8.5,
      align: TextAlignment.Right,
      fill: rowFill,
    });

    y -= itemRowH;
    p1.drawLine({ start: { x: MX, y }, end: { x: rightX, y }, thickness: 0.45, color: BORDER });
  }

  // Highlighted Total Row
  const totH = 26;
  p1.drawRectangle({ x: MX, y: y - totH, width: CW, height: totH, color: SURFACE_ALT, borderColor: primary, borderWidth: 0.8 });
  p1.drawRectangle({ x: MX, y: y - totH, width: 3.5, height: totH, color: primary });
  p1.drawText("TOTAL AMOUNT REQUESTED (GHS)", { x: MX + 12, y: y - 16.5, size: 8.5, font: bold, color: primary });
  addTextField(doc, p1, bold, "Total_Requested_GHS", str("Total_Requested_GHS"), {
    x: cols[4].x - 16,
    y: y - totH + 3.5,
    w: cols[4].w + 13,
    h: totH - 7,
    baseSize: 10,
    align: TextAlignment.Right,
    fill: WHITE,
    border: BORDER_STRONG,
  });
  y -= totH;

  // Amount in words
  const words = record.totals.requested ? cedisInWords(record.totals.requested) : "";
  if (words) {
    p1.drawText(safe(italic, `Amount in words: ${words}`), { x: MX + 2, y: y - 12, size: 8, font: italic, color: BODY });
    y -= 16;
  }

  y -= 10;

  // --- Supporting Justification & Evidence Card ---
  const justH = 166;
  p1.drawRectangle({ x: MX, y: y - justH, width: CW, height: justH, color: SURFACE, borderColor: BORDER, borderWidth: 0.75 });
  p1.drawRectangle({ x: MX, y: y - justH, width: 3, height: justH, color: accent });

  p1.drawText("SUPPORTING JUSTIFICATION / PURPOSE FOR REQUEST", { x: MX + 12, y: y - 13, size: 7.2, font: bold, color: MUTED });
  addTextField(doc, p1, font, "Reason_For_Request", str("Reason_For_Request"), {
    x: MX + 12,
    y: y - 82,
    w: CW - 24,
    h: 64,
    baseSize: 8.8,
    multiline: true,
    border: BORDER,
  });

  const docRowY = y - 101;
  p1.drawText("SUPPORTING DOCUMENTS:", { x: MX + 12, y: docRowY + 2, size: 7.2, font: bold, color: MUTED });
  addCheckBox(doc, p1, font, "Docs_Attached", bool("Docs_Attached"), "Attached", MX + 132, docRowY);
  addCheckBox(doc, p1, font, "Docs_Pending", bool("Docs_Pending"), "Pending", MX + 216, docRowY);
  addCheckBox(doc, p1, font, "Docs_Not_Available", bool("Docs_Not_Available"), "Not available", MX + 296, docRowY);

  p1.drawText("MISSING EVIDENCE EXPLANATION (IF APPLICABLE)", { x: MX + 12, y: y - 118, size: 7, font: bold, color: MUTED });
  addTextField(doc, p1, font, "Missing_Evidence_Explanation", str("Missing_Evidence_Explanation"), {
    x: MX + 12,
    y: y - justH + 8,
    w: CW - 24,
    h: 34,
    baseSize: 8.4,
    multiline: true,
    border: BORDER,
  });

  // ============================================================================
  // PAGE 2: APPROVAL & SIGN-OFF CHAIN + FINANCE DISBURSEMENT & RECONCILIATION
  // ============================================================================
  const p2 = doc.addPage([PAGE_W, PAGE_H]);
  let y2 = PAGE_H - 64;

  drawSectionLabel(p2, bold, "APPROVAL & SIGN-OFF CHAIN", MX, y2, primary, accent);
  y2 -= 14;

  const signedMap = new Map(signedBlocks(record));
  const approvalCards: { prefix: string; title: string; role: string }[] = [
    { prefix: "Dept", title: "1. Departmental Endorsement", role: "Line Manager / Department Head" },
    { prefix: "OpsReview", title: "2. Operational Review", role: "Managing Director / Operations" },
    { prefix: "Finance", title: "3. Finance Verification", role: "Finance & Budget Control" },
    { prefix: "Authorisation", title: "4. Final Authorisation", role: "Executive Sign-off" },
  ];

  const cardGapX = 12;
  const cardGapY = 12;
  const aCardW = (CW - cardGapX) / 2;
  const aCardH = 172;
  const sigBoxes = new Map<string, { x: number; y: number; w: number; h: number }>();

  approvalCards.forEach((card, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const cx = MX + col * (aCardW + cardGapX);
    const topY = y2 - row * (aCardH + cardGapY);
    const step = signedMap.get(card.prefix);
    const isSigned = Boolean(step);

    // Card frame
    p2.drawRectangle({ x: cx, y: topY - aCardH, width: aCardW, height: aCardH, color: WHITE, borderColor: BORDER, borderWidth: 0.75 });
    // Card header bar
    const chH = 26;
    p2.drawRectangle({ x: cx, y: topY - chH, width: aCardW, height: chH, color: SURFACE_ALT });
    p2.drawRectangle({ x: cx, y: topY - chH, width: 3, height: chH, color: isSigned ? accent : primary });
    p2.drawLine({ start: { x: cx, y: topY - chH }, end: { x: cx + aCardW, y: topY - chH }, thickness: 0.5, color: BORDER });

    p2.drawText(card.title, { x: cx + 9, y: topY - 11.5, size: 8.5, font: bold, color: primary });
    p2.drawText(card.role, { x: cx + 9, y: topY - 21.5, size: 7, font, color: MUTED });

    drawPill(
      p2,
      bold,
      isSigned ? "SIGNED" : "PENDING",
      cx + aCardW - 6,
      topY - 5.5,
      isSigned ? hex("DCFCE7") : hex("F1F5F9"),
      isSigned ? hex("15803D") : hex("64748B"),
      isSigned ? hex("BBF7D0") : hex("CBD5E1"),
    );

    const innerW = aCardW - 18;
    // Name & Position
    p2.drawText("NAME & POSITION", { x: cx + 9, y: topY - 37, size: 6.5, font: bold, color: MUTED });
    addTextField(doc, p2, font, `${card.prefix}_Name_Position`, str(`${card.prefix}_Name_Position`), {
      x: cx + 9,
      y: topY - 58,
      w: innerW,
      h: 18,
      baseSize: 8.5,
      border: BORDER,
      fill: SURFACE,
    });

    // Decision & Remarks
    p2.drawText("DECISION & REMARKS", { x: cx + 9, y: topY - 69, size: 6.5, font: bold, color: MUTED });
    addTextField(doc, p2, font, `${card.prefix}_Decision_Remarks`, str(`${card.prefix}_Decision_Remarks`), {
      x: cx + 9,
      y: topY - 107,
      w: innerW,
      h: 34,
      baseSize: 8.2,
      multiline: true,
      border: BORDER,
      fill: SURFACE,
    });

    // Signature box (left) & Date box (right)
    const sigW = innerW - 76;
    const sigX = cx + 9;
    const sigY = topY - aCardH + 10;
    const sigH = 38;
    p2.drawText("SIGNATURE", { x: sigX, y: sigY + sigH + 3, size: 6.5, font: bold, color: MUTED });
    p2.drawRectangle({ x: sigX, y: sigY, width: sigW, height: sigH, color: WHITE, borderColor: BORDER_STRONG, borderWidth: 0.7 });
    // Subtle signature baseline
    p2.drawLine({ start: { x: sigX + 6, y: sigY + 8 }, end: { x: sigX + sigW - 6, y: sigY + 8 }, thickness: 0.4, color: BORDER });

    addTextField(doc, p2, font, `${card.prefix}_Signature`, "", {
      x: sigX + 2,
      y: sigY + 2,
      w: sigW - 4,
      h: sigH - 4,
      baseSize: 8,
    });
    sigBoxes.set(card.prefix, { x: sigX, y: sigY, w: sigW, h: sigH });

    const dateX = sigX + sigW + 8;
    const dateW = 68;
    p2.drawText("DATE", { x: dateX, y: sigY + sigH + 3, size: 6.5, font: bold, color: MUTED });
    addTextField(doc, p2, font, `${card.prefix}_Date`, str(`${card.prefix}_Date`), {
      x: dateX,
      y: sigY + 10,
      w: dateW,
      h: 20,
      baseSize: 8.3,
      align: TextAlignment.Center,
      border: BORDER,
      fill: SURFACE,
    });
  });

  y2 -= 2 * aCardH + cardGapY + 18;

  // --- Finance Disbursement & Reconciliation Card ---
  drawSectionLabel(p2, bold, "FINANCE DISBURSEMENT & RECONCILIATION (FOR FINANCE USE)", MX, y2, primary, accent);
  y2 -= 12;

  const finH = 204;
  p2.drawRectangle({ x: MX, y: y2 - finH, width: CW, height: finH, color: SURFACE, borderColor: BORDER, borderWidth: 0.75 });
  p2.drawRectangle({ x: MX, y: y2 - finH, width: 3, height: finH, color: primary });

  const fColGap = 14;
  const fColW = (CW - 24 - fColGap) / 2;
  const fLeftX = MX + 12;
  const fRightX = fLeftX + fColW + fColGap;

  const drawFinField = (label: string, name: string, x: number, topY: number, rightAlign = false) => {
    p2.drawText(label, { x, y: topY - 8, size: 7, font: bold, color: MUTED });
    addTextField(doc, p2, font, name, "", {
      x,
      y: topY - 30,
      w: fColW,
      h: 18,
      baseSize: 8.8,
      align: rightAlign ? TextAlignment.Right : TextAlignment.Left,
      border: BORDER,
    });
  };

  let fy = y2 - 8;
  drawFinField("APPROVED AMOUNT (GHS)", "Approved_Amount_GHS", fLeftX, fy, true);
  drawFinField("AMOUNT PAID (GHS)", "Amount_Paid_GHS", fRightX, fy, true);
  fy -= 38;
  drawFinField("PAYMENT RECIPIENT", "Payment_Recipient", fLeftX, fy);
  drawFinField("ACTUAL PAYMENT DATE", "Actual_Payment_Date", fRightX, fy);
  fy -= 38;
  drawFinField("PAYMENT METHOD", "Payment_Method", fLeftX, fy);
  drawFinField("TRANSACTION / VOUCHER REFERENCE", "Transaction_Voucher_Reference", fRightX, fy);
  fy -= 38;
  drawFinField("EVIDENCE FILED AT", "Evidence_Filed_At", fLeftX, fy);
  drawFinField("OUTSTANDING ADVANCE BALANCE (GHS)", "Outstanding_Advance_Balance", fRightX, fy, true);

  // Disbursement status checkboxes strip
  const stY = y2 - finH + 14;
  p2.drawLine({ start: { x: MX + 12, y: stY + 20 }, end: { x: rightX - 12, y: stY + 20 }, thickness: 0.5, color: BORDER });
  p2.drawText("DISBURSEMENT STATUS:", { x: MX + 12, y: stY + 2, size: 7, font: bold, color: MUTED });
  addCheckBox(doc, p2, font, "Status_Not_Yet_Released", false, "Not yet released", MX + 122, stY);
  addCheckBox(doc, p2, font, "Status_Paid", false, "Paid", MX + 224, stY);
  addCheckBox(doc, p2, font, "Status_Awaiting_Evidence", false, "Awaiting evidence", MX + 276, stY);
  addCheckBox(doc, p2, font, "Status_Reconciled", false, "Reconciled", MX + 384, stY);

  // Finalize AcroForm appearances before drawing signature images on top
  doc.getForm().updateFieldAppearances(font);

  // Draw properly scaled & centered signature images inside their boxed slots (never overflowing!)
  for (const [prefix, step] of signedBlocks(record)) {
    const bytes = pngFromDataUrl(step.signature);
    const box = sigBoxes.get(prefix);
    if (!bytes || !box) continue;
    let image: PDFImage;
    try {
      image = await doc.embedPng(bytes);
    } catch {
      continue;
    }
    const padX = 6;
    const padY = 4;
    const maxW = box.w - 2 * padX;
    const maxH = box.h - 2 * padY;
    const scale = Math.min(maxW / image.width, maxH / image.height);
    const dw = image.width * scale;
    const dh = image.height * scale;
    // Cover the empty AcroForm background cleanly and center the signature inside the box
    p2.drawRectangle({ x: box.x + 1, y: box.y + 1, width: box.w - 2, height: box.h - 2, color: WHITE });
    p2.drawLine({ start: { x: box.x + 6, y: box.y + 8 }, end: { x: box.x + box.w - 6, y: box.y + 8 }, thickness: 0.4, color: BORDER });
    p2.drawImage(image, {
      x: box.x + (box.w - dw) / 2,
      y: box.y + (box.h - dh) / 2,
      width: dw,
      height: dh,
    });
  }

  // Optional Schedule Page(s) for >4 line items
  if (needsSchedule(record)) {
    drawSchedule(doc, record, font, bold, primary);
  }

  // Consistent top accent bars, running headers & Page X of Y footers across all pages
  const pages = doc.getPages();
  pages.forEach((page, i) => {
    const sub = i === 1 ? "Approval & Disbursement" : i >= 2 ? "Schedule of Expenditure Lines" : undefined;
    drawChrome(page, i, pages.length, font, bold, brand, logo, primary, accent, refText, sub);
  });

  doc.setTitle(`Expenditure request ${record.number || "draft"}`);
  doc.setAuthor(brand.unitName);
  doc.setSubject("Internal Expenditure Request & Approval");
  doc.setProducer("Centra");
  doc.setCreator("Centra");
  return doc.save();
}

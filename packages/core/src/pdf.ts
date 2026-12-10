// Executive A4 Invoice / Quotation / Receipt PDF, drawn with pdf-lib.
// Preserves all existing data fields, Ghana VAT/NHIL/GETFund & withholding calculations,
// multi-page pagination with repeating table headers, and optional "What you're paying for" page.
import { PDFDocument, PDFFont, PDFImage, PDFPage, StandardFonts, rgb, type RGB } from "pdf-lib";
import { amountInWords, ghsTotals, type Currency } from "./currency";
import { Dec, formatQty, ghs } from "./money";
import { qrMatrix } from "./qr";
import type { Invoice } from "./invoice";
import type { Totals } from "./quote";
import type { Line, Settings } from "./validate";

const CM = 72 / 2.54;
const PAGE_W = 21 * CM; // 595.28 pt
const PAGE_H = 29.7 * CM; // 841.89 pt
const MARGIN_X = 2.0 * CM; // 56.69 pt
const MARGIN_TOP_P1 = 1.15 * CM;
const MARGIN_TOP_CONT = 2.15 * CM;
const MARGIN_BOTTOM = 1.9 * CM;
const CONTENT_W = PAGE_W - 2 * MARGIN_X; // 481.89 pt

const hex = (h: string): RGB => {
  const clean = h.replace("#", "").trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return rgb(0.06, 0.16, 0.26);
  return rgb(parseInt(clean.slice(0, 2), 16) / 255, parseInt(clean.slice(2, 4), 16) / 255, parseInt(clean.slice(4, 6), 16) / 255);
};

// Executive palette
const DEFAULT_PRIMARY = hex("0F2942"); // Deep executive navy
const DEFAULT_ACCENT = hex("00A896"); // Refined teal accent
const INK = hex("0F172A"); // Slate 900
const BODY = hex("334155"); // Slate 700
const MUTED = hex("64748B"); // Slate 500
const SUBTLE = hex("94A3B8"); // Slate 400
const WHITE = hex("FFFFFF");
const SURFACE = hex("F8FAFC"); // Slate 50
const SURFACE_ALT = hex("F1F5F9"); // Slate 100
const BORDER = hex("E2E8F0"); // Slate 200
const BORDER_STRONG = hex("CBD5E1"); // Slate 300

// Semantic status badges
const STATUS_PALETTE: Record<string, { bg: RGB; fg: RGB; border: RGB }> = {
  draft: { bg: hex("F1F5F9"), fg: hex("475569"), border: hex("CBD5E1") },
  issued: { bg: hex("E0F2FE"), fg: hex("0369A1"), border: hex("BAE6FD") },
  paid: { bg: hex("DCFCE7"), fg: hex("15803D"), border: hex("BBF7D0") },
  void: { bg: hex("FEE2E2"), fg: hex("B91C1C"), border: hex("FECACA") },
};

const RED = hex("B91C1C");
const RED_BG = hex("FEF2F2");
const RED_BORDER = hex("FECACA");
const GREEN = hex("15803D");
const GREEN_BG = hex("F0FDF4");
const GREEN_BORDER = hex("BBF7D0");

type Style = "regular" | "bold" | "italic";

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
}

export interface RenderOptions {
  /** PNG or JPEG bytes of the company logo/icon for the header. Optional. */
  icon?: Uint8Array;
  /** Short name used in sentences ("Pay Gileara"). Defaults from the legal name. */
  shortName?: string;
  /** Unit brand colours, with or without a leading hash. Marketing must not inherit Technologies teal. */
  primary?: string;
  accent?: string;
  /** Optional document title override (e.g. "QUOTATION", "RECEIPT"). Defaults to Tax invoice / Invoice. */
  documentTitle?: string;
  /** Optional reference / PO number to display in the header metadata grid. */
  reference?: string;
  /** Optional QR code payload rendered in a framed box inside the payment instructions block. */
  qrText?: string;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function longDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${String(d).padStart(2, "0")} ${MONTHS[m - 1]} ${y}`;
}

export function displayPhone(value: string): string {
  const compact = String(value || "").trim().replace(/[^\d+]/g, "");
  const m = /^\+233(\d{9})$/.exec(compact);
  if (!m) return String(value || "").trim();
  const r = m[1];
  return `+233 ${r.slice(0, 3)} ${r.slice(3, 6)} ${r.slice(6)}`;
}

export function displayWallet(value: string): string {
  const compact = String(value || "").replace(/\D/g, "");
  if (compact.length === 10 && compact.startsWith("0")) return `${compact.slice(0, 3)} ${compact.slice(3, 6)} ${compact.slice(6)}`;
  return displayPhone(value);
}

export function addressLines(value: string): string[] {
  const out: string[] = [];
  for (const raw of String(value || "").split("\n")) {
    const parts = raw.split(",").map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      out.push(parts[0], parts.slice(1).join(", "));
    } else if (parts.length) out.push(parts[0]);
  }
  return out;
}

function percent(rate: string | undefined): string {
  const text = (Dec.parse(String(rate || "0")) ?? Dec.zero()).toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  return `${text || "0"}%`;
}

function shortNameOf(legal: string): string {
  const first = (legal || "").trim().split(/\s+/)[0] || "us";
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

export function totalRows(totals: Totals, registered: boolean, currency = "GHS"): [string, string, boolean][] {
  const rate = Dec.parse(String(totals.discountRate || "0")) ?? Dec.zero();
  const positive = rate.cmp(Dec.zero()) > 0;
  const rows: [string, string, boolean][] = [
    ["Subtotal", ghs(totals.subtotal), false],
    ["Discount", percent(totals.discountRate), false],
  ];
  if (positive && !registered) {
    rows.push(["Price after discount", ghs(totals.taxable), true]);
  } else {
    if (positive) rows.push(["Price after discount", ghs(totals.taxable), false]);
    else if (registered) rows.push(["Taxable value", ghs(totals.taxable), false]);
    if (registered) {
      rows.push(
        ["NHIL 2.5%", ghs(totals.nhil), false],
        ["GETFund levy 2.5%", ghs(totals.getfund), false],
        ["VAT 15%", ghs(totals.vat), false],
        ["Total NHIL, GETFund levy and VAT", ghs(totals.totalTax), false],
      );
    }
    rows.push([`Amount payable (${currency})`, ghs(totals.gross), true]);
  }
  const received = Dec.parse(String(totals.amountReceived || "0")) ?? Dec.zero();
  if (received.cmp(Dec.zero()) > 0) {
    const balance = totals.balanceDue ?? (Dec.parse(totals.gross) ?? Dec.zero()).sub(received).toFixed(2);
    rows.push(["Received", ghs(String(totals.amountReceived)), false], ["Balance due", ghs(String(balance)), false]);
  }
  return rows;
}

function lineAmount(line: Line): string {
  if (line.amount) return line.amount;
  const q = Dec.parse(line.quantity) ?? Dec.zero();
  const p = Dec.parse(line.unitPrice) ?? Dec.zero();
  return q.mul(p).toFixed(2);
}

async function embedLogo(doc: PDFDocument, bytes?: Uint8Array): Promise<PDFImage | null> {
  if (!bytes || bytes.length < 4) return null;
  try {
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return await doc.embedPng(bytes);
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return await doc.embedJpg(bytes);
    return await doc.embedPng(bytes).catch(() => doc.embedJpg(bytes));
  } catch {
    return null;
  }
}

class Writer {
  pages: PDFPage[] = [];
  page!: PDFPage;
  y = 0;
  private safeCache = new Map<string, boolean>();

  constructor(private doc: PDFDocument, readonly fonts: Fonts) {
    this.newPage(true);
  }

  newPage(first = false): void {
    this.page = this.doc.addPage([PAGE_W, PAGE_H]);
    this.pages.push(this.page);
    this.y = PAGE_H - (first ? MARGIN_TOP_P1 : MARGIN_TOP_CONT);
  }

  ensure(height: number): boolean {
    if (this.y - height < MARGIN_BOTTOM) {
      this.newPage(false);
      return true;
    }
    return false;
  }

  font(style: Style): PDFFont {
    return this.fonts[style];
  }

  /** Replace characters the standard (WinAnsi) fonts cannot draw. */
  safe(text: string): string {
    let out = "";
    for (const ch of text) {
      let ok = this.safeCache.get(ch);
      if (ok === undefined) {
        try {
          this.fonts.regular.encodeText(ch);
          ok = true;
        } catch {
          ok = false;
        }
        this.safeCache.set(ch, ok);
      }
      out += ok ? ch : ch === "₵" ? "GHS" : "?";
    }
    return out;
  }

  width(text: string, size: number, style: Style = "regular", spacing = 0): number {
    const t = this.safe(text);
    if (!t) return 0;
    const base = this.font(style).widthOfTextAtSize(t, size);
    return spacing ? base + spacing * Math.max(0, t.length - 1) : base;
  }

  wrap(text: string, size: number, maxWidth: number, style: Style = "regular"): string[] {
    const out: string[] = [];
    for (const para of this.safe(text).split("\n")) {
      const words = para.split(/\s+/).filter((w) => w.length);
      if (!words.length) {
        out.push("");
        continue;
      }
      let line = "";
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (this.width(candidate, size, style) <= maxWidth || !line) {
          line = candidate;
          while (this.width(line, size, style) > maxWidth && line.length > 1) {
            let cut = line.length - 1;
            while (cut > 1 && this.width(line.slice(0, cut), size, style) > maxWidth) cut--;
            out.push(line.slice(0, cut));
            line = line.slice(cut);
          }
        } else {
          out.push(line);
          line = word;
        }
      }
      out.push(line);
    }
    return out;
  }

  draw(text: string, x: number, baseline: number, size: number, style: Style, color: RGB, page = this.page, spacing = 0): void {
    const t = this.safe(text);
    if (!t) return;
    if (spacing) {
      let cx = x;
      for (const ch of t) {
        page.drawText(ch, { x: cx, y: baseline, size, font: this.font(style), color });
        cx += this.font(style).widthOfTextAtSize(ch, size) + spacing;
      }
      return;
    }
    page.drawText(t, { x, y: baseline, size, font: this.font(style), color });
  }

  para(
    text: string,
    opts: { size?: number; style?: Style; color?: RGB; before?: number; after?: number; x?: number; width?: number; align?: "left" | "right" | "center"; lineHeight?: number } = {},
  ): void {
    const size = opts.size ?? 9.5;
    const style = opts.style ?? "regular";
    const x = opts.x ?? MARGIN_X;
    const width = opts.width ?? CONTENT_W;
    const lead = size * (opts.lineHeight ?? 1.32);
    this.y -= opts.before ?? 0;
    for (const line of this.wrap(text, size, width, style)) {
      this.ensure(lead);
      this.y -= lead;
      let lx = x;
      if (opts.align === "right") lx = x + width - this.width(line, size, style);
      else if (opts.align === "center") lx = x + (width - this.width(line, size, style)) / 2;
      this.draw(line, lx, this.y + size * 0.24, size, style, opts.color ?? INK);
    }
    this.y -= opts.after ?? 0;
  }
}

interface Run {
  text: string;
  size: number;
  style?: Style;
  color?: RGB;
  before?: number;
  spacing?: number;
  lineHeight?: number;
}

function stackHeight(w: Writer, runs: Run[], width: number): number {
  let h = 0;
  for (const r of runs) {
    const lh = r.lineHeight ?? 1.3;
    h += (r.before ?? 0) + w.wrap(r.text, r.size, width, r.style).length * r.size * lh;
  }
  return h;
}

function drawStack(w: Writer, runs: Run[], x: number, top: number, width: number, align: "left" | "right" = "left"): number {
  let y = top;
  for (const r of runs) {
    const lh = r.lineHeight ?? 1.3;
    y -= r.before ?? 0;
    for (const line of w.wrap(r.text, r.size, width, r.style)) {
      y -= r.size * lh;
      const style = r.style ?? "regular";
      const lx = align === "right" ? x + width - w.width(line, r.size, style, r.spacing ?? 0) : x;
      w.draw(line, lx, y + r.size * 0.24, r.size, style, r.color ?? INK, w.page, r.spacing ?? 0);
    }
  }
  return top - y;
}

interface Cell {
  text: string;
  align?: "left" | "right";
  style?: Style;
  size?: number;
  color?: RGB;
}

function rowHeight(w: Writer, widths: number[], cells: Cell[], padX = 8, padY = 6): number {
  const heights = cells.map((c, i) => {
    const sz = c.size ?? 9;
    return w.wrap(c.text, sz, Math.max(10, widths[i] - 2 * padX), c.style).length * sz * 1.32;
  });
  return Math.max(...heights) + 2 * padY;
}

function drawTableRow(
  w: Writer,
  widths: number[],
  cells: Cell[],
  opts: { fill?: RGB; bottomBorder?: RGB; borderThickness?: number; x?: number; padX?: number; padY?: number } = {},
): void {
  const padX = opts.padX ?? 8;
  const padY = opts.padY ?? 6;
  const x0 = opts.x ?? MARGIN_X;
  const totalW = widths.reduce((a, b) => a + b, 0);
  const h = rowHeight(w, widths, cells, padX, padY);
  w.ensure(h);
  const top = w.y;
  if (opts.fill) {
    w.page.drawRectangle({ x: x0, y: top - h, width: totalW, height: h, color: opts.fill });
  }
  let x = x0;
  cells.forEach((c, i) => {
    const cw = widths[i];
    drawStack(w, [{ text: c.text, size: c.size ?? 9, style: c.style, color: c.color, lineHeight: 1.32 }], x + padX, top - padY, Math.max(10, cw - 2 * padX), c.align);
    x += cw;
  });
  if (opts.bottomBorder) {
    w.page.drawLine({
      start: { x: x0, y: top - h },
      end: { x: x0 + totalW, y: top - h },
      thickness: opts.borderThickness ?? 0.5,
      color: opts.bottomBorder,
    });
  }
  w.y = top - h;
}

function drawQrVector(page: PDFPage, text: string, x: number, y: number, size: number, fg: RGB = INK): void {
  try {
    const m = qrMatrix(text);
    const n = m.length;
    const pad = 4;
    const inner = size - 2 * pad;
    const cell = inner / n;
    page.drawRectangle({ x, y, width: size, height: size, color: WHITE, borderColor: BORDER_STRONG, borderWidth: 0.75 });
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (m[r][c]) {
          page.drawRectangle({
            x: x + pad + c * cell,
            y: y + size - pad - (r + 1) * cell,
            width: cell + 0.08,
            height: cell + 0.08,
            color: fg,
          });
        }
      }
    }
  } catch {
    // Ignore invalid QR input silently so invoice rendering never fails
  }
}

function drawStatusPill(w: Writer, label: string, statusKey: string, rightX: number, topY: number): number {
  const pal = STATUS_PALETTE[statusKey] ?? STATUS_PALETTE.draft;
  const size = 8.5;
  const tw = w.width(label, size, "bold");
  const padX = 10;
  const pillW = tw + 2 * padX;
  const pillH = 16;
  const px = rightX - pillW;
  const py = topY - pillH;
  w.page.drawRectangle({ x: px, y: py, width: pillW, height: pillH, color: pal.bg, borderColor: pal.border, borderWidth: 0.75 });
  w.draw(label, px + padX, py + 5, size, "bold", pal.fg, w.page);
  return pillH;
}

function drawHeader(
  w: Writer,
  issuer: Settings,
  invoice: Invoice,
  kind: string,
  number: string,
  icon: PDFImage | null,
  primary: RGB,
  accent: RGB,
  reference?: string,
): void {
  const top = w.y;
  const leftW = CONTENT_W * 0.54;
  const rightX = MARGIN_X + CONTENT_W;
  const metaW = CONTENT_W * 0.42;
  const metaX = rightX - metaW;

  // Left block: Logo + Company legal identity
  let ly = top;
  if (icon) {
    const maxH = 34;
    const maxW = 132;
    const scale = Math.min(maxW / icon.width, maxH / icon.height);
    const iw = icon.width * scale;
    const ih = icon.height * scale;
    w.page.drawImage(icon, { x: MARGIN_X, y: ly - ih, width: iw, height: ih });
    ly -= ih + 8;
  }

  const issuerName = issuer.brandName || issuer.legalName || "";
  const issuerRuns: Run[] = [];
  if (issuerName) issuerRuns.push({ text: issuerName, size: 11.5, style: "bold", color: primary });
  if (issuer.serviceOf) issuerRuns.push({ text: `A service of ${issuer.serviceOf}`, size: 8, style: "italic", color: MUTED, before: 1 });
  for (const line of addressLines(issuer.address || "")) {
    issuerRuns.push({ text: line, size: 8.5, color: BODY, before: 1 });
  }
  const tin = issuer.tin || "";
  issuerRuns.push({ text: `TIN  ${tin || "not provided"}`, size: 8.5, style: tin ? "bold" : "regular", color: tin ? INK : MUTED, before: 4 });
  const leftUsed = drawStack(w, issuerRuns, MARGIN_X, ly, leftW);
  const leftBottom = ly - leftUsed;

  // Right block: Document Title + Status Pill + Structured Metadata Grid
  let ry = top;
  const titleSize = 21;
  w.draw(kind, rightX - w.width(kind, titleSize, "bold"), ry - 18, titleSize, "bold", primary);
  ry -= 24;

  const statusLabel = number ? invoice.status.charAt(0).toUpperCase() + invoice.status.slice(1) : "Draft";
  const pillH = drawStatusPill(w, statusLabel, number ? invoice.status : "draft", rightX, ry);
  ry -= pillH + 8;

  const issuedText = invoice.issuedOn ? longDate(invoice.issuedOn) : "Not yet issued";
  const metaRows: [string, string][] = [
    ["Document No.", number || "Draft"],
    ["Invoice Date", issuedText],
    ["Due Date", longDate(invoice.dueDate)],
  ];
  if (reference) metaRows.push(["Reference / PO", reference]);

  const rowH = 14.5;
  const boxH = metaRows.length * rowH + 10;
  w.page.drawRectangle({ x: metaX, y: ry - boxH, width: metaW, height: boxH, color: SURFACE, borderColor: BORDER, borderWidth: 0.75 });
  w.page.drawRectangle({ x: metaX, y: ry - 2, width: metaW, height: 2, color: accent });

  let my = ry - 6;
  metaRows.forEach(([k, v], idx) => {
    const baseline = my - 10;
    w.draw(k, metaX + 8, baseline, 8, "regular", MUTED);
    const valStyle: Style = idx === 0 ? "bold" : "regular";
    const valColor = idx === 0 ? primary : INK;
    w.draw(v, rightX - 8 - w.width(v, 8.5, valStyle), baseline, 8.5, valStyle, valColor);
    if (idx < metaRows.length - 1) {
      w.page.drawLine({ start: { x: metaX + 8, y: my - rowH }, end: { x: rightX - 8, y: my - rowH }, thickness: 0.4, color: BORDER });
    }
    my -= rowH;
  });
  const rightBottom = ry - boxH;

  w.y = Math.min(leftBottom, rightBottom) - 12;
  // Crisp hairline separator below header
  w.page.drawLine({ start: { x: MARGIN_X, y: w.y }, end: { x: rightX, y: w.y }, thickness: 0.75, color: BORDER });
  w.y -= 10;
}

function drawStatusCallout(w: Writer, invoice: Invoice): void {
  if (invoice.status === "void") {
    const text = "VOID. This number is retired and this document must not be treated as a charge.";
    const lines = w.wrap(text, 9, CONTENT_W - 22, "bold");
    const h = lines.length * 12 + 12;
    w.ensure(h);
    const top = w.y;
    w.page.drawRectangle({ x: MARGIN_X, y: top - h, width: CONTENT_W, height: h, color: RED_BG, borderColor: RED_BORDER, borderWidth: 0.75 });
    w.page.drawRectangle({ x: MARGIN_X, y: top - h, width: 3, height: h, color: RED });
    drawStack(w, [{ text, size: 9, style: "bold", color: RED }], MARGIN_X + 12, top - 6, CONTENT_W - 20);
    w.y = top - h - 10;
  } else if (invoice.status === "paid" && invoice.paidOn) {
    const text = `Paid on ${longDate(invoice.paidOn)}.`;
    const h = 24;
    w.ensure(h);
    const top = w.y;
    w.page.drawRectangle({ x: MARGIN_X, y: top - h, width: CONTENT_W, height: h, color: GREEN_BG, borderColor: GREEN_BORDER, borderWidth: 0.75 });
    w.page.drawRectangle({ x: MARGIN_X, y: top - h, width: 3, height: h, color: GREEN });
    w.draw(text, MARGIN_X + 12, top - 15, 9, "bold", GREEN);
    w.y = top - h - 10;
  }
}

function drawBillToCard(w: Writer, invoice: Invoice, currency: Currency, primary: RGB, accent: RGB): void {
  const client = invoice.client;
  const pad = 11;
  const leftW = CONTENT_W * 0.57;
  const rightW = CONTENT_W - leftW;

  const clientRuns: Run[] = [{ text: "BILL TO", size: 7.5, style: "bold", color: MUTED }];
  if (client.name) clientRuns.push({ text: client.name, size: 11, style: "bold", color: primary, before: 3 });
  for (const line of addressLines(client.address || "")) {
    clientRuns.push({ text: line, size: 8.8, color: BODY, before: 1 });
  }
  const cTin = client.tin || "";
  clientRuns.push({ text: `TIN  ${cTin || "not provided"}`, size: 8.5, style: cTin ? "bold" : "regular", color: cTin ? INK : MUTED, before: 4 });
  const reach: string[] = [];
  if (client.email) reach.push(client.email);
  for (const p of String(client.phone || "").split("\n").filter((l) => l.trim()).map(displayPhone)) reach.push(p);
  if (reach.length) clientRuns.push({ text: reach.join("  ·  "), size: 8.3, color: MUTED, before: 2 });

  const supplyRuns: Run[] = [
    { text: "SUPPLY & TERMS", size: 7.5, style: "bold", color: MUTED },
    { text: "Sale of services", size: 9, style: "bold", color: INK, before: 4 },
    { text: `Supply: ${longDate(invoice.supplyDate)} ${invoice.supplyTime}`, size: 8.5, color: BODY, before: 3 },
    { text: `Payment terms: ${invoice.paymentTermsDays} days`, size: 8.5, color: BODY, before: 2 },
    { text: `Currency: ${currency}`, size: 8.5, color: BODY, before: 2 },
  ];

  const h = Math.max(stackHeight(w, clientRuns, leftW - 2 * pad), stackHeight(w, supplyRuns, rightW - 2 * pad)) + 2 * pad;
  w.ensure(h + 12);
  const top = w.y;

  w.page.drawRectangle({ x: MARGIN_X, y: top - h, width: CONTENT_W, height: h, color: SURFACE, borderColor: BORDER, borderWidth: 0.75 });
  w.page.drawRectangle({ x: MARGIN_X, y: top - h, width: 3, height: h, color: accent });
  w.page.drawLine({ start: { x: MARGIN_X + leftW, y: top - 8 }, end: { x: MARGIN_X + leftW, y: top - h + 8 }, thickness: 0.5, color: BORDER });

  drawStack(w, clientRuns, MARGIN_X + pad + 2, top - pad, leftW - 2 * pad - 2);
  drawStack(w, supplyRuns, MARGIN_X + leftW + pad, top - pad, rightW - 2 * pad);
  w.y = top - h - 14;
}

function buildPaymentRuns(issuer: Settings, primary: RGB): { bank: Run[]; wallet: Run[]; contact: Run[]; empty: boolean } {
  const hasBank = Boolean(issuer.bankName || issuer.bankAccountName || issuer.bankAccountNumber || issuer.bankBranch);
  const hasWallet = Boolean(issuer.momoNumber);
  const email = issuer.email || "";
  const phones = String(issuer.phone || "").split("\n").filter((l) => l.trim()).map(displayPhone);
  const hasContact = Boolean(email || phones.length);

  const bank: Run[] = [];
  if (hasBank) {
    bank.push({ text: "BANK TRANSFER", size: 7, style: "bold", color: MUTED });
    bank.push({ text: issuer.bankName || "Bank account", size: 9.5, style: "bold", color: primary, before: 2 });
    if (issuer.bankBranch) bank.push({ text: issuer.bankBranch, size: 8, color: MUTED, before: 1 });
    if (issuer.bankAccountName) bank.push({ text: `Account name: ${issuer.bankAccountName}`, size: 8.3, color: BODY, before: 3 });
    if (issuer.bankAccountNumber) {
      bank.push({ text: "Account number", size: 7.2, color: MUTED, before: 3 });
      bank.push({ text: issuer.bankAccountNumber, size: 11, style: "bold", color: primary, before: 1, spacing: 1.0 });
    }
  }

  const wallet: Run[] = [];
  if (hasWallet) {
    wallet.push({ text: "Mobile money", size: 7.5, style: "bold", color: MUTED, before: hasBank ? 7 : 0 });
    const netLine = [issuer.momoNetwork || "Mobile money", issuer.momoName].filter(Boolean).join("  ·  ");
    wallet.push({ text: netLine, size: 8.5, color: BODY, before: 2 });
    wallet.push({ text: displayWallet(issuer.momoNumber), size: 10, style: "bold", color: primary, before: 1 });
  }

  const contact: Run[] = [];
  if (hasContact) {
    contact.push({ text: "CONTACT", size: 7, style: "bold", color: MUTED, before: hasBank || hasWallet ? 7 : 0 });
    if (email) contact.push({ text: email, size: 8.3, color: BODY, before: 2 });
    if (phones.length) contact.push({ text: phones.join("  ·  "), size: 8.3, color: BODY, before: 1 });
  }

  return { bank, wallet, contact, empty: !hasBank && !hasWallet && !hasContact };
}

function drawTotalsAndPaymentSection(
  w: Writer,
  invoice: Invoice,
  issuer: Settings,
  totals: Totals,
  registered: boolean,
  currency: Currency,
  short: string,
  primary: RGB,
  accent: RGB,
  qrText?: string,
): void {
  const gap = 14;
  const leftW = CONTENT_W * 0.47;
  const rightW = CONTENT_W - leftW - gap;
  const leftX = MARGIN_X;
  const rightX = MARGIN_X + leftW + gap;
  const pad = 10;

  // --- Measure Left Column (How to pay + optional QR) ---
  const pay = buildPaymentRuns(issuer, primary);
  const qrSize = qrText ? 66 : 0;
  const payContentW = leftW - 2 * pad - (qrText ? qrSize + 10 : 0);
  const allPayRuns = pay.empty
    ? [{ text: "Payment details have not been added yet.", size: 8.5, color: MUTED } as Run]
    : [...pay.bank, ...pay.wallet, ...pay.contact];
  const payHeaderH = 18;
  const payTextH = stackHeight(w, allPayRuns, payContentW);
  const leftCardH = payHeaderH + Math.max(payTextH, qrSize) + 2 * pad;

  // --- Measure Right Column (Totals + Amount in words + FX + Withholding) ---
  const tRows = totalRows(totals, registered, currency);
  const tWidths = [rightW * 0.62, rightW * 0.38];
  let rightH = 0;
  tRows.forEach(([label, amount, emphasis]) => {
    const cells: Cell[] = [
      { text: label, align: "left", style: emphasis ? "bold" : "regular", size: emphasis ? 9.5 : 8.5 },
      { text: amount, align: "right", style: emphasis ? "bold" : "regular", size: emphasis ? 10.5 : 8.8 },
    ];
    rightH += rowHeight(w, tWidths, cells, 8, emphasis ? 7 : 4.5);
  });

  const inWords = amountInWords(String(totals.gross), currency);
  const wordsRuns: Run[] = inWords ? [{ text: `Amount in words: ${inWords}`, size: 8.3, style: "bold", color: INK, before: 7 }] : [];
  if (currency !== "GHS") {
    const rate = invoice.fx?.rate || invoice.fxRate || "";
    if (rate) {
      const g = invoice.totalsGhs || ghsTotals(totals, rate);
      const when = invoice.fx?.rateDate ? ` on ${invoice.fx.rateDate}` : "";
      wordsRuns.push({
        text: `Exchange rate: 1 ${currency} = GHS ${rate} (Bank of Ghana interbank middle rate${when}).`,
        size: 8,
        color: BODY,
        before: 5,
      });
      const parts = [`taxable value GHS ${ghs(g.taxable)}`];
      if (registered) parts.push(`NHIL GHS ${ghs(g.nhil)}`, `GETFund levy GHS ${ghs(g.getfund)}`, `VAT GHS ${ghs(g.vat)}`);
      parts.push(`amount payable GHS ${ghs(g.gross)}`);
      wordsRuns.push({ text: `In Ghana cedis: ${parts.join(", ")}.`, size: 7.8, color: MUTED, before: 2 });
    }
  }
  rightH += stackHeight(w, wordsRuns, rightW);

  let whNote = "";
  let whH = 0;
  if (totals.withholding) {
    whNote = registered
      ? `Withholding tax is 7.5% of the taxable value. It does not reduce VAT, NHIL, the GETFund levy, or the amount payable above. The client remits the withholding to the GRA and pays ${short} the balance, once payments from this client exceed GHS 2,000 in the year.`
      : `Withholding tax is 7.5% of the fee after any discount. It does not reduce the amount payable above. The client remits the withholding to the GRA and pays ${short} the balance, once payments from this client exceed GHS 2,000 in the year.`;
    const whHeadingRuns: Run[] = [
      { text: "Settlement where the client is a withholding agent", size: 8.5, style: "bold", color: primary, before: 9 },
      { text: whNote, size: 7.5, color: MUTED, before: 2 },
    ];
    whH = stackHeight(w, whHeadingRuns, rightW) + 4 + 2 * 20;
    rightH += whH;
  }

  const sectionH = Math.max(leftCardH, rightH);
  const maxPageBody = PAGE_H - MARGIN_TOP_CONT - MARGIN_BOTTOM;

  if (sectionH <= maxPageBody) {
    w.ensure(sectionH);
    const startY = w.y;

    // Draw Left Column: How to pay card
    w.page.drawRectangle({ x: leftX, y: startY - leftCardH, width: leftW, height: leftCardH, color: SURFACE, borderColor: BORDER, borderWidth: 0.75 });
    w.page.drawRectangle({ x: leftX, y: startY - 2.5, width: leftW, height: 2.5, color: accent });
    w.draw("How to pay", leftX + pad, startY - pad - 10, 10, "bold", primary);
    w.page.drawLine({
      start: { x: leftX + pad, y: startY - pad - 15 },
      end: { x: leftX + leftW - pad, y: startY - pad - 15 },
      thickness: 0.5,
      color: BORDER,
    });
    drawStack(w, allPayRuns, leftX + pad, startY - pad - payHeaderH, payContentW);
    if (qrText) {
      drawQrVector(w.page, qrText, leftX + leftW - pad - qrSize, startY - pad - payHeaderH - qrSize, qrSize, primary);
    }

    // Draw Right Column: Totals table + Amount in words + FX + Withholding
    w.y = startY;
    let seenEmphasis = false;
    tRows.forEach(([label, amount, emphasis]) => {
      const fill = emphasis ? primary : seenEmphasis ? SURFACE : undefined;
      const fg = emphasis ? WHITE : INK;
      const labelColor = emphasis ? WHITE : seenEmphasis ? INK : MUTED;
      drawTableRow(
        w,
        tWidths,
        [
          { text: label, align: "left", style: emphasis || seenEmphasis ? "bold" : "regular", size: emphasis ? 9.5 : 8.5, color: labelColor },
          { text: amount, align: "right", style: emphasis || seenEmphasis ? "bold" : "regular", size: emphasis ? 10.5 : 8.8, color: fg },
        ],
        {
          x: rightX,
          fill,
          bottomBorder: emphasis ? primary : BORDER,
          borderThickness: emphasis ? 0.8 : 0.45,
          padX: 8,
          padY: emphasis ? 7 : 4.5,
        },
      );
      if (emphasis) seenEmphasis = true;
    });

    if (wordsRuns.length) {
      const used = drawStack(w, wordsRuns, rightX, w.y, rightW);
      w.y -= used;
    }

    if (totals.withholding) {
      const whRuns: Run[] = [
        { text: "Settlement where the client is a withholding agent", size: 8.5, style: "bold", color: primary, before: 9 },
        { text: whNote, size: 7.5, color: MUTED, before: 2 },
      ];
      const used = drawStack(w, whRuns, rightX, w.y, rightW);
      w.y -= used + 4;
      drawTableRow(
        w,
        tWidths,
        [
          { text: "Remit to the GRA", align: "left", size: 8.3, color: BODY },
          { text: ghs(totals.remitToGra), align: "right", size: 8.5, color: INK },
        ],
        { x: rightX, fill: SURFACE, bottomBorder: BORDER, padX: 8, padY: 4.5 },
      );
      drawTableRow(
        w,
        tWidths,
        [
          { text: `Pay ${short}`, align: "left", style: "bold", size: 8.5, color: primary },
          { text: ghs(totals.payToGileara), align: "right", style: "bold", size: 8.8, color: primary },
        ],
        { x: rightX, fill: SURFACE_ALT, bottomBorder: BORDER_STRONG, padX: 8, padY: 5 },
      );
    }

    w.y = Math.min(startY - leftCardH, w.y) - 10;
    return;
  }

  // Fallback for unusually tall totals/payment sections: stack cleanly with pagination
  let seenEmphasis = false;
  tRows.forEach(([label, amount, emphasis]) => {
    drawTableRow(
      w,
      [CONTENT_W * 0.68, CONTENT_W * 0.32],
      [
        { text: label, align: "right", style: emphasis || seenEmphasis ? "bold" : "regular", size: emphasis ? 10 : 9, color: emphasis ? WHITE : INK },
        { text: amount, align: "right", style: emphasis || seenEmphasis ? "bold" : "regular", size: emphasis ? 10.5 : 9, color: emphasis ? WHITE : INK },
      ],
      { fill: emphasis ? primary : seenEmphasis ? SURFACE : undefined, bottomBorder: emphasis ? primary : BORDER, padX: 8, padY: emphasis ? 7 : 5 },
    );
    if (emphasis) seenEmphasis = true;
  });
  for (const r of wordsRuns) w.para(r.text, { size: r.size, style: r.style, color: r.color, before: r.before });
  w.ensure(leftCardH + 8);
  const top = w.y;
  w.page.drawRectangle({ x: MARGIN_X, y: top - leftCardH, width: CONTENT_W, height: leftCardH, color: SURFACE, borderColor: BORDER, borderWidth: 0.75 });
  w.draw("How to pay", MARGIN_X + pad, top - pad - 10, 10, "bold", primary);
  drawStack(w, allPayRuns, MARGIN_X + pad, top - pad - payHeaderH, CONTENT_W - 2 * pad);
  w.y = top - leftCardH - 10;
}

function payingSection(w: Writer, lines: Line[], primary: RGB, accent: RGB): void {
  const buckets: Record<"core" | "addon" | "retainer", Line[]> = { core: [], addon: [], retainer: [] };
  for (const line of lines) {
    const g = line.group;
    if ((g === "core" || g === "addon" || g === "retainer") && (line.description || line.unitPrice)) buckets[g].push(line);
  }
  if (!buckets.core.length && !buckets.addon.length && !buckets.retainer.length) return;

  w.newPage(false);
  w.para("What you're paying for", { size: 15, style: "bold", color: primary, before: 4, after: 2 });
  w.page.drawRectangle({ x: MARGIN_X, y: w.y, width: 48, height: 2.5, color: accent });
  w.y -= 8;
  w.para("Each price is for everything listed under it. Those items are not charged one by one.", { size: 8.8, style: "italic", color: MUTED, after: 10 });

  const titles = { core: "Core", addon: "Add-ons", retainer: "Monthly retainer" } as const;
  for (const key of ["core", "addon", "retainer"] as const) {
    const bucket = buckets[key];
    if (!bucket.length) continue;

    w.ensure(42);
    // Category section bar
    const barH = 20;
    const barTop = w.y;
    w.page.drawRectangle({ x: MARGIN_X, y: barTop - barH, width: CONTENT_W, height: barH, color: SURFACE_ALT });
    w.page.drawRectangle({ x: MARGIN_X, y: barTop - barH, width: 3, height: barH, color: primary });
    w.draw(titles[key], MARGIN_X + 10, barTop - 13.5, 10, "bold", primary);
    w.y = barTop - barH - 6;

    for (const line of bucket) {
      const desc = line.description || "Untitled";
      const amt = ghs(lineAmount(line));
      const amtW = w.width(amt, 10, "bold");
      const descLines = w.wrap(desc, 10, CONTENT_W - amtW - 24, "bold");
      const incItems = line.includes ?? [];
      const incHeights = incItems.map((it) => w.wrap(it, 9, CONTENT_W - 28, "regular").length * 12);
      const blockH = descLines.length * 13.5 + incHeights.reduce((a, b) => a + b + 2, 0) + 14;
      w.ensure(blockH);

      const top = w.y;
      w.page.drawRectangle({ x: MARGIN_X, y: top - blockH, width: CONTENT_W, height: blockH, color: WHITE, borderColor: BORDER, borderWidth: 0.6 });
      drawStack(w, [{ text: desc, size: 10, style: "bold", color: primary }], MARGIN_X + 10, top - 7, CONTENT_W - amtW - 24);
      w.draw(amt, MARGIN_X + CONTENT_W - 10 - amtW, top - 17, 10, "bold", primary);

      let iy = top - 7 - descLines.length * 13.5 - 3;
      for (const item of incItems) {
        w.page.drawRectangle({ x: MARGIN_X + 14, y: iy - 7, width: 3.5, height: 3.5, color: accent });
        const used = drawStack(w, [{ text: item, size: 9, color: BODY }], MARGIN_X + 24, iy, CONTENT_W - 34);
        iy -= used + 2;
      }
      w.y = top - blockH - 6;
    }
    w.y -= 4;
  }
}

function decorate(w: Writer, title: string, issuerName: string, issuerContact: string, icon: PDFImage | null, primary: RGB, accent: RGB): void {
  const total = w.pages.length;
  w.pages.forEach((page, i) => {
    // Top full-bleed executive accent bar on every page
    const barH = i === 0 ? 5 : 3.5;
    page.drawRectangle({ x: 0, y: PAGE_H - barH, width: PAGE_W * 0.72, height: barH, color: primary });
    page.drawRectangle({ x: PAGE_W * 0.72, y: PAGE_H - barH, width: PAGE_W * 0.28, height: barH, color: accent });

    // Compact running header on continuation pages (page 2+)
    if (i > 0) {
      const hy = PAGE_H - 1.25 * CM;
      let leftX = MARGIN_X;
      if (icon) {
        const ih = 18;
        const iw = (icon.width / icon.height) * ih;
        page.drawImage(icon, { x: MARGIN_X, y: hy - 5, width: Math.min(iw, 80), height: ih });
        leftX += Math.min(iw, 80) + 8;
      }
      if (issuerName) w.draw(issuerName, leftX, hy, 8.5, "bold", primary, page);
      const rightLabel = `${title}  ·  Confidential`;
      w.draw(rightLabel, MARGIN_X + CONTENT_W - w.width(rightLabel, 8, "regular"), hy, 8, "regular", MUTED, page);
      page.drawLine({ start: { x: MARGIN_X, y: hy - 9 }, end: { x: MARGIN_X + CONTENT_W, y: hy - 9 }, thickness: 0.6, color: BORDER });
    }

    // Refined footer on every page
    const ruleY = 1.28 * CM;
    page.drawLine({ start: { x: MARGIN_X, y: ruleY }, end: { x: MARGIN_X + CONTENT_W, y: ruleY }, thickness: 0.6, color: BORDER });
    page.drawRectangle({ x: MARGIN_X, y: ruleY - 0.5, width: 32, height: 1.5, color: accent });

    const fy = ruleY - 12;
    const leftFoot = [title, issuerContact].filter(Boolean).join("  ·  ");
    w.draw(leftFoot, MARGIN_X, fy, 7.5, "regular", MUTED, page);

    const pageText = `Page ${i + 1} of ${total}`;
    w.draw(pageText, MARGIN_X + CONTENT_W - w.width(pageText, 7.5, "bold"), fy, 7.5, "bold", SUBTLE, page);
  });
}

/** Render an invoice (draft or issued) to PDF bytes. `invoice.totals` and `invoice.issuer` must be present. */
export async function renderInvoicePdf(invoice: Invoice, options: RenderOptions = {}): Promise<Uint8Array> {
  const issuer = invoice.issuer as Settings;
  const totals = invoice.totals as Totals;
  const number = invoice.number || "";
  const registered = Boolean(totals.vatRegistered);
  const kind = options.documentTitle || (registered ? "Tax invoice" : "Invoice");
  const title = `${kind} ${number}`.trim();
  const short = options.shortName || issuer.brandName || shortNameOf(issuer.legalName);
  const primary = options.primary ? hex(options.primary) : DEFAULT_PRIMARY;
  const accent = options.accent ? hex(options.accent) : DEFAULT_ACCENT;
  const currency = (invoice.currency || "GHS") as Currency;

  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setAuthor(issuer.brandName || issuer.legalName || "");
  doc.setSubject(kind);
  doc.setKeywords(["Computer-generated invoice. Not a GRA certified E-VAT document."]);
  doc.setCreator("Centra");
  doc.setProducer("Centra");

  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    italic: await doc.embedFont(StandardFonts.HelveticaOblique),
  };

  const icon = await embedLogo(doc, options.icon);
  const w = new Writer(doc, fonts);

  // 1. Executive Header
  drawHeader(w, issuer, invoice, kind, number, icon, primary, accent, options.reference);

  // 2. Optional status banner (VOID / Paid on ...)
  drawStatusCallout(w, invoice);

  // 3. Structured Bill To + Supply & Terms card
  drawBillToCard(w, invoice, currency, primary, accent);

  // 4. Line-items table
  const widths = [0.46, 0.09, 0.13, 0.16, 0.16].map((r) => r * CONTENT_W);
  const drawTableHeader = () =>
    drawTableRow(
      w,
      widths,
      ["Description", "Qty", "Unit", "Unit price", "Amount"].map((t, i) => ({
        text: t,
        style: "bold" as Style,
        size: 8.5,
        color: WHITE,
        align: i === 1 || i >= 3 ? "right" : "left",
      })),
      { fill: primary, bottomBorder: primary, padX: 8, padY: 7 },
    );

  drawTableHeader();
  if (!invoice.lines.length) {
    drawTableRow(
      w,
      widths,
      [{ text: "No lines", color: MUTED, style: "italic" }, { text: "" }, { text: "" }, { text: "" }, { text: "" }],
      { bottomBorder: BORDER },
    );
  }
  invoice.lines.forEach((line, i) => {
    const cells: Cell[] = [
      { text: line.description, color: INK, size: 9 },
      { text: line.quantity ? formatQty(line.quantity) : "", align: "right", color: BODY, size: 9 },
      { text: line.unit, color: MUTED, size: 8.8 },
      { text: line.unitPrice ? ghs(line.unitPrice) : "", align: "right", color: BODY, size: 9 },
      { text: ghs(lineAmount(line)), align: "right", style: "bold", color: INK, size: 9 },
    ];
    if (w.y - rowHeight(w, widths, cells, 8, 6) < MARGIN_BOTTOM) {
      w.newPage(false);
      drawTableHeader();
    }
    drawTableRow(w, widths, cells, {
      fill: i % 2 === 1 ? SURFACE : undefined,
      bottomBorder: BORDER,
      padX: 8,
      padY: 6,
    });
  });

  w.y -= 12;

  // 5. Two-column Totals & Payment Instructions section
  drawTotalsAndPaymentSection(w, invoice, issuer, totals, registered, currency, short, primary, accent, options.qrText);

  // 6. Notes (when present)
  if (invoice.notes) {
    const noteLines = invoice.notes.split("\n").map((l) => l || " ");
    const noteRuns: Run[] = [
      { text: "NOTES", size: 7.5, style: "bold", color: MUTED },
      ...noteLines.map((l, idx) => ({ text: l, size: 8.8, color: BODY, before: idx === 0 ? 3 : 1 })),
    ];
    const nh = stackHeight(w, noteRuns, CONTENT_W - 20) + 14;
    w.ensure(nh + 6);
    const nTop = w.y;
    w.page.drawRectangle({ x: MARGIN_X, y: nTop - nh, width: CONTENT_W, height: nh, color: SURFACE, borderColor: BORDER, borderWidth: 0.6 });
    drawStack(w, noteRuns, MARGIN_X + 10, nTop - 7, CONTENT_W - 20);
    w.y = nTop - nh - 8;
  }

  // 7. Legal / VAT compliance disclosure
  const legal = registered
    ? `VAT, NHIL and the GETFund levy are each charged on the taxable value, under the VAT Act 2025 (Act 1151). This is ${short}'s own computer-generated tax invoice. It is not a GRA certified E-VAT invoice and has no QR code or fiscal signature.`
    : `${issuer.legalName || short} is not registered for VAT. NHIL, the GETFund levy, and VAT are not charged. This is ${short}'s own invoice. It is not a GRA certified E-VAT invoice and has no QR code or fiscal signature.`;
  w.para(legal, { size: 7.5, style: "italic", color: MUTED, before: 4, lineHeight: 1.35 });

  // 8. Dedicated "What you're paying for" page when grouped lines exist
  payingSection(w, invoice.lines, primary, accent);

  // 9. Running headers, top accent bars & Page X of Y footers
  const issuerName = issuer.brandName || issuer.legalName || "";
  const issuerContact = [issuer.legalName && issuer.legalName !== issuerName ? issuer.legalName : "", issuer.email].filter(Boolean).join("  ·  ");
  decorate(w, title, issuerName, issuerContact, icon, primary, accent);

  return doc.save();
}

// Branded A4 invoice PDF, drawn with pdf-lib. Follows the layout of the earlier Word
// invoice (docx_invoice.py): header with logo, title and number, parties, supply facts,
// the charge table, totals, withholding settlement, how to pay, notes, legal note, and
// "What you're paying for" on its own page.
import { PDFDocument, PDFFont, PDFImage, PDFPage, StandardFonts, rgb, type RGB } from "pdf-lib";
import { amountInWords, ghsTotals, type Currency } from "./currency";
import { Dec } from "./money";
import { ghs, formatQty } from "./money";
import type { Invoice } from "./invoice";
import type { Totals } from "./quote";
import type { Line, Settings } from "./validate";

const PT_PER_IN = 72;
const CM = 72 / 2.54;
const PAGE_W = 21 * CM;
const PAGE_H = 29.7 * CM;
const MARGIN_X = 2.5 * CM;
const MARGIN_TOP = 2.5 * CM;
const MARGIN_BOTTOM = 2.2 * CM;
const CONTENT_W = PAGE_W - 2 * MARGIN_X;

const hex = (h: string): RGB => rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255);
const NAVY = hex("0A1628");
const TEAL = hex("00BFA5");
const DARK_TEAL = hex("007A6E");
const INK = hex("1A1A1A");
const GREY = hex("6F6F6F");
const WHITE = hex("FFFFFF");
const RULE = hex("D0D0D0");
const PAPER = hex("F7F7F3");
const RED = hex("C62828");
const GREEN = hex("2E7D32");

type Style = "regular" | "bold" | "italic";

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
}

export interface RenderOptions {
  /** PNG bytes of the company icon for the header. Optional. */
  icon?: Uint8Array;
  /** Short name used in sentences ("Pay Gileara"). Defaults from the legal name. */
  shortName?: string;
  /** Unit brand colours, without a leading hash. Marketing must not inherit Technologies teal. */
  primary?: string;
  accent?: string;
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

class Writer {
  pages: PDFPage[] = [];
  page!: PDFPage;
  y = 0;
  private safeCache = new Map<string, boolean>();

  constructor(private doc: PDFDocument, readonly fonts: Fonts) {
    this.newPage();
  }

  newPage(): void {
    this.page = this.doc.addPage([PAGE_W, PAGE_H]);
    this.pages.push(this.page);
    this.y = PAGE_H - MARGIN_TOP;
  }

  ensure(height: number): void {
    if (this.y - height < MARGIN_BOTTOM) this.newPage();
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

  width(text: string, size: number, style: Style = "regular"): number {
    return this.font(style).widthOfTextAtSize(this.safe(text), size);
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
          // A single word wider than the box is broken by characters.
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
        cx += this.width(ch, size, style) + spacing;
      }
      return;
    }
    page.drawText(t, { x, y: baseline, size, font: this.font(style), color });
  }

  /** Paragraph at the cursor. Returns the height used. */
  para(text: string, opts: { size?: number; style?: Style; color?: RGB; before?: number; after?: number; x?: number; width?: number; align?: "left" | "right" | "center" } = {}): void {
    const size = opts.size ?? 10;
    const style = opts.style ?? "regular";
    const x = opts.x ?? MARGIN_X;
    const width = opts.width ?? CONTENT_W;
    const lead = size * 1.25;
    this.y -= opts.before ?? 0;
    for (const line of this.wrap(text, size, width, style)) {
      this.ensure(lead);
      this.y -= lead;
      let lx = x;
      if (opts.align === "right") lx = x + width - this.width(line, size, style);
      else if (opts.align === "center") lx = x + (width - this.width(line, size, style)) / 2;
      this.draw(line, lx, this.y + size * 0.22, size, style, opts.color ?? INK);
    }
    this.y -= opts.after ?? 0;
  }

  rule(color: RGB, thickness: number, before = 0, after = 0): void {
    this.y -= before;
    this.page.drawLine({ start: { x: MARGIN_X, y: this.y }, end: { x: MARGIN_X + CONTENT_W, y: this.y }, thickness, color });
    this.y -= after;
  }
}

interface Run {
  text: string;
  size: number;
  style?: Style;
  color?: RGB;
  before?: number;
  spacing?: number;
}

/** Height of a stack of runs wrapped to `width`. */
function stackHeight(w: Writer, runs: Run[], width: number): number {
  let h = 0;
  for (const r of runs) {
    h += (r.before ?? 0) + w.wrap(r.text, r.size, width, r.style).length * r.size * 1.25;
  }
  return h;
}

function drawStack(w: Writer, runs: Run[], x: number, top: number, width: number, align: "left" | "right" = "left"): number {
  let y = top;
  for (const r of runs) {
    y -= r.before ?? 0;
    for (const line of w.wrap(r.text, r.size, width, r.style)) {
      y -= r.size * 1.25;
      const style = r.style ?? "regular";
      const lx = align === "right" ? x + width - w.width(line, r.size, style) : x;
      w.draw(line, lx, y + r.size * 0.22, r.size, style, r.color ?? INK, w.page, r.spacing ?? 0);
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

function rowHeight(w: Writer, widths: number[], cells: Cell[], pad = 4): number {
  const heights = cells.map((c, i) => w.wrap(c.text, c.size ?? 10, widths[i] - 2 * pad, c.style).length * (c.size ?? 10) * 1.25);
  return Math.max(...heights) + 2 * pad;
}

function tableRow(w: Writer, widths: number[], cells: Cell[], opts: { fill?: RGB; border?: RGB; x?: number; pad?: number } = {}): void {
  const pad = opts.pad ?? 4;
  const x0 = opts.x ?? MARGIN_X;
  const h = rowHeight(w, widths, cells, pad);
  w.ensure(h);
  let x = x0;
  const top = w.y;
  cells.forEach((c, i) => {
    const cw = widths[i];
    if (opts.fill) w.page.drawRectangle({ x, y: top - h, width: cw, height: h, color: opts.fill });
    if (opts.border) w.page.drawRectangle({ x, y: top - h, width: cw, height: h, borderColor: opts.border, borderWidth: 0.5 });
    drawStack(w, [{ text: c.text, size: c.size ?? 10, style: c.style, color: c.color }], x + pad, top - pad, cw - 2 * pad, c.align);
    x += cw;
  });
  w.y = top - h;
}

function partyRuns(heading: string, party: Record<string, unknown>, showReach: boolean): Run[] {
  const runs: Run[] = [{ text: heading, size: 9, style: "italic", color: GREY }];
  const name = String(party.brandName || party.legalName || party.name || "");
  if (name) runs.push({ text: name, size: 12, style: "bold", color: NAVY, before: 2 });
  if (party.serviceOf) runs.push({ text: `A service of ${String(party.serviceOf)}`, size: 9, style: "italic", color: GREY });
  for (const line of addressLines(String(party.address || ""))) runs.push({ text: line, size: 11 });
  const tin = String(party.tin || "");
  runs.push({ text: `TIN    ${tin || "not provided"}`, size: 10, style: tin ? "bold" : "regular", color: tin ? NAVY : INK, before: 6 });
  if (showReach) {
    const email = String(party.email || "");
    const phones = String(party.phone || "").split("\n").filter((l) => l.trim()).map(displayPhone);
    if (email) runs.push({ text: email, size: 11, before: 6 });
    for (const p of phones) runs.push({ text: p, size: 11 });
  }
  return runs;
}

function paymentBlock(w: Writer, issuer: Settings): void {
  const hasBank = Boolean(issuer.bankName || issuer.bankAccountName || issuer.bankAccountNumber || issuer.bankBranch);
  const hasWallet = Boolean(issuer.momoNumber);
  const email = issuer.email || "";
  const phones = String(issuer.phone || "").split("\n").filter((l) => l.trim()).map(displayPhone);
  const hasContact = Boolean(email || phones.length);
  if (!hasBank && !hasWallet && !hasContact) {
    w.para("Payment details have not been added yet.", { size: 10, color: GREY });
    return;
  }
  const half = CONTENT_W / 2;
  const pad = 8;
  const left: Run[] = [];
  if (hasContact) {
    left.push({ text: "Contact us", size: 8, color: GREY });
    if (email) left.push({ text: email, size: 11, before: 2 });
    for (const p of phones) left.push({ text: p, size: 11, before: 1 });
  }
  const right: Run[] = [];
  if (hasBank) {
    right.push({ text: "Bank", size: 8, color: GREY });
    right.push({ text: issuer.bankName || "Bank account", size: 12, style: "bold", color: NAVY, before: 1 });
    if (issuer.bankBranch) right.push({ text: issuer.bankBranch, size: 10, color: GREY, before: 1 });
    if (issuer.bankAccountName) {
      right.push({ text: "Account name", size: 8, color: GREY, before: 8 });
      right.push({ text: issuer.bankAccountName, size: 11, style: "bold", before: 1 });
    }
    if (issuer.bankAccountNumber) {
      right.push({ text: "Account number", size: 8, color: GREY, before: 6 });
      right.push({ text: issuer.bankAccountNumber, size: 14, style: "bold", color: NAVY, before: 1, spacing: 1.4 });
    }
  }
  if (!hasBank && !hasWallet) right.push({ text: "Payment details have not been added yet.", size: 10, color: GREY });
  const h = Math.max(stackHeight(w, left, half - 2 * pad), stackHeight(w, right, half - 2 * pad)) + 2 * pad;
  w.ensure(h);
  const top = w.y;
  w.page.drawRectangle({ x: MARGIN_X, y: top - h, width: CONTENT_W, height: h, color: PAPER });
  w.page.drawLine({ start: { x: MARGIN_X + half, y: top }, end: { x: MARGIN_X + half, y: top - h }, thickness: 0.5, color: RULE });
  drawStack(w, left, MARGIN_X + pad, top - pad, half - 2 * pad);
  drawStack(w, right, MARGIN_X + half + pad, top - pad, half - 2 * pad);
  w.y = top - h;
  if (hasWallet) {
    const facts: [string, string][] = [["Network", issuer.momoNetwork || "Mobile money"]];
    if (issuer.momoName) facts.push(["Account name", issuer.momoName]);
    facts.push(["Wallet number", displayWallet(issuer.momoNumber)]);
    const widths = facts.length === 3 ? [1.6, 2.8, 1.9].map((v) => (v / 6.3) * (CONTENT_W - 2 * pad)) : [0.5, 0.5].map((v) => v * (CONTENT_W - 2 * pad));
    const factRuns = facts.map(([label, value]) => [
      { text: label, size: 8, color: GREY, before: 2 },
      { text: value, size: 12, style: "bold" as Style, color: NAVY, before: 1 },
    ]);
    const inner = Math.max(...factRuns.map((r, i) => stackHeight(w, r, widths[i] - 4)));
    const sh = pad + 8 * 1.25 + inner + pad;
    w.ensure(sh);
    const t = w.y;
    w.page.drawRectangle({ x: MARGIN_X, y: t - sh, width: CONTENT_W, height: sh, color: PAPER });
    w.page.drawLine({ start: { x: MARGIN_X, y: t }, end: { x: MARGIN_X + CONTENT_W, y: t }, thickness: 0.5, color: RULE });
    drawStack(w, [{ text: "Mobile money", size: 8, color: GREY }], MARGIN_X + pad, t - pad, CONTENT_W);
    let x = MARGIN_X + pad;
    factRuns.forEach((r, i) => {
      drawStack(w, r, x, t - pad - 8 * 1.25, widths[i] - 4);
      x += widths[i];
    });
    w.y = t - sh;
  }
}

function payingSection(w: Writer, lines: Line[]): void {
  const buckets: Record<"core" | "addon" | "retainer", Line[]> = { core: [], addon: [], retainer: [] };
  for (const line of lines) {
    const g = line.group;
    if ((g === "core" || g === "addon" || g === "retainer") && (line.description || line.unitPrice)) buckets[g].push(line);
  }
  if (!buckets.core.length && !buckets.addon.length && !buckets.retainer.length) return;
  w.newPage();
  w.para("What you're paying for", { size: 13, style: "bold", color: DARK_TEAL, before: 12, after: 2 });
  w.para("Each price is for everything listed under it. Those items are not charged one by one.", { size: 9, style: "italic", color: GREY, after: 2 });
  const titles = { core: "Core", addon: "Add-ons", retainer: "Monthly retainer" } as const;
  for (const key of ["core", "addon", "retainer"] as const) {
    const bucket = buckets[key];
    if (!bucket.length) continue;
    w.para(titles[key], { size: 12, style: "bold", color: NAVY, before: 8, after: 2 });
    for (const line of bucket) {
      w.para(`${line.description || "Untitled"}   ${ghs(lineAmount(line))}`, { size: 11, style: "bold", color: NAVY, before: 4, after: 1 });
      for (const item of line.includes ?? []) w.para(item, { size: 10, x: MARGIN_X + 0.2 * PT_PER_IN, width: CONTENT_W - 0.2 * PT_PER_IN });
    }
  }
}

function decorate(w: Writer, title: string, icon: PDFImage | null, accent: RGB = TEAL): void {
  const total = w.pages.length;
  w.pages.forEach((page, i) => {
    // Header: icon left, "Confidential" right, teal rule.
    const headerTop = PAGE_H - 0.8 * CM;
    const iconH = 0.56 * PT_PER_IN;
    if (icon) {
      const scale = iconH / icon.height;
      page.drawImage(icon, { x: MARGIN_X, y: headerTop - iconH, width: icon.width * scale, height: iconH });
    }
    const conf = "Confidential";
    w.draw(conf, MARGIN_X + CONTENT_W - w.width(conf, 9, "italic"), headerTop - iconH / 2 - 3, 9, "italic", GREY, page);
    page.drawLine({ start: { x: MARGIN_X, y: headerTop - iconH - 4 }, end: { x: MARGIN_X + CONTENT_W, y: headerTop - iconH - 4 }, thickness: 1.5, color: accent });
    // Footer: teal rule, title, page x of y, page number.
    const fy = 0.6 * CM + 14;
    page.drawLine({ start: { x: MARGIN_X, y: fy + 10 }, end: { x: MARGIN_X + CONTENT_W, y: fy + 10 }, thickness: 1.5, color: accent });
    w.draw(title, MARGIN_X, fy, 8, "regular", GREY, page);
    const mid = `Page ${i + 1} of ${total}`;
    w.draw(mid, MARGIN_X + (CONTENT_W - w.width(mid, 8)) / 2, fy, 8, "regular", GREY, page);
    const num = String(i + 1);
    w.draw(num, MARGIN_X + CONTENT_W - w.width(num, 8), fy, 8, "regular", GREY, page);
  });
}

/** Render an invoice (draft or issued) to PDF bytes. `invoice.totals` and `invoice.issuer` must be present. */
export async function renderInvoicePdf(invoice: Invoice, options: RenderOptions = {}): Promise<Uint8Array> {
  const issuer = invoice.issuer as Settings;
  const client = invoice.client;
  const totals = invoice.totals as Totals;
  const number = invoice.number || "";
  const registered = Boolean(totals.vatRegistered);
  const kind = registered ? "Tax invoice" : "Invoice";
  const title = `${kind} ${number}`.trim();
  const short = options.shortName || issuer.brandName || shortNameOf(issuer.legalName);
  const ink = options.primary ? hex(options.primary.replace("#", "")) : NAVY;
  const accent = options.accent ? hex(options.accent.replace("#", "")) : TEAL;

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
  let icon: PDFImage | null = null;
  if (options.icon && options.icon.length) {
    try {
      icon = await doc.embedPng(options.icon);
    } catch {
      icon = null;
    }
  }
  const w = new Writer(doc, fonts);

  // Title row.
  const top = w.y;
  w.draw(kind, MARGIN_X, top - 26, 26, "bold", ink);
  const rightX = MARGIN_X + CONTENT_W;
  if (number) {
    w.draw(number, rightX - w.width(number, 16, "bold"), top - 18, 16, "bold", ink);
    const status = invoice.status.charAt(0).toUpperCase() + invoice.status.slice(1);
    w.draw(status, rightX - w.width(status, 10, "bold"), top - 31, 10, "bold", accent);
  } else {
    w.draw("Draft", rightX - w.width("Draft", 16, "bold"), top - 22, 16, "bold", ink);
  }
  w.y = top - 34;
  w.rule(accent, 1.5, 2, 10);

  if (invoice.status === "void") {
    w.para("VOID. This number is retired and this document must not be treated as a charge.", { size: 11, style: "bold", color: RED, after: 4 });
  } else if (invoice.status === "paid" && invoice.paidOn) {
    w.para(`Paid on ${longDate(invoice.paidOn)}.`, { size: 11, style: "bold", color: GREEN, after: 4 });
  }

  // Parties.
  const half = CONTENT_W / 2;
  const from = partyRuns("From", issuer as unknown as Record<string, unknown>, false);
  const to = partyRuns("Bill to", client as unknown as Record<string, unknown>, true);
  const ph = Math.max(stackHeight(w, from, half - 8), stackHeight(w, to, half - 8));
  w.ensure(ph);
  const pTop = w.y;
  drawStack(w, from, MARGIN_X, pTop, half - 8);
  drawStack(w, to, MARGIN_X + half, pTop, half - 8);
  w.y = pTop - ph;

  // Supply facts.
  const issued = invoice.issuedOn ? longDate(invoice.issuedOn) : "Not yet issued";
  w.para(
    `Sale of services  ·  Supply ${longDate(invoice.supplyDate)} ${invoice.supplyTime}  ·  Invoice date ${issued}  ·  Due ${longDate(invoice.dueDate)}`,
    { size: 10, before: 10, after: 8 },
  );

  // Charge table.
  const widths = [2.7, 0.7, 1.0, 0.95, 0.95].map((v) => v * PT_PER_IN);
  const header = () =>
    tableRow(
      w,
      widths,
      ["Description", "Qty", "Unit", "Unit price", "Amount"].map((t, i) => ({ text: t, style: "bold" as Style, color: WHITE, align: i === 1 || i >= 3 ? "right" : "left" })),
      { fill: NAVY, border: NAVY },
    );
  header();
  if (!invoice.lines.length) {
    tableRow(w, widths, [{ text: "No lines", color: GREY }, { text: "" }, { text: "" }, { text: "" }, { text: "" }], { border: RULE });
  }
  invoice.lines.forEach((line, i) => {
    const before = w.pages.length;
    const cells: Cell[] = [
      { text: line.description },
      { text: line.quantity ? formatQty(line.quantity) : "", align: "right" },
      { text: line.unit },
      { text: line.unitPrice ? ghs(line.unitPrice) : "", align: "right" },
      { text: ghs(lineAmount(line)), align: "right" },
    ];
    if (w.y - rowHeight(w, widths, cells) < MARGIN_BOTTOM) {
      // The row would move to a new page: put the heading row above it there too.
      w.newPage();
      header();
    }
    void before;
    tableRow(w, widths, cells, { fill: i % 2 === 1 ? PAPER : undefined, border: RULE });
  });

  // Totals.
  w.y -= 8;
  const tw = [4.5 * PT_PER_IN, 1.8 * PT_PER_IN];
  const currency = (invoice.currency || "GHS") as Currency;
  totalRows(totals, registered, currency).forEach(([label, amount, emphasis], i) => {
    tableRow(
      w,
      tw,
      [
        { text: label, align: "right", style: emphasis ? "bold" : "regular", color: emphasis ? WHITE : INK },
        { text: amount, align: "right", style: emphasis ? "bold" : "regular", size: emphasis ? 11 : 10, color: emphasis ? WHITE : INK },
      ],
      { fill: emphasis ? NAVY : i % 2 ? PAPER : undefined, border: emphasis ? NAVY : RULE },
    );
  });

  // The amount payable in words, as on a cheque.
  const inWords = amountInWords(String(totals.gross), currency);
  if (inWords) w.para(`Amount in words: ${inWords}`, { size: 9.5, style: "bold", color: INK, before: 6, after: 2 });

  // A foreign-currency invoice: the rate, and the tax in cedis, which is what the GRA accounts in.
  if (currency !== "GHS") {
    const rate = invoice.fx?.rate || invoice.fxRate || "";
    if (rate) {
      const g = invoice.totalsGhs || ghsTotals(totals, rate);
      const when = invoice.fx?.rateDate ? ` on ${invoice.fx.rateDate}` : "";
      w.para(`Exchange rate: 1 ${currency} = GHS ${rate} (Bank of Ghana interbank middle rate${when}).`, { size: 9.5, color: INK, before: 6, after: 2 });
      const parts = [`taxable value GHS ${ghs(g.taxable)}`];
      if (registered) parts.push(`NHIL GHS ${ghs(g.nhil)}`, `GETFund levy GHS ${ghs(g.getfund)}`, `VAT GHS ${ghs(g.vat)}`);
      parts.push(`amount payable GHS ${ghs(g.gross)}`);
      w.para(`In Ghana cedis: ${parts.join(", ")}.`, { size: 9, color: GREY, after: 2 });
    }
  }

  if (totals.withholding) {
    w.para("Settlement where the client is a withholding agent", { size: 11, style: "bold", color: NAVY, before: 8, after: 2 });
    const note = registered
      ? `Withholding tax is 7.5% of the taxable value. It does not reduce VAT, NHIL, the GETFund levy, or the amount payable above. The client remits the withholding to the GRA and pays ${short} the balance, once payments from this client exceed GHS 2,000 in the year.`
      : `Withholding tax is 7.5% of the fee after any discount. It does not reduce the amount payable above. The client remits the withholding to the GRA and pays ${short} the balance, once payments from this client exceed GHS 2,000 in the year.`;
    w.para(note, { size: 9, color: GREY, after: 4 });
    tableRow(w, tw, [{ text: "Remit to the GRA", align: "right" }, { text: ghs(totals.remitToGra), align: "right" }], { border: RULE });
    tableRow(w, tw, [{ text: `Pay ${short}`, align: "right", style: "bold" }, { text: ghs(totals.payToGileara), align: "right", style: "bold" }], { fill: PAPER, border: RULE });
  }

  w.ensure(150); // keep the heading with the payment block
  w.para("How to pay", { size: 13, style: "bold", color: DARK_TEAL, before: 12, after: 4 });
  paymentBlock(w, issuer);

  if (invoice.notes) {
    w.para("Notes", { size: 13, style: "bold", color: DARK_TEAL, before: 8, after: 2 });
    for (const line of invoice.notes.split("\n")) w.para(line || " ", { size: 10, after: 1 });
  }

  const legal = registered
    ? `VAT, NHIL and the GETFund levy are each charged on the taxable value, under the VAT Act 2025 (Act 1151). This is ${short}'s own computer-generated tax invoice. It is not a GRA certified E-VAT invoice and has no QR code or fiscal signature.`
    : `${issuer.legalName || short} is not registered for VAT. NHIL, the GETFund levy, and VAT are not charged. This is ${short}'s own invoice. It is not a GRA certified E-VAT invoice and has no QR code or fiscal signature.`;
  w.para(legal, { size: 8, style: "italic", color: GREY, before: 12 });

  payingSection(w, invoice.lines);
  decorate(w, title, icon, accent);
  return doc.save();
}

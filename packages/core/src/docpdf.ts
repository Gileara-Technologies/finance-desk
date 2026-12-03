// Plain A4 documents: a withholding tax certificate, a client statement, a VAT worksheet and
// the financial statements. One layout for all of them: the company block, a title, facts as
// label and value pairs, one or more tables, and notes. Drawn with pdf-lib, like the invoice.
import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb, type RGB } from "pdf-lib";

const CM = 72 / 2.54;
const PAGE_W = 21 * CM;
const PAGE_H = 29.7 * CM;
const MX = 2 * CM;
const TOP = 2 * CM;
const BOTTOM = 2 * CM;
const W = PAGE_W - 2 * MX;

const hex = (h: string): RGB => rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255);
const NAVY = hex("0A1628");
const INK = hex("1A1A1A");
const GREY = hex("6F6F6F");
const RULE = hex("D0D0D0");
const BAND = hex("F2F4F7");

export interface DocTable {
  title?: string;
  headers: string[];
  rows: string[][];
  /** Per column: "l" (default) or "r" for amounts. */
  align?: ("l" | "r")[];
  /** Relative column widths; equal when left out. */
  widths?: number[];
  /** Rows printed bold with a rule above, e.g. totals. */
  footer?: string[][];
}

export interface SignatureLine {
  label: string;
  name?: string;
  date?: string;
  image?: Uint8Array;
}

export interface DocSpec {
  company: { legalName: string; tin?: string; address?: string; phone?: string; email?: string };
  title: string;
  subtitle?: string;
  /** Label and value pairs printed in two columns under the title. */
  facts?: [string, string][];
  /**
   * Running text, such as a contract's wording, printed after the facts. Each item is a paragraph;
   * one starting "## " is a heading. Single line breaks inside a paragraph are kept.
   */
  body?: string[];
  tables: DocTable[];
  notes?: string[];
  /**
   * Signature lines at the end, e.g. ["Prepared by", "Approved by"]. A line can carry who signed,
   * when, and their signature (a PNG) drawn above it.
   */
  signatures?: (string | SignatureLine)[];
  footer?: string;
  icon?: Uint8Array;
}

/** pdf-lib's standard fonts are WinAnsi: replace what they cannot draw. */
function safe(text: string): string {
  return String(text ?? "")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/₵/g, "GHS ")
    .replace(/…/g, "...")
    .replace(/[^\x20-\x7e\xa0-\xff]/g, "");
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of safe(text).split(/\n/)) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width) line = next;
      else {
        if (line) out.push(line);
        line = word;
        while (font.widthOfTextAtSize(line, size) > width && line.length > 1) {
          let cut = line.length - 1;
          while (cut > 1 && font.widthOfTextAtSize(line.slice(0, cut), size) > width) cut--;
          out.push(line.slice(0, cut));
          line = line.slice(cut);
        }
      }
    }
    out.push(line);
  }
  return out;
}

export async function renderDocPdf(spec: DocSpec): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(safe(spec.title));
  doc.setProducer("Centra");
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const icon = spec.icon ? await doc.embedPng(spec.icon).catch(() => doc.embedJpg(spec.icon as Uint8Array)).catch(() => null) : null;
  let page: PDFPage = doc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - TOP;
  const pages: PDFPage[] = [page];

  const text = (t: string, x: number, size: number, font = regular, color = INK) => page.drawText(safe(t), { x, y, size, font, color });
  const ensure = (needed: number) => {
    if (y - needed < BOTTOM) {
      page = doc.addPage([PAGE_W, PAGE_H]);
      pages.push(page);
      y = PAGE_H - TOP;
    }
  };

  // Company block.
  let left = MX;
  if (icon) {
    const h = 34;
    const w = (icon.width / icon.height) * h;
    page.drawImage(icon, { x: MX, y: y - h + 10, width: w, height: h });
    left = MX + w + 10;
  }
  text(spec.company.legalName, left, 13, bold, NAVY);
  y -= 14;
  const contact = [spec.company.address, spec.company.tin ? `TIN ${spec.company.tin}` : "", spec.company.phone, spec.company.email].filter(Boolean).join("  ·  ");
  for (const line of wrap(contact, regular, 8.5, W - (left - MX))) {
    text(line, left, 8.5, regular, GREY);
    y -= 11;
  }
  y -= 6;
  page.drawLine({ start: { x: MX, y }, end: { x: PAGE_W - MX, y }, thickness: 1.2, color: NAVY });
  y -= 26;

  // Title.
  text(spec.title, MX, 17, bold, NAVY);
  y -= 16;
  if (spec.subtitle) {
    for (const line of wrap(spec.subtitle, regular, 10, W)) {
      text(line, MX, 10, regular, GREY);
      y -= 13;
    }
  }
  y -= 8;

  // Facts in two columns.
  const facts = spec.facts || [];
  const colW = W / 2;
  for (let i = 0; i < facts.length; i += 2) {
    ensure(28);
    let tallest = 0;
    for (const [j, fact] of facts.slice(i, i + 2).entries()) {
      const x = MX + j * colW;
      page.drawText(safe(fact[0]).toUpperCase(), { x, y, size: 7, font: bold, color: GREY });
      const lines = wrap(fact[1] || "-", regular, 10, colW - 12);
      lines.forEach((line, k) => page.drawText(line, { x, y: y - 12 - k * 12, size: 10, font: regular, color: INK }));
      tallest = Math.max(tallest, 12 + lines.length * 12);
    }
    y -= tallest + 8;
  }
  if (facts.length) y -= 6;

  // Running text.
  for (const para of spec.body || []) {
    const heading = para.startsWith("## ");
    const size = heading ? 11 : 10;
    const font = heading ? bold : regular;
    const lead = heading ? 15 : 13.5;
    const lines = wrap(heading ? para.slice(3) : para, font, size, W);
    // Keep a heading with the first lines of what follows it.
    ensure(heading ? lead + 40 : Math.min(lines.length, 3) * lead);
    if (heading) y -= 4;
    for (const line of lines) {
      ensure(lead);
      text(line, MX, size, font, heading ? NAVY : INK);
      y -= lead;
    }
    y -= heading ? 2 : 7;
  }
  if (spec.body?.length) y -= 6;

  // Tables.
  for (const table of spec.tables) {
    const n = table.headers.length;
    const weights = table.widths && table.widths.length === n ? table.widths : table.headers.map(() => 1);
    const total = weights.reduce((a, b) => a + b, 0);
    const widths = weights.map((w) => (w / total) * W);
    const xs = widths.map((_, i) => MX + widths.slice(0, i).reduce((a, b) => a + b, 0));
    const align = table.align || [];
    const size = 8.5;
    const drawRow = (cells: string[], font: PDFFont, shade?: RGB) => {
      const wrapped = cells.map((c, i) => wrap(c ?? "", font, size, widths[i] - 8));
      const h = Math.max(...wrapped.map((l) => l.length)) * 11 + 6;
      ensure(h);
      if (shade) page.drawRectangle({ x: MX, y: y - h + 9, width: W, height: h, color: shade });
      wrapped.forEach((lines, i) => {
        lines.forEach((line, k) => {
          const width = font.widthOfTextAtSize(line, size);
          const x = align[i] === "r" ? xs[i] + widths[i] - 4 - width : xs[i] + 4;
          page.drawText(line, { x, y: y - k * 11, size, font, color: INK });
        });
      });
      y -= h;
    };
    ensure(40);
    if (table.title) {
      page.drawText(safe(table.title), { x: MX, y, size: 11, font: bold, color: NAVY });
      y -= 16;
    }
    drawRow(table.headers, bold, BAND);
    for (const row of table.rows) {
      drawRow(row, regular);
      page.drawLine({ start: { x: MX, y: y + 8 }, end: { x: PAGE_W - MX, y: y + 8 }, thickness: 0.4, color: RULE });
    }
    if (!table.rows.length) drawRow([table.headers.length > 1 ? "Nothing in this period." : "-", ...table.headers.slice(1).map(() => "")], regular);
    for (const row of table.footer || []) {
      page.drawLine({ start: { x: MX, y: y + 8 }, end: { x: PAGE_W - MX, y: y + 8 }, thickness: 0.9, color: INK });
      drawRow(row, bold);
    }
    y -= 14;
  }

  for (const note of spec.notes || []) {
    const lines = wrap(note, regular, 8.5, W);
    ensure(lines.length * 11 + 4);
    for (const line of lines) {
      text(line, MX, 8.5, regular, GREY);
      y -= 11;
    }
    y -= 4;
  }

  if (spec.signatures?.length) {
    const lines = spec.signatures.map((x) => (typeof x === "string" ? { label: x } : x));
    const signed = lines.some((l) => l.image);
    ensure(signed ? 110 : 70);
    y -= signed ? 64 : 40;
    const sw = W / lines.length;
    for (const [i, line] of lines.entries()) {
      const x = MX + i * sw;
      if (line.image) {
        try {
          const img = await doc.embedPng(line.image);
          const ratio = img.width / img.height || 1;
          let h = 46;
          let w = ratio * h;
          if (w > sw - 30) {
            w = sw - 30;
            h = w / ratio;
          }
          page.drawImage(img, { x, y: y + 3, width: w, height: h });
        } catch {
          /* an unreadable signature leaves the line blank */
        }
      }
      page.drawLine({ start: { x, y }, end: { x: x + sw - 24, y }, thickness: 0.6, color: INK });
      page.drawText(safe(line.label), { x, y: y - 12, size: 8.5, font: regular, color: GREY });
      const who = [line.name, line.date].filter(Boolean).join(" · ");
      if (who) page.drawText(safe(who), { x, y: y - 23, size: 8.5, font: regular, color: INK });
    }
    y -= 34;
  }

  pages.forEach((p, i) => {
    const foot = `${spec.footer ? `${spec.footer}  ·  ` : ""}Page ${i + 1} of ${pages.length}`;
    p.drawText(safe(foot), { x: MX, y: BOTTOM - 22, size: 7.5, font: regular, color: GREY });
  });
  return doc.save();
}

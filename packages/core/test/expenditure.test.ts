import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { PDFDocument } from "pdf-lib";
import { applyEndorsements, applyRequestFields, blankExpense, computeExpenseTotals, EXPENSE_TRANSITIONS, expenseNumber, missingForSubmit } from "../src/expenditure";
import { formValues, renderExpenseForm } from "../src/expform";

const template = new Uint8Array(readFileSync(new URL("../assets/expenditure-form.pdf", import.meta.url)));

function filled() {
  let r = blankExpense("id-1", "gileara-marketing", "2026-11-28", "amos.gileara@gmail.com", "2026-11-28T08:00:00Z");
  r = applyRequestFields(r, {
    types: ["advance", "other", "bogus"],
    typeOther: "Event deposit",
    department: "Gileara Marketing",
    requester: "Amos, Lead",
    lineManager: "Rodney",
    payee: "Accra Events Ltd",
    dateRequired: "2026-12-05",
    reason: "Deposit for the launch venue.",
    documents: "attached",
    items: [
      { description: "Venue deposit", qty: "1", unit: "1,500" },
      { description: "Chairs", qty: "40", unit: "12.5" },
    ],
  });
  return { ...r, number: expenseNumber("GMK", 2026, 7), status: "submitted" as const };
}

async function pagesText(bytes: Uint8Array): Promise<string[]> {
  const pdf = await getDocument({ data: bytes.slice(), disableFontFace: true }).promise;
  const out: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    out.push(content.items.map((it) => ("str" in it ? it.str : "")).join(" "));
  }
  return out;
}

describe("expenditure rules", () => {
  it("totals each line and the request", () => {
    expect(computeExpenseTotals([{ description: "a", qty: "40", unit: "12.5" }, { description: "", qty: "", unit: "" }])).toEqual({ items: ["500.00", ""], requested: "500.00" });
    expect(() => computeExpenseTotals([{ description: "a", qty: "-1", unit: "1" }])).toThrow(/zero or more/);
    expect(() => computeExpenseTotals([{ description: "a", qty: "x", unit: "1" }])).toThrow(/number/);
  });

  it("keeps only known types, four rows, and live totals", () => {
    const r = filled();
    expect(r.types).toEqual(["advance", "other"]);
    expect(r.items.length).toBe(4);
    expect(r.totals.requested).toBe("2000.00");
  });

  it("lists what is missing before submit", () => {
    const blank = blankExpense("id", "u", "2026-11-28", "a@b.c", "now");
    expect(missingForSubmit(blank)).toEqual([
      "transaction type",
      "department / component",
      "requesting officer",
      "payee",
      "date funds required",
      "reason for request",
      "an expenditure line with a description, quantity and unit price",
    ]);
    expect(missingForSubmit(filled())).toEqual([]);
    const noDocs = applyRequestFields(filled(), { documents: "not_available" });
    expect(missingForSubmit(noDocs)).toEqual(["why supporting documents are not available"]);
  });

  it("numbers per unit and gates status changes by role", () => {
    expect(expenseNumber("GTC", 2026, 12)).toBe("EXP-GTC-2026-012");
    expect(EXPENSE_TRANSITIONS.submitted.approved).toBe("approver");
    expect(EXPENSE_TRANSITIONS.approved.paid).toBe("finance");
    expect(EXPENSE_TRANSITIONS.draft.approved).toBeUndefined();
  });

  it("records the requesting side's page-2 blocks", () => {
    const r = applyEndorsements(filled(), { approvals: { dept: { name: "Julian, Manager", decision: "Endorsed", date: "2026-11-29" } } });
    expect(r.approvals.dept.name).toBe("Julian, Manager");
    expect(() => applyEndorsements(filled(), { approvals: { ops: { date: "29/11/2026" } } })).toThrow(/YYYY-MM-DD/);
  });
});

describe("official form PDF", () => {
  it("fills page 1, ticks the boxes, stays fillable, and carries the unit's brand", async () => {
    const r = filled();
    const v = formValues(r);
    expect(v.Type_Advance).toBe(true);
    expect(v.Type_Allowance).toBe(false);
    expect(v.Docs_Attached).toBe(true);
    const bytes = await renderExpenseForm(r, template, { unitName: "Gileara Marketing", tagline: "Campaigns that move markets." });
    const pages = await pagesText(bytes);
    expect(pages.length).toBe(2);
    expect(pages[0]).toMatch(/GILEARA MARKETING\s+\|\s+INTERNAL DOCUMENT/);
    expect(pages[0]).toContain("Campaigns that move markets.");
    expect(pages[0]).not.toMatch(/GILEARA TECHNOLOGIES/);
    expect(pages[0]).not.toContain("We build the systems your business runs on.");
    expect(pages[1]).toMatch(/GILEARA MARKETING\s+\|\s+INTERNAL DOCUMENT/);
    const doc = await PDFDocument.load(bytes);
    const form = doc.getForm();
    expect(form.getTextField("Request_Reference").getText()).toBe("EXP-GMK-2026-007");
    expect(form.getTextField("Total_Requested_GHS").getText()).toBe("2000.00");
    expect(form.getTextField("Item2_Total_GHS").getText()).toBe("500.00");
    expect(form.getTextField("Date_Funds_Required").getText()).toBe("05/12/2026");
    expect(form.getCheckBox("Type_Advance").isChecked()).toBe(true);
    expect(form.getCheckBox("Type_Reimbursement").isChecked()).toBe(false);
    // Finance's sections are untouched and still fillable.
    expect(form.getTextField("Finance_Name_Position").getText() ?? "").toBe("");
    expect(form.getTextField("Approved_Amount_GHS")).toBeTruthy();
  });

  it("shrinks long text to fit and prints DRAFT before a number exists", async () => {
    const r = applyRequestFields(filled(), { reason: "Very long reason. ".repeat(60) });
    const bytes = await renderExpenseForm({ ...r, number: null, status: "draft" }, template, { unitName: "Fortitier" });
    const form = (await PDFDocument.load(bytes)).getForm();
    expect(form.getTextField("Request_Reference").getText()).toBe("DRAFT");
    expect(form.getTextField("Reason_For_Request").getText()?.startsWith("Very long reason.")).toBe(true);
    const pages = await pagesText(bytes);
    expect(pages[0]).toMatch(/FORTITIER\s+\|\s+INTERNAL DOCUMENT/);
  });
});

describe("more lines than the form's four", () => {
  const nine = () => applyRequestFields(blankExpense("id-9", "gileara-marketing", "2026-12-01", "amos.gileara@gmail.com", "now"), {
    items: [...Array.from({ length: 9 }, (_, i) => ({ description: `Line ${i + 1}`, qty: "1", unit: "100" })), { description: "", qty: "", unit: "" }],
  });

  it("keeps up to 40 lines, drops trailing empty rows, keeps four rows at least, and refuses more", () => {
    const r = nine();
    expect(r.items).toHaveLength(9);
    expect(r.totals.requested).toBe("900.00");
    const short = applyRequestFields(r, { items: [{ description: "One", qty: "1", unit: "5" }] });
    expect(short.items).toHaveLength(4);
    expect(() => applyRequestFields(r, { items: Array.from({ length: 41 }, () => ({ description: "a", qty: "1", unit: "1" })) })).toThrow(/up to 40/);
  });

  it("prints the first three, a total for the rest on row four, and a schedule page with every line", async () => {
    const r = nine();
    const v = formValues(r);
    expect(v.Item3_Description).toBe("Line 3");
    expect(v.Item4_Description).toMatch(/Lines 4 to 9 \(6 lines\)/);
    expect(v.Item4_Total_GHS).toBe("600.00");
    expect(v.Item5_Description).toBeUndefined();
    const doc = await PDFDocument.load(await renderExpenseForm(r, template, { unitName: "Gileara Marketing" }));
    expect(doc.getPageCount()).toBe(3);
    const pdf = await getDocument({ data: await doc.save() }).promise;
    const text = (await (await pdf.getPage(3)).getTextContent()).items.map((i: any) => i.str).join(" ");
    expect(text).toContain("Schedule of expenditure lines");
    expect(text).toContain("Line 9");
    expect(text).toContain("900.00");
  });

  it("stays at two pages with four lines or fewer", async () => {
    const r = applyRequestFields(nine(), { items: Array.from({ length: 4 }, (_, i) => ({ description: `L${i}`, qty: "1", unit: "1" })) });
    expect((await PDFDocument.load(await renderExpenseForm(r, template, { unitName: "X" }))).getPageCount()).toBe(2);
  });
});

describe("signatures on the form", () => {
  // A 60 x 20 signature: a dark stroke on a clear background.
  const sig = (() => {
    const { deflateSync } = require("node:zlib") as typeof import("node:zlib");
    const w = 60, h = 20;
    const raw = Buffer.alloc((w * 4 + 1) * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.abs(y - 10 - Math.round(6 * Math.sin(x / 6))) < 2) raw.writeUInt32BE(0x0b1f3aff, y * (w * 4 + 1) + 1 + x * 4);
    const crc = (b: Buffer) => { let c = ~0; for (const v of b) { c ^= v; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
    const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
    return `data:image/png;base64,${png.toString("base64")}`;
  })();

  it("fills each approval block from its signed step, by name, and draws the signatures", async () => {
    const r = { ...filled(), steps: [
      { step: "submit", by: "amos.gileara@gmail.com", on: "2026-11-28", decision: "" },
      { step: "endorse", by: "rodney@x.com", byName: "Rodney Hagan", on: "2026-11-29", decision: "Approved", signature: sig },
      { step: "verify", by: "fin@x.com", byName: "Ama Owusu", on: "2026-11-30", decision: "Budget ok", signature: sig },
    ] } as any;
    const v = formValues(r);
    expect(v.Dept_Name_Position).toBe("Rodney Hagan");
    expect(v.Dept_Date).toBe("29/11/2026");
    expect(v.Finance_Name_Position).toBe("Ama Owusu");
    expect(v.Finance_Decision_Remarks).toBe("Budget ok");
    expect(v.Authorisation_Name_Position).toBeFalsy();
    const plain = await renderExpenseForm({ ...r, steps: r.steps.map((s: any) => ({ ...s, signature: "" })) }, template, { unitName: "X" });
    const signed = await renderExpenseForm(r, template, { unitName: "X" });
    const doc = await PDFDocument.load(signed);
    expect(doc.getPageCount()).toBe(2);
    // Two signature images on page 2 make the signed file larger than the unsigned one.
    expect(signed.length).toBeGreaterThan(plain.length + 200);
    const pages = await pagesText(signed);
    expect(pages[0]).toContain("EXPENDITURE REQUEST");
    expect(pages[0]).toContain("Page 1 of 2");
    expect(pages[0]).toContain("Amount in words:");
    expect(pages[1]).toContain("APPROVAL & SIGN-OFF CHAIN");
    expect(pages[1]).toContain("SIGNED");
    expect(pages[1]).toContain("PENDING");
    expect(pages[1]).toContain("Page 2 of 2");
  });

  it("drops signatures given before the request was sent back", () => {
    const r = { ...filled(), steps: [
      { step: "endorse", by: "a@x.com", on: "2026-11-29", decision: "Ok", signature: sig },
      { step: "sendBack", by: "f@x.com", on: "2026-11-30", decision: "Fix" },
    ] } as any;
    expect(formValues(r).Dept_Name_Position).toBe(r.approvals.dept.name);
  });
});

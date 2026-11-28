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

import { describe, expect, it } from "vitest";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { quote, type Invoice, type Settings } from "../src/index";
import { renderInvoicePdf } from "../src/pdf";
import { cedisInWords } from "../src/words";

// Made-up company details. Real ones live only in the server database.
const issuer: Settings = {
  legalName: "EXAMPLE TECHNOLOGIES LTD",
  address: "1 Sample Road, Accra, Ghana",
  tin: "X0000000001",
  email: "accounts@example.com",
  phone: "+233200000001\n+233200000002",
  bankName: "Sample Bank",
  bankAccountName: "EXAMPLE TECHNOLOGIES LTD",
  bankAccountNumber: "9990001112223",
  bankBranch: "Main Branch",
  momoNetwork: "MTN",
  momoNumber: "0200000003",
  momoName: "SAMPLE PERSON",
  paymentTermsDays: 14,
  vatRegistered: false,
  onlineVatPayments: false,
};

function invoice(overrides: Partial<Invoice> = {}, vat = false, withholding = false): Invoice {
  const lines = [
    { id: "line-0001", catalogueId: null, description: "Digital Foundation, Growth — One-time build price", quantity: "1", unitPrice: "5500.00", unit: "each", group: "core" as const, includes: ["A website of up to 10 pages, plus a blog"] },
    { id: "line-0002", catalogueId: null, description: "Monthly care", quantity: "2.5", unitPrice: "275.00", unit: "month", group: "retainer" as const },
  ];
  const priced = quote(lines, "10", withholding, vat, "1000");
  return {
    id: "00000000-0000-4000-8000-000000000001",
    company: "gileara",
    number: "GIL-2026-007",
    status: "issued",
    client: { name: "Ada Retail", address: "Osu, Accra", tin: "C001", email: "ada@example.com", phone: "+233200000009" },
    lines: priced.lines,
    discountRate: "10.00",
    withholdingAgent: withholding,
    supplyDate: "2026-11-12",
    supplyTime: "09:00",
    dueDate: "2026-11-26",
    paymentTermsDays: 14,
    notes: "Thank you.",
    amountReceived: "1000.00",
    issuedOn: "2026-11-27",
    paidOn: null,
    voidedOn: null,
    issuer: { ...issuer, vatRegistered: vat },
    totals: priced.totals,
    createdAt: "2026-11-27T10:00:00Z",
    updatedAt: "2026-11-27T10:00:00Z",
    ...overrides,
  };
}

async function textOf(bytes: Uint8Array): Promise<string[]> {
  const pdf = await getDocument({ data: bytes.slice(), useSystemFonts: false, disableFontFace: true }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    pages.push(content.items.map((it) => ("str" in it ? it.str : "")).join(" "));
  }
  return pages;
}

describe("invoice PDF", () => {
  it("prints the number, client, lines, totals and how to pay", async () => {
    const inv = invoice();
    const bytes = await renderInvoicePdf(inv);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    const pages = await textOf(bytes);
    const first = pages[0];
    const compact = first.replace(/\s+/g, "");
    expect(first).toContain("GIL-2026-007");
    expect(first).toContain("Issued");
    expect(first).toContain("Ada Retail");
    expect(first).toContain("EXAMPLE TECHNOLOGIES LTD");
    expect(compact).toContain(inv.totals!.taxable.replace(/\B(?=(\d{3})+(?!\d))/g, ","));
    expect(first).toContain("Price after discount");
    expect(first).toContain("Balance due");
    expect(first).toContain("How to pay");
    expect(compact).toContain("9990001112223");
    expect(first).toContain("Sample Bank");
    expect(first).toContain("Mobile money");
    expect(first).toContain("020 000 0003");
    expect(first).toContain("+233 200 000 001");
    expect(first).toContain("not registered for VAT");
    expect(first).not.toContain("NHIL 2.5%");
    expect(first).toContain("Page 1 of 2");
    // The amount payable, in words.
    expect(first.replace(/\s+/g, " ")).toContain(`Amount in words: ${cedisInWords(inv.totals!.gross)}`);
  });

  it("puts What you're paying for on its own page", async () => {
    const pages = await textOf(await renderInvoicePdf(invoice()));
    expect(pages.length).toBe(2);
    expect(pages[0]).not.toContain("What you're paying for");
    expect(pages[1]).toContain("What you're paying for");
    expect(pages[1]).toContain("plus a blog");
    expect(pages[1]).toContain("Monthly retainer");
  });

  it("shows the three levy lines once registered, and the withholding split", async () => {
    const inv = invoice({}, true, true);
    const pages = await textOf(await renderInvoicePdf(inv));
    const first = pages[0];
    expect(first).toContain("Tax invoice");
    expect(first).toContain("NHIL 2.5%");
    expect(first).toContain("GETFund levy 2.5%");
    expect(first).toContain("VAT 15%");
    expect(pages.join(" ")).toContain("not a GRA certified E-VAT invoice");
    expect(first).toContain("Remit to the GRA");
    expect(first).toContain("Pay Example");
  });

  it("marks a draft and a void", async () => {
    const draft = await textOf(await renderInvoicePdf(invoice({ number: null, status: "draft", issuedOn: null })));
    expect(draft[0]).toContain("Draft");
    expect(draft[0]).toContain("Not yet issued");
    const voided = await textOf(await renderInvoicePdf(invoice({ status: "void" })));
    expect(voided[0]).toContain("VOID.");
  });

  it("survives many lines across pages", async () => {
    const base = invoice();
    const lines = Array.from({ length: 40 }, (_, i) => ({
      id: `line-${String(i + 1).padStart(4, "0")}`,
      catalogueId: null,
      description: `Line ${i + 1} with a fairly long description that wraps onto a second line in the table`,
      quantity: "1",
      unitPrice: "10.00",
      unit: "each",
    }));
    const priced = quote(lines, "0", false, false);
    const pages = await textOf(await renderInvoicePdf({ ...base, lines: priced.lines, totals: priced.totals }));
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.join(" ")).toContain("Line 40 with");
    expect(pages[1]).toContain("Description");
  });

  it("supports quotation/receipt titles, reference metadata, paid banner, and framed QR code", async () => {
    const paidInv = invoice({ status: "paid", paidOn: "2026-11-30" });
    const withoutQr = await renderInvoicePdf(paidInv, {
      documentTitle: "RECEIPT",
      reference: "PO-2026-441",
      primary: "0F2942",
      accent: "00A896",
    });
    const withQr = await renderInvoicePdf(paidInv, {
      documentTitle: "RECEIPT",
      reference: "PO-2026-441",
      primary: "0F2942",
      accent: "00A896",
      qrText: "https://centra.example/verify/GIL-2026-007",
    });
    const pages = await textOf(withQr);
    expect(pages[0]).toContain("RECEIPT");
    expect(pages[0]).toContain("PO-2026-441");
    expect(pages[0]).toContain("Paid on 30 November 2026.");
    expect(withQr.length).toBeGreaterThan(withoutQr.length + 200);
  });
});

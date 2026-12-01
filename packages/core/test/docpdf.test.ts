import { describe, expect, it } from "vitest";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { renderDocPdf } from "../src/docpdf";

async function textOf(bytes: Uint8Array): Promise<string[]> {
  const pdf = await getDocument({ data: bytes.slice(), useSystemFonts: false, disableFontFace: true }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const content = await (await pdf.getPage(i)).getTextContent();
    pages.push(content.items.map((it) => ("str" in it ? it.str : "")).join(" "));
  }
  return pages;
}

describe("document PDF", () => {
  it("prints the company, title, facts, tables with totals, notes and page numbers", async () => {
    const bytes = await renderDocPdf({
      company: { legalName: "EXAMPLE CO LTD", tin: "X0000000001", address: "1 Sample Road, Accra" },
      title: "Withholding tax certificate",
      subtitle: "Tax withheld at source — keep for your records",
      facts: [["Supplier", "Print Shop"], ["Supplier TIN", "X0000000002"], ["Payment date", "2026-12-01"]],
      tables: [{ headers: ["Description", "Gross (GHS)", "Withheld (GHS)"], align: ["l", "r", "r"], rows: [["Flyers ₵", "400.00", "30.00"]], footer: [["Total", "400.00", "30.00"]] }],
      notes: ["Pay to the GRA by the 15th of the following month."],
      signatures: ["Authorised signatory"],
      footer: "Centra",
    });
    const [page] = await textOf(bytes);
    for (const s of ["EXAMPLE CO LTD", "TIN X0000000001", "Withholding tax certificate", "Print Shop", "Flyers GHS", "400.00", "30.00", "15th", "Authorised signatory", "Page 1 of 1"]) expect(page).toContain(s);
  });

  it("runs onto more pages when a table is long", async () => {
    const rows = Array.from({ length: 120 }, (_, i) => [`Line ${i + 1}`, "1.00"]);
    const pages = await textOf(await renderDocPdf({ company: { legalName: "X" }, title: "Long", tables: [{ headers: ["Item", "GHS"], rows }] }));
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.at(-1)).toContain(`Page ${pages.length} of ${pages.length}`);
  });
});

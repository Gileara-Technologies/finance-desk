// Golden cases carried over from the Python invoice desk (tests/test_invoice.py).
import { describe, expect, it } from "vitest";
import { InvoiceError, quote, parseLines, ghs, formatQty } from "../src/index";

function lines(...rows: [string, string, string][]) {
  return rows.map(([description, quantity, unitPrice], i) => ({
    id: `line-${String(i + 1).padStart(4, "0")}`,
    catalogueId: null,
    description,
    quantity,
    unitPrice,
    unit: "each",
  }));
}

describe("quote", () => {
  it("GRA worked example: 1000 -> 1200 with the three levies", () => {
    const t = quote(lines(["Services", "1", "1000"]), "0", false).totals;
    expect(t.taxable).toBe("1000.00");
    expect(t.nhil).toBe("25.00");
    expect(t.getfund).toBe("25.00");
    expect(t.vat).toBe("150.00");
    expect(t.totalTax).toBe("200.00");
    expect(t.gross).toBe("1200.00");
    expect(t.withholdingTax).toBe("0.00");
  });

  it("each levy rounds on its own: 275 -> 330.01", () => {
    const t = quote(lines(["Retainer", "1", "275"]), "0", false).totals;
    expect(t.nhil).toBe("6.88");
    expect(t.getfund).toBe("6.88");
    expect(t.vat).toBe("41.25");
    expect(t.totalTax).toBe("55.01");
    expect(t.gross).toBe("330.01");
  });

  it("VAT off: 275 stays 275.00", () => {
    const t = quote(lines(["Retainer", "1", "275"]), "0", false, false).totals;
    expect(t.gross).toBe("275.00");
    expect(t.nhil).toBe("0.00");
    expect(t.vatRegistered).toBe(false);
  });

  it("discount is taken before tax", () => {
    const t = quote(lines(["Build", "1", "1000"]), "10", false).totals;
    expect(t.discount).toBe("100.00");
    expect(t.taxable).toBe("900.00");
    expect(t.vat).toBe("135.00");
    expect(t.gross).toBe("1080.00");
  });

  it("withholding does not reduce the invoice", () => {
    const t = quote(lines(["Services", "1", "1000"]), "0", true).totals;
    expect(t.gross).toBe("1200.00");
    expect(t.withholdingTax).toBe("75.00");
    expect(t.payToGileara).toBe("1125.00");
    expect(t.remitToGra).toBe("75.00");
  });

  it("an incomplete line is left out", () => {
    const priced = quote(
      [...lines(["Done", "1", "100"]), { id: "line-pending", catalogueId: null, description: "Still typing", quantity: "", unitPrice: "", unit: "each" }],
      "0",
      false,
    );
    expect(priced.pending).toBe(true);
    expect(priced.totals.subtotal).toBe("100.00");
    expect(priced.lines.length).toBe(1);
  });

  it("a negative price is rejected", () => {
    expect(() => quote(lines(["Bad", "1", "-5"]), "0", false)).toThrow(InvoiceError);
  });

  it("fractional quantities and half-up rounding", () => {
    const t = quote(lines(["Hours", "2.5", "33.33"]), "0", false, false).totals;
    // 2.5 * 33.33 = 83.325 -> 83.33 half-up
    expect(t.subtotal).toBe("83.33");
    expect(() => quote(lines(["Hours", "1.00001", "1"]), "0", false)).toThrow(/4 decimal places/);
  });

  it("amount received and balance due", () => {
    const t = quote(lines(["Build", "1", "1000"]), "0", false, false, "400").totals;
    expect(t.amountReceived).toBe("400.00");
    expect(t.balanceDue).toBe("600.00");
    expect(() => quote(lines(["Build", "1", "1000"]), "0", false, false, "1001")).toThrow(InvoiceError);
  });

  it("discount out of range is rejected", () => {
    expect(() => quote(lines(["Build", "1", "1000"]), "101", false)).toThrow(/between 0 and 100/);
  });
});

describe("helpers", () => {
  it("formats GHS with thousands separators", () => {
    expect(ghs("1234567.50")).toBe("1,234,567.50");
    expect(ghs("0.05")).toBe("0.05");
  });
  it("formats quantities without trailing zeros", () => {
    expect(formatQty("2.5000")).toBe("2.5");
    expect(formatQty("3")).toBe("3");
  });
  it("drops placeholder lines and keeps includes and group", () => {
    const parsed = parseLines([
      { id: "line-0001", description: "", quantity: "1", unitPrice: "" },
      { id: "line-0002", description: "Growth build", quantity: "1", unitPrice: "5,500", group: "CORE", includes: ["Ten pages", 5] },
    ]);
    expect(parsed.length).toBe(1);
    expect(parsed[0].unitPrice).toBe("5500.00");
    expect(parsed[0].group).toBe("core");
    expect(parsed[0].includes).toEqual(["Ten pages"]);
  });
});

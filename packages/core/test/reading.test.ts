import { describe, expect, it } from "vitest";
import { cleanReading, readAmount } from "../src/reading";

describe("reading a receipt", () => {
  it("cuts the model's answer down to checked fields, even wrapped in words", () => {
    const r = cleanReading('Here it is: ```json\n{"supplier":"Melcom Ltd","tin":"p-ab 12","date":"12/11/2026","number":"R-88","currency":"GHC","total":"GH₵ 1,234.50","vat":"190.00","lines":[{"description":"Printer paper","qty":"2","unitPrice":"300"},{"description":"Toner","quantity":1,"price":"634.50"},{"description":"","unitPrice":"5"}]}\n```');
    expect(r).toMatchObject({ supplier: "Melcom Ltd", tin: "PAB12", date: "2026-11-12", number: "R-88", currency: "GHS", total: "1234.50", vat: "190.00" });
    expect(r.lines).toEqual([
      { description: "Printer paper", qty: "2", unitPrice: "300.00" },
      { description: "Toner", qty: "1", unitPrice: "634.50" },
    ]);
  });

  it("keeps foreign currencies and refuses what is not a number or a date", () => {
    const r = cleanReading({ supplier: "Cloud Host", currency: "usd", total: "about forty", date: "yesterday", lines: [{ description: "Hosting", qty: "-1", unitPrice: "$40" }] });
    expect(r).toMatchObject({ currency: "USD", total: "", date: "", vat: "0.00" });
    expect(r.lines).toEqual([{ description: "Hosting", qty: "1", unitPrice: "40.00" }]);
    expect(cleanReading("no json here")).toMatchObject({ supplier: "", lines: [] });
    expect(readAmount("-5")).toBe("");
  });
});

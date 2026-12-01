import { describe, expect, it } from "vitest";
import { guessMapping, parseCsv, readStatement, statementDate } from "../src/payables";

describe("bank statements", () => {
  it("reads quoted CSV with commas, doubled quotes, line breaks and a BOM", () => {
    const rows = parseCsv('﻿Date,Description,Amount\r\n01/12/2026,"Transfer, ""ACME""\nLtd",1000\r\n');
    expect(rows).toEqual([["Date", "Description", "Amount"], ["01/12/2026", 'Transfer, "ACME"\nLtd', "1000"]]);
  });

  it("guesses debit and credit columns and the header row, skipping a title above it", () => {
    const rows = parseCsv("Sample Bank statement\nTrans Date,Value Date,Narration,Reference,Debit,Credit,Balance\n02/12/2026,02/12/2026,POS Shell,R1,150.00,,850.00\n03/12/2026,03/12/2026,Inward transfer,R2,,\"2,000.00\",2850.00\n");
    const m = guessMapping(rows);
    expect(m).toMatchObject({ date: 0, description: 2, reference: 3, debit: 4, credit: 5, skip: 2, dateFormat: "dmy" });
    const { lines, skipped } = readStatement(rows, m);
    expect(skipped).toBe(0);
    expect(lines).toEqual([
      { date: "2026-12-02", description: "POS Shell", reference: "R1", amount: "-150.00" },
      { date: "2026-12-03", description: "Inward transfer", reference: "R2", amount: "2000.00" },
    ]);
  });

  it("reads a signed amount column, brackets and DR as money out, and leaves out balances and totals", () => {
    const rows = parseCsv("Date,Details,Amount\n2026-12-01,Opening balance,500\n2026-12-02,MoMo cash out,(45.50)\n2026-12-03,Charges,12.00 DR\n2026-12-04,From client,GHS 300.00\n,Total,254.50\n");
    const m = guessMapping(rows);
    expect(m.dateFormat).toBe("ymd");
    const { lines, skipped } = readStatement(rows, m);
    expect(lines.map((l) => l.amount)).toEqual(["-45.50", "-12.00", "300.00"]);
    expect(skipped).toBe(2);
  });

  it("checks dates are real, in each format", () => {
    expect(statementDate("31/12/2026", "dmy")).toBe("2026-12-31");
    expect(statementDate("12/31/2026", "mdy")).toBe("2026-12-31");
    expect(statementDate("31-Dec-26", "dmy")).toBe("2026-12-31");
    expect(statementDate("31/02/2026", "dmy")).toBeNull();
    expect(statementDate("not a date", "dmy")).toBeNull();
  });
});

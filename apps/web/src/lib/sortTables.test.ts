import { describe, expect, it } from "vitest";
import { compareCells, sortValue } from "./sortTables";

describe("sorting a table by what is on screen", () => {
  it("reads figures and dates as numbers", () => {
    expect(sortValue("GHS 30,000.00")).toBe(30000);
    expect(sortValue("(12.50)")).toBe(-12.5);
    expect(sortValue("2 Sept 2026")).toBeLessThan(sortValue("14 Dec 2026") as number);
  });

  it("keeps blanks at the foot in both directions", () => {
    expect(compareCells("—", "4", 1)).toBeGreaterThan(0);
    expect(compareCells("—", "4", -1)).toBeGreaterThan(0);
    expect(compareCells("9", "40", 1)).toBeLessThan(0);
    expect(compareCells("9", "40", -1)).toBeGreaterThan(0);
  });
});

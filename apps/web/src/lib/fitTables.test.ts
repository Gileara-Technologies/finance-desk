import { describe, expect, it } from "vitest";
import { cellText, dropOrder } from "./fitTables";

describe("fitting a table into its box", () => {
  it("drops ordinary columns from the right first, keeping the title and locked columns", () => {
    const heads = ["Item", "Warehouse", "Qty", "Cost", "Date", ""];
    expect(dropOrder(heads, 0, new Set([5]))).toEqual([4, 3, 1, 2]);
  });

  it("reads a cell without what was folded into it", () => {
    const td = document.createElement("td");
    td.innerHTML = '<p>Paper</p><span class="cx-more">Date 2 Jan</span>';
    expect(cellText(td)).toBe("Paper");
  });
});

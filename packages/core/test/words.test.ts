import { describe, expect, it } from "vitest";
import { cedisInWords, numberInWords } from "../src/words";

describe("amounts in words", () => {
  it("writes cedis and pesewas the way cheques do", () => {
    expect(cedisInWords("0.50")).toBe("Zero Ghana cedis and fifty pesewas");
    expect(cedisInWords("1")).toBe("One Ghana cedi only");
    expect(cedisInWords("21.01")).toBe("Twenty-one Ghana cedis and one pesewa");
    expect(cedisInWords("101")).toBe("One hundred and one Ghana cedis only");
    expect(cedisInWords("1005")).toBe("One thousand and five Ghana cedis only");
    expect(cedisInWords("12,345.67")).toBe("Twelve thousand, three hundred and forty-five Ghana cedis and sixty-seven pesewas");
    expect(cedisInWords("1000000")).toBe("One million Ghana cedis only");
    expect(cedisInWords("2500000.10")).toBe("Two million, five hundred thousand Ghana cedis and ten pesewas");
  });
  it("refuses what is not an amount", () => {
    expect(cedisInWords("abc")).toBe("");
    expect(cedisInWords("-5")).toBe("");
    expect(numberInWords(0)).toBe("zero");
  });
});

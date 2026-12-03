import { describe, expect, it } from "vitest";
import { greeting } from "./session";

describe("greeting", () => {
  it("says the part of the day and the first name", () => {
    expect(greeting("Ama Mensah", new Date(2026, 11, 3, 9))).toBe("Good morning, Ama");
    expect(greeting("", new Date(2026, 11, 3, 14))).toBe("Good afternoon");
    expect(greeting("Kofi", new Date(2026, 11, 3, 19))).toBe("Good evening, Kofi");
  });
});

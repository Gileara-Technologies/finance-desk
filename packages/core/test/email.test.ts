import { describe, expect, it } from "vitest";
import { isApprovedFormat, normaliseEmail } from "../src/invoice";

describe("email validation and normalisation", () => {
  it("accepts valid email addresses across any domain", () => {
    expect(isApprovedFormat("ada@fortitier.com")).toBe(true);
    expect(isApprovedFormat("kofi@afhglobal.org")).toBe(true);
    expect(isApprovedFormat("ama@gileara.org")).toBe(true);
    expect(isApprovedFormat("ama.mensah@outlook.com")).toBe(true);
    expect(isApprovedFormat("yaw+finance@yahoo.com")).toBe(true);
    expect(isApprovedFormat("amos.gileara@gmail.com")).toBe(true);
    expect(isApprovedFormat("  Ada@Fortitier.COM  ")).toBe(true);
  });

  it("rejects malformed email addresses", () => {
    expect(isApprovedFormat("")).toBe(false);
    expect(isApprovedFormat("not-an-email")).toBe(false);
    expect(isApprovedFormat("ada@localhost")).toBe(false);
    expect(isApprovedFormat("ada@domain.c")).toBe(false);
    expect(isApprovedFormat("ada mensah@fortitier.com")).toBe(false);
    expect(isApprovedFormat("@fortitier.com")).toBe(false);
  });

  it("normalises Gmail dots/plus-tags while preserving other domains", () => {
    expect(normaliseEmail("Amos.Gileara+test@googlemail.com")).toBe("amosgileara@gmail.com");
    expect(normaliseEmail("Ada.Mensah@Fortitier.com")).toBe("ada.mensah@fortitier.com");
  });
});

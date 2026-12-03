import { describe, expect, it } from "vitest";
import { MarkRead, Me, Notifications } from "../src/index";

describe("contracts", () => {
  it("accepts the profile answer and keeps fields it does not name", () => {
    const me = Me.parse({ email: "a@b.c", name: "A", title: "T", photoAt: null, onboarded: true, units: [{ id: "g", parentId: null, kind: "holding", name: "G", prefix: "GT", role: "admin", path: ["G"], modules: { finance: true, hr: false, procurement: true } }], vault: { open: false } });
    expect(me.units[0].modules?.hr).toBe(false);
    expect((me as Record<string, unknown>).vault).toEqual({ open: false });
  });
  it("refuses a unit with an unknown role", () => {
    expect(() => Me.parse({ email: "a", name: "", title: "", photoAt: null, onboarded: false, units: [{ id: "g", parentId: null, kind: "holding", name: "G", prefix: "GT", role: "owner", path: [] }] })).toThrow();
  });
  it("limits how many notices are marked at once", () => {
    expect(MarkRead.safeParse({ ids: Array.from({ length: 101 }, (_, i) => String(i)) }).success).toBe(false);
    expect(MarkRead.parse({})).toEqual({});
    expect(Notifications.parse({ unread: 0, notifications: [] }).unread).toBe(0);
  });
});

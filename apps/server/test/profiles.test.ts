// 0.15 quality of life: profile photos and first-time setup, sharper unit logos, requests with more
// than the form's four lines (a schedule page on the PDF), and who keeps petty cash.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
const unit = "gileara-marketing";
const fin = "group.finance@gmail.com";
const boss = "boss.afh@gmail.com";
const staff = "mark.staff@gmail.com";
const approver = "mark.approver@gmail.com";
const DOT = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

async function call(method: string, path: string, opts: { as?: string; unit?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.as) headers.Authorization = `Bearer ${tokens[opts.as]}`;
  if (opts.unit) headers["X-Unit"] = opts.unit;
  const res = await mf.dispatchFetch(`http://localhost${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const buf = new Uint8Array(await res.arrayBuffer());
  const type = res.headers.get("Content-Type") || "";
  return { status: res.status, data: type.includes("json") ? JSON.parse(new TextDecoder().decode(buf)) : buf, headers: res.headers };
}

async function person(email: string, entity: string, role: string) {
  const norm = email.replace(/\./g, "").replace("@gmailcom", "@gmail.com");
  await db.prepare("INSERT INTO users (email_norm, email, created_at) VALUES (?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm, email).run();
  await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?)").bind(norm, entity, role).run();
  const res = await mf.dispatchFetch("http://localhost/auth/dev", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
  tokens[email] = ((await res.json()) as any).token;
}

/** A real PNG of a given size, as base64. */
async function pngBase64(bytesWanted: number): Promise<string> {
  // An 8-byte PNG signature then filler: the server checks the signature and the size, not pixels.
  const bytes = new Uint8Array(bytesWanted);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (let i = 8; i < bytes.length; i++) bytes[i] = i % 251;
  return Buffer.from(bytes).toString("base64");
}

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-profiles-${Date.now()}` },
    r2Buckets: ["FILES"],
    bindings: { DEV_AUTH: "1" },
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8").split(/;\s*$/m).map((s) => s.replace(/--.*$/gm, "").trim()).filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }
  await person(fin, "afh", "finance");
  await person(boss, "afh", "admin");
  await person(staff, unit, "staff");
  await person(approver, unit, "approver");
}, 90_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("profile and first-time setup", () => {
  it("is not set up until there is a name, a job title and a photo", async () => {
    let me = (await call("GET", "/api/me", { as: staff })).data;
    expect(me.onboarded).toBe(false);
    expect(me.photoAt).toBeNull();
    const early = await call("POST", "/api/me/onboarded", { as: staff, body: {} });
    expect(early.status).toBe(400);
    await call("PUT", "/api/me", { as: staff, body: { name: "Mark Staff", title: "Accounts officer" } });
    const noPhoto = await call("POST", "/api/me/onboarded", { as: staff, body: {} });
    expect(noPhoto.data.error).toMatch(/photo/);
  });

  it("takes a photo, refuses a fake or oversized one, and serves it to colleagues", async () => {
    const fake = await call("PUT", "/api/me/photo", { as: staff, body: { contentType: "image/png", data: Buffer.from("not an image at all").toString("base64") } });
    expect(fake.status).toBe(400);
    const huge = await call("PUT", "/api/me/photo", { as: staff, body: { contentType: "image/png", data: await pngBase64(320_000) } });
    expect(huge.data.error).toMatch(/too large/);
    const ok = await call("PUT", "/api/me/photo", { as: staff, body: { contentType: "image/png", data: await pngBase64(4_000) } });
    expect(ok.status).toBe(200);
    expect(ok.data.photoAt).toBeTruthy();
    const seen = await call("GET", `/api/people/photo?email=${encodeURIComponent(staff)}`, { as: fin });
    expect(seen.status).toBe(200);
    expect(seen.headers.get("Content-Type")).toBe("image/png");
    expect((seen.data as Uint8Array).length).toBe(4_000);
    const none = await call("GET", `/api/people/photo?email=${encodeURIComponent(boss)}`, { as: fin });
    expect(none.status).toBe(404);
  });

  it("finishes setup once everything is there, and stays finished", async () => {
    const done = await call("POST", "/api/me/onboarded", { as: staff, body: {} });
    expect(done.status).toBe(200);
    expect(done.data.onboarded).toBe(true);
    expect((await call("GET", "/api/me", { as: staff })).data.onboarded).toBe(true);
  });
});

describe("unit logos", () => {
  it("accepts a logo up to about 1 MB for sharp printing, but not more", async () => {
    const big = await call("PUT", `/api/units/${unit}/assets/logo`, { as: boss, body: { contentType: "image/png", data: await pngBase64(600_000) } });
    expect(big.status).toBe(200);
    const back = await call("GET", `/api/units/${unit}/assets/logo`, { as: staff });
    expect((back.data as Uint8Array).length).toBe(600_000);
    const tooBig = await call("PUT", `/api/units/${unit}/assets/logo`, { as: boss, body: { contentType: "image/png", data: await pngBase64(1_200_000) } });
    expect(tooBig.data.error).toMatch(/too large/);
    const notAdmin = await call("PUT", `/api/units/${unit}/assets/logo`, { as: staff, body: { contentType: "image/png", data: await pngBase64(1_000) } });
    expect(notAdmin.status).toBe(403);
  });
});

describe("requests with more lines than the form", () => {
  it("saves nine lines through the server (the PDF schedule is tested in core)", async () => {
    const made = (await call("POST", "/api/expenses", { as: staff, unit })).data;
    const items = Array.from({ length: 9 }, (_, i) => ({ description: `Line ${i + 1}`, qty: "1", unit: "100" }));
    const saved = (await call("PUT", `/api/expenses/${made.id}`, { as: staff, unit, body: { items } })).data;
    expect(saved.items).toHaveLength(9);
    expect(saved.totals.requested).toBe("900.00");
    const again = (await call("GET", `/api/expenses/${made.id}`, { as: staff, unit })).data;
    expect(again.items[8].description).toBe("Line 9");
  });
});

describe("petty cash custodians", () => {
  it("tells the app when someone keeps a box, so their menu shows Petty cash", async () => {
    expect((await call("GET", "/api/me", { as: staff })).data.pettyCustodian).toBe(false);
    const box = await call("POST", "/api/petty", { as: fin, unit, body: { name: "Front office", custodian: staff, float: "500" } });
    expect(box.status).toBe(201);
    expect((await call("GET", "/api/me", { as: staff })).data.pettyCustodian).toBe(true);
  });
});

describe("signed approvals", () => {
  async function submitted() {
    const made = (await call("POST", "/api/expenses", { as: staff, unit })).data;
    await call("PUT", `/api/expenses/${made.id}`, { as: staff, unit, body: { types: ["operational"], department: "Marketing", requester: "Mark, Lead", payee: "Print Shop", dateRequired: "2026-12-20", reason: "Flyers", documents: "pending", items: [{ description: "Flyers", qty: "1", unit: "200" }] } });
    const sent = await call("POST", `/api/expenses/${made.id}/submit`, { as: staff, unit });
    expect(sent.data.error ?? "").toBe("");
    return made.id as string;
  }

  it("refuses an approval with no signature, and a fake one", async () => {
    const id = await submitted();
    const none = await call("POST", `/api/expenses/${id}/act`, { as: approver, unit, body: { action: "endorse", decision: "Ok" } });
    expect(none.status).toBe(400);
    expect(none.data.error).toMatch(/Sign to take this step/);
    const fake = await call("POST", `/api/expenses/${id}/act`, { as: approver, unit, body: { action: "endorse", decision: "Ok", signature: "data:image/png;base64,AAAA" } });
    expect(fake.data.error).toMatch(/not a drawn image/);
  });

  it("signs with the signature drawn now, recording it on the step with the signer's name", async () => {
    const id = await submitted();
    await call("PUT", "/api/me", { as: approver, body: { name: "Mark Approver" } });
    const done = await call("POST", `/api/expenses/${id}/act`, { as: approver, unit, body: { action: "endorse", decision: "Ok", signature: DOT } });
    expect(done.status).toBe(200);
    const step = done.data.steps.find((st: any) => st.step === "endorse");
    expect(step.signature).toBe(DOT);
    expect(step.byName).toBe("Mark Approver");
  });

  it("uses the saved signature when none is drawn; sending back needs none", async () => {
    const saved = await call("PUT", "/api/me/signature", { as: approver, body: { signature: DOT } });
    expect(saved.data.signature).toBe(DOT);
    expect((await call("GET", "/api/me", { as: approver })).data.hasSignature).toBe(true);
    expect((await call("GET", "/api/me/signature", { as: approver })).data.signature).toBe(DOT);
    const id = await submitted();
    const done = await call("POST", `/api/expenses/${id}/act`, { as: approver, unit, body: { action: "endorse", decision: "Ok" } });
    expect(done.status).toBe(200);
    expect(done.data.steps.find((st: any) => st.step === "endorse").signature).toBe(DOT);
    const other = await submitted();
    await call("PUT", "/api/me/signature", { as: approver, body: { signature: "" } });
    expect((await call("GET", "/api/me", { as: approver })).data.hasSignature).toBe(false);
    const back = await call("POST", `/api/expenses/${other}/act`, { as: approver, unit, body: { action: "sendBack", decision: "Add the quote" } });
    expect(back.status).toBe(200);
  });
});

describe("search everything", () => {
  it("finds requests by number and payee, people by name, and nothing for one letter", async () => {
    const made = (await call("POST", "/api/expenses", { as: staff, unit })).data;
    await call("PUT", `/api/expenses/${made.id}`, { as: staff, unit, body: { payee: "Zebra Printing Works", reason: "Banners" } });
    const short = await call("GET", "/api/search?q=Z", { as: staff });
    expect(short.data.hits).toHaveLength(0);
    const byPayee = (await call("GET", "/api/search?q=zebra", { as: staff })).data.hits;
    expect(byPayee.some((h: any) => h.type === "expense" && h.id === made.id && h.link.includes(`open=${made.id}`))).toBe(true);
    const people = (await call("GET", "/api/search?q=Mark Staff", { as: fin })).data.hits;
    expect(people.some((h: any) => h.type === "person" && h.id === staff)).toBe(true);
  });

  it("keeps other people's drafts and finance records private", async () => {
    // The staff member's draft is not found by the approver; suppliers need finance.
    const hits = (await call("GET", "/api/search?q=zebra", { as: approver })).data.hits;
    expect(hits.some((h: any) => h.type === "expense")).toBe(false);
    await call("POST", "/api/suppliers", { as: fin, unit, body: { name: "Zebra Supplies Ltd" } });
    const finHits = (await call("GET", "/api/search?q=zebra supplies", { as: fin, unit })).data.hits;
    expect(finHits.some((h: any) => h.type === "supplier")).toBe(true);
    const staffHits = (await call("GET", "/api/search?q=zebra supplies", { as: staff })).data.hits;
    expect(staffHits.some((h: any) => h.type === "supplier")).toBe(false);
  });

  it("treats % and _ as plain characters", async () => {
    const hits = (await call("GET", "/api/search?q=%25%25", { as: fin })).data.hits;
    expect(hits).toHaveLength(0);
  });
});

describe("who has a photo", () => {
  it("lists colleagues with photos, by email, for avatars", async () => {
    const photos = (await call("GET", "/api/people/photos", { as: fin })).data.photos;
    expect(photos[staff]).toBeTruthy();
    expect(photos[fin]).toBeUndefined();
  });
});

describe("notice choices", () => {
  it("sorts notices into kinds", async () => {
    const { categoryOf, cleanNoticePrefs } = await import("../src/notify");
    expect(categoryOf({ kind: "expense", title: "Ama mentioned you on EXP-1" })).toBe("mentions");
    expect(categoryOf({ kind: "invoice", title: "Ama commented on GMK-1" })).toBe("comments");
    expect(categoryOf({ kind: "expense", title: "Reminder: EXP-1 is waiting" })).toBe("reminders");
    expect(categoryOf({ kind: "expense", title: "EXP-1 is waiting for your endorsement" })).toBe("approvals");
    expect(categoryOf({ kind: "request", title: "IRQ-1 needs an invoice" })).toBe("requests");
    expect(categoryOf({ kind: "people", title: "Something" })).toBe("other");
    expect(cleanNoticePrefs('{"mentions":"app","bogus":"app","comments":"nonsense"}')).toMatchObject({ mentions: "app", comments: "email", approvals: "email" });
    expect(cleanNoticePrefs("not json").approvals).toBe("email");
  });

  it("saves a person's choices and returns them with the kinds and when the sign-in ends", async () => {
    const saved = await call("PUT", "/api/me", { as: staff, body: { noticePrefs: { comments: "app", mentions: "email", junk: "app" } } });
    expect(saved.status).toBe(200);
    const me = (await call("GET", "/api/me", { as: staff })).data;
    expect(me.noticePrefs.comments).toBe("app");
    expect(me.noticePrefs.junk).toBeUndefined();
    expect(Object.keys(me.noticeCategories)).toContain("approvals");
    expect(Date.parse(me.sessionEndsAt)).toBeGreaterThan(Date.now());
    // Name and title are untouched by saving only the choices.
    expect(me.name).toBe("Mark Staff");
  });
});

describe("request templates", () => {
  it("saves a request's fields, not its approvals, lists it for its unit, replaces by name, and removes", async () => {
    const tpl = { unitId: unit, name: "Office rent", request: { payee: "Landlord Ltd", reason: "Monthly rent", types: ["operational"], items: [{ description: "Rent", qty: "1", unit: "3000" }], approvals: { dept: { name: "x" } }, number: "EXP-9" } };
    const made = await call("POST", "/api/me/templates", { as: staff, body: tpl });
    expect(made.status).toBe(201);
    const list = (await call("GET", `/api/me/templates?unit=${unit}`, { as: staff })).data.templates;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: "Office rent", payee: "Landlord Ltd", types: ["operational"] });
    expect(list[0].items[0]).toEqual({ description: "Rent", qty: "1", unit: "3000" });
    expect(list[0].approvals).toBeUndefined();
    expect(list[0].number).toBeUndefined();
    const again = await call("POST", "/api/me/templates", { as: staff, body: { ...tpl, request: { ...tpl.request, payee: "New Landlord" } } });
    expect(again.data.replaced).toBe(true);
    expect((await call("GET", `/api/me/templates?unit=${unit}`, { as: staff })).data.templates[0].payee).toBe("New Landlord");
    // Someone else cannot see or remove it.
    expect((await call("GET", `/api/me/templates?unit=${unit}`, { as: approver })).data.templates).toHaveLength(0);
    expect((await call("DELETE", `/api/me/templates/${made.data.id}`, { as: approver })).status).toBe(404);
    expect((await call("DELETE", `/api/me/templates/${made.data.id}`, { as: staff })).status).toBe(200);
  });

  it("needs a name and a unit the person works in", async () => {
    expect((await call("POST", "/api/me/templates", { as: staff, body: { unitId: unit, name: " ", request: {} } })).status).toBe(400);
    expect([403, 404]).toContain((await call("POST", "/api/me/templates", { as: staff, body: { unitId: "afh", name: "X", request: {} } })).status);
  });
});

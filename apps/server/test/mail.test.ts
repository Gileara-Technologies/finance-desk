import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import {
  MAIL_MODULES,
  codeEmail,
  inferMailModule,
  layout,
  normaliseMailLink,
  noticeEmail,
  resolveSender,
  sendMail,
  sendNotice,
  type MailModule,
} from "../src/mail";

const env: Env = {
  DB: undefined as never,
  APP_URL: "https://centra.example.org/",
  MAIL_FROM: "Centra <no-reply@example.org>",
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("per-module sender resolution", () => {
  it("derives module display names from MAIL_FROM when no per-module override is set", () => {
    expect(resolveSender(env, "centra")).toBe("Centra <no-reply@example.org>");
    expect(resolveSender(env, "finance")).toBe("Centra Finance <no-reply@example.org>");
    expect(resolveSender(env, "hr")).toBe("Centra HR <no-reply@example.org>");
    expect(resolveSender(env, "procurement")).toBe("Centra Procurement <no-reply@example.org>");
    expect(resolveSender(env, "inventory")).toBe("Centra Inventory <no-reply@example.org>");
  });

  it("handles bare email addresses in MAIL_FROM", () => {
    const bareEnv: Env = { DB: undefined as never, MAIL_FROM: "no-reply@example.org" };
    expect(resolveSender(bareEnv, "centra")).toBe("Centra <no-reply@example.org>");
    expect(resolveSender(bareEnv, "hr")).toBe("Centra HR <no-reply@example.org>");
  });

  it("uses explicit MAIL_FROM_<MODULE> overrides when configured", () => {
    const customEnv: Env = {
      ...env,
      MAIL_FROM_FINANCE: "Finance Team <finance@example.org>",
      MAIL_FROM_HR: "People Ops <hr@example.org>",
      MAIL_FROM_PROCUREMENT: "Sourcing <procurement@example.org>",
      MAIL_FROM_INVENTORY: "Stores <inventory@example.org>",
    };
    expect(resolveSender(customEnv, "centra")).toBe("Centra <no-reply@example.org>");
    expect(resolveSender(customEnv, "finance")).toBe("Finance Team <finance@example.org>");
    expect(resolveSender(customEnv, "hr")).toBe("People Ops <hr@example.org>");
    expect(resolveSender(customEnv, "procurement")).toBe("Sourcing <procurement@example.org>");
    expect(resolveSender(customEnv, "inventory")).toBe("Stores <inventory@example.org>");
  });

  it("returns undefined when neither override nor MAIL_FROM is configured", () => {
    expect(resolveSender({ DB: undefined as never }, "finance")).toBeUndefined();
  });
});

describe("module branding and layout", () => {
  const modules: MailModule[] = ["centra", "finance", "hr", "procurement", "inventory"];

  for (const mod of modules) {
    it(`renders ${mod} logo, name, subtitle, primary and accent colors without legacy text`, () => {
      const cfg = MAIL_MODULES[mod];
      const html = layout({
        app: "https://centra.example.org",
        module: mod,
        preheader: "Preview",
        heading: "Module check",
        body: `<tr><td>Body</td></tr>`,
        cta: { label: "Open", href: "https://centra.example.org/next/" },
        footnote: "Automated notice.",
      });
      expect(html).toContain(`https://centra.example.org${cfg.logoPath}`);
      expect(html).toContain(cfg.name);
      expect(html).toContain(cfg.subtitle);
      expect(html).toContain(cfg.accent);
      expect(html).toContain(cfg.primary);
      expect(html).toContain("Centra &middot; Unified Business Suite");
      expect(html).not.toContain("HOLDINGS FINANCE");
      expect(html).not.toContain("holdings finance for the AFH group");
      expect(html).not.toContain("dashboard.html");
      expect(html).not.toMatch(/\.html["'\s>]/);
    });
  }
});

describe("emails", () => {
  it("the sign-in code email shows the code in the subject, the text and each digit in the HTML", () => {
    const mail = codeEmail(env, "482915", 10);
    expect(mail.subject).toBe("482915 is your Centra sign-in code");
    expect(mail.text).toMatch(/code is 482915\./);
    expect(mail.text).toMatch(/expires in 10 minutes/);
    for (const digit of "482915") expect(mail.html).toContain(`>${digit}</td>`);
    expect(mail.html).toContain("https://centra.example.org/brand/centra-mark.svg");
    expect(mail.html).toMatch(/Centra staff will never ask you for it/);
    expect(mail.html).not.toContain("HOLDINGS FINANCE");
    expect(mail.html).not.toContain("dashboard.html");
  });

  it("a notice normalises legacy .html links, infers the module, and escapes what it prints", () => {
    const mail = noticeEmail(env, {
      title: "EXP-GMK-2026-004 is waiting for <endorsement>",
      body: "Next step & more",
      link: "expenditure.html",
    });
    expect(mail.subject).toBe("EXP-GMK-2026-004 is waiting for <endorsement>");
    expect(mail.html).toContain('href="https://centra.example.org/next/finance/expenditure"');
    expect(mail.html).toContain("https://centra.example.org/brand/finance-mark.svg");
    expect(mail.html).toContain(MAIL_MODULES.finance.accent);
    expect(mail.html).toContain("&lt;endorsement&gt;");
    expect(mail.html).toContain("Next step &amp; more");
    expect(mail.text).toContain("Open Centra Finance: https://centra.example.org/next/finance/expenditure");
    expect(mail.html).not.toContain("expenditure.html");
    expect(mail.html).not.toContain("HOLDINGS FINANCE");
  });

  it("links fall back to /next/ and infer modules accurately", () => {
    const fallback = noticeEmail({ DB: undefined as never }, { title: "Hello" });
    expect(fallback.html).toContain('href="https://centra.gileara.org/next/"');
    expect(fallback.html).not.toContain("dashboard.html");
    expect(normaliseMailLink("org.html#vault")).toBe("/next/org#vault");
    expect(normaliseMailLink("orders.html?open=1")).toBe("/next/procurement/orders?open=1");

    expect(inferMailModule("/next/hr/leave")).toBe("hr");
    expect(inferMailModule("/hr/documents/abc")).toBe("hr");
    expect(inferMailModule("/next/procurement/rfq")).toBe("procurement");
    expect(inferMailModule("orders.html")).toBe("procurement");
    expect(inferMailModule("/next/inventory/stock")).toBe("inventory");
    expect(inferMailModule("books.html")).toBe("finance");
    expect(inferMailModule("/next/finance/invoices")).toBe("finance");
    expect(inferMailModule("/next/people")).toBe("centra");
    expect(inferMailModule(undefined)).toBe("centra");
  });

  it("sendMail and sendNotice dispatch with the resolved per-module sender", async () => {
    const sentPayloads: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      sentPayloads.push(JSON.parse(String(init?.body || "{}")));
      return new Response(JSON.stringify({ id: "msg_1" }), { status: 200 });
    });

    const mailEnv: Env = {
      ...env,
      RESEND_API_KEY: "re_test",
      RESEND_API_URL: "https://resend.test/emails",
      MAIL_FROM_HR: "Centra People <people@example.org>",
    };

    const ok = await sendMail(mailEnv, "user@example.org", { subject: "S", text: "T", html: "<p>H</p>" }, "procurement");
    expect(ok).toBe(true);
    await sendNotice(mailEnv, "user@example.org", { title: "Leave approved", link: "/next/hr/leave" });

    expect(sentPayloads).toHaveLength(2);
    expect(sentPayloads[0].from).toBe("Centra Procurement <no-reply@example.org>");
    expect(sentPayloads[1].from).toBe("Centra People <people@example.org>");
    expect(String(sentPayloads[1].html)).toContain("/brand/hr-mark.svg");
  });
});

describe("daily digest email", () => {
  it("lists each notice with normalised links, escapes titles, and has no legacy .html links", async () => {
    const { digestEmail } = await import("../src/controls");
    const mail = digestEmail(
      env,
      "Ama Mensah",
      [
        { title: "EXP-GMK-2026-004 is waiting for <your sign-off>", link: "expenditure.html" },
        { title: "INV-1 paid", link: "" },
      ],
      true,
    );
    expect(mail.subject).toBe("2+ things in Centra since yesterday");
    expect(mail.html).toContain("Good morning, Ama.");
    expect(mail.html).toContain("&lt;your sign-off&gt;");
    expect(mail.html).toContain('href="https://centra.example.org/next/finance/expenditure"');
    expect(mail.html).toContain('href="https://centra.example.org/next/"');
    expect(mail.html).not.toContain("dashboard.html");
    expect(mail.html).not.toContain("expenditure.html");
    expect(mail.html).not.toContain("tracker.html");
    expect(mail.html).not.toContain("HOLDINGS FINANCE");
    expect(mail.text).toContain("- and more in Centra");
    expect(mail.text).toContain("Open Centra: https://centra.example.org/next/");
  });
});

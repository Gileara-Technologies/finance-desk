import { describe, expect, it } from "vitest";
import { codeEmail, noticeEmail } from "../src/mail";

const env = { DB: undefined as never, APP_URL: "https://centra.example.org/" };

describe("emails", () => {
  it("the sign-in code email shows the code in the subject, the text and each digit in the HTML", () => {
    const mail = codeEmail(env, "482915", 10);
    expect(mail.subject).toBe("482915 is your Centra sign-in code");
    expect(mail.text).toMatch(/code is 482915\./);
    expect(mail.text).toMatch(/expires in 10 minutes/);
    for (const digit of "482915") expect(mail.html).toContain(`>${digit}</td>`);
    expect(mail.html).toContain("https://centra.example.org/icon.png");
    expect(mail.html).toMatch(/Centra staff will never ask you for it/);
  });

  it("a notice links into the app and escapes what it prints", () => {
    const mail = noticeEmail(env, { title: "EXP-GMK-2026-004 is waiting for <endorsement>", body: "Next step & more", link: "expenditure.html" });
    expect(mail.subject).toBe("EXP-GMK-2026-004 is waiting for <endorsement>");
    expect(mail.html).toContain('href="https://centra.example.org/expenditure.html"');
    expect(mail.html).toContain("&lt;endorsement&gt;");
    expect(mail.html).toContain("Next step &amp; more");
    expect(mail.text).toContain("Open Centra: https://centra.example.org/expenditure.html");
  });

  it("links fall back to the web app's home page", () => {
    expect(noticeEmail({ DB: undefined as never }, { title: "Hello" }).html).toContain('href="https://centra.gileara.org/dashboard.html"');
  });
});

describe("daily digest email", () => {
  it("lists each notice with its link, escapes titles, and says when there are more", async () => {
    const { digestEmail } = await import("../src/controls");
    const mail = digestEmail(env, "Ama Mensah", [{ title: "EXP-GMK-2026-004 is waiting for <your sign-off>", link: "expenditure.html" }, { title: "INV-1 paid", link: "" }], true);
    expect(mail.subject).toBe("2+ things in Centra since yesterday");
    expect(mail.html).toContain("Good morning, Ama.");
    expect(mail.html).toContain("&lt;your sign-off&gt;");
    expect(mail.html).toContain('href="https://centra.example.org/expenditure.html"');
    expect(mail.html).toContain('href="https://centra.example.org/dashboard.html"');
    expect(mail.text).toContain("- and more in Centra");
  });
});

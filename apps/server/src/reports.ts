// Reports by email on a schedule, to people with the finance role on the company:
//   - weekly cash (Monday morning): cash today, the lowest point ahead, and the 13 weeks
//   - monthly profit and loss (the 1st): last month and the year to date
//   - monthly board pack (the 1st): profit and loss, balance sheet, cash forecast, who owes most
// Each comes as a short email with the figures and a PDF. Unlike notices, these carry amounts,
// so they only go to people who could see the same figures in Centra; that is checked again
// every time one is sent, and anyone can turn theirs off from Profile.
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import { renderDocPdf, type DocTable } from "@finance-desk/core/docpdf";
import type { Env } from "./env";
import { cashView } from "./cash";
import { nowIso } from "./http";
import { balanceSheet, entriesFor, profitAndLoss } from "./ledger";
import { appUrl, layout, resolveSender, sendMail } from "./mail";
import { companyUnits } from "./payables";
import { clientBalances } from "./statements";
import { Tree, accessFor, atLeast, effectiveSettings, resolveAsset, type Role } from "./units";

export const REPORTS = {
  cash_weekly: { label: "Weekly cash", when: "Monday mornings" },
  pl_monthly: { label: "Monthly profit and loss", when: "the 1st of each month, for the month before" },
  board_monthly: { label: "Monthly board pack", when: "the 1st of each month, for the month before" },
} as const;
export type ReportKind = keyof typeof REPORTS;

const ghs = (v: string | number) => Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nice = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

function b64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function lastMonth(today: string): { month: string; from: string; to: string } {
  const [y, m] = today.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  const month = d.toISOString().slice(0, 7);
  return { month, from: `${month}-01`, to: new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10) };
}

// ---- Who gets what ----------------------------------------------------------------------

export async function mySubscriptions(env: Env, tree: Tree, access: Map<string, Role>, email: string, unitId: string) {
  const legalId = tree.legalUnit(unitId).id;
  const { results } = await env.DB.prepare("SELECT entity_id, report, last_sent_at FROM report_subscriptions WHERE email_norm = ?").bind(normaliseEmail(email)).all<{ entity_id: string; report: ReportKind; last_sent_at: string | null }>();
  return {
    company: tree.get(legalId).legalName || tree.get(legalId).name,
    allowed: atLeast(access.get(legalId), "finance"),
    reports: (Object.keys(REPORTS) as ReportKind[]).map((k) => {
      const mine = results.find((r) => r.entity_id === legalId && r.report === k);
      return { report: k, label: REPORTS[k].label, when: REPORTS[k].when, on: Boolean(mine), lastSentAt: mine?.last_sent_at || null };
    }),
    elsewhere: results.filter((r) => r.entity_id !== legalId && tree.byId.has(r.entity_id)).map((r) => ({ company: tree.get(r.entity_id).legalName || tree.get(r.entity_id).name, report: r.report, label: REPORTS[r.report]?.label || r.report })),
  };
}

export async function setSubscription(env: Env, tree: Tree, access: Map<string, Role>, email: string, unitId: string, body: Record<string, unknown>) {
  const legalId = tree.legalUnit(unitId).id;
  const report = String(body.report || "") as ReportKind;
  if (!(report in REPORTS)) throw new InvoiceError("Choose a report");
  if (body.on) {
    if (!atLeast(access.get(legalId), "finance")) throw new InvoiceError("Reports by email need the finance role on the company", 403);
    await env.DB.prepare("INSERT INTO report_subscriptions (id, entity_id, email_norm, report, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING").bind(crypto.randomUUID(), legalId, normaliseEmail(email), report, nowIso()).run();
  } else {
    await env.DB.prepare("DELETE FROM report_subscriptions WHERE entity_id = ? AND email_norm = ? AND report = ?").bind(legalId, normaliseEmail(email), report).run();
  }
  return mySubscriptions(env, tree, access, email, unitId);
}

// ---- Building a report ---------------------------------------------------------------------

export async function companyHeader(env: Env, tree: Tree, legalId: string) {
  const s = await effectiveSettings(env, tree, legalId);
  const logo = (await resolveAsset(env, tree, legalId, "logo")) || (await resolveAsset(env, tree, legalId, "icon"));
  const icon = logo && /png|jpe?g/.test(logo.content_type) ? Uint8Array.from(atob(logo.data), (c) => c.charCodeAt(0)) : undefined;
  return { company: { legalName: s.legalName, tin: s.tin, address: s.address, phone: String(s.phone || "").split(/\n/)[0], email: s.email }, icon, name: s.legalName };
}

const statementRows = (title: string, lines: { line: string; amount: string }[], total: string, label: string) => [[title.toUpperCase(), ""], ...lines.map((l) => [`    ${l.line}`, ghs(l.amount)]), [label, ghs(total)]];

export async function buildReport(env: Env, tree: Tree, access: Map<string, Role>, legalId: string, report: ReportKind, today = isoToday()) {
  const head = await companyHeader(env, tree, legalId);
  const { entries, accounts } = await entriesFor(env, tree, legalId, today);
  const tables: DocTable[] = [];
  const lines: [string, string][] = [];
  let title = "";
  let period = "";
  const cashTable = (cash: Awaited<ReturnType<typeof cashView>>): DocTable => ({
    title: "Cash forecast: the next 13 weeks",
    headers: ["Week of", "Clients pay", "Authorised to pay", "Taxes due", "Cash at week end", "If approvals are paid"],
    align: ["l", "r", "r", "r", "r", "r"],
    rows: cash.weeks.map((w) => [nice(w.start), ghs(w.inflow), ghs(w.outflow), ghs(w.tax), ghs(w.closing), ghs(w.closingIfApproved)]),
  });
  if (report === "cash_weekly") {
    const cash = await cashView(env, tree, access, legalId, "company");
    title = "Weekly cash";
    period = `Week of ${nice(cash.weeks[0].start)}`;
    lines.push(["Cash in the books today", `GHS ${ghs(cash.opening)}`], ["Lowest point in 13 weeks (if all requests in approval are paid)", `GHS ${ghs(cash.lowest.amount)}, week of ${nice(cash.lowest.week)}`], ["Owed by clients and already overdue", `GHS ${ghs(cash.overdueIncluded)}`]);
    tables.push({ title: "Cash today", headers: ["Account", "Per statements", "Last statement line"], align: ["l", "r", "l"], rows: cash.position.flatMap((p) => p.accounts.map((a) => [a.name, ghs(a.balance), a.lastOn ? nice(a.lastOn) : "-"])) }, cashTable(cash));
  } else {
    const { month, from, to } = lastMonth(today);
    const pl = profitAndLoss(entries, accounts, from, to);
    const ytd = profitAndLoss(entries, accounts, `${month.slice(0, 4)}-01-01`, to);
    period = monthName(month);
    title = report === "pl_monthly" ? "Profit and loss" : "Board pack";
    const margin = Number(pl.totalIncome) ? `${((Number(pl.profit) / Number(pl.totalIncome)) * 100).toFixed(1)}%` : "-";
    lines.push(["Income", `GHS ${ghs(pl.totalIncome)}`], ["Expenses", `GHS ${ghs(pl.totalExpenses)}`], [Number(pl.profit) >= 0 ? "Profit" : "Loss", `GHS ${ghs(pl.profit)} (${margin})`], ["Profit for the year to date", `GHS ${ghs(ytd.profit)}`]);
    tables.push({
      title: `Profit and loss: ${monthName(month)} and the year to date`,
      headers: ["", monthName(month), "Year to date"],
      align: ["l", "r", "r"],
      widths: [3, 1.3, 1.3],
      rows: [
        ["INCOME", "", ""],
        ...ytd.income.map((l) => [`    ${l.line}`, ghs(pl.income.find((x) => x.line === l.line)?.amount || 0), ghs(l.amount)]),
        ["Total income", ghs(pl.totalIncome), ghs(ytd.totalIncome)],
        ["EXPENSES", "", ""],
        ...ytd.expenses.map((l) => [`    ${l.line}`, ghs(pl.expenses.find((x) => x.line === l.line)?.amount || 0), ghs(l.amount)]),
        ["Total expenses", ghs(pl.totalExpenses), ghs(ytd.totalExpenses)],
      ],
      footer: [[Number(pl.profit) >= 0 ? "Profit" : "Loss", ghs(pl.profit), ghs(ytd.profit)]],
    });
    if (report === "board_monthly") {
      const bs = balanceSheet(entries, accounts, to);
      tables.push({ title: `Balance sheet at ${nice(to)}`, headers: ["", "GHS"], align: ["l", "r"], widths: [4, 1.4], rows: [...statementRows("Assets", bs.assets, bs.totalAssets, "Total assets"), ...statementRows("Liabilities", bs.liabilities, bs.totalLiabilities, "Total liabilities"), ...statementRows("Equity", bs.equity, bs.totalEquity, "Total equity")] });
      const cash = await cashView(env, tree, access, legalId, "company");
      lines.push(["Cash in the books today", `GHS ${ghs(cash.opening)}`], ["Lowest cash ahead", `GHS ${ghs(cash.lowest.amount)}, week of ${nice(cash.lowest.week)}`]);
      tables.push(cashTable(cash));
      const owed = [];
      for (const u of companyUnits(tree, legalId).unitIds) for (const c of (await clientBalances(env, u)).clients) if (Number(c.owed) > 0) owed.push({ ...c, unit: tree.get(u).name });
      owed.sort((a, b) => Number(b.owed) - Number(a.owed));
      if (owed.length) tables.push({ title: "Largest amounts owed by clients", headers: ["Client", "Unit", "Owed", "Overdue"], align: ["l", "l", "r", "r"], widths: [3, 2, 1.2, 1.2], rows: owed.slice(0, 10).map((c) => [c.name, c.unit, ghs(c.owed), ghs(c.overdue)]) });
    }
  }
  const pdf = await renderDocPdf({
    ...head,
    title,
    subtitle: `${head.name} · ${period}`,
    facts: [["Prepared", nice(today)], ["Basis", "Centra's register; unaudited"], ...lines.slice(0, 4)],
    tables,
    notes: ["Figures come from Centra's own records: invoices, payments received, credit notes, paid expenditure requests, tax payments, matched bank lines and journals.", "Sent automatically because you asked for it under Profile in Centra."],
  });
  return { title, period, company: head.name, lines, pdf };
}

function reportEmail(env: Env, r: { title: string; period: string; company: string; lines: [string, string][] }) {
  const app = appUrl(env);
  const rows = r.lines.map(([k, v]) => `<tr><td style="padding:6px 0;border-bottom:1px solid #e3e8ef">${esc(k)}</td><td style="padding:6px 0;border-bottom:1px solid #e3e8ef;text-align:right;font-weight:600">${esc(v)}</td></tr>`).join("");
  const heading = `${r.title}: ${r.period}`;
  const html = layout({
    app,
    module: "finance",
    preheader: `${r.company} · ${r.lines[0]?.join(" ") || heading}`,
    heading,
    body: `<tr><td style="padding:0 0 10px">${esc(r.company)}. The full report is attached as a PDF.</td></tr><tr><td><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">${rows}</table></td></tr>`,
    cta: { label: "Open the books", href: `${app}/next/finance/books` },
    footnote: "You asked for this report. Turn it off under Profile in Centra.",
  });
  const text = [heading, r.company, "", ...r.lines.map(([k, v]) => `${k}: ${v}`), "", "The full report is attached as a PDF.", `Open the books: ${app}/next/finance/books`].join("\n");
  return { subject: `${r.company}: ${heading}`, text, html };
}

/** Send one report to one person now, if they may still see it. */
export async function sendReportTo(env: Env, tree: Tree, legalId: string, email: string, report: ReportKind, today = isoToday()): Promise<boolean> {
  const access = await accessFor(env, tree, email);
  if (!atLeast(access.get(legalId), "finance")) return false;
  const r = await buildReport(env, tree, access, legalId, report, today);
  const file = `${r.title.replace(/\s+/g, "-")}-${r.period.replace(/[^A-Za-z0-9]+/g, "-")}.pdf`;
  return sendMail(env, email, { ...reportEmail(env, r), attachments: [{ filename: file, content: b64(r.pdf) }] }, "finance");
}

/** The morning job: Monday's cash, and the 1st's monthly reports. */
export async function sendScheduledReports(env: Env, today = isoToday()) {
  const day = new Date(`${today}T00:00:00Z`);
  const due: ReportKind[] = [];
  if (day.getUTCDay() === 1) due.push("cash_weekly");
  if (day.getUTCDate() === 1) due.push("pl_monthly", "board_monthly");
  if (!due.length) return { sent: 0 };
  const { results } = await env.DB.prepare(`SELECT s.id, s.entity_id, s.report, s.last_sent_at, u.email FROM report_subscriptions s JOIN users u ON u.email_norm = s.email_norm AND u.active = 1 WHERE s.report IN (${due.map(() => "?").join(",")})`)
    .bind(...due)
    .all<{ id: string; entity_id: string; report: ReportKind; last_sent_at: string | null; email: string }>();
  const tree = await Tree.load(env);
  let sent = 0;
  for (const s of results) {
    if (!tree.byId.has(s.entity_id) || (s.last_sent_at || "").slice(0, 10) === today) continue;
    try {
      if (await sendReportTo(env, tree, s.entity_id, s.email, s.report, today)) {
        sent += 1;
        await env.DB.prepare("UPDATE report_subscriptions SET last_sent_at = ? WHERE id = ?").bind(nowIso(), s.id).run();
      }
    } catch (error) {
      console.error("report failed", s.report, error);
    }
  }
  return { sent };
}

/** "Send me one now", to see what it looks like. */
export async function sendReportNow(env: Env, tree: Tree, access: Map<string, Role>, email: string, unitId: string, report: unknown) {
  const kind = String(report || "") as ReportKind;
  if (!(kind in REPORTS)) throw new InvoiceError("Choose a report");
  const legalId = tree.legalUnit(unitId).id;
  if (!atLeast(access.get(legalId), "finance")) throw new InvoiceError("Reports by email need the finance role on the company", 403);
  if (!env.RESEND_API_KEY || !resolveSender(env, "finance")) throw new InvoiceError("Email is not set up on the server yet", 503);
  const ok = await sendReportTo(env, tree, legalId, email, kind);
  if (!ok) throw new InvoiceError("The email service did not take the message. Try again in a minute.", 502);
  return { sent: true, to: email, report: kind };
}

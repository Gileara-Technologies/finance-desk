// Paying net salaries through Paystack Transfers (docs/PAYROLL-PAYSTACK.md).
//
// - A payout account is where one person is paid: mobile money or a bank account. Saving it makes
//   a Paystack transfer recipient and keeps the code.
// - A pay run freezes one posted month's net pay per person. HR approves, then finance approves, a
//   different person each time. Changing the run or an account in it takes both approvals back.
// - Sending is one batch (up to 100 per call) or one person at a time. Each line follows its own
//   transfer: Paystack's webhook, or a refresh that asks Paystack, marks it paid or failed.
// - A paid line is recorded as a net salaries payment in the books (Dr 2180, Cr 1090) exactly once.
// Test mode: nothing here knows the difference. The key decides it.
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import { resolveWho } from "./approvals";
import type { Env } from "./env";
import { nowIso } from "./http";
import { addJournal } from "./ledger";
import { secretFor } from "./online";
import { companyUnits } from "./payables";
import { recordPayrollPayment } from "./payroll";
import { fromPesewas, toPesewas } from "./receipts";
import type { Tree } from "./units";

const PAYSTACK = "https://api.paystack.co";
const BATCH = 100;
const MOMO = ["MTN", "VOD", "ATL"] as const;

interface RunRow { id: string; entity_id: string; payroll_run_id: string; month: string; status: string; created_by: string; created_at: string; hr_approved_by: string | null; hr_approved_at: string | null; fin_approved_by: string | null; fin_approved_at: string | null; last_mode: string }
interface LineRow { run_id: string; seq: number; staff_id: string; employee: string; amount_pesewas: number; status: string; attempt: number; reference: string; transfer_code: string; reason: string; posted: number; updated_at: string }
interface AccountRow { entity_id: string; staff_id: string; kind: string; provider: string; number: string; account_name: string; recipient_code: string }

const same = (a: string | null | undefined, b: string | null | undefined) => Boolean(a && b && normaliseEmail(a) === normaliseEmail(b));

// ---- Who may do what ----

/** HR officers and HR admins of the company (or above it). */
export async function isHr(env: Env, tree: Tree, unitId: string, email: string): Promise<boolean> {
  const legal = tree.legalUnit(unitId).id;
  for (const who of ["role:hr_officer", "role:hr_admin"]) {
    if ((await resolveWho(env, tree, legal, who, "")).some((e) => same(e, email))) return true;
  }
  return false;
}

// ---- Paystack ----

async function ps(env: Env, secret: string, path: string, init: RequestInit = {}) {
  const res = await fetch(`${env.PAYSTACK_API_URL || PAYSTACK}${path}`, { ...init, headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json", ...(init.headers || {}) } });
  const text = await res.text();
  let body: { status?: boolean; message?: string; data?: unknown } = {};
  try {
    body = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { ok: res.ok && body.status === true, message: String(body.message || `Paystack answered ${res.status}`), data: body.data as any };
}

function keyOrThrow(env: Env, tree: Tree, unitId: string): string {
  const secret = secretFor(env, tree, unitId);
  if (!secret) throw new InvoiceError("Paystack is not set up for this company yet. The owner adds its key first.", 409);
  return secret;
}

/** The company's Paystack balance in pesewas, or null if Paystack would not say. */
async function balanceOf(env: Env, secret: string): Promise<number | null> {
  const r = await ps(env, secret, "/balance").catch(() => null);
  if (!r || !r.ok || !Array.isArray(r.data)) return null;
  const ghs = r.data.find((b: { currency?: string }) => b.currency === "GHS");
  return ghs ? Number(ghs.balance) : null;
}

export async function listBanks(env: Env, tree: Tree, unitId: string) {
  const secret = keyOrThrow(env, tree, unitId);
  const r = await ps(env, secret, "/bank?currency=GHS&type=ghipss&perPage=100");
  if (!r.ok) throw new InvoiceError(`Paystack would not list the banks: ${r.message}`, 502);
  return { banks: (r.data as { name: string; code: string }[]).map((b) => ({ name: b.name, code: b.code })), mobileMoney: [{ name: "MTN MoMo", code: "MTN" }, { name: "Telecel Cash", code: "VOD" }, { name: "AirtelTigo Money", code: "ATL" }] };
}

// ---- Payout accounts ----

const last4 = (n: string) => n.slice(-4);
const publicAccount = (a: AccountRow) => ({ staffId: a.staff_id, kind: a.kind as "momo" | "bank", provider: a.provider, last4: last4(a.number), name: a.account_name, ready: Boolean(a.recipient_code) });

export async function listPayoutAccounts(env: Env, tree: Tree, unitId: string) {
  const { legalId } = companyUnits(tree, unitId);
  const { results } = await env.DB.prepare("SELECT * FROM payout_accounts WHERE entity_id = ? ORDER BY staff_id").bind(legalId).all<AccountRow>();
  return { accounts: results.map(publicAccount) };
}

export async function savePayoutAccount(env: Env, tree: Tree, unitId: string, staffId: string, body: Record<string, unknown>, by: string) {
  const { legalId } = companyUnits(tree, unitId);
  const seen = await env.DB.prepare("SELECT pl.employee FROM payroll_lines pl JOIN payroll_runs pr ON pr.id = pl.run_id WHERE pr.entity_id = ? AND pl.staff_id = ? ORDER BY pr.month DESC LIMIT 1").bind(legalId, staffId).first<{ employee: string }>();
  const name = seen?.employee || String(body.name || "").trim();
  if (!name) throw new InvoiceError("That person is not on any payroll of this company yet", 404);
  const kind = String(body.kind || "");
  const provider = String(body.provider || "").trim();
  const number = String(body.number || "").replace(/[\s-]/g, "");
  if (kind === "momo") {
    if (!(MOMO as readonly string[]).includes(provider)) throw new InvoiceError("Choose MTN, Telecel or AirtelTigo");
    if (!/^0\d{9}$/.test(number)) throw new InvoiceError("A mobile money number is 10 digits, starting with 0");
  } else if (kind === "bank") {
    if (!/^[A-Za-z0-9]{2,20}$/.test(provider)) throw new InvoiceError("Choose the bank");
    if (!/^\d{8,20}$/.test(number)) throw new InvoiceError("A bank account number is 8 to 20 digits");
  } else throw new InvoiceError("Choose mobile money or bank");
  const secret = keyOrThrow(env, tree, unitId);
  const r = await ps(env, secret, "/transferrecipient", { method: "POST", body: JSON.stringify({ type: kind === "momo" ? "mobile_money" : "ghipss", name, account_number: number, bank_code: provider, currency: "GHS" }) });
  if (!r.ok) throw new InvoiceError(`Paystack did not accept that account: ${r.message}`, 422);
  const code = String(r.data?.recipient_code || "");
  const held = String(r.data?.details?.account_name || "");
  await env.DB.prepare("INSERT INTO payout_accounts (entity_id, staff_id, kind, provider, number, account_name, recipient_code, saved_by, saved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (entity_id, staff_id) DO UPDATE SET kind = excluded.kind, provider = excluded.provider, number = excluded.number, account_name = excluded.account_name, recipient_code = excluded.recipient_code, saved_by = excluded.saved_by, saved_at = excluded.saved_at")
    .bind(legalId, staffId, kind, provider, number, held, code, by, nowIso())
    .run();
  // A run that was waiting to be sent no longer matches what was approved.
  await env.DB.prepare("UPDATE pay_runs SET status = 'draft', hr_approved_by = NULL, hr_approved_at = NULL, fin_approved_by = NULL, fin_approved_at = NULL WHERE entity_id = ? AND status IN ('hr_approved', 'approved') AND id IN (SELECT run_id FROM pay_run_lines WHERE staff_id = ?)").bind(legalId, staffId).run();
  return publicAccount({ entity_id: legalId, staff_id: staffId, kind, provider, number, account_name: held, recipient_code: code });
}

// ---- Pay runs ----

async function runRow(env: Env, tree: Tree, unitId: string, id: string): Promise<RunRow> {
  const { legalId } = companyUnits(tree, unitId);
  const run = await env.DB.prepare("SELECT * FROM pay_runs WHERE id = ? AND entity_id = ?").bind(id, legalId).first<RunRow>();
  if (!run) throw new InvoiceError("No such pay run", 404);
  return run;
}

const linesOf = async (env: Env, id: string) => (await env.DB.prepare("SELECT * FROM pay_run_lines WHERE run_id = ? ORDER BY seq").bind(id).all<LineRow>()).results;
const accountsOf = async (env: Env, entity: string) => new Map((await env.DB.prepare("SELECT * FROM payout_accounts WHERE entity_id = ?").bind(entity).all<AccountRow>()).results.map((a) => [a.staff_id, a]));

async function voidApprovals(env: Env, id: string) {
  await env.DB.prepare("UPDATE pay_runs SET status = 'draft', hr_approved_by = NULL, hr_approved_at = NULL, fin_approved_by = NULL, fin_approved_at = NULL WHERE id = ? AND status IN ('hr_approved', 'approved')").bind(id).run();
}

/** Done when every line that is not skipped has been paid. Sending once any line has gone. */
async function settleStatus(env: Env, id: string) {
  const lines = await linesOf(env, id);
  const live = lines.filter((l) => l.status !== "skipped");
  const done = live.length > 0 && live.every((l) => l.status === "paid");
  const going = live.some((l) => ["queued", "sent", "paid"].includes(l.status));
  if (done) await env.DB.prepare("UPDATE pay_runs SET status = 'done' WHERE id = ? AND status IN ('approved', 'sending')").bind(id).run();
  else if (going) await env.DB.prepare("UPDATE pay_runs SET status = 'sending' WHERE id = ? AND status IN ('approved', 'done')").bind(id).run();
  else await env.DB.prepare("UPDATE pay_runs SET status = 'approved' WHERE id = ? AND status = 'sending'").bind(id).run();
}

export async function viewRun(env: Env, tree: Tree, unitId: string, id: string) {
  const run = await runRow(env, tree, unitId, id);
  const lines = await linesOf(env, id);
  const accounts = await accountsOf(env, run.entity_id);
  const payable = lines.filter((l) => !["skipped", "paid"].includes(l.status));
  const need = payable.reduce((s, l) => s + l.amount_pesewas, 0);
  let balance: string | null = null;
  const secret = secretFor(env, tree, run.entity_id);
  if (secret && ["approved", "sending", "hr_approved", "draft"].includes(run.status) && payable.length) {
    const b = await balanceOf(env, secret);
    balance = b === null ? null : fromPesewas(b);
  }
  const total = lines.filter((l) => l.status !== "skipped").reduce((s, l) => s + l.amount_pesewas, 0);
  const missing = lines.filter((l) => l.status === "ready" && !accounts.get(l.staff_id)?.recipient_code).length;
  return {
    id: run.id,
    month: run.month,
    status: run.status as "draft" | "hr_approved" | "approved" | "sending" | "done" | "cancelled",
    createdBy: run.created_by,
    hrApprovedBy: run.hr_approved_by,
    hrApprovedAt: run.hr_approved_at,
    financeApprovedBy: run.fin_approved_by,
    financeApprovedAt: run.fin_approved_at,
    total: fromPesewas(total),
    toSend: fromPesewas(need),
    balance,
    short: balance !== null && toPesewas(balance) < need ? fromPesewas(need - toPesewas(balance)) : null,
    keyReady: Boolean(secret),
    missingAccounts: missing,
    lines: lines.map((l) => ({ seq: l.seq, staffId: l.staff_id, employee: l.employee, amount: fromPesewas(l.amount_pesewas), status: l.status as "ready" | "skipped" | "queued" | "sent" | "paid" | "failed", reason: l.reason, booked: Boolean(l.posted), account: accounts.get(l.staff_id) ? publicAccount(accounts.get(l.staff_id)!) : null })),
  };
}

/** The month's current pay run (or none), and whether one can be made. */
export async function payRunForMonth(env: Env, tree: Tree, unitId: string, month: string) {
  const { legalId } = companyUnits(tree, unitId);
  const run = await env.DB.prepare("SELECT id FROM pay_runs WHERE entity_id = ? AND month = ? AND status <> 'cancelled' ORDER BY created_at DESC LIMIT 1").bind(legalId, month).first<{ id: string }>();
  return { run: run ? await viewRun(env, tree, unitId, run.id) : null };
}

export async function createPayRun(env: Env, tree: Tree, unitId: string, month: string, by: string) {
  const { legalId } = companyUnits(tree, unitId);
  const posted = await env.DB.prepare("SELECT id, imported_by FROM payroll_runs WHERE entity_id = ? AND month = ? AND reversed_journal_id IS NULL ORDER BY created_at DESC LIMIT 1").bind(legalId, month).first<{ id: string; imported_by: string }>();
  if (!posted) throw new InvoiceError("Post that month's payroll to the books first", 409);
  const open = await env.DB.prepare("SELECT 1 FROM pay_runs WHERE entity_id = ? AND month = ? AND status <> 'cancelled'").bind(legalId, month).first();
  if (open) throw new InvoiceError("That month already has a pay run. Cancel it to make a new one.", 409);
  const { results } = await env.DB.prepare("SELECT staff_id, employee, net_pesewas FROM payroll_lines WHERE run_id = ? AND net_pesewas > 0 ORDER BY seq").bind(posted.id).all<{ staff_id: string; employee: string; net_pesewas: number }>();
  if (!results.length) throw new InvoiceError("Nobody has net pay to send that month", 409);
  const owed = results.reduce((s, l) => s + l.net_pesewas, 0);
  const paid = await env.DB.prepare("SELECT COALESCE(SUM(amount_pesewas), 0) AS n FROM statutory_payments WHERE entity_id = ? AND month = ? AND kind = 'net_pay'").bind(legalId, month).first<{ n: number }>();
  if ((paid?.n || 0) > 0) throw new InvoiceError("Net salaries for that month were already recorded by hand. Record the rest by hand too.", 409);
  const id = crypto.randomUUID();
  const at = nowIso();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO pay_runs (id, entity_id, payroll_run_id, month, status, created_by, created_at) VALUES (?, ?, ?, ?, 'draft', ?, ?)").bind(id, legalId, posted.id, month, by, at),
    ...results.map((l, i) => env.DB.prepare("INSERT INTO pay_run_lines (run_id, seq, staff_id, employee, amount_pesewas, status, updated_at) VALUES (?, ?, ?, ?, ?, 'ready', ?)").bind(id, i + 1, l.staff_id, l.employee, l.net_pesewas, at)),
  ]);
  void owed;
  return viewRun(env, tree, unitId, id);
}

export async function skipLine(env: Env, tree: Tree, unitId: string, id: string, seq: number, skip: boolean) {
  const run = await runRow(env, tree, unitId, id);
  if (!["draft", "hr_approved", "approved"].includes(run.status)) throw new InvoiceError("This pay run can no longer be changed", 409);
  const line = (await linesOf(env, id)).find((l) => l.seq === seq);
  if (!line) throw new InvoiceError("No such line", 404);
  if (!["ready", "skipped"].includes(line.status)) throw new InvoiceError("That line has already been sent", 409);
  await env.DB.prepare("UPDATE pay_run_lines SET status = ?, updated_at = ? WHERE run_id = ? AND seq = ?").bind(skip ? "skipped" : "ready", nowIso(), id, seq).run();
  await voidApprovals(env, id);
  return viewRun(env, tree, unitId, id);
}

export async function cancelRun(env: Env, tree: Tree, unitId: string, id: string) {
  const run = await runRow(env, tree, unitId, id);
  if (run.status === "cancelled") return viewRun(env, tree, unitId, id);
  const lines = await linesOf(env, id);
  if (lines.some((l) => ["queued", "sent", "paid"].includes(l.status))) throw new InvoiceError("Money has already gone out on this run, so it cannot be cancelled", 409);
  await env.DB.prepare("UPDATE pay_runs SET status = 'cancelled' WHERE id = ?").bind(id).run();
  return viewRun(env, tree, unitId, id);
}

async function allReady(env: Env, run: RunRow) {
  const lines = (await linesOf(env, run.id)).filter((l) => l.status !== "skipped");
  if (!lines.length) throw new InvoiceError("Every line is skipped, so there is nothing to approve", 409);
  const accounts = await accountsOf(env, run.entity_id);
  const missing = lines.filter((l) => !accounts.get(l.staff_id)?.recipient_code).map((l) => l.employee);
  if (missing.length) throw new InvoiceError(`No payout account for: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ` and ${missing.length - 5} more` : ""}. Add the account or skip them.`, 409);
}

export async function approveHr(env: Env, tree: Tree, unitId: string, id: string, email: string) {
  const run = await runRow(env, tree, unitId, id);
  if (!(await isHr(env, tree, unitId, email))) throw new InvoiceError("Only an HR officer can give the HR approval", 403);
  if (run.status !== "draft") throw new InvoiceError("The HR approval is only for a pay run that is waiting for it", 409);
  await allReady(env, run);
  await env.DB.prepare("UPDATE pay_runs SET status = 'hr_approved', hr_approved_by = ?, hr_approved_at = ? WHERE id = ?").bind(email, nowIso(), id).run();
  return viewRun(env, tree, unitId, id);
}

export async function approveFinance(env: Env, tree: Tree, unitId: string, id: string, email: string) {
  const run = await runRow(env, tree, unitId, id);
  if (run.status !== "hr_approved") throw new InvoiceError("The finance approval comes after the HR approval", 409);
  const posted = await env.DB.prepare("SELECT imported_by FROM payroll_runs WHERE id = ?").bind(run.payroll_run_id).first<{ imported_by: string }>();
  if (same(email, run.hr_approved_by)) throw new InvoiceError("A different person from the HR approver must give the finance approval", 403);
  if (same(email, run.created_by) || same(email, posted?.imported_by)) throw new InvoiceError("The person who posted the payroll or made the pay run cannot also approve it for finance", 403);
  await allReady(env, run);
  await env.DB.prepare("UPDATE pay_runs SET status = 'approved', fin_approved_by = ?, fin_approved_at = ? WHERE id = ?").bind(email, nowIso(), id).run();
  return viewRun(env, tree, unitId, id);
}

// ---- Sending ----

const refOf = (run: RunRow, l: LineRow, attempt: number) => `payrun-${run.id.replace(/-/g, "").slice(0, 12)}-${l.seq}-${attempt}`;
const reasonFor = (l: LineRow, run: RunRow) => `Salary ${new Date(`${run.month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })}`;

/** Record one paid line in the books, once. A failure to post is kept on the line, not lost. */
async function markPaid(env: Env, tree: Tree, run: RunRow, l: LineRow) {
  const flipped = await env.DB.prepare("UPDATE pay_run_lines SET status = 'paid', reason = '', updated_at = ? WHERE run_id = ? AND seq = ? AND status IN ('queued', 'sent', 'failed')").bind(nowIso(), l.run_id, l.seq).run();
  if (!flipped.meta.changes) return;
  try {
    await recordPayrollPayment(env, tree, run.entity_id, { kind: "net_pay", month: run.month, paidOn: isoToday(), amount: fromPesewas(l.amount_pesewas), reference: l.reference }, "Paystack");
    await env.DB.prepare("UPDATE pay_run_lines SET posted = 1 WHERE run_id = ? AND seq = ?").bind(l.run_id, l.seq).run();
  } catch (e) {
    await env.DB.prepare("UPDATE pay_run_lines SET reason = ? WHERE run_id = ? AND seq = ?").bind(`Paid, but not yet in the books: ${(e as Error).message}`.slice(0, 200), l.run_id, l.seq).run();
  }
}

async function markFailed(env: Env, tree: Tree, run: RunRow, l: LineRow, why: string) {
  // A transfer that was reported paid and then reversed has to come back out of the books.
  if (l.status === "paid" && l.posted) {
    const pay = await env.DB.prepare("SELECT id, journal_id FROM statutory_payments WHERE entity_id = ? AND reference = ?").bind(run.entity_id, l.reference).first<{ id: string; journal_id: string }>();
    if (pay) {
      const j = await env.DB.prepare("SELECT number, memo, lines FROM journals WHERE id = ?").bind(pay.journal_id).first<{ number: string; memo: string; lines: string }>();
      if (j) {
        const swapped = (JSON.parse(j.lines) as { code: string; debit: string; credit: string }[]).map((x) => ({ code: x.code, debit: x.credit, credit: x.debit }));
        const made = await addJournal(env, tree, run.entity_id, { date: isoToday(), memo: `Reversal of ${j.number}: ${j.memo}`.slice(0, 200), lines: swapped }, "Paystack", pay.journal_id);
        await env.DB.batch([env.DB.prepare("UPDATE journals SET reversed_by = ? WHERE id = ?").bind(made.id, pay.journal_id), env.DB.prepare("DELETE FROM statutory_payments WHERE id = ?").bind(pay.id)]);
      }
    }
  }
  await env.DB.prepare("UPDATE pay_run_lines SET status = 'failed', posted = 0, reason = ?, updated_at = ? WHERE run_id = ? AND seq = ? AND status IN ('queued', 'sent', 'paid')").bind(why.slice(0, 200), nowIso(), l.run_id, l.seq).run();
}

export async function sendRun(env: Env, tree: Tree, unitId: string, id: string, body: Record<string, unknown>, by: string) {
  const run = await runRow(env, tree, unitId, id);
  if (!["approved", "sending"].includes(run.status)) throw new InvoiceError("Both approvals are needed before anything is sent", 409);
  const secret = keyOrThrow(env, tree, unitId);
  const mode = body.mode === "single" ? "single" : "batch";
  const only = body.seq === undefined || body.seq === null ? null : Number(body.seq);
  let lines = (await linesOf(env, id)).filter((l) => ["ready", "failed"].includes(l.status) && (only === null || l.seq === only));
  if (mode === "single" && only === null) lines = lines.slice(0, 1);
  if (!lines.length) throw new InvoiceError("Nothing is left to send", 409);
  const accounts = await accountsOf(env, run.entity_id);
  const none = lines.filter((l) => !accounts.get(l.staff_id)?.recipient_code);
  if (none.length) throw new InvoiceError(`No payout account for ${none.map((l) => l.employee).join(", ")}`, 409);
  const need = lines.reduce((s, l) => s + l.amount_pesewas, 0);
  const bal = await balanceOf(env, secret);
  if (bal !== null && bal < need) throw new InvoiceError(`The Paystack balance is GHS ${fromPesewas(bal)} and this needs GHS ${fromPesewas(need)}. Top up GHS ${fromPesewas(need - bal)} and send again.`, 409);
  const stamped = lines.map((l) => ({ ...l, attempt: l.attempt + 1, reference: refOf(run, l, l.attempt + 1) }));
  await env.DB.batch(stamped.map((l) => env.DB.prepare("UPDATE pay_run_lines SET status = 'queued', attempt = ?, reference = ?, reason = '', updated_at = ? WHERE run_id = ? AND seq = ?").bind(l.attempt, l.reference, nowIso(), l.run_id, l.seq)));
  await env.DB.prepare("UPDATE pay_runs SET status = 'sending', last_mode = ? WHERE id = ?").bind(mode, id).run();
  const answers = new Map<string, { status: string; code: string; reason: string }>();
  const body1 = (l: LineRow) => ({ amount: l.amount_pesewas, recipient: accounts.get(l.staff_id)!.recipient_code, reference: l.reference, reason: reasonFor(l, run) });
  if (mode === "batch" && only === null) {
    for (let i = 0; i < stamped.length; i += BATCH) {
      const chunk = stamped.slice(i, i + BATCH);
      const r = await ps(env, secret, "/transfer/bulk", { method: "POST", body: JSON.stringify({ currency: "GHS", source: "balance", transfers: chunk.map(body1) }) });
      if (!r.ok) for (const l of chunk) answers.set(l.reference, { status: "failed", code: "", reason: r.message });
      else for (const t of r.data as { reference: string; transfer_code: string; status?: string }[]) answers.set(t.reference, { status: t.status || "pending", code: t.transfer_code || "", reason: "" });
    }
  } else {
    for (const l of stamped) {
      const r = await ps(env, secret, "/transfer", { method: "POST", body: JSON.stringify({ source: "balance", currency: "GHS", ...body1(l) }) });
      answers.set(l.reference, r.ok ? { status: String(r.data?.status || "pending"), code: String(r.data?.transfer_code || ""), reason: "" } : { status: "failed", code: "", reason: r.message });
    }
  }
  for (const l of stamped) {
    const a = answers.get(l.reference) || { status: "failed", code: "", reason: "Paystack gave no answer for this transfer" };
    const fresh = { ...l, transfer_code: a.code };
    if (a.status === "otp") await env.DB.prepare("UPDATE pay_run_lines SET status = 'failed', reason = ?, transfer_code = ?, updated_at = ? WHERE run_id = ? AND seq = ?").bind("Paystack asked for an OTP. Switch off the transfer OTP in the Paystack dashboard settings, then send again.", a.code, nowIso(), l.run_id, l.seq).run();
    else if (a.status === "failed") await env.DB.prepare("UPDATE pay_run_lines SET status = 'failed', reason = ?, updated_at = ? WHERE run_id = ? AND seq = ?").bind(a.reason.slice(0, 200), nowIso(), l.run_id, l.seq).run();
    else {
      await env.DB.prepare("UPDATE pay_run_lines SET status = 'sent', transfer_code = ?, updated_at = ? WHERE run_id = ? AND seq = ?").bind(a.code, nowIso(), l.run_id, l.seq).run();
      if (a.status === "success") await markPaid(env, tree, run, fresh);
    }
  }
  void by;
  await settleStatus(env, id);
  return viewRun(env, tree, unitId, id);
}

/** Ask Paystack about every line still in flight, for when the webhook has not arrived. */
export async function refreshRun(env: Env, tree: Tree, unitId: string, id: string) {
  const run = await runRow(env, tree, unitId, id);
  const secret = keyOrThrow(env, tree, unitId);
  for (const l of await linesOf(env, id)) {
    if (l.status === "paid" && !l.posted) {
      await env.DB.prepare("UPDATE pay_run_lines SET status = 'sent' WHERE run_id = ? AND seq = ?").bind(l.run_id, l.seq).run();
      await markPaid(env, tree, run, { ...l, status: "sent" });
      continue;
    }
    if (!["queued", "sent"].includes(l.status) || !l.reference) continue;
    const r = await ps(env, secret, `/transfer/verify/${encodeURIComponent(l.reference)}`);
    if (!r.ok) continue;
    const s = String(r.data?.status || "");
    if (s === "success") await markPaid(env, tree, run, l);
    else if (s === "failed" || s === "reversed") await markFailed(env, tree, run, l, String(r.data?.reason || r.data?.failures || `Paystack says the transfer ${s}`));
  }
  await settleStatus(env, id);
  return viewRun(env, tree, unitId, id);
}

/** Paystack's transfer events, called from the signed webhook. */
export async function settleTransfer(env: Env, tree: Tree, event: string, data: Record<string, unknown>) {
  const reference = String(data.reference || "");
  if (!reference.startsWith("payrun-")) return;
  const l = await env.DB.prepare("SELECT * FROM pay_run_lines WHERE reference = ?").bind(reference).first<LineRow>();
  if (!l) return;
  const run = await env.DB.prepare("SELECT * FROM pay_runs WHERE id = ?").bind(l.run_id).first<RunRow>();
  if (!run) return;
  if (event === "transfer.success") await markPaid(env, tree, run, l);
  else if (event === "transfer.failed") await markFailed(env, tree, run, l, String(data.reason || "Paystack could not send this transfer"));
  else if (event === "transfer.reversed") await markFailed(env, tree, run, l, String(data.reason || "Paystack reversed this transfer"));
  await settleStatus(env, run.id);
}

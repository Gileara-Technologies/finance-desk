// Accruals and prepayments: month-end adjustments that look after themselves.
//
// - An accrual books a cost that belongs to the month but has no bill yet (Dr the expense,
//   Cr Trade payables and accruals), and reverses itself on the first day of the next month,
//   so the real payment later is not counted twice.
// - A prepayment moves a payment made in advance (rent for a year, an insurance premium) out of
//   the expense (Dr Prepayments, Cr the expense) and releases an equal part back to the expense
//   at the end of each month it covers. Releases are posted by the nightly job on the month's
//   last day, or when the list is opened, so they never wait. Stopping releases the rest at once.
// Every step is an ordinary journal, numbered with the others, and cannot be reversed by hand.
import { InvoiceError, isoToday, money, parseDate } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { addJournal, chartFor } from "./ledger";
import { companyUnits } from "./payables";
import { fromPesewas, toPesewas } from "./receipts";
import { Tree } from "./units";

const MAX_MONTHS = 36;

interface AdjRow {
  id: string;
  entity_id: string;
  kind: "accrual" | "prepayment";
  memo: string;
  account: string;
  amount_pesewas: number;
  on_date: string;
  months: number;
  stopped_at: string | null;
  created_by: string;
  created_at: string;
}

const monthEnd = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
const addMonths = (month: string, n: number) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};

/** Release i (1-based) of a prepayment: the date and the amount (the last takes the rest). */
export function releasePlan(amount: number, months: number, startMonth: string) {
  const each = Math.floor(amount / months);
  return Array.from({ length: months }, (_, i) => ({ seq: i + 1, date: monthEnd(addMonths(startMonth, i)), amount: i === months - 1 ? amount - each * (months - 1) : each }));
}

async function post(env: Env, tree: Tree, a: AdjRow, seq: number, date: string, amount: number, memo: string, debit: string, credit: string, by: string, reverses: string | null = null) {
  const j = await addJournal(env, tree, a.entity_id, { date, memo: memo.slice(0, 200), lines: [{ code: debit, debit: fromPesewas(amount), credit: "" }, { code: credit, debit: "", credit: fromPesewas(amount) }] }, by, reverses);
  await env.DB.prepare("INSERT INTO adjustment_posts (adjustment_id, seq, journal_id, on_date, amount_pesewas) VALUES (?, ?, ?, ?, ?)").bind(a.id, seq, j.id, date, amount).run();
  return j;
}

/** Post every release that has come due, for one company or (nightly) all of them. */
export async function postDueReleases(env: Env, tree: Tree, legalId: string | null, today = isoToday()) {
  const { results } = await env.DB.prepare(
    `SELECT a.* FROM adjustments a WHERE a.kind = 'prepayment' AND a.stopped_at IS NULL ${legalId ? "AND a.entity_id = ?" : ""}
       AND (SELECT COUNT(*) FROM adjustment_posts p WHERE p.adjustment_id = a.id AND p.seq > 0) < a.months`,
  )
    .bind(...(legalId ? [legalId] : []))
    .all<AdjRow>();
  let posted = 0;
  for (const a of results) {
    const { results: done } = await env.DB.prepare("SELECT seq FROM adjustment_posts WHERE adjustment_id = ?").bind(a.id).all<{ seq: number }>();
    const have = new Set(done.map((d) => d.seq));
    for (const r of releasePlan(a.amount_pesewas, a.months, a.on_date.slice(0, 7))) {
      if (have.has(r.seq) || r.date > today) continue;
      try {
        await post(env, tree, a, r.seq, r.date, r.amount, `Prepayment released (${r.seq} of ${a.months}): ${a.memo}`, a.account, "1600", a.created_by);
        posted += 1;
      } catch (error) {
        // A closed month or a removed account: leave it for finance to see on the list.
        console.error("release failed", a.id, r.seq, (error as Error).message);
        break;
      }
    }
  }
  return { posted };
}

export async function listAdjustments(env: Env, tree: Tree, unitId: string) {
  const { legalId } = companyUnits(tree, unitId);
  await postDueReleases(env, tree, legalId);
  const { results } = await env.DB.prepare("SELECT * FROM adjustments WHERE entity_id = ? ORDER BY on_date DESC, created_at DESC LIMIT 200").bind(legalId).all<AdjRow>();
  const { accounts } = await chartFor(env, legalId);
  const name = new Map(accounts.map((a) => [a.code, a.name]));
  const out = [];
  const today = isoToday();
  for (const a of results) {
    const { results: posts } = await env.DB.prepare("SELECT p.seq, p.on_date, p.amount_pesewas, j.number FROM adjustment_posts p JOIN journals j ON j.id = p.journal_id WHERE p.adjustment_id = ? ORDER BY p.seq")
      .bind(a.id)
      .all<{ seq: number; on_date: string; amount_pesewas: number; number: string }>();
    const released = posts.filter((p) => p.seq > 0).reduce((s, p) => s + p.amount_pesewas, 0);
    const behind = a.kind === "prepayment" && !a.stopped_at
      ? releasePlan(a.amount_pesewas, a.months, a.on_date.slice(0, 7)).filter((r) => r.date <= today && !posts.some((p) => p.seq === r.seq)).length
      : 0;
    out.push({
      id: a.id,
      kind: a.kind,
      memo: a.memo,
      account: a.account,
      accountName: name.get(a.account) || a.account,
      amount: fromPesewas(a.amount_pesewas),
      date: a.on_date,
      months: a.months,
      released: fromPesewas(a.kind === "prepayment" ? released : posts.some((p) => p.seq === 1) ? a.amount_pesewas : 0),
      remaining: fromPesewas(a.kind === "prepayment" ? a.amount_pesewas - released : 0),
      stopped: Boolean(a.stopped_at),
      finished: a.kind === "accrual" ? posts.length >= 2 : a.amount_pesewas - released <= 0,
      behind,
      journals: posts.map((p) => ({ seq: p.seq, date: p.on_date, amount: fromPesewas(p.amount_pesewas), number: p.number })),
      createdBy: a.created_by,
    });
  }
  return {
    company: tree.get(legalId).legalName || tree.get(legalId).name,
    adjustments: out,
    accounts: accounts.filter((a) => a.type === "expense" && a.code !== "7900" && a.code !== "5800").map((a) => ({ code: a.code, name: a.name })),
  };
}

export async function addAdjustment(env: Env, tree: Tree, unitId: string, body: Record<string, unknown>, by: string) {
  const { legalId } = companyUnits(tree, unitId);
  const kind = String(body.kind || "");
  if (kind !== "accrual" && kind !== "prepayment") throw new InvoiceError("Choose an accrual or a prepayment");
  const memo = String(body.memo ?? "").replace(/\s+/g, " ").trim();
  if (!memo || memo.length > 150) throw new InvoiceError("Say what it is for, e.g. November electricity, in up to 150 characters");
  const { accounts } = await chartFor(env, legalId);
  const account = String(body.account || "");
  const acct = accounts.find((a) => a.code === account);
  if (!acct || acct.type !== "expense" || account === "7900" || account === "5800") throw new InvoiceError("Choose the expense account it belongs to");
  const amount = toPesewas(money(body.amount, "Amount"));
  if (amount <= 0) throw new InvoiceError("Enter the amount");
  const date = parseDate(body.date, "Date");
  let months = 1;
  if (kind === "prepayment") {
    months = Number(body.months);
    if (!Number.isInteger(months) || months < 2 || months > MAX_MONTHS) throw new InvoiceError(`Say how many months it covers, from 2 to ${MAX_MONTHS}`);
  } else if (date > isoToday()) throw new InvoiceError("An accrual is dated in a month that has started");
  const a: AdjRow = { id: crypto.randomUUID(), entity_id: legalId, kind, memo, account, amount_pesewas: amount, on_date: date, months, stopped_at: null, created_by: by, created_at: nowIso() };
  await env.DB.prepare("INSERT INTO adjustments (id, entity_id, kind, memo, account, amount_pesewas, on_date, months, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(a.id, a.entity_id, a.kind, a.memo, a.account, a.amount_pesewas, a.on_date, a.months, a.created_by, a.created_at)
    .run();
  try {
    if (kind === "accrual") {
      const first = await post(env, tree, a, 0, date, amount, `Accrual: ${memo}`, account, "2000", by);
      const reversal = await post(env, tree, a, 1, `${addMonths(date.slice(0, 7), 1)}-01`, amount, `Accrual reversed: ${memo}`, "2000", account, by, first.id);
      await env.DB.prepare("UPDATE journals SET reversed_by = ? WHERE id = ?").bind(reversal.id, first.id).run();
    } else {
      await post(env, tree, a, 0, date, amount, `Prepayment: ${memo}`, "1600", account, by);
      await postDueReleases(env, tree, legalId);
    }
  } catch (error) {
    // Nothing half-made: without its first journal the adjustment is removed.
    const posted = await env.DB.prepare("SELECT 1 FROM adjustment_posts WHERE adjustment_id = ?").bind(a.id).first();
    if (!posted) await env.DB.prepare("DELETE FROM adjustments WHERE id = ?").bind(a.id).run();
    throw error;
  }
  return (await listAdjustments(env, tree, unitId)).adjustments.find((x) => x.id === a.id)!;
}

/** Stop a prepayment early: release what is left today, and nothing after. */
export async function stopPrepayment(env: Env, tree: Tree, unitId: string, id: string, by: string) {
  const { legalId } = companyUnits(tree, unitId);
  await postDueReleases(env, tree, legalId);
  const a = await env.DB.prepare("SELECT * FROM adjustments WHERE id = ? AND entity_id = ?").bind(id, legalId).first<AdjRow>();
  if (!a) throw new InvoiceError("No such adjustment", 404);
  if (a.kind !== "prepayment") throw new InvoiceError("Only a prepayment can be stopped; an accrual reverses itself", 409);
  if (a.stopped_at) throw new InvoiceError("This prepayment is already stopped", 409);
  const claimed = await env.DB.prepare("UPDATE adjustments SET stopped_at = ? WHERE id = ? AND stopped_at IS NULL").bind(nowIso(), id).run();
  if (!claimed.meta.changes) throw new InvoiceError("This prepayment is already stopped", 409);
  const row = await env.DB.prepare("SELECT COALESCE(SUM(amount_pesewas), 0) AS t, COALESCE(MAX(seq), 0) AS last FROM adjustment_posts WHERE adjustment_id = ? AND seq > 0").bind(id).first<{ t: number; last: number }>();
  const left = a.amount_pesewas - Number(row?.t || 0);
  if (left > 0) {
    try {
      await post(env, tree, a, Number(row?.last || 0) + 1, isoToday(), left, `Prepayment stopped, the rest released: ${a.memo}`, a.account, "1600", by);
    } catch (error) {
      await env.DB.prepare("UPDATE adjustments SET stopped_at = NULL WHERE id = ?").bind(id).run();
      throw error;
    }
  }
  return (await listAdjustments(env, tree, unitId)).adjustments.find((x) => x.id === id)!;
}

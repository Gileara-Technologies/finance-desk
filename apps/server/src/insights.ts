// Figures already in the register, shaped for the Insights screen.
import { Dec, dumps, isoToday } from "@finance-desk/core";
import type { Env } from "./env";
import type { Role, Tree } from "./units";

function num(value: unknown): Dec {
  return Dec.parse(String(value ?? "0") || "0") ?? Dec.zero();
}

function daysPast(due: string, today: string): number {
  const a = Date.parse(`${due}T00:00:00Z`);
  const b = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.floor((b - a) / 86400000);
}

export async function insights(env: Env, _tree: Tree, access: Map<string, Role>) {
  const today = isoToday();
  const year = Number(today.slice(0, 4));
  const ids = [...access.keys()];
  const ageing = { current: "0.00", d30: "0.00", d60: "0.00", d90: "0.00", older: "0.00" };
  const pipeline: Record<string, number> = {};
  let tax = Dec.zero();
  if (!ids.length) return { year, ageing, pipeline, taxToRemit: "0.00" };
  const marks = ids.map(() => "?").join(",");
  // Every unpaid invoice, whatever year it was issued in: a December invoice is still owed in January.
  const invoices = await env.DB.prepare(
    `SELECT data FROM invoices WHERE status = 'issued' AND entity_id IN (${marks})`,
  )
    .bind(...ids)
    .all<{ data: string }>();
  const buckets = { current: Dec.zero(), d30: Dec.zero(), d60: Dec.zero(), d90: Dec.zero(), older: Dec.zero() };
  for (const row of invoices.results) {
    const data = JSON.parse(row.data || "{}");
    const due = String(data.dueDate || data.issuedOn || today);
    // The stored balanceDue is frozen at issue; receipts recorded later only change amountReceived.
    const balance = num(data.totals?.gross).sub(num(data.amountReceived));
    if (balance.cmp(Dec.zero()) <= 0) continue;
    const late = daysPast(due, today);
    const key = late <= 0 ? "current" : late <= 30 ? "d30" : late <= 60 ? "d60" : late <= 90 ? "d90" : "older";
    buckets[key] = buckets[key].add(balance);
  }
  // Tax is owed on what was invoiced this year, paid or not.
  const taxed = await env.DB.prepare(
    `SELECT data FROM invoices WHERE year = ? AND status IN ('issued', 'paid') AND entity_id IN (${marks})`,
  )
    .bind(year, ...ids)
    .all<{ data: string }>();
  for (const row of taxed.results) {
    const data = JSON.parse(row.data || "{}");
    if (data.totals?.vatRegistered) {
      tax = tax.add(num(data.totals.nhil)).add(num(data.totals.getfund)).add(num(data.totals.vat));
    }
  }
  const expenses = await env.DB.prepare(
    `SELECT status FROM expenditures WHERE year = ? AND entity_id IN (${marks})`,
  )
    .bind(year, ...ids)
    .all<{ status: string }>();
  for (const row of expenses.results) pipeline[row.status] = (pipeline[row.status] || 0) + 1;
  return {
    year,
    ageing: {
      current: dumps(buckets.current),
      d30: dumps(buckets.d30),
      d60: dumps(buckets.d60),
      d90: dumps(buckets.d90),
      older: dumps(buckets.older),
    },
    pipeline,
    taxToRemit: dumps(tax),
  };
}

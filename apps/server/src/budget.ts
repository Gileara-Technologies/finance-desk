// Annual budget for one unit. Actuals come from the register. Going over warns; it does not block.
import { Dec, InvoiceError, dumps, isoToday } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import type { Tree } from "./units";

function num(value: unknown): Dec {
  return Dec.parse(String(value ?? "0") || "0") ?? Dec.zero();
}

interface Line {
  name: string;
  kind: "income" | "spend";
  amount: string;
}

export async function readBudget(env: Env, tree: Tree, unitId: string, year = Number(isoToday().slice(0, 4))) {
  const row = await env.DB.prepare("SELECT data FROM budgets WHERE entity_id = ? AND year = ?").bind(unitId, year).first<{ data: string }>();
  const lines = parseLines(row ? JSON.parse(row.data).lines : []);
  const actual = await actuals(env, unitId, year);
  const income = lines.filter((line) => line.kind === "income").reduce((sum, line) => sum.add(num(line.amount)), Dec.zero());
  const spend = lines.filter((line) => line.kind === "spend").reduce((sum, line) => sum.add(num(line.amount)), Dec.zero());
  return {
    unitId,
    unitName: tree.get(unitId).name,
    year,
    lines,
    budget: { income: dumps(income), spend: dumps(spend) },
    actual,
    variance: { income: dumps(income.sub(num(actual.income))), spend: dumps(spend.sub(num(actual.spend))) },
    assumption: "Lines are for the whole year. A month without a line is not given one twelfth. Nothing here blocks an invoice or a payment.",
  };
}

export async function saveBudget(env: Env, unitId: string, email: string, body: Record<string, unknown>) {
  const year = Number(body.year || isoToday().slice(0, 4));
  if (!Number.isInteger(year) || year < 2020 || year > 2100) throw new InvoiceError("Choose a year");
  const lines = parseLines(body.lines);
  if (!lines.length) throw new InvoiceError("Add at least one budget line");
  await env.DB.prepare(
    "INSERT INTO budgets (entity_id, year, data, updated_by, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (entity_id, year) DO UPDATE SET data = excluded.data, updated_by = excluded.updated_by, updated_at = excluded.updated_at",
  )
    .bind(unitId, year, JSON.stringify({ lines }), email, nowIso())
    .run();
  return { saved: true, year, lines };
}

function parseLines(raw: unknown): Line[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 40).flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const name = String(row.name ?? "").trim();
    const kind = row.kind === "spend" ? "spend" : row.kind === "income" ? "income" : "";
    const amount = Dec.parse(String(row.amount ?? "").replaceAll(",", ""));
    if (!name || !kind || !amount || amount.cmp(Dec.zero()) < 0) return [];
    return [{ name: name.slice(0, 80), kind, amount: dumps(amount.round(2)) }];
  });
}

async function actuals(env: Env, unitId: string, year: number) {
  const invoices = await env.DB.prepare(
    "SELECT data FROM invoices WHERE entity_id = ? AND year = ? AND status IN ('issued', 'paid')",
  )
    .bind(unitId, year)
    .all<{ data: string }>();
  let income = Dec.zero();
  for (const row of invoices.results) income = income.add(num(JSON.parse(row.data || "{}").totals?.gross));
  const expenses = await env.DB.prepare(
    "SELECT status, data FROM expenditures WHERE entity_id = ? AND year = ? AND status IN ('payment', 'paid', 'reconciled', 'approved')",
  )
    .bind(unitId, year)
    .all<{ status: string; data: string }>();
  let spend = Dec.zero();
  for (const row of expenses.results) {
    const data = JSON.parse(row.data || "{}");
    spend = spend.add(num(data.approvedAmount || data.totals?.requested));
  }
  return { income: dumps(income), spend: dumps(spend) };
}

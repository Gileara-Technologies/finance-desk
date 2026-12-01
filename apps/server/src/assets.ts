// Fixed asset register with straight-line depreciation, posted to the books as journals.
//
// - Adding an asset capitalises it: Dr Property, plant and equipment, Cr where it came from
//   (an expenditure request already posted as an expense, cash paid outside Centra, or an asset
//   brought forward from before Centra).
// - Depreciation runs month by month: (cost - residual) / life, from the month after it was
//   acquired, until it is written down to its residual value. Each run is one journal, and a month
//   is never charged twice for an asset.
// - Disposing of an asset takes out its cost and depreciation; proceeds above or below what is
//   left in the books are a gain or a loss.
import { Dec, InvoiceError } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { addJournal } from "./ledger";
import { companyUnits } from "./payables";
import { fromPesewas, toPesewas } from "./receipts";
import type { Tree } from "./units";

interface AssetRow {
  id: string;
  name: string;
  category: string;
  acquired_on: string;
  cost_pesewas: number;
  residual_pesewas: number;
  life_months: number;
  location: string;
  serial: string;
  disposed_on: string | null;
  proceeds_pesewas: number | null;
  created_by: string;
}

const SOURCES: Record<string, { code: string; label: string }> = {
  expense: { code: "5400", label: "paid through an expenditure request" },
  cash: { code: "1090", label: "paid outside Centra" },
  opening: { code: "3000", label: "brought forward" },
};

function monthAfter(iso: string): string {
  const [y, m] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
}

function lastDay(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** The charge for one month, given what has been charged so far. */
export function monthlyCharge(a: Pick<AssetRow, "acquired_on" | "cost_pesewas" | "residual_pesewas" | "life_months" | "disposed_on">, month: string, chargedSoFar: number): number {
  if (month < monthAfter(a.acquired_on)) return 0;
  if (a.disposed_on && month > a.disposed_on.slice(0, 7)) return 0;
  const depreciable = a.cost_pesewas - a.residual_pesewas;
  const left = depreciable - chargedSoFar;
  if (left <= 0) return 0;
  const each = Math.round(depreciable / a.life_months);
  return Math.min(each, left);
}

async function charges(env: Env, ids: string[]): Promise<Map<string, { total: number; months: string[] }>> {
  const out = new Map<string, { total: number; months: string[] }>();
  if (!ids.length) return out;
  const { results } = await env.DB.prepare(`SELECT asset_id, month, amount_pesewas FROM asset_charges WHERE asset_id IN (${ids.map(() => "?").join(",")}) ORDER BY month`)
    .bind(...ids)
    .all<{ asset_id: string; month: string; amount_pesewas: number }>();
  for (const r of results) {
    const c = out.get(r.asset_id) || { total: 0, months: [] };
    c.total += r.amount_pesewas;
    c.months.push(r.month);
    out.set(r.asset_id, c);
  }
  return out;
}

export async function listAssets(env: Env, tree: Tree, unitId: string) {
  const { legalId } = companyUnits(tree, unitId);
  const { results } = await env.DB.prepare("SELECT * FROM fixed_assets WHERE entity_id = ? ORDER BY disposed_on IS NOT NULL, acquired_on DESC").bind(legalId).all<AssetRow>();
  const done = await charges(env, results.map((a) => a.id));
  const { results: runs } = await env.DB.prepare("SELECT month FROM asset_runs WHERE entity_id = ? ORDER BY month DESC LIMIT 1").bind(legalId).all<{ month: string }>();
  const assets = results.map((a) => {
    const c = done.get(a.id) || { total: 0, months: [] };
    return {
      id: a.id,
      name: a.name,
      category: a.category,
      acquiredOn: a.acquired_on,
      cost: fromPesewas(a.cost_pesewas),
      residual: fromPesewas(a.residual_pesewas),
      lifeMonths: a.life_months,
      monthly: fromPesewas(Math.round((a.cost_pesewas - a.residual_pesewas) / a.life_months)),
      depreciation: fromPesewas(c.total),
      bookValue: fromPesewas(a.cost_pesewas - c.total),
      lastCharged: c.months[c.months.length - 1] || null,
      location: a.location,
      serial: a.serial,
      disposedOn: a.disposed_on,
      proceeds: a.proceeds_pesewas === null ? null : fromPesewas(a.proceeds_pesewas),
    };
  });
  const live = assets.filter((a) => !a.disposedOn);
  return {
    company: tree.get(legalId).legalName || tree.get(legalId).name,
    assets,
    totals: { cost: fromPesewas(live.reduce((s, a) => s + toPesewas(a.cost), 0)), depreciation: fromPesewas(live.reduce((s, a) => s + toPesewas(a.depreciation), 0)), bookValue: fromPesewas(live.reduce((s, a) => s + toPesewas(a.bookValue), 0)) },
    lastRun: runs[0]?.month || null,
  };
}

function money(v: unknown, label: string, allowZero = false): number {
  const d = Dec.parse(String(v ?? "").replaceAll(",", "").trim());
  if (!d || d.cmp(Dec.zero()) < 0 || (!allowZero && d.cmp(Dec.zero()) === 0)) throw new InvoiceError(`Enter ${label}`);
  return toPesewas(d);
}

export async function addAsset(env: Env, tree: Tree, unitId: string, body: Record<string, unknown>, by: string) {
  const { legalId } = companyUnits(tree, unitId);
  const name = String(body.name || "").trim();
  if (!name || name.length > 120) throw new InvoiceError("Name the asset, e.g. Toyota Hilux GR-1234-26");
  const acquiredOn = String(body.acquiredOn || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(acquiredOn)) throw new InvoiceError("Enter the date it was acquired");
  const cost = money(body.cost, "the cost");
  const residual = String(body.residual ?? "").trim() ? money(body.residual, "the residual value", true) : 0;
  if (residual >= cost) throw new InvoiceError("The residual value must be less than the cost");
  const life = Number(body.lifeMonths);
  if (!Number.isInteger(life) || life < 1 || life > 600) throw new InvoiceError("Enter its useful life in months, e.g. 48 for four years");
  const source = SOURCES[String(body.source || "")];
  if (!source) throw new InvoiceError("Say how it was paid for");
  const id = crypto.randomUUID();
  const journal = await addJournal(env, tree, unitId, {
    date: acquiredOn,
    memo: `Capitalised ${name} (${source.label})`.slice(0, 200),
    lines: [{ code: "1500", debit: fromPesewas(cost) }, { code: source.code, credit: fromPesewas(cost) }],
  }, by);
  await env.DB.prepare(
    "INSERT INTO fixed_assets (id, entity_id, name, category, acquired_on, cost_pesewas, residual_pesewas, life_months, location, serial, journal_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(id, legalId, name, String(body.category || "Equipment").slice(0, 60), acquiredOn, cost, residual, life, String(body.location || "").slice(0, 120), String(body.serial || "").slice(0, 80), journal.id, by, nowIso())
    .run();
  return { id, journal: journal.number };
}

/** Charge one month's depreciation on every asset that is due it, as one journal. */
export async function runDepreciation(env: Env, tree: Tree, unitId: string, month: string, by: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new InvoiceError("Choose a month");
  if (month > new Date().toISOString().slice(0, 7)) throw new InvoiceError("Depreciation is charged for a month that has started", 409);
  const { legalId } = companyUnits(tree, unitId);
  const ran = await env.DB.prepare("SELECT journal_id FROM asset_runs WHERE entity_id = ? AND month = ?").bind(legalId, month).first();
  if (ran) throw new InvoiceError("Depreciation for that month has already been charged", 409);
  const { results } = await env.DB.prepare("SELECT * FROM fixed_assets WHERE entity_id = ?").bind(legalId).all<AssetRow>();
  const done = await charges(env, results.map((a) => a.id));
  const lines: { id: string; amount: number }[] = [];
  for (const a of results) {
    const c = done.get(a.id) || { total: 0, months: [] };
    if (c.months.includes(month)) continue;
    const amount = monthlyCharge(a, month, c.total);
    if (amount > 0) lines.push({ id: a.id, amount });
  }
  if (!lines.length) throw new InvoiceError("No asset is due depreciation for that month", 409);
  const total = lines.reduce((s, l) => s + l.amount, 0);
  const journal = await addJournal(env, tree, unitId, {
    date: lastDay(month),
    memo: `Depreciation for ${month} (${lines.length} asset${lines.length === 1 ? "" : "s"})`,
    lines: [{ code: "5800", debit: fromPesewas(total) }, { code: "1590", credit: fromPesewas(total) }],
  }, by);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO asset_runs (entity_id, month, journal_id, total_pesewas, run_by, run_at) VALUES (?, ?, ?, ?, ?, ?)").bind(legalId, month, journal.id, total, by, nowIso()),
    ...lines.map((l) => env.DB.prepare("INSERT INTO asset_charges (asset_id, month, amount_pesewas, journal_id) VALUES (?, ?, ?, ?)").bind(l.id, month, l.amount, journal.id)),
  ]);
  return { month, total: fromPesewas(total), assets: lines.length, journal: journal.number };
}

/** Sell or scrap an asset: out go its cost and depreciation; the difference is a gain or a loss. */
export async function disposeAsset(env: Env, tree: Tree, unitId: string, id: string, body: Record<string, unknown>, by: string) {
  const { legalId } = companyUnits(tree, unitId);
  const a = await env.DB.prepare("SELECT * FROM fixed_assets WHERE id = ? AND entity_id = ?").bind(id, legalId).first<AssetRow>();
  if (!a) throw new InvoiceError("No such asset", 404);
  if (a.disposed_on) throw new InvoiceError("This asset is already disposed of", 409);
  const date = String(body.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < a.acquired_on) throw new InvoiceError("Enter the date it was sold or scrapped");
  const proceeds = String(body.proceeds ?? "").trim() ? money(body.proceeds, "the amount received", true) : 0;
  const charged = (await charges(env, [id])).get(id)?.total || 0;
  const bookValue = a.cost_pesewas - charged;
  const lines: { code: string; debit?: string; credit?: string }[] = [{ code: "1500", credit: fromPesewas(a.cost_pesewas) }];
  if (charged) lines.push({ code: "1590", debit: fromPesewas(charged) });
  if (proceeds) lines.push({ code: "1090", debit: fromPesewas(proceeds) });
  const diff = proceeds - bookValue;
  if (diff > 0) lines.push({ code: "4900", credit: fromPesewas(diff) });
  if (diff < 0) lines.push({ code: "5900", debit: fromPesewas(-diff) });
  const journal = await addJournal(env, tree, unitId, { date, memo: `Disposed of ${a.name}${proceeds ? ` for ${fromPesewas(proceeds)}` : ""}`.slice(0, 200), lines }, by);
  await env.DB.prepare("UPDATE fixed_assets SET disposed_on = ?, proceeds_pesewas = ?, disposal_journal_id = ? WHERE id = ?").bind(date, proceeds, journal.id, id).run();
  return { id, journal: journal.number, gain: fromPesewas(Math.max(0, diff)), loss: fromPesewas(Math.max(0, -diff)) };
}

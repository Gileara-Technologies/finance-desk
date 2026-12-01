// The withholding tax return for one legal company and one month: tax withheld from supplier
// payments that month, by rate, with the schedule of payees the GRA asks for, what has been paid
// over, and what is left. It prepares the figures for the GRA portal; it does not file.
//
// Paying it over is recorded here and posted to the books: Dr Withholding tax payable, Cr cash
// and bank not yet reconciled (or the bank account, once matched on a statement).
import { InvoiceError, WHT_RATES, isoToday, money, parseDate } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { assertOpen } from "./ledger";
import { companyUnits, withholdingRegister } from "./payables";
import { fromPesewas, toPesewas } from "./receipts";
import type { Tree } from "./units";

const rateLabel = (rate: string) => {
  const n = Number(rate);
  const named = WHT_RATES.filter((w) => Number(w.rate) === n && w.code !== "none").map((w) => w.label.replace(/\s*\([^)]*\)\s*$/, ""));
  return named.length ? `${named.join(" / ")} (${n}%)` : `${n}%`;
};

export async function whtReturn(env: Env, tree: Tree, unitId: string, month: string) {
  const reg = await withholdingRegister(env, tree, unitId, month);
  const { legalId } = companyUnits(tree, unitId);
  const byRate = new Map<string, { rate: string; label: string; payments: number; gross: number; withheld: number }>();
  for (const r of reg.rows) {
    const key = Number(r.whtRate).toFixed(2);
    const g = byRate.get(key) || { rate: key, label: rateLabel(key), payments: 0, gross: 0, withheld: 0 };
    g.payments += 1;
    g.gross += toPesewas(r.gross);
    g.withheld += toPesewas(r.withheld);
    byRate.set(key, g);
  }
  const { results: paid } = await env.DB.prepare("SELECT id, paid_on, amount_pesewas, reference, recorded_by FROM wht_remittances WHERE entity_id = ? AND month = ? ORDER BY paid_on")
    .bind(legalId, month)
    .all<{ id: string; paid_on: string; amount_pesewas: number; reference: string; recorded_by: string }>();
  const withheld = toPesewas(reg.totals.withheld);
  const remitted = paid.reduce((s, p) => s + p.amount_pesewas, 0);
  const today = isoToday();
  return {
    month,
    company: reg.company,
    dueOn: reg.dueOn,
    overdue: withheld - remitted > 0 && today > reg.dueOn,
    byRate: [...byRate.values()].sort((a, b) => Number(a.rate) - Number(b.rate)).map((g) => ({ rate: g.rate, label: g.label, payments: g.payments, gross: fromPesewas(g.gross), withheld: fromPesewas(g.withheld) })),
    schedule: reg.rows.map((r) => ({
      paidOn: r.paidOn,
      number: r.number,
      certificateNumber: `WHT-${r.number}`,
      supplier: r.supplierName,
      supplierTin: r.supplierTin,
      unitName: r.unitName,
      gross: r.gross,
      rate: r.whtRate,
      withheld: r.withheld,
      expenseId: r.id,
    })),
    totals: { gross: reg.totals.gross, withheld: reg.totals.withheld, remitted: fromPesewas(remitted), left: fromPesewas(withheld - remitted) },
    remittances: paid.map((p) => ({ id: p.id, paidOn: p.paid_on, amount: fromPesewas(p.amount_pesewas), reference: p.reference, recordedBy: p.recorded_by })),
    missingTin: reg.missingTin,
  };
}

export async function recordWhtPayment(env: Env, tree: Tree, unitId: string, body: Record<string, unknown>, by: string) {
  const month = String(body.month || "");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new InvoiceError("Choose the month the tax was withheld");
  const { legalId } = companyUnits(tree, unitId);
  const paidOn = parseDate(body.paidOn, "Date paid");
  if (paidOn > isoToday()) throw new InvoiceError("The date paid cannot be in the future");
  if (paidOn < `${month}-01`) throw new InvoiceError("The payment cannot be before the month it is for");
  await assertOpen(env, legalId, paidOn, "This payment");
  const amount = toPesewas(money(body.amount, "Amount paid"));
  if (amount <= 0) throw new InvoiceError("Enter the amount paid to the GRA");
  const reference = String(body.reference ?? "").trim();
  if (!reference || reference.length > 80) throw new InvoiceError("Enter the GRA payment reference, in up to 80 characters");
  const ret = await whtReturn(env, tree, unitId, month);
  if (amount > toPesewas(ret.totals.left)) throw new InvoiceError(`That is more than is left to pay for ${month} (GHS ${ret.totals.left})`);
  await env.DB.prepare("INSERT INTO wht_remittances (id, entity_id, month, paid_on, amount_pesewas, reference, recorded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), legalId, month, paidOn, amount, reference, by, nowIso())
    .run();
  return whtReturn(env, tree, unitId, month);
}

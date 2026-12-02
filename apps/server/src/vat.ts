// VAT, NHIL and GETFund collected on issued invoices, and the online remittances finance records.
// This does not call GRA. The clearance connection comes later.
import { Dec, InvoiceError, dumps, parseDate } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { assertOpen } from "./ledger";
import { type Tree } from "./units";

function num(value: unknown): Dec {
  return Dec.parse(String(value ?? "0") || "0") ?? Dec.zero();
}

export async function vatPosition(env: Env, tree: Tree, unitId: string) {
  const legal = tree.legalUnit(unitId);
  const ids = tree.subtree(legal.id).map((u) => u.id);
  const year = new Date().getUTCFullYear();
  const marks = ids.map(() => "?").join(",");
  const { results } = await env.DB.prepare(
    `SELECT COALESCE(json_extract(data, '$.totalsGhs.nhil'), json_extract(data, '$.totals.nhil')) nhil,
            COALESCE(json_extract(data, '$.totalsGhs.getfund'), json_extract(data, '$.totals.getfund')) getfund,
            COALESCE(json_extract(data, '$.totalsGhs.vat'), json_extract(data, '$.totals.vat')) vat, json_extract(data, '$.totals.vatRegistered') registered
     FROM invoices WHERE year = ? AND status IN ('issued', 'paid') AND entity_id IN (${marks})`,
  )
    .bind(year, ...ids)
    .all<{ nhil: string; getfund: string; vat: string; registered: number | boolean }>();
  let collected = Dec.zero();
  for (const row of results) {
    if (row.registered === 0 || row.registered === false) continue;
    collected = collected.add(num(row.nhil)).add(num(row.getfund)).add(num(row.vat));
  }
  const paid = await env.DB.prepare("SELECT id, paid_on, amount, reference, recorded_by FROM vat_remittances WHERE entity_id = ? AND paid_on LIKE ? ORDER BY paid_on DESC")
    .bind(legal.id, `${year}-%`)
    .all<{ id: string; paid_on: string; amount: string; reference: string; recorded_by: string }>();
  let remitted = Dec.zero();
  for (const row of paid.results) remitted = remitted.add(num(row.amount));
  return {
    legalUnitId: legal.id,
    legalName: legal.legalName || legal.name,
    year,
    collected: dumps(collected),
    remitted: dumps(remitted),
    balance: dumps(collected.sub(remitted)),
    payments: paid.results,
    portal: "https://taxpayersportal.com/",
  };
}

export async function recordVatPayment(env: Env, legalUnitId: string, email: string, body: Record<string, unknown>) {
  const amount = Dec.parse(String(body.amount ?? "").replaceAll(",", "").trim());
  if (!amount || amount.cmp(Dec.zero()) <= 0) throw new InvoiceError("Enter the amount paid to the GRA");
  const reference = String(body.reference ?? "").trim();
  if (!reference || reference.length > 80) throw new InvoiceError("Enter the payment reference from the portal");
  const paidOn = parseDate(body.paidOn, "Date paid");
  await assertOpen(env, legalUnitId, paidOn, "This VAT payment");
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO vat_remittances (id, entity_id, paid_on, amount, reference, recorded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(id, legalUnitId, paidOn, amount.round(2).toFixed(2), reference, email, nowIso())
    .run();
  return { id };
}

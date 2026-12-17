// Payables: the supplier register and the withholding tax register.
//
// - Suppliers belong to a legal company and are shared by every unit beneath it, so a
//   component and its parent company pay the same "Print Shop" with the same TIN and bank.
// - Staff pick a supplier on an expenditure request; finance adds and edits them.
// - Withholding is recorded when finance pays (rate, amount withheld, amount sent). The
//   register lists it by month for the return due to the GRA by the 15th of the next month.
import { InvoiceError, WHT_RATES } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { toPesewas, fromPesewas } from "./receipts";
import { alertSecurity } from "./security";
import type { Tree } from "./units";

export interface Supplier {
  id: string;
  name: string;
  tin: string;
  phone: string;
  email: string;
  address: string;
  bankName: string;
  bankAccountName: string;
  bankAccountNumber: string;
  bankBranch: string;
  momoNetwork: string;
  momoNumber: string;
  momoName: string;
  whtCode: string;
  vatRegistered: boolean;
  note: string;
  active: boolean;
}

const TEXT_FIELDS: [keyof Supplier, number][] = [
  ["name", 120], ["tin", 20], ["phone", 40], ["email", 120], ["address", 300], ["bankName", 80], ["bankAccountName", 120],
  ["bankAccountNumber", 40], ["bankBranch", 80], ["momoNetwork", 30], ["momoNumber", 20], ["momoName", 120], ["note", 500],
];

/** The units that share a legal company's suppliers, bank accounts and books. */
export function companyUnits(tree: Tree, unitId: string): { legalId: string; unitIds: string[] } {
  const legal = tree.legalUnit(unitId);
  const unitIds = tree.subtree(legal.id).filter((u) => tree.legalUnit(u.id).id === legal.id).map((u) => u.id);
  return { legalId: legal.id, unitIds };
}

function cleanSupplier(body: Record<string, unknown>): Omit<Supplier, "id" | "active"> {
  const out: Record<string, unknown> = {};
  for (const [field, max] of TEXT_FIELDS) {
    const value = String(body[field] ?? "").replace(/[\u0000-\u001f]/g, " ").trim();
    if (value.length > max) throw new InvoiceError(`${field} is too long`);
    out[field] = value;
  }
  if (!out.name) throw new InvoiceError("Enter the supplier's name");
  out.tin = String(out.tin).toUpperCase().replace(/\s/g, "");
  if (out.tin && !/^[A-Z0-9-]{6,20}$/.test(String(out.tin))) throw new InvoiceError("The TIN should be letters and digits only, as it appears on the supplier's invoices");
  if (out.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(out.email))) throw new InvoiceError("That email address does not look right");
  const code = String(body.whtCode || "none");
  if (!WHT_RATES.some((r) => r.code === code)) throw new InvoiceError("Choose a withholding type from the list");
  out.whtCode = code;
  out.vatRegistered = Boolean(body.vatRegistered);
  return out as Omit<Supplier, "id" | "active">;
}

interface SupplierRow {
  id: string;
  data: string;
  active: number;
}

const shape = (r: SupplierRow): Supplier => ({ ...(JSON.parse(r.data) as Supplier), id: r.id, active: Boolean(r.active) });

export async function listSuppliers(env: Env, tree: Tree, unitId: string, includeInactive = false) {
  const { legalId } = companyUnits(tree, unitId);
  const { results } = await env.DB.prepare(`SELECT id, data, active FROM suppliers WHERE entity_id = ? ${includeInactive ? "" : "AND active = 1"} ORDER BY lower(name)`)
    .bind(legalId)
    .all<SupplierRow>();
  return { suppliers: results.map(shape), company: tree.get(legalId).legalName || tree.get(legalId).name, whtRates: WHT_RATES };
}

export async function getSupplier(env: Env, tree: Tree, unitId: string, id: string): Promise<Supplier | null> {
  if (!id) return null;
  const { legalId } = companyUnits(tree, unitId);
  const row = await env.DB.prepare("SELECT id, data, active FROM suppliers WHERE id = ? AND entity_id = ?").bind(id, legalId).first<SupplierRow>();
  return row ? shape(row) : null;
}

/** Add a supplier, or change one (with `id`). The same TIN cannot be registered twice in a company. */
export async function saveSupplier(env: Env, tree: Tree, unitId: string, body: Record<string, unknown>, by: string) {
  const { legalId } = companyUnits(tree, unitId);
  const clean = cleanSupplier(body);
  const id = String(body.id || "");
  if (clean.tin) {
    const twin = await env.DB.prepare("SELECT id, name FROM suppliers WHERE entity_id = ? AND tin = ? AND id <> ?").bind(legalId, clean.tin, id).first<{ id: string; name: string }>();
    if (twin) throw new InvoiceError(`${twin.name} already has TIN ${clean.tin}`, 409);
  }
  const now = nowIso();
  const active = body.active === undefined ? 1 : body.active ? 1 : 0;
  if (id) {
    const old = await env.DB.prepare("SELECT data FROM suppliers WHERE id = ? AND entity_id = ?").bind(id, legalId).first<{ data: string }>();
    const r = await env.DB.prepare("UPDATE suppliers SET name = ?, tin = ?, data = ?, active = ?, updated_at = ? WHERE id = ? AND entity_id = ?")
      .bind(clean.name, clean.tin, JSON.stringify(clean), active, now, id, legalId)
      .run();
    if (!r.meta.changes) throw new InvoiceError("No such supplier", 404);
    // A supplier's bank or MoMo details changing is where a payment could be redirected: say so.
    const was = JSON.parse(old?.data || "{}") as Record<string, unknown>;
    const now2 = clean as unknown as Record<string, unknown>;
    if (["bankName", "bankAccountNumber", "bankBranch", "momoNetwork", "momoNumber"].some((f) => String(was[f] ?? "") !== String(now2[f] ?? ""))) {
      await alertSecurity(env, { email: by, unitId: legalId, title: `Bank or MoMo details changed for supplier ${clean.name}`, body: `${by} changed them. The details need confirming again by a second person.` }, tree);
    }
    return (await getSupplier(env, tree, unitId, id))!;
  }
  const fresh = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO suppliers (id, entity_id, name, tin, data, active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)")
    .bind(fresh, legalId, clean.name, clean.tin, JSON.stringify(clean), by, now, now)
    .run();
  return (await getSupplier(env, tree, unitId, fresh))!;
}

// ---- Withholding register ------------------------------------------------------------

interface PaidRow {
  id: string;
  entity_id: string;
  number: string | null;
  data: string;
}

export interface PaidExpense {
  id: string;
  unitId: string;
  number: string;
  payee: string;
  supplierId: string;
  paidOn: string;
  gross: string;
  whtRate: string;
  withheld: string;
  net: string;
  inputVat: string;
  types: string[];
  purpose: string;
  method: string;
  retirements: { spent: string; returned: string; date: string; note: string }[];
  requestedBy: string;
}

/** Paid expenditure requests of a legal company, paid between two dates (inclusive). */
export async function paidExpenses(env: Env, tree: Tree, unitId: string, from: string, to: string): Promise<PaidExpense[]> {
  const { unitIds } = companyUnits(tree, unitId);
  const { results } = await env.DB.prepare(`SELECT id, entity_id, number, data FROM expenditures WHERE status IN ('paid', 'reconciled') AND entity_id IN (${unitIds.map(() => "?").join(",")})`)
    .bind(...unitIds)
    .all<PaidRow>();
  const out: PaidExpense[] = [];
  for (const r of results) {
    const d = JSON.parse(r.data);
    const p = d.payment || {};
    const paidOn = String(p.date || "");
    if (!paidOn || paidOn < from || paidOn > to) continue;
    out.push({
      id: r.id,
      unitId: r.entity_id,
      number: r.number || "",
      payee: p.recipient || d.payee || "",
      supplierId: d.supplierId || "",
      paidOn,
      gross: p.amount || "0.00",
      whtRate: p.whtRate || "0.00",
      withheld: p.withheld || "0.00",
      net: p.net || p.amount || "0.00",
      inputVat: p.inputVat || "",
      types: d.types || [],
      purpose: (d.items || []).find((i: { description?: string }) => i?.description)?.description || "",
      method: p.method || "",
      retirements: d.retirements || [],
      requestedBy: String(d.requestedBy || ""),
    });
  }
  return out.sort((a, b) => a.paidOn.localeCompare(b.paidOn) || a.number.localeCompare(b.number));
}

/** Withholding by payment for a month (YYYY-MM), with supplier TINs, for the return and the certificates. */
export async function withholdingRegister(env: Env, tree: Tree, unitId: string, month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new InvoiceError("Choose a month like 2026-11");
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const paid = (await paidExpenses(env, tree, unitId, `${month}-01`, `${month}-${String(last).padStart(2, "0")}`)).filter((p) => toPesewas(p.withheld) > 0);
  const { suppliers } = await listSuppliers(env, tree, unitId, true);
  const byId = new Map(suppliers.map((s) => [s.id, s]));
  const rows = paid.map((p) => {
    const s = byId.get(p.supplierId);
    return { ...p, supplierName: s?.name || p.payee, supplierTin: s?.tin || "", unitName: tree.get(p.unitId).name };
  });
  const due = new Date(Date.UTC(y, m, 15)).toISOString().slice(0, 10);
  const { legalId } = companyUnits(tree, unitId);
  return {
    month,
    company: tree.get(legalId).legalName || tree.get(legalId).name,
    dueOn: due,
    rows,
    totals: {
      gross: fromPesewas(rows.reduce((a, r) => a + toPesewas(r.gross), 0)),
      withheld: fromPesewas(rows.reduce((a, r) => a + toPesewas(r.withheld), 0)),
    },
    missingTin: rows.filter((r) => !r.supplierTin).length,
  };
}

/** The facts for one payment's withholding certificate. */
export async function certificateFor(env: Env, tree: Tree, unitId: string, expenseId: string) {
  const row = await env.DB.prepare("SELECT id, entity_id, number, status, data FROM expenditures WHERE id = ?").bind(expenseId).first<PaidRow & { status: string }>();
  const { unitIds } = companyUnits(tree, unitId);
  if (!row || !unitIds.includes(row.entity_id)) throw new InvoiceError("No such request", 404);
  if (row.status !== "paid" && row.status !== "reconciled") throw new InvoiceError("The certificate is issued once the request is paid", 409);
  const d = JSON.parse(row.data);
  const p = d.payment || {};
  if (toPesewas(p.withheld || "0") <= 0) throw new InvoiceError("Nothing was withheld on this payment", 409);
  const supplier = await getSupplier(env, tree, unitId, d.supplierId || "");
  return {
    number: row.number,
    certificateNumber: `WHT-${row.number || row.id.slice(0, 8)}`,
    paidOn: p.date,
    supplierName: supplier?.name || p.recipient || d.payee,
    supplierTin: supplier?.tin || "",
    supplierAddress: supplier?.address || "",
    description: (d.items || []).map((i: { description?: string }) => i?.description).filter(Boolean).join("; ") || d.reason || "",
    gross: p.amount,
    whtRate: p.whtRate,
    withheld: p.withheld,
    net: p.net,
    voucher: p.voucher || "",
    unitName: tree.get(row.entity_id).name,
  };
}


// ---- Staff advances ---------------------------------------------------------------------

/** Paid staff advances of the company and what is still to be accounted for on each. */
export async function listAdvances(env: Env, tree: Tree, unitId: string) {
  const today = new Date().toISOString().slice(0, 10);
  const paid = (await paidExpenses(env, tree, unitId, "0000-01-01", "9999-12-31")).filter((e) => e.types.includes("advance"));
  const rows = paid.map((e) => {
    const retired = e.retirements.reduce((s, r) => s + toPesewas(r.spent) + toPesewas(r.returned), 0);
    const outstanding = toPesewas(e.gross) - retired;
    return {
      id: e.id,
      unitId: e.unitId,
      unitName: tree.get(e.unitId).name,
      number: e.number,
      holder: e.payee,
      requestedBy: e.requestedBy,
      paidOn: e.paidOn,
      amount: e.gross,
      retired: fromPesewas(retired),
      outstanding: fromPesewas(outstanding),
      days: Math.floor((Date.parse(today) - Date.parse(e.paidOn)) / 86400000),
      retirements: e.retirements,
    };
  });
  const open = rows.filter((r) => toPesewas(r.outstanding) > 0);
  return {
    advances: rows.sort((a, b) => toPesewas(b.outstanding) - toPesewas(a.outstanding) || b.days - a.days),
    outstanding: fromPesewas(open.reduce((s, r) => s + toPesewas(r.outstanding), 0)),
    open: open.length,
  };
}

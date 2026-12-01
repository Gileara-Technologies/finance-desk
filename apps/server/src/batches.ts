// Payment batches: several authorised requests paid in one bank or mobile money upload.
//
// 1. Finance picks requests waiting for payment and a way to pay. Centra works out each
//    payee's account and withholding (from the supplier register), and makes the batch.
//    A request can be in only one open batch.
// 2. Finance downloads the file and uploads it to the bank or MoMo portal. Centra does not
//    send money and holds no bank login.
// 3. When the bank confirms, finance marks the batch paid: each request is paid on the batch's
//    date with the batch number as its voucher, exactly as if paid one by one. A request that
//    cannot be paid (for example, evidence still missing) stays waiting and is listed.
import { InvoiceError, WHT_RATES, isoToday, parseDate } from "@finance-desk/core";
import type { Env } from "./env";
import { Expenses } from "./expenditure";
import { nowIso } from "./http";
import { companyUnits, listSuppliers, type Supplier } from "./payables";
import { fromPesewas, toPesewas } from "./receipts";
import { atLeast, type Role, type Tree } from "./units";
import { csv } from "./zip";

const MAX_ITEMS = 100;
const METHOD_LABEL = { bank: "Bank transfer", momo: "Mobile money" } as const;
type Method = keyof typeof METHOD_LABEL;

interface ExpenseRow {
  id: string;
  entity_id: string;
  number: string | null;
  data: string;
}

interface BatchRow {
  id: string;
  entity_id: string;
  number: string;
  method: Method;
  status: "prepared" | "paid" | "cancelled";
  pay_on: string;
  note: string;
  total_pesewas: number;
  created_by: string;
  created_at: string;
  closed_by: string | null;
  closed_at: string | null;
}

interface ItemRow {
  batch_id: string;
  expense_id: string;
  unit_id: string;
  payee: string;
  account: string;
  gross_pesewas: number;
  wht_rate: string;
  withheld_pesewas: number;
  net_pesewas: number;
  result: string;
}

function accountOf(s: Supplier | undefined, method: Method): string {
  if (!s) return "";
  if (method === "bank") return s.bankAccountNumber ? [s.bankName, s.bankBranch, s.bankAccountName, s.bankAccountNumber].filter(Boolean).join(" · ") : "";
  return s.momoNumber ? [s.momoNetwork, s.momoName, s.momoNumber].filter(Boolean).join(" · ") : "";
}

/** Requests of the company waiting for payment that are not already in an open batch. */
async function waiting(env: Env, tree: Tree, unitId: string, access: Map<string, Role>) {
  const { unitIds } = companyUnits(tree, unitId);
  const mine = unitIds.filter((u) => atLeast(access.get(u), "finance"));
  if (!mine.length) return [];
  const { results } = await env.DB.prepare(
    `SELECT e.id, e.entity_id, e.number, e.data FROM expenditures e
      WHERE e.status = 'payment' AND e.entity_id IN (${mine.map(() => "?").join(",")})
        AND NOT EXISTS (SELECT 1 FROM batch_items i JOIN payment_batches b ON b.id = i.batch_id WHERE i.expense_id = e.id AND b.status = 'prepared')
      ORDER BY e.updated_at`,
  )
    .bind(...mine)
    .all<ExpenseRow>();
  const { suppliers } = await listSuppliers(env, tree, unitId, true);
  const byId = new Map(suppliers.map((s) => [s.id, s]));
  return results.map((r) => {
    const d = JSON.parse(r.data);
    const s = byId.get(d.supplierId || "");
    const rate = WHT_RATES.find((w) => w.code === (s?.whtCode || "none"))?.rate || "0";
    return {
      id: r.id,
      unitId: r.entity_id,
      unitName: tree.get(r.entity_id).name,
      number: r.number || "",
      payee: s?.name || d.payee || "",
      supplierId: s?.id || "",
      amount: d.approvedAmount || d.totals?.requested || "0.00",
      dateRequired: d.dateRequired || "",
      whtRate: rate,
      bank: accountOf(s, "bank"),
      momo: accountOf(s, "momo"),
      evidenceMissing: d.financeStatus === "awaiting_evidence",
    };
  });
}

function shapeBatch(b: BatchRow, items: ItemRow[], numbers: Map<string, string>) {
  return {
    id: b.id,
    number: b.number,
    method: b.method,
    methodLabel: METHOD_LABEL[b.method],
    status: b.status,
    payOn: b.pay_on,
    note: b.note,
    total: fromPesewas(b.total_pesewas),
    count: items.length,
    createdBy: b.created_by,
    createdAt: b.created_at,
    closedBy: b.closed_by,
    closedAt: b.closed_at,
    items: items.map((i) => ({
      expenseId: i.expense_id,
      number: numbers.get(i.expense_id) || "",
      payee: i.payee,
      account: i.account,
      gross: fromPesewas(i.gross_pesewas),
      whtRate: i.wht_rate,
      withheld: fromPesewas(i.withheld_pesewas),
      net: fromPesewas(i.net_pesewas),
      result: i.result,
    })),
  };
}

async function batchOf(env: Env, legalId: string, id: string) {
  const b = await env.DB.prepare("SELECT * FROM payment_batches WHERE id = ? AND entity_id = ?").bind(id, legalId).first<BatchRow>();
  if (!b) throw new InvoiceError("No such batch", 404);
  const { results: items } = await env.DB.prepare("SELECT * FROM batch_items WHERE batch_id = ? ORDER BY payee").bind(id).all<ItemRow>();
  const ids = items.map((i) => i.expense_id);
  const numbers = new Map<string, string>();
  if (ids.length) {
    const { results } = await env.DB.prepare(`SELECT id, number FROM expenditures WHERE id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all<{ id: string; number: string | null }>();
    for (const r of results) numbers.set(r.id, r.number || "");
  }
  return shapeBatch(b, items, numbers);
}

export async function listBatches(env: Env, tree: Tree, access: Map<string, Role>, unitId: string) {
  const { legalId } = companyUnits(tree, unitId);
  const { results } = await env.DB.prepare("SELECT id FROM payment_batches WHERE entity_id = ? ORDER BY created_at DESC LIMIT 50").bind(legalId).all<{ id: string }>();
  const batches = [];
  for (const r of results) batches.push(await batchOf(env, legalId, r.id));
  return { company: tree.get(legalId).legalName || tree.get(legalId).name, ready: await waiting(env, tree, unitId, access), batches };
}

export async function createBatch(env: Env, tree: Tree, access: Map<string, Role>, unitId: string, body: Record<string, unknown>, by: string) {
  const { legalId } = companyUnits(tree, unitId);
  const method = String(body.method || "") as Method;
  if (!(method in METHOD_LABEL)) throw new InvoiceError("Choose bank transfer or mobile money");
  const payOn = parseDate(body.payOn || isoToday(), "Payment date");
  const note = String(body.note ?? "").trim().slice(0, 200);
  const wanted = [...new Set((Array.isArray(body.expenseIds) ? body.expenseIds : []).map(String))];
  if (!wanted.length) throw new InvoiceError("Tick the requests to pay in this batch");
  if (wanted.length > MAX_ITEMS) throw new InvoiceError(`A batch can hold up to ${MAX_ITEMS} payments`);
  const ready = new Map((await waiting(env, tree, unitId, access)).map((r) => [r.id, r]));
  const missing = wanted.filter((id) => !ready.has(id));
  if (missing.length) throw new InvoiceError("Some of those requests are no longer waiting for payment, or are already in another batch. Reload and try again.", 409);
  const picked = wanted.map((id) => ready.get(id)!);
  const noAccount = picked.filter((r) => !(method === "bank" ? r.bank : r.momo));
  if (noAccount.length) {
    throw new InvoiceError(`These payees have no ${method === "bank" ? "bank account" : "mobile money number"} in the supplier register: ${noAccount.map((r) => `${r.number} (${r.payee})`).join(", ")}. Add it on Suppliers, or pay them on their own.`);
  }
  const id = crypto.randomUUID();
  const year = payOn.slice(0, 4);
  const prefix = tree.get(legalId).prefix;
  const items = picked.map((r) => {
    const gross = toPesewas(r.amount);
    const withheld = Math.round((gross * Number(r.whtRate)) / 100);
    return { r, gross, withheld, net: gross - withheld };
  });
  const total = items.reduce((s, i) => s + i.net, 0);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO payment_batches (id, entity_id, number, method, status, pay_on, note, total_pesewas, created_by, created_at)
       VALUES (?1, ?2, 'PB-' || ?3 || '-' || ?4 || '-' || printf('%03d', (SELECT COUNT(*) + 1 FROM payment_batches WHERE entity_id = ?2 AND substr(pay_on, 1, 4) = ?4)), ?5, 'prepared', ?6, ?7, ?8, ?9, ?10)`,
    ).bind(id, legalId, prefix, year, method, payOn, note, total, by, nowIso()),
    ...items.map((i) =>
      env.DB.prepare("INSERT INTO batch_items (batch_id, expense_id, unit_id, payee, account, gross_pesewas, wht_rate, withheld_pesewas, net_pesewas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(id, i.r.id, i.r.unitId, i.r.payee, method === "bank" ? i.r.bank : i.r.momo, i.gross, Number(i.r.whtRate).toFixed(2), i.withheld, i.net),
    ),
  ]);
  return batchOf(env, legalId, id);
}

export async function getBatch(env: Env, tree: Tree, unitId: string, id: string) {
  return batchOf(env, companyUnits(tree, unitId).legalId, id);
}

/** The upload file: one row per payee with the amount to send (after withholding). */
export async function batchFile(env: Env, tree: Tree, unitId: string, id: string) {
  const b = await getBatch(env, tree, unitId, id);
  const header = b.method === "bank"
    ? ["Beneficiary", "Bank", "Branch", "Account name", "Account number", "Amount (GHS)", "Reference", "Narration"]
    : ["Beneficiary", "Network", "Wallet name", "Wallet number", "Amount (GHS)", "Reference", "Narration"];
  const rows = b.items.map((i) => {
    const parts = i.account.split(" · ");
    const narration = `${b.number} ${i.number}`.slice(0, 30);
    return b.method === "bank"
      ? [i.payee, parts[0] || "", parts.length > 3 ? parts[1] : "", parts.length > 2 ? parts[parts.length - 2] : "", parts[parts.length - 1] || "", i.net, i.number, narration]
      : [i.payee, parts[0] || "", parts.length > 2 ? parts[1] : "", parts[parts.length - 1] || "", i.net, i.number, narration];
  });
  return { name: `${b.number}.csv`, text: csv(header, rows) };
}

/** The bank confirmed: pay each request in the batch, one by one, and keep what happened. */
export async function markBatchPaid(env: Env, tree: Tree, access: Map<string, Role>, unitId: string, id: string, by: string) {
  const { legalId } = companyUnits(tree, unitId);
  const claimed = await env.DB.prepare("UPDATE payment_batches SET status = 'paid', closed_by = ?, closed_at = ? WHERE id = ? AND entity_id = ? AND status = 'prepared'").bind(by, nowIso(), id, legalId).run();
  if (!claimed.meta.changes) throw new InvoiceError("This batch is not waiting to be paid", 409);
  const b = await batchOf(env, legalId, id);
  let paid = 0;
  const failed: { number: string; reason: string }[] = [];
  for (const i of b.items) {
    const row = await env.DB.prepare("SELECT entity_id FROM expenditures WHERE id = ?").bind(i.expenseId).first<{ entity_id: string }>();
    const role = row ? access.get(row.entity_id) : undefined;
    let result = "paid";
    try {
      if (!row || !role) throw new InvoiceError("You no longer have access to this request");
      await new Expenses(env, tree, row.entity_id, by, role).act(i.expenseId, {
        action: "pay",
        payment: { recipient: i.payee, method: `${b.methodLabel} (${b.number})`, date: b.payOn, voucher: b.number, amount: i.gross, whtRate: i.whtRate },
      });
      paid += 1;
    } catch (error) {
      result = String((error as Error).message || "Could not be paid").slice(0, 200);
      failed.push({ number: i.number, reason: result });
    }
    await env.DB.prepare("UPDATE batch_items SET result = ? WHERE batch_id = ? AND expense_id = ?").bind(result, id, i.expenseId).run();
  }
  return { ...(await batchOf(env, legalId, id)), paid, failed };
}

export async function cancelBatch(env: Env, tree: Tree, unitId: string, id: string, by: string) {
  const { legalId } = companyUnits(tree, unitId);
  const r = await env.DB.prepare("UPDATE payment_batches SET status = 'cancelled', closed_by = ?, closed_at = ? WHERE id = ? AND entity_id = ? AND status = 'prepared'").bind(by, nowIso(), id, legalId).run();
  if (!r.meta.changes) throw new InvoiceError("Only a batch that has not been paid can be cancelled", 409);
  return batchOf(env, legalId, id);
}

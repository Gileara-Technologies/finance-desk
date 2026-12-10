// Purchase orders: what is ordered from a supplier, approved before it is placed.
//
// - Staff draft an order (supplier, lines, when it is needed). Someone with the approver role or
//   above, who did not draft it, approves it; it takes its number (PO-<PREFIX>-YYYY-NNN) then.
// - When the goods or service arrive, it is marked received.
// - "Raise the payment request" makes an expenditure request already filled from the order, linked
//   to it. The order shows each linked request, what was asked and what was paid, and is closed
//   when it is done. So the order, the request and the payment can be followed from each other.
import { Dec, InvoiceError, MAX_ITEMS, dumps, isoToday, normaliseEmail, parseDate } from "@finance-desk/core";
import type { Env } from "./env";
import { Expenses } from "./expenditure";
import { nowIso } from "./http";
import { notify, peopleWithRoles } from "./notify";
import { getSupplier } from "./payables";
import { cleanSignature, signatureOf } from "./people";
import { checkThreeWayMatch } from "./procurement/receipts";
import { fromPesewas, toPesewas } from "./receipts";
import { atLeast, type Role, type Tree } from "./units";

type Status = "draft" | "approved" | "received" | "closed" | "cancelled";
interface PoLine { description: string; qty: string; unitPrice: string }
interface PoData { lines: PoLine[]; neededBy: string; deliverTo: string; notes: string; receivedOn?: string; receivedNote?: string; closedNote?: string }
interface Row { id: string; entity_id: string; number: string | null; status: Status; supplier_id: string; data: string; total_pesewas: number; approved_by: string | null; approved_at: string | null; created_by: string; created_at: string; updated_at: string }

const COLUMNS = "id, entity_id, number, status, supplier_id, data, total_pesewas, approved_by, approved_at, created_by, created_at, updated_at";
const MAX_LINES = 30;

function cleanLines(raw: unknown): { lines: PoLine[]; total: number } {
  const list = Array.isArray(raw) ? raw : [];
  if (list.length > MAX_LINES) throw new InvoiceError(`An order can have up to ${MAX_LINES} lines`);
  let total = 0;
  const lines = list
    .map((x) => (x || {}) as Record<string, unknown>)
    .filter((l) => String(l.description ?? "").trim() || String(l.unitPrice ?? "").trim())
    .map((l, i) => {
      const description = String(l.description ?? "").replace(/\s+/g, " ").trim().slice(0, 240);
      if (!description) throw new InvoiceError(`Line ${i + 1}: say what is ordered`);
      const qty = Dec.parse(String(l.qty ?? "1").replaceAll(",", "").trim() || "1");
      const price = Dec.parse(String(l.unitPrice ?? "").replaceAll(",", "").trim());
      if (!qty || qty.cmp(Dec.zero()) <= 0) throw new InvoiceError(`Line ${i + 1}: the quantity must be more than zero`);
      if (!price || price.cmp(Dec.zero()) < 0) throw new InvoiceError(`Line ${i + 1}: enter the unit price`);
      total += toPesewas(qty.mul(price).round(2));
      return { description, qty: dumps(qty), unitPrice: dumps(price.round(2)) };
    });
  return { lines, total };
}

async function rowOf(env: Env, unitId: string, id: string) {
  const r = await env.DB.prepare(`SELECT ${COLUMNS} FROM purchase_orders WHERE id = ? AND entity_id = ?`).bind(id, unitId).first<Row>();
  if (!r) throw new InvoiceError("No such purchase order", 404);
  return r;
}

async function shape(env: Env, tree: Tree, r: Row) {
  const d = JSON.parse(r.data) as PoData;
  const supplier = r.supplier_id ? await getSupplier(env, tree, r.entity_id, r.supplier_id) : null;
  const { results } = await env.DB.prepare("SELECT id, number, status, data FROM expenditures WHERE json_extract(data, '$.purchaseOrderId') = ? ORDER BY created_at").bind(r.id).all<{ id: string; number: string | null; status: string; data: string }>();
  const requests = results.map((e) => {
    const x = JSON.parse(e.data);
    return { id: e.id, number: e.number, status: e.status, requested: x.totals?.requested || "0.00", paid: e.status === "paid" || e.status === "reconciled" ? x.payment?.amount || "0.00" : "0.00" };
  });
  const live = requests.filter((q) => !["cancelled", "rejected"].includes(q.status));
  return {
    id: r.id,
    number: r.number,
    status: r.status,
    supplierId: r.supplier_id,
    supplier: supplier ? { name: supplier.name, tin: supplier.tin, address: supplier.address, phone: supplier.phone, email: supplier.email } : null,
    ...d,
    total: fromPesewas(r.total_pesewas),
    requested: fromPesewas(live.reduce((s, q) => s + toPesewas(q.requested), 0)),
    paid: fromPesewas(live.reduce((s, q) => s + toPesewas(q.paid), 0)),
    requests,
    approvedBy: r.approved_by,
    approvedAt: r.approved_at,
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export async function listOrders(env: Env, tree: Tree, unitId: string) {
  const { results } = await env.DB.prepare(`SELECT ${COLUMNS} FROM purchase_orders WHERE entity_id = ? ORDER BY updated_at DESC LIMIT 300`).bind(unitId).all<Row>();
  const orders = [];
  for (const r of results) orders.push(await shape(env, tree, r));
  return { orders };
}

/** One order, with the approver's name and signature for printing. */
export async function getOrder(env: Env, tree: Tree, unitId: string, id: string) {
  const order = await shape(env, tree, await rowOf(env, unitId, id));
  const extra = await env.DB.prepare("SELECT p.approval_signature, u.name FROM purchase_orders p LEFT JOIN users u ON lower(u.email) = lower(p.approved_by) WHERE p.id = ?").bind(id).first<{ approval_signature: string | null; name: string | null }>();
  return { ...order, approvalSignature: extra?.approval_signature || "", approvedByName: extra?.name || order.approvedBy || "" };
}

export async function saveOrder(env: Env, tree: Tree, unitId: string, body: Record<string, unknown>, by: string, id = "") {
  const supplierId = String(body.supplierId || "");
  if (!supplierId || !(await getSupplier(env, tree, unitId, supplierId))) throw new InvoiceError("Choose the supplier from the register (finance adds new ones on Suppliers)");
  const { lines, total } = cleanLines(body.lines);
  if (!lines.length) throw new InvoiceError("Add what is being ordered");
  const data: PoData = {
    lines,
    neededBy: body.neededBy ? parseDate(body.neededBy, "Needed by") : "",
    deliverTo: String(body.deliverTo ?? "").trim().slice(0, 200),
    notes: String(body.notes ?? "").trim().slice(0, 1000),
  };
  const now = nowIso();
  if (id) {
    const r = await rowOf(env, unitId, id);
    if (r.status !== "draft") throw new InvoiceError("An approved order cannot be changed. Cancel it and raise a new one.", 409);
    await env.DB.prepare("UPDATE purchase_orders SET supplier_id = ?, data = ?, total_pesewas = ?, updated_at = ? WHERE id = ? AND status = 'draft'").bind(supplierId, JSON.stringify(data), total, now, id).run();
  } else {
    id = crypto.randomUUID();
    await env.DB.prepare(`INSERT INTO purchase_orders (id, entity_id, number, status, supplier_id, data, total_pesewas, created_by, created_at, updated_at) VALUES (?, ?, NULL, 'draft', ?, ?, ?, ?, ?, ?)`)
      .bind(id, unitId, supplierId, JSON.stringify(data), total, by, now, now)
      .run();
  }
  return getOrder(env, tree, unitId, id);
}

export async function actOnOrder(env: Env, tree: Tree, access: Map<string, Role>, unitId: string, id: string, action: string, body: Record<string, unknown>, by: string) {
  const r = await rowOf(env, unitId, id);
  const d = JSON.parse(r.data) as PoData;
  const role = access.get(unitId);
  const now = nowIso();
  if (action === "approve") {
    if (r.status !== "draft") throw new InvoiceError("Only a draft order is approved", 409);
    if (!atLeast(role, "approver")) throw new InvoiceError("Approving an order needs the approver role or above", 403);
    if (normaliseEmail(r.created_by) === normaliseEmail(by)) throw new InvoiceError("Someone other than the person who drafted the order approves it", 403);
    // Approving is signed, like the other approvals: drawn now, or the one saved on the profile.
    const signature = cleanSignature(body.signature) || (await signatureOf(env, by));
    if (!signature) throw new InvoiceError("Sign to approve the order: draw your signature, or save one under Your profile");
    const year = isoToday().slice(0, 4);
    const prefix = tree.get(unitId).prefix;
    const u = await env.DB.prepare(
      `UPDATE purchase_orders SET status = 'approved', approved_by = ?1, approved_at = ?2, updated_at = ?2, approval_signature = ?7,
         number = 'PO-' || ?3 || '-' || ?4 || '-' || printf('%03d', (SELECT COUNT(*) + 1 FROM purchase_orders WHERE entity_id = ?5 AND number LIKE 'PO-' || ?3 || '-' || ?4 || '-%'))
       WHERE id = ?6 AND status = 'draft'`,
    ).bind(by, now, prefix, year, unitId, id, signature).run();
    if (!u.meta.changes) throw new InvoiceError("Someone else changed this order. Reload it.", 409);
    await notify(env, [r.created_by], { unitId, kind: "purchase", recordId: id, title: `Your purchase order was approved`, body: "Place the order with the supplier. When it arrives, mark it received and raise the payment request from it.", link: "/next/procurement/orders" }, by);
  } else if (action === "submit") {
    if (r.status !== "draft") throw new InvoiceError("Only a draft order is sent for approval", 409);
    const approvers = (await peopleWithRoles(env, tree, unitId, ["approver", "finance", "admin"])).filter((p) => normaliseEmail(p) !== normaliseEmail(r.created_by));
    await notify(env, approvers, { unitId, kind: "purchase", recordId: id, title: "A purchase order is waiting for approval", body: "Open Purchase orders to approve it.", link: "/next/procurement/orders" }, by);
  } else if (action === "receive") {
    if (r.status !== "approved") throw new InvoiceError("Only an approved order is received", 409);
    const next = { ...d, receivedOn: body.date ? parseDate(body.date, "Date received") : isoToday(), receivedNote: String(body.note ?? "").trim().slice(0, 300) };
    await env.DB.prepare("UPDATE purchase_orders SET status = 'received', data = ?, updated_at = ? WHERE id = ? AND status = 'approved'").bind(JSON.stringify(next), now, id).run();
  } else if (action === "close") {
    if (r.status !== "received" && r.status !== "approved") throw new InvoiceError("Close an approved or received order", 409);
    if (!atLeast(role, "finance") && normaliseEmail(r.created_by) !== normaliseEmail(by)) throw new InvoiceError("Finance or the person who raised it closes an order", 403);
    const next = { ...d, closedNote: String(body.note ?? "").trim().slice(0, 300) };
    await env.DB.prepare("UPDATE purchase_orders SET status = 'closed', data = ?, updated_at = ? WHERE id = ? AND status IN ('approved', 'received')").bind(JSON.stringify(next), now, id).run();
  } else if (action === "cancel") {
    if (r.status !== "draft" && r.status !== "approved") throw new InvoiceError("Only a draft or approved order can be cancelled", 409);
    const live = await env.DB.prepare("SELECT 1 FROM expenditures WHERE json_extract(data, '$.purchaseOrderId') = ? AND status NOT IN ('cancelled', 'rejected')").bind(id).first();
    if (live) throw new InvoiceError("A payment request is already linked to this order. Cancel that first.", 409);
    await env.DB.prepare("UPDATE purchase_orders SET status = 'cancelled', updated_at = ? WHERE id = ?").bind(now, id).run();
  } else throw new InvoiceError("Approve, receive, close or cancel the order");
  return getOrder(env, tree, unitId, id);
}

/** A draft expenditure request filled from the order, linked to it. */
export async function requestFromOrder(env: Env, tree: Tree, unitId: string, id: string, by: string, role: Role) {
  const r = await rowOf(env, unitId, id);
  if (r.status !== "approved" && r.status !== "received") throw new InvoiceError("Raise the payment request once the order is approved", 409);
  const match = await checkThreeWayMatch(env, tree, id, r.total_pesewas, { allowLegacyReceivedStatus: true });
  if (!match.matched) throw new InvoiceError(`Three-way match failed: ${match.reason}`, 409);
  const d = JSON.parse(r.data) as PoData;
  const supplier = await getSupplier(env, tree, unitId, r.supplier_id);
  // Every order line goes on the request (its form prints a schedule past four); a very long
  // order puts the tail on one line that points back to the order.
  const lines = d.lines.map((l) => ({ description: l.description, qty: l.qty, unit: l.unitPrice }));
  let items = lines;
  if (lines.length > MAX_ITEMS) {
    const rest = d.lines.slice(MAX_ITEMS - 1).reduce((s, l) => s + toPesewas((Dec.parse(l.qty) ?? Dec.zero()).mul(Dec.parse(l.unitPrice) ?? Dec.zero()).round(2)), 0);
    items = [...lines.slice(0, MAX_ITEMS - 1), { description: `Other items on ${r.number} (${d.lines.length - MAX_ITEMS + 1} lines)`, qty: "1", unit: fromPesewas(rest) }];
  }
  const expenses = new Expenses(env, tree, unitId, by, role);
  const made = await expenses.create();
  await expenses.update(made.id, {
    types: ["operational"],
    payee: supplier?.name || "",
    supplierId: r.supplier_id,
    reason: `Payment for purchase order ${r.number}`,
    dateRequired: d.neededBy || isoToday(),
    items,
    documents: "attached",
  });
  await env.DB.prepare("UPDATE expenditures SET data = json_set(data, '$.purchaseOrderId', ?, '$.purchaseOrderNumber', ?) WHERE id = ?").bind(id, r.number, made.id).run();
  return { requestId: made.id, order: await getOrder(env, tree, unitId, id) };
}

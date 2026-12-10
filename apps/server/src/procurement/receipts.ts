// Centra Procurement Step 2 (docs/PROCUREMENT-0.18-PLAN.md, Section 1.10 & 1.9):
// - Per-PO-line Goods Receipts and Service Completion Certificates (with strict SoD)
// - Three-Way Match (PO total vs posted receipts/GRNs vs invoice/payment amount, within policy tolerance)
// - Post-delivery Supplier Performance Ratings (quality, timeliness, service 1-5)
import type {
  ProcReceipt,
  ProcReceiptInput,
  ProcReceiptLine,
  ProcReceiptList,
  SupplierRating,
  SupplierRatingInput,
  SupplierRatingList,
  ThreeWayMatchResult,
} from "@finance-desk/contracts";
import { InvoiceError, isoToday } from "@finance-desk/core";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { logActivity } from "../activity";
import { procReceiptLines, procReceipts, procRequisitions, procSupplierRatings, procVetting } from "../db/procurement";
import type { Env } from "../env";
import { nowIso } from "../http";
import { moduleAccessFor, moduleAtLeast } from "../modules";
import { getSupplier } from "../payables";
import { toPesewas } from "../receipts";
import { accessFor, atLeast, type Tree } from "../units";
import { cedis, db, ghs, isTeam, nameMap, nameOf, nextNumber, pesewas, policyFor, procAccess, same } from "./common";
import { vettingOf } from "./suppliers";

interface PoRow {
  id: string;
  entity_id: string;
  number: string | null;
  status: string;
  supplier_id: string;
  data: string;
  total_pesewas: number;
  created_by: string;
  requisition_id: string | null;
  event_id: string | null;
  framework_id: string | null;
}

interface PoLineData {
  description: string;
  qty: string;
  unitPrice: string;
}

interface PoData {
  lines?: PoLineData[];
  neededBy?: string;
  receivedOn?: string;
  receivedNote?: string;
  [k: string]: unknown;
}

async function fetchPo(env: Env, poId: string): Promise<PoRow | null> {
  return env.DB.prepare(
    "SELECT id, entity_id, number, status, supplier_id, data, total_pesewas, created_by, requisition_id, event_id, framework_id FROM purchase_orders WHERE id = ?",
  )
    .bind(poId)
    .first<PoRow>();
}

async function poForUser(env: Env, tree: Tree, email: string, poId: string) {
  const po = await fetchPo(env, poId);
  if (!po || !tree.byId.has(po.entity_id)) throw new InvoiceError("No such purchase order", 404);
  const access = await procAccess(env, tree, email);
  const legalId = tree.legalUnit(po.entity_id).id;
  if (!access.has(po.entity_id) && !access.has(legalId)) {
    throw new InvoiceError("You have no role on that company or unit", 403);
  }
  const data = JSON.parse(po.data || "{}") as PoData;
  return { po, data, access, legalId };
}

async function canReceiveOrRate(
  env: Env,
  tree: Tree,
  email: string,
  po: PoRow,
  access: Map<string, string>,
  legalId: string,
): Promise<boolean> {
  if (isTeam(access, po.entity_id) || isTeam(access, legalId)) return true;
  const invAccess = await moduleAccessFor(env, tree, email, "inventory");
  if (
    moduleAtLeast("inventory", invAccess.get(po.entity_id), "storekeeper") ||
    moduleAtLeast("inventory", invAccess.get(legalId), "storekeeper")
  ) {
    return true;
  }
  const finAccess = await accessFor(env, tree, email);
  if (atLeast(finAccess.get(po.entity_id), "admin") || atLeast(finAccess.get(legalId), "admin")) {
    return true;
  }
  if (po.requisition_id) {
    const [req] = await db(env)
      .select({ requestedBy: procRequisitions.requestedBy })
      .from(procRequisitions)
      .where(eq(procRequisitions.id, po.requisition_id))
      .limit(1);
    if (req && same(req.requestedBy, email)) return true;
  }
  return false;
}

async function postedReceivedStats(env: Env, poId: string): Promise<{ receivedTotal: number; receiptCount: number }> {
  const postedReceipts = await db(env)
    .select({ id: procReceipts.id, invGrnId: procReceipts.invGrnId })
    .from(procReceipts)
    .where(and(eq(procReceipts.poId, poId), eq(procReceipts.status, "posted")));

  let procTotal = 0;
  if (postedReceipts.length > 0) {
    const ids = postedReceipts.map((r) => r.id);
    const [sumRow] = await db(env)
      .select({ total: sql<number>`coalesce(sum(${procReceiptLines.amountPesewas}), 0)` })
      .from(procReceiptLines)
      .where(inArray(procReceiptLines.receiptId, ids));
    procTotal = Number(sumRow?.total ?? 0);
  }

  // Also include any posted Inventory GRNs linked to this PO that are not already mirrored by a proc_receipt.
  const linkedGrnIds = new Set(postedReceipts.map((r) => r.invGrnId).filter((x): x is string => Boolean(x)));
  const { results: grnRows } = await env.DB.prepare(
    `SELECT g.id, COALESCE(SUM(ROUND(l.qty_received * l.unit_cost_pesewas)), 0) AS total_pesewas
       FROM inv_grns g
       LEFT JOIN inv_grn_lines l ON l.grn_id = g.id
      WHERE g.purchase_order_id = ? AND g.status = 'posted'
      GROUP BY g.id`,
  )
    .bind(poId)
    .all<{ id: string; total_pesewas: number }>();

  let unlinkedGrnTotal = 0;
  let unlinkedGrnCount = 0;
  for (const g of grnRows) {
    if (linkedGrnIds.has(g.id)) continue;
    unlinkedGrnTotal += Math.round(Number(g.total_pesewas || 0));
    unlinkedGrnCount += 1;
  }

  return {
    receivedTotal: procTotal + unlinkedGrnTotal,
    receiptCount: postedReceipts.length + unlinkedGrnCount,
  };
}

function shapeReceipt(
  r: typeof procReceipts.$inferSelect,
  lines: (typeof procReceiptLines.$inferSelect)[],
  poNumber: string | null,
  names: Map<string, string>,
): ProcReceipt {
  const shapedLines: ProcReceiptLine[] = lines
    .sort((a, b) => a.poLineIndex - b.poLineIndex)
    .map((l) => ({
      id: l.id,
      receiptId: l.receiptId,
      poLineIndex: l.poLineIndex,
      description: l.description,
      qtyOrdered: l.qtyOrdered,
      qtyReceived: l.qtyReceived,
      qtyRejected: l.qtyRejected,
      unitPricePesewas: l.unitPricePesewas,
      amountPesewas: l.amountPesewas,
      rejectReason: l.rejectReason,
    }));
  const totalPesewas = shapedLines.reduce((s, l) => s + l.amountPesewas, 0);
  return {
    id: r.id,
    entityId: r.entityId,
    poId: r.poId,
    poNumber,
    receiptNo: r.receiptNo,
    kind: r.kind,
    receivedBy: r.receivedBy,
    receivedByName: nameOf(names, r.receivedBy),
    receivedOn: r.receivedOn,
    deliveryNoteNo: r.deliveryNoteNo,
    notes: r.notes,
    evidenceKey: r.evidenceKey,
    invGrnId: r.invGrnId,
    status: r.status,
    totalPesewas,
    total: cedis(totalPesewas),
    lines: shapedLines,
    createdAt: r.createdAt,
  };
}

export async function listReceipts(env: Env, tree: Tree, email: string, poId: string): Promise<ProcReceiptList> {
  const { po } = await poForUser(env, tree, email, poId);
  const rows = await db(env)
    .select()
    .from(procReceipts)
    .where(eq(procReceipts.poId, poId))
    .orderBy(desc(procReceipts.receivedOn), desc(procReceipts.createdAt));

  const ids = rows.map((r) => r.id);
  const allLines = ids.length
    ? await db(env).select().from(procReceiptLines).where(inArray(procReceiptLines.receiptId, ids))
    : [];
  const byReceipt = new Map<string, (typeof procReceiptLines.$inferSelect)[]>();
  for (const l of allLines) {
    const arr = byReceipt.get(l.receiptId) ?? [];
    arr.push(l);
    byReceipt.set(l.receiptId, arr);
  }
  const names = await nameMap(env, rows.map((r) => r.receivedBy));
  const { receivedTotal } = await postedReceivedStats(env, poId);

  return {
    poId: po.id,
    poNumber: po.number,
    poTotalPesewas: po.total_pesewas,
    receivedTotalPesewas: receivedTotal,
    receipts: rows.map((r) => shapeReceipt(r, byReceipt.get(r.id) ?? [], po.number, names)),
  };
}

export async function createReceipt(
  env: Env,
  tree: Tree,
  email: string,
  poId: string,
  input: ProcReceiptInput,
): Promise<ProcReceipt> {
  const { po, data, access, legalId } = await poForUser(env, tree, email, poId);
  if (!(await canReceiveOrRate(env, tree, email, po, access, legalId))) {
    throw new InvoiceError(
      "Only the Procurement team, Inventory storekeepers/managers, admins, or the requisition requester can record receipts",
      403,
    );
  }
  if (po.status !== "approved" && po.status !== "received") {
    throw new InvoiceError("Receipts can only be recorded against an approved or received purchase order", 409);
  }
  // Strict Segregation of Duties (plan 1.3, rule 5): the buyer who raised the PO does not confirm receipt.
  if (same(po.created_by, email)) {
    throw new InvoiceError(
      "Segregation of duties: the buyer who raised the purchase order cannot confirm receipt",
      403,
    );
  }

  const poLines = Array.isArray(data.lines) ? data.lines : [];
  const kind = input.kind ?? "goods";
  const receivedOn = input.receivedOn || isoToday();
  const receiptId = crypto.randomUUID();
  const now = nowIso();

  const preparedLines: (typeof procReceiptLines.$inferInsert)[] = [];
  let totalReceivedQty = 0;

  for (const raw of input.lines) {
    if (poLines.length > 0 && (raw.poLineIndex < 0 || raw.poLineIndex >= poLines.length)) {
      throw new InvoiceError(`Order line ${raw.poLineIndex + 1} does not exist on this purchase order`);
    }
    const poLine = poLines[raw.poLineIndex];
    const qtyReceived = Number(raw.qtyReceived ?? 0);
    const qtyRejected = Number(raw.qtyRejected ?? 0);
    if (qtyReceived === 0 && qtyRejected === 0) continue;
    const rejectReason = (raw.rejectReason ?? "").trim();
    if (qtyRejected > 0 && !rejectReason) {
      throw new InvoiceError(`Line ${raw.poLineIndex + 1}: give a reason for rejected items`);
    }
    const description = (raw.description ?? "").trim() || poLine?.description || `Line ${raw.poLineIndex + 1}`;
    const qtyOrdered = raw.qtyOrdered !== undefined ? Number(raw.qtyOrdered) : Number(poLine?.qty ?? 0);
    const unitPricePesewas =
      raw.unitPricePesewas !== undefined
        ? raw.unitPricePesewas
        : poLine
          ? toPesewas(poLine.unitPrice || "0")
          : 0;
    const amountPesewas = Math.round(qtyReceived * unitPricePesewas);
    totalReceivedQty += qtyReceived;

    preparedLines.push({
      id: crypto.randomUUID(),
      receiptId,
      poLineIndex: raw.poLineIndex,
      description,
      qtyOrdered,
      qtyReceived,
      qtyRejected,
      unitPricePesewas,
      amountPesewas,
      rejectReason,
    });
  }

  if (!preparedLines.length) {
    throw new InvoiceError("Enter a received or rejected quantity on at least one order line");
  }

  const prefixKind = kind === "service" ? "SCC" : "GRN";
  const receiptNo = await nextNumber(env, tree, po.entity_id, prefixKind);

  const header: typeof procReceipts.$inferInsert = {
    id: receiptId,
    entityId: po.entity_id,
    poId: po.id,
    receiptNo,
    kind,
    receivedBy: email,
    receivedOn,
    deliveryNoteNo: (input.deliveryNoteNo ?? "").trim(),
    notes: (input.notes ?? "").trim(),
    evidenceKey: (input.evidenceKey ?? "").trim(),
    invGrnId: input.invGrnId ?? null,
    status: "posted",
    createdAt: now,
  };

  await db(env).insert(procReceipts).values(header);
  await db(env).insert(procReceiptLines).values(preparedLines);

  if (po.status === "approved" && totalReceivedQty > 0) {
    const nextData: PoData = {
      ...data,
      receivedOn: data.receivedOn || receivedOn,
      receivedNote: data.receivedNote || (input.notes ?? "").trim().slice(0, 300),
    };
    await env.DB.prepare(
      "UPDATE purchase_orders SET status = 'received', data = ?, updated_at = ? WHERE id = ? AND status = 'approved'",
    )
      .bind(JSON.stringify(nextData), now, po.id)
      .run();
  }

  const totalPesewas = preparedLines.reduce((s, l) => s + (l.amountPesewas ?? 0), 0);
  await logActivity(env, {
    unitId: po.entity_id,
    kind: "purchase",
    recordId: po.id,
    action: kind === "service" ? "service_completion" : "goods_receipt",
    summary: `Recorded ${kind === "service" ? "service completion certificate" : "goods receipt"} ${receiptNo} on ${po.number || po.id} (${ghs(totalPesewas)})`,
    actor: email,
  });

  const names = await nameMap(env, [email]);
  return shapeReceipt(
    header as typeof procReceipts.$inferSelect,
    preparedLines as (typeof procReceiptLines.$inferSelect)[],
    po.number,
    names,
  );
}

export async function voidReceipt(env: Env, tree: Tree, email: string, receiptId: string): Promise<ProcReceipt> {
  const [r] = await db(env).select().from(procReceipts).where(eq(procReceipts.id, receiptId)).limit(1);
  if (!r) throw new InvoiceError("No such receipt", 404);
  const { po, access, legalId } = await poForUser(env, tree, email, r.poId);
  if (!isTeam(access, r.entityId) && !isTeam(access, legalId) && !same(r.receivedBy, email)) {
    throw new InvoiceError("Only the receiver or the Procurement team can void a receipt", 403);
  }
  if (r.status === "void") throw new InvoiceError("This receipt is already void", 409);

  await db(env).update(procReceipts).set({ status: "void" }).where(eq(procReceipts.id, receiptId));

  // If no posted receipts remain and no live payment request is linked, revert PO status to approved.
  const { receiptCount } = await postedReceivedStats(env, po.id);
  if (receiptCount === 0 && po.status === "received") {
    const liveExp = await env.DB.prepare(
      "SELECT 1 FROM expenditures WHERE json_extract(data, '$.purchaseOrderId') = ? AND status NOT IN ('cancelled', 'rejected')",
    )
      .bind(po.id)
      .first();
    if (!liveExp) {
      await env.DB.prepare(
        "UPDATE purchase_orders SET status = 'approved', updated_at = ? WHERE id = ? AND status = 'received'",
      )
        .bind(nowIso(), po.id)
        .run();
    }
  }

  await logActivity(env, {
    unitId: r.entityId,
    kind: "purchase",
    recordId: po.id,
    action: "void_receipt",
    summary: `Voided receipt ${r.receiptNo} on ${po.number || po.id}`,
    actor: email,
  });

  const lines = await db(env).select().from(procReceiptLines).where(eq(procReceiptLines.receiptId, receiptId));
  const names = await nameMap(env, [r.receivedBy]);
  return shapeReceipt({ ...r, status: "void" }, lines, po.number, names);
}

// ---- Three-Way Match ----

export interface ThreeWayMatchOptions {
  /**
   * When true, standalone non-procurement POs that were marked `received` via the legacy
   * `/api/purchase-orders/:id/receive` action without a `proc_receipts` row are treated as received
   * at the PO total. Procurement-sourced POs always require a posted receipt or GRN.
   */
  allowLegacyReceivedStatus?: boolean;
}

export async function checkThreeWayMatch(
  env: Env,
  tree: Tree,
  poId: string,
  invoiceAmountPesewas?: number,
  opts: ThreeWayMatchOptions = {},
): Promise<ThreeWayMatchResult> {
  const po = await fetchPo(env, poId);
  if (!po || !tree.byId.has(po.entity_id)) throw new InvoiceError("No such purchase order", 404);

  const poTotal = po.total_pesewas;
  const { policy } = await policyFor(env, tree, po.entity_id);
  const pct = Math.max(0, Number(policy.tolerancePercent) || 0);
  const pctTolerance = Math.round((poTotal * pct) / 100);
  const absTolerance = toPesewas(policy.toleranceAmount || "500.00");
  const tolerancePesewas = Math.min(pctTolerance, absTolerance);

  let { receivedTotal, receiptCount } = await postedReceivedStats(env, poId);

  // Determine invoice amount: caller-supplied, else sum of live linked expenditure requests, else PO total.
  let invoiceTotal: number;
  if (invoiceAmountPesewas !== undefined) {
    invoiceTotal = Math.round(invoiceAmountPesewas);
  } else {
    const { results: exps } = await env.DB.prepare(
      "SELECT data FROM expenditures WHERE json_extract(data, '$.purchaseOrderId') = ? AND status NOT IN ('cancelled', 'rejected')",
    )
      .bind(poId)
      .all<{ data: string }>();
    const linkedSum = exps.reduce((s, e) => {
      const parsed = JSON.parse(e.data || "{}") as { totals?: { requested?: string } };
      return s + toPesewas(parsed.totals?.requested || "0");
    }, 0);
    invoiceTotal = linkedSum > 0 ? linkedSum : poTotal;
  }

  const poData = JSON.parse(po.data || "{}") as PoData;
  const isProcurementPo = Boolean(po.requisition_id || po.event_id || po.framework_id);
  const legacyReceived =
    receiptCount === 0 &&
    Boolean(opts.allowLegacyReceivedStatus) &&
    !isProcurementPo &&
    po.status === "received" &&
    Boolean(poData.receivedOn);

  if (legacyReceived) {
    receivedTotal = poTotal;
    receiptCount = 1;
  }

  if (receiptCount === 0) {
    return {
      matched: false,
      tolerancePesewas,
      poTotal,
      receivedTotal: 0,
      invoiceTotal,
      variancePesewas: invoiceTotal,
      reason: "No posted goods receipt or service completion certificate on this purchase order",
      poId: po.id,
      poNumber: po.number,
      receiptCount: 0,
    };
  }

  // Variance checks both:
  // 1) Invoice vs Received (catches billing for unreceived goods or invoice-to-receipt mismatch)
  // 2) Invoice over PO total (catches billing above the approved order even if over-received)
  const diffFromReceived = Math.abs(invoiceTotal - receivedTotal);
  const overPo = Math.max(0, invoiceTotal - poTotal);
  const variancePesewas = Math.max(diffFromReceived, overPo);
  const matched = variancePesewas <= tolerancePesewas;

  let reason: string;
  if (matched) {
    reason =
      variancePesewas === 0
        ? "Matched: order, receipt, and invoice agree"
        : `Matched within tolerance (${ghs(variancePesewas)} variance; limit ${ghs(tolerancePesewas)})`;
  } else if (diffFromReceived >= overPo) {
    reason = `Invoice (${ghs(invoiceTotal)}) differs from posted receipts (${ghs(receivedTotal)}) by ${ghs(diffFromReceived)}, exceeding tolerance of ${ghs(tolerancePesewas)}`;
  } else {
    reason = `Invoice (${ghs(invoiceTotal)}) exceeds purchase order total (${ghs(poTotal)}) by ${ghs(overPo)}, exceeding tolerance of ${ghs(tolerancePesewas)}`;
  }

  return {
    matched,
    tolerancePesewas,
    poTotal,
    receivedTotal,
    invoiceTotal,
    variancePesewas,
    reason,
    poId: po.id,
    poNumber: po.number,
    receiptCount,
  };
}

export async function getThreeWayMatch(
  env: Env,
  tree: Tree,
  email: string,
  poId: string,
  invoiceAmountRaw?: string,
): Promise<ThreeWayMatchResult> {
  await poForUser(env, tree, email, poId);
  const invoicePesewas = invoiceAmountRaw ? pesewas(invoiceAmountRaw, "Invoice amount", true) : undefined;
  return checkThreeWayMatch(env, tree, poId, invoicePesewas);
}

// ---- Supplier Ratings ----

function shapeRating(
  r: typeof procSupplierRatings.$inferSelect,
  names: Map<string, string>,
  supplierName?: string,
  poNumber?: string | null,
): SupplierRating {
  const average = Math.round(((r.quality + r.timeliness + r.service) / 3) * 10) / 10;
  return {
    id: r.id,
    entityId: r.entityId,
    supplierId: r.supplierId,
    supplierName,
    poId: r.poId,
    poNumber: poNumber ?? null,
    receiptId: r.receiptId,
    quality: r.quality,
    timeliness: r.timeliness,
    service: r.service,
    average,
    comment: r.comment,
    ratedBy: r.ratedBy,
    ratedByName: nameOf(names, r.ratedBy),
    createdAt: r.createdAt,
  };
}

export async function listOrderRatings(env: Env, tree: Tree, email: string, poId: string): Promise<SupplierRatingList> {
  const { po, legalId } = await poForUser(env, tree, email, poId);
  const supplier = await getSupplier(env, tree, legalId, po.supplier_id);
  const rows = await db(env)
    .select()
    .from(procSupplierRatings)
    .where(eq(procSupplierRatings.poId, poId))
    .orderBy(desc(procSupplierRatings.createdAt));

  const names = await nameMap(env, rows.map((r) => r.ratedBy));
  const ratings = rows.map((r) => shapeRating(r, names, supplier?.name, po.number));
  const avg = ratings.length
    ? Math.round((ratings.reduce((s, r) => s + (r.quality + r.timeliness + r.service) / 3, 0) / ratings.length) * 10) / 10
    : null;

  return {
    supplierId: po.supplier_id,
    supplierName: supplier?.name,
    average: avg,
    count: ratings.length,
    ratings,
  };
}

export async function listSupplierRatings(
  env: Env,
  tree: Tree,
  email: string,
  supplierId: string,
): Promise<SupplierRatingList> {
  const supRow = await env.DB.prepare("SELECT entity_id FROM suppliers WHERE id = ?")
    .bind(supplierId)
    .first<{ entity_id: string }>();
  if (!supRow || !tree.byId.has(supRow.entity_id)) throw new InvoiceError("No such supplier", 404);
  const access = await procAccess(env, tree, email);
  if (!access.has(supRow.entity_id)) throw new InvoiceError("No such supplier", 404);

  const supplier = await getSupplier(env, tree, supRow.entity_id, supplierId);
  const rows = await db(env)
    .select()
    .from(procSupplierRatings)
    .where(eq(procSupplierRatings.supplierId, supplierId))
    .orderBy(desc(procSupplierRatings.createdAt));

  const poIds = [...new Set(rows.map((r) => r.poId))];
  const poNumbers = new Map<string, string | null>();
  if (poIds.length) {
    const { results } = await env.DB.prepare(
      `SELECT id, number FROM purchase_orders WHERE id IN (${poIds.map(() => "?").join(",")})`,
    )
      .bind(...poIds)
      .all<{ id: string; number: string | null }>();
    for (const p of results) poNumbers.set(p.id, p.number);
  }

  const names = await nameMap(env, rows.map((r) => r.ratedBy));
  const ratings = rows.map((r) => shapeRating(r, names, supplier?.name, poNumbers.get(r.poId) ?? null));
  const avg = ratings.length
    ? Math.round((ratings.reduce((s, r) => s + (r.quality + r.timeliness + r.service) / 3, 0) / ratings.length) * 10) / 10
    : null;

  return {
    supplierId,
    supplierName: supplier?.name,
    average: avg,
    count: ratings.length,
    ratings,
  };
}

export async function createOrderRating(
  env: Env,
  tree: Tree,
  email: string,
  poId: string,
  input: SupplierRatingInput,
): Promise<SupplierRating> {
  const { po, access, legalId } = await poForUser(env, tree, email, poId);
  if (!(await canReceiveOrRate(env, tree, email, po, access, legalId))) {
    throw new InvoiceError(
      "Only the Procurement team, Inventory storekeepers/managers, admins, or the requisition requester can rate suppliers",
      403,
    );
  }
  const { receiptCount } = await postedReceivedStats(env, poId);
  if (receiptCount === 0 && po.status !== "received" && po.status !== "closed") {
    throw new InvoiceError("Record a goods receipt or service completion certificate before rating the supplier", 409);
  }

  let receiptId: string | null = input.receiptId ?? null;
  if (receiptId) {
    const [rec] = await db(env)
      .select()
      .from(procReceipts)
      .where(and(eq(procReceipts.id, receiptId), eq(procReceipts.poId, poId), eq(procReceipts.status, "posted")))
      .limit(1);
    if (!rec) throw new InvoiceError("The specified receipt was not found on this purchase order", 404);
  }

  const existing = await db(env)
    .select({ ratedBy: procSupplierRatings.ratedBy })
    .from(procSupplierRatings)
    .where(eq(procSupplierRatings.poId, poId));
  if (existing.some((r) => same(r.ratedBy, email))) {
    throw new InvoiceError("You have already rated the supplier for this purchase order", 409);
  }

  const now = nowIso();
  const row: typeof procSupplierRatings.$inferInsert = {
    id: crypto.randomUUID(),
    entityId: legalId,
    supplierId: po.supplier_id,
    poId: po.id,
    receiptId,
    quality: input.quality,
    timeliness: input.timeliness,
    service: input.service,
    comment: (input.comment ?? "").trim(),
    ratedBy: email,
    createdAt: now,
  };

  await db(env).insert(procSupplierRatings).values(row);

  // Ensure proc_vetting row exists, then atomically recompute rating_total and rating_count.
  await vettingOf(env, legalId, po.supplier_id);
  await env.DB.prepare(
    `UPDATE proc_vetting
        SET rating_total = (SELECT COALESCE(ROUND(SUM((quality + timeliness + service) / 3.0), 2), 0) FROM proc_supplier_ratings WHERE supplier_id = ?1),
            rating_count = (SELECT COUNT(*) FROM proc_supplier_ratings WHERE supplier_id = ?1),
            updated_at = ?2
      WHERE supplier_id = ?1`,
  )
    .bind(po.supplier_id, now)
    .run();

  const supplier = await getSupplier(env, tree, legalId, po.supplier_id);
  const avg = Math.round(((input.quality + input.timeliness + input.service) / 3) * 10) / 10;
  await logActivity(env, {
    unitId: legalId,
    kind: "supplier",
    recordId: po.supplier_id,
    action: "rate",
    summary: `Rated ${supplier?.name || po.supplier_id} ${avg}/5 on ${po.number || po.id}`,
    actor: email,
  });

  const names = await nameMap(env, [email]);
  return shapeRating(row as typeof procSupplierRatings.$inferSelect, names, supplier?.name, po.number);
}

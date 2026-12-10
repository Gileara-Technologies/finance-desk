// Centra Procurement Step 3 (docs/PROCUREMENT-0.18-PLAN.md, Section 1.11 & Part 3 Step 3):
// - Quarterly Procurement Report (spend by method, direct purchases with grounds, savings vs estimates,
//   supplier performance averages, expiring frameworks, expiring clearances, overdue PO deliveries)
// - CSV export
// - Idempotent scheduled procurement reminders (proc_reminder_log + notifications + activity log)
import {
  CHECK_LABEL,
  DIRECT_GROUND_LABEL,
  PROC_METHOD_LABEL,
  type CheckKey,
  type DirectGround,
  type EventMethod,
  type ProcQuarterlyReport,
  type ProcReminderKind,
  type ProcReminderSummary,
  type ProcReportDirectPurchase,
  type ProcReportExpiringClearance,
  type ProcReportExpiringFramework,
  type ProcReportOverdueDelivery,
  type ProcReportSpendByMethod,
  type ProcReportSupplierPerf,
} from "@finance-desk/contracts";
import { InvoiceError, isoToday } from "@finance-desk/core";
import { and, eq, inArray, sql } from "drizzle-orm";
import { logActivity } from "../activity";
import {
  procEvents,
  procFrameworks,
  procReceiptLines,
  procReceipts,
  procReminderLog,
  procRequisitions,
  procSupplierRatings,
  procVetting,
} from "../db/procurement";
import type { Env } from "../env";
import { nowIso } from "../http";
import { moduleAtLeast } from "../modules";
import { notify } from "../notify";
import { Tree } from "../units";
import { cedis, db, policyFor, procAccess, teamFor } from "./common";
import { frameworkUsed } from "./frameworks";

const METHODS: EventMethod[] = ["rfq", "rft", "rfp", "direct", "call_off"];

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}

/** Resolve quarter ("YYYY-Q1".."YYYY-Q4") or explicit from/to ISO dates. Defaults to current quarter. */
export function resolvePeriod(quarterRaw?: string, fromRaw?: string, toRaw?: string): {
  quarter: string;
  from: string;
  to: string;
} {
  const q = (quarterRaw ?? "").trim().toUpperCase();
  if (q) {
    const m = /^(\d{4})-Q([1-4])$/.exec(q);
    if (!m) throw new InvoiceError("Quarter must look like 2026-Q1");
    const year = Number(m[1]);
    const idx = Number(m[2]);
    const startMonth = (idx - 1) * 3 + 1;
    const endMonth = startMonth + 2;
    const lastDay = new Date(Date.UTC(year, endMonth, 0)).getUTCDate();
    return {
      quarter: `${year}-Q${idx}`,
      from: `${year}-${String(startMonth).padStart(2, "0")}-01`,
      to: `${year}-${String(endMonth).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`,
    };
  }
  const f = (fromRaw ?? "").trim();
  const t = (toRaw ?? "").trim();
  if (f || t) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || !/^\d{4}-\d{2}-\d{2}$/.test(t)) {
      throw new InvoiceError("Provide both from and to dates as YYYY-MM-DD");
    }
    if (t < f) throw new InvoiceError("End date must be on or after start date");
    return { quarter: `${f}..${t}`, from: f, to: t };
  }
  const today = isoToday();
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const idx = Math.floor((month - 1) / 3) + 1;
  return resolvePeriod(`${year}-Q${idx}`);
}

async function supplierNameMap(env: Env, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const { results } = await env.DB.prepare(
    `SELECT id, name FROM suppliers WHERE id IN (${unique.map(() => "?").join(",")})`,
  )
    .bind(...unique)
    .all<{ id: string; name: string }>();
  return new Map(results.map((r) => [r.id, r.name]));
}

async function receivedPesewasByPo(env: Env, poIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!poIds.length) return out;

  const posted = await db(env)
    .select({ id: procReceipts.id, poId: procReceipts.poId, invGrnId: procReceipts.invGrnId })
    .from(procReceipts)
    .where(and(inArray(procReceipts.poId, poIds), eq(procReceipts.status, "posted")));

  if (posted.length) {
    const rIds = posted.map((r) => r.id);
    const poByReceipt = new Map(posted.map((r) => [r.id, r.poId]));
    const lineRows = await db(env)
      .select({ receiptId: procReceiptLines.receiptId, total: sql<number>`coalesce(sum(${procReceiptLines.amountPesewas}), 0)` })
      .from(procReceiptLines)
      .where(inArray(procReceiptLines.receiptId, rIds))
      .groupBy(procReceiptLines.receiptId);
    for (const row of lineRows) {
      const poId = poByReceipt.get(row.receiptId);
      if (poId) out.set(poId, (out.get(poId) ?? 0) + Number(row.total ?? 0));
    }
  }

  const linkedGrns = new Set(posted.map((r) => r.invGrnId).filter((x): x is string => Boolean(x)));
  const { results: grns } = await env.DB.prepare(
    `SELECT g.id, g.purchase_order_id AS po_id, COALESCE(SUM(ROUND(l.qty_received * l.unit_cost_pesewas)), 0) AS total_pesewas
       FROM inv_grns g
       LEFT JOIN inv_grn_lines l ON l.grn_id = g.id
      WHERE g.purchase_order_id IN (${poIds.map(() => "?").join(",")}) AND g.status = 'posted'
      GROUP BY g.id, g.purchase_order_id`,
  )
    .bind(...poIds)
    .all<{ id: string; po_id: string; total_pesewas: number }>();

  for (const g of grns) {
    if (linkedGrns.has(g.id)) continue;
    out.set(g.po_id, (out.get(g.po_id) ?? 0) + Math.round(Number(g.total_pesewas || 0)));
  }

  return out;
}

export async function quarterlyReport(
  env: Env,
  tree: Tree,
  email: string,
  params: { entityId?: string; quarter?: string; from?: string; to?: string },
): Promise<ProcQuarterlyReport> {
  const access = await procAccess(env, tree, email);
  const privileged = new Map(
    [...access.entries()].filter(([, role]) => moduleAtLeast("procurement", role, "buyer")),
  );
  if (!privileged.size) {
    throw new InvoiceError("Procurement reports are for the Procurement team, approvers, and admins", 403);
  }

  const requestedEntity = (params.entityId ?? "").trim();
  let scopeUnitId: string;
  if (requestedEntity) {
    if (!tree.byId.has(requestedEntity) || !privileged.has(requestedEntity)) {
      throw new InvoiceError("Procurement reports for that company or unit require Procurement team, approver, or admin access", 403);
    }
    scopeUnitId = requestedEntity;
  } else {
    // Prefer the root/holding unit if accessible, else the first accessible unit.
    const rootUnit = [...tree.byId.values()].find((u) => !u.parentId && privileged.has(u.id));
    scopeUnitId = rootUnit ? rootUnit.id : [...privileged.keys()][0];
  }

  const subtreeIds = tree
    .subtree(scopeUnitId)
    .map((u) => u.id)
    .filter((id) => privileged.has(id));
  const legalIds = [...new Set(subtreeIds.map((id) => tree.legalUnit(id).id))];
  const { quarter, from, to } = resolvePeriod(params.quarter, params.from, params.to);
  const today = isoToday();
  const scopeUnit = tree.get(scopeUnitId);

  // 1. Awarded sourcing events in the period
  const allAwarded = subtreeIds.length
    ? await db(env)
        .select()
        .from(procEvents)
        .where(and(inArray(procEvents.entityId, subtreeIds), eq(procEvents.status, "awarded")))
    : [];

  const events = allAwarded.filter((e) => {
    const day = (e.closedAt || e.updatedAt).slice(0, 10);
    return day >= from && day <= to;
  });

  // Load linked requisitions for savings vs estimate
  const reqIds = [...new Set(events.map((e) => e.requisitionId).filter((x): x is string => Boolean(x)))];
  const reqMap = new Map<string, number>();
  if (reqIds.length) {
    const reqs = await db(env)
      .select({ id: procRequisitions.id, estimatePesewas: procRequisitions.estimatePesewas })
      .from(procRequisitions)
      .where(inArray(procRequisitions.id, reqIds));
    for (const r of reqs) reqMap.set(r.id, r.estimatePesewas);
  }

  // Collect all supplier IDs we will need names for
  const methodTotals = new Map<EventMethod, { count: number; totalPesewas: number }>();
  for (const m of METHODS) methodTotals.set(m, { count: 0, totalPesewas: 0 });

  let awardedPesewas = 0;
  let directCount = 0;
  let directPesewas = 0;
  let estimatePesewas = 0;
  let matchedAwardedForSavings = 0;

  const directRaw: typeof events = [];
  for (const e of events) {
    const amt = Number(e.awardPesewas ?? 0);
    awardedPesewas += amt;
    const bucket = methodTotals.get(e.method)!;
    bucket.count += 1;
    bucket.totalPesewas += amt;

    let recDirect = false;
    if (e.recommendation) {
      try {
        const rec = JSON.parse(e.recommendation) as { direct?: boolean };
        recDirect = Boolean(rec.direct);
      } catch {
        recDirect = false;
      }
    }
    const isDirect = e.method === "direct" || recDirect;
    if (isDirect) {
      directCount += 1;
      directPesewas += amt;
      directRaw.push(e);
    }

    if (e.requisitionId && reqMap.has(e.requisitionId)) {
      const est = reqMap.get(e.requisitionId)!;
      if (est > 0) {
        estimatePesewas += est;
        matchedAwardedForSavings += amt;
      }
    }
  }

  const savingsPesewas = estimatePesewas > 0 ? estimatePesewas - matchedAwardedForSavings : 0;
  const savingsPercent = estimatePesewas > 0 ? Math.round((savingsPesewas / estimatePesewas) * 1000) / 10 : 0;
  const directSharePercent = awardedPesewas > 0 ? Math.round((directPesewas / awardedPesewas) * 1000) / 10 : 0;

  const spendByMethod: ProcReportSpendByMethod[] = METHODS.map((m) => {
    const b = methodTotals.get(m)!;
    return {
      method: m,
      label: PROC_METHOD_LABEL[m],
      count: b.count,
      totalPesewas: b.totalPesewas,
      total: cedis(b.totalPesewas),
      sharePercent: awardedPesewas > 0 ? Math.round((b.totalPesewas / awardedPesewas) * 1000) / 10 : 0,
    };
  });

  // 2. Purchase orders in the period (for supplier performance) & active POs (for overdue deliveries)
  const { results: poRows } = subtreeIds.length
    ? await env.DB.prepare(
        `SELECT id, entity_id, number, status, supplier_id, data, total_pesewas, created_at
           FROM purchase_orders
          WHERE entity_id IN (${subtreeIds.map(() => "?").join(",")})
            AND status IN ('approved', 'received', 'closed')`,
      )
        .bind(...subtreeIds)
        .all<{
          id: string;
          entity_id: string;
          number: string | null;
          status: string;
          supplier_id: string;
          data: string;
          total_pesewas: number;
          created_at: string;
        }>()
    : { results: [] };

  // 3. Supplier ratings in the period
  const allRatings = legalIds.length
    ? await db(env).select().from(procSupplierRatings).where(inArray(procSupplierRatings.entityId, legalIds))
    : [];
  const periodRatings = allRatings.filter((r) => {
    const d = r.createdAt.slice(0, 10);
    return d >= from && d <= to;
  });

  // 4. Active frameworks
  const fwRows = legalIds.length
    ? await db(env)
        .select()
        .from(procFrameworks)
        .where(and(inArray(procFrameworks.entityId, legalIds), eq(procFrameworks.status, "active")))
    : [];

  // 5. Approved suppliers' vetting checks
  const vetRows = legalIds.length
    ? await db(env)
        .select()
        .from(procVetting)
        .where(and(inArray(procVetting.entityId, legalIds), eq(procVetting.status, "approved")))
    : [];

  const supNames = await supplierNameMap(env, [
    ...directRaw.map((e) => e.awardSupplierId ?? ""),
    ...poRows.map((p) => p.supplier_id),
    ...periodRatings.map((r) => r.supplierId),
    ...fwRows.map((f) => f.supplierId),
    ...vetRows.map((v) => v.supplierId),
  ]);

  const directPurchases: ProcReportDirectPurchase[] = directRaw.map((e) => {
    const amt = Number(e.awardPesewas ?? 0);
    const g = (e.directGround ?? null) as DirectGround | null;
    return {
      eventId: e.id,
      number: e.number,
      title: e.title,
      supplierId: e.awardSupplierId ?? null,
      supplierName: e.awardSupplierId ? supNames.get(e.awardSupplierId) ?? "(unknown supplier)" : "(unassigned)",
      ground: g,
      groundLabel: g ? DIRECT_GROUND_LABEL[g] : "Fewer quotes than minimum",
      evidence: e.directEvidence || "",
      amountPesewas: amt,
      amount: cedis(amt),
      awardedAt: e.closedAt || e.updatedAt,
    };
  });

  // Build supplier performance map
  const perfMap = new Map<
    string,
    { ordersCount: number; totalSpendPesewas: number; qSum: number; tSum: number; sSum: number; rCount: number }
  >();
  const ensurePerf = (sid: string) => {
    let cur = perfMap.get(sid);
    if (!cur) {
      cur = { ordersCount: 0, totalSpendPesewas: 0, qSum: 0, tSum: 0, sSum: 0, rCount: 0 };
      perfMap.set(sid, cur);
    }
    return cur;
  };
  for (const p of poRows) {
    const day = p.created_at.slice(0, 10);
    if (day < from || day > to) continue;
    const cur = ensurePerf(p.supplier_id);
    cur.ordersCount += 1;
    cur.totalSpendPesewas += p.total_pesewas;
  }
  for (const r of periodRatings) {
    const cur = ensurePerf(r.supplierId);
    cur.qSum += r.quality;
    cur.tSum += r.timeliness;
    cur.sSum += r.service;
    cur.rCount += 1;
  }
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const supplierPerformance: ProcReportSupplierPerf[] = [...perfMap.entries()]
    .map(([supplierId, v]) => ({
      supplierId,
      supplierName: supNames.get(supplierId) ?? "(removed supplier)",
      ordersCount: v.ordersCount,
      totalSpendPesewas: v.totalSpendPesewas,
      totalSpend: cedis(v.totalSpendPesewas),
      avgQuality: v.rCount ? round1(v.qSum / v.rCount) : null,
      avgTimeliness: v.rCount ? round1(v.tSum / v.rCount) : null,
      avgService: v.rCount ? round1(v.sSum / v.rCount) : null,
      avgOverall: v.rCount ? round1((v.qSum + v.tSum + v.sSum) / (3 * v.rCount)) : null,
      ratingCount: v.rCount,
    }))
    .sort((a, b) => b.totalSpendPesewas - a.totalSpendPesewas || b.ratingCount - a.ratingCount);

  // Policies per legal entity
  const policyCache = new Map<string, Awaited<ReturnType<typeof policyFor>>["policy"]>();
  const getPol = async (eid: string) => {
    const lid = tree.legalUnit(eid).id;
    let p = policyCache.get(lid);
    if (!p) {
      p = (await policyFor(env, tree, lid)).policy;
      policyCache.set(lid, p);
    }
    return p;
  };

  // Expiring frameworks (within frameworkWarnDays or >=80% ceiling used)
  const expiringFrameworks: ProcReportExpiringFramework[] = [];
  for (const f of fwRows) {
    const pol = await getPol(f.entityId);
    const usedPesewas = await frameworkUsed(env, f.id);
    const usedPercent = f.ceilingPesewas > 0 ? round1((usedPesewas / f.ceilingPesewas) * 100) : 0;
    const daysRemaining = daysBetween(today, f.endsOn);
    if (daysRemaining <= pol.frameworkWarnDays || usedPercent >= 80) {
      expiringFrameworks.push({
        id: f.id,
        number: f.number,
        title: f.title,
        supplierName: supNames.get(f.supplierId) ?? "(removed supplier)",
        endsOn: f.endsOn,
        daysRemaining,
        ceilingPesewas: f.ceilingPesewas,
        usedPesewas,
        usedPercent,
      });
    }
  }
  expiringFrameworks.sort((a, b) => a.daysRemaining - b.daysRemaining);

  // Expiring supplier clearances (within clearanceWarnDays)
  const expiringClearances: ProcReportExpiringClearance[] = [];
  for (const v of vetRows) {
    const pol = await getPol(v.entityId);
    const checks = JSON.parse(v.checks || "{}") as Partial<Record<CheckKey, { ref?: string; expiresOn?: string }>>;
    for (const [key, c] of Object.entries(checks) as [CheckKey, { ref?: string; expiresOn?: string }][]) {
      if (!c?.expiresOn) continue;
      const daysRemaining = daysBetween(today, c.expiresOn);
      if (daysRemaining <= pol.clearanceWarnDays) {
        expiringClearances.push({
          supplierId: v.supplierId,
          supplierName: supNames.get(v.supplierId) ?? "(removed supplier)",
          check: key,
          checkLabel: CHECK_LABEL[key] ?? key,
          expiresOn: c.expiresOn,
          lapsed: daysRemaining < 0,
          daysRemaining,
        });
      }
    }
  }
  expiringClearances.sort((a, b) => a.daysRemaining - b.daysRemaining);

  // Overdue PO deliveries
  const openPos = poRows.filter((p) => p.status === "approved" || p.status === "received");
  const recMap = await receivedPesewasByPo(
    env,
    openPos.map((p) => p.id),
  );
  const overdueDeliveries: ProcReportOverdueDelivery[] = [];
  for (const p of openPos) {
    const parsed = JSON.parse(p.data || "{}") as { neededBy?: string };
    const neededBy = (parsed.neededBy ?? "").trim();
    if (!neededBy || neededBy >= today) continue;
    const rec = recMap.get(p.id) ?? 0;
    if (p.status === "received" && rec >= p.total_pesewas) continue;
    overdueDeliveries.push({
      poId: p.id,
      poNumber: p.number,
      supplierName: supNames.get(p.supplier_id) ?? "(removed supplier)",
      neededBy,
      daysOverdue: daysBetween(neededBy, today),
      totalPesewas: p.total_pesewas,
      total: cedis(p.total_pesewas),
      receivedPesewas: rec,
      received: cedis(rec),
      status: p.status,
    });
  }
  overdueDeliveries.sort((a, b) => b.daysOverdue - a.daysOverdue);

  return {
    entityId: scopeUnitId,
    entityName: scopeUnit.legalName || scopeUnit.name,
    quarter,
    from,
    to,
    generatedAt: nowIso(),
    totals: {
      awardedCount: events.length,
      awardedPesewas,
      awarded: cedis(awardedPesewas),
      directCount,
      directPesewas,
      direct: cedis(directPesewas),
      directSharePercent,
      estimatePesewas,
      estimate: cedis(estimatePesewas),
      savingsPesewas,
      savings: cedis(savingsPesewas),
      savingsPercent,
    },
    spendByMethod,
    directPurchases,
    supplierPerformance,
    expiringFrameworks,
    expiringClearances,
    overdueDeliveries,
  };
}

// ---- CSV Export ----

function csvCell(v: unknown): string {
  const s = String(v ?? "");
  if (/[",\r\n]/.test(s)) return `"${s.replaceAll('"', '""')}"`;
  return s;
}

function csvRow(cells: unknown[]): string {
  return cells.map(csvCell).join(",");
}

export function quarterlyReportCsv(report: ProcQuarterlyReport): string {
  const lines: string[] = [];
  lines.push(csvRow(["Centra Procurement Quarterly Report", report.entityName, report.quarter, `${report.from} to ${report.to}`]));
  lines.push("");

  lines.push(csvRow(["SUMMARY"]));
  lines.push(csvRow(["Metric", "Value"]));
  lines.push(csvRow(["Awarded Events", report.totals.awardedCount]));
  lines.push(csvRow(["Total Awarded (GHS)", report.totals.awarded]));
  lines.push(csvRow(["Direct Purchases Count", report.totals.directCount]));
  lines.push(csvRow(["Direct Purchases (GHS)", report.totals.direct]));
  lines.push(csvRow(["Direct Share (%)", report.totals.directSharePercent]));
  lines.push(csvRow(["Requisition Estimates (GHS)", report.totals.estimate]));
  lines.push(csvRow(["Savings vs Estimates (GHS)", report.totals.savings]));
  lines.push(csvRow(["Savings (%)", report.totals.savingsPercent]));
  lines.push("");

  lines.push(csvRow(["SPEND BY METHOD"]));
  lines.push(csvRow(["Method", "Count", "Total (GHS)", "Share (%)"]));
  for (const m of report.spendByMethod) {
    lines.push(csvRow([m.label, m.count, m.total, m.sharePercent]));
  }
  lines.push("");

  lines.push(csvRow(["DIRECT PURCHASES"]));
  lines.push(csvRow(["Event No", "Title", "Supplier", "Ground", "Amount (GHS)", "Awarded At", "Evidence"]));
  for (const d of report.directPurchases) {
    lines.push(csvRow([d.number, d.title, d.supplierName, d.groundLabel, d.amount, d.awardedAt, d.evidence]));
  }
  lines.push("");

  lines.push(csvRow(["SUPPLIER PERFORMANCE"]));
  lines.push(csvRow(["Supplier", "Orders", "Total Spend (GHS)", "Ratings", "Quality", "Timeliness", "Service", "Overall"]));
  for (const s of report.supplierPerformance) {
    lines.push(
      csvRow([
        s.supplierName,
        s.ordersCount,
        s.totalSpend,
        s.ratingCount,
        s.avgQuality ?? "",
        s.avgTimeliness ?? "",
        s.avgService ?? "",
        s.avgOverall ?? "",
      ]),
    );
  }
  lines.push("");

  lines.push(csvRow(["EXPIRING OR HIGH-USAGE FRAMEWORKS"]));
  lines.push(csvRow(["Number", "Title", "Supplier", "Ends On", "Days Remaining", "Ceiling (GHS)", "Used (GHS)", "Used (%)"]));
  for (const f of report.expiringFrameworks) {
    lines.push(
      csvRow([
        f.number,
        f.title,
        f.supplierName,
        f.endsOn,
        f.daysRemaining,
        cedis(f.ceilingPesewas),
        cedis(f.usedPesewas),
        f.usedPercent,
      ]),
    );
  }
  lines.push("");

  lines.push(csvRow(["EXPIRING SUPPLIER CLEARANCES"]));
  lines.push(csvRow(["Supplier", "Check", "Expires On", "Status", "Days Remaining"]));
  for (const c of report.expiringClearances) {
    lines.push(csvRow([c.supplierName, c.checkLabel, c.expiresOn, c.lapsed ? "Expired" : "Expiring", c.daysRemaining]));
  }
  lines.push("");

  lines.push(csvRow(["OVERDUE PO DELIVERIES"]));
  lines.push(csvRow(["PO Number", "Supplier", "Needed By", "Days Overdue", "Order Total (GHS)", "Received (GHS)", "Status"]));
  for (const o of report.overdueDeliveries) {
    lines.push(csvRow([o.poNumber ?? o.poId, o.supplierName, o.neededBy, o.daysOverdue, o.total, o.received, o.status]));
  }

  return `${lines.join("\r\n")}\r\n`;
}

// ---- Idempotent Scheduled Procurement Reminders ----

async function claimReminder(
  env: Env,
  entityId: string,
  kind: ProcReminderKind,
  targetId: string,
  periodKey: string,
): Promise<boolean> {
  const rows = await db(env)
    .insert(procReminderLog)
    .values({
      id: crypto.randomUUID(),
      entityId,
      kind,
      targetId,
      periodKey,
      sentAt: nowIso(),
    })
    .onConflictDoNothing()
    .returning({ id: procReminderLog.id });
  return rows.length > 0;
}

async function hasReminderBeenSent(
  env: Env,
  entityId: string,
  kind: ProcReminderKind,
  targetId: string,
  periodKey: string,
): Promise<boolean> {
  const rows = await db(env)
    .select({ id: procReminderLog.id })
    .from(procReminderLog)
    .where(
      and(
        eq(procReminderLog.entityId, entityId),
        eq(procReminderLog.kind, kind),
        eq(procReminderLog.targetId, targetId),
        eq(procReminderLog.periodKey, periodKey),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export async function runProcurementReminders(
  env: Env,
  opts: { today?: string; entityIds?: string[]; dryRun?: boolean } = {},
): Promise<ProcReminderSummary> {
  const today = opts.today ?? isoToday();
  const dryRun = Boolean(opts.dryRun);
  const tree = await Tree.load(env);
  const allowedSet = opts.entityIds ? new Set(opts.entityIds) : null;
  const allowedLegalSet = opts.entityIds
    ? new Set(opts.entityIds.filter((id) => tree.byId.has(id)).map((id) => tree.legalUnit(id).id))
    : null;
  const inScope = (eid: string) => tree.byId.has(eid) && (!allowedSet || allowedSet.has(eid) || allowedSet.has(tree.legalUnit(eid).id));
  const inLegalScope = (eid: string) => tree.byId.has(eid) && (!allowedLegalSet || allowedLegalSet.has(tree.legalUnit(eid).id));

  const items: ProcReminderSummary["items"] = [];
  const byKind: Record<string, number> = {};
  let sent = 0;
  let skipped = 0;

  const policyCache = new Map<string, Awaited<ReturnType<typeof policyFor>>["policy"]>();
  const getPol = async (eid: string) => {
    const lid = tree.legalUnit(eid).id;
    let p = policyCache.get(lid);
    if (!p) {
      p = (await policyFor(env, tree, lid)).policy;
      policyCache.set(lid, p);
    }
    return p;
  };

  const record = async (
    kind: ProcReminderKind,
    entityId: string,
    targetId: string,
    periodKey: string,
    title: string,
    body: string,
    link: string,
    extraRecipients: string[] = [],
  ) => {
    if (dryRun) {
      const alreadySent = await hasReminderBeenSent(env, entityId, kind, targetId, periodKey);
      if (alreadySent) {
        skipped += 1;
      } else {
        byKind[kind] = (byKind[kind] ?? 0) + 1;
      }
      items.push({ kind, entityId, targetId, periodKey, title, sent: false });
      return;
    }
    const claimed = await claimReminder(env, entityId, kind, targetId, periodKey);
    if (claimed) {
      sent += 1;
      byKind[kind] = (byKind[kind] ?? 0) + 1;
      const recipients = [...new Set([...(await teamFor(env, tree, entityId)), ...extraRecipients])];
      if (recipients.length) {
        await notify(env, recipients, {
          unitId: entityId,
          kind: "procurement",
          recordId: targetId,
          title: `Reminder: ${title}`,
          body,
          link,
        });
      }
      await logActivity(env, {
        unitId: entityId,
        kind: "purchase",
        recordId: targetId,
        action: kind,
        summary: title,
        actor: "system",
      });
    } else {
      skipped += 1;
    }
    items.push({ kind, entityId, targetId, periodKey, title, sent: claimed });
  };

  // 1. Expiring / expired supplier clearances
  const vetRows = await db(env).select().from(procVetting).where(eq(procVetting.status, "approved"));
  const scopedVet = vetRows.filter((v) => inLegalScope(v.entityId));
  const fwRows = await db(env).select().from(procFrameworks).where(eq(procFrameworks.status, "active"));
  const scopedFw = fwRows.filter((f) => inLegalScope(f.entityId));

  const { results: poRows } = await env.DB.prepare(
    "SELECT id, entity_id, number, status, supplier_id, data, total_pesewas, created_by FROM purchase_orders WHERE status IN ('approved', 'received')",
  ).all<{
    id: string;
    entity_id: string;
    number: string | null;
    status: string;
    supplier_id: string;
    data: string;
    total_pesewas: number;
    created_by: string;
  }>();
  const scopedPos = poRows.filter((p) => inScope(p.entity_id));

  const supNames = await supplierNameMap(env, [
    ...scopedVet.map((v) => v.supplierId),
    ...scopedFw.map((f) => f.supplierId),
    ...scopedPos.map((p) => p.supplier_id),
  ]);

  for (const v of scopedVet) {
    const pol = await getPol(v.entityId);
    const checks = JSON.parse(v.checks || "{}") as Partial<Record<CheckKey, { ref?: string; expiresOn?: string }>>;
    const sName = supNames.get(v.supplierId) ?? v.supplierId;
    for (const [key, c] of Object.entries(checks) as [CheckKey, { ref?: string; expiresOn?: string }][]) {
      if (!c?.expiresOn) continue;
      const days = daysBetween(today, c.expiresOn);
      if (days > pol.clearanceWarnDays) continue;
      const kind: ProcReminderKind = days < 0 ? "clearance_expired" : "clearance_expiring";
      const label = CHECK_LABEL[key] ?? key;
      const title =
        days < 0
          ? `${sName}: ${label} expired on ${c.expiresOn}`
          : `${sName}: ${label} expires in ${days} day${days === 1 ? "" : "s"} (${c.expiresOn})`;
      await record(
        kind,
        v.entityId,
        `${v.supplierId}:${key}`,
        c.expiresOn,
        title,
        "Request a renewed clearance before placing new awards above the threshold.",
        "next/procurement/suppliers",
      );
    }
  }

  // 2. Expiring frameworks & >=80% ceiling used
  for (const f of scopedFw) {
    const pol = await getPol(f.entityId);
    const days = daysBetween(today, f.endsOn);
    const sName = supNames.get(f.supplierId) ?? f.supplierId;
    if (days <= pol.frameworkWarnDays) {
      const title =
        days < 0
          ? `Framework ${f.number} (${f.title} — ${sName}) ended on ${f.endsOn}`
          : `Framework ${f.number} (${f.title} — ${sName}) expires in ${days} day${days === 1 ? "" : "s"}`;
      await record(
        "framework_expiring",
        f.entityId,
        f.id,
        f.endsOn,
        title,
        "Plan renewal or a new competitive tender before the agreement lapses.",
        "next/procurement/frameworks",
      );
    }
    const used = await frameworkUsed(env, f.id);
    if (f.ceilingPesewas > 0 && used >= f.ceilingPesewas * 0.8) {
      const pct = Math.round((used / f.ceilingPesewas) * 100);
      const band = `${Math.min(100, Math.floor(pct / 10) * 10)}pct`;
      await record(
        "framework_ceiling",
        f.entityId,
        f.id,
        band,
        `Framework ${f.number} (${f.title}) has reached ${pct}% of its ceiling`,
        `Used ${cedis(used)} of GHS ${cedis(f.ceilingPesewas)}.`,
        "next/procurement/frameworks",
      );
    }
  }

  // 3. Overdue PO deliveries
  const recMap = await receivedPesewasByPo(
    env,
    scopedPos.map((p) => p.id),
  );
  for (const p of scopedPos) {
    const parsed = JSON.parse(p.data || "{}") as { neededBy?: string };
    const neededBy = (parsed.neededBy ?? "").trim();
    if (!neededBy || neededBy >= today) continue;
    const rec = recMap.get(p.id) ?? 0;
    if (p.status === "received" && rec >= p.total_pesewas) continue;
    const daysOverdue = daysBetween(neededBy, today);
    const sName = supNames.get(p.supplier_id) ?? p.supplier_id;
    await record(
      "overdue_delivery",
      p.entity_id,
      p.id,
      neededBy,
      `Purchase order ${p.number || p.id} (${sName}) is ${daysOverdue} day${daysOverdue === 1 ? "" : "s"} overdue`,
      `Needed by ${neededBy}. Follow up with the supplier or record the delivery receipt.`,
      "next/procurement/orders",
      p.created_by ? [p.created_by] : [],
    );
  }

  // 4. Emergency purchases pending ratification past emergencyDays
  const emergEvents = await db(env)
    .select()
    .from(procEvents)
    .where(and(eq(procEvents.directGround, "emergency"), inArray(procEvents.status, ["draft", "open", "evaluation", "pending"])));
  for (const e of emergEvents) {
    if (!inScope(e.entityId)) continue;
    const pol = await getPol(e.entityId);
    const createdDay = e.createdAt.slice(0, 10);
    const age = daysBetween(createdDay, today);
    if (age >= pol.emergencyDays) {
      await record(
        "emergency_ratification",
        e.entityId,
        e.id,
        createdDay,
        `Emergency purchase ${e.number} (${e.title}) is awaiting ratification after ${age} days`,
        `Policy requires ratification within ${pol.emergencyDays} working days.`,
        `next/procurement/sourcing/${e.id}`,
      );
    }
  }

  return {
    ranAt: nowIso(),
    sent,
    skipped,
    byKind,
    items,
  };
}

export async function getProcurementReminders(
  env: Env,
  tree: Tree,
  email: string,
  entityId?: string,
  opts: { dryRun?: boolean } = {},
): Promise<ProcReminderSummary> {
  const access = await procAccess(env, tree, email);
  const privileged = new Map(
    [...access.entries()].filter(([, role]) => moduleAtLeast("procurement", role, "buyer")),
  );
  if (!privileged.size) {
    throw new InvoiceError("Procurement reminders are for the Procurement team, approvers, and admins", 403);
  }
  let entityIds: string[];
  if (entityId && entityId.trim()) {
    if (!tree.byId.has(entityId) || !privileged.has(entityId)) {
      throw new InvoiceError("Procurement reminders for that company or unit require Procurement team, approver, or admin access", 403);
    }
    entityIds = tree
      .subtree(entityId)
      .map((u) => u.id)
      .filter((id) => privileged.has(id));
  } else {
    entityIds = [...privileged.keys()];
  }
  return runProcurementReminders(env, { entityIds, dryRun: Boolean(opts.dryRun) });
}

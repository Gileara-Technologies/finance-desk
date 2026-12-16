// Stage 1 (T0) Procurement, Inventory, Projects, and Org read-only tools.
// Every tool enforces tenant/company scope via AgentRuntimeContext, mirrors the matching REST
// route's role check, returns whitelisted fields only, caps rows at 10 with totalCount/truncated,
// formats currency amounts server-side (GHS default), and declares touchesVault: false.
import { listActivity } from "../../activity";
import { listEmployees } from "../../hr/people";
import { moduleAtLeast } from "../../modules";
import { listNotifications } from "../../notify";
import { orgView } from "../../org";
import { listSuppliers } from "../../payables";
import { getEvent, listEvents } from "../../procurement/events";
import { listFrameworks } from "../../procurement/frameworks";
import { listRequisitions } from "../../procurement/requisitions";
import { listProcSuppliers } from "../../procurement/suppliers";
import { listOrders } from "../../purchase-orders";
import { toPesewas } from "../../receipts";
import { atLeast } from "../../units";
import { escapeSqlLike, type AgentRuntimeContext } from "../context";
import type { ToolExecutionResult } from "../types";
import {
  capRows,
  cleanLimit,
  cleanLower,
  cleanQuery,
  formatMoney,
  formatPesewas,
  readDenied,
  readError,
  readOk,
  type Stage1ReadTool,
} from "./read-helpers";

const ok = null;

const requiresProcAccess = (ctx: AgentRuntimeContext) =>
  ctx.mods.procurement && ctx.procRole ? ok : "Centra Procurement access in this company is needed for this data";

const requiresInvAccess = (ctx: AgentRuntimeContext) =>
  ctx.mods.inventory && ctx.invRole ? ok : "Centra Inventory access in this company is needed for this data";

const requiresPmAccess = (ctx: AgentRuntimeContext) =>
  ctx.mods.projects && ctx.pmRole ? ok : "Centra Projects access in this company is needed for this data";

const requiresSuppliersAccess = (ctx: AgentRuntimeContext) =>
  (ctx.mods.procurement && ctx.procRole) || (ctx.hasFinanceAccess && ctx.unitIds.length > 0)
    ? ok
    : "Procurement or Finance access in this company is needed to view suppliers";

const requiresOrdersAccess = (ctx: AgentRuntimeContext) =>
  (ctx.mods.procurement && ctx.procRole) || (ctx.hasFinanceAccess && ctx.unitIds.length > 0)
    ? ok
    : "Procurement or Finance access in this company is needed to view purchase orders";

const requiresAssetsAccess = (ctx: AgentRuntimeContext) =>
  (ctx.mods.inventory && ctx.invRole) || (ctx.hasFinanceAccess && ctx.unitIds.length > 0 && atLeast(ctx.financeRole, "finance"))
    ? ok
    : "Inventory access or the Finance team role in this company is needed to view fixed assets";

// ================================================================================================
// PROCUREMENT
// ================================================================================================

// ---- 1. list_requisitions ----

export async function toolListRequisitions(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresProcAccess(ctx);
  if (denied) return readDenied("list_requisitions", "List requisitions", denied);

  const status = cleanLower(args.status, 30);
  const query = cleanLower(args.query, 80);
  const limit = cleanLimit(args.limit);

  const res = await listRequisitions(ctx.env, ctx.tree, ctx.email);
  const scoped = res.requisitions.filter((r) => ctx.unitIds.includes(r.entityId) || ctx.tree.legalUnit(r.entityId).id === ctx.legalId);
  const filtered = scoped.filter((r) => {
    if (status && r.status.toLowerCase() !== status) return false;
    if (query) {
      const hay = `${r.number || "draft"} ${r.title} ${r.category} ${r.requestedBy} ${r.entityName}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  const totalEstimatePesewas = filtered.reduce((s, r) => s + toPesewas(r.estimate), 0);
  const capped = capRows(
    filtered.map((r) => ({
      number: r.number || "DRAFT",
      title: r.title,
      company: r.entityName,
      category: r.category,
      method: r.method,
      status: r.status,
      estimate: formatMoney(r.estimate, "GHS"),
      neededBy: r.neededBy,
      requestedBy: r.requestedByName || r.requestedBy,
    })),
    limit,
  );

  return readOk(
    "list_requisitions",
    "Procurement requisitions",
    `Found ${capped.totalCount} requisition${capped.totalCount === 1 ? "" : "s"} · total est. ${formatPesewas(totalEstimatePesewas)}`,
    {
      totalEstimate: formatPesewas(totalEstimatePesewas),
      count: capped.count,
      totalCount: capped.totalCount,
      truncated: capped.truncated,
      requisitions: capped.items,
    },
  );
}

// ---- 2. list_rfqs_and_quotes (with server-computed side-by-side quote comparison) ----

export async function toolListRfqsAndQuotes(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresProcAccess(ctx);
  if (denied) return readDenied("list_rfqs_and_quotes", "RFQs and supplier quotes", denied);

  const eventRef = cleanQuery(args.eventNumber ?? args.eventId, 80);
  const status = cleanLower(args.status, 30);
  const query = cleanLower(args.query, 80);
  const limit = cleanLimit(args.limit);

  const res = await listEvents(ctx.env, ctx.tree, ctx.email);
  const scoped = res.events.filter((e) => ctx.unitIds.includes(e.entityId) || ctx.tree.legalUnit(e.entityId).id === ctx.legalId);

  // Side-by-side quote comparison mode when a specific RFQ/event number or ID is requested.
  if (eventRef) {
    const refLower = eventRef.toLowerCase();
    const match = scoped.find((e) => e.id === eventRef || (e.number && e.number.toLowerCase() === refLower));
    if (!match) {
      return readError("list_rfqs_and_quotes", "Quote comparison", "not_found", `No sourcing event matching "${eventRef}" was found in this company.`);
    }
    const detail = await getEvent(ctx.env, ctx.tree, ctx.email, match.id);
    const responsivePriced = detail.bids.filter((b) => b.responsive && b.amount);
    const amounts = responsivePriced.map((b) => toPesewas(b.amount)).filter((n) => n > 0);
    const lowestPesewas = amounts.length ? Math.min(...amounts) : null;
    const highestPesewas = amounts.length ? Math.max(...amounts) : null;
    const avgPesewas = amounts.length ? Math.round(amounts.reduce((s, n) => s + n, 0) / amounts.length) : null;
    const estimatePesewas = detail.estimate ? toPesewas(detail.estimate) : null;
    const savingsVsEstimatePesewas =
      estimatePesewas !== null && lowestPesewas !== null ? estimatePesewas - lowestPesewas : null;

    const comparisonRows = detail.bids.map((b) => {
      const bidPesewas = b.amount ? toPesewas(b.amount) : null;
      const diffFromLowest =
        bidPesewas !== null && lowestPesewas !== null ? bidPesewas - lowestPesewas : null;
      return {
        supplier: b.supplierName,
        supplierStatus: b.supplierStatus,
        supplierRating: b.supplierRating,
        responsive: b.responsive,
        amount: b.amount ? formatMoney(b.amount, "GHS") : "Hidden until technical scoring completes",
        diffFromLowest: diffFromLowest !== null ? formatPesewas(diffFromLowest) : null,
        receivedOn: b.receivedOn,
        reference: b.reference,
        technicalScore: b.technical,
        priceScore: b.priceScore,
        totalScore: b.total,
        rank: b.rank,
      };
    });
    const cappedBids = capRows(comparisonRows, limit);

    return readOk(
      "list_rfqs_and_quotes",
      `Quote comparison ${detail.number}`,
      `${detail.number} (${detail.title}): ${cappedBids.totalCount} bid${cappedBids.totalCount === 1 ? "" : "s"}${lowestPesewas !== null ? `, lowest ${formatPesewas(lowestPesewas)}` : ""}`,
      {
        mode: "comparison",
        event: {
          number: detail.number,
          title: detail.title,
          method: detail.method,
          status: detail.status,
          closesOn: detail.closesOn,
          estimate: detail.estimate ? formatMoney(detail.estimate, "GHS") : null,
          minQuotesRequired: detail.minQuotes,
          responsiveBidsCount: responsivePriced.length,
          orderNumber: detail.orderNumber,
          warnings: detail.warnings,
        },
        totals: {
          lowestBid: lowestPesewas !== null ? formatPesewas(lowestPesewas) : null,
          highestBid: highestPesewas !== null ? formatPesewas(highestPesewas) : null,
          averageBid: avgPesewas !== null ? formatPesewas(avgPesewas) : null,
          savingsVsEstimate: savingsVsEstimatePesewas !== null ? formatPesewas(savingsVsEstimatePesewas) : null,
        },
        count: cappedBids.count,
        totalCount: cappedBids.totalCount,
        truncated: cappedBids.truncated,
        bids: cappedBids.items,
      },
    );
  }

  const filtered = scoped.filter((e) => {
    if (status && e.status.toLowerCase() !== status) return false;
    if (query) {
      const hay = `${e.number} ${e.title} ${e.method} ${e.category} ${e.requisitionNumber || ""}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  const capped = capRows(
    filtered.map((e) => ({
      number: e.number,
      title: e.title,
      method: e.method,
      status: e.status,
      closesOn: e.closesOn,
      estimate: e.estimate ? formatMoney(e.estimate, "GHS") : null,
      minQuotes: e.minQuotes,
      orderNumber: e.orderNumber,
    })),
    limit,
  );

  return readOk(
    "list_rfqs_and_quotes",
    "RFQs and sourcing events",
    `Found ${capped.totalCount} sourcing event${capped.totalCount === 1 ? "" : "s"}${capped.truncated ? ` (showing ${capped.count})` : ""}`,
    {
      mode: "list",
      count: capped.count,
      totalCount: capped.totalCount,
      truncated: capped.truncated,
      events: capped.items,
    },
  );
}

// ---- 3. list_suppliers ----

export async function toolListSuppliers(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresSuppliersAccess(ctx);
  if (denied) return readDenied("list_suppliers", "Suppliers", denied);

  const status = cleanLower(args.status, 30);
  const query = cleanLower(args.query, 80);
  const limit = cleanLimit(args.limit);

  if (ctx.mods.procurement && ctx.procRole) {
    const res = await listProcSuppliers(ctx.env, ctx.tree, ctx.email, ctx.legalId);
    const filtered = res.suppliers.filter((s) => {
      if (status && s.status.toLowerCase() !== status) return false;
      if (query) {
        const hay = `${s.name} ${s.status}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
    // Whitelist ONLY non-sensitive fields (NEVER bank account numbers or TIN).
    const capped = capRows(
      filtered.map((s) => ({
        name: s.name,
        status: s.status,
        rating: s.rating,
        ratingCount: s.ratingCount,
        expiringChecksCount: s.expiring.length,
        active: s.active,
      })),
      limit,
    );
    return readOk(
      "list_suppliers",
      "Suppliers",
      `Found ${capped.totalCount} supplier${capped.totalCount === 1 ? "" : "s"}${capped.truncated ? ` (showing ${capped.count})` : ""}`,
      { count: capped.count, totalCount: capped.totalCount, truncated: capped.truncated, suppliers: capped.items },
    );
  }

  const res = await listSuppliers(ctx.env, ctx.tree, ctx.unitId, false);
  const filtered = res.suppliers.filter((s) => {
    if (!query) return true;
    return `${s.name} ${s.email || ""}`.toLowerCase().includes(query);
  });
  const capped = capRows(
    filtered.map((s) => ({
      name: s.name,
      active: s.active,
      hasBankOnFile: Boolean(s.bankAccountNumber),
      hasMomoOnFile: Boolean(s.momoNumber),
    })),
    limit,
  );
  return readOk(
    "list_suppliers",
    "Suppliers",
    `Found ${capped.totalCount} supplier${capped.totalCount === 1 ? "" : "s"}${capped.truncated ? ` (showing ${capped.count})` : ""}`,
    { count: capped.count, totalCount: capped.totalCount, truncated: capped.truncated, suppliers: capped.items },
  );
}

// ---- 4. list_frameworks ----

export async function toolListFrameworks(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresProcAccess(ctx);
  if (denied) return readDenied("list_frameworks", "Framework agreements", denied);

  const status = cleanLower(args.status, 30);
  const query = cleanLower(args.query, 80);
  const limit = cleanLimit(args.limit);

  const res = await listFrameworks(ctx.env, ctx.tree, ctx.email);
  const scoped = res.frameworks.filter((f) => f.entityId === ctx.legalId || ctx.unitIds.includes(f.entityId));
  const filtered = scoped.filter((f) => {
    if (status === "live") {
      if (!f.live) return false;
    } else if (status && f.status.toLowerCase() !== status) {
      return false;
    }
    if (query) {
      const hay = `${f.number} ${f.title} ${f.supplierName} ${f.category}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  const capped = capRows(
    filtered.map((f) => ({
      number: f.number,
      title: f.title,
      supplier: f.supplierName,
      category: f.category,
      status: f.status,
      live: f.live,
      startsOn: f.startsOn,
      endsOn: f.endsOn,
      perOrderLimit: formatMoney(f.perOrder, "GHS"),
      ceiling: formatMoney(f.ceiling, "GHS"),
      used: formatMoney(f.used, "GHS"),
      remaining: formatMoney(f.remaining, "GHS"),
      callOffs: f.callOffs,
      warnings: f.warnings,
    })),
    limit,
  );

  return readOk(
    "list_frameworks",
    "Framework agreements",
    `Found ${capped.totalCount} framework agreement${capped.totalCount === 1 ? "" : "s"}${capped.truncated ? ` (showing ${capped.count})` : ""}`,
    { count: capped.count, totalCount: capped.totalCount, truncated: capped.truncated, frameworks: capped.items },
  );
}

// ---- 5. list_purchase_orders ----

export async function toolListPurchaseOrders(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresOrdersAccess(ctx);
  if (denied) return readDenied("list_purchase_orders", "Purchase orders", denied);

  const status = cleanLower(args.status, 30);
  const query = cleanLower(args.query, 80);
  const limit = cleanLimit(args.limit);

  const res = await listOrders(ctx.env, ctx.tree, ctx.unitId);
  const filtered = res.orders.filter((o) => {
    if (status && o.status.toLowerCase() !== status) return false;
    if (query) {
      const hay = `${o.number || "draft"} ${o.supplier?.name || ""} ${o.status}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  const totalValuePesewas = filtered.reduce((s, o) => s + toPesewas(o.total), 0);
  const capped = capRows(
    filtered.map((o) => ({
      number: o.number || "DRAFT",
      supplier: o.supplier?.name ?? "(Unknown supplier)",
      status: o.status,
      total: formatMoney(o.total, "GHS"),
      requested: formatMoney(o.requested, "GHS"),
      paid: formatMoney(o.paid, "GHS"),
      expectedBy: o.neededBy || null,
      updatedAt: o.updatedAt,
    })),
    limit,
  );

  return readOk(
    "list_purchase_orders",
    "Purchase orders",
    `Found ${capped.totalCount} purchase order${capped.totalCount === 1 ? "" : "s"} · total ${formatPesewas(totalValuePesewas)}`,
    {
      totalValue: formatPesewas(totalValuePesewas),
      count: capped.count,
      totalCount: capped.totalCount,
      truncated: capped.truncated,
      orders: capped.items,
    },
  );
}

// ================================================================================================
// INVENTORY
// ================================================================================================

// ---- 6. search_inventory ----

export async function toolSearchInventory(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresInvAccess(ctx);
  if (denied) return readDenied("search_inventory", "Search inventory", denied);

  const query = cleanLower(args.query, 80);
  const lowStockOnly = Boolean(args.lowStockOnly);
  const limit = cleanLimit(args.limit);
  const clauses = ["l.entity_id = ?"];
  const binds: unknown[] = [ctx.legalId];

  if (query) {
    const like = `%${escapeSqlLike(query)}%`;
    clauses.push("(lower(i.sku) LIKE ? ESCAPE '!' OR lower(i.name) LIKE ? ESCAPE '!' OR lower(w.name) LIKE ? ESCAPE '!')");
    binds.push(like, like, like);
  }

  const { results } = await ctx.env.DB.prepare(
    `SELECT i.sku, i.name AS item_name, w.name AS warehouse_name,
            u.abbreviation AS unit_abbr, l.qty_on_hand, l.qty_reserved,
            l.reorder_point, i.reorder_point AS item_reorder_point, i.cost_wavg_pesewas
     FROM inv_stock_levels l
     JOIN inv_items i ON i.id = l.item_id
     JOIN inv_warehouses w ON w.id = l.warehouse_id
     LEFT JOIN inv_units u ON u.id = i.unit_id
     WHERE ${clauses.join(" AND ")}
     ORDER BY l.qty_on_hand ASC, i.name ASC
     LIMIT 200`,
  )
    .bind(...binds)
    .all<{
      sku: string;
      item_name: string;
      warehouse_name: string;
      unit_abbr: string | null;
      qty_on_hand: number;
      qty_reserved: number;
      reorder_point: number;
      item_reorder_point: number;
      cost_wavg_pesewas: number;
    }>();

  let items = results.map((r) => {
    const reorderPoint = r.reorder_point > 0 ? r.reorder_point : r.item_reorder_point;
    const lowStock = (reorderPoint > 0 && r.qty_on_hand <= reorderPoint) || r.qty_on_hand <= 0;
    const valuePesewas = Math.round(r.qty_on_hand * (r.cost_wavg_pesewas || 0));
    return {
      sku: r.sku,
      name: r.item_name,
      warehouse: r.warehouse_name,
      qtyOnHand: r.qty_on_hand,
      qtyAvailable: Math.max(0, Number((r.qty_on_hand - r.qty_reserved).toFixed(4))),
      unit: r.unit_abbr || "pcs",
      reorderPoint,
      lowStock,
      stockValue: formatPesewas(valuePesewas),
    };
  });

  if (lowStockOnly) items = items.filter((i) => i.lowStock);
  const capped = capRows(items, limit);
  const filterDesc = [lowStockOnly && "low stock", query && `"${query}"`].filter(Boolean).join(", ");
  return readOk(
    "search_inventory",
    "Search inventory",
    `Found ${capped.totalCount} stock item${capped.totalCount === 1 ? "" : "s"}${filterDesc ? ` (${filterDesc})` : ""}${capped.truncated ? ` (showing ${capped.count})` : ""}`,
    { count: capped.count, totalCount: capped.totalCount, truncated: capped.truncated, items: capped.items },
  );
}

// ---- 7. list_stock_movements ----

export async function toolListStockMovements(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresInvAccess(ctx);
  if (denied) return readDenied("list_stock_movements", "Stock movements and GRNs", denied);

  const view = cleanLower(args.view, 20) || "movements";
  const query = cleanLower(args.query, 80);
  const limit = cleanLimit(args.limit);

  if (view === "grns") {
    const clauses = ["g.entity_id = ?"];
    const binds: unknown[] = [ctx.legalId];
    if (query) {
      const like = `%${escapeSqlLike(query)}%`;
      clauses.push("(lower(g.grn_no) LIKE ? ESCAPE '!' OR lower(g.supplier_name) LIKE ? ESCAPE '!' OR lower(COALESCE(w.name, '')) LIKE ? ESCAPE '!')");
      binds.push(like, like, like);
    }
    const whereSql = clauses.join(" AND ");
    const [countRow, listRes] = await Promise.all([
      ctx.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM inv_grns g LEFT JOIN inv_warehouses w ON w.id = g.warehouse_id WHERE ${whereSql}`)
        .bind(...binds)
        .first<{ cnt: number }>(),
      ctx.env.DB.prepare(
        `SELECT g.grn_no, g.supplier_name, g.status, g.received_on, g.delivery_note_no, w.name AS warehouse_name
         FROM inv_grns g
         LEFT JOIN inv_warehouses w ON w.id = g.warehouse_id
         WHERE ${whereSql}
         ORDER BY g.received_on DESC, g.created_at DESC
         LIMIT ?`,
      )
        .bind(...binds, limit)
        .all<{
          grn_no: string;
          supplier_name: string;
          status: string;
          received_on: string;
          delivery_note_no: string;
          warehouse_name: string | null;
        }>(),
    ]);
    const totalCount = Number(countRow?.cnt ?? listRes.results.length);
    const grns = listRes.results.map((r) => ({
      grnNo: r.grn_no,
      supplier: r.supplier_name,
      warehouse: r.warehouse_name || "",
      status: r.status,
      receivedOn: r.received_on,
      deliveryNoteNo: r.delivery_note_no,
    }));
    const truncated = totalCount > grns.length;
    return readOk(
      "list_stock_movements",
      "Goods receipt notes (GRNs)",
      `Found ${totalCount} GRN${totalCount === 1 ? "" : "s"}${truncated ? ` (showing ${grns.length})` : ""}`,
      { view: "grns", count: grns.length, totalCount, truncated, grns },
    );
  }

  const clauses = ["m.entity_id = ?"];
  const binds: unknown[] = [ctx.legalId];
  if (query) {
    const like = `%${escapeSqlLike(query)}%`;
    clauses.push("(lower(COALESCE(i.sku, '')) LIKE ? ESCAPE '!' OR lower(COALESCE(i.name, '')) LIKE ? ESCAPE '!' OR lower(COALESCE(w.name, '')) LIKE ? ESCAPE '!' OR lower(m.movement_type) LIKE ? ESCAPE '!')");
    binds.push(like, like, like, like);
  }
  const whereSql = clauses.join(" AND ");
  const [countRow, listRes] = await Promise.all([
    ctx.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM inv_stock_movements m LEFT JOIN inv_items i ON i.id = m.item_id LEFT JOIN inv_warehouses w ON w.id = m.warehouse_id WHERE ${whereSql}`,
    )
      .bind(...binds)
      .first<{ cnt: number }>(),
    ctx.env.DB.prepare(
      `SELECT m.created_at, m.movement_type, m.qty_delta, m.unit_cost_pesewas, m.ref_type, m.note,
              i.sku, i.name AS item_name, w.name AS warehouse_name
       FROM inv_stock_movements m
       LEFT JOIN inv_items i ON i.id = m.item_id
       LEFT JOIN inv_warehouses w ON w.id = m.warehouse_id
       WHERE ${whereSql}
       ORDER BY m.created_at DESC
       LIMIT ?`,
    )
      .bind(...binds, limit)
      .all<{
        created_at: string;
        movement_type: string;
        qty_delta: number;
        unit_cost_pesewas: number;
        ref_type: string;
        note: string;
        sku: string | null;
        item_name: string | null;
        warehouse_name: string | null;
      }>(),
  ]);
  const totalCount = Number(countRow?.cnt ?? listRes.results.length);
  const movements = listRes.results.map((r) => ({
    date: r.created_at.slice(0, 10),
    type: r.movement_type,
    sku: r.sku || "",
    item: r.item_name || "",
    warehouse: r.warehouse_name || "",
    qtyDelta: r.qty_delta,
    unitCost: formatPesewas(r.unit_cost_pesewas),
    refType: r.ref_type,
    note: r.note,
  }));
  const truncated = totalCount > movements.length;
  return readOk(
    "list_stock_movements",
    "Stock movements",
    `Found ${totalCount} movement${totalCount === 1 ? "" : "s"}${truncated ? ` (showing ${movements.length})` : ""}`,
    { view: "movements", count: movements.length, totalCount, truncated, movements },
  );
}

// ---- 8. list_stocktakes ----

export async function toolListStocktakes(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresInvAccess(ctx);
  if (denied) return readDenied("list_stocktakes", "Stocktakes", denied);

  const status = cleanLower(args.status, 30);
  const limit = cleanLimit(args.limit);
  const clauses = ["s.entity_id = ?"];
  const binds: unknown[] = [ctx.legalId];
  if (status) {
    clauses.push("lower(s.status) = ?");
    binds.push(status);
  }
  const whereSql = clauses.join(" AND ");
  const [countRow, listRes] = await Promise.all([
    ctx.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM inv_stocktakes s WHERE ${whereSql}`)
      .bind(...binds)
      .first<{ cnt: number }>(),
    ctx.env.DB.prepare(
      `SELECT s.count_no, s.status, s.counted_by, s.counted_at, s.approved_by, s.created_at,
              w.name AS warehouse_name,
              (SELECT COUNT(*) FROM inv_stocktake_lines l WHERE l.stocktake_id = s.id) AS line_count,
              (SELECT COUNT(*) FROM inv_stocktake_lines l WHERE l.stocktake_id = s.id AND l.variance != 0) AS variance_lines
       FROM inv_stocktakes s
       LEFT JOIN inv_warehouses w ON w.id = s.warehouse_id
       WHERE ${whereSql}
       ORDER BY s.created_at DESC
       LIMIT ?`,
    )
      .bind(...binds, limit)
      .all<{
        count_no: string;
        status: string;
        counted_by: string | null;
        counted_at: string | null;
        approved_by: string | null;
        created_at: string;
        warehouse_name: string | null;
        line_count: number;
        variance_lines: number;
      }>(),
  ]);

  const totalCount = Number(countRow?.cnt ?? listRes.results.length);
  const stocktakes = listRes.results.map((r) => ({
    countNo: r.count_no,
    warehouse: r.warehouse_name || "",
    status: r.status,
    lineCount: Number(r.line_count ?? 0),
    varianceLines: Number(r.variance_lines ?? 0),
    countedBy: r.counted_by,
    countedAt: r.counted_at,
    approvedBy: r.approved_by,
    createdAt: r.created_at.slice(0, 10),
  }));
  const truncated = totalCount > stocktakes.length;

  return readOk(
    "list_stocktakes",
    "Stocktakes",
    `Found ${totalCount} stocktake${totalCount === 1 ? "" : "s"}${truncated ? ` (showing ${stocktakes.length})` : ""}`,
    { count: stocktakes.length, totalCount, truncated, stocktakes },
  );
}

// ---- 9. list_fixed_assets ----

export async function toolListFixedAssets(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresAssetsAccess(ctx);
  if (denied) return readDenied("list_fixed_assets", "Fixed assets", denied);

  const status = cleanLower(args.status, 30);
  const query = cleanLower(args.query, 80);
  const limit = cleanLimit(args.limit);

  const clauses = ["entity_id = ?"];
  const binds: unknown[] = [ctx.legalId];
  if (status) {
    clauses.push("lower(status) = ?");
    binds.push(status);
  }
  if (query) {
    const like = `%${escapeSqlLike(query)}%`;
    clauses.push("(lower(name) LIKE ? ESCAPE '!' OR lower(COALESCE(asset_tag, '')) LIKE ? ESCAPE '!' OR lower(category) LIKE ? ESCAPE '!' OR lower(location) LIKE ? ESCAPE '!')");
    binds.push(like, like, like, like);
  }
  const whereSql = clauses.join(" AND ");
  const [summaryRow, listRes] = await Promise.all([
    ctx.env.DB.prepare(`SELECT COUNT(*) AS cnt, COALESCE(SUM(cost_pesewas), 0) AS total_cost FROM fixed_assets WHERE ${whereSql}`)
      .bind(...binds)
      .first<{ cnt: number; total_cost: number }>(),
    ctx.env.DB.prepare(
      `SELECT asset_tag, name, category, status, condition, location, custodian_user_id, acquired_on, cost_pesewas, warranty_expires_on
       FROM fixed_assets
       WHERE ${whereSql}
       ORDER BY acquired_on DESC, name ASC
       LIMIT ?`,
    )
      .bind(...binds, limit)
      .all<{
        asset_tag: string | null;
        name: string;
        category: string;
        status: string;
        condition: string;
        location: string;
        custodian_user_id: string | null;
        acquired_on: string;
        cost_pesewas: number;
        warranty_expires_on: string | null;
      }>(),
  ]);

  const totalCount = Number(summaryRow?.cnt ?? listRes.results.length);
  const totalCostPesewas = Number(summaryRow?.total_cost ?? 0);
  const assets = listRes.results.map((r) => ({
    assetTag: r.asset_tag || null,
    name: r.name,
    category: r.category,
    status: r.status,
    condition: r.condition,
    location: r.location || null,
    custodian: r.custodian_user_id || null,
    acquiredOn: r.acquired_on,
    cost: formatPesewas(r.cost_pesewas),
    warrantyExpiresOn: r.warranty_expires_on || null,
  }));
  const truncated = totalCount > assets.length;

  return readOk(
    "list_fixed_assets",
    "Fixed assets register",
    `Found ${totalCount} fixed asset${totalCount === 1 ? "" : "s"} · total cost ${formatPesewas(totalCostPesewas)}`,
    {
      totalCost: formatPesewas(totalCostPesewas),
      count: assets.length,
      totalCount,
      truncated,
      assets,
    },
  );
}

// ================================================================================================
// PROJECTS
// ================================================================================================

// ---- 10. list_tasks ----

export async function toolListTasks(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresPmAccess(ctx);
  if (denied) return readDenied("list_tasks", "List tasks", denied);

  // Staff on Projects see their own items; company list is for lead, manager and admin.
  const mineOnly = Boolean(args.mineOnly) || ctx.pmRole === "staff";
  const status = cleanQuery(args.status, 30).toUpperCase();
  const overdueOnly = Boolean(args.overdueOnly);
  const blockedOnly = Boolean(args.blockedOnly);
  const query = cleanLower(args.query, 80);
  const limit = cleanLimit(args.limit);

  const clauses = ["t.entity_id = ?"];
  const binds: unknown[] = [ctx.legalId];

  if (mineOnly) {
    clauses.push("(a.user_id = ? OR t.creator_user_id = ? OR t.primary_assignee_id = ?)");
    binds.push(ctx.emailNorm, ctx.emailNorm, ctx.emailNorm);
  }

  if (blockedOnly) {
    clauses.push("t.status = 'BLOCKED'");
  } else if (status === "OPEN" || !status) {
    clauses.push("t.status NOT IN ('COMPLETED', 'CLOSED')");
  } else if (status !== "ALL") {
    clauses.push("t.status = ?");
    binds.push(status);
  }

  if (overdueOnly) {
    clauses.push("t.due_date IS NOT NULL AND t.due_date != '' AND t.due_date < ? AND t.status NOT IN ('COMPLETED', 'CLOSED')");
    binds.push(ctx.today);
  }

  if (query) {
    const like = `%${escapeSqlLike(query)}%`;
    clauses.push("(lower(t.title) LIKE ? ESCAPE '!' OR lower(COALESCE(p.name, '')) LIKE ? ESCAPE '!')");
    binds.push(like, like);
  }

  const whereSql = clauses.join(" AND ");
  const [countRow, listRes] = await Promise.all([
    ctx.env.DB.prepare(
      `SELECT COUNT(DISTINCT t.id) AS cnt
       FROM pm_tasks t
       LEFT JOIN pm_task_assignments a ON a.task_id = t.id
       LEFT JOIN pm_projects p ON p.id = t.project_id
       WHERE ${whereSql}`,
    )
      .bind(...binds)
      .first<{ cnt: number }>(),
    ctx.env.DB.prepare(
      `SELECT DISTINCT t.id, t.title, t.status, t.priority, t.due_date, t.primary_assignee_id, p.name AS project_name
       FROM pm_tasks t
       LEFT JOIN pm_task_assignments a ON a.task_id = t.id
       LEFT JOIN pm_projects p ON p.id = t.project_id
       WHERE ${whereSql}
       ORDER BY CASE t.priority WHEN 'P0' THEN 0 WHEN 'P1' THEN 1 WHEN 'P2' THEN 2 ELSE 3 END,
                COALESCE(t.due_date, '9999-12-31') ASC,
                t.updated_at DESC
       LIMIT ?`,
    )
      .bind(...binds, limit)
      .all<{
        id: string;
        title: string;
        status: string;
        priority: string;
        due_date: string | null;
        primary_assignee_id: string | null;
        project_name: string | null;
      }>(),
  ]);

  const totalCount = Number(countRow?.cnt ?? listRes.results.length);
  const tasks = listRes.results.map((r) => ({
    title: r.title,
    project: r.project_name || null,
    status: r.status,
    priority: r.priority,
    dueDate: r.due_date,
    overdue: Boolean(r.due_date && r.due_date < ctx.today && !["COMPLETED", "CLOSED"].includes(r.status)),
    assignee: r.primary_assignee_id,
  }));
  const truncated = totalCount > tasks.length;

  const desc = [
    mineOnly ? "assigned to you" : "company",
    blockedOnly ? "blocked" : overdueOnly ? "overdue" : status ? status.toLowerCase() : "open",
  ].join(", ");
  return readOk(
    "list_tasks",
    "List tasks",
    `Found ${totalCount} task${totalCount === 1 ? "" : "s"} (${desc})${truncated ? ` (showing ${tasks.length})` : ""}`,
    { count: tasks.length, totalCount, truncated, tasks },
  );
}

// ---- 11. list_projects_and_teams ----

export async function toolListProjectsAndTeams(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresPmAccess(ctx);
  if (denied) return readDenied("list_projects_and_teams", "Projects, teams and workload", denied);

  const view = cleanLower(args.view, 20) || "projects";
  const query = cleanLower(args.query, 80);
  const limit = cleanLimit(args.limit);
  const isStaffOnly = ctx.pmRole === "staff";

  if (view === "teams") {
    const { results } = await ctx.env.DB.prepare(
      `SELECT d.id, d.name, d.head_user_id,
              (SELECT COUNT(*) FROM pm_department_members m WHERE m.department_id = d.id) AS member_count,
              (SELECT COUNT(*) FROM pm_tasks t WHERE t.department_id = d.id AND t.status NOT IN ('COMPLETED', 'CLOSED')) AS open_tasks,
              (SELECT COUNT(*) FROM pm_tasks t WHERE t.department_id = d.id AND t.due_date IS NOT NULL AND t.due_date != '' AND t.due_date < ? AND t.status NOT IN ('COMPLETED', 'CLOSED')) AS overdue_tasks,
              (SELECT COUNT(*) FROM pm_tasks t WHERE t.department_id = d.id AND t.status = 'BLOCKED') AS blocked_tasks
       FROM pm_departments d
       WHERE d.entity_id = ?
       ORDER BY d.name ASC`,
    )
      .bind(ctx.today, ctx.legalId)
      .all<{
        id: string;
        name: string;
        head_user_id: string | null;
        member_count: number;
        open_tasks: number;
        overdue_tasks: number;
        blocked_tasks: number;
      }>();

    const filtered = results.filter((d) => (!query ? true : d.name.toLowerCase().includes(query)));
    const capped = capRows(
      filtered.map((d) => ({
        name: d.name,
        lead: d.head_user_id,
        memberCount: Number(d.member_count ?? 0),
        openTasks: Number(d.open_tasks ?? 0),
        overdueTasks: Number(d.overdue_tasks ?? 0),
        blockedTasks: Number(d.blocked_tasks ?? 0),
      })),
      limit,
    );
    return readOk(
      "list_projects_and_teams",
      "Teams and workload",
      `Found ${capped.totalCount} team${capped.totalCount === 1 ? "" : "s"}${capped.truncated ? ` (showing ${capped.count})` : ""}`,
      { view: "teams", count: capped.count, totalCount: capped.totalCount, truncated: capped.truncated, teams: capped.items },
    );
  }

  if (view === "workload") {
    const clauses = ["t.entity_id = ?", "t.status NOT IN ('COMPLETED', 'CLOSED')"];
    const binds: unknown[] = [ctx.today, ctx.legalId];
    if (isStaffOnly) {
      clauses.push("t.primary_assignee_id = ?");
      binds.push(ctx.emailNorm);
    }
    const { results } = await ctx.env.DB.prepare(
      `SELECT COALESCE(t.primary_assignee_id, 'Unassigned') AS assignee,
              COUNT(*) AS open_tasks,
              SUM(CASE WHEN t.due_date IS NOT NULL AND t.due_date != '' AND t.due_date < ? THEN 1 ELSE 0 END) AS overdue_tasks,
              SUM(CASE WHEN t.status = 'BLOCKED' THEN 1 ELSE 0 END) AS blocked_tasks
       FROM pm_tasks t
       WHERE ${clauses.join(" AND ")}
       GROUP BY COALESCE(t.primary_assignee_id, 'Unassigned')
       ORDER BY open_tasks DESC`,
    )
      .bind(...binds)
      .all<{ assignee: string; open_tasks: number; overdue_tasks: number; blocked_tasks: number }>();

    const capped = capRows(
      results.map((r) => ({
        assignee: r.assignee,
        openTasks: Number(r.open_tasks ?? 0),
        overdueTasks: Number(r.overdue_tasks ?? 0),
        blockedTasks: Number(r.blocked_tasks ?? 0),
      })),
      limit,
    );
    return readOk(
      "list_projects_and_teams",
      "Team workload",
      `Workload across ${capped.totalCount} assignee${capped.totalCount === 1 ? "" : "s"}`,
      { view: "workload", count: capped.count, totalCount: capped.totalCount, truncated: capped.truncated, workload: capped.items },
    );
  }

  // Default: projects list with progress/overdue/blocked counts
  const clauses = ["p.entity_id = ?"];
  const binds: unknown[] = [ctx.today, ctx.legalId];
  if (isStaffOnly) {
    clauses.push("(p.manager_user_id = ? OR EXISTS (SELECT 1 FROM pm_project_members m WHERE m.project_id = p.id AND m.user_id = ?))");
    binds.push(ctx.emailNorm, ctx.emailNorm);
  }
  if (query) {
    clauses.push("lower(p.name) LIKE ? ESCAPE '!'");
    binds.push(`%${escapeSqlLike(query)}%`);
  }

  const { results } = await ctx.env.DB.prepare(
    `SELECT p.name, p.status, p.manager_user_id, p.start_date, p.due_date,
            (SELECT COUNT(*) FROM pm_project_members m WHERE m.project_id = p.id) AS member_count,
            (SELECT COUNT(*) FROM pm_tasks t WHERE t.project_id = p.id AND t.status NOT IN ('COMPLETED', 'CLOSED')) AS open_tasks,
            (SELECT COUNT(*) FROM pm_tasks t WHERE t.project_id = p.id AND t.status = 'COMPLETED') AS completed_tasks,
            (SELECT COUNT(*) FROM pm_tasks t WHERE t.project_id = p.id AND t.due_date IS NOT NULL AND t.due_date != '' AND t.due_date < ? AND t.status NOT IN ('COMPLETED', 'CLOSED')) AS overdue_tasks,
            (SELECT COUNT(*) FROM pm_tasks t WHERE t.project_id = p.id AND t.status = 'BLOCKED') AS blocked_tasks
     FROM pm_projects p
     WHERE ${clauses.join(" AND ")}
     ORDER BY p.updated_at DESC`,
  )
    .bind(...binds)
    .all<{
      name: string;
      status: string;
      manager_user_id: string;
      start_date: string | null;
      due_date: string | null;
      member_count: number;
      open_tasks: number;
      completed_tasks: number;
      overdue_tasks: number;
      blocked_tasks: number;
    }>();

  const capped = capRows(
    results.map((p) => ({
      name: p.name,
      status: p.status,
      manager: p.manager_user_id,
      startDate: p.start_date,
      dueDate: p.due_date,
      memberCount: Number(p.member_count ?? 0),
      openTasks: Number(p.open_tasks ?? 0),
      completedTasks: Number(p.completed_tasks ?? 0),
      overdueTasks: Number(p.overdue_tasks ?? 0),
      blockedTasks: Number(p.blocked_tasks ?? 0),
    })),
    limit,
  );
  return readOk(
    "list_projects_and_teams",
    "Projects",
    `Found ${capped.totalCount} project${capped.totalCount === 1 ? "" : "s"}${capped.truncated ? ` (showing ${capped.count})` : ""}`,
    { view: "projects", count: capped.count, totalCount: capped.totalCount, truncated: capped.truncated, projects: capped.items },
  );
}

// ================================================================================================
// ORG, NOTIFICATIONS & AUDIT LOG
// ================================================================================================

// ---- 12. get_workspace_overview ----

export async function toolGetWorkspaceOverview(ctx: AgentRuntimeContext): Promise<ToolExecutionResult> {
  const overview: Record<string, unknown> = {
    company: ctx.activeUnitName,
    today: ctx.today,
  };
  const summaryParts: string[] = [];
  const marks = ctx.unitIds.map(() => "?").join(",");

  const tasksWork = async () => {
    if (!ctx.pmRole || !ctx.mods.projects) return;
    const [mine, total] = await Promise.all([
      ctx.env.DB.prepare(
        `SELECT COUNT(DISTINCT t.id) AS cnt
         FROM pm_tasks t
         LEFT JOIN pm_task_assignments a ON a.task_id = t.id
         WHERE t.entity_id = ?
           AND t.status NOT IN ('COMPLETED', 'CLOSED')
           AND (a.user_id = ? OR t.creator_user_id = ?)`,
      )
        .bind(ctx.legalId, ctx.emailNorm, ctx.emailNorm)
        .first<{ cnt: number }>(),
      ctx.env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM pm_tasks
         WHERE entity_id = ? AND status NOT IN ('COMPLETED', 'CLOSED')`,
      )
        .bind(ctx.legalId)
        .first<{ cnt: number }>(),
    ]);
    const myOpen = Number(mine?.cnt ?? 0);
    const allOpen = Number(total?.cnt ?? 0);
    overview.tasks = ctx.pmRole === "staff" ? { myOpenTasks: myOpen } : { myOpenTasks: myOpen, companyOpenTasks: allOpen };
    summaryParts.push(`${myOpen} open task${myOpen === 1 ? "" : "s"}`);
  };

  const financeWork = async () => {
    if (!ctx.hasFinanceAccess || !ctx.unitIds.length) return;
    const seesAllExpenses = atLeast(ctx.financeRole, "approver") || atLeast(ctx.financeRole, "finance");
    const [invRows, overdueRow, pendingExpRow, openExpRow] = await Promise.all([
      ctx.env.DB.prepare(
        `SELECT status, COUNT(*) AS cnt FROM invoices
         WHERE entity_id IN (${marks})
         GROUP BY status`,
      )
        .bind(...ctx.unitIds)
        .all<{ status: string; cnt: number }>(),
      ctx.env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM invoices
         WHERE entity_id IN (${marks})
           AND status = 'issued'
           AND COALESCE(json_extract(data, '$.dueDate'), '') != ''
           AND json_extract(data, '$.dueDate') < ?`,
      )
        .bind(...ctx.unitIds, ctx.today)
        .first<{ cnt: number }>(),
      ctx.env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM expenditures
         WHERE entity_id IN (${marks})
           AND status IN ('endorsement', 'ops', 'verification', 'authorisation')`,
      )
        .bind(...ctx.unitIds)
        .first<{ cnt: number }>(),
      ctx.env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM expenditures
         WHERE entity_id IN (${marks})
           AND status NOT IN ('paid', 'reconciled', 'rejected', 'cancelled')`,
      )
        .bind(...ctx.unitIds)
        .first<{ cnt: number }>(),
    ]);

    const invCounts = { draft: 0, issued: 0, paid: 0, void: 0, overdue: Number(overdueRow?.cnt ?? 0) };
    for (const r of invRows.results) {
      if (r.status === "draft") invCounts.draft = Number(r.cnt);
      else if (r.status === "issued") invCounts.issued = Number(r.cnt);
      else if (r.status === "paid") invCounts.paid = Number(r.cnt);
      else if (r.status === "void") invCounts.void = Number(r.cnt);
    }
    const pendingExpenses = Number(pendingExpRow?.cnt ?? 0);
    overview.invoices = invCounts;
    summaryParts.push(`${invCounts.draft} draft / ${invCounts.issued} issued / ${invCounts.overdue} overdue invoices`);
    if (seesAllExpenses) {
      overview.expenses = {
        pendingApproval: pendingExpenses,
        openTotal: Number(openExpRow?.cnt ?? 0),
      };
      summaryParts.push(`${pendingExpenses} pending expenses`);
    }
  };

  const staffWork = async () => {
    if (!ctx.unitIds.length || !ctx.hrRole || !ctx.mods.hr || !moduleAtLeast("hr", ctx.hrRole, "officer")) return;
    const { people } = await listEmployees(ctx.env, ctx.tree, ctx.email, {});
    overview.activeStaffCount = people.length;
    summaryParts.push(`${people.length} active staff`);
  };

  const inventoryWork = async () => {
    if (!ctx.invRole || !ctx.mods.inventory) return;
    const row = await ctx.env.DB.prepare(
      `SELECT COUNT(*) AS cnt
       FROM inv_stock_levels l
       JOIN inv_items i ON i.id = l.item_id
       WHERE l.entity_id = ?
         AND (
           (CASE WHEN l.reorder_point > 0 THEN l.reorder_point ELSE i.reorder_point END) > 0
           AND l.qty_on_hand <= (CASE WHEN l.reorder_point > 0 THEN l.reorder_point ELSE i.reorder_point END)
         )`,
    )
      .bind(ctx.legalId)
      .first<{ cnt: number }>();
    const lowStock = Number(row?.cnt ?? 0);
    overview.lowStockItems = lowStock;
    summaryParts.push(`${lowStock} low stock`);
  };

  await Promise.all([
    tasksWork().catch(() => undefined),
    financeWork().catch(() => undefined),
    staffWork().catch(() => undefined),
    inventoryWork().catch(() => undefined),
  ]);

  return readOk(
    "get_workspace_overview",
    "Workspace overview",
    summaryParts.length ? summaryParts.join(" · ") : `Loaded overview for ${ctx.activeUnitName}`,
    overview,
  );
}

// ---- 13. get_org_tree ----

export async function toolGetOrgTree(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  if (!ctx.access.size) {
    return readDenied("get_org_tree", "Organisation structure", "No company access found");
  }

  const query = cleanLower(args.query, 80);
  const limit = cleanLimit(args.limit);

  // Scope strictly to companies/units this person has access to (Decision 5).
  const allowedUnitIds = new Set(ctx.access.keys());
  const units = [...allowedUnitIds]
    .filter((id) => ctx.tree.byId.has(id))
    .map((id) => {
      const u = ctx.tree.get(id);
      return {
        id: u.id,
        name: u.name,
        kind: u.kind,
        parentId: u.parentId && allowedUnitIds.has(u.parentId) ? u.parentId : null,
      };
    })
    .filter((u) => (!query ? true : `${u.name} ${u.kind}`.toLowerCase().includes(query)));

  const org = await orgView(ctx.env, ctx.tree, ctx.access, ctx.email);
  const offices = org.offices
    .filter((o) => allowedUnitIds.has(o.unitId))
    .map((o) => ({
      title: o.title,
      unitName: ctx.tree.byId.get(o.unitId)?.name ?? o.unitId,
      holderName: o.holder?.name || null,
    }))
    .filter((o) => (!query ? true : `${o.title} ${o.unitName} ${o.holderName || ""}`.toLowerCase().includes(query)));

  const cappedUnits = capRows(units, limit);
  const cappedOffices = capRows(offices, limit);

  return readOk(
    "get_org_tree",
    "Organisation tree and offices",
    `${cappedUnits.totalCount} accessible unit${cappedUnits.totalCount === 1 ? "" : "s"}, ${cappedOffices.totalCount} office${cappedOffices.totalCount === 1 ? "" : "s"}`,
    {
      count: cappedUnits.count,
      totalCount: cappedUnits.totalCount,
      truncated: cappedUnits.truncated,
      units: cappedUnits.items,
      officesCount: cappedOffices.totalCount,
      officesTruncated: cappedOffices.truncated,
      offices: cappedOffices.items,
    },
  );
}

// ---- 14. list_my_notifications ----

export async function toolListMyNotifications(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const unreadOnly = Boolean(args.unreadOnly);
  const limit = cleanLimit(args.limit);

  const res = await listNotifications(ctx.env, ctx.email);
  const filtered = unreadOnly ? res.notifications.filter((n) => !n.read) : res.notifications;
  const capped = capRows(
    filtered.map((n) => ({
      kind: n.kind,
      title: n.title,
      body: n.body || "",
      link: n.link || "",
      createdAt: n.createdAt,
      read: n.read,
    })),
    limit,
  );

  return readOk(
    "list_my_notifications",
    "My notifications",
    `${res.unread} unread · ${capped.totalCount} total notification${capped.totalCount === 1 ? "" : "s"}`,
    {
      unreadCount: res.unread,
      count: capped.count,
      totalCount: capped.totalCount,
      truncated: capped.truncated,
      notifications: capped.items,
    },
  );
}

// ---- 15. list_audit_log ----

export async function toolListAuditLog(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  if (!ctx.access.size) {
    return readDenied("list_audit_log", "Audit log", "No company access found");
  }

  const kind = cleanLower(args.kind, 30);
  const aiOnly = Boolean(args.aiOnly);
  const query = cleanLower(args.query, 80);
  const limit = cleanLimit(args.limit);

  const res = await listActivity(ctx.env, ctx.tree, ctx.access, { unitId: ctx.unitId, limit: 100 });
  const filtered = res.activity.filter((a) => {
    const doneWithAi = a.action.startsWith("ai.") || a.summary.toLowerCase().includes("via centra ai");
    if (aiOnly && !doneWithAi) return false;
    if (kind && a.kind.toLowerCase() !== kind) return false;
    if (query) {
      const hay = `${a.kind} ${a.action} ${a.summary} ${a.actorName} ${a.unitName}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  const capped = capRows(
    filtered.map((a) => ({
      at: a.at,
      unit: a.unitName,
      kind: a.kind,
      action: a.action,
      summary: a.summary,
      actor: a.actorName || a.actor,
      doneWithAi: a.action.startsWith("ai.") || a.summary.toLowerCase().includes("via centra ai"),
    })),
    limit,
  );

  return readOk(
    "list_audit_log",
    "Activity and audit log",
    `Found ${capped.totalCount} audit entr${capped.totalCount === 1 ? "y" : "ies"}${aiOnly ? " (AI only)" : ""}${capped.truncated ? ` (showing ${capped.count})` : ""}`,
    { count: capped.count, totalCount: capped.totalCount, truncated: capped.truncated, entries: capped.items },
  );
}

// ---- Tool definitions ----

export const OPS_READ_TOOLS: readonly Stage1ReadTool[] = [
  {
    name: "list_requisitions",
    module: "procurement",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "status"?: string, "query"?: string, "limit"?: number }`. Up to 10 procurement requisitions in this company.',
    requires: requiresProcAccess,
    fields: ["number", "title", "company", "category", "method", "status", "estimate", "neededBy", "requestedBy"],
    run: toolListRequisitions,
  },
  {
    name: "list_rfqs_and_quotes",
    module: "procurement",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "eventNumber"?: string, "status"?: string, "query"?: string, "limit"?: number }`. Lists RFQs/sourcing events, or pass `eventNumber` for a side-by-side supplier quote comparison with server-computed lowest/average/savings totals.',
    requires: requiresProcAccess,
    fields: ["number", "title", "method", "status", "closesOn", "estimate", "minQuotes", "orderNumber", "supplier", "amount", "diffFromLowest", "rank", "totalScore"],
    run: toolListRfqsAndQuotes,
  },
  {
    name: "list_suppliers",
    module: "procurement",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "status"?: "prospective"|"approved"|"suspended"|"blacklisted", "query"?: string, "limit"?: number }`. Suppliers and vetting/rating status (never returns bank account numbers or TIN).',
    requires: requiresSuppliersAccess,
    fields: ["name", "status", "rating", "ratingCount", "expiringChecksCount", "active"],
    run: toolListSuppliers,
  },
  {
    name: "list_frameworks",
    module: "procurement",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "status"?: "live"|"active"|"expired"|"closed", "query"?: string, "limit"?: number }`. Framework agreements, ceilings, used/remaining values, and expiry warnings.',
    requires: requiresProcAccess,
    fields: ["number", "title", "supplier", "category", "status", "live", "startsOn", "endsOn", "perOrderLimit", "ceiling", "used", "remaining", "callOffs", "warnings"],
    run: toolListFrameworks,
  },
  {
    name: "list_purchase_orders",
    module: "procurement",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "status"?: string, "query"?: string, "limit"?: number }`. Purchase orders, supplier, status, total, requested and paid amounts.',
    requires: requiresOrdersAccess,
    fields: ["number", "supplier", "status", "total", "requested", "paid", "expectedBy", "updatedAt"],
    run: toolListPurchaseOrders,
  },
  {
    name: "search_inventory",
    module: "inventory",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "query"?: string, "lowStockOnly"?: boolean, "limit"?: number }`. Up to 10 stock items, on-hand/available quantities, reorder points, and stock value.',
    requires: requiresInvAccess,
    fields: ["sku", "name", "warehouse", "qtyOnHand", "qtyAvailable", "unit", "reorderPoint", "lowStock", "stockValue"],
    run: toolSearchInventory,
  },
  {
    name: "list_stock_movements",
    module: "inventory",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "view"?: "movements"|"grns", "query"?: string, "limit"?: number }`. Recent stock ledger movements or Goods Receipt Notes (GRNs).',
    requires: requiresInvAccess,
    fields: ["date", "type", "sku", "item", "warehouse", "qtyDelta", "unitCost", "refType", "note", "grnNo", "supplier", "status", "receivedOn"],
    run: toolListStockMovements,
  },
  {
    name: "list_stocktakes",
    module: "inventory",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "status"?: "open"|"submitted"|"approved"|"cancelled", "limit"?: number }`. Physical stocktakes, status, line counts, and variance line counts.',
    requires: requiresInvAccess,
    fields: ["countNo", "warehouse", "status", "lineCount", "varianceLines", "countedBy", "countedAt", "approvedBy", "createdAt"],
    run: toolListStocktakes,
  },
  {
    name: "list_fixed_assets",
    module: "inventory",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "status"?: string, "query"?: string, "limit"?: number }`. Fixed asset register, custody, condition, location, acquisition cost, and warranty expiry.',
    requires: requiresAssetsAccess,
    fields: ["assetTag", "name", "category", "status", "condition", "location", "custodian", "acquiredOn", "cost", "warrantyExpiresOn"],
    run: toolListFixedAssets,
  },
  {
    name: "list_tasks",
    module: "projects",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "mineOnly"?: boolean, "overdueOnly"?: boolean, "blockedOnly"?: boolean, "status"?: "open"|"TODO"|"IN_PROGRESS"|"IN_REVIEW"|"BLOCKED"|"COMPLETED"|"ALL", "query"?: string, "limit"?: number }`. Up to 10 project tasks (Staff see their own).',
    requires: requiresPmAccess,
    fields: ["title", "project", "status", "priority", "dueDate", "overdue", "assignee"],
    run: toolListTasks,
  },
  {
    name: "list_projects_and_teams",
    module: "projects",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "view"?: "projects"|"teams"|"workload", "query"?: string, "limit"?: number }`. Projects, department teams, or assignee workload with open/overdue/blocked task counts.',
    requires: requiresPmAccess,
    fields: ["name", "status", "manager", "startDate", "dueDate", "memberCount", "openTasks", "completedTasks", "overdueTasks", "blockedTasks", "lead", "assignee"],
    run: toolListProjectsAndTeams,
  },
  {
    name: "get_workspace_overview",
    module: "org",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: "args: `{}`. Live counts for the sections this person can see: open tasks, invoices, pending expenses (approvers), active staff (HR officers), low-stock items.",
    requires: () => ok,
    fields: ["company", "today", "tasks", "invoices", "expenses", "activeStaffCount", "lowStockItems"],
    run: (ctx) => toolGetWorkspaceOverview(ctx),
  },
  {
    name: "get_org_tree",
    module: "org",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "query"?: string, "limit"?: number }`. Accessible company/unit tree and who holds leadership offices in those units.',
    requires: (ctx) => (ctx.access.size > 0 ? ok : "No company access found"),
    fields: ["id", "name", "kind", "parentId", "title", "unitName", "holderName"],
    run: toolGetOrgTree,
  },
  {
    name: "list_my_notifications",
    module: "org",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "unreadOnly"?: boolean, "limit"?: number }`. Your own in-app notifications and unread count.',
    requires: () => ok,
    fields: ["kind", "title", "body", "link", "createdAt", "read"],
    run: toolListMyNotifications,
  },
  {
    name: "list_audit_log",
    module: "org",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "aiOnly"?: boolean, "kind"?: string, "query"?: string, "limit"?: number }`. Visible audit/activity log entries for this company, including entries marked done with AI.',
    requires: (ctx) => (ctx.access.size > 0 ? ok : "No company access found"),
    fields: ["at", "unit", "kind", "action", "summary", "actor", "doneWithAi"],
    run: toolListAuditLog,
  },
];

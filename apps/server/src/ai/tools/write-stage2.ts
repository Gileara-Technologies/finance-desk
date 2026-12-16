// Stage 2 write tools: T1 own drafts and T2 submit / share actions.
// Chat never runs a write directly: the model proposes, the server builds the preview from live
// records and stores the proposal, and execution runs only after the person confirms (plus step-up
// for external messages per Owner Decisions 6 & 10).
import { NEED_KIND_LABEL, NeedInput, PRIORITY_LABEL, type AiProposedAction, type PmTaskPriority } from "@finance-desk/contracts";
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import type { ActivityKind } from "../../activity";
import { Expenses } from "../../expenditure";
import { expenseNotices } from "../../finance/notices";
import { askLeave } from "../../hr/leave";
import { createTimesheetEntry } from "../../hr/timesheets";
import { myTraining, raiseNeed } from "../../hr/training";
import { nowIso } from "../../http";
import { nextInvNumber, sameUser as sameInvUser } from "../../inventory/helpers";
import { moduleAtLeast } from "../../modules";
import { listNotifications, markRead } from "../../notify";
import { composeEmail, sendInvoiceEmail } from "../../outbound";
import { getSupplier } from "../../payables";
import { profileOf, updateProfile } from "../../people";
import { createEvent, getEvent, openEvent } from "../../procurement/events";
import { createPortalInvite } from "../../procurement/portal";
import { addRequisition, getRequisition, submitRequisition as submitProcRequisition } from "../../procurement/requisitions";
import {
  actorDepartmentIds,
  canSeeTask,
  getReportingAuthority,
  recordTaskActivity,
  type TaskRow,
} from "../../projects/helpers";
import { saveOrder } from "../../purchase-orders";
import { createQuote, updateQuote } from "../../quotes";
import { fromPesewas, toPesewas } from "../../receipts";
import { Store } from "../../store";
import { atLeast } from "../../units";
import type { AgentRuntimeContext } from "../context";
import type { Preview, WriteExecuteMeta, WriteTool } from "../types";

const PRIORITY_TO_PM: Record<"low" | "medium" | "high" | "urgent", PmTaskPriority> = {
  low: "P3",
  medium: "P2",
  high: "P1",
  urgent: "P0",
};

const money = (n: number) => (Math.round(n * 100) / 100).toFixed(2);
const viaAi = (id: string) => ` via Centra AI (${id.slice(0, 8)})`;

const needsFinanceStaff = (ctx: AgentRuntimeContext) =>
  ctx.hasFinanceAccess && atLeast(ctx.financeRole, "staff")
    ? null
    : "Finance access (Staff or above) is needed in this company";

const needsFinanceTeam = (ctx: AgentRuntimeContext) =>
  ctx.hasFinanceAccess && atLeast(ctx.financeRole, "finance")
    ? null
    : "Finance team access is needed in this company";

const needsHr = (ctx: AgentRuntimeContext) =>
  ctx.hrRole && ctx.mods.hr ? null : "An HR record in this company is needed";

const needsProjects = (ctx: AgentRuntimeContext) =>
  ctx.pmRole && ctx.mods.projects ? null : "Projects access is needed in this company";

const needsProcurement = (ctx: AgentRuntimeContext) =>
  ctx.procRole && ctx.mods.procurement ? null : "Procurement access is needed in this company";

const needsProcurementTeam = (ctx: AgentRuntimeContext) =>
  ctx.procRole && ctx.mods.procurement && moduleAtLeast("procurement", ctx.procRole, "admin")
    ? null
    : "Procurement team access is needed for sourcing events in this company";

const needsInventory = (ctx: AgentRuntimeContext) =>
  ctx.invRole && ctx.mods.inventory ? null : "Inventory access is needed in this company";

const needsStorekeeper = (ctx: AgentRuntimeContext) =>
  ctx.invRole && ctx.mods.inventory && moduleAtLeast("inventory", ctx.invRole, "storekeeper")
    ? null
    : "Storekeeper access (or above) in Inventory is needed in this company";

// ============================================================================
// T1: Own Drafts (11 tools)
// ============================================================================

const draftInvoice: WriteTool<"draft_invoice"> = {
  kind: "draft_invoice",
  module: "finance",
  tier: "T1",
  stage: 2,
  needsStepUp: false,
  touchesVault: false,
  description:
    '{ "kind": "draft_invoice", "clientName": "...", "currency"?: "GHS"|"USD"|"EUR"|"GBP", "description": "...", "quantity"?: 1, "unitPrice": 1500, "dueDate"?: "YYYY-MM-DD", "notes"?: "..." }',
  requires: needsFinanceStaff,
  async preview(ctx, a) {
    const qty = a.quantity ?? 1;
    const currency = (a.currency || "GHS").toUpperCase();
    const next = "Saved as a draft. Tax and totals are worked out by Centra, and nothing is issued or sent.";
    return {
      title: "Draft an invoice",
      summary: `Create a draft invoice for ${a.clientName}`,
      lines: [
        { label: "Client", value: a.clientName },
        { label: "Line", value: `${qty} × ${a.description} at ${currency} ${money(a.unitPrice)}` },
        { label: "Before tax", value: `${currency} ${money(qty * a.unitPrice)}` },
        ...(a.dueDate ? [{ label: "Due date", value: a.dueDate }] : []),
        { label: "Company", value: ctx.activeUnitName },
      ],
      next,
      nextStep: next,
    };
  },
  async execute(ctx, a, meta) {
    const store = new Store(ctx.env, ctx.tree, ctx.unitId);
    const draft = await store.create();
    const currency = (a.currency || "GHS").toUpperCase();
    const qty = a.quantity ?? 1;
    const noteTag = meta?.proposalId ? `Drafted${viaAi(meta.proposalId)}` : "Drafted via Centra AI";
    const updated = await store.update(draft.id, {
      expectedUpdatedAt: draft.updatedAt,
      client: { name: a.clientName, address: "", tin: "", email: "", phone: "" },
      lines: [{ description: a.description, quantity: String(qty), unitPrice: String(a.unitPrice), unit: "each" }],
      discountRate: "0",
      withholdingAgent: false,
      amountReceived: "0",
      supplyDate: draft.supplyDate,
      supplyTime: draft.supplyTime,
      dueDate: a.dueDate ?? draft.dueDate,
      paymentTermsDays: draft.paymentTermsDays,
      notes: a.notes ? `${a.notes}\n${noteTag}` : noteTag,
      currency,
    });
    return {
      ok: true,
      message: `Draft invoice created for ${a.clientName} (${currency} ${updated.totals?.gross ?? money(qty * a.unitPrice)}).`,
      link: "/finance/invoices",
      recordId: updated.id,
      unitId: ctx.unitId,
    };
  },
};

const draftQuote: WriteTool<"draft_quote"> = {
  kind: "draft_quote",
  module: "finance",
  tier: "T1",
  stage: 2,
  needsStepUp: false,
  touchesVault: false,
  description:
    '{ "kind": "draft_quote", "clientName": "...", "clientEmail"?: "...", "description": "...", "quantity"?: 1, "unitPrice": 1500, "validUntil"?: "YYYY-MM-DD", "notes"?: "..." }',
  requires: needsFinanceStaff,
  async preview(ctx, a) {
    const qty = a.quantity ?? 1;
    const next = "Saved as a draft quote. Review and send it to the client from Finance → Quotes.";
    return {
      title: "Draft a client quote",
      summary: `Create a draft quote for ${a.clientName}`,
      lines: [
        { label: "Client", value: a.clientName },
        ...(a.clientEmail ? [{ label: "Client email", value: a.clientEmail }] : []),
        { label: "Line", value: `${qty} × ${a.description} at GHS ${money(a.unitPrice)}` },
        { label: "Before tax", value: `GHS ${money(qty * a.unitPrice)}` },
        ...(a.validUntil ? [{ label: "Valid until", value: a.validUntil }] : []),
        { label: "Company", value: ctx.activeUnitName },
      ],
      next,
      nextStep: next,
    };
  },
  async execute(ctx, a, meta) {
    const qty = a.quantity ?? 1;
    const created = await createQuote(ctx.env, ctx.tree, ctx.unitId, ctx.email, {
      client: { name: a.clientName, address: "", tin: "", email: a.clientEmail ?? "", phone: "" },
      lines: [{ description: a.description, quantity: String(qty), unitPrice: String(a.unitPrice), unit: "each" }],
    });
    const noteTag = meta?.proposalId ? `Drafted${viaAi(meta.proposalId)}` : "Drafted via Centra AI";
    const updated = await updateQuote(ctx.env, ctx.tree, ctx.unitId, created.id, {
      ...(a.validUntil ? { validUntil: a.validUntil } : {}),
      notes: a.notes ? `${a.notes}\n${noteTag}` : noteTag,
    });
    return {
      ok: true,
      message: `Draft quote created for ${a.clientName} (GHS ${updated.totals.gross}).`,
      link: "/finance/quotes",
      recordId: updated.id,
      unitId: ctx.unitId,
    };
  },
};

const draftExpenseRequest: WriteTool<"draft_expense_request"> = {
  kind: "draft_expense_request",
  module: "finance",
  tier: "T1",
  stage: 2,
  needsStepUp: false,
  touchesVault: false,
  description:
    '{ "kind": "draft_expense_request", "payee": "...", "description": "...", "amount": 500, "quantity"?: 1, "reason": "...", "dateRequired"?: "YYYY-MM-DD", "department"?: "...", "costCentre"?: "...", "lineManagerEmail"?: "..." }',
  requires: needsFinanceStaff,
  async preview(ctx, a) {
    const qty = a.quantity ?? 1;
    const total = qty * a.amount;
    const next = "Saved as an unsubmitted draft. Attach receipts and submit it from Expenditure or ask me to submit it.";
    return {
      title: "Draft an expense request",
      summary: `Create a draft expense request for ${a.payee}`,
      lines: [
        { label: "Payee", value: a.payee },
        { label: "Item", value: `${qty} × ${a.description} at GHS ${money(a.amount)}` },
        { label: "Estimated total", value: `GHS ${money(total)}` },
        { label: "Reason", value: a.reason },
        ...(a.dateRequired ? [{ label: "Date required", value: a.dateRequired }] : []),
        ...(a.lineManagerEmail ? [{ label: "Line manager", value: a.lineManagerEmail }] : []),
        { label: "Company", value: ctx.activeUnitName },
      ],
      next,
      nextStep: next,
    };
  },
  async execute(ctx, a) {
    const expenses = new Expenses(ctx.env, ctx.tree, ctx.unitId, ctx.email, ctx.financeRole);
    const draft = await expenses.create();
    const qty = a.quantity ?? 1;
    const saved = await expenses.update(draft.id, {
      expectedUpdatedAt: draft.updatedAt,
      types: ["operational"],
      payee: a.payee,
      reason: a.reason,
      dateRequired: a.dateRequired ?? isoToday(),
      ...(a.department ? { department: a.department } : {}),
      ...(a.costCentre ? { budgetLine: a.costCentre } : {}),
      ...(a.lineManagerEmail ? { lineManagerEmail: a.lineManagerEmail } : {}),
      items: [{ description: a.description, qty: String(qty), unit: money(a.amount) }],
    });
    return {
      ok: true,
      message: `Draft expense request created for ${a.payee} (GHS ${saved.totals.requested}).`,
      link: `/finance/expenditure?open=${encodeURIComponent(saved.id)}`,
      recordId: saved.id,
      unitId: ctx.unitId,
    };
  },
};

const draftRequisition: WriteTool<"draft_requisition"> = {
  kind: "draft_requisition",
  module: "procurement",
  tier: "T1",
  stage: 2,
  needsStepUp: false,
  touchesVault: false,
  description:
    '{ "kind": "draft_requisition", "title": "...", "category"?: "goods"|"services"|"works", "justification": "...", "items": [{ "description": "...", "qty"?: 1, "unitPrice": 250 }], "costCentre"?: "...", "neededBy"?: "YYYY-MM-DD" }',
  requires: needsProcurement,
  async preview(ctx, a) {
    const total = a.items.reduce((sum, item) => sum + (item.qty ?? 1) * item.unitPrice, 0);
    const next = "Saved as a draft purchase requisition. Submit it when ready to start the approval chain.";
    return {
      title: "Draft a purchase requisition",
      summary: `Create a draft requisition: ${a.title}`,
      lines: [
        { label: "Title", value: a.title },
        { label: "Category", value: a.category ?? "goods" },
        { label: "Items", value: `${a.items.length} item${a.items.length === 1 ? "" : "s"} (${a.items.map((i) => `${i.qty ?? 1} × ${i.description}`).join("; ").slice(0, 140)})` },
        { label: "Estimated total", value: `GHS ${money(total)}` },
        { label: "Justification", value: a.justification },
        ...(a.neededBy ? [{ label: "Needed by", value: a.neededBy }] : []),
        { label: "Company", value: ctx.activeUnitName },
      ],
      next,
      nextStep: next,
    };
  },
  async execute(ctx, a) {
    const req = await addRequisition(ctx.env, ctx.tree, ctx.email, {
      entityId: ctx.unitId,
      category: a.category ?? "goods",
      title: a.title,
      justification: a.justification,
      lines: a.items.map((item) => ({
        description: item.description,
        qty: String(item.qty ?? 1),
        unitPrice: money(item.unitPrice),
      })),
      costCentre: a.costCentre ?? "",
      neededBy: a.neededBy ?? "",
      directGround: "",
      directEvidence: "",
      frameworkId: "",
      submit: false,
    });
    return {
      ok: true,
      message: `Draft purchase requisition "${req.title}" created (estimated GHS ${req.estimate}).`,
      link: `/procurement/requisitions`,
      recordId: req.id,
      unitId: req.entityId,
    };
  },
};

const draftInventoryRequisition: WriteTool<"draft_inventory_requisition"> = {
  kind: "draft_inventory_requisition",
  module: "inventory",
  tier: "T1",
  stage: 2,
  needsStepUp: false,
  touchesVault: false,
  description:
    '{ "kind": "draft_inventory_requisition", "warehouseId": "...", "purpose": "...", "neededBy"?: "YYYY-MM-DD", "lines": [{ "itemId": "...", "qtyRequested": 5, "note"?: "..." }] }',
  requires: needsInventory,
  async preview(ctx, a) {
    const wh = await ctx.env.DB.prepare(
      "SELECT id, entity_id, name, is_shared, active FROM inv_warehouses WHERE id = ?",
    )
      .bind(a.warehouseId)
      .first<{ id: string; entity_id: string; name: string; is_shared: number; active: number }>();
    if (!wh || !wh.active) throw new InvoiceError("Choose an active issuing warehouse", 404);
    if (wh.entity_id !== ctx.legalId && !wh.is_shared) {
      throw new InvoiceError("That warehouse does not belong to this company", 403);
    }
    const itemIds = [...new Set(a.lines.map((l) => l.itemId))];
    const { results: items } = await ctx.env.DB.prepare(
      `SELECT id, sku, name FROM inv_items WHERE entity_id = ? AND active = 1 AND id IN (${itemIds.map(() => "?").join(",")})`,
    )
      .bind(ctx.legalId, ...itemIds)
      .all<{ id: string; sku: string; name: string }>();
    const itemMap = new Map(items.map((i) => [i.id, i]));
    for (const line of a.lines) {
      if (!itemMap.has(line.itemId)) throw new InvoiceError("One or more requested items do not exist in this company", 404);
    }
    const next = "Saved as a draft stock requisition. Submit it for Inventory manager approval when ready.";
    return {
      title: "Draft a stock requisition",
      summary: `Request stock from ${wh.name}`,
      lines: [
        { label: "Warehouse", value: wh.name },
        { label: "Purpose", value: a.purpose },
        {
          label: "Items",
          value: a.lines
            .map((l) => {
              const item = itemMap.get(l.itemId);
              return `${l.qtyRequested} × ${item ? item.name : l.itemId}`;
            })
            .join("; ")
            .slice(0, 180),
        },
        ...(a.neededBy ? [{ label: "Needed by", value: a.neededBy }] : []),
        { label: "Company", value: ctx.activeUnitName },
      ],
      next,
      nextStep: next,
    };
  },
  async execute(ctx, a) {
    const wh = await ctx.env.DB.prepare(
      "SELECT id, entity_id, name, is_shared, active FROM inv_warehouses WHERE id = ?",
    )
      .bind(a.warehouseId)
      .first<{ id: string; entity_id: string; name: string; is_shared: number; active: number }>();
    if (!wh || !wh.active) throw new InvoiceError("Choose an active issuing warehouse", 404);
    if (wh.entity_id !== ctx.legalId && !wh.is_shared) {
      throw new InvoiceError("That warehouse does not belong to this company", 403);
    }
    const itemIds = [...new Set(a.lines.map((l) => l.itemId))];
    const { results: items } = await ctx.env.DB.prepare(
      `SELECT id FROM inv_items WHERE entity_id = ? AND active = 1 AND id IN (${itemIds.map(() => "?").join(",")})`,
    )
      .bind(ctx.legalId, ...itemIds)
      .all<{ id: string }>();
    const validItems = new Set(items.map((i) => i.id));
    for (const line of a.lines) {
      if (!validItems.has(line.itemId)) throw new InvoiceError("One or more requested items do not exist in this company", 404);
    }
    const id = crypto.randomUUID();
    const reqNo = await nextInvNumber(ctx.env, ctx.legalId, "SRQ");
    const now = nowIso();
    await ctx.env.DB.batch([
      ctx.env.DB.prepare(
        `INSERT INTO inv_requisitions (
           id, entity_id, req_no, unit_id, warehouse_id, requested_by, needed_by, purpose,
           status, signature_data, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', '', ?)`,
      ).bind(id, ctx.legalId, reqNo, ctx.unitId, wh.id, ctx.email, a.neededBy ?? null, a.purpose, now),
      ...a.lines.map((line) =>
        ctx.env.DB.prepare(
          `INSERT INTO inv_requisition_lines (id, requisition_id, item_id, qty_requested, qty_approved, qty_issued, note)
           VALUES (?, ?, ?, ?, 0, 0, ?)`,
        ).bind(crypto.randomUUID(), id, line.itemId, line.qtyRequested, line.note ?? ""),
      ),
    ]);
    return {
      ok: true,
      message: `Draft stock requisition ${reqNo} created for ${wh.name}.`,
      link: "/inventory/requisitions",
      recordId: id,
      unitId: ctx.legalId,
    };
  },
};

const draftRfq: WriteTool<"draft_rfq"> = {
  kind: "draft_rfq",
  module: "procurement",
  tier: "T1",
  stage: 2,
  needsStepUp: false,
  touchesVault: false,
  description:
    '{ "kind": "draft_rfq", "title": "...", "requisitionId"?: "...", "category"?: "goods"|"services"|"works", "scope"?: "...", "estimatedAmount"?: 5000, "closesOn"?: "YYYY-MM-DD", "supplierIds"?: ["..."] }',
  requires: needsProcurementTeam,
  async preview(ctx, a) {
    const supplierNames: string[] = [];
    for (const sid of a.supplierIds ?? []) {
      const s = await getSupplier(ctx.env, ctx.tree, ctx.legalId, sid);
      if (s) supplierNames.push(s.name);
    }
    const next = "Saved as a draft RFQ. Nothing is sent to suppliers until you open and send it.";
    return {
      title: "Draft an RFQ sourcing event",
      summary: `Create a draft RFQ: ${a.title}`,
      lines: [
        { label: "Title", value: a.title },
        { label: "Category", value: a.category ?? "goods" },
        ...(a.requisitionId ? [{ label: "Requisition", value: a.requisitionId }] : []),
        ...(a.estimatedAmount ? [{ label: "Estimated value", value: `GHS ${money(a.estimatedAmount)}` }] : []),
        ...(a.closesOn ? [{ label: "Closes on", value: a.closesOn }] : []),
        { label: "Invited suppliers", value: supplierNames.length ? supplierNames.join(", ") : "None selected yet" },
        { label: "Company", value: ctx.activeUnitName },
      ],
      next,
      nextStep: next,
    };
  },
  async execute(ctx, a) {
    const event = await createEvent(ctx.env, ctx.tree, ctx.email, {
      entityId: ctx.unitId,
      requisitionId: a.requisitionId,
      method: "rfq",
      category: a.category ?? "goods",
      title: a.title,
      scope: a.scope ?? "",
      amount: a.estimatedAmount ? money(a.estimatedAmount) : undefined,
      closesOn: a.closesOn ?? "",
      invited: a.supplierIds ?? [],
      panel: [],
      directGround: "",
      directEvidence: "",
      frameworkId: "",
      framework: null,
    });
    return {
      ok: true,
      message: `Draft RFQ ${event.number} ("${event.title}") created.`,
      link: `/procurement/sourcing/${event.id}`,
      recordId: event.id,
      unitId: event.entityId,
    };
  },
};

const draftPoFromQuote: WriteTool<"draft_po_from_quote"> = {
  kind: "draft_po_from_quote",
  module: "procurement",
  tier: "T1",
  stage: 2,
  needsStepUp: false,
  touchesVault: false,
  description:
    '{ "kind": "draft_po_from_quote", "eventId"?: "...", "bidId"?: "...", "supplierId"?: "...", "lines"?: [{ "description": "...", "qty"?: 1, "unitPrice": 500 }], "neededBy"?: "YYYY-MM-DD", "deliverTo"?: "...", "notes"?: "..." }',
  requires: needsFinanceStaff,
  async preview(ctx, a) {
    const resolved = await resolvePoDraftSource(ctx, a);
    const total = resolved.lines.reduce((s, l) => s + Number(l.qty) * Number(l.unitPrice), 0);
    const next = "Saved as a draft purchase order. An approver who did not draft it must approve before it is placed.";
    return {
      title: "Draft a purchase order",
      summary: `Create a draft PO for ${resolved.supplierName}`,
      lines: [
        { label: "Supplier", value: resolved.supplierName },
        { label: "Items", value: resolved.lines.map((l) => `${l.qty} × ${l.description}`).join("; ").slice(0, 160) },
        { label: "Estimated total", value: `GHS ${money(total)}` },
        ...(a.neededBy ? [{ label: "Needed by", value: a.neededBy }] : []),
        ...(a.deliverTo ? [{ label: "Deliver to", value: a.deliverTo }] : []),
        { label: "Company", value: ctx.activeUnitName },
      ],
      next,
      nextStep: next,
    };
  },
  async execute(ctx, a, meta) {
    const resolved = await resolvePoDraftSource(ctx, a);
    const noteTag = meta?.proposalId ? `Drafted${viaAi(meta.proposalId)}` : "Drafted via Centra AI";
    const order = await saveOrder(
      ctx.env,
      ctx.tree,
      ctx.unitId,
      {
        supplierId: resolved.supplierId,
        lines: resolved.lines,
        neededBy: a.neededBy ?? "",
        deliverTo: a.deliverTo ?? "",
        notes: [resolved.defaultNote, a.notes, noteTag].filter(Boolean).join(". ").slice(0, 1000),
      },
      ctx.email,
    );
    return {
      ok: true,
      message: `Draft purchase order created for ${resolved.supplierName} (GHS ${order.total}).`,
      link: "/procurement/orders",
      recordId: order.id,
      unitId: ctx.unitId,
    };
  },
};

async function resolvePoDraftSource(
  ctx: AgentRuntimeContext,
  a: Extract<AiProposedAction, { kind: "draft_po_from_quote" }>,
): Promise<{
  supplierId: string;
  supplierName: string;
  lines: Array<{ description: string; qty: string; unitPrice: string }>;
  defaultNote: string;
}> {
  if (a.bidId || a.eventId) {
    const bid = a.bidId
      ? await ctx.env.DB.prepare(
          `SELECT b.id, b.event_id, b.supplier_id, b.amount_pesewas, e.entity_id, e.number, e.title
           FROM proc_bids b JOIN proc_events e ON e.id = b.event_id
           WHERE b.id = ? LIMIT 1`,
        )
          .bind(a.bidId)
          .first<{ id: string; event_id: string; supplier_id: string; amount_pesewas: number; entity_id: string; number: string; title: string }>()
      : await ctx.env.DB.prepare(
          `SELECT b.id, b.event_id, b.supplier_id, b.amount_pesewas, e.entity_id, e.number, e.title
           FROM proc_bids b JOIN proc_events e ON e.id = b.event_id
           WHERE b.event_id = ? AND b.responsive = 1
           ORDER BY b.amount_pesewas ASC LIMIT 1`,
        )
          .bind(a.eventId!)
          .first<{ id: string; event_id: string; supplier_id: string; amount_pesewas: number; entity_id: string; number: string; title: string }>();
    if (!bid) throw new InvoiceError("No matching supplier quote/bid was found", 404);
    if (!ctx.unitIds.includes(bid.entity_id) && ctx.tree.legalUnit(bid.entity_id).id !== ctx.legalId) {
      throw new InvoiceError("That supplier quote belongs to a different company", 403);
    }
    const supplier = await getSupplier(ctx.env, ctx.tree, ctx.unitId, bid.supplier_id);
    if (!supplier) throw new InvoiceError("Supplier is not in this company's register", 404);
    const lines = a.lines?.length
      ? a.lines.map((l) => ({ description: l.description, qty: String(l.qty ?? 1), unitPrice: money(l.unitPrice) }))
      : [{ description: `${bid.title} (${bid.number})`.slice(0, 240), qty: "1", unitPrice: fromPesewas(bid.amount_pesewas) }];
    return {
      supplierId: bid.supplier_id,
      supplierName: supplier.name,
      lines,
      defaultNote: `From supplier quote on ${bid.number}`,
    };
  }
  if (!a.supplierId || !a.lines?.length) {
    throw new InvoiceError("Provide either a sourcing event/bid ID, or a supplierId with order lines", 400);
  }
  const supplier = await getSupplier(ctx.env, ctx.tree, ctx.unitId, a.supplierId);
  if (!supplier) throw new InvoiceError("Choose a supplier from this company's register", 404);
  return {
    supplierId: a.supplierId,
    supplierName: supplier.name,
    lines: a.lines.map((l) => ({ description: l.description, qty: String(l.qty ?? 1), unitPrice: money(l.unitPrice) })),
    defaultNote: "",
  };
}

const draftStocktakeSheet: WriteTool<"draft_stocktake_sheet"> = {
  kind: "draft_stocktake_sheet",
  module: "inventory",
  tier: "T1",
  stage: 2,
  needsStepUp: false,
  touchesVault: false,
  description:
    '{ "kind": "draft_stocktake_sheet", "warehouseId": "...", "itemIds"?: ["..."], "note"?: "..." }',
  requires: needsStorekeeper,
  async preview(ctx, a) {
    const wh = await ctx.env.DB.prepare(
      "SELECT id, name, active FROM inv_warehouses WHERE id = ? AND entity_id = ?",
    )
      .bind(a.warehouseId, ctx.legalId)
      .first<{ id: string; name: string; active: number }>();
    if (!wh || !wh.active) throw new InvoiceError("Choose an active warehouse in this company", 404);
    const scopeLabel = a.itemIds?.length
      ? `${a.itemIds.length} selected item${a.itemIds.length === 1 ? "" : "s"}`
      : "All active items in this warehouse";
    const next = "Opens an uncounted stocktake sheet with a snapshot of system quantities. No stock balances are adjusted.";
    return {
      title: "Create a stocktake count sheet",
      summary: `Open a stocktake sheet for ${wh.name}`,
      lines: [
        { label: "Warehouse", value: wh.name },
        { label: "Scope", value: scopeLabel },
        ...(a.note ? [{ label: "Note", value: a.note }] : []),
        { label: "Company", value: ctx.activeUnitName },
      ],
      next,
      nextStep: next,
    };
  },
  async execute(ctx, a) {
    const wh = await ctx.env.DB.prepare(
      "SELECT id, name, active FROM inv_warehouses WHERE id = ? AND entity_id = ?",
    )
      .bind(a.warehouseId, ctx.legalId)
      .first<{ id: string; name: string; active: number }>();
    if (!wh || !wh.active) throw new InvoiceError("Choose an active warehouse in this company", 404);

    let snapshot: Array<{ item_id: string; qty_system: number; cost_wavg_pesewas: number }>;
    if (a.itemIds && a.itemIds.length > 0) {
      const uniqueIds = [...new Set(a.itemIds)];
      const marks = uniqueIds.map(() => "?").join(",");
      const { results } = await ctx.env.DB.prepare(
        `SELECT i.id AS item_id, COALESCE(l.qty_on_hand, 0) AS qty_system, i.cost_wavg_pesewas
         FROM inv_items i
         LEFT JOIN inv_stock_levels l ON l.item_id = i.id AND l.warehouse_id = ?
         WHERE i.entity_id = ? AND i.active = 1 AND i.id IN (${marks})
         ORDER BY i.name`,
      )
        .bind(wh.id, ctx.legalId, ...uniqueIds)
        .all<{ item_id: string; qty_system: number; cost_wavg_pesewas: number }>();
      snapshot = results;
    } else {
      const { results } = await ctx.env.DB.prepare(
        `SELECT l.item_id, l.qty_on_hand AS qty_system, i.cost_wavg_pesewas
         FROM inv_stock_levels l
         JOIN inv_items i ON i.id = l.item_id
         WHERE l.warehouse_id = ? AND l.entity_id = ? AND i.active = 1
         ORDER BY i.name`,
      )
        .bind(wh.id, ctx.legalId)
        .all<{ item_id: string; qty_system: number; cost_wavg_pesewas: number }>();
      if (results.length > 0) {
        snapshot = results;
      } else {
        const { results: catalog } = await ctx.env.DB.prepare(
          `SELECT id AS item_id, 0 AS qty_system, cost_wavg_pesewas
           FROM inv_items WHERE entity_id = ? AND active = 1 ORDER BY name LIMIT 200`,
        )
          .bind(ctx.legalId)
          .all<{ item_id: string; qty_system: number; cost_wavg_pesewas: number }>();
        snapshot = catalog;
      }
    }
    if (!snapshot.length) throw new InvoiceError("Add at least one active item before starting a stocktake", 409);

    const id = crypto.randomUUID();
    const countNo = await nextInvNumber(ctx.env, ctx.legalId, "STK");
    const now = nowIso();
    await ctx.env.DB.batch([
      ctx.env.DB.prepare(
        `INSERT INTO inv_stocktakes (id, entity_id, count_no, warehouse_id, status, note, created_at)
         VALUES (?, ?, ?, ?, 'open', ?, ?)`,
      ).bind(id, ctx.legalId, countNo, wh.id, a.note ?? "", now),
      ...snapshot.map((s) =>
        ctx.env.DB.prepare(
          `INSERT INTO inv_stocktake_lines (
             id, stocktake_id, item_id, qty_system, qty_counted, variance, unit_cost_pesewas, reason
           ) VALUES (?, ?, ?, ?, NULL, 0, ?, '')`,
        ).bind(crypto.randomUUID(), id, s.item_id, s.qty_system, s.cost_wavg_pesewas),
      ),
    ]);
    return {
      ok: true,
      message: `Opened stocktake sheet ${countNo} for ${wh.name} (${snapshot.length} item${snapshot.length === 1 ? "" : "s"}).`,
      link: "/inventory/stocktakes",
      recordId: id,
      unitId: ctx.legalId,
    };
  },
};

const draftGrn: WriteTool<"draft_grn"> = {
  kind: "draft_grn",
  module: "inventory",
  tier: "T1",
  stage: 2,
  needsStepUp: false,
  touchesVault: false,
  description:
    '{ "kind": "draft_grn", "warehouseId": "...", "purchaseOrderId"?: "...", "supplierName"?: "...", "deliveryNoteNo"?: "...", "receivedOn"?: "YYYY-MM-DD", "note"?: "...", "lines": [{ "itemId": "...", "qtyExpected"?: 10, "qtyReceived": 10, "qtyRejected"?: 0, "unitCost"?: 50, "batchNo"?: "..." }] }',
  requires: needsStorekeeper,
  async preview(ctx, a) {
    const wh = await ctx.env.DB.prepare("SELECT id, name FROM inv_warehouses WHERE id = ? AND entity_id = ?")
      .bind(a.warehouseId, ctx.legalId)
      .first<{ id: string; name: string }>();
    if (!wh) throw new InvoiceError("Receiving warehouse not found in this company", 404);
    let supplierName = a.supplierName ?? "";
    if (a.purchaseOrderId) {
      const po = await checkGrnPoLink(ctx, a.purchaseOrderId);
      if (!supplierName && po.supplierName) supplierName = po.supplierName;
    }
    const itemIds = [...new Set(a.lines.map((l) => l.itemId))];
    const { results: items } = await ctx.env.DB.prepare(
      `SELECT id, name FROM inv_items WHERE entity_id = ? AND id IN (${itemIds.map(() => "?").join(",")})`,
    )
      .bind(ctx.legalId, ...itemIds)
      .all<{ id: string; name: string }>();
    const itemMap = new Map(items.map((i) => [i.id, i.name]));
    for (const line of a.lines) {
      if (!itemMap.has(line.itemId)) throw new InvoiceError("One or more items do not exist in this company", 404);
      if (line.qtyReceived + (line.qtyRejected ?? 0) <= 0) {
        throw new InvoiceError("Each GRN line must have a received or rejected quantity above zero", 400);
      }
    }
    const next = "Saved as a draft GRN. Stock levels do not change until a storekeeper posts it.";
    return {
      title: "Draft a goods receipt note (GRN)",
      summary: `Create a draft GRN at ${wh.name}`,
      lines: [
        { label: "Warehouse", value: wh.name },
        ...(supplierName ? [{ label: "Supplier", value: supplierName }] : []),
        ...(a.purchaseOrderId ? [{ label: "Purchase order", value: a.purchaseOrderId }] : []),
        ...(a.deliveryNoteNo ? [{ label: "Delivery note", value: a.deliveryNoteNo }] : []),
        {
          label: "Lines",
          value: a.lines.map((l) => `${l.qtyReceived} × ${itemMap.get(l.itemId) ?? l.itemId}`).join("; ").slice(0, 180),
        },
        { label: "Company", value: ctx.activeUnitName },
      ],
      next,
      nextStep: next,
    };
  },
  async execute(ctx, a) {
    const wh = await ctx.env.DB.prepare("SELECT id, name FROM inv_warehouses WHERE id = ? AND entity_id = ?")
      .bind(a.warehouseId, ctx.legalId)
      .first<{ id: string; name: string }>();
    if (!wh) throw new InvoiceError("Receiving warehouse not found in this company", 404);
    let supplierName = a.supplierName ?? "";
    if (a.purchaseOrderId) {
      const po = await checkGrnPoLink(ctx, a.purchaseOrderId);
      if (!supplierName && po.supplierName) supplierName = po.supplierName;
    }
    const itemIds = [...new Set(a.lines.map((l) => l.itemId))];
    const { results: found } = await ctx.env.DB.prepare(
      `SELECT id FROM inv_items WHERE entity_id = ? AND id IN (${itemIds.map(() => "?").join(",")})`,
    )
      .bind(ctx.legalId, ...itemIds)
      .all<{ id: string }>();
    const foundSet = new Set(found.map((i) => i.id));
    for (const line of a.lines) {
      if (!foundSet.has(line.itemId)) throw new InvoiceError("One or more items do not exist in this company", 404);
      if (line.qtyReceived + (line.qtyRejected ?? 0) <= 0) {
        throw new InvoiceError("Each GRN line must have a received or rejected quantity above zero", 400);
      }
    }
    const grnId = crypto.randomUUID();
    const grnNo = await nextInvNumber(ctx.env, ctx.legalId, "GRN");
    const receivedOn = a.receivedOn || isoToday();
    const now = nowIso();
    await ctx.env.DB.batch([
      ctx.env.DB.prepare(
        `INSERT INTO inv_grns (
           id, entity_id, grn_no, warehouse_id, purchase_order_id, supplier_name, delivery_note_no,
           received_by, received_on, status, evidence_key, note, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', '', ?, ?)`,
      ).bind(
        grnId,
        ctx.legalId,
        grnNo,
        wh.id,
        a.purchaseOrderId ?? null,
        supplierName,
        a.deliveryNoteNo ?? "",
        ctx.email,
        receivedOn,
        a.note ?? "",
        now,
      ),
      ...a.lines.map((l) =>
        ctx.env.DB.prepare(
          `INSERT INTO inv_grn_lines (
             id, grn_id, item_id, po_line_id, qty_expected, qty_received, qty_rejected,
             unit_cost_pesewas, batch_no, expiry_on, create_asset
           ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, NULL, 0)`,
        ).bind(
          crypto.randomUUID(),
          grnId,
          l.itemId,
          l.qtyExpected ?? l.qtyReceived,
          l.qtyReceived,
          l.qtyRejected ?? 0,
          l.unitCost !== undefined ? toPesewas(money(l.unitCost)) : 0,
          l.batchNo ?? "",
        ),
      ),
    ]);
    return {
      ok: true,
      message: `Draft goods receipt note ${grnNo} created at ${wh.name}.`,
      link: "/inventory/grns",
      recordId: grnId,
      unitId: ctx.legalId,
    };
  },
};

async function checkGrnPoLink(ctx: AgentRuntimeContext, purchaseOrderId: string) {
  const po = await ctx.env.DB.prepare(
    "SELECT id, entity_id, status, supplier_id, data, created_by FROM purchase_orders WHERE id = ?",
  )
    .bind(purchaseOrderId)
    .first<{ id: string; entity_id: string; status: string; supplier_id: string; data: string; created_by: string }>();
  if (!po) throw new InvoiceError("Linked purchase order not found", 404);
  const poLegal = ctx.tree.byId.has(po.entity_id) ? ctx.tree.legalUnit(po.entity_id).id : po.entity_id;
  if (poLegal !== ctx.legalId) throw new InvoiceError("The linked purchase order belongs to a different company", 403);
  if (po.status === "cancelled") throw new InvoiceError("Cannot receive goods against a cancelled purchase order", 409);
  if (sameInvUser(po.created_by, ctx.email)) {
    throw new InvoiceError("Segregation of duties: the person who raised the purchase order cannot be the sole GRN receiver", 403);
  }
  let supplierName = "";
  if (po.supplier_id) {
    const sup = await ctx.env.DB.prepare("SELECT name FROM suppliers WHERE id = ?").bind(po.supplier_id).first<{ name: string }>();
    supplierName = sup?.name ?? "";
  }
  return { po, supplierName };
}

const createTask: WriteTool<"create_task"> = {
  kind: "create_task",
  module: "projects",
  tier: "T1",
  stage: 2,
  needsStepUp: false,
  touchesVault: false,
  description:
    '{ "kind": "create_task", "title": "...", "description"?: "...", "priority"?: "low"|"medium"|"high"|"urgent", "dueDate"?: "YYYY-MM-DD", "assigneeEmail"?: "user@company.com" }',
  requires: needsProjects,
  async preview(ctx, a) {
    const next = "The task is created and assigned. It starts as To do.";
    return {
      title: "Create a task",
      summary: `Create task "${a.title}"`,
      lines: [
        { label: "Title", value: a.title },
        ...(a.description ? [{ label: "Details", value: a.description }] : []),
        { label: "Priority", value: a.priority ?? "medium" },
        ...(a.dueDate ? [{ label: "Due", value: a.dueDate }] : []),
        { label: "Assigned to", value: a.assigneeEmail ?? "You" },
        { label: "Company", value: ctx.activeUnitName },
      ],
      next,
      nextStep: next,
    };
  },
  async execute(ctx, a) {
    const { env, legalId, email } = ctx;
    const actorNorm = normaliseEmail(email);
    const assigneeNorm = a.assigneeEmail ? normaliseEmail(a.assigneeEmail) : actorNorm;
    const taskId = crypto.randomUUID();
    const assignmentId = crypto.randomUUID();
    const now = nowIso();
    const priority: PmTaskPriority = a.priority ? PRIORITY_TO_PM[a.priority] : "P2";
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO pm_tasks (
           id, entity_id, title, description, category, visibility, status, priority,
           creator_user_id, department_id, project_id, primary_assignee_id,
           start_date, due_date, labels, recurrence_rule, completed_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, 'INDIVIDUAL', 'PRIVATE', 'TODO', ?, ?, NULL, NULL, ?, NULL, ?, '["centra-ai"]', 'none', NULL, ?, ?)`,
      ).bind(taskId, legalId, a.title, a.description ?? "", priority, actorNorm, assigneeNorm, a.dueDate ?? null, now, now),
      env.DB.prepare(
        `INSERT INTO pm_task_assignments (id, task_id, user_id, responsibility, status, assigned_by_id, created_at)
         VALUES (?, ?, ?, '', 'TODO', ?, ?)`,
      ).bind(assignmentId, taskId, assigneeNorm, actorNorm, now),
      env.DB.prepare(
        `INSERT INTO pm_assignment_activity (id, assignment_id, actor_user_id, from_status, to_status, created_at)
         VALUES (?, ?, ?, NULL, 'TODO', ?)`,
      ).bind(crypto.randomUUID(), assignmentId, actorNorm, now),
    ]);
    return {
      ok: true,
      message: `Task "${a.title}" created and assigned to ${assigneeNorm === actorNorm ? "you" : a.assigneeEmail}.`,
      link: "/projects/tasks",
      recordId: taskId,
      unitId: legalId,
    };
  },
};

const logTimesheet: WriteTool<"log_timesheet"> = {
  kind: "log_timesheet",
  module: "hr",
  tier: "T1",
  stage: 2,
  needsStepUp: false,
  touchesVault: false,
  description:
    '{ "kind": "log_timesheet", "hours": 4, "workDate": "YYYY-MM-DD", "notes": "..." } (use today\'s date from context for "today")',
  requires: needsHr,
  async preview(ctx, a) {
    const next = "Saved as a draft entry. You submit the week yourself from Timesheets.";
    return {
      title: "Log time",
      summary: `Log ${a.hours}h on ${a.workDate}`,
      lines: [
        { label: "Date", value: a.workDate },
        { label: "Hours", value: String(a.hours) },
        { label: "Notes", value: a.notes },
        { label: "Company", value: ctx.activeUnitName },
      ],
      next,
      nextStep: next,
    };
  },
  async execute(ctx, a) {
    const entry = await createTimesheetEntry(ctx.env, ctx.tree, ctx.email, ctx.access, {
      targetEntityId: ctx.unitId,
      costCenter: "",
      projectId: null,
      workDate: a.workDate,
      hours: a.hours,
      description: a.notes,
    });
    return {
      ok: true,
      message: `Logged ${entry.hours} hour${entry.hours === 1 ? "" : "s"} for ${entry.workDate} (saved as draft).`,
      link: "/hr/timesheets",
      recordId: entry.id,
      unitId: entry.targetEntityId,
    };
  },
};

// ============================================================================
// T2: Submit / Share & External Messages (9 tools)
// ============================================================================

const submitLeave: WriteTool<"submit_leave_request"> = {
  kind: "submit_leave_request",
  module: "hr",
  tier: "T2",
  stage: 2,
  needsStepUp: false,
  touchesVault: false,
  description:
    '{ "kind": "submit_leave_request", "startDate": "YYYY-MM-DD", "endDate": "YYYY-MM-DD", "reason": "..." } (this SUBMITS the request to the approver once confirmed)',
  requires: needsHr,
  async preview(ctx, a) {
    const next = "It goes to your approver straight away. You can withdraw it from My Leave.";
    return {
      title: "Submit a leave request",
      summary: `Request leave from ${a.startDate} to ${a.endDate}`,
      lines: [
        { label: "From", value: a.startDate },
        { label: "To", value: a.endDate },
        { label: "Reason", value: a.reason },
        { label: "Type", value: "Annual leave (or the first active leave type)" },
        { label: "Company", value: ctx.activeUnitName },
      ],
      next,
      nextStep: next,
    };
  },
  async execute(ctx, a) {
    if (a.endDate < a.startDate) throw new InvoiceError("Leave end date cannot be before the start date", 400);
    const emp = await ctx.env.DB.prepare("SELECT id FROM employees WHERE email_norm = ? AND status = 'active' LIMIT 1")
      .bind(ctx.emailNorm)
      .first<{ id: string }>();
    if (!emp) {
      return {
        ok: false,
        message: "No active employee record is linked to your sign-in yet. Ask HR to link your employee profile or submit from HR → My Leave.",
        link: "/hr/leave",
      };
    }
    const leaveType = await ctx.env.DB.prepare(
      `SELECT id, name FROM leave_types WHERE active = 1
       ORDER BY CASE WHEN lower(name) LIKE '%annual%' THEN 0 ELSE 1 END, sort ASC, name ASC LIMIT 1`,
    ).first<{ id: string; name: string }>();
    if (!leaveType) {
      return { ok: false, message: "No active leave types are configured yet. Please contact HR or open HR → My Leave.", link: "/hr/leave" };
    }
    try {
      const result = await askLeave(ctx.env, ctx.tree, ctx.email, {
        typeId: leaveType.id,
        startsOn: a.startDate,
        endsOn: a.endDate,
        startHalf: false,
        endHalf: false,
        note: a.reason,
        covering: "",
      });
      return {
        ok: true,
        message: `Submitted ${leaveType.name} request for ${a.startDate} to ${a.endDate} (${result.request.days} day${result.request.days === 1 ? "" : "s"}, ${result.request.status}).`,
        link: "/hr/leave",
        recordId: result.request.id,
        unitId: result.person.entityId,
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof InvoiceError ? err.message : "Could not submit your leave request right now.",
        link: "/hr/leave",
      };
    }
  },
};

/** The person's own request, with the course named by title matched against the ones offered to them. */
async function trainingNeedFrom(
  ctx: AgentRuntimeContext,
  a: Extract<AiProposedAction, { kind: "request_training" }>,
) {
  const mine = await myTraining(ctx.env, ctx.tree, ctx.email, ctx.today);
  if (!mine.employeeId) {
    throw new InvoiceError("No employee record is linked to your sign-in yet. Ask HR to link it, then request the training", 403);
  }
  let course: { id: string; title: string } | null = null;
  if (a.course) {
    const wanted = a.course.toLowerCase();
    const exact = mine.courses.filter((c) => c.title.toLowerCase() === wanted);
    const near = exact.length ? exact : mine.courses.filter((c) => c.title.toLowerCase().includes(wanted));
    if (near.length !== 1) {
      const offered = mine.courses.slice(0, 6).map((c) => c.title).join(", ");
      throw new InvoiceError(
        `${near.length ? "More than one course matches" : "No course matches"} "${a.course}"${offered ? `. Courses offered to you: ${offered}` : ""}`,
        400,
      );
    }
    course = near[0];
  }
  return {
    course,
    input: NeedInput.parse({
      title: a.title,
      kind: a.needKind ?? "skill",
      priority: a.priority ?? "medium",
      targetOn: a.targetOn ?? null,
      detail: a.detail ?? "",
      courseId: course?.id ?? null,
    }),
  };
}

const requestTraining: WriteTool<"request_training"> = {
  kind: "request_training",
  module: "hr",
  tier: "T2",
  stage: 2,
  needsStepUp: false,
  touchesVault: false,
  description:
    '{ "kind": "request_training", "title": "what the training is for", "needKind"?: "skill"|"compliance"|"development", "priority"?: "low"|"medium"|"high", "targetOn"?: "YYYY-MM-DD", "detail"?: "why", "course"?: "exact catalogue title from list_my_training" } (requests training for yourself; it goes to your line manager or HR once confirmed)',
  requires: needsHr,
  async preview(ctx, a) {
    const { course, input } = await trainingNeedFrom(ctx, a);
    const next = "It goes to your line manager (or HR, where you have none) to agree. You can drop it from My Training while it waits.";
    return {
      title: "Request training",
      summary: `Request training: ${input.title}`,
      lines: [
        { label: "Training", value: input.title },
        ...(course ? [{ label: "Course", value: course.title }] : []),
        { label: "Type", value: NEED_KIND_LABEL[input.kind] },
        { label: "Priority", value: PRIORITY_LABEL[input.priority] },
        ...(input.targetOn ? [{ label: "Needed by", value: input.targetOn }] : []),
        ...(input.detail ? [{ label: "Reason", value: input.detail }] : []),
        { label: "Company", value: ctx.activeUnitName },
      ],
      next,
      nextStep: next,
    };
  },
  async execute(ctx, a) {
    const { input } = await trainingNeedFrom(ctx, a);
    const { person, need } = await raiseNeed(ctx.env, ctx.tree, ctx.email, input);
    return {
      ok: true,
      message: `Requested training "${need.title}". It is waiting to be agreed.`,
      link: "/hr/training/me",
      // As on the HR route: the entry sits on the person's record.
      recordId: person.id,
      unitId: person.entityId,
    };
  },
};

const submitExpenseRequest: WriteTool<"submit_expense_request"> = {
  kind: "submit_expense_request",
  module: "finance",
  tier: "T2",
  stage: 2,
  needsStepUp: false,
  touchesVault: false,
  description: '{ "kind": "submit_expense_request", "expenseId": "...", "opsRequired"?: boolean }',
  requires: needsFinanceStaff,
  async currentUpdatedAt(ctx, a) {
    const row = await ctx.env.DB.prepare("SELECT updated_at FROM expenditures WHERE id = ? AND entity_id = ?")
      .bind(a.expenseId, ctx.unitId)
      .first<{ updated_at: string }>();
    return row?.updated_at ?? null;
  },
  async preview(ctx, a) {
    const expenses = new Expenses(ctx.env, ctx.tree, ctx.unitId, ctx.email, ctx.financeRole);
    const exp = await expenses.get(a.expenseId);
    if (exp.status !== "draft" && exp.status !== "returned") {
      throw new InvoiceError("Only a draft or returned expense request can be submitted", 409);
    }
    if (normaliseEmail(exp.requestedBy) !== ctx.emailNorm && !atLeast(ctx.financeRole, "finance")) {
      throw new InvoiceError("You can only submit your own expense request", 403);
    }
    const purpose = exp.items.find((i) => i.description)?.description || exp.reason || "Expenditure request";
    const next = "Goes to your line manager for endorsement and gets an EXP number.";
    return {
      title: "Submit an expense request",
      summary: `Submit expense request for ${exp.payee || purpose}`,
      lines: [
        { label: "Payee", value: exp.payee || "—" },
        { label: "Purpose", value: purpose },
        { label: "Total requested", value: `GHS ${exp.totals.requested}` },
        { label: "Status", value: exp.status },
        { label: "Company", value: ctx.activeUnitName },
      ],
      next,
      nextStep: next,
      expectedUpdatedAt: exp.updatedAt,
    };
  },
  async execute(ctx, a, meta) {
    const expenses = new Expenses(ctx.env, ctx.tree, ctx.unitId, ctx.email, ctx.financeRole);
    const current = await expenses.get(a.expenseId);
    if (meta?.expectedUpdatedAt && current.updatedAt && current.updatedAt !== meta.expectedUpdatedAt) {
      return {
        ok: false,
        code: "record_changed",
        message: "This changed since I prepared it. Here is the new version.",
      };
    }
    if (normaliseEmail(current.requestedBy) !== ctx.emailNorm && !atLeast(ctx.financeRole, "finance")) {
      throw new InvoiceError("You can only submit your own expense request", 403);
    }
    const saved = await expenses.submit(a.expenseId, { opsRequired: Boolean(a.opsRequired) });
    await expenseNotices(ctx.env, ctx.tree, ctx.unitId, saved, ctx.email);
    return {
      ok: true,
      message: `Submitted expense request ${saved.number} (GHS ${saved.totals.requested}) for endorsement.`,
      link: `/finance/expenditure?open=${encodeURIComponent(saved.id)}`,
      recordId: saved.id,
      unitId: ctx.unitId,
    };
  },
};

const submitRequisition: WriteTool<"submit_requisition"> = {
  kind: "submit_requisition",
  module: "procurement",
  tier: "T2",
  stage: 2,
  needsStepUp: false,
  touchesVault: false,
  description: '{ "kind": "submit_requisition", "requisitionId": "..." }',
  requires: needsProcurement,
  async currentUpdatedAt(ctx, a) {
    const row = await ctx.env.DB.prepare("SELECT updated_at FROM proc_requisitions WHERE id = ?")
      .bind(a.requisitionId)
      .first<{ updated_at: string }>();
    return row?.updated_at ?? null;
  },
  async preview(ctx, a) {
    const req = await getRequisition(ctx.env, ctx.tree, ctx.email, a.requisitionId);
    if (!req.can.submit) throw new InvoiceError("Only the requester can submit a draft, declined, or withdrawn requisition", 409);
    const next = "Assigns a PR number and sends it down the procurement approval chain.";
    return {
      title: "Submit a purchase requisition",
      summary: `Submit requisition "${req.title}"`,
      lines: [
        { label: "Title", value: req.title },
        { label: "Category", value: req.category },
        { label: "Estimated total", value: `GHS ${req.estimate}` },
        { label: "Method", value: req.method },
        { label: "Company", value: req.entityName },
      ],
      next,
      nextStep: next,
      ...(req.splitWarning ? { warnings: [req.splitWarning] } : {}),
      expectedUpdatedAt: req.updatedAt,
    };
  },
  async execute(ctx, a, meta) {
    const current = await getRequisition(ctx.env, ctx.tree, ctx.email, a.requisitionId);
    if (meta?.expectedUpdatedAt && current.updatedAt && current.updatedAt !== meta.expectedUpdatedAt) {
      return {
        ok: false,
        code: "record_changed",
        message: "This changed since I prepared it. Here is the new version.",
      };
    }
    const submitted = await submitProcRequisition(ctx.env, ctx.tree, ctx.email, a.requisitionId);
    return {
      ok: true,
      message: `Submitted purchase requisition ${submitted.number} ("${submitted.title}") for approval.`,
      link: "/procurement/requisitions",
      recordId: submitted.id,
      unitId: submitted.entityId,
    };
  },
};

const submitInventoryRequisition: WriteTool<"submit_inventory_requisition"> = {
  kind: "submit_inventory_requisition",
  module: "inventory",
  tier: "T2",
  stage: 2,
  needsStepUp: false,
  touchesVault: false,
  description: '{ "kind": "submit_inventory_requisition", "requisitionId": "..." }',
  requires: needsInventory,
  async currentUpdatedAt(ctx, a) {
    const row = await ctx.env.DB.prepare("SELECT status, created_at FROM inv_requisitions WHERE id = ? AND entity_id = ?")
      .bind(a.requisitionId, ctx.legalId)
      .first<{ status: string; created_at: string }>();
    return row ? `${row.status}:${row.created_at}` : null;
  },
  async preview(ctx, a) {
    const row = await ctx.env.DB.prepare(
      `SELECT r.id, r.entity_id, r.req_no, r.purpose, r.status, r.requested_by, r.created_at, w.name AS warehouse_name
       FROM inv_requisitions r LEFT JOIN inv_warehouses w ON w.id = r.warehouse_id
       WHERE r.id = ? AND r.entity_id = ?`,
    )
      .bind(a.requisitionId, ctx.legalId)
      .first<{
        id: string;
        entity_id: string;
        req_no: string;
        purpose: string;
        status: string;
        requested_by: string;
        created_at: string;
        warehouse_name: string | null;
      }>();
    if (!row) throw new InvoiceError("That stock requisition does not exist in this company", 404);
    if (row.status !== "draft") throw new InvoiceError("Only draft stock requisitions can be submitted", 409);
    const isInvManager = moduleAtLeast("inventory", ctx.invRole ?? undefined, "inventory_manager");
    if (!sameInvUser(row.requested_by, ctx.email) && !isInvManager) {
      throw new InvoiceError("Only the requester or an Inventory manager can submit this requisition", 403);
    }
    const next = "Sends this stock requisition to an Inventory manager for approval.";
    return {
      title: "Submit a stock requisition",
      summary: `Submit ${row.req_no}`,
      lines: [
        { label: "Requisition", value: row.req_no },
        { label: "Warehouse", value: row.warehouse_name ?? "—" },
        { label: "Purpose", value: row.purpose },
        { label: "Company", value: ctx.activeUnitName },
      ],
      next,
      nextStep: next,
      expectedUpdatedAt: `${row.status}:${row.created_at}`,
    };
  },
  async execute(ctx, a, meta) {
    const row = await ctx.env.DB.prepare(
      "SELECT id, entity_id, req_no, status, requested_by, created_at FROM inv_requisitions WHERE id = ? AND entity_id = ?",
    )
      .bind(a.requisitionId, ctx.legalId)
      .first<{ id: string; entity_id: string; req_no: string; status: string; requested_by: string; created_at: string }>();
    if (!row) throw new InvoiceError("That stock requisition does not exist in this company", 404);
    const token = `${row.status}:${row.created_at}`;
    if (meta?.expectedUpdatedAt && token !== meta.expectedUpdatedAt) {
      return { ok: false, code: "record_changed", message: "This changed since I prepared it. Here is the new version." };
    }
    if (row.status !== "draft") throw new InvoiceError("Only draft stock requisitions can be submitted", 409);
    const isInvManager = moduleAtLeast("inventory", ctx.invRole ?? undefined, "inventory_manager");
    if (!sameInvUser(row.requested_by, ctx.email) && !isInvManager) {
      throw new InvoiceError("Only the requester or an Inventory manager can submit this requisition", 403);
    }
    const res = await ctx.env.DB.prepare("UPDATE inv_requisitions SET status = 'submitted' WHERE id = ? AND status = 'draft'")
      .bind(row.id)
      .run();
    if (!res.meta.changes) {
      return { ok: false, code: "record_changed", message: "This changed since I prepared it. Here is the new version." };
    }
    return {
      ok: true,
      message: `Submitted stock requisition ${row.req_no} for Inventory approval.`,
      link: "/inventory/requisitions",
      recordId: row.id,
      unitId: ctx.legalId,
    };
  },
};

async function loadVisibleTaskForAi(ctx: AgentRuntimeContext, taskId: string) {
  const row = await ctx.env.DB.prepare("SELECT * FROM pm_tasks WHERE id = ? AND entity_id = ?")
    .bind(taskId, ctx.legalId)
    .first<TaskRow>();
  if (!row) throw new InvoiceError("Task not found", 404);
  const [deptInfo, assignRes, partRes, authority] = await Promise.all([
    actorDepartmentIds(ctx.env, ctx.legalId, ctx.emailNorm),
    ctx.env.DB.prepare("SELECT user_id FROM pm_task_assignments WHERE task_id = ?").bind(taskId).all<{ user_id: string }>(),
    ctx.env.DB.prepare("SELECT department_id FROM pm_task_departments WHERE task_id = ?").bind(taskId).all<{ department_id: string }>(),
    getReportingAuthority(ctx.env, ctx.tree, ctx.emailNorm, ctx.legalId),
  ]);
  const assignedUserNorms = new Set(assignRes.results.map((r) => normaliseEmail(r.user_id)));
  const assignedTaskIds = assignedUserNorms.has(ctx.emailNorm) ? new Set([taskId]) : new Set<string>();
  const visible = canSeeTask(
    {
      id: row.id,
      visibility: row.visibility,
      creatorUserId: row.creator_user_id,
      departmentId: row.department_id,
      participatingDepartmentIds: partRes.results.map((r) => r.department_id),
      assigneeUserIds: [...assignedUserNorms],
    },
    ctx.emailNorm,
    deptInfo.allDeptIds,
    assignedTaskIds,
    authority.managedUserNorms,
  );
  if (!visible) throw new InvoiceError("Task not found", 404);
  return { row, deptInfo, assignedUserNorms, authority };
}

const commentOnTask: WriteTool<"comment_on_task"> = {
  kind: "comment_on_task",
  module: "projects",
  tier: "T2",
  stage: 2,
  needsStepUp: false,
  touchesVault: false,
  description: '{ "kind": "comment_on_task", "taskId": "...", "body": "..." }',
  requires: needsProjects,
  async preview(ctx, a) {
    const { row } = await loadVisibleTaskForAi(ctx, a.taskId);
    const next = "Posts your comment on the task so everyone on the task can see it.";
    return {
      title: "Comment on a task",
      summary: `Add comment to "${row.title}"`,
      lines: [
        { label: "Task", value: row.title },
        { label: "Status", value: row.status },
        { label: "Comment", value: a.body },
        { label: "Company", value: ctx.activeUnitName },
      ],
      next,
      nextStep: next,
    };
  },
  async execute(ctx, a) {
    const { row } = await loadVisibleTaskForAi(ctx, a.taskId);
    const id = crypto.randomUUID();
    const now = nowIso();
    await ctx.env.DB.batch([
      ctx.env.DB.prepare(
        "INSERT INTO pm_task_comments (id, task_id, author_user_id, body, created_at) VALUES (?, ?, ?, ?, ?)",
      ).bind(id, row.id, ctx.emailNorm, a.body, now),
      ctx.env.DB.prepare("UPDATE pm_tasks SET updated_at = ? WHERE id = ?").bind(now, row.id),
    ]);
    await recordTaskActivity(ctx.env, row.id, ctx.emailNorm, "task.commented", { commentId: id });
    return {
      ok: true,
      message: `Added your comment to "${row.title}".`,
      link: `/projects/tasks`,
      recordId: row.id,
      unitId: ctx.legalId,
    };
  },
};

const markNotificationsRead: WriteTool<"mark_notifications_read"> = {
  kind: "mark_notifications_read",
  module: "org",
  tier: "T2",
  stage: 2,
  needsStepUp: false,
  touchesVault: false,
  description: '{ "kind": "mark_notifications_read", "ids"?: ["..."] } (omit ids to mark all your unread notifications read)',
  requires: () => null,
  async preview(ctx, a) {
    const inbox = await listNotifications(ctx.env, ctx.email);
    const count = a.ids?.length ? a.ids.length : inbox.unread;
    const next = "Marks only your own selected notifications as read.";
    return {
      title: "Mark notifications read",
      summary: a.ids?.length ? `Mark ${count} notification${count === 1 ? "" : "s"} read` : `Mark all ${inbox.unread} unread notifications read`,
      lines: [
        { label: "Scope", value: a.ids?.length ? `${a.ids.length} selected notification${a.ids.length === 1 ? "" : "s"}` : `All unread (${inbox.unread})` },
        { label: "Account", value: ctx.email },
      ],
      next,
      nextStep: next,
    };
  },
  async execute(ctx, a) {
    const res = await markRead(ctx.env, ctx.email, a.ids ?? []);
    return {
      ok: true,
      message: `Notifications updated (${res.unread} unread remaining).`,
      link: "/notifications",
      recordId: ctx.emailNorm,
      unitId: ctx.legalId,
    };
  },
};

const updateOwnProfile: WriteTool<"update_own_profile"> = {
  kind: "update_own_profile",
  module: "org",
  tier: "T2",
  stage: 2,
  needsStepUp: false,
  touchesVault: false,
  description: '{ "kind": "update_own_profile", "name"?: "...", "title"?: "...", "digest"?: "instant"|"daily" }',
  requires: () => null,
  async preview(ctx, a) {
    if (a.name === undefined && a.title === undefined && a.digest === undefined) {
      throw new InvoiceError("Specify at least one profile field to update (name, title, or digest)", 400);
    }
    const cur = await profileOf(ctx.env, ctx.email);
    const lines: Preview["lines"] = [];
    if (a.name !== undefined) lines.push({ label: "Display name", value: `${cur.name || "—"} → ${a.name}` });
    if (a.title !== undefined) lines.push({ label: "Job title", value: `${cur.title || "—"} → ${a.title || "(cleared)"}` });
    if (a.digest !== undefined) lines.push({ label: "Email notices", value: `${cur.digest} → ${a.digest}` });
    const next = "Updates your own profile details visible to colleagues. Does not touch roles or private vault records.";
    return {
      title: "Update your profile",
      summary: "Update your own Centra profile",
      lines,
      next,
      nextStep: next,
    };
  },
  async execute(ctx, a) {
    const updated = await updateProfile(ctx.env, ctx.email, {
      ...(a.name !== undefined ? { name: a.name } : {}),
      ...(a.title !== undefined ? { title: a.title } : {}),
      ...(a.digest !== undefined ? { digest: a.digest } : {}),
    });
    return {
      ok: true,
      message: `Updated your profile (${updated.name}${updated.title ? `, ${updated.title}` : ""}).`,
      link: "/profile",
      recordId: ctx.emailNorm,
      unitId: ctx.legalId,
    };
  },
};

const sendInvoiceReminder: WriteTool<"send_invoice_reminder"> = {
  kind: "send_invoice_reminder",
  module: "finance",
  tier: "T2",
  stage: 2,
  needsStepUp: true,
  touchesVault: false,
  description:
    '{ "kind": "send_invoice_reminder", "invoiceId": "...", "to"?: "client@example.com", "cc"?: ["..."], "note"?: "...", "payLink"?: boolean } (EXTERNAL EMAIL — requires step-up and shows exact text & recipients)',
  requires: needsFinanceTeam,
  async currentUpdatedAt(ctx, a) {
    const row = await ctx.env.DB.prepare("SELECT updated_at FROM invoices WHERE id = ? AND entity_id = ?")
      .bind(a.invoiceId, ctx.unitId)
      .first<{ updated_at: string }>();
    return row?.updated_at ?? null;
  },
  async preview(ctx, a) {
    const inv = await ctx.env.DB.prepare("SELECT updated_at FROM invoices WHERE id = ? AND entity_id = ?")
      .bind(a.invoiceId, ctx.unitId)
      .first<{ updated_at: string }>();
    if (!inv) throw new InvoiceError("No such invoice in this company", 404);
    const mail = await composeEmail(ctx.env, ctx.tree, ctx.unitId, a.invoiceId, "reminder", a.note ?? "");
    const to = (a.to || mail.to || "").trim();
    if (!to) throw new InvoiceError("No client email address is set on this invoice. Provide a `to` email address.", 400);
    const recipients = [to, ...(a.cc ?? [])];
    const next = "Sends this exact reminder email to the client outside Centra. Requires authenticator or passkey confirmation.";
    return {
      title: `Send invoice reminder (${mail.number})`,
      summary: `Email payment reminder for ${mail.number} to ${to}`,
      lines: [
        { label: "Invoice", value: `${mail.number} (${mail.client || "Client"})` },
        { label: "Outstanding balance", value: `GHS ${mail.balance}` },
        { label: "To", value: to },
        ...(a.cc?.length ? [{ label: "CC", value: a.cc.join(", ") }] : []),
        { label: "Company", value: ctx.activeUnitName },
      ],
      externalMessage: {
        recipients,
        subject: mail.subject,
        body: mail.text,
      },
      warnings: ["This sends an external email outside Centra. Check the exact wording and recipients carefully."],
      next,
      nextStep: next,
      expectedUpdatedAt: inv.updated_at,
    };
  },
  async execute(ctx, a, meta) {
    const inv = await ctx.env.DB.prepare("SELECT updated_at FROM invoices WHERE id = ? AND entity_id = ?")
      .bind(a.invoiceId, ctx.unitId)
      .first<{ updated_at: string }>();
    if (!inv) throw new InvoiceError("No such invoice in this company", 404);
    if (meta?.expectedUpdatedAt && inv.updated_at !== meta.expectedUpdatedAt) {
      return { ok: false, code: "record_changed", message: "This changed since I prepared it. Here is the new version." };
    }
    const mail = await composeEmail(ctx.env, ctx.tree, ctx.unitId, a.invoiceId, "reminder", a.note ?? "");
    const to = (a.to || mail.to || "").trim();
    if (!to) throw new InvoiceError("Enter an email address for the client", 400);
    const sent = await sendInvoiceEmail(
      ctx.env,
      ctx.tree,
      ctx.unitId,
      a.invoiceId,
      {
        kind: "reminder",
        to,
        cc: (a.cc ?? []).join(", "),
        note: a.note ?? "",
        payLink: Boolean(a.payLink),
      },
      ctx.email,
    );
    return {
      ok: true,
      message: `Sent invoice reminder for ${sent.number} to ${sent.to}.`,
      link: "/finance/invoices",
      recordId: a.invoiceId,
      unitId: ctx.unitId,
    };
  },
};

const sendRfqToSuppliers: WriteTool<"send_rfq_to_suppliers"> = {
  kind: "send_rfq_to_suppliers",
  module: "procurement",
  tier: "T2",
  stage: 2,
  needsStepUp: true,
  touchesVault: false,
  description:
    '{ "kind": "send_rfq_to_suppliers", "eventId": "...", "note"?: "..." } (EXTERNAL EMAIL — opens RFQ and emails invited suppliers; requires step-up and shows exact text & recipients)',
  requires: needsProcurementTeam,
  async currentUpdatedAt(ctx, a) {
    const row = await ctx.env.DB.prepare("SELECT updated_at FROM proc_events WHERE id = ?")
      .bind(a.eventId)
      .first<{ updated_at: string }>();
    return row?.updated_at ?? null;
  },
  async preview(ctx, a) {
    const event = await getEvent(ctx.env, ctx.tree, ctx.email, a.eventId);
    if (!["draft", "open"].includes(event.status)) {
      throw new InvoiceError("Only a draft or open RFQ can be sent to suppliers", 409);
    }
    if (!event.invited.length) {
      throw new InvoiceError("Invite at least one supplier to this RFQ before sending", 409);
    }
    const recipients: string[] = [];
    const missingEmail: string[] = [];
    for (const inv of event.invited) {
      const sup = await getSupplier(ctx.env, ctx.tree, ctx.legalId, inv.id);
      if (sup?.email) recipients.push(`${sup.name} <${sup.email}>`);
      else missingEmail.push(inv.name || inv.id);
    }
    if (!recipients.length) {
      throw new InvoiceError("None of the invited suppliers have an email address on file", 409);
    }
    const subject = `Invitation to quote (${event.number}): ${event.title}`.slice(0, 120);
    const closingLine = event.closesOn ? `\nClosing date: ${event.closesOn}` : "";
    const body = [
      `Hello <Supplier Name>,`,
      "",
      `${ctx.activeUnitName} has invited you to submit a quotation for "${event.title}" (${event.number}).${closingLine}`,
      ...(event.scope ? ["", `Scope: ${event.scope}`] : []),
      ...(a.note ? ["", a.note] : []),
      "",
      "Each supplier receives a unique, expiring self-service portal link to submit their quote.",
    ].join("\n");
    const warnings = [
      "This sends external RFQ invitation emails to suppliers outside Centra.",
      ...(missingEmail.length ? [`Skipped (no email on file): ${missingEmail.join(", ")}`] : []),
      ...event.warnings,
    ];
    const next = "Opens the RFQ (if still draft) and emails unique quotation portal links to the listed suppliers. Requires step-up confirmation.";
    return {
      title: `Send RFQ ${event.number} to suppliers`,
      summary: `Send ${event.number} to ${recipients.length} supplier${recipients.length === 1 ? "" : "s"}`,
      lines: [
        { label: "RFQ", value: `${event.number} — ${event.title}` },
        { label: "Status", value: event.status },
        ...(event.closesOn ? [{ label: "Closes on", value: event.closesOn }] : []),
        { label: "Recipients", value: recipients.join(", ") },
        { label: "Company", value: event.entityName },
      ],
      externalMessage: {
        recipients,
        subject,
        body,
      },
      warnings,
      next,
      nextStep: next,
      expectedUpdatedAt: event.updatedAt,
    };
  },
  async execute(ctx, a, meta) {
    const event = await getEvent(ctx.env, ctx.tree, ctx.email, a.eventId);
    if (meta?.expectedUpdatedAt && event.updatedAt !== meta.expectedUpdatedAt) {
      return { ok: false, code: "record_changed", message: "This changed since I prepared it. Here is the new version." };
    }
    if (!["draft", "open"].includes(event.status)) {
      throw new InvoiceError("Only a draft or open RFQ can be sent to suppliers", 409);
    }
    if (event.status === "draft") {
      await openEvent(ctx.env, ctx.tree, ctx.email, event.id);
    }
    let sentCount = 0;
    for (const inv of event.invited) {
      const sup = await getSupplier(ctx.env, ctx.tree, ctx.legalId, inv.id);
      if (!sup?.email) continue;
      await createPortalInvite(ctx.env, ctx.tree, ctx.email, event.id, {
        supplierId: inv.id,
        sendEmail: true,
        expiresInDays: 14,
      });
      sentCount += 1;
    }
    return {
      ok: true,
      message: `Sent RFQ ${event.number} invitations to ${sentCount} supplier${sentCount === 1 ? "" : "s"}.`,
      link: `/procurement/sourcing/${event.id}`,
      recordId: event.id,
      unitId: event.entityId,
    };
  },
};

export const STAGE2_WRITE_TOOLS = {
  // T1 Own Drafts
  draft_invoice: draftInvoice,
  draft_quote: draftQuote,
  draft_expense_request: draftExpenseRequest,
  draft_requisition: draftRequisition,
  draft_inventory_requisition: draftInventoryRequisition,
  draft_rfq: draftRfq,
  draft_po_from_quote: draftPoFromQuote,
  draft_stocktake_sheet: draftStocktakeSheet,
  draft_grn: draftGrn,
  create_task: createTask,
  log_timesheet: logTimesheet,
  // T2 Submit / Share
  submit_leave_request: submitLeave,
  request_training: requestTraining,
  submit_expense_request: submitExpenseRequest,
  submit_requisition: submitRequisition,
  submit_inventory_requisition: submitInventoryRequisition,
  comment_on_task: commentOnTask,
  mark_notifications_read: markNotificationsRead,
  update_own_profile: updateOwnProfile,
  send_invoice_reminder: sendInvoiceReminder,
  send_rfq_to_suppliers: sendRfqToSuppliers,
} as const;

export type Stage2WriteKind = keyof typeof STAGE2_WRITE_TOOLS;

export const STAGE2_AUDIT_ACTION: Record<Stage2WriteKind, { kind: ActivityKind; action: string }> = {
  draft_invoice: { kind: "invoice", action: "ai.invoice.drafted" },
  draft_quote: { kind: "invoice", action: "ai.finance.draft_quote" },
  draft_expense_request: { kind: "expense", action: "ai.finance.draft_expense" },
  draft_requisition: { kind: "purchase", action: "ai.procurement.draft_requisition" },
  draft_inventory_requisition: { kind: "inventory", action: "ai.inventory.draft_requisition" },
  draft_rfq: { kind: "purchase", action: "ai.procurement.draft_rfq" },
  draft_po_from_quote: { kind: "purchase", action: "ai.procurement.draft_po" },
  draft_stocktake_sheet: { kind: "inventory", action: "ai.inventory.draft_stocktake" },
  draft_grn: { kind: "inventory", action: "ai.inventory.draft_grn" },
  create_task: { kind: "projects", action: "ai.task.created" },
  log_timesheet: { kind: "hr", action: "ai.timesheet.logged" },
  submit_leave_request: { kind: "hr", action: "ai.leave.requested" },
  request_training: { kind: "hr", action: "ai.training.requested" },
  submit_expense_request: { kind: "expense", action: "ai.finance.submit_expense" },
  submit_requisition: { kind: "purchase", action: "ai.procurement.submit_requisition" },
  submit_inventory_requisition: { kind: "inventory", action: "ai.inventory.submit_requisition" },
  comment_on_task: { kind: "projects", action: "ai.projects.comment_task" },
  mark_notifications_read: { kind: "org", action: "ai.org.mark_notifications_read" },
  update_own_profile: { kind: "people", action: "ai.org.update_own_profile" },
  send_invoice_reminder: { kind: "invoice", action: "ai.finance.send_invoice_reminder" },
  send_rfq_to_suppliers: { kind: "purchase", action: "ai.procurement.send_rfq" },
};

/** Audit summaries name the record, never an amount, TIN, or account number (activity.ts rule). */
export function stage2AuditSummary(
  a: Extract<AiProposedAction, { kind: Stage2WriteKind }>,
  proposalId: string,
): string {
  switch (a.kind) {
    case "draft_invoice":
      return `Drafted invoice for ${a.clientName}${viaAi(proposalId)}`;
    case "draft_quote":
      return `Drafted quote for ${a.clientName}${viaAi(proposalId)}`;
    case "draft_expense_request":
      return `Drafted expense request for ${a.payee}${viaAi(proposalId)}`;
    case "draft_requisition":
      return `Drafted purchase requisition "${a.title}"${viaAi(proposalId)}`;
    case "draft_inventory_requisition":
      return `Drafted stock requisition (${a.purpose.slice(0, 60)})${viaAi(proposalId)}`;
    case "draft_rfq":
      return `Drafted RFQ "${a.title}"${viaAi(proposalId)}`;
    case "draft_po_from_quote":
      return `Drafted purchase order${viaAi(proposalId)}`;
    case "draft_stocktake_sheet":
      return `Opened stocktake sheet${viaAi(proposalId)}`;
    case "draft_grn":
      return `Drafted goods receipt note${viaAi(proposalId)}`;
    case "create_task":
      return `Created task "${a.title}"${viaAi(proposalId)}`;
    case "log_timesheet":
      return `Logged ${a.hours}h on ${a.workDate}${viaAi(proposalId)}`;
    case "submit_leave_request":
      return `Requested leave ${a.startDate} to ${a.endDate}${viaAi(proposalId)}`;
    case "request_training":
      return `Requested training "${a.title}"${viaAi(proposalId)}`;
    case "submit_expense_request":
      return `Submitted expense request ${a.expenseId.slice(0, 8)}${viaAi(proposalId)}`;
    case "submit_requisition":
      return `Submitted purchase requisition ${a.requisitionId.slice(0, 8)}${viaAi(proposalId)}`;
    case "submit_inventory_requisition":
      return `Submitted stock requisition ${a.requisitionId.slice(0, 8)}${viaAi(proposalId)}`;
    case "comment_on_task":
      return `Commented on task ${a.taskId.slice(0, 8)}${viaAi(proposalId)}`;
    case "mark_notifications_read":
      return `Marked notifications read${viaAi(proposalId)}`;
    case "update_own_profile":
      return `Updated own profile${viaAi(proposalId)}`;
    case "send_invoice_reminder":
      return `Sent invoice reminder for ${a.invoiceId.slice(0, 8)}${viaAi(proposalId)}`;
    case "send_rfq_to_suppliers":
      return `Sent RFQ ${a.eventId.slice(0, 8)} to suppliers${viaAi(proposalId)}`;
  }
}

export type { WriteExecuteMeta };

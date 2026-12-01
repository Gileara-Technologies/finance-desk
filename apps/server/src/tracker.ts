// The tracker: every request a person can see, across all their units, in one list.
// Expenditure requests and invoice requests, with the stage each is at, how long it has
// waited there, and whether the next step is this person's to take.
//
// Drafts are private: only the person who started one sees it here.
import { normaliseEmail, pendingSignoffs, type ApprovalTier } from "@finance-desk/core";
import { rulesFor, standingInFor } from "./controls";
import type { Env } from "./env";
import { namesFor } from "./people";
import { atLeast, type Role, type Tree } from "./units";

const EXPENSE_STAGES = ["Draft", "Endorsement", "Operational review", "Finance verification", "Authorisation", "Payment", "Paid", "Reconciled"];
const EXPENSE_INDEX: Record<string, number> = { draft: 0, returned: 0, endorsement: 1, submitted: 1, ops: 2, verification: 3, authorisation: 4, payment: 5, approved: 5, paid: 6, reconciled: 7 };
const EXPENSE_CLOSED = new Set(["paid", "reconciled", "rejected", "cancelled"]);

const REQUEST_STAGES = ["Draft", "With finance", "Proforma sent", "Invoice issued"];
const REQUEST_INDEX: Record<string, number> = { draft: 0, returned: 0, waiting: 1, proforma: 2, issued: 3 };
const REQUEST_CLOSED = new Set(["issued", "declined"]);

const STATUS_LABEL: Record<string, string> = {
  draft: "Draft", returned: "Sent back", endorsement: "Endorsement", submitted: "Endorsement", ops: "Operational review",
  verification: "Finance verification", authorisation: "Authorisation", payment: "Payment", approved: "Payment",
  paid: "Paid", reconciled: "Reconciled", rejected: "Rejected", cancelled: "Cancelled",
  waiting: "With finance", proforma: "Proforma sent", issued: "Invoice issued", declined: "Declined",
};

export interface TrackerItem {
  type: "expense" | "request";
  id: string;
  unitId: string;
  unitName: string;
  unitPrefix: string;
  number: string | null;
  title: string;
  amount: string;
  status: string;
  statusLabel: string;
  stage: number;
  stages: string[];
  open: boolean;
  requestedBy: string;
  requestedByName: string;
  createdAt: string;
  updatedAt: string;
  daysWaiting: number;
  /** The next step is this person's to take. */
  mine: boolean;
  actionable: boolean;
  nextStep: string;
  link: string;
}

function days(since: string, now: number): number {
  const t = Date.parse(since);
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 86_400_000)) : 0;
}

function lineTotal(lines: unknown): string {
  if (!Array.isArray(lines)) return "0.00";
  let cents = 0;
  for (const line of lines as { quantity?: string; unitPrice?: string }[]) {
    const q = Number(String(line?.quantity ?? "1").replaceAll(",", "")) || 0;
    const p = Number(String(line?.unitPrice ?? "0").replaceAll(",", "")) || 0;
    cents += Math.round(q * p * 100);
  }
  return (cents / 100).toFixed(2);
}

/** What happens next on an expenditure request, and whether this person can do it. */
export function expenseNext(status: string, role: Role | undefined, isRequester: boolean): { step: string; actionable: boolean } {
  if (status === "draft") return { step: "Finish and submit", actionable: isRequester && atLeast(role, "staff") };
  if (status === "returned") return { step: "Correct and submit again", actionable: isRequester && atLeast(role, "staff") };
  if (status === "endorsement" || status === "submitted") return { step: "Endorsement by an approver", actionable: !isRequester && atLeast(role, "approver") };
  if (status === "ops") return { step: "Operational review by an approver", actionable: !isRequester && atLeast(role, "approver") };
  if (status === "verification") return { step: "Verification by finance", actionable: atLeast(role, "finance") };
  if (status === "authorisation") return { step: "Authorisation by finance", actionable: atLeast(role, "finance") };
  if (status === "payment" || status === "approved") return { step: "Payment by finance", actionable: atLeast(role, "finance") };
  if (status === "paid") return { step: "Reconciliation by finance", actionable: false };
  return { step: "Closed", actionable: false };
}

/** What happens next on an invoice request, and whether this person can do it. */
export function requestNext(status: string, role: Role | undefined, isRequester: boolean): { step: string; actionable: boolean } {
  if (status === "draft") return { step: "Finish and send to finance", actionable: isRequester && atLeast(role, "staff") };
  if (status === "returned") return { step: "Correct and send again", actionable: isRequester && atLeast(role, "staff") };
  if (status === "waiting") return { step: "Finance prepares a proforma or issues the invoice", actionable: atLeast(role, "finance") };
  if (status === "proforma") return { step: "Finance issues the official invoice", actionable: atLeast(role, "finance") };
  return { step: "Closed", actionable: false };
}

interface Row {
  id: string;
  entity_id: string;
  number: string | null;
  status: string;
  data: string;
  requested_by: string;
  created_at: string;
  updated_at: string;
}

export async function tracker(env: Env, tree: Tree, access: Map<string, Role>, email: string, now = Date.now()) {
  const ids = [...access.keys()];
  const empty = { items: [] as TrackerItem[], counts: { needsMe: 0, mine: 0, open: 0, stuck: 0 } };
  if (!ids.length) return empty;
  const marks = ids.map(() => "?").join(",");
  const me = normaliseEmail(email);
  const [expenses, requests] = await Promise.all([
    env.DB.prepare(`SELECT id, entity_id, number, status, data, requested_by, created_at, updated_at FROM expenditures WHERE entity_id IN (${marks}) AND (status <> 'draft' OR requested_by = ?) ORDER BY updated_at DESC LIMIT 500`)
      .bind(...ids, email)
      .all<Row>(),
    env.DB.prepare(`SELECT id, entity_id, number, status, data, requested_by, created_at, updated_at FROM invoice_requests WHERE entity_id IN (${marks}) AND (status <> 'draft' OR requested_by = ?) ORDER BY updated_at DESC LIMIT 500`)
      .bind(...ids, email)
      .all<Row>(),
  ]);
  const names = await namesFor(env, [...expenses.results, ...requests.results].map((r) => r.requested_by));
  const items: TrackerItem[] = [];

  // Amount rules: a request at authorisation may first need named people to sign it off.
  const rules = new Map<string, ApprovalTier[]>();
  const signFor = new Set([me, ...(await standingInFor(env, email)).map((e) => normaliseEmail(e))]);
  for (const r of expenses.results) {
    const data = JSON.parse(r.data || "{}");
    const unit = tree.byId.get(r.entity_id);
    const requester = normaliseEmail(r.requested_by) === me;
    let next = expenseNext(r.status, access.get(r.entity_id), requester);
    if (r.status === "authorisation") {
      if (!rules.has(r.entity_id)) rules.set(r.entity_id, (await rulesFor(env, tree, r.entity_id)).tiers);
      const pending = pendingSignoffs({ totals: data.totals || {}, signoffs: data.signoffs || [] }, rules.get(r.entity_id) || []);
      if (pending.length) {
        const signer = pending.some((t) => t.approvers.some((a) => signFor.has(normaliseEmail(a))));
        next = { step: `Sign-off: ${pending.map((t) => t.label).join(", ")}`, actionable: signer && !requester };
      }
    }
    const purpose = (data.items || []).find((i: { description?: string }) => i?.description)?.description || "";
    items.push({
      type: "expense",
      id: r.id,
      unitId: r.entity_id,
      unitName: unit?.name || r.entity_id,
      unitPrefix: unit?.prefix || "",
      number: r.number,
      title: [data.payee, purpose].filter(Boolean).join(" · ") || "Expenditure request",
      amount: data.approvedAmount || data.totals?.requested || "0.00",
      status: r.status,
      statusLabel: STATUS_LABEL[r.status] || r.status,
      stage: EXPENSE_INDEX[r.status] ?? 0,
      stages: EXPENSE_STAGES,
      open: !EXPENSE_CLOSED.has(r.status),
      requestedBy: r.requested_by,
      requestedByName: names.get(normaliseEmail(r.requested_by)) || "",
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      daysWaiting: days(r.updated_at, now),
      mine: requester,
      actionable: next.actionable,
      nextStep: next.step,
      link: "expenditure.html",
    });
  }

  for (const r of requests.results) {
    const data = JSON.parse(r.data || "{}");
    const unit = tree.byId.get(r.entity_id);
    const requester = normaliseEmail(r.requested_by) === me;
    const next = requestNext(r.status, access.get(r.entity_id), requester);
    items.push({
      type: "request",
      id: r.id,
      unitId: r.entity_id,
      unitName: unit?.name || r.entity_id,
      unitPrefix: unit?.prefix || "",
      number: r.number,
      title: [data.clientName, data.description].filter(Boolean).join(" · ") || "Invoice request",
      amount: lineTotal(data.lines),
      status: r.status,
      statusLabel: STATUS_LABEL[r.status] || r.status,
      stage: REQUEST_INDEX[r.status] ?? 0,
      stages: REQUEST_STAGES,
      open: !REQUEST_CLOSED.has(r.status),
      requestedBy: r.requested_by,
      requestedByName: names.get(normaliseEmail(r.requested_by)) || "",
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      daysWaiting: days(r.updated_at, now),
      mine: requester,
      actionable: next.actionable,
      nextStep: next.step,
      link: "request.html",
    });
  }

  items.sort((a, b) => Number(b.actionable) - Number(a.actionable) || Number(b.open) - Number(a.open) || b.daysWaiting - a.daysWaiting || b.updatedAt.localeCompare(a.updatedAt));
  const open = items.filter((i) => i.open);
  return {
    items,
    counts: {
      needsMe: items.filter((i) => i.actionable).length,
      mine: open.filter((i) => i.mine).length,
      open: open.length,
      /** Open and untouched for more than three days. */
      stuck: open.filter((i) => i.daysWaiting > 3).length,
    },
  };
}

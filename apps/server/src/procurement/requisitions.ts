// Purchase requisitions (plan 2.1): anyone states a need: what, why, when, roughly how much, which
// cost centre. Centra suggests the method from the value (plan 1.4) and runs it through the
// requisition chain. Once approved it goes to the Procurement team to source.
import type { ProcMethod, ProcPolicy, Requisition, RequisitionInput, RequisitionList } from "@finance-desk/contracts";
import { DIRECT_GROUND_LABEL, PROC_CATEGORY_LABEL, PROC_METHOD_LABEL } from "@finance-desk/contracts";
import { Dec, InvoiceError, isoToday } from "@finance-desk/core";
import { and, desc, eq, inArray, ne, or } from "drizzle-orm";
import { logActivity } from "../activity";
import { procEvents, procFlows, procFrameworks, procRequisitions } from "../db/procurement";
import type { Env } from "../env";
import { nowIso } from "../http";
import { notify } from "../notify";
import { toPesewas } from "../receipts";
import type { Tree } from "../units";
import { type Band, bandOf, cedis, db, ghs, isTeam, nameMap, nameOf, needUnit, nextNumber, pesewas, policyFor, procAccess, same, teamFor } from "./common";
import { flowOut, flowsOn, latestFlow, mayOpenFlowRecord, onChain, onProcFlow, startProcFlow, withdrawProcFlow } from "./flow";
import { frameworkUsed } from "./frameworks";

type Row = typeof procRequisitions.$inferSelect;
interface Line { description: string; qty: string; unitPrice: string; total: string }

function cleanLines(raw: RequisitionInput["lines"]): { lines: Line[]; total: number } {
  let total = 0;
  const lines = raw.map((l, i) => {
    const qty = Dec.parse(String(l.qty || "1").replaceAll(",", "")) ?? null;
    const price = Dec.parse(String(l.unitPrice || "").replaceAll(",", "")) ?? null;
    if (!qty || qty.cmp(Dec.zero()) <= 0) throw new InvoiceError(`Line ${i + 1}: the quantity must be more than zero`);
    if (!price || price.cmp(Dec.zero()) <= 0) throw new InvoiceError(`Line ${i + 1}: enter an estimated unit price`);
    const t = toPesewas(qty.mul(price).round(2));
    total += t;
    return { description: l.description.trim(), qty: String(l.qty || "1").replaceAll(",", ""), unitPrice: cedis(toPesewas(price)), total: cedis(t) };
  });
  return { lines, total };
}

/** The method the policy points to for this value and category (plan 1.4). */
export function suggestMethod(band: Band, directGround: string, frameworkId: string): ProcMethod {
  if (frameworkId) return "call_off";
  if (directGround) return "direct";
  if (band === "micro") return "petty";
  if (band === "large") return "rft";
  return "rfq";
}

async function checkMethod(env: Env, tree: Tree, input: { entityId: string; category: string; method: ProcMethod; directGround: string; directEvidence: string; frameworkId: string }, band: Band, estimate: number) {
  if (input.method === "petty" && band !== "micro") throw new InvoiceError("Petty cash is only for the micro band. Use an RFQ or another method.");
  if (input.method === "rfq" && band === "large") throw new InvoiceError("Purchases in the large band go to tender (RFT) or, for services, an RFP");
  if (input.method === "rfp" && input.category === "goods") throw new InvoiceError("An RFP is for services or works, where the approach matters. Use an RFQ or RFT for goods.");
  if (input.method === "direct") {
    if (!input.directGround) throw new InvoiceError("Choose the ground for direct procurement");
    if (input.directEvidence.trim().length < 10) throw new InvoiceError("Explain and evidence the ground for direct procurement");
  }
  if (input.method === "call_off") {
    if (!input.frameworkId) throw new InvoiceError("Choose the framework agreement to call off from");
    const [fw] = await db(env).select().from(procFrameworks).where(eq(procFrameworks.id, input.frameworkId)).limit(1);
    if (!fw || fw.entityId !== tree.legalUnit(input.entityId).id) throw new InvoiceError("That framework agreement is not this company's", 404);
    const today = isoToday();
    if (fw.status !== "active" || fw.startsOn > today || fw.endsOn < today) throw new InvoiceError(`${fw.number} is not in force today`, 409);
    if (fw.category !== input.category) throw new InvoiceError(`${fw.number} covers ${fw.category}, not ${input.category}`);
    if (estimate > fw.perOrderPesewas) throw new InvoiceError(`${fw.number} allows orders up to ${ghs(fw.perOrderPesewas)}`);
    const used = await frameworkUsed(env, fw.id);
    if (used + estimate > fw.ceilingPesewas) throw new InvoiceError(`${fw.number} has ${ghs(fw.ceilingPesewas - used)} left of its ceiling`);
  }
}

const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3));

/** Splitting check (plan 1.4): similar requisitions in the window that together cross into a higher band. */
async function splitWarning(env: Env, tree: Tree, r: Row, policy: ProcPolicy): Promise<string | null> {
  if (!policy.splitDays || r.status === "cancelled") return null;
  const since = new Date(Date.parse(r.createdAt) - policy.splitDays * 86_400_000).toISOString();
  const legal = tree.legalUnit(r.entityId).id;
  const units = tree.subtree(legal).filter((u) => tree.legalUnit(u.id).id === legal).map((u) => u.id);
  const others = await db(env)
    .select({ id: procRequisitions.id, number: procRequisitions.number, title: procRequisitions.title, estimatePesewas: procRequisitions.estimatePesewas, createdAt: procRequisitions.createdAt, status: procRequisitions.status })
    .from(procRequisitions)
    .where(and(inArray(procRequisitions.entityId, units), eq(procRequisitions.category, r.category), ne(procRequisitions.id, r.id)));
  const mine = words(r.title);
  const near = others.filter((o) => o.createdAt >= since && !["cancelled", "declined", "withdrawn", "draft"].includes(o.status) && [...words(o.title)].some((w) => mine.has(w)));
  if (!near.length) return null;
  const together = near.reduce((s, o) => s + o.estimatePesewas, r.estimatePesewas);
  if (bandOf(policy, together) === bandOf(policy, r.estimatePesewas)) return null;
  return `Similar requisitions in the last ${policy.splitDays} days (${near.map((o) => o.number || "a draft").join(", ")}) come to ${ghs(together)} with this one, which is in the ${bandOf(policy, together)} band. Buying one need in parts to stay under a band is a breach of the policy.`;
}

async function out(env: Env, tree: Tree, r: Row, email: string, access: Map<string, string>): Promise<Requisition> {
  const { policy } = await policyFor(env, tree, r.entityId);
  const band = bandOf(policy, r.estimatePesewas);
  const flow = await latestFlow(env, "requisition", r.id);
  const events = await db(env).select({ id: procEvents.id, number: procEvents.number, method: procEvents.method, status: procEvents.status }).from(procEvents).where(eq(procEvents.requisitionId, r.id));
  const names = await nameMap(env, [r.requestedBy]);
  const orgUnit = r.orgUnitId ? await env.DB.prepare("SELECT name FROM org_units WHERE id = ?").bind(r.orgUnitId).first<{ name: string }>() : null;
  const where = tree.byId.get(r.entityId)?.name ?? r.entityId;
  const mine = same(r.requestedBy, email);
  const team = isTeam(access, r.entityId);
  return {
    id: r.id,
    number: r.number,
    entityId: r.entityId,
    entityName: tree.byId.get(r.entityId)?.name ?? r.entityId,
    category: r.category,
    title: r.title,
    justification: r.justification,
    lines: JSON.parse(r.lines) as Line[],
    estimate: cedis(r.estimatePesewas),
    band,
    suggestedMethod: suggestMethod(band, r.directGround ?? "", r.frameworkId ?? ""),
    method: r.method,
    costCentre: r.costCentre,
    orgUnitId: r.orgUnitId ?? null,
    orgUnitName: orgUnit?.name ?? null,
    forGroup: Boolean(r.forGroup),
    forLabel: r.forGroup ? "The whole group" : orgUnit ? `${orgUnit.name}, a unit of ${where}` : where,
    neededBy: r.neededBy,
    directGround: r.directGround,
    directEvidence: r.directEvidence,
    frameworkId: r.frameworkId,
    status: r.status,
    requestedBy: r.requestedBy,
    requestedByName: nameOf(names, r.requestedBy),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    splitWarning: await splitWarning(env, tree, r, policy),
    flow: flow ? flowOut(tree, flow, email) : null,
    events,
    can: {
      edit: mine && ["draft", "declined", "withdrawn"].includes(r.status),
      submit: mine && ["draft", "declined", "withdrawn"].includes(r.status),
      cancel: (mine || team) && ["draft", "approved", "declined", "withdrawn"].includes(r.status),
      source: team && r.status === "approved" && r.method !== "petty",
    },
  };
}

async function rowOf(env: Env, id: string) {
  const [r] = await db(env).select().from(procRequisitions).where(eq(procRequisitions.id, id)).limit(1);
  if (!r) throw new InvoiceError("No such requisition", 404);
  return r;
}

export async function requisitionRow(env: Env, id: string) {
  return rowOf(env, id);
}

export async function getRequisition(env: Env, tree: Tree, email: string, id: string) {
  const r = await rowOf(env, id);
  const access = await procAccess(env, tree, email);
  if (!same(r.requestedBy, email) && !(await mayOpenFlowRecord(env, tree, email, r.entityId, await flowsOn(env, "requisition", [r.id])))) throw new InvoiceError("No such requisition", 404);
  return out(env, tree, r, email, access);
}

export async function listRequisitions(env: Env, tree: Tree, email: string): Promise<RequisitionList> {
  const access = await procAccess(env, tree, email);
  const teamUnits = [...access.entries()].filter(([, role]) => role === "admin").map(([id]) => id);
  const rows = await db(env)
    .select()
    .from(procRequisitions)
    .where(teamUnits.length ? or(eq(procRequisitions.requestedBy, email), inArray(procRequisitions.entityId, teamUnits)) : eq(procRequisitions.requestedBy, email))
    .orderBy(desc(procRequisitions.updatedAt))
    .limit(300);
  // Those this person decides on, too.
  const flows = (await db(env).select().from(procFlows).where(eq(procFlows.kind, "requisition")).limit(500)).filter((f) => onChain(f, email));
  const have = new Set(rows.map((r) => r.id));
  const extra = flows.map((f) => f.recordId).filter((id) => !have.has(id));
  if (extra.length) rows.push(...(await db(env).select().from(procRequisitions).where(inArray(procRequisitions.id, extra.slice(0, 100)))));
  const list = [];
  for (const r of rows) {
    const { flow: _f, lines: _l, ...rest } = await out(env, tree, r, email, access);
    list.push(rest);
  }
  list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { requisitions: list, team: teamUnits.length > 0 };
}

async function clean(env: Env, tree: Tree, input: RequisitionInput) {
  const { lines, total } = cleanLines(input.lines);
  const { policy } = await policyFor(env, tree, input.entityId);
  const band = bandOf(policy, total);
  const directGround = input.directGround || "";
  const frameworkId = input.frameworkId || "";
  const method = (input.method || suggestMethod(band, directGround, frameworkId)) as ProcMethod;
  await checkMethod(env, tree, { entityId: input.entityId, category: input.category!, method, directGround, directEvidence: input.directEvidence ?? "", frameworkId }, band, total);
  const legalId = tree.legalUnit(input.entityId).id;
  const orgUnitId = input.orgUnitId || null;
  if (orgUnitId) {
    const u = await env.DB.prepare("SELECT entity_id FROM org_units WHERE id = ? AND active = 1").bind(orgUnitId).first<{ entity_id: string }>();
    if (!u || !tree.byId.has(u.entity_id) || tree.legalUnit(u.entity_id).id !== legalId) throw new InvoiceError("Choose a unit of that company");
  }
  const forGroup = Boolean(input.forGroup);
  if (forGroup && tree.get(legalId).parentId) throw new InvoiceError("Only the holding company buys for the whole group");
  if (forGroup && orgUnitId) throw new InvoiceError("A purchase for the whole group is not raised for one unit");
  return {
    orgUnitId,
    forGroup: forGroup ? 1 : 0,
    category: input.category!,
    title: input.title.trim(),
    justification: input.justification.trim(),
    lines: JSON.stringify(lines),
    estimatePesewas: total,
    costCentre: (input.costCentre ?? "").trim(),
    neededBy: input.neededBy || null,
    method,
    directGround: method === "direct" ? (directGround as Row["directGround"]) : null,
    directEvidence: method === "direct" ? (input.directEvidence ?? "").trim() : "",
    frameworkId: method === "call_off" ? frameworkId : null,
  };
}

export async function addRequisition(env: Env, tree: Tree, email: string, input: RequisitionInput) {
  const access = await procAccess(env, tree, email);
  needUnit(tree, access, input.entityId);
  const values = await clean(env, tree, input);
  const now = nowIso();
  const id = crypto.randomUUID();
  await db(env).insert(procRequisitions).values({ id, entityId: input.entityId, number: null, status: "draft", requestedBy: email, createdAt: now, updatedAt: now, decidedAt: null, ...values });
  if (input.submit) return submitRequisition(env, tree, email, id);
  return getRequisition(env, tree, email, id);
}

export async function editRequisition(env: Env, tree: Tree, email: string, id: string, input: RequisitionInput) {
  const r = await rowOf(env, id);
  if (!same(r.requestedBy, email)) throw new InvoiceError("Only the person who raised it changes it", 403);
  if (!["draft", "declined", "withdrawn"].includes(r.status)) throw new InvoiceError("A requisition is changed only while it is a draft, or after it was declined or withdrawn", 409);
  const access = await procAccess(env, tree, email);
  needUnit(tree, access, input.entityId);
  const values = await clean(env, tree, input);
  await db(env).update(procRequisitions).set({ ...values, entityId: input.entityId, status: "draft", updatedAt: nowIso() }).where(eq(procRequisitions.id, id));
  if (input.submit) return submitRequisition(env, tree, email, id);
  return getRequisition(env, tree, email, id);
}

export async function submitRequisition(env: Env, tree: Tree, email: string, id: string) {
  const r = await rowOf(env, id);
  if (!same(r.requestedBy, email)) throw new InvoiceError("Only the person who raised it sends it for approval", 403);
  if (!["draft", "declined", "withdrawn"].includes(r.status)) throw new InvoiceError("It has already been sent", 409);
  const number = r.number ?? (await nextNumber(env, tree, r.entityId, "PR"));
  const lines = JSON.parse(r.lines) as Line[];
  await db(env).update(procRequisitions).set({ number, status: "pending", updatedAt: nowIso() }).where(eq(procRequisitions.id, id));
  try {
    await startProcFlow(env, tree, {
      kind: "requisition",
      area: "requisition",
      recordId: id,
      entityId: r.entityId,
      requester: email,
      title: `${number}: ${r.title}`,
      details: [
        { label: "Category", value: PROC_CATEGORY_LABEL[r.category] },
        { label: "Estimated value", value: `${ghs(r.estimatePesewas)}` },
        { label: "Method", value: PROC_METHOD_LABEL[r.method] },
        ...(r.directGround ? [{ label: "Ground", value: DIRECT_GROUND_LABEL[r.directGround] }] : []),
        { label: "Why", value: r.justification },
        { label: "Items", value: lines.map((l) => `${l.qty} × ${l.description}`).join("; ") },
        ...(r.costCentre ? [{ label: "Cost centre", value: r.costCentre }] : []),
        ...(r.neededBy ? [{ label: "Needed by", value: r.neededBy }] : []),
      ],
      facts: { amount: cedis(r.estimatePesewas), category: r.category },
    });
  } catch (e) {
    await db(env).update(procRequisitions).set({ number, status: r.status }).where(eq(procRequisitions.id, id));
    throw e;
  }
  await logActivity(env, { unitId: r.entityId, kind: "purchase", recordId: id, action: "requisition", summary: `Raised requisition ${number}: ${r.title} (${ghs(r.estimatePesewas)})`, actor: email });
  return getRequisition(env, tree, email, id);
}

export async function cancelRequisition(env: Env, tree: Tree, email: string, id: string) {
  const r = await rowOf(env, id);
  const access = await procAccess(env, tree, email);
  if (!same(r.requestedBy, email) && !isTeam(access, r.entityId)) throw new InvoiceError("The person who raised it, or the Procurement team, cancels it", 403);
  if (r.status === "pending") {
    const flow = await latestFlow(env, "requisition", id);
    if (flow?.status === "pending") await withdrawProcFlow(env, tree, r.requestedBy, flow.id).catch(() => undefined);
  } else if (!["draft", "approved", "declined", "withdrawn"].includes(r.status)) throw new InvoiceError("Sourcing has started. Cancel the sourcing event first.", 409);
  await db(env).update(procRequisitions).set({ status: "cancelled", updatedAt: nowIso() }).where(eq(procRequisitions.id, id));
  return getRequisition(env, tree, email, id);
}

/** Move a requisition on once sourcing starts or the order is placed. */
export async function markRequisition(env: Env, id: string | null, status: "sourcing" | "ordered" | "approved") {
  if (!id) return;
  await db(env).update(procRequisitions).set({ status, updatedAt: nowIso() }).where(eq(procRequisitions.id, id));
}

onProcFlow("requisition", {
  async approved(env, tree, flow, by) {
    const r = await rowOf(env, flow.recordId);
    await db(env).update(procRequisitions).set({ status: "approved", decidedAt: nowIso(), updatedAt: nowIso() }).where(eq(procRequisitions.id, r.id));
    if (r.method === "petty") {
      await notify(env, [r.requestedBy], { unitId: r.entityId, kind: "procurement", recordId: r.id, title: `${r.number} is approved for petty cash`, body: "Buy it through Finance's petty cash with one quote or receipt.", link: `next/procurement/requisitions/${r.id}` }, by);
      return;
    }
    await notify(env, await teamFor(env, tree, r.entityId), { unitId: r.entityId, kind: "procurement", recordId: r.id, title: `To source: ${r.number} ${r.title}`, body: `Approved requisition, ${ghs(r.estimatePesewas)}, ${PROC_METHOD_LABEL[r.method]}.`, link: `next/procurement/requisitions/${r.id}` }, by);
  },
  async closed(env, _tree, flow, status) {
    await db(env).update(procRequisitions).set({ status, decidedAt: nowIso(), updatedAt: nowIso() }).where(eq(procRequisitions.id, flow.recordId));
  },
});

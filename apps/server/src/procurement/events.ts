// Sourcing events (plan 1.4 to 1.7): one RFQ, RFT, RFP, direct purchase or framework call-off.
//
//   draft ─open─▶ open (bids recorded) ─close─▶ evaluation (declarations, RFP scores)
//         ─recommend─▶ pending (award on its chain) ─approved─▶ awarded: a purchase order, or a
//         framework agreement when the event set one up.
//
// A call-off is awarded as soon as it is raised: the framework was competed already.
// Fewer responsive bids than the policy's minimum, or a direct purchase, sends the award down the
// stricter direct chain. Panel members declare conflicts before scoring; anyone who scored is
// kept off the award's chain; the person who ran the sourcing cannot approve it.
import type { EventInput, ProcBid, ProcEvent, ProcEventList, ProcPolicy } from "@finance-desk/contracts";
import { DIRECT_GROUND_LABEL, PROC_METHOD_LABEL } from "@finance-desk/contracts";
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import { logActivity } from "../activity";
import { procBids, procDeclarations, procEvents, procFlows, procFrameworks } from "../db/procurement";
import type { Env } from "../env";
import { nowIso } from "../http";
import { dispatchIntegrationEvent } from "../integrations";
import { notify } from "../notify";
import { companyUnits, getSupplier } from "../payables";
import type { Tree } from "../units";
import { bandOf, cedis, db, ghs, ghsOf, isTeam, minQuotesFor, nameMap, nameOf, needTeam, nextNumber, panelFor, pesewas, policyFor, procAccess, same, teamFor } from "./common";
import { flowOut, latestFlow, onChain, onProcFlow, startProcFlow, withdrawProcFlow } from "./flow";
import { frameworkUsed, makeFramework } from "./frameworks";
import { markRequisition, requisitionRow } from "./requisitions";
import { awardBlock, vettingMap } from "./suppliers";

type Row = typeof procEvents.$inferSelect;
type BidRow = typeof procBids.$inferSelect;
interface Criteria { estimatePesewas?: number; quality?: number; cost?: number; passMark?: number; framework?: { months: number; perOrder: string; ceiling: string } | null }
interface Recommendation { bidId: string; supplierId: string; amountPesewas: number; reason: string; by: string; at: string; direct: boolean }
type Scores = Record<string, { score: number; note: string; at: string; email: string }>;

const KIND: Record<Row["method"], string> = { rfq: "RFQ", rft: "RFT", rfp: "RFP", direct: "DP", call_off: "CO" };
const parse = <T>(raw: string | null, fallback: T): T => {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};

async function rowOf(env: Env, id: string) {
  const [r] = await db(env).select().from(procEvents).where(eq(procEvents.id, id)).limit(1);
  if (!r) throw new InvoiceError("No such sourcing event", 404);
  return r;
}
const bidsOf = (env: Env, eventId: string) => db(env).select().from(procBids).where(eq(procBids.eventId, eventId));
const declarationsOf = (env: Env, eventId: string) => db(env).select().from(procDeclarations).where(eq(procDeclarations.eventId, eventId));

function sizes(policy: ProcPolicy, r: Row, c: Criteria) {
  const band = bandOf(policy, c.estimatePesewas ?? 0);
  if (r.method === "direct" || r.method === "call_off") return { minQuotes: 1, panelSize: 0 };
  return { minQuotes: minQuotesFor(policy, band === "micro" ? "small" : band), panelSize: Math.max(panelFor(policy, band), r.method === "rfp" ? 1 : 0, r.method === "rft" ? policy.panel.large : 0) };
}

/** Panel members who can score: declared, with no conflict. */
const eligible = (panel: string[], decl: (typeof procDeclarations.$inferSelect)[]) => panel.filter((p) => decl.some((d) => d.emailNorm === normaliseEmail(p) && !d.conflict));

/** Technical average, price score, total and rank for each bid. */
function evaluate(r: Row, c: Criteria, bids: BidRow[], scorers: string[]) {
  const norms = scorers.map(normaliseEmail);
  const rfp = r.method === "rfp";
  const pass = c.passMark ?? 70;
  const rows = bids.map((b) => {
    const s = parse<Scores>(b.scores, {});
    const given = norms.map((n) => s[n]?.score).filter((x): x is number => typeof x === "number");
    const technical = rfp && given.length ? Math.round((given.reduce((a, x) => a + x, 0) / given.length) * 10) / 10 : null;
    return { b, technical, scoresIn: given.length, passed: rfp ? (technical === null ? null : technical >= pass) : null };
  });
  const priced = rows.filter((x) => x.b.responsive && (!rfp || x.passed));
  const low = priced.length ? Math.min(...priced.map((x) => x.b.amountPesewas)) : 0;
  const out = rows.map((x) => {
    const inRace = x.b.responsive && (!rfp || x.passed);
    const priceScore = rfp && inRace && x.b.amountPesewas ? Math.round((low / x.b.amountPesewas) * 1000) / 10 : null;
    const total = rfp && inRace && x.technical !== null && priceScore !== null ? Math.round((((c.quality ?? 70) * x.technical + (c.cost ?? 30) * priceScore) / 100) * 10) / 10 : null;
    return { ...x, priceScore, total, inRace };
  });
  const race = out.filter((x) => x.inRace).sort((a, b) => (rfp ? (b.total ?? -1) - (a.total ?? -1) : a.b.amountPesewas - b.b.amountPesewas));
  const rank = new Map(race.map((x, i) => [x.b.id, i + 1]));
  const complete = !rfp || out.filter((x) => x.b.responsive).every((x) => x.scoresIn >= scorers.length && scorers.length > 0);
  return { rows: out, rank, complete };
}

async function out(env: Env, tree: Tree, r: Row, email: string, access: Map<string, string>): Promise<ProcEvent> {
  const c = parse<Criteria>(r.criteria, {});
  const { policy } = await policyFor(env, tree, r.entityId);
  const { minQuotes, panelSize } = sizes(policy, r, c);
  const invitedIds = parse<string[]>(r.invited, []);
  const panel = parse<string[]>(r.panel, []);
  const bids = await bidsOf(env, r.id);
  const decl = await declarationsOf(env, r.id);
  const scorers = eligible(panel, decl);
  const { rows, rank, complete } = evaluate(r, c, bids, scorers);
  const supplierIds = [...new Set([...invitedIds, ...bids.map((b) => b.supplierId), ...(r.awardSupplierId ? [r.awardSupplierId] : [])])];
  const vets = await vettingMap(env, supplierIds);
  const legal = tree.legalUnit(r.entityId).id;
  const supplierNames = new Map<string, string>();
  for (const id of supplierIds) supplierNames.set(id, (await getSupplier(env, tree, legal, id))?.name ?? "(not in the register)");
  const names = await nameMap(env, [...panel, r.createdBy]);
  const team = isTeam(access, r.entityId);
  const me = normaliseEmail(email);
  const mine = decl.find((d) => d.emailNorm === me);
  const onPanel = panel.some((p) => normaliseEmail(p) === me);
  // On an RFP, evaluators who are not on the team see prices only once technical scoring is done.
  const hidePrices = r.method === "rfp" && !team && !complete;
  const rec = parse<Recommendation | null>(r.recommendation, null);
  const flow = await latestFlow(env, "award", r.id);
  const req = r.requisitionId ? await requisitionRow(env, r.requisitionId).catch(() => null) : null;
  const order = r.orderId ? await env.DB.prepare("SELECT number FROM purchase_orders WHERE id = ?").bind(r.orderId).first<{ number: string | null }>() : null;
  const responsive = bids.filter((b) => b.responsive).length;
  const warnings: string[] = [];
  if (["rfq", "rft", "rfp"].includes(r.method) && invitedIds.length < minQuotes && r.method !== "rft") warnings.push(`The policy asks for at least ${minQuotes} quotes; ${invitedIds.length} supplier${invitedIds.length === 1 ? " is" : "s are"} invited.`);
  if (["evaluation", "pending", "awarded"].includes(r.status) && ["rfq", "rft", "rfp"].includes(r.method) && responsive < minQuotes) warnings.push(`${responsive} responsive bid${responsive === 1 ? "" : "s"}, fewer than the ${minQuotes} the policy asks for: the award follows the direct procurement chain.`);
  if (panelSize && r.status !== "draft" && scorers.length < panelSize) warnings.push(`The panel needs ${panelSize} member${panelSize === 1 ? "" : "s"} who have declared no conflict; ${scorers.length} so far.`);
  if (r.method === "rfp" && r.status === "evaluation" && !complete) warnings.push("Technical scoring is not finished.");
  const pendingDecl = panel.filter((p) => !decl.some((d) => d.emailNorm === normaliseEmail(p)));
  if (pendingDecl.length && r.status !== "draft") warnings.push(`Still to declare conflicts: ${pendingDecl.map((p) => nameOf(names, p)).join(", ")}.`);
  const bidOut: ProcBid[] = rows.map((x) => {
    const s = parse<Scores>(x.b.scores, {});
    const v = vets.get(x.b.supplierId);
    return {
      id: x.b.id,
      supplierId: x.b.supplierId,
      supplierName: supplierNames.get(x.b.supplierId) ?? "",
      supplierStatus: v?.status ?? null,
      supplierRating: v?.ratingCount ? Math.round((v.ratingTotal / v.ratingCount) * 10) / 10 : null,
      amount: hidePrices ? "" : cedis(x.b.amountPesewas),
      receivedOn: x.b.receivedOn,
      reference: x.b.reference,
      notes: x.b.notes,
      responsive: Boolean(x.b.responsive),
      myScore: s[me]?.score ?? null,
      scoresIn: x.scoresIn,
      technical: team || complete ? x.technical : null,
      priceScore: hidePrices ? null : x.priceScore,
      total: hidePrices ? null : x.total,
      passed: team || complete ? x.passed : null,
      rank: hidePrices ? null : rank.get(x.b.id) ?? null,
    };
  });
  return {
    id: r.id,
    number: r.number,
    entityId: r.entityId,
    entityName: tree.byId.get(r.entityId)?.name ?? r.entityId,
    requisitionId: r.requisitionId,
    requisitionNumber: req?.number ?? null,
    method: r.method,
    category: r.category,
    title: r.title,
    scope: r.scope,
    closesOn: r.closesOn,
    estimate: c.estimatePesewas ? cedis(c.estimatePesewas) : null,
    weights: r.method === "rfp" ? { quality: c.quality ?? 70, cost: c.cost ?? 30, passMark: c.passMark ?? 70 } : null,
    framework: c.framework ?? null,
    invited: invitedIds.map((id) => ({ id, name: supplierNames.get(id) ?? "", status: vets.get(id)?.status ?? null })),
    panel: panel.map((p) => {
      const d = decl.find((x) => x.emailNorm === normaliseEmail(p));
      return { email: p, name: nameOf(names, p), declared: Boolean(d), conflict: Boolean(d?.conflict), detail: team || same(p, email) ? d?.detail ?? "" : "" };
    }),
    minQuotes,
    panelSize,
    directGround: r.directGround,
    directEvidence: r.directEvidence,
    frameworkId: r.frameworkId,
    status: r.status,
    bids: bidOut,
    recommendation: rec ? { bidId: rec.bidId, supplierId: rec.supplierId, supplierName: supplierNames.get(rec.supplierId) ?? "", amount: cedis(rec.amountPesewas), reason: rec.reason, by: rec.by, at: rec.at, direct: rec.direct } : null,
    orderId: r.orderId,
    orderNumber: order?.number ?? null,
    createdFrameworkId: r.createdFrameworkId,
    createdBy: r.createdBy,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    warnings,
    flow: flow ? flowOut(tree, flow, email) : null,
    me: { onPanel, declared: Boolean(mine), conflict: Boolean(mine?.conflict), team },
  };
}

async function mayOpen(env: Env, tree: Tree, r: Row, email: string, access: Map<string, string>) {
  if (isTeam(access, r.entityId) || same(r.createdBy, email)) return true;
  if (parse<string[]>(r.panel, []).some((p) => same(p, email))) return true;
  const flows = await db(env).select().from(procFlows).where(and(eq(procFlows.kind, "award"), eq(procFlows.recordId, r.id)));
  if (flows.some((f) => onChain(f, email))) return true;
  if (r.requisitionId) {
    const req = await requisitionRow(env, r.requisitionId).catch(() => null);
    if (req && same(req.requestedBy, email)) return true;
  }
  return false;
}

export async function getEvent(env: Env, tree: Tree, email: string, id: string) {
  const r = await rowOf(env, id);
  const access = await procAccess(env, tree, email);
  if (!(await mayOpen(env, tree, r, email, access))) throw new InvoiceError("No such sourcing event", 404);
  return out(env, tree, r, email, access);
}

export async function listEvents(env: Env, tree: Tree, email: string): Promise<ProcEventList> {
  const access = await procAccess(env, tree, email);
  const teamUnits = [...access.entries()].filter(([, role]) => role === "admin").map(([id]) => id);
  const rows = await db(env)
    .select()
    .from(procEvents)
    .where(teamUnits.length ? or(inArray(procEvents.entityId, teamUnits), eq(procEvents.createdBy, email)) : eq(procEvents.createdBy, email))
    .orderBy(desc(procEvents.updatedAt))
    .limit(300);
  // Events this person sits on the panel for.
  const have = new Set(rows.map((r) => r.id));
  const { results } = await env.DB.prepare("SELECT id FROM proc_events WHERE panel LIKE ? LIMIT 100").bind(`%${email.replace(/[%_]/g, "")}%`).all<{ id: string }>();
  const extra = results.map((x) => x.id).filter((x) => !have.has(x));
  if (extra.length) rows.push(...(await db(env).select().from(procEvents).where(inArray(procEvents.id, extra))));
  const events = [];
  for (const r of rows) {
    if (!(await mayOpen(env, tree, r, email, access))) continue;
    const { bids: _b, flow: _f, panel: _p, invited: _i, ...rest } = await out(env, tree, r, email, access);
    events.push(rest);
  }
  events.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { events, team: teamUnits.length > 0 };
}

async function checkSuppliers(env: Env, tree: Tree, legalId: string, ids: string[]) {
  const vets = await vettingMap(env, ids);
  for (const id of ids) {
    const s = await getSupplier(env, tree, legalId, id);
    if (!s) throw new InvoiceError("Invite suppliers from this company's register", 404);
    const v = vets.get(id);
    if (v && (v.status === "suspended" || v.status === "debarred")) throw new InvoiceError(`${s.name} is ${v.status} and cannot be invited`, 409);
  }
}

async function clean(env: Env, tree: Tree, input: EventInput, estimatePesewas: number, policy: ProcPolicy) {
  const method = input.method!;
  const { legalId } = companyUnits(tree, input.entityId);
  const invited = [...new Set(input.invited ?? [])];
  const panel = [...new Map((input.panel ?? []).map((p) => [normaliseEmail(p), p.trim()])).values()];
  if (method === "direct") {
    if (!input.directGround) throw new InvoiceError("Choose the ground for direct procurement");
    if ((input.directEvidence ?? "").trim().length < 10) throw new InvoiceError("Explain and evidence the ground for direct procurement");
    if (invited.length !== 1) throw new InvoiceError("A direct purchase names exactly one supplier");
  }
  if ((method === "rft" || method === "rfp") && !input.closesOn) throw new InvoiceError("Set the closing date for bids");
  if (input.closesOn && input.closesOn < isoToday()) throw new InvoiceError("The closing date cannot be in the past");
  if (method === "rfp" && input.category === "goods") throw new InvoiceError("An RFP is for services or works. Use an RFQ or RFT for goods.");
  await checkSuppliers(env, tree, legalId, invited);
  const fw = input.framework;
  if (fw) {
    const per = pesewas(fw.perOrder, "The framework's per-order limit");
    const ceiling = pesewas(fw.ceiling, "The framework's ceiling");
    if (per > ceiling) throw new InvoiceError("The per-order limit cannot be above the ceiling");
    if (method === "direct" || method === "call_off") throw new InvoiceError("A framework agreement is set up through competition (RFQ, RFT or RFP)");
  }
  const criteria: Criteria = { estimatePesewas, ...(method === "rfp" ? { quality: policy.rfp.quality, cost: policy.rfp.cost, passMark: policy.rfp.passMark } : {}), framework: fw ? { months: fw.months, perOrder: cedis(pesewas(fw.perOrder, "")), ceiling: cedis(pesewas(fw.ceiling, "")) } : null };
  return {
    method,
    category: input.category!,
    title: input.title.trim(),
    scope: (input.scope ?? "").trim(),
    closesOn: input.closesOn || null,
    invited: JSON.stringify(invited),
    panel: JSON.stringify(panel),
    criteria: JSON.stringify(criteria),
    directGround: method === "direct" ? (input.directGround as Row["directGround"]) : null,
    directEvidence: method === "direct" ? (input.directEvidence ?? "").trim() : "",
  };
}

/** Raise an order for an award: approved by the chain, so it starts approved and numbered. */
async function raiseOrder(env: Env, tree: Tree, r: Row, supplierId: string, amountPesewas: number, approvedBy: string, frameworkId: string | null) {
  const req = r.requisitionId ? await requisitionRow(env, r.requisitionId).catch(() => null) : null;
  const lines = [{ description: `${r.title} (${r.number})`.slice(0, 240), qty: "1", unitPrice: cedis(amountPesewas) }];
  const reqLines = req ? (JSON.parse(req.lines) as { description: string; qty: string }[]) : [];
  const data = { lines, neededBy: req?.neededBy ?? "", deliverTo: "", notes: [`Awarded through ${r.number} (${PROC_METHOD_LABEL[r.method]})`, req ? `Requisition ${req.number}: ${reqLines.map((l) => `${l.qty} × ${l.description}`).join("; ")}` : ""].filter(Boolean).join(". ").slice(0, 1000) };
  const id = crypto.randomUUID();
  const now = nowIso();
  const year = isoToday().slice(0, 4);
  const prefix = tree.get(r.entityId).prefix;
  await env.DB.prepare(
    `INSERT INTO purchase_orders (id, entity_id, number, status, supplier_id, data, total_pesewas, approved_by, approved_at, created_by, created_at, updated_at, requisition_id, event_id, framework_id)
     VALUES (?1, ?2, 'PO-' || ?3 || '-' || ?4 || '-' || printf('%03d', (SELECT COUNT(*) + 1 FROM purchase_orders WHERE entity_id = ?2 AND number LIKE 'PO-' || ?3 || '-' || ?4 || '-%')), 'approved', ?5, ?6, ?7, ?8, ?9, ?10, ?9, ?9, ?11, ?12, ?13)`,
  )
    .bind(id, r.entityId, prefix, year, supplierId, JSON.stringify(data), amountPesewas, approvedBy, now, r.createdBy, r.requisitionId, r.id, frameworkId)
    .run();
  const createdPo = await env.DB.prepare("SELECT number FROM purchase_orders WHERE id = ?").bind(id).first<{ number: string | null }>();
  const supplier = await getSupplier(env, tree, tree.legalUnit(r.entityId).id, supplierId).catch(() => null);
  const companyName = tree.byId.get(r.entityId)?.name ?? r.entityId;
  await dispatchIntegrationEvent(env, {
    entityId: r.entityId,
    event: "procurement.po_issued",
    title: `Purchase order ${createdPo?.number || r.number} issued`,
    description: `Awarded via **${r.number}** (${PROC_METHOD_LABEL[r.method]}) — **${r.title}**.`,
    fields: [
      { name: "PO #", value: createdPo?.number || id, inline: true },
      { name: "Supplier", value: supplier?.name || "—", inline: true },
      { name: "Total", value: `GHS ${cedis(amountPesewas)}`, inline: true },
      { name: "Company", value: companyName, inline: true },
      { name: "Approved by", value: approvedBy, inline: true },
    ],
    url: "/next/procurement/orders",
  });
  return id;
}

export async function createEvent(env: Env, tree: Tree, email: string, input: EventInput) {
  if (!tree.byId.has(input.entityId)) throw new InvoiceError("No such company or unit", 404);
  const access = await procAccess(env, tree, email);
  needTeam(access, input.entityId, "Running a sourcing event");
  const req = input.requisitionId ? await requisitionRow(env, input.requisitionId) : null;
  if (req) {
    if (req.status !== "approved") throw new InvoiceError(`${req.number} is not approved for sourcing`, 409);
    if (req.entityId !== input.entityId) throw new InvoiceError("Source the requisition for its own company or unit", 409);
    if (req.method === "petty") throw new InvoiceError("This requisition is for petty cash, not Procurement", 409);
  }
  const { policy } = await policyFor(env, tree, input.entityId);
  const estimate = req?.estimatePesewas ?? (input.amount ? pesewas(input.amount, "The estimated value") : 0);
  if (!estimate) throw new InvoiceError("Enter the estimated value, or source it from a requisition");
  const legalId = tree.legalUnit(input.entityId).id;
  const now = nowIso();
  const id = crypto.randomUUID();

  if (input.method === "call_off") {
    const fwId = input.frameworkId || req?.frameworkId || "";
    const [fw] = fwId ? await db(env).select().from(procFrameworks).where(eq(procFrameworks.id, fwId)).limit(1) : [];
    if (!fw || fw.entityId !== legalId) throw new InvoiceError("Choose a framework agreement of this company", 404);
    const today = isoToday();
    if (fw.status !== "active" || fw.startsOn > today || fw.endsOn < today) throw new InvoiceError(`${fw.number} is not in force today`, 409);
    const amount = input.amount ? pesewas(input.amount, "The call-off value") : estimate;
    if (amount > fw.perOrderPesewas) throw new InvoiceError(`${fw.number} allows orders up to ${ghs(fw.perOrderPesewas)}`, 409);
    const used = await frameworkUsed(env, fw.id);
    if (used + amount > fw.ceilingPesewas) throw new InvoiceError(`${fw.number} has ${ghs(fw.ceilingPesewas - used)} left of its ceiling`, 409);
    const block = await awardBlock(env, tree, legalId, fw.supplierId, amount);
    if (block) throw new InvoiceError(block, 409);
    const number = await nextNumber(env, tree, input.entityId, KIND.call_off);
    const row: Row = { id, entityId: input.entityId, number, requisitionId: req?.id ?? null, method: "call_off", category: fw.category, title: input.title.trim(), scope: (input.scope ?? "").trim(), closesOn: null, criteria: JSON.stringify({ estimatePesewas: amount }), invited: JSON.stringify([fw.supplierId]), panel: "[]", directGround: null, directEvidence: "", frameworkId: fw.id, status: "awarded", recommendation: null, awardSupplierId: fw.supplierId, awardPesewas: amount, orderId: null, createdFrameworkId: null, createdBy: email, createdAt: now, updatedAt: now, openedAt: now, closedAt: now };
    await db(env).insert(procEvents).values(row);
    const orderId = await raiseOrder(env, tree, row, fw.supplierId, amount, email, fw.id);
    await db(env).update(procEvents).set({ orderId }).where(eq(procEvents.id, id));
    await markRequisition(env, req?.id ?? null, "ordered");
    await logActivity(env, { unitId: input.entityId, kind: "purchase", recordId: id, action: "call_off", summary: `Call-off ${number} under ${fw.number}: ${ghs(amount)}`, actor: email });
    return getEvent(env, tree, email, id);
  }

  const values = await clean(env, tree, { ...input, category: req?.category ?? input.category, directGround: input.directGround || req?.directGround || "", directEvidence: input.directEvidence || req?.directEvidence || "" }, estimate, policy);
  const number = await nextNumber(env, tree, input.entityId, KIND[values.method]);
  await db(env).insert(procEvents).values({ id, entityId: input.entityId, number, requisitionId: req?.id ?? null, ...values, frameworkId: null, status: "draft", recommendation: null, awardSupplierId: null, awardPesewas: null, orderId: null, createdFrameworkId: null, createdBy: email, createdAt: now, updatedAt: now, openedAt: null, closedAt: null });
  await markRequisition(env, req?.id ?? null, "sourcing");
  await logActivity(env, { unitId: input.entityId, kind: "purchase", recordId: id, action: "event", summary: `Started ${number}: ${values.title} (${PROC_METHOD_LABEL[values.method]})`, actor: email });
  return getEvent(env, tree, email, id);
}

export async function editEvent(env: Env, tree: Tree, email: string, id: string, input: EventInput) {
  const r = await rowOf(env, id);
  const access = await procAccess(env, tree, email);
  needTeam(access, r.entityId, "Changing a sourcing event");
  if (r.status !== "draft" && r.status !== "open") throw new InvoiceError("The event can be changed only before bids close", 409);
  if (input.method !== r.method) throw new InvoiceError("The method cannot change. Cancel this event and start another.", 409);
  const { policy } = await policyFor(env, tree, r.entityId);
  const c = parse<Criteria>(r.criteria, {});
  const values = await clean(env, tree, { ...input, entityId: r.entityId, category: r.category }, c.estimatePesewas ?? 0, policy);
  if (r.status === "open") {
    // Once open, suppliers have the invitation: only the closing date, panel and invitations can grow.
    await db(env).update(procEvents).set({ closesOn: values.closesOn, panel: values.panel, invited: values.invited, updatedAt: nowIso() }).where(eq(procEvents.id, id));
  } else await db(env).update(procEvents).set({ ...values, updatedAt: nowIso() }).where(eq(procEvents.id, id));
  return getEvent(env, tree, email, id);
}

export async function openEvent(env: Env, tree: Tree, email: string, id: string) {
  const r = await rowOf(env, id);
  const access = await procAccess(env, tree, email);
  needTeam(access, r.entityId, "Opening a sourcing event");
  if (r.status !== "draft") throw new InvoiceError("Only a draft event is opened", 409);
  const { policy } = await policyFor(env, tree, r.entityId);
  const c = parse<Criteria>(r.criteria, {});
  const { minQuotes, panelSize } = sizes(policy, r, c);
  const invited = parse<string[]>(r.invited, []);
  const panel = parse<string[]>(r.panel, []);
  if (r.method !== "rft" && invited.length < minQuotes) throw new InvoiceError(`Invite at least ${minQuotes} suppliers (the policy's minimum for this value). If the market has fewer, record who was approached in the scope and use direct procurement.`, 409);
  if (r.method === "rft" && invited.length < 1 && !r.scope) throw new InvoiceError("Describe where the tender is advertised in the scope, or invite suppliers", 409);
  if (panel.length < panelSize) throw new InvoiceError(`Name a panel of at least ${panelSize} for this value`, 409);
  const req = r.requisitionId ? await requisitionRow(env, r.requisitionId).catch(() => null) : null;
  if (panelSize && req && panel.every((p) => same(p, req.requestedBy))) throw new InvoiceError("The panel cannot be the requester alone", 409);
  await db(env).update(procEvents).set({ status: "open", openedAt: nowIso(), updatedAt: nowIso() }).where(eq(procEvents.id, id));
  if (panel.length) await notify(env, panel, { unitId: r.entityId, kind: "procurement", recordId: id, title: `You are on the panel for ${r.number}`, body: `${r.title}. Declare any conflict of interest before bids are evaluated.`, link: `next/procurement/sourcing/${id}` }, email);
  return getEvent(env, tree, email, id);
}

export async function addBid(env: Env, tree: Tree, email: string, id: string, input: { supplierId: string; amount: string; receivedOn: string; reference?: string; notes?: string; responsive?: boolean }) {
  const r = await rowOf(env, id);
  const access = await procAccess(env, tree, email);
  needTeam(access, r.entityId, "Recording bids");
  if (r.status !== "open" && !(r.status === "evaluation" && input.responsive === false)) throw new InvoiceError("Bids are recorded while the event is open", 409);
  const legalId = tree.legalUnit(r.entityId).id;
  const invited = parse<string[]>(r.invited, []);
  if (r.method !== "rft" && !invited.includes(input.supplierId)) throw new InvoiceError("Only invited suppliers bid on an RFQ, RFP or direct purchase. Invite the supplier first.", 409);
  await checkSuppliers(env, tree, legalId, [input.supplierId]);
  if (r.closesOn && input.receivedOn > r.closesOn) throw new InvoiceError(`Bids closed on ${r.closesOn}; a late bid is not accepted`, 409);
  const amount = pesewas(input.amount, "The bid amount");
  const [existing] = await db(env).select().from(procBids).where(and(eq(procBids.eventId, id), eq(procBids.supplierId, input.supplierId))).limit(1);
  const values = { amountPesewas: amount, receivedOn: input.receivedOn, reference: (input.reference ?? "").trim(), notes: (input.notes ?? "").trim(), responsive: input.responsive === false ? 0 : 1, recordedBy: email, recordedAt: nowIso() };
  if (existing) await db(env).update(procBids).set(values).where(eq(procBids.id, existing.id));
  else await db(env).insert(procBids).values({ id: crypto.randomUUID(), eventId: id, supplierId: input.supplierId, scores: "{}", ...values });
  await db(env).update(procEvents).set({ updatedAt: nowIso() }).where(eq(procEvents.id, id));
  return getEvent(env, tree, email, id);
}

export async function closeEvent(env: Env, tree: Tree, email: string, id: string) {
  const r = await rowOf(env, id);
  const access = await procAccess(env, tree, email);
  needTeam(access, r.entityId, "Closing bids");
  if (r.status !== "open") throw new InvoiceError("Only an open event is closed", 409);
  const bids = await bidsOf(env, id);
  if (!bids.length) throw new InvoiceError("No bids are recorded. Record the bids received, or cancel the event (a failed competition can be sourced directly).", 409);
  await db(env).update(procEvents).set({ status: "evaluation", closedAt: nowIso(), updatedAt: nowIso() }).where(eq(procEvents.id, id));
  return getEvent(env, tree, email, id);
}

export async function declare(env: Env, tree: Tree, email: string, id: string, input: { conflict: boolean; detail?: string }) {
  const r = await rowOf(env, id);
  if (!parse<string[]>(r.panel, []).some((p) => same(p, email))) throw new InvoiceError("Only panel members declare for an event", 403);
  if (!["open", "evaluation"].includes(r.status)) throw new InvoiceError("Declarations are made while the event is open or being evaluated", 409);
  if (input.conflict && !(input.detail ?? "").trim()) throw new InvoiceError("Describe the conflict");
  const scored = (await bidsOf(env, id)).some((b) => parse<Scores>(b.scores, {})[normaliseEmail(email)]);
  if (scored) throw new InvoiceError("You have already scored; the declaration stands", 409);
  await db(env)
    .insert(procDeclarations)
    .values({ eventId: id, emailNorm: normaliseEmail(email), email, conflict: input.conflict ? 1 : 0, detail: (input.detail ?? "").trim(), at: nowIso() })
    .onConflictDoUpdate({ target: [procDeclarations.eventId, procDeclarations.emailNorm], set: { conflict: input.conflict ? 1 : 0, detail: (input.detail ?? "").trim(), at: nowIso() } });
  return getEvent(env, tree, email, id);
}

export async function score(env: Env, tree: Tree, email: string, id: string, input: { bidId: string; score: number; note?: string }) {
  const r = await rowOf(env, id);
  if (r.method !== "rfp") throw new InvoiceError("Technical scores are given on an RFP; RFQs and tenders are compared on price among responsive bids", 409);
  if (r.status !== "evaluation") throw new InvoiceError("Scores are given once bids have closed", 409);
  const panel = parse<string[]>(r.panel, []);
  if (!panel.some((p) => same(p, email))) throw new InvoiceError("Only panel members score", 403);
  const d = (await declarationsOf(env, id)).find((x) => x.emailNorm === normaliseEmail(email));
  if (!d) throw new InvoiceError("Declare any conflict of interest first", 409);
  if (d.conflict) throw new InvoiceError("You declared a conflict, so you do not score this event", 403);
  const [b] = await db(env).select().from(procBids).where(and(eq(procBids.id, input.bidId), eq(procBids.eventId, id))).limit(1);
  if (!b) throw new InvoiceError("No such bid", 404);
  if (!b.responsive) throw new InvoiceError("A non-responsive bid is not scored", 409);
  const s = parse<Scores>(b.scores, {});
  s[normaliseEmail(email)] = { score: Math.round(input.score * 10) / 10, note: (input.note ?? "").trim(), at: nowIso(), email };
  await db(env).update(procBids).set({ scores: JSON.stringify(s) }).where(eq(procBids.id, b.id));
  return getEvent(env, tree, email, id);
}

export async function recommend(env: Env, tree: Tree, email: string, id: string, input: { bidId: string; reason: string }) {
  const r = await rowOf(env, id);
  const access = await procAccess(env, tree, email);
  needTeam(access, r.entityId, "Recommending an award");
  if (r.status !== "evaluation") throw new InvoiceError("Recommend once bids are closed and evaluated", 409);
  const view = await out(env, tree, r, email, access);
  const bid = view.bids.find((b) => b.id === input.bidId);
  if (!bid) throw new InvoiceError("No such bid", 404);
  if (!bid.responsive) throw new InvoiceError("A non-responsive bid cannot be recommended", 409);
  if (view.panel.some((p) => !p.declared)) throw new InvoiceError("Every panel member declares conflicts before an award is recommended", 409);
  const scorers = view.panel.filter((p) => !p.conflict).map((p) => p.email);
  if (view.panelSize && scorers.length < view.panelSize) throw new InvoiceError(`The panel needs ${view.panelSize} member${view.panelSize === 1 ? "" : "s"} with no conflict`, 409);
  if (r.method === "rfp") {
    if (view.warnings.includes("Technical scoring is not finished.")) throw new InvoiceError("Every panel member scores every responsive proposal first", 409);
    if (!bid.passed) throw new InvoiceError("That proposal did not reach the technical pass mark", 409);
  }
  const [b] = await db(env).select().from(procBids).where(eq(procBids.id, bid.id)).limit(1);
  const legalId = tree.legalUnit(r.entityId).id;
  const c = parse<Criteria>(r.criteria, {});
  // A framework award checks the supplier against the ceiling; an order against its own value.
  const block = await awardBlock(env, tree, legalId, b.supplierId, c.framework ? pesewas(c.framework.ceiling, "") : b.amountPesewas);
  if (block) throw new InvoiceError(block, 409);
  const responsive = view.bids.filter((x) => x.responsive).length;
  const direct = r.method === "direct" || responsive < view.minQuotes;
  const top = view.bids.find((x) => x.rank === 1);
  if (top && top.id !== bid.id && input.reason.trim().length < 20) throw new InvoiceError("This is not the top-ranked bid: explain fully why it is recommended");
  const rec: Recommendation = { bidId: bid.id, supplierId: b.supplierId, amountPesewas: b.amountPesewas, reason: input.reason.trim(), by: email, at: nowIso(), direct };
  const value = c.framework ? pesewas(c.framework.ceiling, "") : b.amountPesewas;
  await db(env).update(procEvents).set({ status: "pending", recommendation: JSON.stringify(rec), updatedAt: nowIso() }).where(eq(procEvents.id, id));
  try {
    await startProcFlow(env, tree, {
      kind: "award",
      area: direct ? "award_direct" : "award",
      recordId: id,
      entityId: r.entityId,
      requester: email,
      title: `${r.number}: award to ${bid.supplierName}`,
      details: [
        { label: "Method", value: PROC_METHOD_LABEL[r.method] },
        { label: "Supplier", value: bid.supplierName },
        { label: c.framework ? "Framework ceiling" : "Amount", value: `${ghs(value)}` },
        ...(c.framework ? [{ label: "Framework terms", value: `${c.framework.months} months, up to ${ghsOf(c.framework.perOrder)} per order` }] : []),
        { label: "Bids", value: view.bids.map((x) => `${x.supplierName}: ${ghsOf(x.amount)}${x.responsive ? "" : " (not responsive)"}${x.total !== null ? `, score ${x.total}` : ""}`).join("; ") },
        ...(r.directGround ? [{ label: "Ground", value: DIRECT_GROUND_LABEL[r.directGround] }] : []),
        ...(direct && r.method !== "direct" ? [{ label: "Why the direct chain", value: `${responsive} responsive bid${responsive === 1 ? "" : "s"}, fewer than ${view.minQuotes}` }] : []),
        { label: "Why this bid", value: input.reason.trim() },
        ...(view.estimate ? [{ label: "Estimate", value: ghsOf(view.estimate) }] : []),
      ],
      facts: { amount: cedis(value), category: r.category },
      exclude: scorers,
    });
  } catch (e) {
    await db(env).update(procEvents).set({ status: "evaluation", recommendation: null }).where(eq(procEvents.id, id));
    throw e;
  }
  await logActivity(env, { unitId: r.entityId, kind: "purchase", recordId: id, action: "recommend", summary: `${r.number}: recommended ${bid.supplierName} at ${ghs(b.amountPesewas)}`, actor: email });
  return getEvent(env, tree, email, id);
}

export async function cancelEvent(env: Env, tree: Tree, email: string, id: string) {
  const r = await rowOf(env, id);
  const access = await procAccess(env, tree, email);
  needTeam(access, r.entityId, "Cancelling a sourcing event");
  if (r.status === "awarded") throw new InvoiceError("An awarded event is not cancelled; cancel its purchase order instead", 409);
  if (r.status === "pending") {
    const flow = await latestFlow(env, "award", id);
    if (flow?.status === "pending") await withdrawProcFlow(env, tree, flow.requestedBy, flow.id);
  }
  await db(env).update(procEvents).set({ status: "cancelled", updatedAt: nowIso() }).where(eq(procEvents.id, id));
  await markRequisition(env, r.requisitionId, "approved");
  return getEvent(env, tree, email, id);
}

onProcFlow("award", {
  async approved(env, tree, flow, by) {
    const r = await rowOf(env, flow.recordId);
    const rec = parse<Recommendation | null>(r.recommendation, null);
    if (!rec) return;
    const c = parse<Criteria>(r.criteria, {});
    let orderId: string | null = null;
    let frameworkId: string | null = null;
    if (c.framework) {
      const start = isoToday();
      const end = new Date(Date.parse(`${start}T00:00:00Z`));
      end.setUTCMonth(end.getUTCMonth() + c.framework.months);
      end.setUTCDate(end.getUTCDate() - 1);
      frameworkId = await makeFramework(env, tree, by, { entityId: r.entityId, supplierId: rec.supplierId, category: r.category, title: r.title, startsOn: start, endsOn: end.toISOString().slice(0, 10), perOrderPesewas: pesewas(c.framework.perOrder, ""), ceilingPesewas: pesewas(c.framework.ceiling, ""), rates: `As bid in ${r.number}`, eventId: r.id });
    } else orderId = await raiseOrder(env, tree, r, rec.supplierId, rec.amountPesewas, by, null);
    await db(env).update(procEvents).set({ status: "awarded", awardSupplierId: rec.supplierId, awardPesewas: rec.amountPesewas, orderId, createdFrameworkId: frameworkId, updatedAt: nowIso() }).where(eq(procEvents.id, r.id));
    await markRequisition(env, r.requisitionId, "ordered");
    const req = r.requisitionId ? await requisitionRow(env, r.requisitionId).catch(() => null) : null;
    const tell = [...(await teamFor(env, tree, r.entityId)), ...(req ? [req.requestedBy] : [])];
    await notify(env, tell, { unitId: r.entityId, kind: "procurement", recordId: r.id, title: `${r.number} is awarded`, body: frameworkId ? "A framework agreement is set up; call off from it." : "The purchase order is raised and approved. Place it with the supplier.", link: `next/procurement/sourcing/${r.id}` }, by);
  },
  async closed(env, _tree, flow) {
    await db(env).update(procEvents).set({ status: "evaluation", recommendation: null, updatedAt: nowIso() }).where(and(eq(procEvents.id, flow.recordId), eq(procEvents.status, "pending")));
  },
});

// Framework agreements (plan 1.6): a supplier, a term, rates, a per-order limit and a ceiling.
// Set up by an award whose event says "framework", or recorded by the Procurement team for an
// agreement already signed. Call-offs draw on the ceiling.
import type { FrameworkInput, ProcFramework, ProcFrameworkList } from "@finance-desk/contracts";
import { InvoiceError, isoToday } from "@finance-desk/core";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { logActivity } from "../activity";
import { procEvents, procFrameworks } from "../db/procurement";
import type { Env } from "../env";
import { nowIso } from "../http";
import { companyUnits, getSupplier } from "../payables";
import type { Tree } from "../units";
import { cedis, db, ghs, isTeam, needTeam, nextNumber, pesewas, policyFor, procAccess } from "./common";
import { awardBlock } from "./suppliers";

type Row = typeof procFrameworks.$inferSelect;

/** What has been called off a framework so far (awarded call-offs). */
export async function frameworkUsed(env: Env, id: string): Promise<number> {
  const [r] = await db(env)
    .select({ used: sql<number>`coalesce(sum(${procEvents.awardPesewas}), 0)` })
    .from(procEvents)
    .where(and(eq(procEvents.frameworkId, id), eq(procEvents.method, "call_off"), eq(procEvents.status, "awarded")));
  return Number(r?.used ?? 0);
}

async function out(env: Env, tree: Tree, r: Row): Promise<ProcFramework> {
  const used = await frameworkUsed(env, r.id);
  const [{ n }] = await db(env).select({ n: sql<number>`count(*)` }).from(procEvents).where(and(eq(procEvents.frameworkId, r.id), eq(procEvents.method, "call_off")));
  const supplier = await getSupplier(env, tree, r.entityId, r.supplierId);
  const { policy } = await policyFor(env, tree, r.entityId);
  const today = isoToday();
  const live = r.status === "active" && r.startsOn <= today && r.endsOn >= today;
  const warnings: string[] = [];
  const days = Math.round((Date.parse(r.endsOn) - Date.parse(today)) / 86_400_000);
  if (r.status === "active" && days >= 0 && days <= policy.frameworkWarnDays) warnings.push(`Ends in ${days} day${days === 1 ? "" : "s"}`);
  if (r.status === "active" && r.endsOn < today) warnings.push("Has ended");
  if (r.ceilingPesewas && used >= r.ceilingPesewas * 0.8) warnings.push(`${Math.round((used / r.ceilingPesewas) * 100)}% of the ceiling used`);
  return {
    id: r.id,
    number: r.number,
    entityId: r.entityId,
    entityName: tree.byId.get(r.entityId)?.name ?? r.entityId,
    supplierId: r.supplierId,
    supplierName: supplier?.name ?? "(removed supplier)",
    category: r.category,
    title: r.title,
    startsOn: r.startsOn,
    endsOn: r.endsOn,
    perOrder: cedis(r.perOrderPesewas),
    ceiling: cedis(r.ceilingPesewas),
    used: cedis(used),
    remaining: cedis(Math.max(0, r.ceilingPesewas - used)),
    rates: r.rates,
    status: r.status,
    live,
    warnings,
    eventId: r.eventId,
    callOffs: Number(n),
  };
}

export async function listFrameworks(env: Env, tree: Tree, email: string): Promise<ProcFrameworkList> {
  const access = await procAccess(env, tree, email);
  const legal = [...new Set([...access.keys()].map((u) => tree.legalUnit(u).id))];
  if (!legal.length) return { frameworks: [], team: false };
  const rows = await db(env).select().from(procFrameworks).where(inArray(procFrameworks.entityId, legal)).orderBy(desc(procFrameworks.endsOn));
  const frameworks = [];
  for (const r of rows) frameworks.push(await out(env, tree, r));
  return { frameworks, team: [...access.values()].includes("admin") };
}

export async function getFramework(env: Env, tree: Tree, id: string) {
  const [r] = await db(env).select().from(procFrameworks).where(eq(procFrameworks.id, id)).limit(1);
  return r ? out(env, tree, r) : null;
}

export async function makeFramework(env: Env, tree: Tree, by: string, f: { entityId: string; supplierId: string; category: Row["category"]; title: string; startsOn: string; endsOn: string; perOrderPesewas: number; ceilingPesewas: number; rates: string; eventId: string | null }) {
  if (f.endsOn <= f.startsOn) throw new InvoiceError("The agreement must end after it starts");
  if (f.perOrderPesewas > f.ceilingPesewas) throw new InvoiceError("The per-order limit cannot be above the ceiling");
  const { legalId } = companyUnits(tree, f.entityId);
  const id = crypto.randomUUID();
  const now = nowIso();
  const number = await nextNumber(env, tree, legalId, "FA");
  await db(env).insert(procFrameworks).values({ id, entityId: legalId, number, supplierId: f.supplierId, category: f.category, title: f.title, startsOn: f.startsOn, endsOn: f.endsOn, perOrderPesewas: f.perOrderPesewas, ceilingPesewas: f.ceilingPesewas, rates: f.rates, status: "active", eventId: f.eventId, createdBy: by, createdAt: now, updatedAt: now });
  await logActivity(env, { unitId: legalId, kind: "purchase", recordId: id, action: "framework", summary: `Framework agreement ${number}: ${f.title} (ceiling ${ghs(f.ceilingPesewas)})`, actor: by });
  return id;
}

/** The Procurement team records an agreement already in place. */
export async function addFramework(env: Env, tree: Tree, email: string, input: FrameworkInput) {
  if (!tree.byId.has(input.entityId)) throw new InvoiceError("No such company", 404);
  const access = await procAccess(env, tree, email);
  const { legalId } = companyUnits(tree, input.entityId);
  needTeam(access, legalId, "Recording a framework agreement");
  const ceiling = pesewas(input.ceiling, "The ceiling");
  const block = await awardBlock(env, tree, legalId, input.supplierId, 0);
  if (block) throw new InvoiceError(block, 409);
  const id = await makeFramework(env, tree, email, { entityId: legalId, supplierId: input.supplierId, category: input.category!, title: input.title.trim(), startsOn: input.startsOn, endsOn: input.endsOn, perOrderPesewas: pesewas(input.perOrder, "The per-order limit"), ceilingPesewas: ceiling, rates: (input.rates ?? "").trim(), eventId: null });
  return (await getFramework(env, tree, id))!;
}

export const canSeeFramework = (access: Map<string, string>, tree: Tree, entityId: string) => [...access.keys()].some((u) => tree.legalUnit(u).id === entityId) || isTeam(access, entityId);

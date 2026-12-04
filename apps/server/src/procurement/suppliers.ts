// Supplier vetting (plan 1.9): each supplier in a company's register has a vetting record with its
// status (prospective, approved, suspended, debarred), the checks with documents and expiry dates,
// related parties, and who entered and who confirmed the bank details (plan 1.3, rule 7).
//
// The register itself stays in payables.ts, shared with Finance. The Procurement team adds
// suppliers here; Finance can still add them on its Suppliers page, and those start prospective.
import type { CheckKey, NewProcSupplier, ProcCategory, ProcSupplier, ProcSupplierList, SupplierStatusInput, VettingInput } from "@finance-desk/contracts";
import { CHECK_LABEL } from "@finance-desk/contracts";
import { InvoiceError, isoToday } from "@finance-desk/core";
import { eq, inArray } from "drizzle-orm";
import { logActivity } from "../activity";
import { procVetting } from "../db/procurement";
import type { Env } from "../env";
import { nowIso } from "../http";
import { companyUnits, getSupplier, saveSupplier, type Supplier } from "../payables";
import type { Tree } from "../units";
import { db, ghsOf, isTeam, needTeam, policyFor, procAccess, same } from "./common";

type VetRow = typeof procVetting.$inferSelect;
type Checks = Partial<Record<CheckKey, { ref: string; expiresOn: string; recordedBy?: string; recordedAt?: string }>>;

const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const hasBank = (s: Supplier) => Boolean(s.bankAccountNumber || s.momoNumber);

/** What still stops this supplier being approved. */
function missingFor(s: Supplier, v: VetRow, checks: Checks): string[] {
  const out: string[] = [];
  const need = (k: CheckKey) => {
    if (!checks[k]?.ref) out.push(CHECK_LABEL[k]);
  };
  need("registration");
  if (!s.tin && !checks.tin?.ref) out.push(CHECK_LABEL.tin);
  if (s.vatRegistered) need("vat");
  if (hasBank(s)) {
    need("bank");
    if (!v.bankConfirmedBy) out.push("Bank details confirmed by a second person");
  }
  if (!v.relatedParties.trim()) out.push("Related-party declaration (write \"None\" if there are none)");
  return out;
}

function shape(s: Supplier, v: VetRow, warnDays: number): ProcSupplier {
  const checks = JSON.parse(v.checks || "{}") as Checks;
  const today = isoToday();
  const horizon = addDays(today, warnDays);
  const expiring = (Object.entries(checks) as [CheckKey, NonNullable<Checks[CheckKey]>][])
    .filter(([, c]) => c.expiresOn && c.expiresOn <= horizon)
    .map(([check, c]) => ({ check, expiresOn: c.expiresOn, lapsed: c.expiresOn < today }));
  return {
    id: s.id,
    name: s.name,
    tin: s.tin,
    phone: s.phone,
    email: s.email,
    address: s.address,
    whtCode: s.whtCode,
    vatRegistered: s.vatRegistered,
    hasBank: hasBank(s),
    active: s.active,
    status: v.status,
    categories: JSON.parse(v.categories || "[]") as ProcCategory[],
    checks: checks as ProcSupplier["checks"],
    expiring,
    missing: missingFor(s, v, checks),
    relatedParties: v.relatedParties,
    bankEnteredBy: v.bankEnteredBy,
    bankConfirmedBy: v.bankConfirmedBy,
    bankConfirmedAt: v.bankConfirmedAt,
    statusNote: v.statusNote,
    carriedOver: Boolean(v.carriedOver),
    rating: v.ratingCount ? Math.round((v.ratingTotal / v.ratingCount) * 10) / 10 : null,
    ratingCount: v.ratingCount,
    decidedBy: v.decidedBy,
    decidedAt: v.decidedAt,
  };
}

/** A supplier's vetting record, made (prospective) the first time it is looked at. */
export async function vettingOf(env: Env, legalId: string, supplierId: string, createdBy = ""): Promise<VetRow> {
  const [row] = await db(env).select().from(procVetting).where(eq(procVetting.supplierId, supplierId)).limit(1);
  if (row) return row;
  const fresh: VetRow = { supplierId, entityId: legalId, status: "prospective", categories: "[]", checks: "{}", relatedParties: "", bankEnteredBy: createdBy || null, bankConfirmedBy: null, bankConfirmedAt: null, statusNote: "", carriedOver: 0, decidedBy: null, decidedAt: null, ratingTotal: 0, ratingCount: 0, updatedAt: nowIso() };
  await db(env).insert(procVetting).values(fresh).onConflictDoNothing();
  return fresh;
}

/** A supplier with its vetting, by id, wherever it is registered; refused if the person has no role there. */
async function supplierById(env: Env, tree: Tree, email: string, id: string) {
  const row = await env.DB.prepare("SELECT entity_id, created_by FROM suppliers WHERE id = ?").bind(id).first<{ entity_id: string; created_by: string }>();
  if (!row || !tree.byId.has(row.entity_id)) throw new InvoiceError("No such supplier", 404);
  const access = await procAccess(env, tree, email);
  if (!access.has(row.entity_id)) throw new InvoiceError("No such supplier", 404);
  const s = (await getSupplier(env, tree, row.entity_id, id))!;
  return { s, legalId: row.entity_id, access, createdBy: row.created_by };
}

export async function supplierView(env: Env, tree: Tree, legalId: string, supplierId: string) {
  const s = await getSupplier(env, tree, legalId, supplierId);
  if (!s) return null;
  const v = await vettingOf(env, legalId, supplierId);
  return shape(s, v, (await policyFor(env, tree, legalId)).policy.clearanceWarnDays);
}

/** Several suppliers' vetting at once (for bids and invitations). */
export async function vettingMap(env: Env, ids: string[]) {
  if (!ids.length) return new Map<string, VetRow>();
  const rows = await db(env).select().from(procVetting).where(inArray(procVetting.supplierId, [...new Set(ids)]));
  return new Map(rows.map((r) => [r.supplierId, r]));
}

export async function listProcSuppliers(env: Env, tree: Tree, email: string, entityId: string): Promise<ProcSupplierList> {
  const access = await procAccess(env, tree, email);
  const unit = entityId && access.has(entityId) ? entityId : [...access.keys()][0];
  if (!unit) throw new InvoiceError("You have no role in Centra Procurement", 403);
  const { legalId } = companyUnits(tree, unit);
  const { results } = await env.DB.prepare("SELECT id, data, active, created_by FROM suppliers WHERE entity_id = ? ORDER BY lower(name)").bind(legalId).all<{ id: string; data: string; active: number; created_by: string }>();
  const vets = await vettingMap(env, results.map((r) => r.id));
  const warn = (await policyFor(env, tree, legalId)).policy.clearanceWarnDays;
  const suppliers: ProcSupplier[] = [];
  for (const r of results) {
    const s = { ...(JSON.parse(r.data) as Supplier), id: r.id, active: Boolean(r.active) };
    const v = vets.get(r.id) ?? (await vettingOf(env, legalId, r.id, r.created_by));
    suppliers.push(shape(s, v, warn));
  }
  return { company: tree.get(legalId).legalName || tree.get(legalId).name, legalId, suppliers, canVet: isTeam(access, legalId) };
}

const WHT_FOR: Record<ProcCategory, string> = { goods: "goods", works: "works", services: "services" };

export async function addProcSupplier(env: Env, tree: Tree, email: string, input: NewProcSupplier & { categories: ProcCategory[] }) {
  const access = await procAccess(env, tree, email);
  if (!tree.byId.has(input.entityId)) throw new InvoiceError("No such company", 404);
  const { legalId } = companyUnits(tree, input.entityId);
  needTeam(access, legalId, "Adding a supplier");
  // Withholding follows what it mainly supplies; Finance can change it on the supplier.
  const saved = await saveSupplier(env, tree, legalId, { ...input, whtCode: WHT_FOR[input.categories[0]] ?? "none" }, email);
  const now = nowIso();
  await db(env)
    .insert(procVetting)
    .values({ supplierId: saved.id, entityId: legalId, status: "prospective", categories: JSON.stringify(input.categories), checks: "{}", bankEnteredBy: email, updatedAt: now })
    .onConflictDoNothing();
  await logActivity(env, { unitId: legalId, kind: "supplier", recordId: saved.id, action: "add", summary: `Added supplier ${saved.name} (prospective)`, actor: email });
  return (await supplierView(env, tree, legalId, saved.id))!;
}

export async function saveVetting(env: Env, tree: Tree, email: string, id: string, input: VettingInput) {
  const { legalId, access } = await supplierById(env, tree, email, id);
  needTeam(access, legalId, "Vetting a supplier");
  const v = await vettingOf(env, legalId, id);
  const before = JSON.parse(v.checks || "{}") as Checks;
  const now = nowIso();
  const checks: Checks = {};
  for (const [k, c] of Object.entries(input.checks ?? {}) as [CheckKey, { ref?: string; expiresOn?: string }][]) {
    const ref = String(c?.ref ?? "").trim();
    const expiresOn = String(c?.expiresOn ?? "");
    if (!ref && !expiresOn) continue;
    const old = before[k];
    const unchanged = old && old.ref === ref && old.expiresOn === expiresOn;
    checks[k] = unchanged ? old : { ref, expiresOn, recordedBy: email, recordedAt: now };
  }
  await db(env)
    .update(procVetting)
    .set({ categories: JSON.stringify([...new Set(input.categories ?? [])]), relatedParties: String(input.relatedParties ?? "").trim(), checks: JSON.stringify(checks), updatedAt: now })
    .where(eq(procVetting.supplierId, id));
  return (await supplierView(env, tree, legalId, id))!;
}

export async function setSupplierStatus(env: Env, tree: Tree, email: string, id: string, input: SupplierStatusInput) {
  const { s, legalId, access } = await supplierById(env, tree, email, id);
  needTeam(access, legalId, "Approving, suspending or debarring a supplier");
  const v = await vettingOf(env, legalId, id);
  const status = input.status!;
  const note = String(input.note ?? "").trim();
  if (status === "approved") {
    const missing = missingFor(s, v, JSON.parse(v.checks || "{}"));
    if (missing.length) throw new InvoiceError(`Before approving, record: ${missing.join("; ")}`, 409);
  }
  if ((status === "suspended" || status === "debarred") && !note) throw new InvoiceError("Say why");
  const now = nowIso();
  await db(env).update(procVetting).set({ status, statusNote: note, carriedOver: status === "approved" ? 0 : v.carriedOver, decidedBy: email, decidedAt: now, updatedAt: now }).where(eq(procVetting.supplierId, id));
  await logActivity(env, { unitId: legalId, kind: "supplier", recordId: id, action: status, summary: `Supplier ${s.name}: ${status}${note ? ` (${note})` : ""}`, actor: email });
  return (await supplierView(env, tree, legalId, id))!;
}

/** The second person confirms the bank details, by calling the supplier on an independent number. */
export async function confirmBank(env: Env, tree: Tree, email: string, id: string) {
  const { s, legalId, access, createdBy } = await supplierById(env, tree, email, id);
  needTeam(access, legalId, "Confirming bank details");
  if (!hasBank(s)) throw new InvoiceError("This supplier has no bank or MoMo details to confirm", 409);
  const v = await vettingOf(env, legalId, id, createdBy);
  const entered = v.bankEnteredBy || createdBy;
  if (same(entered, email)) throw new InvoiceError("Someone other than the person who entered the bank details confirms them", 403);
  const now = nowIso();
  await db(env).update(procVetting).set({ bankConfirmedBy: email, bankConfirmedAt: now, bankEnteredBy: entered, updatedAt: now }).where(eq(procVetting.supplierId, id));
  await logActivity(env, { unitId: legalId, kind: "supplier", recordId: id, action: "bank", summary: `Confirmed the bank details of ${s.name}`, actor: email });
  return (await supplierView(env, tree, legalId, id))!;
}

/**
 * Whether an award or order may go to this supplier: approved, and (from the policy's amount) a tax
 * and SSNIT clearance on record that has not lapsed. Returns the reason it may not, or null.
 */
export async function awardBlock(env: Env, tree: Tree, legalId: string, supplierId: string, amountPesewas: number): Promise<string | null> {
  const s = await getSupplier(env, tree, legalId, supplierId);
  if (!s) return "That supplier is not in this company's register";
  const v = await vettingOf(env, legalId, supplierId);
  if (v.status !== "approved") return `${s.name} is ${v.status}. Approve it on Suppliers first.`;
  const { policy } = await policyFor(env, tree, legalId);
  const from = Math.round(Number(policy.clearanceFrom) * 100);
  if (amountPesewas >= from && !v.carriedOver) {
    const checks = JSON.parse(v.checks || "{}") as Checks;
    const today = isoToday();
    const tc = checks.tax_clearance;
    if (!tc?.ref) return `${s.name} has no GRA Tax Clearance Certificate on record, needed from ${ghsOf(policy.clearanceFrom)}`;
    if (tc.expiresOn && tc.expiresOn < today) return `${s.name}'s Tax Clearance Certificate expired on ${tc.expiresOn}`;
    const ss = checks.ssnit;
    if (ss?.expiresOn && ss.expiresOn < today) return `${s.name}'s SSNIT clearance expired on ${ss.expiresOn}`;
  }
  return null;
}

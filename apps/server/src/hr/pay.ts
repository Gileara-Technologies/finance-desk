// Centra HR, step 5: pay, salary bands, pay changes, and payroll worked out from HR
// (docs/HR-FRAMEWORK.md, 0.17 step 5).
//
// Pay is restricted. The person sees their own. Someone else's pay is opened by a vault holder, or
// by the Company MD for their company's staff, with a reason; each opening is logged in
// restricted_reads for the quarterly access audit. HR officers and admins don't see pay unless
// granted the vault.
//
//   Starting pay and corrections: recorded by a vault holder, never on their own record.
//   Pay changes: proposed by a vault holder or the Company MD, decided through the "Salary
//     change" chain; once approved, the new pay applies from its date. Nobody decides their own.
//   Salary bands: set by HR admins for the group or their company; a change outside the band for
//     its grade is marked so the approvers see it.
//   Payroll: worked out from HR for a company and month by a vault holder: pay in effect at the
//     month's end, cut pro rata for joining, leaving or unpaid leave in the month; SSNIT at 5.5%
//     and 13% of basic; PAYE on gross less the employee's SSNIT, from the PAYE table. The result is
//     the file Finance imports on its Payroll page, which posts it to the books.
import { PAY_KIND_LABEL, type Compensation, type PayChange, type PaySettings, type PayrollLine, type PayrollPreview, type PersonPay, type SalaryBand } from "@finance-desk/contracts";
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import { and, asc, desc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { z } from "zod";
import { compensation, employees, employment, leaveRequests, leaveTypes, payChanges, payeBands, payrollDrafts, restrictedRecords, salaryBands } from "../db/hr";
import type { Env } from "../env";
import { nowIso, savedAt } from "../http";
import { notify } from "../notify";
import { companyMdFor } from "../org";
import { fromPesewas, toPesewas } from "../receipts";
import type { Tree } from "../units";
import { logRead, reach } from "../vault";
import { onFlow, flowsFor, startFlow } from "./flow";
import { adminScope, countDays, entityName, holidaysFor, namesOf } from "./leave";
import { subjectOf, type Subject } from "./lifecycle";
import { currentOf, displayName } from "./people";

type RecordIn = z.output<typeof import("@finance-desk/contracts").RecordPay>;
type ProposeIn = z.output<typeof import("@finance-desk/contracts").ProposePay>;
type BandIn = z.output<typeof import("@finance-desk/contracts").BandInput>;
type CompRow = typeof compensation.$inferSelect;
type ChangeRow = typeof payChanges.$inferSelect;
type BandRow = typeof salaryBands.$inferSelect;
interface Stored {
  name: string;
  pesewas: number;
}

const db = (env: Env) => drizzle(env.DB);
const P = (n: number) => fromPesewas(n);
export const cedis = (p: number) => `GHS ${Number(fromPesewas(p)).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function stored(raw: string): Stored[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.map((a) => ({ name: String(a.name), pesewas: Number(a.pesewas) || 0 })) : [];
  } catch {
    return [];
  }
}
export const allowancesIn = (list: { name: string; amount: string }[]): Stored[] => list.map((a) => ({ name: a.name, pesewas: toPesewas(a.amount) }));
export const sum = (list: Stored[]) => list.reduce((s, a) => s + a.pesewas, 0);
export const figures = (grade: string, basic: number, allowances: Stored[]) => ({ grade, basic: P(basic), allowances: allowances.map((a) => ({ name: a.name, amount: P(a.pesewas) })), gross: P(basic + sum(allowances)) });

function compOut(r: CompRow): Compensation {
  return { id: r.id, effectiveFrom: r.effectiveFrom, ...figures(r.grade, r.basicPesewas, stored(r.allowances)), currency: r.currency, reason: r.reason, payChangeId: r.payChangeId, recordedBy: r.recordedBy, recordedAt: r.recordedAt };
}

function changeOut(r: ChangeRow): PayChange {
  let before: PayChange["before"] = null;
  if (r.before) {
    const b = JSON.parse(r.before) as { grade: string; basic: number; allowances: Stored[] };
    before = figures(b.grade, b.basic, b.allowances);
  }
  return {
    id: r.id,
    employeeId: r.employeeId,
    kind: r.kind,
    before,
    ...figures(r.grade, r.basicPesewas, stored(r.allowances)),
    effectiveFrom: r.effectiveFrom,
    reason: r.reason,
    outsideBand: r.outsideBand,
    status: r.status,
    flowId: r.flowId,
    requestedBy: r.requestedBy,
    createdAt: r.createdAt,
    decidedAt: r.decidedAt,
    payrollMonth: r.payrollMonth,
  };
}

/** The pay in effect on a date: the latest entry from that date or before. */
export function payOn(rows: CompRow[], day: string): CompRow | null {
  return [...rows].filter((r) => r.effectiveFrom <= day).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom) || a.recordedAt.localeCompare(b.recordedAt)).pop() ?? null;
}

async function compRows(env: Env, employeeId: string) {
  return db(env).select().from(compensation).where(eq(compensation.employeeId, employeeId)).orderBy(desc(compensation.effectiveFrom), desc(compensation.recordedAt));
}

/** What this person may do with someone's pay. */
async function standing(env: Env, tree: Tree, email: string, s: Subject) {
  const me = normaliseEmail(email);
  const self = s.emailNorm === me;
  const vault = !self && (await reach(env, tree, email)) === "all";
  const md = !self && normaliseEmail((await companyMdFor(env, tree, s.entityId, { orgUnitId: s.orgUnitId, subject: s.email }))?.email ?? "") === me;
  return { self, vault, md, read: self || vault || md };
}

function bandOut(tree: Tree, b: BandRow, canEdit: boolean): SalaryBand {
  return { id: b.id, entityId: b.entityId, entityName: entityName(tree, b.entityId), grade: b.grade, min: P(b.minPesewas), mid: P(b.midPesewas), max: P(b.maxPesewas), can: { edit: canEdit } };
}

/** The band for a grade where someone works: their company's own, else the nearest above, else the group's. */
export async function bandFor(env: Env, tree: Tree, entityId: string, grade: string) {
  if (!grade) return null;
  const rows = await db(env).select().from(salaryBands).where(eq(salaryBands.grade, grade));
  for (const u of tree.chain(entityId)) {
    const hit = rows.find((r) => r.entityId === u.id);
    if (hit) return hit;
  }
  return rows.find((r) => r.entityId === null) ?? null;
}

export async function personPay(env: Env, tree: Tree, email: string, employeeId: string, reason = ""): Promise<PersonPay> {
  const s = await subjectOf(env, employeeId);
  const st = await standing(env, tree, email, s);
  if (!st.read) throw new InvoiceError("Pay is restricted: only the person, the Company MD and people with vault access see it", 403);
  if (!st.self) {
    if (!reason.trim()) throw new InvoiceError("Give a reason to open someone else's pay. It is logged.", 400);
    await logRead(env, email, s.email ?? s.id, "read", ["pay"], reason.trim().slice(0, 200));
  }
  const [rows, changes] = await Promise.all([compRows(env, employeeId), db(env).select().from(payChanges).where(eq(payChanges.employeeId, employeeId)).orderBy(desc(payChanges.createdAt))]);
  const current = payOn(rows, isoToday()) ?? null;
  const band = current ? await bandFor(env, tree, s.entityId, current.grade) : null;
  return {
    current: current ? compOut(current) : null,
    history: rows.map(compOut),
    changes: changes.map(changeOut),
    band: band ? bandOut(tree, band, false) : null,
    logged: !st.self,
    can: { record: st.vault && s.status === "active", propose: (st.vault || st.md) && s.status === "active" && Boolean(current) && !changes.some((c) => c.status === "pending") },
  };
}

/** Starting pay or a correction, recorded directly by someone with vault access. */
export async function recordPay(env: Env, tree: Tree, email: string, employeeId: string, input: RecordIn) {
  const s = await subjectOf(env, employeeId);
  const st = await standing(env, tree, email, s);
  if (st.self) throw new InvoiceError("Someone else must record your own pay", 403);
  if (!st.vault) throw new InvoiceError("Recording pay needs vault access. The Company MD proposes a pay change instead.", 403);
  if (input.effectiveFrom < s.joinedOn) throw new InvoiceError(`That is before they joined (${s.joinedOn})`);
  const row: CompRow = {
    id: crypto.randomUUID(),
    employeeId,
    effectiveFrom: input.effectiveFrom,
    grade: input.grade,
    basicPesewas: toPesewas(input.basic),
    allowances: JSON.stringify(allowancesIn(input.allowances)),
    currency: "GHS",
    frequency: "monthly",
    reason: input.reason,
    payChangeId: null,
    recordedBy: email,
    recordedAt: savedAt(),
  };
  await db(env).insert(compensation).values(row);
  await logRead(env, email, s.email ?? s.id, "update", ["pay"], input.reason.slice(0, 200));
  return { pay: await personPay(env, tree, email, employeeId, input.reason), subject: s };
}

export async function proposePay(env: Env, tree: Tree, email: string, employeeId: string, input: ProposeIn) {
  const s = await subjectOf(env, employeeId);
  const st = await standing(env, tree, email, s);
  if (st.self) throw new InvoiceError("Nobody proposes their own pay change", 403);
  if (!st.vault && !st.md) throw new InvoiceError("Pay changes are proposed by the Company MD or someone with vault access", 403);
  if (s.status !== "active") throw new InvoiceError(`${s.name} has left`, 409);
  const rows = await compRows(env, employeeId);
  const cur = payOn(rows, isoToday());
  if (!cur) throw new InvoiceError(`${s.name} has no pay recorded yet. Record their starting pay first.`, 409);
  if (input.effectiveFrom < cur.effectiveFrom) throw new InvoiceError(`The change can't be before their current pay (from ${cur.effectiveFrom})`);
  const [pending] = await db(env).select({ id: payChanges.id }).from(payChanges).where(and(eq(payChanges.employeeId, employeeId), eq(payChanges.status, "pending"))).limit(1);
  if (pending) throw new InvoiceError(`A pay change for ${s.name} is already waiting. Withdraw it first.`, 409);
  const allowances = allowancesIn(input.allowances);
  const basic = toPesewas(input.basic);
  const gross = basic + sum(allowances);
  const before = { grade: cur.grade, basic: cur.basicPesewas, allowances: stored(cur.allowances) };
  const oldGross = before.basic + sum(before.allowances);
  const band = await bandFor(env, tree, s.entityId, input.grade);
  const outside = Boolean(band && (basic < band.minPesewas || basic > band.maxPesewas));
  const row: ChangeRow = {
    id: crypto.randomUUID(),
    employeeId,
    entityId: s.entityId,
    kind: input.kind,
    before: JSON.stringify(before),
    grade: input.grade,
    basicPesewas: basic,
    allowances: JSON.stringify(allowances),
    effectiveFrom: input.effectiveFrom,
    reason: input.reason,
    outsideBand: outside,
    status: "pending",
    flowId: null,
    requestedBy: email,
    createdAt: savedAt(),
    decidedAt: null,
    payrollMonth: null,
  };
  await db(env).insert(payChanges).values(row);
  const change = oldGross ? ` (${gross >= oldGross ? "+" : ""}${(((gross - oldGross) / oldGross) * 100).toFixed(1)}%)` : "";
  const details = [
    { label: "Kind", value: PAY_KIND_LABEL[input.kind] },
    { label: "From", value: input.effectiveFrom },
    { label: "Grade", value: before.grade === input.grade ? input.grade || "None" : `${before.grade || "None"} → ${input.grade || "None"}` },
    { label: "Basic a month", value: `${cedis(before.basic)} → ${cedis(basic)}` },
    { label: "Allowances a month", value: `${cedis(sum(before.allowances))} → ${cedis(sum(allowances))}` },
    { label: "Gross a month", value: `${cedis(oldGross)} → ${cedis(gross)}${change}` },
    ...(band ? [{ label: `Band for ${band.grade}`, value: `${cedis(band.minPesewas)} to ${cedis(band.maxPesewas)}${outside ? " · this basic is outside it" : ""}` }] : []),
    { label: "Reason", value: input.reason },
  ];
  const names = await namesOf(env, [email]);
  let flow;
  try {
    flow = await startFlow(env, tree, { kind: "pay_change", recordId: row.id, entityId: s.entityId, employeeId, subject: s.email, requester: email, requesterName: names.get(normaliseEmail(email)) || email, title: `Pay change for ${s.name}`, details });
  } catch (e) {
    await db(env).delete(payChanges).where(eq(payChanges.id, row.id));
    throw e;
  }
  await db(env).update(payChanges).set({ flowId: flow.id }).where(eq(payChanges.id, row.id));
  await logRead(env, email, s.email ?? s.id, "update", ["pay"], `Proposed a pay change: ${input.reason}`.slice(0, 200));
  return { flowId: flow.id, subject: s, kind: input.kind };
}

onFlow("pay_change", {
  async approved(env, _tree, flow, by) {
    const [c] = await db(env).select().from(payChanges).where(eq(payChanges.id, flow.recordId)).limit(1);
    if (!c || c.status !== "pending") return;
    await db(env).batch([
      db(env).insert(compensation).values({ id: crypto.randomUUID(), employeeId: c.employeeId, effectiveFrom: c.effectiveFrom, grade: c.grade, basicPesewas: c.basicPesewas, allowances: c.allowances, currency: "GHS", frequency: "monthly", reason: `${PAY_KIND_LABEL[c.kind]}: ${c.reason}`, payChangeId: c.id, recordedBy: by, recordedAt: savedAt() }),
      db(env).update(payChanges).set({ status: "approved", decidedAt: nowIso() }).where(eq(payChanges.id, c.id)),
    ]);
    const s = await subjectOf(env, c.employeeId);
    if (s.email) await notify(env, [s.email], { unitId: c.entityId, kind: "hr", recordId: c.id, title: "Your pay is changing", body: `From ${c.effectiveFrom}. See it on your record.`, link: "next/hr/me" }, by);
  },
  async closed(env, _tree, flow, status) {
    await db(env).update(payChanges).set({ status, decidedAt: nowIso() }).where(and(eq(payChanges.id, flow.recordId), eq(payChanges.status, "pending")));
  },
  link: (flow) => (flow.employeeId ? `/hr/people/${flow.employeeId}` : null),
});

export async function payChangeFlows(env: Env, tree: Tree, email: string, ids: string[]) {
  return flowsFor(env, tree, email, "pay_change", ids);
}

// Salary bands and the PAYE table.

interface PayeRow {
  width: number | null;
  rate: number;
}

async function payeTable(env: Env, day: string) {
  const [row] = await db(env).select().from(payeBands).where(lte(payeBands.effectiveFrom, day)).orderBy(desc(payeBands.effectiveFrom)).limit(1);
  if (!row) throw new InvoiceError("No PAYE table is set", 409);
  return { row, bands: JSON.parse(row.bands) as PayeRow[] };
}

/** PAYE on a month's taxable pay (pesewas), band by band. */
export function payeOn(taxable: number, bands: PayeRow[]): number {
  let left = Math.max(taxable, 0);
  let tax = 0;
  for (const b of bands) {
    const slice = b.width === null ? left : Math.min(left, b.width);
    tax += (slice * b.rate) / 100;
    left -= slice;
    if (left <= 0) break;
  }
  return Math.round(tax);
}

export async function paySettings(env: Env, tree: Tree, email: string): Promise<PaySettings> {
  const s = await adminScope(env, tree, email);
  const vault = (await reach(env, tree, email)) === "all";
  if (!vault && ![...s.access.values()].some((r) => r === "officer" || r === "admin")) throw new InvoiceError("Pay settings are for HR officers and admins", 403);
  const [rows, paye] = await Promise.all([db(env).select().from(salaryBands).orderBy(asc(salaryBands.grade)), payeTable(env, isoToday())]);
  let from = 0;
  return {
    bands: rows.filter((b) => b.entityId === null || s.access.has(b.entityId) || vault).map((b) => bandOut(tree, b, s.isAdmin(b.entityId))),
    adminUnits: [...tree.byId.values()].filter((u) => s.access.get(u.id) === "admin").map((u) => ({ id: u.id, name: u.name })),
    groupAdmin: s.groupAdmin,
    paye: {
      effectiveFrom: paye.row.effectiveFrom,
      note: paye.row.note,
      bands: paye.bands.map((b) => {
        const out = { from: P(from), to: b.width === null ? null : P(from + b.width), rate: b.rate };
        from += b.width ?? 0;
        return out;
      }),
    },
    companies: vault ? [...tree.byId.values()].filter((u) => tree.legalUnit(u.id).id === u.id).map((u) => ({ id: u.id, name: u.name })) : [],
    vault,
  };
}

async function checkBand(env: Env, tree: Tree, email: string, input: BandIn, except = "") {
  if (input.entityId && !tree.byId.has(input.entityId)) throw new InvoiceError("That company does not exist");
  const s = await adminScope(env, tree, email);
  if (!s.isAdmin(input.entityId)) throw new InvoiceError(input.entityId ? `Bands for ${entityName(tree, input.entityId)} need the HR admin role there` : "Group bands are set by an HR admin for the whole group", 403);
  const same = (await db(env).select().from(salaryBands).where(eq(salaryBands.grade, input.grade))).find((b) => b.id !== except && b.entityId === input.entityId);
  if (same) throw new InvoiceError(`There is already a band for ${input.grade} there. Change that one.`, 409);
}

export async function addBand(env: Env, tree: Tree, email: string, input: BandIn) {
  await checkBand(env, tree, email, input);
  const row: BandRow = { id: crypto.randomUUID(), entityId: input.entityId, grade: input.grade, minPesewas: toPesewas(input.min), midPesewas: toPesewas(input.mid), maxPesewas: toPesewas(input.max), updatedBy: email, updatedAt: nowIso() };
  await db(env).insert(salaryBands).values(row);
  return bandOut(tree, row, true);
}

export async function editBand(env: Env, tree: Tree, email: string, id: string, input: BandIn) {
  const [old] = await db(env).select().from(salaryBands).where(eq(salaryBands.id, id)).limit(1);
  if (!old) throw new InvoiceError("There is no such band", 404);
  if (!(await adminScope(env, tree, email)).isAdmin(old.entityId)) throw new InvoiceError("Changing this band needs the HR admin role where it applies", 403);
  await checkBand(env, tree, email, input, id);
  const row: BandRow = { ...old, entityId: input.entityId, grade: input.grade, minPesewas: toPesewas(input.min), midPesewas: toPesewas(input.mid), maxPesewas: toPesewas(input.max), updatedBy: email, updatedAt: nowIso() };
  await db(env).update(salaryBands).set(row).where(eq(salaryBands.id, id));
  return bandOut(tree, row, true);
}

export async function removeBand(env: Env, tree: Tree, email: string, id: string) {
  const [old] = await db(env).select().from(salaryBands).where(eq(salaryBands.id, id)).limit(1);
  if (!old) throw new InvoiceError("There is no such band", 404);
  if (!(await adminScope(env, tree, email)).isAdmin(old.entityId)) throw new InvoiceError("Removing this band needs the HR admin role where it applies", 403);
  await db(env).delete(salaryBands).where(eq(salaryBands.id, id));
  return bandOut(tree, old, true);
}

// Payroll worked out from HR.

const monthStart = (m: string) => `${m}-01`;
const monthEnd = (m: string) => {
  const [y, mm] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10);
};
const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
export const PAYROLL_HEADER = ["Employee", "Staff ID", "TIN", "SSNIT number", "Basic", "Allowances", "Gross", "SSNIT employee 5.5%", "SSNIT employer 13%", "PAYE", "Other deductions", "Net"];

async function workOut(env: Env, tree: Tree, entityId: string, month: string) {
  if (!tree.byId.has(entityId)) throw new InvoiceError("That company does not exist");
  const legal = tree.legalUnit(entityId);
  if (month > isoToday().slice(0, 7)) throw new InvoiceError("That month has not started");
  const start = monthStart(month);
  const end = monthEnd(month);
  const [people, jobs, comps, unpaidTypes] = await Promise.all([
    db(env).select().from(employees).where(lte(employees.joinedOn, end)),
    db(env).select().from(employment),
    db(env).select().from(compensation).where(lte(compensation.effectiveFrom, end)),
    db(env).select({ id: leaveTypes.id }).from(leaveTypes).where(eq(leaveTypes.paid, false)),
  ]);
  const paye = await payeTable(env, end);
  const unpaid = unpaidTypes.map((t) => t.id);
  const leave = unpaid.length
    ? await db(env)
        .select()
        .from(leaveRequests)
        .where(and(eq(leaveRequests.status, "approved"), inArray(leaveRequests.typeId, unpaid), lte(leaveRequests.startsOn, end), gte(leaveRequests.endsOn, start)))
    : [];
  const included = people.filter((p) => !p.leftOn || p.leftOn >= start);
  const norms = included.map((p) => p.emailNorm).filter((x): x is string => Boolean(x));
  const vault = norms.length ? new Map((await db(env).select().from(restrictedRecords).where(inArray(restrictedRecords.emailNorm, norms))).map((r) => [r.emailNorm, JSON.parse(r.data) as Record<string, string>])) : new Map<string, Record<string, string>>();
  const lines: PayrollLine[] = [];
  const warnings: string[] = [];
  const raw: { line: PayrollLine; p: Record<string, number> }[] = [];
  for (const p of included.sort((a, b) => a.id.localeCompare(b.id))) {
    const last = p.leftOn && p.leftOn < end ? p.leftOn : end;
    const job = currentOf(jobs.filter((j) => j.employeeId === p.id), last);
    if (!job || tree.legalUnit(job.entityId).id !== legal.id) continue;
    const name = displayName(p);
    const pay = payOn(comps.filter((c) => c.employeeId === p.id), last);
    if (!pay) {
      warnings.push(`${name} (${p.id}) has no pay recorded, so is left out`);
      continue;
    }
    const hols = new Set((await holidaysFor(env, tree, job.entityId, start, end)).map((h) => h.day));
    const workingDays = countDays(start, end, { holidays: hols });
    const from = p.joinedOn > start ? p.joinedOn : start;
    let paidDays = countDays(from, last, { holidays: hols });
    const notes: string[] = [];
    if (from > start) notes.push(`Joined ${p.joinedOn}`);
    if (last < end) notes.push(`Left ${p.leftOn}`);
    for (const l of leave.filter((x) => x.employeeId === p.id)) {
      const a = l.startsOn > from ? l.startsOn : from;
      const b = l.endsOn < last ? l.endsOn : last;
      if (a > b) continue;
      const d = countDays(a, b, { holidays: hols, startHalf: a === l.startsOn && l.startHalf, endHalf: b === l.endsOn && l.endHalf });
      if (d > 0) {
        paidDays -= d;
        notes.push(`${d} day${d === 1 ? "" : "s"} of unpaid leave`);
      }
    }
    paidDays = Math.max(paidDays, 0);
    const f = workingDays ? paidDays / workingDays : 0;
    const basic = Math.round(pay.basicPesewas * f);
    const allowances = Math.round(sum(stored(pay.allowances)) * f);
    const gross = basic + allowances;
    const ssnitEmployee = Math.round(basic * 0.055);
    const ssnitEmployer = Math.round(basic * 0.13);
    const payeAmount = payeOn(gross - ssnitEmployee, paye.bands);
    const net = gross - ssnitEmployee - payeAmount;
    const v = p.emailNorm ? vault.get(p.emailNorm) : undefined;
    const tin = v?.tin ?? "";
    const ssnitNo = v?.ssnit ?? "";
    if (!tin) warnings.push(`${name} (${p.id}) has no TIN in the vault; the PAYE return needs it`);
    if (!ssnitNo) warnings.push(`${name} (${p.id}) has no SSNIT number in the vault`);
    const line: PayrollLine = { employeeId: p.id, employee: name, staffId: p.id, tin, ssnitNo, basic: P(basic), allowances: P(allowances), gross: P(gross), ssnitEmployee: P(ssnitEmployee), ssnitEmployer: P(ssnitEmployer), paye: P(payeAmount), other: P(0), net: P(net), paidDays, workingDays, notes };
    lines.push(line);
    raw.push({ line, p: { gross, ssnitEmployee, ssnitEmployer, paye: payeAmount, net } });
  }
  const t = (k: string) => raw.reduce((s, r) => s + r.p[k], 0);
  const totals = { employees: lines.length, gross: P(t("gross")), ssnitEmployee: P(t("ssnitEmployee")), ssnitEmployer: P(t("ssnitEmployer")), paye: P(t("paye")), net: P(t("net")) };
  const csv = [PAYROLL_HEADER, ...lines.map((l) => [l.employee, l.staffId, l.tin, l.ssnitNo, l.basic, l.allowances, l.gross, l.ssnitEmployee, l.ssnitEmployer, l.paye, l.other, l.net])].map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
  return { legal, lines, totals, warnings, csv };
}

async function payrollGate(env: Env, tree: Tree, email: string) {
  if ((await reach(env, tree, email)) !== "all") throw new InvoiceError("Preparing payroll needs vault access, because it reads everyone's pay, TIN and SSNIT number", 403);
}

export async function previewPayroll(env: Env, tree: Tree, email: string, entityId: string, month: string): Promise<PayrollPreview> {
  await payrollGate(env, tree, email);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new InvoiceError("Choose a month like 2026-12");
  const w = await workOut(env, tree, entityId, month);
  await logRead(env, email, `payroll:${w.legal.id}:${month}`, "read", ["pay", "tin", "ssnit"], "Looked at the payroll worked out from HR");
  const [last] = await db(env).select().from(payrollDrafts).where(and(eq(payrollDrafts.entityId, w.legal.id), eq(payrollDrafts.month, month))).orderBy(desc(payrollDrafts.preparedAt)).limit(1);
  return { entityId: w.legal.id, entityName: w.legal.name, month, lines: w.lines, totals: w.totals, warnings: w.warnings, csv: w.csv, prepared: last ? { by: last.preparedBy, at: last.preparedAt } : null };
}

/** Record the payroll as prepared for Finance, and mark the approved pay changes it includes. */
export async function preparePayroll(env: Env, tree: Tree, email: string, entityId: string, month: string): Promise<PayrollPreview> {
  await payrollGate(env, tree, email);
  const w = await workOut(env, tree, entityId, month);
  if (!w.lines.length) throw new InvoiceError(`Nobody at ${w.legal.name} has pay recorded for ${month}`, 409);
  const at = savedAt();
  await db(env).insert(payrollDrafts).values({ id: crypto.randomUUID(), entityId: w.legal.id, month, lines: JSON.stringify(w.lines), totals: JSON.stringify(w.totals), warnings: JSON.stringify(w.warnings), preparedBy: email, preparedAt: at });
  const ids = w.lines.map((l) => l.employeeId);
  await db(env)
    .update(payChanges)
    .set({ payrollMonth: month })
    .where(and(inArray(payChanges.employeeId, ids), eq(payChanges.status, "approved"), isNull(payChanges.payrollMonth), lte(payChanges.effectiveFrom, monthEnd(month))));
  await logRead(env, email, `payroll:${w.legal.id}:${month}`, "read", ["pay", "tin", "ssnit"], "Prepared the payroll for Finance");
  return { entityId: w.legal.id, entityName: w.legal.name, month, lines: w.lines, totals: w.totals, warnings: w.warnings, csv: w.csv, prepared: { by: email, at } };
}

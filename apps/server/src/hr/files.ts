// Centra HR, step 2: contracts and the personnel file (docs/HR-FRAMEWORK.md, 0.17 step 2).
//
// Contracts are "HR only": the person and the HR officers and admins where they work see them, and
// only those HR officers (never for their own) add, extend, decide renewal or confirm probation.
//
// Every document carries a tier, and the server decides who may open it:
//   standard     anyone who can open the record
//   manager_hr   the person, their managers, and HR officers and admins where they work
//   hr_admin     the person, and HR officers and admins where they work
//   restricted   the person, and the vault's named people (opening someone else's needs a
//                reason and is logged in restricted_reads, as the vault is)
// The person sees their whole file. A document they add waits for HR to check it; one HR adds is
// checked by the HR officer who adds it. A removed document is hidden, not destroyed.
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import { DUE_DAYS, needsEndDate, type Contract, type DocumentTier, type EmployeeDocument, type HrDue, type PersonnelFile } from "@finance-desk/contracts";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { z } from "zod";
import { checkUpload, fileDownload, sha256Hex } from "../attachments";
import { contracts, documents, employees, employment, trainingCourses } from "../db/hr";
import type { Env } from "../env";
import { nowIso, savedAt } from "../http";
import { notify } from "../notify";
import type { Tree } from "../units";
import { logRead, reach } from "../vault";
import { keepersFor } from "./changes";
import { currentOf, displayName, employeeRecord, hrAccess, keeps } from "./people";
import { managesEmployee } from "./lines";

type NewContractIn = z.output<typeof import("@finance-desk/contracts").NewContract>;
type ContractEditIn = z.output<typeof import("@finance-desk/contracts").ContractEdit>;
type RenewalIn = z.output<typeof import("@finance-desk/contracts").RenewalDecision>;
type ConfirmIn = z.output<typeof import("@finance-desk/contracts").ConfirmProbation>;
type UploadIn = z.output<typeof import("@finance-desk/contracts").DocumentUpload>;
type ContractRow = typeof contracts.$inferSelect;
type DocumentRow = typeof documents.$inferSelect;

const db = (env: Env) => drizzle(env.DB);
const ALL_TIERS: DocumentTier[] = ["standard", "manager_hr", "hr_admin", "restricted"];

/** Whole days from `from` to `to` (both YYYY-MM-DD). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The date `months` months after `iso`, kept within the month (31 Jan + 1 month = 28 Feb). */
export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}

export function contractOut(r: ContractRow, today = isoToday()): Contract {
  return {
    id: r.id,
    employeeId: r.employeeId,
    type: r.type,
    reference: r.reference,
    startsOn: r.startsOn,
    endsOn: r.endsOn,
    status: r.startsOn > today ? "upcoming" : r.endsOn && r.endsOn < today ? "ended" : "active",
    daysLeft: r.endsOn ? daysBetween(today, r.endsOn) : null,
    probationMonths: r.probationMonths,
    probationEndsOn: r.probationMonths > 0 ? addMonths(r.startsOn, r.probationMonths) : null,
    probationConfirmedOn: r.probationConfirmedOn,
    probationConfirmedBy: r.probationConfirmedBy,
    renewal: r.renewal,
    renewalNote: r.renewalNote,
    recommendation: r.recommendation,
    recommendationNote: r.recommendationNote,
    recommendedBy: r.recommendedBy,
    notes: r.notes,
    recordedBy: r.recordedBy,
    recordedAt: r.recordedAt,
  };
}

/** What the person looking may do with one employee's file. Throws if they can't open the record. */
export async function standing(env: Env, tree: Tree, email: string, employeeId: string) {
  const record = await employeeRecord(env, tree, email, employeeId);
  const [row] = await db(env).select({ emailNorm: employees.emailNorm }).from(employees).where(eq(employees.id, employeeId)).limit(1);
  const self = Boolean(row?.emailNorm && row.emailNorm === normaliseEmail(email));
  const keep = record.can.edit;
  const manager = !self && !keep ? true : await managesEmployee(env, email, { id: employeeId, emailNorm: row?.emailNorm ?? null });
  const vault = !self && (await reach(env, tree, email)) === "all";
  const reads = new Set<DocumentTier>(
    self ? ALL_TIERS : (["standard", ...(keep || manager ? ["manager_hr"] : []), ...(keep ? ["hr_admin"] : []), ...(vault ? ["restricted"] : [])] as DocumentTier[]),
  );
  const files: DocumentTier[] = self ? ALL_TIERS : keep ? (["standard", "manager_hr", "hr_admin", ...(vault ? ["restricted"] : [])] as DocumentTier[]) : [];
  return { record, self, keep, reads, files, subject: record.email ?? record.id };
}

function documentOut(r: DocumentRow, s: { self: boolean; keep: boolean; email: string }, today = isoToday()): EmployeeDocument {
  const pending = !r.verifiedAt;
  const state = pending ? "pending" : r.expiresOn && r.expiresOn < today ? "expired" : r.expiresOn && daysBetween(today, r.expiresOn) <= DUE_DAYS.document ? "expiring" : "verified";
  const mine = normaliseEmail(r.uploadedBy) === normaliseEmail(s.email);
  return {
    id: r.id,
    employeeId: r.employeeId,
    contractId: r.contractId,
    courseId: r.courseId,
    category: r.category,
    title: r.title,
    tier: r.tier,
    expiresOn: r.expiresOn,
    state,
    fileName: r.fileName,
    contentType: r.contentType,
    size: r.size,
    uploadedBy: r.uploadedBy,
    uploadedAt: r.uploadedAt,
    verifiedBy: r.verifiedBy,
    verifiedAt: r.verifiedAt,
    can: { verify: pending && s.keep && !s.self, remove: (s.keep && !s.self) || (s.self && mine && pending), reason: r.tier === "restricted" && !s.self },
  };
}

/** The contracts and the documents this person may see in one employee's file. */
export async function personnelFile(env: Env, tree: Tree, email: string, employeeId: string): Promise<PersonnelFile> {
  const s = await standing(env, tree, email, employeeId);
  const [rows, docs] = await Promise.all([
    s.self || s.keep ? db(env).select().from(contracts).where(eq(contracts.employeeId, employeeId)).orderBy(desc(contracts.startsOn)) : Promise.resolve([]),
    db(env).select().from(documents).where(and(eq(documents.employeeId, employeeId), isNull(documents.removedAt))).orderBy(desc(documents.uploadedAt)),
  ]);
  const open = docs.filter((d) => s.reads.has(d.tier));
  return {
    contracts: rows.map((r) => contractOut(r)),
    documents: open.map((d) => documentOut(d, { ...s, email })),
    hidden: docs.length - open.length,
    can: { keep: s.keep && !s.self, upload: s.files.length > 0, tiers: s.files },
    storage: Boolean(env.FILES),
  };
}

/** Contracts may change only by an HR officer where the person works, and not on their own file. */
export async function keeperOf(env: Env, tree: Tree, email: string, employeeId: string) {
  const s = await standing(env, tree, email, employeeId);
  if (!s.keep) throw new InvoiceError("Keeping contracts needs the HR officer or HR admin role where the person works", 403);
  if (s.self) throw new InvoiceError("Someone else in HR must keep your own contracts", 403);
  return s;
}

export async function overlapCheck(env: Env, employeeId: string, startsOn: string, endsOn: string | null, except = "") {
  const others = await db(env).select().from(contracts).where(eq(contracts.employeeId, employeeId));
  for (const o of others) {
    if (o.id === except) continue;
    if (startsOn <= (o.endsOn ?? "9999-12-31") && o.startsOn <= (endsOn ?? "9999-12-31")) {
      throw new InvoiceError(`This overlaps the contract from ${o.startsOn}${o.endsOn ? ` to ${o.endsOn}` : " with no end date"}. Set that one's end date first.`, 409);
    }
  }
}

async function contractRow(env: Env, id: string) {
  const [row] = await db(env).select().from(contracts).where(eq(contracts.id, id)).limit(1);
  if (!row) throw new InvoiceError("There is no such contract", 404);
  return row;
}

export async function addContract(env: Env, tree: Tree, email: string, employeeId: string, input: NewContractIn) {
  const s = await keeperOf(env, tree, email, employeeId);
  if (s.record.status === "left") throw new InvoiceError(`${s.record.name} has left, so a new contract can't be added`, 409);
  await overlapCheck(env, employeeId, input.startsOn, input.endsOn);
  const now = nowIso();
  const row: ContractRow = {
    id: crypto.randomUUID(),
    employeeId,
    type: input.type,
    reference: input.reference,
    startsOn: input.startsOn,
    endsOn: input.endsOn,
    probationMonths: input.probationMonths,
    probationConfirmedOn: null,
    probationConfirmedBy: null,
    renewal: "undecided",
    renewalNote: "",
    recommendation: null,
    recommendationNote: "",
    recommendedBy: null,
    recommendedAt: null,
    notes: input.notes,
    recordedBy: email,
    recordedAt: savedAt(),
    updatedAt: now,
  };
  await db(env).insert(contracts).values(row);
  return { contract: contractOut(row), record: s.record };
}

/** Correct a contract or extend it. Changing the end date sets the renewal question again. */
export async function editContract(env: Env, tree: Tree, email: string, id: string, input: ContractEditIn) {
  const row = await contractRow(env, id);
  const s = await keeperOf(env, tree, email, row.employeeId);
  if (needsEndDate(row.type) && !input.endsOn) throw new InvoiceError("Give the date this contract ends");
  if (input.endsOn && input.endsOn <= row.startsOn) throw new InvoiceError("The end date must be after the start");
  await overlapCheck(env, row.employeeId, row.startsOn, input.endsOn, id);
  const extended = input.endsOn !== row.endsOn;
  const set = {
    reference: input.reference,
    endsOn: input.endsOn,
    probationMonths: input.probationMonths,
    notes: input.notes,
    ...(extended ? { renewal: "undecided" as const, renewalNote: "" } : {}),
    updatedAt: nowIso(),
  };
  await db(env).update(contracts).set(set).where(eq(contracts.id, id));
  return { contract: contractOut({ ...row, ...set }), record: s.record, extended };
}

export async function decideRenewal(env: Env, tree: Tree, email: string, id: string, input: RenewalIn) {
  const row = await contractRow(env, id);
  const s = await keeperOf(env, tree, email, row.employeeId);
  if (!row.endsOn) throw new InvoiceError("This contract has no end date, so there is no renewal to decide");
  const set = { renewal: input.renewal, renewalNote: input.note, updatedAt: nowIso() };
  await db(env).update(contracts).set(set).where(eq(contracts.id, id));
  return { contract: contractOut({ ...row, ...set }), record: s.record };
}

export async function confirmProbation(env: Env, tree: Tree, email: string, id: string, input: ConfirmIn) {
  const row = await contractRow(env, id);
  const s = await keeperOf(env, tree, email, row.employeeId);
  if (!row.probationMonths) throw new InvoiceError("This contract has no probation period");
  if (row.probationConfirmedOn) throw new InvoiceError(`Probation was already confirmed on ${row.probationConfirmedOn}`, 409);
  if (input.confirmedOn < row.startsOn) throw new InvoiceError("Probation can't be confirmed before the contract starts");
  const set = { probationConfirmedOn: input.confirmedOn, probationConfirmedBy: email, updatedAt: nowIso() };
  await db(env).update(contracts).set(set).where(eq(contracts.id, id));
  return { contract: contractOut({ ...row, ...set }), record: s.record };
}

export function bucket(env: Env): R2Bucket {
  if (!env.FILES) throw new InvoiceError("File storage is not set up on this server yet. Ask the administrator to create the R2 bucket.", 503);
  return env.FILES;
}

/** Add a document to someone's file. The person adds their own; HR officers add for anyone they keep. */
export async function uploadDocument(env: Env, tree: Tree, email: string, employeeId: string, input: UploadIn, bytes: Uint8Array) {
  const store = bucket(env);
  const s = await standing(env, tree, email, employeeId);
  if (!s.files.length) throw new InvoiceError("Adding documents to this file needs the HR officer or HR admin role where the person works", 403);
  if (!s.files.includes(input.tier)) throw new InvoiceError("Filing a restricted document for someone else needs a vault grant", 403);
  if (input.contractId) {
    const [c] = await db(env).select({ employeeId: contracts.employeeId }).from(contracts).where(eq(contracts.id, input.contractId)).limit(1);
    if (!c || c.employeeId !== employeeId) throw new InvoiceError("That contract is not in this person's file");
  }
  if (input.courseId) {
    const [course] = await db(env).select({ id: trainingCourses.id }).from(trainingCourses).where(eq(trainingCourses.id, input.courseId)).limit(1);
    if (!course) throw new InvoiceError("There is no such course");
    if (input.category !== "certificate") throw new InvoiceError("Only a certificate can name a course");
  }
  const { name, type } = checkUpload(input.name, bytes);
  const id = crypto.randomUUID();
  const key = `hr/${employeeId}/${id}`;
  await store.put(key, bytes, { httpMetadata: { contentType: type }, customMetadata: { name, uploadedBy: email } });
  const verified = s.keep && !s.self;
  const now = savedAt();
  const row: DocumentRow = {
    id,
    employeeId,
    contractId: input.contractId,
    courseId: input.courseId ?? null,
    category: input.category,
    title: input.title,
    tier: input.tier,
    expiresOn: input.expiresOn,
    fileName: name,
    contentType: type,
    size: bytes.length,
    sha256: await sha256Hex(bytes),
    objectKey: key,
    uploadedBy: email,
    uploadedAt: now,
    verifiedBy: verified ? email : null,
    verifiedAt: verified ? now : null,
    removedBy: null,
    removedAt: null,
  };
  try {
    await db(env).insert(documents).values(row);
  } catch (error) {
    await store.delete(key).catch(() => undefined);
    throw error;
  }
  if (!verified && s.record.current) {
    await notify(env, await keepersFor(env, tree, s.record.current.entityId), { unitId: s.record.current.entityId, kind: "hr", recordId: id, title: `${s.record.name} added a document to their file`, body: "Check it, then mark it verified.", link: "next/hr/contracts" }, email);
  }
  return { document: documentOut(row, { ...s, email }), record: s.record };
}

async function documentFor(env: Env, tree: Tree, email: string, id: string) {
  const [row] = await db(env).select().from(documents).where(and(eq(documents.id, id), isNull(documents.removedAt))).limit(1);
  if (!row) throw new InvoiceError("There is no such document", 404);
  const s = await standing(env, tree, email, row.employeeId);
  if (!s.reads.has(row.tier)) throw new InvoiceError("That document is kept at a tier you can't open", 403);
  return { row, s };
}

/** The file itself. Opening someone else's restricted document needs a reason and is logged. */
export async function openDocument(env: Env, tree: Tree, email: string, id: string, reason: string): Promise<Response> {
  const { row, s } = await documentFor(env, tree, email, id);
  if (row.tier === "restricted" && !s.self) {
    if (reason.length < 5) throw new InvoiceError("Say why you are opening this document (it is logged for the access audit)");
    await logRead(env, email, s.subject, "read", [`document:${row.id}`], reason);
  }
  const object = await bucket(env).get(row.objectKey);
  if (!object) throw new InvoiceError("The file is missing from storage", 410);
  return fileDownload(object.body, row.fileName, row.contentType, row.size);
}

export async function verifyDocument(env: Env, tree: Tree, email: string, id: string) {
  const { row, s } = await documentFor(env, tree, email, id);
  if (!s.keep) throw new InvoiceError("Verifying documents needs the HR officer or HR admin role where the person works", 403);
  if (s.self) throw new InvoiceError("Someone else in HR must verify your own documents", 403);
  if (row.verifiedAt) throw new InvoiceError("That document is already verified", 409);
  const now = nowIso();
  await db(env).update(documents).set({ verifiedBy: email, verifiedAt: now }).where(eq(documents.id, id));
  return { document: documentOut({ ...row, verifiedBy: email, verifiedAt: now }, { ...s, email }), record: s.record };
}

export async function removeDocument(env: Env, tree: Tree, email: string, id: string) {
  const { row, s } = await documentFor(env, tree, email, id);
  if (!documentOut(row, { ...s, email }).can.remove) {
    throw new InvoiceError(s.self ? "HR has checked this document, so only HR can remove it" : "Removing documents needs the HR officer or HR admin role where the person works", 403);
  }
  const now = nowIso();
  await db(env).update(documents).set({ removedBy: email, removedAt: now }).where(eq(documents.id, id));
  return { document: documentOut({ ...row, removedBy: email, removedAt: now }, { ...s, email }), record: s.record };
}

/** Active employees, each with their name and the company they work for today. */
export async function activeStaff(env: Env, tree: Tree) {
  const [people, jobs] = await Promise.all([
    db(env).select().from(employees).where(eq(employees.status, "active")),
    db(env).select().from(employment),
  ]);
  const byPerson = new Map<string, (typeof jobs)[number][]>();
  for (const j of jobs) byPerson.set(j.employeeId, [...(byPerson.get(j.employeeId) ?? []), j]);
  const out = new Map<string, { name: string; entityId: string; entityName: string; emailNorm: string | null }>();
  for (const p of people) {
    const cur = currentOf(byPerson.get(p.id) ?? []);
    if (cur) out.set(p.id, { name: displayName(p), entityId: cur.entityId, entityName: tree.byId.get(cur.entityId)?.name ?? cur.entityId, emailNorm: p.emailNorm });
  }
  return out;
}

/** Contracts ending, probations ending, documents expiring or waiting to be checked, where this person keeps HR records. */
export async function dueForHr(env: Env, tree: Tree, email: string, today = isoToday()): Promise<HrDue> {
  const access = await hrAccess(env, tree, email);
  const staff = await activeStaff(env, tree);
  const mine = new Map([...staff].filter(([, w]) => keeps(access, w.entityId)));
  const empty: HrDue = { contractsEnding: [], probationsEnding: [], documentsExpiring: [], documentsToVerify: [] };
  if (!mine.size) return empty;
  const ids = [...mine.keys()];
  const self = normaliseEmail(email);
  const vault = (await reach(env, tree, email)) === "all";
  const [rows, docs] = await Promise.all([
    db(env).select().from(contracts).where(inArray(contracts.employeeId, ids)).orderBy(asc(contracts.endsOn)),
    db(env).select().from(documents).where(and(inArray(documents.employeeId, ids), isNull(documents.removedAt))).orderBy(asc(documents.expiresOn)),
  ]);
  const who = (employeeId: string) => ({ employeeId, employeeName: mine.get(employeeId)!.name, entityName: mine.get(employeeId)!.entityName });
  const notOwn = (employeeId: string) => mine.get(employeeId)!.emailNorm !== self;
  for (const r of rows.filter((r) => notOwn(r.employeeId))) {
    const c = contractOut(r, today);
    if (c.status === "ended") continue;
    if (c.endsOn && c.daysLeft !== null && c.daysLeft <= DUE_DAYS.contract) empty.contractsEnding.push({ ...c, ...who(r.employeeId) });
    if (c.probationEndsOn && !c.probationConfirmedOn && daysBetween(today, c.probationEndsOn) <= DUE_DAYS.probation) empty.probationsEnding.push({ ...c, ...who(r.employeeId) });
  }
  empty.probationsEnding.sort((a, b) => (a.probationEndsOn ?? "").localeCompare(b.probationEndsOn ?? ""));
  const readable = new Set<DocumentTier>(["standard", "manager_hr", "hr_admin", ...(vault ? (["restricted"] as const) : [])]);
  for (const d of docs.filter((d) => notOwn(d.employeeId) && readable.has(d.tier))) {
    const out = { ...documentOut(d, { self: false, keep: true, email }, today), ...who(d.employeeId) };
    if (out.state === "pending") empty.documentsToVerify.push(out);
    else if (out.state === "expiring" || out.state === "expired") empty.documentsExpiring.push(out);
  }
  return empty;
}


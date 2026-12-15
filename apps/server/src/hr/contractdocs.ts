// Centra HR 0.17, area 6 (docs/HR-0.17-PLAN.md, section B): contract documents.
//
// Every contract document takes one path:
//   draft     HR drafts it from a template; the text and the terms can be changed
//   approval  its chain decides (a declined or withdrawn one goes back to draft with the note)
//   signing   the employee signs first, then the company's signatory (the office the template
//             names, the Company MD by default). Someone with no Centra sign-in gets a one-time
//             link by email, good for 7 days; HR can send a fresh one.
//   signed    the PDF is filed in the personnel file and the change takes effect:
//               new          the contract goes on the record (and onboarding starts for a new joiner)
//               renewal      the next contract goes on the record; the old one is marked renewed
//               amendment    the job and pay change from the date it gives
//               termination  the contract ends on the last day and the exit checklist starts
// A copy signed on paper can be uploaded with a reason, in place of signing in Centra.
//
// Chains: a new contract follows "contract"; a renewal or amendment follows the chain flagged for
// it (Head of HR, then the Company MD); an amendment that changes pay follows the pay chain.
// Dismissal and redundancy go to Head of HR, Head of Legal, then the Company MD. Other endings
// (resignation, end of contract, mutual agreement, retirement) go straight to signing.
//
// Pay in a document is restricted like pay anywhere: only people with vault access or the Company
// MD set a basic in the terms, and other HR keepers see such a document without its wording.
import {
  CONTRACT_DOC_KIND_LABEL,
  CONTRACT_DOC_STATUS_LABEL,
  CONTRACT_TYPE_LABEL,
  ContractTerms as TermsSchema,
  FillableField as FillableFieldSchema,
  TEMPLATE_FIELDS,
  TERMINATION_REASON_LABEL,
  needsEndDate,
  type ContractDoc,
  type ContractDocList,
  type ContractDocRow,
  type ContractTemplate,
  type ContractTemplates,
  type ContractTerms,
  type ExitReason,
  type FillableField,
  type PublicSigning,
  type TerminationReason,
} from "@finance-desk/contracts";
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import { renderDocPdf } from "@finance-desk/core/docpdf";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { z } from "zod";
import { checkUpload, sha256Hex } from "../attachments";
import { compensation, contractDocuments, contractTemplates, contracts, departments, documents, employees, employment, positions, signingLinks } from "../db/hr";
import type { Env } from "../env";
import { nowIso, savedAt } from "../http";
import { dispatchIntegrationEvent } from "../integrations";
import { appUrl, layout, sendMail } from "../mail";
import { notify } from "../notify";
import { officeHolderFor, OFFICE_KINDS } from "../org";
import { cleanSignature, putSignature, signatureOf } from "../people";
import { fromPesewas, toPesewas } from "../receipts";
import { companyHeader } from "../reports";
import type { Tree } from "../units";
import { reach } from "../vault";
import { keepersFor } from "./changes";
import { bucket, contractOut, overlapCheck } from "./files";
import { flowsFor, onFlow, startFlow } from "./flow";
import { adminScope, entityName, namesOf } from "./leave";
import { autoOnboard, startExit, subjectOf } from "./lifecycle";
import { managesEmployee, reportIdsOf } from "./lines";
import { payOn, stored } from "./pay";
import { currentOf, displayName, hrAccess, keeps } from "./people";

type TemplateIn = z.output<typeof import("@finance-desk/contracts").ContractTemplateInput>;
type DraftIn = z.output<typeof import("@finance-desk/contracts").DraftContractDoc>;
type EditIn = z.output<typeof import("@finance-desk/contracts").EditContractDoc>;
type SignIn = z.output<typeof import("@finance-desk/contracts").SignContractDoc>;
type RecommendIn = z.output<typeof import("@finance-desk/contracts").RecommendRenewal>;
type DocRow = typeof contractDocuments.$inferSelect;
type TemplateRow = typeof contractTemplates.$inferSelect;
type ContractRow = typeof contracts.$inferSelect;

const db = (env: Env) => drizzle(env.DB);
const LINK_DAYS = 7;
const LIST = "next/hr/documents";
const docLink = (id: string) => `next/hr/documents/${id}`;
const FIELD = /\{\{\s*([a-z_]+)\s*\}\}/g;

const nice = (iso: string | null | undefined) => (iso ? new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "");
const plusDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const cedis = (pesewas: number) => `GHS ${Number(fromPesewas(pesewas)).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function parseTerms(raw: string): ContractTerms {
  try {
    return TermsSchema.parse(JSON.parse(raw));
  } catch {
    return TermsSchema.parse({});
  }
}

function parseFillableFields(raw: string | null | undefined): FillableField[] {
  try {
    const arr = JSON.parse(raw || "[]");
    if (!Array.isArray(arr)) return [];
    return arr.map((x) => FillableFieldSchema.safeParse(x)).filter((r) => r.success).map((r) => r.data);
  } catch {
    return [];
  }
}

function parseFilledValues(raw: string | null | undefined): Record<string, string> {
  try {
    const obj = JSON.parse(raw || "{}");
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj)) out[k] = String(v ?? "");
    return out;
  } catch {
    return {};
  }
}

const isStandaloneKind = (kind: DocRow["kind"]) => kind === "nda" || kind === "policy" || kind === "agreement";

const EXIT_FOR: Record<TerminationReason, ExitReason> = {
  resignation: "resignation",
  end_of_contract: "end_of_contract",
  mutual_agreement: "other",
  retirement: "retirement",
  dismissal: "termination",
  redundancy: "redundancy",
};

// ---- Starter templates ------------------------------------------------------------------------
// Plain, generic wording for the group, so there is something to start from. HR admins rewrite
// them, or add each company's own, on the Contract templates page. Only missing ones are added.

const STARTERS: { id: string; kind: TemplateRow["kind"]; title: string; body: string }[] = [
  {
    id: "starter-new",
    kind: "new",
    title: "Contract of employment",
    body: [
      "This contract is made on {{today}} between {{company}} of {{company_address}} (the Company) and {{employee}} (the Employee).",
      "## 1. Appointment",
      "The Company employs the Employee as {{job_title}} on a {{contract_type}} basis, starting on {{starts_on}}. The Employee will work at {{work_location}}.",
      "## 2. Term",
      "This contract runs from {{starts_on}} until {{ends_on}}, unless ended earlier under clause 6. Where it has no end date, it continues until ended under clause 6.",
      "## 3. Probation",
      "The first {{probation_months}} months are a probation period. The Company confirms, extends or ends the appointment at the end of it.",
      "## 4. Hours",
      "Normal working hours are {{hours}}.",
      "## 5. Pay",
      "The Company pays the Employee a basic salary of {{basic}} a month, at grade {{grade}}, less any deductions the law requires.",
      "## 6. Ending this contract",
      "Either party may end this contract by giving the notice the Labour Act and Company policy require, or pay in place of notice.",
      "## 7. Policies",
      "The Employee agrees to follow the Company's policies and code of conduct as they apply from time to time.",
    ].join("\n\n"),
  },
  {
    id: "starter-renewal",
    kind: "renewal",
    title: "Renewal of contract",
    body: [
      "This letter, dated {{today}}, renews the contract of employment between {{company}} (the Company) and {{employee}} (the Employee), reference {{previous_reference}}.",
      "## Renewal",
      "The Employee's contract as {{job_title}} is renewed on a {{contract_type}} basis from {{starts_on}} until {{ends_on}}.",
      "## Other terms",
      "All other terms of the contract stay as they were, except where this letter says otherwise.",
    ].join("\n\n"),
  },
  {
    id: "starter-amendment",
    kind: "amendment",
    title: "Amendment to contract",
    body: [
      "This letter, dated {{today}}, amends the contract of employment between {{company}} (the Company) and {{employee}} (the Employee), reference {{previous_reference}}.",
      "## Changes",
      "From {{effective_from}}, the Employee's job title is {{job_title}}, working at {{work_location}}.",
      "## Other terms",
      "All other terms of the contract stay as they were.",
    ].join("\n\n"),
  },
  {
    id: "starter-termination",
    kind: "termination",
    title: "Ending of employment",
    body: [
      "This letter, dated {{today}}, confirms that the employment of {{employee}} with {{company}} ends. Reason: {{termination_reason}}.",
      "## Last day",
      "The Employee's last working day is {{last_day}}, after {{notice_days}} days' notice.",
      "## What happens next",
      "The Company will settle what it owes the Employee up to the last day. The Employee returns all Company property and hands over their work before then.",
    ].join("\n\n"),
  },
  {
    id: "starter-nda",
    kind: "nda",
    title: "Non-Disclosure & Confidentiality Agreement",
    body: [
      "This Non-Disclosure Agreement is made on {{today}} between {{company}} (the Company) and {{employee}} (the Employee).",
      "## 1. Confidential Information",
      "During and after employment as {{job_title}}, the Employee will have access to confidential business, client, financial, and technical information belonging to the Company and its group.",
      "## 2. Obligation of Confidentiality",
      "The Employee agrees to keep all confidential information strictly private, not to disclose it to any unauthorised third party, and to use it solely for performing their duties.",
      "## 3. Return of Materials",
      "Upon request or when employment ends, the Employee will promptly return or destroy all documents, files, and copies containing confidential information.",
    ].join("\n\n"),
  },
  {
    id: "starter-policy",
    kind: "policy",
    title: "Company Policy & Code of Conduct Acknowledgement",
    body: [
      "This acknowledgement is made on {{today}} by {{employee}} ({{job_title}}) at {{company}}.",
      "## Acknowledgement",
      "I confirm that I have received, read, and understood the Company's policies and Code of Conduct, and I agree to abide by them throughout my engagement with {{company}}.",
    ].join("\n\n"),
  },
  {
    id: "starter-agreement",
    kind: "agreement",
    title: "Staff Agreement",
    body: [
      "This agreement is made on {{today}} between {{company}} (the Company) and {{employee}} ({{job_title}}).",
      "## Terms",
      "Both parties agree to the terms set out in this agreement and any attached document.",
    ].join("\n\n"),
  },
];

async function ensureStarters(env: Env) {
  await env.DB.batch(
    STARTERS.map((t) =>
      env.DB.prepare("INSERT OR IGNORE INTO contract_templates (id, entity_id, kind, contract_type, title, body, signatory_office, active, updated_by, updated_at) VALUES (?, NULL, ?, NULL, ?, ?, 'company_md', 1, 'centra', ?)").bind(t.id, t.kind, t.title, t.body, nowIso()),
    ),
  );
}

// ---- Templates --------------------------------------------------------------------------------

function templateOut(tree: Tree, t: TemplateRow, canEdit: boolean): ContractTemplate {
  return {
    id: t.id,
    entityId: t.entityId,
    entityName: entityName(tree, t.entityId),
    kind: t.kind,
    contractType: t.contractType,
    roleType: t.roleType || "",
    title: t.title,
    body: t.body,
    fillableFields: parseFillableFields(t.fillableFields),
    signatoryOffice: t.signatoryOffice,
    active: Boolean(t.active),
    updatedBy: t.updatedBy,
    updatedAt: t.updatedAt,
    can: { edit: canEdit },
  };
}

export async function listTemplates(env: Env, tree: Tree, email: string, unitId?: string): Promise<ContractTemplates> {
  await ensureStarters(env);
  const scope = await adminScope(env, tree, email);
  const keepsAny = [...scope.access.keys()].some((id) => keeps(scope.access, id));
  if (!keepsAny) throw new InvoiceError("Contract templates are kept by HR", 403);
  const rows = await db(env).select().from(contractTemplates).orderBy(contractTemplates.kind, contractTemplates.title);
  const unitScope = unitId && tree.byId.has(unitId) ? new Set(tree.subtree(unitId).map((u) => u.id)) : null;
  const seen = rows.filter((t) => {
    if (t.entityId === null) return true;
    const allowed = tree.chain(t.entityId).some((u) => scope.access.has(u.id)) || scope.access.has(t.entityId);
    if (!allowed) return false;
    if (unitScope && !unitScope.has(t.entityId) && !tree.chain(unitId!).some((u) => u.id === t.entityId)) return false;
    return true;
  });
  const units = [...tree.byId.values()].filter((u) => u.legalName && scope.isAdmin(u.id)).map((u) => ({ id: u.id, name: u.name }));
  return {
    templates: seen.map((t) => templateOut(tree, t, scope.isAdmin(t.entityId))),
    fields: TEMPLATE_FIELDS,
    offices: Object.entries(OFFICE_KINDS).map(([kind, title]) => ({ kind, title })),
    units,
    can: { add: scope.groupAdmin || units.length > 0, group: scope.groupAdmin },
  };
}

async function checkTemplate(env: Env, tree: Tree, email: string, input: TemplateIn) {
  const scope = await adminScope(env, tree, email);
  if (!scope.isAdmin(input.entityId)) throw new InvoiceError(input.entityId ? "Keeping a company's contract templates needs the HR admin role there" : "Group contract templates need the HR admin role at the group", 403);
  if (input.entityId && !tree.byId.has(input.entityId)) throw new InvoiceError("Choose a company");
  if (!OFFICE_KINDS[input.signatoryOffice]) throw new InvoiceError("Choose the office that signs for the company");
  const unknown = [...input.body.matchAll(FIELD)].map((m) => m[1]).filter((k) => !TEMPLATE_FIELDS.some((f) => f.key === k));
  if (unknown.length) throw new InvoiceError(`The template uses fields Centra doesn't know: ${[...new Set(unknown)].map((k) => `{{${k}}}`).join(", ")}`);
}

export async function addTemplate(env: Env, tree: Tree, email: string, input: TemplateIn) {
  await checkTemplate(env, tree, email, input);
  const row: TemplateRow = {
    id: crypto.randomUUID(),
    entityId: input.entityId,
    kind: input.kind,
    contractType: input.contractType,
    roleType: input.roleType || "",
    title: input.title,
    body: input.body,
    fillableFields: JSON.stringify(input.fillableFields ?? []),
    signatoryOffice: input.signatoryOffice,
    active: input.active ? 1 : 0,
    updatedBy: email,
    updatedAt: savedAt(),
  };
  await db(env).insert(contractTemplates).values(row);
  return templateOut(tree, row, true);
}

export async function editTemplate(env: Env, tree: Tree, email: string, id: string, input: TemplateIn) {
  const [old] = await db(env).select().from(contractTemplates).where(eq(contractTemplates.id, id)).limit(1);
  if (!old) throw new InvoiceError("There is no such template", 404);
  const scope = await adminScope(env, tree, email);
  if (!scope.isAdmin(old.entityId)) throw new InvoiceError("Only an HR admin where this template belongs can change it", 403);
  await checkTemplate(env, tree, email, input);
  const set = {
    entityId: input.entityId,
    kind: input.kind,
    contractType: input.contractType,
    roleType: input.roleType || "",
    title: input.title,
    body: input.body,
    fillableFields: JSON.stringify(input.fillableFields ?? []),
    signatoryOffice: input.signatoryOffice,
    active: input.active ? 1 : 0,
    updatedBy: email,
    updatedAt: savedAt(),
  };
  await db(env).update(contractTemplates).set(set).where(eq(contractTemplates.id, id));
  return templateOut(tree, { ...old, ...set }, true);
}

/** The template for a kind of document where someone works: matching roleType first, then contractType, company before group. */
async function templateFor(env: Env, tree: Tree, entityId: string, kind: TemplateRow["kind"], contractType: string | null | undefined, roleType?: string | null) {
  await ensureStarters(env);
  const normRole = (roleType || "").trim().toLowerCase();
  const rows = (await db(env).select().from(contractTemplates).where(and(eq(contractTemplates.kind, kind), eq(contractTemplates.active, 1)))).filter(
    (t) => (!t.contractType || !contractType || t.contractType === contractType) && (!t.roleType || !normRole || t.roleType.trim().toLowerCase() === normRole),
  );
  const rank = (t: TemplateRow) => {
    const roleMatch = normRole && t.roleType && t.roleType.trim().toLowerCase() === normRole ? 0 : 2;
    const typeMatch = contractType && t.contractType === contractType ? 0 : 1;
    return roleMatch + typeMatch;
  };
  for (const u of [...tree.chain(entityId).map((x) => x.id), null]) {
    const hits = rows.filter((t) => t.entityId === u).sort((a, b) => rank(a) - rank(b));
    if (hits.length) return hits[0];
  }
  return null;
}

// ---- Who may do what --------------------------------------------------------------------------

interface Person {
  id: string;
  name: string;
  status: "active" | "left";
  joinedOn: string;
  emailNorm: string | null;
  workEmail: string;
  /** Their Centra sign-in, when they have one. */
  email: string | null;
}

async function personOf(env: Env, employeeId: string): Promise<Person> {
  const [p] = await db(env).select().from(employees).where(eq(employees.id, employeeId)).limit(1);
  if (!p) throw new InvoiceError("There is no employee with that staff ID", 404);
  const s = await subjectOf(env, employeeId);
  return { id: p.id, name: displayName(p), status: p.status, joinedOn: p.joinedOn, emailNorm: p.emailNorm, workEmail: p.workEmail, email: s.email };
}

async function jobOf(env: Env, employeeId: string) {
  const jobs = await db(env).select().from(employment).where(eq(employment.employeeId, employeeId)).orderBy(desc(employment.effectiveFrom), desc(employment.recordedAt));
  return currentOf(jobs);
}

/** Pay standing for a company: vault access or its Company MD. */
async function paysFor(env: Env, tree: Tree, email: string, entityId: string) {
  if ((await reach(env, tree, email)) === "all") return true;
  return normaliseEmail((await officeHolderFor(env, tree, entityId, "company_md"))?.email ?? "") === normaliseEmail(email);
}

interface Viewer {
  email: string;
  me: string;
  keep: boolean;
  self: boolean;
  signatory: boolean;
  chain: boolean;
  vault: boolean;
  pay: boolean;
}

async function viewerOf(env: Env, tree: Tree, email: string, d: DocRow, flowPeople: string[] = []): Promise<Viewer> {
  const me = normaliseEmail(email);
  const access = await hrAccess(env, tree, email);
  const [p] = await db(env).select({ emailNorm: employees.emailNorm }).from(employees).where(eq(employees.id, d.employeeId)).limit(1);
  const self = Boolean(p?.emailNorm && p.emailNorm === me);
  const vault = (await reach(env, tree, email)) === "all";
  const pay = !self && (vault || normaliseEmail(d.createdBy) === me || (await paysFor(env, tree, email, d.entityId)));
  return {
    email,
    me,
    keep: keeps(access, d.entityId) && !self,
    self,
    signatory: Boolean(d.signatoryEmail && normaliseEmail(d.signatoryEmail) === me),
    chain: flowPeople.some((x) => normaliseEmail(x) === me),
    vault,
    pay,
  };
}

const afterApproval = (d: DocRow) => d.status === "signing" || d.status === "signed";
const mayOpen = (v: Viewer, d: DocRow) => v.keep || v.vault || v.chain || (v.self && afterApproval(d)) || (v.signatory && afterApproval(d));

async function docRow(env: Env, id: string) {
  const [row] = await db(env).select().from(contractDocuments).where(eq(contractDocuments.id, id)).limit(1);
  if (!row) throw new InvoiceError("There is no such document", 404);
  return row;
}

async function keeperFor(env: Env, tree: Tree, email: string, d: DocRow) {
  const v = await viewerOf(env, tree, email, d);
  if (v.self) throw new InvoiceError("Someone else in HR must handle your own contract documents", 403);
  if (!v.keep) throw new InvoiceError("Contract documents are handled by HR officers and admins where the person works", 403);
  return v;
}

/**
 * Who signs for the company: the holder of the template's office nearest the employing unit. The
 * holding company has no Company MD office, so there its CEO signs in the MD's place.
 */
async function signatoryFor(env: Env, tree: Tree, entityId: string, office: string) {
  return (await officeHolderFor(env, tree, entityId, office)) ?? (office === "company_md" ? await officeHolderFor(env, tree, entityId, "ceo") : null);
}

// ---- Filling the text -------------------------------------------------------------------------

async function fieldValues(env: Env, tree: Tree, d: Pick<DocRow, "employeeId" | "entityId" | "previousContractId" | "signatoryOffice" | "createdAt">, terms: ContractTerms) {
  const person = await personOf(env, d.employeeId);
  const job = await jobOf(env, d.employeeId);
  const legal = tree.legalUnit(d.entityId);
  const head = await companyHeader(env, tree, legal.id);
  const dept = job?.departmentCode ? (await db(env).select({ name: departments.name }).from(departments).where(eq(departments.code, job.departmentCode)).limit(1))[0]?.name : "";
  const prev = d.previousContractId ? (await db(env).select().from(contracts).where(eq(contracts.id, d.previousContractId)).limit(1))[0] : null;
  const signer = await signatoryFor(env, tree, d.entityId, d.signatoryOffice);
  const values: Record<string, string> = {
    company: head.company.legalName || legal.name,
    company_address: head.company.address || "",
    employee: person.name,
    staff_id: person.id,
    job_title: terms.jobTitle || job?.jobTitle || "",
    department: dept || "",
    work_location: terms.workLocation || job?.workLocation || "",
    hours: terms.hours,
    contract_type: terms.contractType ? CONTRACT_TYPE_LABEL[terms.contractType].toLowerCase() : "",
    starts_on: nice(terms.startsOn),
    ends_on: nice(terms.endsOn),
    probation_months: terms.contractType ? String(terms.probationMonths) : "",
    basic: terms.basic ? cedis(toPesewas(terms.basic)) : "",
    grade: terms.grade,
    effective_from: nice(terms.effectiveFrom),
    termination_reason: terms.reason ? TERMINATION_REASON_LABEL[terms.reason].toLowerCase() : "",
    notice_days: terms.reason ? String(terms.noticeDays) : "",
    last_day: nice(terms.lastDay),
    previous_reference: prev ? prev.reference || `the contract from ${nice(prev.startsOn)}` : "",
    today: nice(d.createdAt.slice(0, 10)),
    signatory: signer?.name ?? "",
    signatory_title: signer?.title ?? OFFICE_KINDS[d.signatoryOffice] ?? "",
  };
  return values;
}

/** Put in every field there is a value for; the rest stay as {{field}} to be filled. */
function fill(body: string, values: Record<string, string>) {
  return body.replace(FIELD, (whole, key: string) => values[key] || whole);
}
const unfilledIn = (body: string) => [...new Set([...body.matchAll(FIELD)].map((m) => m[1]))];

// ---- Showing a document -----------------------------------------------------------------------

async function latestLink(env: Env, id: string) {
  const [l] = await db(env).select().from(signingLinks).where(eq(signingLinks.documentId, id)).orderBy(desc(signingLinks.createdAt)).limit(1);
  return l ?? null;
}

function waitingFor(d: DocRow, employee: string) {
  if (d.status === "draft") return d.lastDecision ? "Back with HR to change" : "Draft with HR";
  if (d.status === "approval") return "Waiting for approval";
  if (d.status === "signing") return d.employeeSignedAt ? `Waiting for ${d.signatoryName || "the company"} to sign` : `Waiting for ${employee} to sign`;
  return CONTRACT_DOC_STATUS_LABEL[d.status];
}

async function docOut(env: Env, tree: Tree, email: string, d: DocRow, liveLink: string | null = null): Promise<ContractDoc> {
  const flows = d.flowId ? await flowsFor(env, tree, email, "contract", [d.id]) : [];
  const approval = flows.find((f) => f.id === d.flowId) ?? null;
  const v = await viewerOf(env, tree, email, d, approval?.steps.flatMap((s) => s.groups.flatMap((g) => g.people)) ?? []);
  if (!mayOpen(v, d)) throw new InvoiceError("There is no such document", 404);
  const person = await personOf(env, d.employeeId);
  const terms = parseTerms(d.terms);
  const hidden = Boolean(terms.basic) && !v.pay && !v.self && !v.signatory && !v.chain;
  const link = await latestLink(env, d.id);
  const signing = d.status === "signing";
  const turn: ContractDoc["can"]["sign"] = !signing ? null : !d.employeeSignedAt ? (v.self ? "employee" : null) : v.signatory && !v.self ? "company" : null;
  return {
    id: d.id,
    reference: d.reference,
    employeeId: d.employeeId,
    employeeName: person.name,
    entityId: d.entityId,
    entityName: entityName(tree, d.entityId),
    kind: d.kind,
    templateId: d.templateId,
    roleType: d.roleType || "",
    title: d.title,
    body: hidden ? "" : d.body,
    bodyHidden: hidden,
    terms: hidden ? { ...terms, basic: null } : terms,
    fillableFields: parseFillableFields(d.fillableFields),
    filledValues: parseFilledValues(d.filledValues),
    attachment: d.attachmentKey ? { name: d.attachmentName, type: d.attachmentType, size: d.attachmentSize } : null,
    signedOn: d.signedOn ?? (d.employeeSignedAt ? d.employeeSignedAt.slice(0, 10) : null),
    liveLink,
    unfilled: unfilledIn(d.body),
    previousContractId: d.previousContractId,
    contractId: d.contractId,
    status: d.status,
    lastDecision: d.lastDecision,
    signatory: { office: d.signatoryOffice, title: OFFICE_KINDS[d.signatoryOffice] ?? d.signatoryOffice, email: d.signatoryEmail, name: d.signatoryName },
    employeeSigned: d.employeeSignedAt ? { at: d.employeeSignedAt, name: d.employeeSignedName, byLink: Boolean(d.employeeSignedByLink) } : null,
    companySigned: d.companySignedAt ? { at: d.companySignedAt, name: d.signatoryName, byLink: false } : null,
    employeeHasSignIn: Boolean(person.email),
    linkSentTo: link?.email ?? null,
    linkExpiresAt: link && !link.usedAt ? link.expiresAt : null,
    documentId: d.documentId,
    paperReason: d.paperReason,
    cancelReason: d.cancelReason,
    createdBy: d.createdBy,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
    approval,
    can: {
      edit: v.keep && d.status === "draft" && !hidden,
      submit: v.keep && d.status === "draft" && !hidden,
      sign: turn,
      cancel: v.keep && (d.status === "draft" || d.status === "signing"),
      paper: v.keep && (signing || d.status === "draft"),
      resend: v.keep && signing && !d.employeeSignedAt,
    },
  };
}

export async function contractDoc(env: Env, tree: Tree, email: string, id: string) {
  return docOut(env, tree, email, await docRow(env, id));
}

function rowOut(tree: Tree, d: DocRow, employee: string): ContractDocRow {
  return { id: d.id, reference: d.reference, employeeId: d.employeeId, employeeName: employee, entityName: entityName(tree, d.entityId), kind: d.kind, title: d.title, status: d.status, createdAt: d.createdAt, updatedAt: d.updatedAt, waiting: waitingFor(d, employee) };
}

/** Documents waiting for this person's signature, and those HR keeps where they keep records. */
export async function listDocs(env: Env, tree: Tree, email: string, query: { employeeId?: string; unitId?: string } = {}): Promise<ContractDocList> {
  const me = normaliseEmail(email);
  const access = await hrAccess(env, tree, email);
  const allKeptIds = [...access.keys()].filter((id) => keeps(access, id));
  const keptIds = query.unitId && tree.byId.has(query.unitId) && allKeptIds.includes(query.unitId)
    ? tree.subtree(query.unitId).map((u) => u.id).filter((id) => allKeptIds.includes(id))
    : allKeptIds;
  const [mine] = await db(env).select({ id: employees.id }).from(employees).where(eq(employees.emailNorm, me)).limit(1);
  const signing = await db(env).select().from(contractDocuments).where(eq(contractDocuments.status, "signing"));
  const toSign = signing.filter((d) => (!d.employeeSignedAt && mine && d.employeeId === mine.id) || (d.employeeSignedAt && d.signatoryEmail && normaliseEmail(d.signatoryEmail) === me && d.employeeId !== mine?.id));
  const kept = keptIds.length
    ? (await db(env).select().from(contractDocuments).where(inArray(contractDocuments.entityId, keptIds)).orderBy(desc(contractDocuments.updatedAt)).limit(300)).filter((d) => d.employeeId !== mine?.id && (!query.employeeId || d.employeeId === query.employeeId))
    : [];
  const today = isoToday();
  const team = await reportIdsOf(env, email, today, { line: "operational", acting: true });
  const ending = team.length
    ? (await db(env).select().from(contracts).where(inArray(contracts.employeeId, team.slice(0, 90)))).filter((c) => c.endsOn && c.endsOn >= today && c.endsOn <= plusDays(today, 90) && c.renewal === "undecided")
    : [];
  const ids = [...new Set([...toSign, ...kept, ...ending].map((d) => d.employeeId))];
  const people = ids.length ? await db(env).select().from(employees).where(inArray(employees.id, ids.slice(0, 90))) : [];
  const name = new Map(people.map((p) => [p.id, displayName(p)]));
  return {
    toSign: toSign.map((d) => rowOut(tree, d, name.get(d.employeeId) ?? d.employeeId)),
    kept: kept.map((d) => rowOut(tree, d, name.get(d.employeeId) ?? d.employeeId)),
    toRecommend: ending.map((c) => ({ contractId: c.id, employeeId: c.employeeId, employeeName: name.get(c.employeeId) ?? c.employeeId, endsOn: c.endsOn!, recommendation: c.recommendation, note: c.recommendationNote })),
    can: { draft: keptIds.length > 0 },
  };
}

// ---- Drafting ---------------------------------------------------------------------------------

async function nextReference(env: Env, day: string) {
  const yy = day.slice(2, 4);
  const row = await env.DB.prepare("INSERT INTO hr_counters (key, last) VALUES (?, 1) ON CONFLICT (key) DO UPDATE SET last = last + 1 RETURNING last").bind(`contract-doc-${yy}`).first<{ last: number }>();
  return `CTR-${yy}-${String(row?.last ?? 1).padStart(4, "0")}`;
}

async function contractsOf(env: Env, employeeId: string) {
  return db(env).select().from(contracts).where(eq(contracts.employeeId, employeeId)).orderBy(desc(contracts.startsOn));
}

/** The contract a renewal, amendment or termination is about: the one named, else today's, else the latest. */
function pickContract(rows: ContractRow[], id: string | null, today = isoToday()) {
  if (id) return rows.find((c) => c.id === id) ?? null;
  return rows.find((c) => c.startsOn <= today && (!c.endsOn || c.endsOn >= today)) ?? rows[0] ?? null;
}

async function checkPayTerms(env: Env, tree: Tree, email: string, entityId: string, terms: ContractTerms, before?: ContractTerms) {
  const changed = (terms.basic ?? null) !== (before?.basic ?? null);
  if (changed && terms.basic && !(await paysFor(env, tree, email, entityId))) throw new InvoiceError("Pay in a contract is set by the Company MD or someone with vault access. Leave the basic empty and ask them to add it.", 403);
}

async function checkPosition(env: Env, entityId: string, terms: ContractTerms, tree: Tree) {
  if (!terms.positionId) return terms;
  const [p] = await db(env).select().from(positions).where(eq(positions.id, terms.positionId)).limit(1);
  if (!p || !p.active) throw new InvoiceError("That position is not open");
  if (tree.legalUnit(p.entityId).id !== tree.legalUnit(entityId).id) throw new InvoiceError("That position belongs to another company");
  return { ...terms, jobTitle: terms.jobTitle || p.title, grade: terms.grade || p.grade };
}

export async function draftDoc(env: Env, tree: Tree, email: string, employeeId: string, input: DraftIn) {
  const person = await personOf(env, employeeId);
  const job = await jobOf(env, employeeId);
  if (!job) throw new InvoiceError(`${person.name} has no job on their record yet`, 409);
  const access = await hrAccess(env, tree, email);
  if (person.emailNorm === normaliseEmail(email)) throw new InvoiceError("Someone else in HR must draft your own contract documents", 403);
  if (!keeps(access, job.entityId)) throw new InvoiceError("Contract documents are drafted by HR officers and admins where the person works", 403);
  if (person.status === "left") throw new InvoiceError(`${person.name} has left`, 409);
  const standalone = isStandaloneKind(input.kind);
  const rows = await contractsOf(env, employeeId);
  const prev = input.kind === "new" || standalone ? null : pickContract(rows, input.previousContractId);
  if (input.kind !== "new" && !standalone && !prev) throw new InvoiceError(`${person.name} has no contract on their record for this to follow. Draft a new contract instead.`, 409);
  if (input.kind === "renewal" && !prev?.endsOn) throw new InvoiceError("That contract has no end date, so there is nothing to renew", 409);
  const t = input.terms;
  let terms: ContractTerms = { ...t };
  if (input.kind === "new") {
    terms = { ...terms, contractType: t.contractType ?? null, startsOn: t.startsOn ?? (rows.length ? null : person.joinedOn), jobTitle: t.jobTitle || job.jobTitle, workLocation: t.workLocation || job.workLocation };
  } else if (input.kind === "renewal" && prev) {
    terms = { ...terms, contractType: t.contractType ?? prev.type, startsOn: t.startsOn ?? plusDays(prev.endsOn!, 1), probationMonths: t.probationMonths ?? 0 };
  } else if (input.kind === "termination") {
    terms = { ...terms, reason: t.reason ?? (prev?.endsOn ? "end_of_contract" : null), lastDay: t.lastDay ?? prev?.endsOn ?? null };
  }
  terms = await checkPosition(env, job.entityId, terms, tree);
  await checkPayTerms(env, tree, email, job.entityId, terms);
  const roleType = (input.roleType || job.jobTitle || "").trim();
  const template = input.templateId
    ? (await db(env).select().from(contractTemplates).where(eq(contractTemplates.id, input.templateId)).limit(1))[0]
    : await templateFor(env, tree, job.entityId, input.kind, terms.contractType, roleType);
  if (input.templateId && (!template || template.kind !== input.kind)) throw new InvoiceError("That template is for another kind of document");
  if (!template) throw new InvoiceError(`There is no ${CONTRACT_DOC_KIND_LABEL[input.kind].toLowerCase()} template yet. Add one on the Contract templates page.`, 409);
  const now = savedAt();
  const base = { employeeId, entityId: job.entityId, previousContractId: prev?.id ?? null, signatoryOffice: template.signatoryOffice, createdAt: now };
  const values = await fieldValues(env, tree, base, terms);
  const docTitle = (input.title || "").trim() || template.title;
  const docBody = (input.body || "").trim() ? fill(input.body!, values) : fill(template.body, values);
  const docFillable = input.fillableFields !== undefined ? JSON.stringify(input.fillableFields) : template.fillableFields;
  const row: DocRow = {
    id: crypto.randomUUID(),
    reference: await nextReference(env, now),
    ...base,
    kind: input.kind,
    templateId: template.id,
    roleType: template.roleType || roleType,
    title: docTitle,
    body: docBody,
    terms: JSON.stringify(terms),
    fillableFields: docFillable,
    filledValues: "{}",
    attachmentKey: null,
    attachmentName: "",
    attachmentType: "",
    attachmentSize: 0,
    contractId: null,
    status: "draft",
    flowId: null,
    lastDecision: "",
    signatoryEmail: null,
    signatoryName: "",
    employeeSignedAt: null,
    employeeSignedName: "",
    employeeSignature: "",
    employeeSignedByLink: 0,
    companySignedAt: null,
    companySignedBy: null,
    companySignature: "",
    signedOn: null,
    documentId: null,
    paperReason: "",
    cancelReason: "",
    createdBy: email,
    updatedAt: nowIso(),
    offerId: null,
  };
  await db(env).insert(contractDocuments).values(row);
  return docOut(env, tree, email, row);
}

/**
 * An accepted offer's contract: drafted from the offer and sent straight to signing, since the
 * offer chain already approved its terms. A new hire gets a new contract, signed by link before
 * they have a sign-in; an employee moving into the role gets an amendment, signed in Centra. The
 * pay and job were recorded when they were hired, so signing only adds the contract (and, for a
 * new hire, starts onboarding).
 */
export async function draftFromOffer(
  env: Env,
  tree: Tree,
  by: string,
  input: { employeeId: string; entityId: string; offerId: string; internal: boolean; startsOn: string; contractType: ContractTerms["contractType"]; endsOn: string | null; probationMonths: number; jobTitle: string; positionId: string | null; grade: string; basicPesewas: number; workLocation: string },
) {
  const kind = input.internal ? "amendment" : "new";
  const prev = input.internal ? pickContract(await contractsOf(env, input.employeeId), null) : null;
  if (input.internal && !prev) throw new InvoiceError("They have no contract on their record to amend. Record it, then draft the amendment by hand.", 409);
  const terms: ContractTerms = {
    ...TermsSchema.parse({}),
    ...(input.internal
      ? { effectiveFrom: input.startsOn }
      : { contractType: input.contractType, startsOn: input.startsOn, endsOn: input.endsOn, probationMonths: input.probationMonths }),
    positionId: input.positionId,
    jobTitle: input.jobTitle,
    workLocation: input.workLocation,
    grade: input.grade,
    basic: fromPesewas(input.basicPesewas),
  };
  const template = await templateFor(env, tree, input.entityId, kind, terms.contractType);
  if (!template) throw new InvoiceError(`There is no ${CONTRACT_DOC_KIND_LABEL[kind].toLowerCase()} template yet. Add one on the Contract templates page.`, 409);
  const person = await personOf(env, input.employeeId);
  const signer = await signatoryFor(env, tree, input.entityId, template.signatoryOffice);
  if (!signer) throw new InvoiceError(`Nobody holds the office of ${OFFICE_KINDS[template.signatoryOffice] ?? template.signatoryOffice} to sign for the company. Fill it on the Organisation page.`, 409);
  if (person.emailNorm && normaliseEmail(signer.email) === person.emailNorm) throw new InvoiceError("The company's signatory can't sign their own contract", 409);
  const now = savedAt();
  const base = { employeeId: input.employeeId, entityId: input.entityId, previousContractId: prev?.id ?? null, signatoryOffice: template.signatoryOffice, createdAt: now };
  const row: DocRow = {
    id: crypto.randomUUID(),
    reference: await nextReference(env, now),
    ...base,
    kind,
    templateId: template.id,
    roleType: template.roleType || input.jobTitle || "",
    title: template.title,
    body: fill(template.body, await fieldValues(env, tree, base, terms)),
    terms: JSON.stringify(terms),
    fillableFields: template.fillableFields,
    filledValues: "{}",
    attachmentKey: null,
    attachmentName: "",
    attachmentType: "",
    attachmentSize: 0,
    contractId: null,
    status: "approval",
    flowId: null,
    lastDecision: "",
    signatoryEmail: null,
    signatoryName: "",
    employeeSignedAt: null,
    employeeSignedName: "",
    employeeSignature: "",
    employeeSignedByLink: 0,
    companySignedAt: null,
    companySignedBy: null,
    companySignature: "",
    signedOn: null,
    documentId: null,
    paperReason: "",
    cancelReason: "",
    createdBy: by,
    updatedAt: nowIso(),
    offerId: input.offerId,
  };
  // Fields the template needs that Centra can't fill (the company's address, the hours): HR
  // completes the draft and sends it, still with no second approval.
  const left = unfilledIn(row.body);
  if (left.length) {
    await db(env).insert(contractDocuments).values({ ...row, status: "draft" });
    return { doc: (await docRow(env, row.id)) as DocRow, unfilled: left.map((k) => TEMPLATE_FIELDS.find((f) => f.key === k)?.label ?? k) };
  }
  await checkReady(env, row, terms);
  await db(env).insert(contractDocuments).values(row);
  await toSigning(env, tree, row, by);
  return { doc: (await docRow(env, row.id)) as DocRow, unfilled: [] as string[] };
}

export async function editDoc(env: Env, tree: Tree, email: string, id: string, input: EditIn) {
  const d = await docRow(env, id);
  await keeperFor(env, tree, email, d);
  if (d.status !== "draft") throw new InvoiceError("Only a draft can be changed. Cancel it and draft a new one.", 409);
  const before = parseTerms(d.terms);
  if (before.basic && !(await paysFor(env, tree, email, d.entityId)) && normaliseEmail(d.createdBy) !== normaliseEmail(email)) throw new InvoiceError("This document carries pay, so only the Company MD or someone with vault access can change it", 403);
  const terms = await checkPosition(env, d.entityId, input.terms, tree);
  await checkPayTerms(env, tree, email, d.entityId, terms, before);
  const body = fill(input.body, await fieldValues(env, tree, d, terms));
  const set = {
    title: input.title,
    body,
    terms: JSON.stringify(terms),
    ...(input.roleType !== undefined ? { roleType: input.roleType } : {}),
    ...(input.fillableFields !== undefined ? { fillableFields: JSON.stringify(input.fillableFields) } : {}),
    updatedAt: nowIso(),
  };
  await db(env).update(contractDocuments).set(set).where(and(eq(contractDocuments.id, id), eq(contractDocuments.status, "draft")));
  return docOut(env, tree, email, { ...d, ...set });
}

// ---- Approval ---------------------------------------------------------------------------------

/** What the document must say before it goes forward, by kind. */
async function checkReady(env: Env, d: DocRow, terms: ContractTerms) {
  const left = unfilledIn(d.body);
  if (left.length) throw new InvoiceError(`Fill these in first: ${left.map((k) => TEMPLATE_FIELDS.find((f) => f.key === k)?.label ?? k).join(", ")}`);
  if (d.kind === "new" || d.kind === "renewal") {
    if (!terms.contractType) throw new InvoiceError("Choose the contract type");
    if (!terms.startsOn) throw new InvoiceError("Give the date the contract starts");
    if (needsEndDate(terms.contractType) && !terms.endsOn) throw new InvoiceError("Give the date this contract ends");
    if (terms.endsOn && terms.endsOn <= terms.startsOn) throw new InvoiceError("The end date must be after the start");
    await overlapCheck(env, d.employeeId, terms.startsOn, terms.endsOn);
  }
  if (d.kind === "amendment") {
    if (!terms.effectiveFrom) throw new InvoiceError("Give the date the change takes effect");
    if (!terms.positionId && !terms.jobTitle && !terms.workLocation && !terms.basic && !terms.grade && !terms.hours) throw new InvoiceError("Say what changes: the job, the place of work, the hours or the pay");
  }
  if (d.kind === "termination") {
    if (!terms.reason) throw new InvoiceError("Say why employment ends");
    if (!terms.lastDay) throw new InvoiceError("Give the last working day");
  }
}

function approvalRoute(d: DocRow, terms: ContractTerms): { area: string; flags: string[] } | null {
  // From an accepted offer or standalone agreement (NDA/policy/agreement): straight to signing.
  if (d.offerId || isStandaloneKind(d.kind)) return null;
  if (d.kind === "new") return { area: "contract", flags: [] };
  if (d.kind === "renewal") return { area: "contract", flags: ["renewal"] };
  if (d.kind === "amendment") return terms.basic ? { area: "pay_change", flags: [] } : { area: "contract", flags: ["amendment"] };
  if (terms.reason === "dismissal" || terms.reason === "redundancy") return { area: "termination", flags: [terms.reason] };
  return null;
}

function flowDetails(d: DocRow, person: Person, terms: ContractTerms) {
  const out = [
    { label: "Document", value: `${CONTRACT_DOC_KIND_LABEL[d.kind]} · ${d.reference}` },
    { label: "Employee", value: `${person.name} (${person.id})` },
  ];
  if (terms.contractType) out.push({ label: "Contract", value: `${CONTRACT_TYPE_LABEL[terms.contractType]}, ${nice(terms.startsOn)}${terms.endsOn ? ` to ${nice(terms.endsOn)}` : ", no end date"}` });
  if (terms.effectiveFrom) out.push({ label: "From", value: nice(terms.effectiveFrom) });
  if (terms.jobTitle) out.push({ label: "Job title", value: terms.jobTitle });
  if (terms.basic) out.push({ label: "Basic a month", value: cedis(toPesewas(terms.basic)) });
  if (terms.reason) out.push({ label: "Reason", value: TERMINATION_REASON_LABEL[terms.reason] }, { label: "Last day", value: nice(terms.lastDay) });
  out.push({ label: "Read it", value: "Open the document to read the full text before you decide." });
  return out;
}

export async function submitDoc(env: Env, tree: Tree, email: string, id: string) {
  const d = await docRow(env, id);
  await keeperFor(env, tree, email, d);
  if (d.status !== "draft") throw new InvoiceError(`This document is already ${CONTRACT_DOC_STATUS_LABEL[d.status].toLowerCase()}`, 409);
  const terms = parseTerms(d.terms);
  await checkReady(env, d, terms);
  const person = await personOf(env, d.employeeId);
  const signer = await signatoryFor(env, tree, d.entityId, d.signatoryOffice);
  if (!signer && !isStandaloneKind(d.kind)) throw new InvoiceError(`Nobody holds the office of ${OFFICE_KINDS[d.signatoryOffice] ?? d.signatoryOffice} to sign for the company. Fill it on the Organisation page first.`, 409);
  if (signer && person.emailNorm && normaliseEmail(signer.email) === person.emailNorm) throw new InvoiceError("The company's signatory can't sign their own contract. Choose a template with another signatory.", 409);
  const route = approvalRoute(d, terms);
  const claimed = await db(env).update(contractDocuments).set({ status: "approval", lastDecision: "", updatedAt: nowIso() }).where(and(eq(contractDocuments.id, id), eq(contractDocuments.status, "draft"))).returning({ id: contractDocuments.id });
  if (!claimed.length) throw new InvoiceError("Someone else sent this on a moment ago. Look again.", 409);
  if (!route) {
    await toSigning(env, tree, { ...d, status: "approval" }, email);
  } else {
    try {
      const names = await namesOf(env, [email]);
      const flow = await startFlow(env, tree, {
        kind: "contract",
        area: route.area,
        recordId: d.id,
        entityId: d.entityId,
        employeeId: d.employeeId,
        subject: person.email,
        requester: email,
        requesterName: names.get(normaliseEmail(email)) || email,
        title: `${CONTRACT_DOC_KIND_LABEL[d.kind]} for ${person.name}`,
        details: flowDetails(d, person, terms),
        facts: { flags: route.flags },
      });
      await db(env).update(contractDocuments).set({ flowId: flow.id }).where(eq(contractDocuments.id, id));
    } catch (e) {
      await db(env).update(contractDocuments).set({ status: "draft", updatedAt: nowIso() }).where(and(eq(contractDocuments.id, id), eq(contractDocuments.status, "approval")));
      throw e;
    }
  }
  return docOut(env, tree, email, await docRow(env, id));
}

onFlow("contract", {
  async approved(env, tree, flow, by) {
    const d = await docRow(env, flow.recordId).catch(() => null);
    if (!d || d.status !== "approval") return;
    await toSigning(env, tree, d, by);
  },
  async closed(env, tree, flow, status, by) {
    const d = await docRow(env, flow.recordId).catch(() => null);
    if (!d || d.status !== "approval") return;
    const note = status === "withdrawn" ? "Withdrawn from approval." : `Declined: ${flow.decisionNote}`;
    await db(env).update(contractDocuments).set({ status: "draft", lastDecision: note, updatedAt: nowIso() }).where(eq(contractDocuments.id, d.id));
    if (status === "declined") await notify(env, [d.createdBy], { unitId: d.entityId, kind: "hr", recordId: d.id, title: `${d.reference} was declined`, body: flow.decisionNote, link: docLink(d.id) }, by);
  },
  link: (flow) => `/hr/documents/${flow.recordId}`,
});

// ---- Signing ----------------------------------------------------------------------------------

async function newLink(env: Env, d: DocRow, to: string, by: string) {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const now = Date.now();
  // Only one link works at a time: a fresh one closes the others.
  await db(env).update(signingLinks).set({ usedAt: nowIso() }).where(and(eq(signingLinks.documentId, d.id), isNull(signingLinks.usedAt)));
  await db(env).insert(signingLinks).values({ tokenHash: await sha256Hex(new TextEncoder().encode(token)), documentId: d.id, email: to, expiresAt: new Date(now + LINK_DAYS * 86_400_000).toISOString(), usedAt: null, createdBy: by, createdAt: nowIso() });
  return token;
}

async function emailLink(env: Env, tree: Tree, d: DocRow, person: Person, by: string): Promise<{ sent: boolean; href: string }> {
  const targetEmail = person.email || person.workEmail || "";
  const token = await newLink(env, d, targetEmail || d.employeeId, by);
  const app = appUrl(env);
  const href = `${app}/next/sign/${token}`;
  if (!targetEmail) return { sent: false, href };
  const company = tree.legalUnit(d.entityId).name;
  const heading = `${company} has a document for you to sign`;
  const html = layout({
    app,
    module: "hr",
    preheader: `${d.title} · ${d.reference}`,
    heading,
    body: `<tr><td style="padding:0 0 14px">${company} has sent you "${d.title.replace(/[<>&"]/g, "")}" (${d.reference}) to read and sign. The link works once and for ${LINK_DAYS} days.</td></tr>`,
    cta: { label: "Read and sign", href },
    footnote: "If you were not expecting this, ignore it or tell the company's HR team.",
  });
  const text = [heading, "", `${d.title} (${d.reference})`, `Read and sign: ${href}`, "", `The link works once and for ${LINK_DAYS} days.`].join("\n");
  const sent = await sendMail(env, targetEmail, { subject: heading.slice(0, 120), text, html }, "hr");
  return { sent, href };
}

/** Approved, or needing no approval: name the signatory and ask the employee to sign. */
async function toSigning(env: Env, tree: Tree, d: DocRow, by: string): Promise<string | null> {
  const signer = await signatoryFor(env, tree, d.entityId, d.signatoryOffice);
  await db(env).update(contractDocuments).set({ status: "signing", signatoryEmail: signer?.email ?? null, signatoryName: signer?.name ?? "", updatedAt: nowIso() }).where(eq(contractDocuments.id, d.id));
  const person = await personOf(env, d.employeeId);
  const keepers = await keepersFor(env, tree, d.entityId);
  let liveLink: string | null = null;
  if (person.email) {
    await notify(env, [person.email], { unitId: d.entityId, kind: "hr", recordId: d.id, title: `Please read and sign: ${d.title}`, body: `${d.reference}. Open it in Centra to sign.`, link: docLink(d.id) }, by);
  } else if (person.workEmail) {
    const { sent, href } = await emailLink(env, tree, { ...d, status: "signing" }, person, by);
    liveLink = href;
    if (!sent) await notify(env, [d.createdBy], { unitId: d.entityId, kind: "hr", recordId: d.id, title: `${d.reference}: the signing link could not be emailed`, body: `Check ${person.name}'s work email, then send the link again, or upload a copy signed on paper.`, link: docLink(d.id) }, by);
  } else {
    await notify(env, [d.createdBy, ...keepers], { unitId: d.entityId, kind: "hr", recordId: d.id, title: `${d.reference} is ready to sign`, body: `${person.name} has no Centra sign-in or work email. Add a work email and send the link, or upload a copy signed on paper.`, link: docLink(d.id) }, by);
  }
  if (!signer && !isStandaloneKind(d.kind)) await notify(env, keepers, { unitId: d.entityId, kind: "hr", recordId: d.id, title: `${d.reference} has nobody to sign for the company`, body: `Fill the office of ${OFFICE_KINDS[d.signatoryOffice] ?? d.signatoryOffice} on the Organisation page.`, link: docLink(d.id) }, by);
  return liveLink;
}

export async function resendLink(env: Env, tree: Tree, email: string, id: string) {
  const d = await docRow(env, id);
  await keeperFor(env, tree, email, d);
  if (d.status !== "signing" || d.employeeSignedAt) throw new InvoiceError("This document is not waiting for the employee to sign", 409);
  const person = await personOf(env, d.employeeId);
  const { href } = await emailLink(env, tree, d, person, email);
  return docOut(env, tree, email, d, href);
}

function pngBytes(dataUrl: string): Uint8Array | undefined {
  const m = /^data:image\/png;base64,(.+)$/.exec(dataUrl);
  return m ? Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0)) : undefined;
}

function validateFilledValues(d: DocRow, raw?: Record<string, string>): Record<string, string> {
  const fields = parseFillableFields(d.fillableFields);
  const incoming = raw ?? {};
  const cleaned: Record<string, string> = {};
  for (const f of fields) {
    const val = String(incoming[f.key] ?? "").trim().slice(0, 500);
    if (f.required && !val) throw new InvoiceError(`Please fill in "${f.label}" before signing`);
    if (val) cleaned[f.key] = val;
  }
  return cleaned;
}

async function employeeSigns(env: Env, tree: Tree, d: DocRow, name: string, signature: string, byLink: boolean, by: string, filled?: Record<string, string>) {
  const filledValues = validateFilledValues(d, filled);
  const at = nowIso();
  const signedDate = at.slice(0, 10);
  const done = await db(env)
    .update(contractDocuments)
    .set({
      employeeSignedAt: at,
      employeeSignedName: name,
      employeeSignature: signature,
      employeeSignedByLink: byLink ? 1 : 0,
      filledValues: JSON.stringify(filledValues),
      signedOn: signedDate,
      updatedAt: at,
    })
    .where(and(eq(contractDocuments.id, d.id), eq(contractDocuments.status, "signing"), isNull(contractDocuments.employeeSignedAt)))
    .returning({ id: contractDocuments.id });
  if (!done.length) throw new InvoiceError("This document has already been signed", 409);
  // Standalone agreements/NDAs with no required company signatory finish immediately upon employee signature.
  if (isStandaloneKind(d.kind) && !d.signatoryEmail) {
    const store = bucket(env);
    const updated = (await docRow(env, d.id)) as DocRow;
    const pdf = await docPdf(env, tree, updated);
    await fileDocument(env, store, updated, pdf, `${d.reference}.pdf`, "application/pdf", by);
    await finish(env, tree, (await docRow(env, d.id)) as DocRow, by);
    return;
  }
  if (d.signatoryEmail) await notify(env, [d.signatoryEmail], { unitId: d.entityId, kind: "hr", recordId: d.id, title: `Please sign for the company: ${d.title}`, body: `${d.reference}. The employee has signed.`, link: docLink(d.id) }, by);
  await notify(env, [d.createdBy], { unitId: d.entityId, kind: "hr", recordId: d.id, title: `${d.reference}: the employee has signed`, body: d.signatoryName ? `Waiting for ${d.signatoryName}.` : "Waiting for the company's signatory.", link: docLink(d.id) }, by);
}

export async function signDoc(env: Env, tree: Tree, email: string, id: string, input: SignIn) {
  const d = await docRow(env, id);
  if (d.status !== "signing") throw new InvoiceError("This document is not out for signature", 409);
  const v = await viewerOf(env, tree, email, d);
  const drawn = cleanSignature(input.signature);
  const signature = drawn || (await signatureOf(env, email));
  if (!signature) throw new InvoiceError("Draw your signature to sign");
  if (!d.employeeSignedAt) {
    if (!v.self) throw new InvoiceError("The employee signs first", 403);
    await employeeSigns(env, tree, d, input.name, signature, false, email, input.filledValues);
  } else {
    if (!v.signatory || v.self) throw new InvoiceError(`${d.signatoryName || "The company's signatory"} signs for the company`, 403);
    await companySigns(env, tree, d, input.name, signature, email);
  }
  if (drawn && input.save) await putSignature(env, email, { signature: drawn });
  return docOut(env, tree, email, await docRow(env, id));
}

async function companySigns(env: Env, tree: Tree, d: DocRow, name: string, signature: string, email: string) {
  const store = bucket(env);
  const at = nowIso();
  const claimed = await db(env)
    .update(contractDocuments)
    .set({ companySignedAt: at, companySignedBy: email, signatoryName: name, companySignature: signature, updatedAt: at })
    .where(and(eq(contractDocuments.id, d.id), eq(contractDocuments.status, "signing"), isNull(contractDocuments.companySignedAt)))
    .returning({ id: contractDocuments.id });
  if (!claimed.length) throw new InvoiceError("This document has already been signed for the company", 409);
  const signed = { ...d, companySignedAt: at, companySignedBy: email, signatoryName: name, companySignature: signature };
  try {
    const pdf = await docPdf(env, tree, signed);
    await fileDocument(env, store, signed, pdf, `${d.reference}.pdf`, "application/pdf", email);
  } catch (e) {
    await db(env).update(contractDocuments).set({ companySignedAt: null, companySignedBy: null, companySignature: "" }).where(eq(contractDocuments.id, d.id));
    throw e;
  }
  await finish(env, tree, (await docRow(env, d.id)) as DocRow, email);
}

async function docPdf(env: Env, tree: Tree, d: DocRow) {
  const legal = tree.legalUnit(d.entityId);
  const head = await companyHeader(env, tree, legal.id);
  const person = await personOf(env, d.employeeId);
  const terms = parseTerms(d.terms);
  const facts: [string, string][] = [
    ["Reference", d.reference],
    ["Employee", `${person.name} (${person.id})`],
  ];
  if (d.roleType) facts.push(["Role type", d.roleType]);
  if (terms.contractType) facts.push(["Contract", `${CONTRACT_TYPE_LABEL[terms.contractType]}, from ${nice(terms.startsOn)}${terms.endsOn ? ` to ${nice(terms.endsOn)}` : ""}`]);
  if (terms.effectiveFrom) facts.push(["Takes effect", nice(terms.effectiveFrom)]);
  if (terms.lastDay) facts.push(["Last day", nice(terms.lastDay)]);
  if (d.attachmentName) facts.push(["Attached file", d.attachmentName]);
  const fields = parseFillableFields(d.fillableFields);
  const filled = parseFilledValues(d.filledValues);
  for (const f of fields) {
    if (filled[f.key]) facts.push([f.label, filled[f.key]]);
  }
  const sigs: { label: string; name: string; date: string; image?: Uint8Array }[] = [
    { label: "Employee", name: d.employeeSignedName, date: nice(d.signedOn || d.employeeSignedAt), image: pngBytes(d.employeeSignature) },
  ];
  if (d.companySignedAt) {
    sigs.push({ label: `For ${head.company.legalName || legal.name}: ${OFFICE_KINDS[d.signatoryOffice] ?? ""}`.trim(), name: d.signatoryName, date: nice(d.companySignedAt), image: pngBytes(d.companySignature) });
  }
  return renderDocPdf({
    company: head.company,
    icon: head.icon,
    title: d.title,
    subtitle: CONTRACT_DOC_KIND_LABEL[d.kind],
    facts,
    body: d.body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean),
    tables: [],
    notes: [
      d.companySignedAt
        ? `Signed in Centra. The employee signed on ${nice(d.employeeSignedAt)}${d.employeeSignedByLink ? " through a live signing link" : " while signed in"}; ${d.signatoryName} signed for the company on ${nice(d.companySignedAt)}.`
        : `Signed in Centra by ${d.employeeSignedName} on ${nice(d.signedOn || d.employeeSignedAt)}${d.employeeSignedByLink ? " through a live signing link" : " while signed in"}.`,
    ],
    signatures: sigs,
    footer: `${d.reference} · ${head.company.legalName || legal.name}`,
  });
}

async function fileDocument(env: Env, store: R2Bucket, d: DocRow, bytes: Uint8Array, fileName: string, type: string, by: string) {
  const docId = crypto.randomUUID();
  const key = `hr/${d.employeeId}/${docId}`;
  await store.put(key, bytes, { httpMetadata: { contentType: type }, customMetadata: { name: fileName, uploadedBy: by } });
  const now = savedAt();
  try {
    await db(env).insert(documents).values({
      id: docId,
      employeeId: d.employeeId,
      contractId: d.previousContractId,
      category: "contract",
      title: `${d.title} (${d.reference})`,
      tier: "hr_admin",
      expiresOn: null,
      fileName,
      contentType: type,
      size: bytes.length,
      sha256: await sha256Hex(bytes),
      objectKey: key,
      uploadedBy: by,
      uploadedAt: now,
      verifiedBy: by,
      verifiedAt: now,
      removedBy: null,
      removedAt: null,
    });
    await db(env).update(contractDocuments).set({ documentId: docId }).where(eq(contractDocuments.id, d.id));
  } catch (e) {
    await store.delete(key).catch(() => undefined);
    throw e;
  }
  return docId;
}

/** Signed: mark it so, then make the change it records. */
async function finish(env: Env, tree: Tree, d: DocRow, by: string) {
  await db(env).update(contractDocuments).set({ status: "signed", updatedAt: nowIso() }).where(eq(contractDocuments.id, d.id));
  const problems: string[] = [];
  try {
    await apply(env, tree, d, problems);
  } catch (e) {
    problems.push(e instanceof Error ? e.message : String(e));
  }
  const person = await personOf(env, d.employeeId);
  if (person.email) await notify(env, [person.email], { unitId: d.entityId, kind: "hr", recordId: d.id, title: `Signed: ${d.title}`, body: `${d.reference}. A copy is in your personnel file.`, link: "next/hr/me" }, by);
  await notify(
    env,
    [d.createdBy],
    { unitId: d.entityId, kind: "hr", recordId: d.id, title: `${d.reference} is signed`, body: problems.length ? `It is filed, but the record was not updated: ${problems.join(" ")} Update it by hand.` : "It is filed in the personnel file and the record is updated.", link: docLink(d.id) },
    by,
  );
}

async function apply(env: Env, tree: Tree, d: DocRow, problems: string[]) {
  const terms = parseTerms(d.terms);
  const now = nowIso();
  const by = d.createdBy;
  if (d.kind === "new" || d.kind === "renewal") {
    await overlapCheck(env, d.employeeId, terms.startsOn!, terms.endsOn);
    const contractId = crypto.randomUUID();
    await db(env).insert(contracts).values({
      id: contractId,
      employeeId: d.employeeId,
      type: terms.contractType!,
      reference: d.reference,
      startsOn: terms.startsOn!,
      endsOn: terms.endsOn,
      probationMonths: terms.probationMonths,
      probationConfirmedOn: null,
      probationConfirmedBy: null,
      renewal: "undecided",
      renewalNote: "",
      recommendation: null,
      recommendationNote: "",
      recommendedBy: null,
      recommendedAt: null,
      notes: `Signed in Centra, ${d.reference}.`,
      recordedBy: by,
      recordedAt: savedAt(),
      updatedAt: now,
    });
    await db(env).update(contractDocuments).set({ contractId }).where(eq(contractDocuments.id, d.id));
    if (d.documentId) await db(env).update(documents).set({ contractId }).where(eq(documents.id, d.documentId));
    if (d.kind === "renewal" && d.previousContractId) {
      await db(env).update(contracts).set({ renewal: "renew", renewalNote: `Renewed by ${d.reference}`, updatedAt: now }).where(eq(contracts.id, d.previousContractId));
    }
    // A contract from an accepted offer: the job and pay were recorded at hiring.
    const job = d.offerId ? null : await jobOf(env, d.employeeId);
    if (job && ((terms.jobTitle && terms.jobTitle !== job.jobTitle) || (terms.positionId && terms.positionId !== job.positionId))) {
      await recordJob(env, d, job, terms, terms.startsOn!);
    }
    if (terms.basic && !d.offerId) await recordBasic(env, d, terms, terms.startsOn!);
    if (d.kind === "new") {
      try {
        await autoOnboard(env, tree, by, d.employeeId);
      } catch {
        /* onboarding already under way */
      }
    }
  } else if (d.kind === "amendment" && !d.offerId) {
    const job = await jobOf(env, d.employeeId);
    if (job && (terms.jobTitle || terms.positionId || terms.workLocation)) await recordJob(env, d, job, terms, terms.effectiveFrom!);
    if (terms.basic || terms.grade) await recordBasic(env, d, terms, terms.effectiveFrom!);
  } else if (d.kind === "termination") {
    if (d.previousContractId) {
      const [c] = await db(env).select().from(contracts).where(eq(contracts.id, d.previousContractId)).limit(1);
      if (c) {
        const endsOn = !c.endsOn || c.endsOn > terms.lastDay! ? terms.lastDay! : c.endsOn;
        await db(env).update(contracts).set({ endsOn, renewal: "end", renewalNote: `${TERMINATION_REASON_LABEL[terms.reason!]}, ${d.reference}`, updatedAt: now }).where(eq(contracts.id, c.id));
      }
    }
    try {
      await startExit(env, tree, by, d.employeeId, { leavingOn: terms.lastDay!, reason: EXIT_FOR[terms.reason!], note: `${TERMINATION_REASON_LABEL[terms.reason!]}, ${d.reference}` });
    } catch (e) {
      problems.push(`The exit checklist did not start (${e instanceof Error ? e.message : e}).`);
    }
  }
}

async function recordJob(env: Env, d: DocRow, job: typeof employment.$inferSelect, terms: ContractTerms, from: string) {
  await db(env).insert(employment).values({
    id: crypto.randomUUID(),
    employeeId: d.employeeId,
    effectiveFrom: from,
    entityId: job.entityId,
    orgUnitId: job.orgUnitId,
    departmentCode: job.departmentCode,
    positionId: terms.positionId ?? job.positionId,
    jobTitle: terms.jobTitle || job.jobTitle,
    category: job.category,
    workLocation: terms.workLocation || job.workLocation,
    reason: `${CONTRACT_DOC_KIND_LABEL[d.kind]}, ${d.reference}`,
    recordedBy: d.createdBy,
    recordedAt: nowIso(),
  });
}

async function recordBasic(env: Env, d: DocRow, terms: ContractTerms, from: string) {
  const rows = await db(env).select().from(compensation).where(eq(compensation.employeeId, d.employeeId)).orderBy(desc(compensation.effectiveFrom), desc(compensation.recordedAt));
  const cur = payOn(rows, from);
  await db(env).insert(compensation).values({
    id: crypto.randomUUID(),
    employeeId: d.employeeId,
    effectiveFrom: from,
    grade: terms.grade || cur?.grade || "",
    basicPesewas: terms.basic ? toPesewas(terms.basic) : (cur?.basicPesewas ?? 0),
    allowances: cur ? JSON.stringify(stored(cur.allowances)) : "[]",
    currency: "GHS",
    frequency: "monthly",
    reason: `${CONTRACT_DOC_KIND_LABEL[d.kind]}, ${d.reference}`,
    payChangeId: null,
    recordedBy: d.createdBy,
    recordedAt: savedAt(),
  });
}

/** A copy signed on paper, uploaded in place of signing in Centra, with explicit date of signing. */
export async function paperDoc(env: Env, tree: Tree, email: string, id: string, input: { reason: string; name: string; signedOn?: string }, bytes: Uint8Array) {
  const store = bucket(env);
  const d = await docRow(env, id);
  await keeperFor(env, tree, email, d);
  if (d.status !== "signing" && d.status !== "draft") throw new InvoiceError("Only a draft or document out for signature can be completed with a signed upload", 409);
  const reason = input.reason.trim().slice(0, 300);
  if (!reason) throw new InvoiceError("Say why it was signed on paper");
  const signedOn = input.signedOn && /^\d{4}-\d{2}-\d{2}$/.test(input.signedOn) ? input.signedOn : isoToday();
  const { name, type } = checkUpload(input.name, bytes);
  const claimed = await db(env)
    .update(contractDocuments)
    .set({ paperReason: reason, signedOn, companySignedBy: email, updatedAt: nowIso() })
    .where(and(eq(contractDocuments.id, id), inArray(contractDocuments.status, ["draft", "signing"]), isNull(contractDocuments.companySignedAt)))
    .returning({ id: contractDocuments.id });
  if (!claimed.length) throw new InvoiceError("This document was signed a moment ago", 409);
  await fileDocument(env, store, d, bytes, name, type, email);
  await finish(env, tree, await docRow(env, id), email);
  return docOut(env, tree, email, await docRow(env, id));
}

/** Attach a PDF/document file (e.g. NDA, role contract, policy) to a draft or signing document. */
export async function uploadAttachment(env: Env, tree: Tree, email: string, id: string, fileName: string, bytes: Uint8Array) {
  const store = bucket(env);
  const d = await docRow(env, id);
  await keeperFor(env, tree, email, d);
  if (d.status !== "draft" && d.status !== "signing") throw new InvoiceError("Attachments can only be added while a document is in draft or out for signature", 409);
  const { name, type } = checkUpload(fileName, bytes);
  const key = `hr-attachments/${d.id}/${crypto.randomUUID()}`;
  await store.put(key, bytes, { httpMetadata: { contentType: type }, customMetadata: { name, uploadedBy: email } });
  const oldKey = d.attachmentKey;
  await db(env)
    .update(contractDocuments)
    .set({ attachmentKey: key, attachmentName: name, attachmentType: type, attachmentSize: bytes.length, updatedAt: nowIso() })
    .where(eq(contractDocuments.id, id));
  if (oldKey) await store.delete(oldKey).catch(() => undefined);
  return docOut(env, tree, email, await docRow(env, id));
}

/** Download an attached document (authenticated). */
export async function downloadAttachment(env: Env, tree: Tree, email: string, id: string) {
  const d = await docRow(env, id);
  const v = await viewerOf(env, tree, email, d);
  if (!mayOpen(v, d)) throw new InvoiceError("There is no such document", 404);
  if (!d.attachmentKey) throw new InvoiceError("No attachment on this document", 404);
  const obj = await bucket(env).get(d.attachmentKey);
  if (!obj) throw new InvoiceError("Attachment file not found", 404);
  return { bytes: await obj.arrayBuffer(), name: d.attachmentName, type: d.attachmentType || "application/octet-stream" };
}

/** Download an attached document via a public live signing token. */
export async function publicAttachment(env: Env, token: string) {
  const l = await linkFor(env, token);
  const d = await docRow(env, l.documentId);
  if (d.status !== "signing" || l.usedAt || l.expiresAt < new Date().toISOString()) throw new InvoiceError("This signing link is no longer active", 410);
  if (!d.attachmentKey) throw new InvoiceError("No attachment on this document", 404);
  const obj = await bucket(env).get(d.attachmentKey);
  if (!obj) throw new InvoiceError("Attachment file not found", 404);
  return { bytes: await obj.arrayBuffer(), name: d.attachmentName, type: d.attachmentType || "application/octet-stream" };
}

/** One-step upload of an already-signed contract, NDA, or agreement with its explicit date of signing. */
export async function uploadSignedDoc(
  env: Env,
  tree: Tree,
  email: string,
  employeeId: string,
  input: { kind: DocRow["kind"]; title: string; roleType?: string; signedOn: string; contractType?: ContractTerms["contractType"]; startsOn?: string | null; endsOn?: string | null; reason?: string; fileName: string },
  bytes: Uint8Array,
) {
  const store = bucket(env);
  const person = await personOf(env, employeeId);
  const job = await jobOf(env, employeeId);
  if (!job) throw new InvoiceError(`${person.name} has no job on their record yet`, 409);
  const access = await hrAccess(env, tree, email);
  if (person.emailNorm === normaliseEmail(email)) throw new InvoiceError("Someone else in HR must upload your own signed contract documents", 403);
  if (!keeps(access, job.entityId)) throw new InvoiceError("Signed documents are uploaded by HR officers and admins where the person works", 403);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.signedOn)) throw new InvoiceError("Provide the date of signing (YYYY-MM-DD)");
  const title = (input.title || "").trim() || CONTRACT_DOC_KIND_LABEL[input.kind];
  const { name, type } = checkUpload(input.fileName, bytes);
  const terms: ContractTerms = TermsSchema.parse({
    contractType: input.contractType ?? null,
    startsOn: input.startsOn || (input.kind === "new" ? input.signedOn : null),
    endsOn: input.endsOn || null,
    jobTitle: job.jobTitle,
    workLocation: job.workLocation,
  });
  const now = savedAt();
  const id = crypto.randomUUID();
  const row: DocRow = {
    id,
    reference: await nextReference(env, now),
    employeeId,
    entityId: job.entityId,
    kind: input.kind,
    templateId: null,
    roleType: (input.roleType || job.jobTitle || "").trim(),
    title,
    body: `Signed document uploaded by HR on ${now.slice(0, 10)}. Date of signing: ${input.signedOn}.`,
    terms: JSON.stringify(terms),
    fillableFields: "[]",
    filledValues: "{}",
    attachmentKey: null,
    attachmentName: "",
    attachmentType: "",
    attachmentSize: 0,
    previousContractId: null,
    contractId: null,
    status: "signed",
    flowId: null,
    lastDecision: "",
    signatoryOffice: "company_md",
    signatoryEmail: null,
    signatoryName: "",
    employeeSignedAt: `${input.signedOn}T00:00:00Z`,
    employeeSignedName: person.name,
    employeeSignature: "",
    employeeSignedByLink: 0,
    companySignedAt: `${input.signedOn}T00:00:00Z`,
    companySignedBy: email,
    companySignature: "",
    signedOn: input.signedOn,
    documentId: null,
    paperReason: (input.reason || "Already signed copy uploaded by HR").trim().slice(0, 300),
    cancelReason: "",
    createdBy: email,
    createdAt: now,
    updatedAt: nowIso(),
    offerId: null,
  };
  await db(env).insert(contractDocuments).values(row);
  await fileDocument(env, store, row, bytes, name, type, email);
  if (input.kind === "new" && terms.contractType && terms.startsOn) {
    await finish(env, tree, (await docRow(env, id)) as DocRow, email);
  }
  return docOut(env, tree, email, await docRow(env, id));
}

export async function cancelDoc(env: Env, tree: Tree, email: string, id: string, reason: string) {
  const d = await docRow(env, id);
  await keeperFor(env, tree, email, d);
  if (d.status !== "draft" && d.status !== "signing") throw new InvoiceError(d.status === "approval" ? "Withdraw it from approval first" : `This document is already ${d.status}`, 409);
  await db(env).update(contractDocuments).set({ status: "cancelled", cancelReason: reason, updatedAt: nowIso() }).where(eq(contractDocuments.id, id));
  await db(env).update(signingLinks).set({ usedAt: nowIso() }).where(and(eq(signingLinks.documentId, id), isNull(signingLinks.usedAt)));
  return docOut(env, tree, email, await docRow(env, id));
}

// ---- Signing through a link -------------------------------------------------------------------

async function linkFor(env: Env, token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new InvoiceError("This signing link is not valid", 404);
  const [l] = await db(env).select().from(signingLinks).where(eq(signingLinks.tokenHash, await sha256Hex(new TextEncoder().encode(token)))).limit(1);
  if (!l) throw new InvoiceError("This signing link is not valid", 404);
  return l;
}

async function publicView(env: Env, tree: Tree, l: typeof signingLinks.$inferSelect): Promise<PublicSigning> {
  const d = await docRow(env, l.documentId);
  const person = await personOf(env, d.employeeId);
  const expired = l.expiresAt < new Date().toISOString();
  const done = d.employeeSignedAt
    ? `Signed on ${nice(d.signedOn || d.employeeSignedAt)}. Thank you.`
    : d.status !== "signing"
      ? "This document no longer needs your signature."
      : l.usedAt
        ? "This link has been replaced or used. Ask HR for a fresh one."
        : expired
          ? "This link has expired. Ask HR to send a fresh one."
          : null;
  return {
    reference: d.reference,
    kind: d.kind,
    roleType: d.roleType || "",
    title: d.title,
    body: done ? "" : d.body,
    company: tree.legalUnit(d.entityId).name,
    employee: person.name,
    expiresAt: l.expiresAt,
    fillableFields: done ? [] : parseFillableFields(d.fillableFields),
    filledValues: parseFilledValues(d.filledValues),
    attachment: !done && d.attachmentKey ? { name: d.attachmentName, type: d.attachmentType, size: d.attachmentSize } : null,
    done,
  };
}

export async function linkView(env: Env, tree: Tree, token: string) {
  return publicView(env, tree, await linkFor(env, token));
}

export async function signByLink(env: Env, tree: Tree, token: string, input: SignIn) {
  const l = await linkFor(env, token);
  const view = await publicView(env, tree, l);
  if (view.done) throw new InvoiceError(view.done, 409);
  const signature = cleanSignature(input.signature);
  if (!signature) throw new InvoiceError("Draw your signature to sign");
  const d = await docRow(env, l.documentId);
  // Validate fillable fields BEFORE marking link used so the signer can fix missing fields!
  validateFilledValues(d, input.filledValues);
  const used = await db(env).update(signingLinks).set({ usedAt: nowIso() }).where(and(eq(signingLinks.tokenHash, l.tokenHash), isNull(signingLinks.usedAt))).returning({ h: signingLinks.tokenHash });
  if (!used.length) throw new InvoiceError("This link has just been used", 409);
  await employeeSigns(env, tree, d, input.name, signature, true, l.email, input.filledValues);
  const companyName = tree.byId.get(d.entityId)?.name ?? d.entityId;
  await dispatchIntegrationEvent(env, {
    entityId: d.entityId,
    event: "hr.contract_signed",
    title: `Contract ${d.reference} signed via link`,
    description: `**${input.name}** signed **${d.title}** (${d.reference}) through the public signing link.`,
    fields: [
      { name: "Reference", value: d.reference, inline: true },
      { name: "Signed by", value: input.name, inline: true },
      { name: "Company", value: companyName, inline: true },
    ],
    url: "/next/hr/contracts",
  });
  return publicView(env, tree, l);
}

// ---- The line manager's word on renewal -------------------------------------------------------

export async function recommendRenewal(env: Env, tree: Tree, email: string, contractId: string, input: RecommendIn) {
  const [c] = await db(env).select().from(contracts).where(eq(contracts.id, contractId)).limit(1);
  if (!c) throw new InvoiceError("There is no such contract", 404);
  const [p] = await db(env).select().from(employees).where(eq(employees.id, c.employeeId)).limit(1);
  if (!p) throw new InvoiceError("There is no such contract", 404);
  if (p.emailNorm === normaliseEmail(email)) throw new InvoiceError("Your line manager recommends on your own contract", 403);
  if (!(await managesEmployee(env, email, { id: p.id, emailNorm: p.emailNorm }))) throw new InvoiceError(`Only ${displayName(p)}'s manager recommends on renewal`, 403);
  if (!c.endsOn) throw new InvoiceError("This contract has no end date, so there is no renewal to recommend", 409);
  const set = { recommendation: input.recommendation, recommendationNote: input.note, recommendedBy: email, recommendedAt: nowIso(), updatedAt: nowIso() };
  await db(env).update(contracts).set(set).where(eq(contracts.id, contractId));
  const job = await jobOf(env, p.id);
  if (job) {
    await notify(env, await keepersFor(env, tree, job.entityId), { unitId: job.entityId, kind: "hr", recordId: contractId, title: `Renewal for ${displayName(p)}: ${input.recommendation === "renew" ? "renew" : "don't renew"}`, body: input.note || `Their contract ends on ${nice(c.endsOn)}.`, link: `next/hr/people/${p.id}` }, email);
  }
  return contractOut({ ...c, ...set });
}

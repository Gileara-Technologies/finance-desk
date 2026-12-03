// Centra HR, step 6: recruitment (docs/HR-FRAMEWORK.md, 0.17 step 6).
//
// A manager asks for a vacancy; it opens once the "Vacancy creation" chain approves it (the
// within-budget or outside-budget chain, by the `budgeted` fact). HR officers and the hiring
// manager add candidates and move them through the stages. HR drafts an offer, which goes through
// the "Offers" chain (the outside-band chain when the basic is outside the grade's band). Once the
// candidate accepts, HR hires them: the employee record, their starting pay from the offer, and
// onboarding all follow, and the vacancy counts one more filled.
import type { Application, EmployeeRecord, Offer, Vacancy, VacancyList, VacancySummary } from "@finance-desk/contracts";
import { STAGE_LABEL } from "@finance-desk/contracts";
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import { and, desc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { z } from "zod";
import { applicationEvents, applications, candidates, compensation, contractDocuments, interviewScores, offers, positions, vacancies } from "../db/hr";
import type { Env } from "../env";
import { nowIso, savedAt } from "../http";
import { moduleAtLeast } from "../modules";
import { notify } from "../notify";
import { fromPesewas, toPesewas } from "../receipts";
import type { Tree } from "../units";
import { onFlow, startFlow } from "./flow";
import { namesOf } from "./leave";
import { autoOnboard } from "./lifecycle";
import { allowancesIn, bandFor, cedis, figures, stored, sum } from "./pay";
import { draftFromOffer } from "./contractdocs";
import { addEmployee, changeEmployment, hrAccess, keeps } from "./people";

type NewVacancyIn = z.output<typeof import("@finance-desk/contracts").NewVacancy>;
type StatusIn = z.output<typeof import("@finance-desk/contracts").VacancyStatusChange>;
type ApplyIn = z.output<typeof import("@finance-desk/contracts").NewApplication>;
type MoveIn = z.output<typeof import("@finance-desk/contracts").MoveApplication>;
type OfferIn = z.output<typeof import("@finance-desk/contracts").NewOffer>;
type RespondIn = z.output<typeof import("@finance-desk/contracts").OfferResponse>;
type HireIn = z.output<typeof import("@finance-desk/contracts").Hire>;
export type VacancyRow = typeof vacancies.$inferSelect;
type AppRow = typeof applications.$inferSelect;
type OfferRow = typeof offers.$inferSelect;

const db = (env: Env) => drizzle(env.DB);
const LINK = (id: string) => `next/hr/recruitment/${id}`;
const same = (a: string | null | undefined, b: string) => Boolean(a) && normaliseEmail(a!) === normaliseEmail(b);

interface Viewer {
  email: string;
  access: Map<string, string>;
}
export const viewer = async (env: Env, tree: Tree, email: string): Promise<Viewer> => ({ email, access: await hrAccess(env, tree, email) });
export const keepsVacancy = (v: Viewer, row: VacancyRow) => keeps(v.access, row.entityId);
export const runsPipeline = (v: Viewer, row: VacancyRow) => keepsVacancy(v, row) || same(row.hiringManager, v.email);
/** The advert shows: published, the role open, and not past its closing date. */
export const advertLive = (r: VacancyRow, today = isoToday()) => r.advertStatus === "published" && r.status === "open" && (!r.closesOn || r.closesOn >= today);
/** It also shows on the company's careers page once any inside-first period is over. */
export const onCareersPage = (r: VacancyRow, today = isoToday()) => advertLive(r, today) && (!r.internalUntil || r.internalUntil <= today);
const seesVacancy = (v: Viewer, row: VacancyRow) => runsPipeline(v, row) || same(row.requestedBy, v.email);

export async function vacancyRow(env: Env, id: string) {
  const [row] = await db(env).select().from(vacancies).where(eq(vacancies.id, id)).limit(1);
  if (!row) throw new InvoiceError("There is no such vacancy", 404);
  return row;
}

async function summaries(env: Env, tree: Tree, rows: VacancyRow[]): Promise<VacancySummary[]> {
  const apps = rows.length ? await db(env).select({ vacancyId: applications.vacancyId, stage: applications.stage }).from(applications).where(inArray(applications.vacancyId, rows.map((r) => r.id))) : [];
  const names = await namesOf(env, rows.map((r) => r.hiringManager));
  return rows.map((r) => {
    const mine = apps.filter((a) => a.vacancyId === r.id);
    const stages: Record<string, number> = {};
    for (const a of mine) stages[a.stage] = (stages[a.stage] ?? 0) + 1;
    return {
      id: r.id,
      entityId: r.entityId,
      entityName: tree.byId.get(r.entityId)?.name ?? r.entityId,
      departmentCode: r.departmentCode,
      jobTitle: r.jobTitle,
      category: r.category,
      grade: r.grade,
      headcount: r.headcount,
      filled: r.filled,
      budgeted: Boolean(r.budgeted),
      status: r.status,
      hiringManager: r.hiringManager,
      hiringManagerName: names.get(normaliseEmail(r.hiringManager)) || r.hiringManager,
      closesOn: r.closesOn,
      positionId: r.positionId,
      internalFirst: Boolean(r.internalFirst),
      advertStatus: r.advertStatus,
      advertLive: advertLive(r),
      applications: mine.length,
      stages,
      requestedBy: r.requestedBy,
      createdAt: r.createdAt,
    };
  });
}

/** Vacancies this person may see, and where they may ask for one. */
export async function listVacancies(env: Env, tree: Tree, email: string): Promise<VacancyList> {
  const v = await viewer(env, tree, email);
  const rows = (await db(env).select().from(vacancies).orderBy(desc(vacancies.createdAt)).limit(500)).filter((r) => seesVacancy(v, r));
  const canAsk = [...tree.byId.values()].filter((u) => moduleAtLeast("hr", v.access.get(u.id), "manager")).map((u) => ({ id: u.id, name: u.name }));
  const companies = new Map<string, string>();
  for (const u of tree.byId.values()) {
    if (!moduleAtLeast("hr", v.access.get(u.id), "officer")) continue;
    const legal = tree.legalUnit(u.id);
    companies.set(legal.id, legal.name);
  }
  const careersPages = [...companies].map(([companyId, company]) => ({ companyId, company })).sort((a, b) => a.company.localeCompare(b.company));
  return { vacancies: await summaries(env, tree, rows), canAsk, careersPages };
}

function offerOut(o: OfferRow): Offer {
  const f = figures(o.grade, o.basicPesewas, stored(o.allowances));
  return { id: o.id, ...f, startsOn: o.startsOn, outsideBand: Boolean(o.outsideBand), status: o.status, flowId: o.flowId, note: o.note, requestedBy: o.requestedBy, createdAt: o.createdAt, respondedAt: o.respondedAt };
}

async function applicationsOut(env: Env, v: Viewer, vac: VacancyRow, rows: AppRow[]): Promise<Application[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id).slice(0, 90);
  const docIds = rows.map((r) => r.contractDocId).filter((x): x is string => Boolean(x)).slice(0, 90);
  const [people, events, offerRows, panel, docs] = await Promise.all([
    db(env).select().from(candidates).where(inArray(candidates.id, rows.map((r) => r.candidateId).slice(0, 90))),
    db(env).select().from(applicationEvents).where(inArray(applicationEvents.applicationId, ids)).orderBy(applicationEvents.at),
    db(env).select().from(offers).where(inArray(offers.applicationId, ids)).orderBy(desc(offers.createdAt)),
    db(env).select().from(interviewScores).where(inArray(interviewScores.applicationId, ids)).orderBy(interviewScores.namedAt),
    docIds.length ? db(env).select({ id: contractDocuments.id, reference: contractDocuments.reference, status: contractDocuments.status }).from(contractDocuments).where(inArray(contractDocuments.id, docIds)) : Promise.resolve([]),
  ]);
  const panelNames = await namesOf(env, panel.map((p) => p.interviewer));
  const keep = keepsVacancy(v, vac);
  const run = runsPipeline(v, vac);
  return rows.map((r) => {
    const c = people.find((p) => p.id === r.candidateId)!;
    const os = offerRows.filter((o) => o.applicationId === r.id);
    const live = os.find((o) => o.status === "pending" || o.status === "approved" || o.status === "accepted");
    const closed = r.stage === "hired" || r.stage === "rejected" || r.stage === "withdrawn";
    return {
      id: r.id,
      candidateId: c.id,
      name: `${c.firstName} ${c.lastName}`,
      email: c.email,
      phone: c.phone,
      source: c.source,
      stage: r.stage,
      rating: r.rating,
      employeeId: r.employeeId,
      events: events.filter((e) => e.applicationId === r.id).map((e) => ({ stage: e.stage as Application["stage"], note: e.note, by: e.byEmail, at: e.at })),
      offers: os.map(offerOut),
      updatedAt: r.updatedAt,
      channel: r.channel,
      note: r.note,
      internalEmployeeId: c.employeeId,
      cv: r.cvKey ? { name: r.cvName, size: r.cvSize } : null,
      consentAt: r.consentAt,
      panel: panel
        .filter((p) => p.applicationId === r.id)
        .map((p) => ({ id: p.id, interviewer: p.interviewer, name: panelNames.get(p.interviewerNorm) || p.interviewer, interviewOn: p.interviewOn, score: p.score, recommendation: p.recommendation, notes: p.notes, submittedAt: p.submittedAt })),
      contractDoc: docs.find((d) => d.id === r.contractDocId) ?? null,
      can: {
        move: run && !closed,
        offer: keep && vac.status === "open" && !closed && !live,
        respond: keep && live?.status === "approved",
        hire: keep && live?.status === "accepted" && r.stage !== "hired",
        panel: keep && !closed,
      },
    };
  });
}

export async function vacancyView(env: Env, tree: Tree, email: string, id: string): Promise<Vacancy> {
  const row = await vacancyRow(env, id);
  const v = await viewer(env, tree, email);
  if (!seesVacancy(v, row)) throw new InvoiceError("There is no such vacancy", 404);
  const [summary] = await summaries(env, tree, [row]);
  const apps = await db(env).select().from(applications).where(eq(applications.vacancyId, id)).orderBy(desc(applications.updatedAt));
  return {
    ...summary,
    description: row.description,
    reason: row.reason,
    salaryMin: row.salaryMinPesewas === null ? null : fromPesewas(row.salaryMinPesewas),
    salaryMax: row.salaryMaxPesewas === null ? null : fromPesewas(row.salaryMaxPesewas),
    flowId: row.flowId,
    requirements: row.requirements,
    advert: {
      summary: row.advertSummary,
      duties: row.advertDuties,
      requirements: row.advertRequirements,
      howToApply: row.advertHowToApply,
      location: row.advertLocation,
      internalUntil: row.internalUntil,
      publishedAt: row.publishedAt,
      publishedBy: row.publishedBy,
      downNote: row.advertDownNote,
    },
    careersPath: `/careers/${tree.legalUnit(row.entityId).id}`,
    pipeline: await applicationsOut(env, v, row, apps),
    can: {
      edit: keepsVacancy(v, row),
      addCandidates: runsPipeline(v, row) && row.status === "open",
      status: keepsVacancy(v, row) && !["pending", "filled", "declined", "cancelled"].includes(row.status),
      advert: keepsVacancy(v, row) && (row.status === "open" || row.status === "on_hold"),
    },
  };
}

/** Ask for a vacancy. It opens once its chain approves it. */
export async function askVacancy(env: Env, tree: Tree, email: string, input: NewVacancyIn) {
  const v = await viewer(env, tree, email);
  if (!tree.byId.has(input.entityId)) throw new InvoiceError("Choose the company or unit");
  if (!moduleAtLeast("hr", v.access.get(input.entityId), "manager")) throw new InvoiceError("Asking for a vacancy needs a manager, HR officer or HR admin role where the role will be", 403);
  let position: typeof positions.$inferSelect | undefined;
  if (input.positionId) {
    [position] = await db(env).select().from(positions).where(eq(positions.id, input.positionId)).limit(1);
    if (!position || !position.active) throw new InvoiceError("That position is not open");
    if (position.entityId !== input.entityId) throw new InvoiceError(`${position.title} is a position of another company or unit`);
  }
  const now = nowIso();
  const row: VacancyRow = {
    id: crypto.randomUUID(),
    entityId: input.entityId,
    departmentCode: input.departmentCode,
    jobTitle: input.jobTitle,
    category: input.category,
    grade: input.grade,
    headcount: input.headcount,
    budgeted: input.budgeted ? 1 : 0,
    salaryMinPesewas: input.salaryMin ? toPesewas(input.salaryMin) : null,
    salaryMaxPesewas: input.salaryMax ? toPesewas(input.salaryMax) : null,
    description: input.description,
    reason: input.reason,
    hiringManager: input.hiringManager || email,
    closesOn: input.closesOn,
    status: "pending",
    filled: 0,
    flowId: null,
    requestedBy: email,
    createdAt: savedAt(),
    updatedAt: now,
    positionId: position?.id ?? null,
    requirements: input.requirements,
    internalFirst: input.internalFirst ? 1 : 0,
    advertStatus: "none",
    advertSummary: "",
    advertDuties: "",
    advertRequirements: "",
    advertHowToApply: "",
    advertLocation: "",
    internalUntil: null,
    publishedAt: null,
    publishedBy: null,
    advertDownNote: "",
  };
  await db(env).insert(vacancies).values(row);
  const range = row.salaryMinPesewas !== null || row.salaryMaxPesewas !== null ? `${row.salaryMinPesewas !== null ? cedis(row.salaryMinPesewas) : "?"} to ${row.salaryMaxPesewas !== null ? cedis(row.salaryMaxPesewas) : "?"}` : "Not given";
  const details = [
    { label: "Role", value: `${input.jobTitle}${input.headcount > 1 ? ` × ${input.headcount}` : ""}` },
    { label: "Where", value: tree.byId.get(input.entityId)?.name ?? input.entityId },
    { label: "Position", value: position ? `${position.title} (existing)` : "A new position, made when this is approved" },
    { label: "Grade", value: input.grade || "Not given" },
    { label: "Salary range a month", value: range },
    { label: "Budget", value: input.budgeted ? "Within the budget" : "Outside the budget" },
    { label: "Why", value: input.reason },
    ...(input.requirements ? [{ label: "Requirements", value: input.requirements }] : []),
    { label: "Advertise", value: input.internalFirst ? "Inside the group first, then on the careers page" : "Inside the group and on the careers page" },
  ];
  const names = await namesOf(env, [email]);
  let flow;
  try {
    flow = await startFlow(env, tree, { kind: "vacancy", recordId: row.id, entityId: row.entityId, employeeId: null, subject: null, requester: email, requesterName: names.get(normaliseEmail(email)) || email, title: `Vacancy: ${input.jobTitle}`, details, facts: { budgeted: input.budgeted } });
  } catch (e) {
    await db(env).delete(vacancies).where(eq(vacancies.id, row.id));
    throw e;
  }
  await db(env).update(vacancies).set({ flowId: flow.id }).where(eq(vacancies.id, row.id));
  return { id: row.id, row };
}

onFlow("vacancy", {
  async approved(env, _tree, flow, by) {
    const [row] = await db(env).update(vacancies).set({ status: "open", updatedAt: nowIso() }).where(and(eq(vacancies.id, flow.recordId), eq(vacancies.status, "pending"))).returning();
    if (!row) return;
    // A request for a new role makes its position, so the person hired can be placed in it.
    if (!row.positionId) {
      const positionId = crypto.randomUUID();
      const now = nowIso();
      await db(env).insert(positions).values({ id: positionId, entityId: row.entityId, title: row.jobTitle, grade: row.grade, departmentCode: row.departmentCode, orgUnitId: null, reportsTo: null, description: row.description, active: 1, createdBy: row.requestedBy, createdAt: now, updatedAt: now });
      await db(env).update(vacancies).set({ positionId }).where(eq(vacancies.id, row.id));
    }
    await notify(env, [row.requestedBy, row.hiringManager], { unitId: row.entityId, kind: "hr", recordId: row.id, title: `Vacancy open: ${row.jobTitle}`, body: "Approved. HR writes and publishes the advert; candidates can be added now.", link: LINK(row.id) }, by);
  },
  async closed(env, _tree, flow, status) {
    await db(env).update(vacancies).set({ status: status === "declined" ? "declined" : "cancelled", updatedAt: nowIso() }).where(and(eq(vacancies.id, flow.recordId), eq(vacancies.status, "pending")));
  },
  link: (flow) => `/hr/recruitment/${flow.recordId}`,
});

export async function setVacancyStatus(env: Env, tree: Tree, email: string, id: string, input: StatusIn) {
  const row = await vacancyRow(env, id);
  const v = await viewer(env, tree, email);
  if (!keepsVacancy(v, row)) throw new InvoiceError("Changing a vacancy needs the HR officer or HR admin role where it is", 403);
  if (["pending", "filled", "declined", "cancelled"].includes(row.status)) throw new InvoiceError(`This vacancy is ${row.status}`, 409);
  const down = input.status === "cancelled" && row.advertStatus === "published" ? { advertStatus: "down" as const, advertDownNote: "The vacancy was cancelled" } : {};
  await db(env).update(vacancies).set({ status: input.status, updatedAt: nowIso(), ...down }).where(eq(vacancies.id, id));
  return row;
}

export async function event(env: Env, applicationId: string, stage: string, note: string, by: string) {
  await db(env).insert(applicationEvents).values({ id: crypto.randomUUID(), applicationId, stage, note, byEmail: by, at: savedAt() });
}

/** Add a candidate's application. A candidate already known by email is reused. */
export async function addApplication(env: Env, tree: Tree, email: string, vacancyId: string, input: ApplyIn) {
  const vac = await vacancyRow(env, vacancyId);
  const v = await viewer(env, tree, email);
  if (!runsPipeline(v, vac)) throw new InvoiceError("Adding candidates needs the HR officer role or to be the hiring manager", 403);
  if (vac.status !== "open") throw new InvoiceError("Candidates are added once the vacancy is open", 409);
  let candidateId = "";
  if (input.email) {
    const [known] = await db(env).select({ id: candidates.id }).from(candidates).where(eq(candidates.email, input.email.toLowerCase())).limit(1);
    if (known) candidateId = known.id;
  }
  if (!candidateId) {
    candidateId = crypto.randomUUID();
    await db(env).insert(candidates).values({ id: candidateId, firstName: input.firstName, lastName: input.lastName, email: input.email.toLowerCase(), phone: input.phone, source: input.source, createdBy: email, createdAt: nowIso() });
  }
  const [dupe] = await db(env).select({ id: applications.id }).from(applications).where(and(eq(applications.vacancyId, vacancyId), eq(applications.candidateId, candidateId))).limit(1);
  if (dupe) throw new InvoiceError(`${input.firstName} ${input.lastName} has already applied for this vacancy`, 409);
  const now = savedAt();
  const id = crypto.randomUUID();
  await db(env).insert(applications).values({ id, vacancyId, candidateId, stage: "applied", rating: null, employeeId: null, createdBy: email, createdAt: now, updatedAt: now, channel: "added", note: input.note });
  await event(env, id, "applied", input.note, email);
  return { vac, application: await applicationView(env, tree, email, id), name: `${input.firstName} ${input.lastName}` };
}

export async function appRow(env: Env, id: string) {
  const [row] = await db(env).select().from(applications).where(eq(applications.id, id)).limit(1);
  if (!row) throw new InvoiceError("There is no such application", 404);
  return row;
}

export async function applicationView(env: Env, tree: Tree, email: string, id: string) {
  const row = await appRow(env, id);
  const vac = await vacancyRow(env, row.vacancyId);
  const v = await viewer(env, tree, email);
  return (await applicationsOut(env, v, vac, [row]))[0];
}

export async function moveApplication(env: Env, tree: Tree, email: string, id: string, input: MoveIn) {
  const row = await appRow(env, id);
  const vac = await vacancyRow(env, row.vacancyId);
  const v = await viewer(env, tree, email);
  if (!runsPipeline(v, vac)) throw new InvoiceError("Moving candidates needs the HR officer role or to be the hiring manager", 403);
  if (row.stage === "hired" || row.stage === "rejected" || row.stage === "withdrawn") throw new InvoiceError(`This application is closed (${STAGE_LABEL[row.stage].toLowerCase()})`, 409);
  const [live] = await db(env).select({ id: offers.id }).from(offers).where(and(eq(offers.applicationId, id), inArray(offers.status, ["pending", "approved", "accepted"]))).limit(1);
  if (live && input.stage !== "rejected" && input.stage !== "withdrawn") throw new InvoiceError("This candidate has an offer; answer it or withdraw it first", 409);
  await db(env).update(applications).set({ stage: input.stage, rating: input.rating ?? row.rating, updatedAt: savedAt() }).where(eq(applications.id, id));
  await event(env, id, input.stage, input.note, email);
  return { vac, application: await applicationView(env, tree, email, id) };
}

/** Draft an offer. It goes through the offer chain; outside the band, through the stricter one. */
export async function makeOffer(env: Env, tree: Tree, email: string, applicationId: string, input: OfferIn) {
  const row = await appRow(env, applicationId);
  const vac = await vacancyRow(env, row.vacancyId);
  const v = await viewer(env, tree, email);
  if (!keepsVacancy(v, vac)) throw new InvoiceError("Offers are drafted by HR officers where the vacancy is", 403);
  if (vac.status !== "open") throw new InvoiceError("Offers are made on open vacancies", 409);
  if (row.stage === "hired" || row.stage === "rejected" || row.stage === "withdrawn") throw new InvoiceError("This application is closed", 409);
  const [live] = await db(env).select({ id: offers.id }).from(offers).where(and(eq(offers.applicationId, applicationId), inArray(offers.status, ["pending", "approved", "accepted"]))).limit(1);
  if (live) throw new InvoiceError("This candidate already has an offer", 409);
  const [c] = await db(env).select().from(candidates).where(eq(candidates.id, row.candidateId)).limit(1);
  const name = `${c.firstName} ${c.lastName}`;
  const allowances = allowancesIn(input.allowances);
  const basic = toPesewas(input.basic);
  const band = await bandFor(env, tree, vac.entityId, input.grade || vac.grade);
  const outside = Boolean(band && (basic < band.minPesewas || basic > band.maxPesewas));
  const o: OfferRow = { id: crypto.randomUUID(), applicationId, grade: input.grade || vac.grade, basicPesewas: basic, allowances: JSON.stringify(allowances), startsOn: input.startsOn, outsideBand: outside ? 1 : 0, status: "pending", flowId: null, note: input.note, requestedBy: email, createdAt: savedAt(), respondedAt: null };
  await db(env).insert(offers).values(o);
  const details = [
    { label: "Candidate", value: name },
    { label: "Role", value: `${vac.jobTitle}, ${tree.byId.get(vac.entityId)?.name ?? vac.entityId}` },
    { label: "Starts on", value: input.startsOn },
    { label: "Grade", value: o.grade || "Not given" },
    { label: "Basic a month", value: cedis(basic) },
    { label: "Allowances a month", value: allowances.length ? allowances.map((a) => `${a.name} ${cedis(a.pesewas)}`).join(", ") : "None" },
    { label: "Gross a month", value: cedis(basic + sum(allowances)) },
    ...(band ? [{ label: `Band for ${band.grade}`, value: `${cedis(band.minPesewas)} to ${cedis(band.maxPesewas)}${outside ? " · this basic is outside it" : ""}` }] : []),
    ...(input.note ? [{ label: "Note", value: input.note }] : []),
  ];
  const names = await namesOf(env, [email]);
  let flow;
  try {
    flow = await startFlow(env, tree, { kind: "offer", recordId: o.id, entityId: vac.entityId, employeeId: null, subject: null, requester: email, requesterName: names.get(normaliseEmail(email)) || email, title: `Offer to ${name}`, details, facts: { flags: outside ? ["outside_band"] : [] } });
  } catch (e) {
    await db(env).delete(offers).where(eq(offers.id, o.id));
    throw e;
  }
  await db(env).update(offers).set({ flowId: flow.id }).where(eq(offers.id, o.id));
  if (row.stage !== "offer") {
    await db(env).update(applications).set({ stage: "offer", updatedAt: savedAt() }).where(eq(applications.id, applicationId));
    await event(env, applicationId, "offer", `Offer drafted: ${cedis(basic + sum(allowances))} a month from ${input.startsOn}`, email);
  }
  return { vac, name, offer: offerOut({ ...o, flowId: flow.id, status: flow.status === "approved" ? "approved" : "pending" }) };
}

async function offerContext(env: Env, offerId: string) {
  const [o] = await db(env).select().from(offers).where(eq(offers.id, offerId)).limit(1);
  if (!o) return null;
  const app = await appRow(env, o.applicationId);
  return { o, app, vac: await vacancyRow(env, app.vacancyId) };
}

onFlow("offer", {
  async approved(env, _tree, flow, by) {
    const ctx = await offerContext(env, flow.recordId);
    if (!ctx || ctx.o.status !== "pending") return;
    await db(env).update(offers).set({ status: "approved" }).where(eq(offers.id, ctx.o.id));
    await notify(env, [ctx.o.requestedBy, ctx.vac.hiringManager], { unitId: ctx.vac.entityId, kind: "hr", recordId: ctx.o.id, title: `${flow.title} approved`, body: "Send it to the candidate and record their answer.", link: LINK(ctx.vac.id) }, by);
  },
  async closed(env, _tree, flow, status) {
    const ctx = await offerContext(env, flow.recordId);
    if (!ctx || ctx.o.status !== "pending") return;
    await db(env).update(offers).set({ status }).where(eq(offers.id, ctx.o.id));
    await event(env, ctx.app.id, "offer", status === "declined" ? `Offer not approved: ${flow.decisionNote}` : "Offer withdrawn", flow.requestedBy);
  },
  link: () => null,
});

/** Record the candidate's answer to an approved offer. */
export async function respondOffer(env: Env, tree: Tree, email: string, offerId: string, input: RespondIn) {
  const ctx = await offerContext(env, offerId);
  if (!ctx) throw new InvoiceError("There is no such offer", 404);
  const v = await viewer(env, tree, email);
  if (!keepsVacancy(v, ctx.vac)) throw new InvoiceError("Answers to offers are recorded by HR officers where the vacancy is", 403);
  if (ctx.o.status !== "approved") throw new InvoiceError(ctx.o.status === "pending" ? "The offer is still waiting for approval" : `The offer is ${ctx.o.status}`, 409);
  const at = nowIso();
  await db(env).update(offers).set({ status: input.answer, respondedAt: at }).where(eq(offers.id, offerId));
  await event(env, ctx.app.id, "offer", `${input.answer === "accepted" ? "Accepted the offer" : "Turned the offer down"}${input.note ? `: ${input.note}` : ""}`, email);
  return { vac: ctx.vac, offer: offerOut({ ...ctx.o, status: input.answer, respondedAt: at }) };
}

/**
 * Hire a candidate who accepted: their employee record (or, for an employee moving into the role,
 * the change to their job), their pay from the offer, and the contract the offer drafts, sent to
 * them to sign. Signing the new contract starts onboarding. If the contract can't be drafted (no
 * template, nobody to sign for the company), onboarding starts now and HR drafts it by hand.
 */
export async function hire(env: Env, tree: Tree, email: string, applicationId: string, input: HireIn): Promise<{ record: EmployeeRecord; vac: VacancyRow; contract: string | null; problem: string | null }> {
  const app = await appRow(env, applicationId);
  const vac = await vacancyRow(env, app.vacancyId);
  const v = await viewer(env, tree, email);
  if (!keepsVacancy(v, vac)) throw new InvoiceError("Hiring needs the HR officer or HR admin role where the vacancy is", 403);
  if (app.stage === "hired") throw new InvoiceError(`Already hired as ${app.employeeId}`, 409);
  const [o] = await db(env).select().from(offers).where(and(eq(offers.applicationId, applicationId), eq(offers.status, "accepted"))).limit(1);
  if (!o) throw new InvoiceError("The candidate has not accepted an offer yet", 409);
  const [c] = await db(env).select().from(candidates).where(eq(candidates.id, app.candidateId)).limit(1);
  const internal = c.employeeId;
  const job = { entityId: vac.entityId, orgUnitId: null, departmentCode: vac.departmentCode, positionId: vac.positionId, jobTitle: vac.jobTitle, category: vac.category as never, workLocation: input.workLocation };
  const record = internal
    ? await changeEmployment(env, tree, email, internal, { effectiveFrom: o.startsOn, reason: `Appointed as ${vac.jobTitle} through the vacancy`, ...job })
    : await addEmployee(env, tree, email, { firstName: c.firstName, lastName: c.lastName, otherNames: "", preferredName: "", email: input.email || c.email, workPhone: c.phone.slice(0, 30), joinedOn: o.startsOn, formerIds: [], ...job });
  const filled = vac.filled + 1;
  const full = filled >= vac.headcount;
  await db(env).batch([
    db(env).insert(compensation).values({ id: crypto.randomUUID(), employeeId: record.id, effectiveFrom: o.startsOn, grade: o.grade, basicPesewas: o.basicPesewas, allowances: o.allowances, currency: "GHS", frequency: "monthly", reason: internal ? "Pay in the new role, from the approved offer" : "Starting pay, from the approved offer", payChangeId: null, recordedBy: email, recordedAt: savedAt() }),
    db(env).update(applications).set({ stage: "hired", employeeId: record.id, updatedAt: savedAt() }).where(eq(applications.id, applicationId)),
    db(env).update(vacancies).set({ filled, status: full ? "filled" : vac.status, updatedAt: nowIso(), ...(full && vac.advertStatus === "published" ? { advertStatus: "down" as const, advertDownNote: "The role is filled" } : {}) }).where(eq(vacancies.id, vac.id)),
  ]);
  await event(env, applicationId, "hired", internal ? `Moving into the role from ${o.startsOn}` : `Hired as ${record.id}`, email);
  let contract: string | null = null;
  let problem: string | null = null;
  try {
    const { doc: d, unfilled } = await draftFromOffer(env, tree, email, {
      employeeId: record.id,
      entityId: vac.entityId,
      offerId: o.id,
      internal: Boolean(internal),
      startsOn: o.startsOn,
      contractType: input.contractType,
      endsOn: input.endsOn,
      probationMonths: input.probationMonths,
      jobTitle: vac.jobTitle,
      positionId: vac.positionId,
      grade: o.grade,
      basicPesewas: o.basicPesewas,
      workLocation: input.workLocation,
    });
    contract = d.reference;
    await db(env).update(applications).set({ contractDocId: d.id }).where(eq(applications.id, applicationId));
    if (unfilled.length) {
      await event(env, applicationId, "hired", `${d.reference} drafted. Fill in ${unfilled.join(", ").toLowerCase()}, then send it to sign; it needs no further approval.`, email);
      await notify(env, [email], { unitId: vac.entityId, kind: "hr", recordId: d.id, title: `${d.reference}: finish the contract`, body: `Fill in ${unfilled.join(", ").toLowerCase()}, then send it to ${record.name} to sign.`, link: `next/hr/documents/${d.id}` });
    } else {
      await event(env, applicationId, "hired", `${d.reference} sent to ${internal ? "them" : "the new hire"} to sign`, email);
    }
  } catch (e) {
    problem = e instanceof Error ? e.message : String(e);
    await event(env, applicationId, "hired", `The contract was not drafted: ${problem}`, email);
    if (!internal) await autoOnboard(env, tree, email, record.id);
  }
  await notify(env, [vac.hiringManager], { unitId: vac.entityId, kind: "hr", recordId: record.id, title: internal ? `${record.name} is moving into ${vac.jobTitle}` : `${record.name} is joining`, body: `Starts on ${o.startsOn} as ${vac.jobTitle}.`, link: `next/hr/people/${record.id}` }, email);
  return { record, vac, contract, problem };
}

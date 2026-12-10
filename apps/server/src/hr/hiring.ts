// Centra HR 0.17, step 3: from an approved role to applications (docs/HR-0.17-PLAN.md, section C).
//
// HR writes the advert and publishes it. Everyone in Centra sees it under Open roles and can apply
// with a note and a CV; their line manager is told. Once any inside-first period is over it also
// shows on the company's public careers page (/careers/<company>), where anyone can apply without
// signing in. Every application lands in the vacancy's pipeline, marked internal or careers page.
// HR names an interview panel; each interviewer records a score and notes.
import {
  CareersApplication,
  CV_EXTENSIONS,
  CV_MAX_BYTES,
  STAGE_LABEL,
  type CareersPage,
  type CareersRole,
  type Interview,
  type MyApplication,
  type OpenRole,
  type OpenRoles,
} from "@finance-desk/contracts";
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import { and, desc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { z } from "zod";
import { checkUpload, cleanFileName, fileDownload } from "../attachments";
import { applicationEvents, applications, candidates, employees, interviewScores, offers, users, vacancies } from "../db/hr";
import type { Env } from "../env";
import { nowIso, savedAt } from "../http";
import { appUrl, layout, sendMail } from "../mail";
import { notify } from "../notify";
import type { Tree } from "../units";
import { keepersFor } from "./changes";
import { bucket } from "./files";
import { namesOf } from "./leave";
import { lineManagerOf, routeOf } from "./lines";
import { displayName } from "./people";
import { advertLive, appRow, applicationView, event, keepsVacancy, onCareersPage, runsPipeline, vacancyRow, viewer, type VacancyRow } from "./recruit";

type AdvertIn = z.output<typeof import("@finance-desk/contracts").AdvertInput>;
type PanelIn = z.output<typeof import("@finance-desk/contracts").PanelInput>;
type ScoreIn = z.output<typeof import("@finance-desk/contracts").ScoreInput>;
type AppRow = typeof applications.$inferSelect;

const db = (env: Env) => drizzle(env.DB);
const LINK = (id: string) => `next/hr/recruitment/${id}`;
const closed = (stage: string) => stage === "hired" || stage === "rejected" || stage === "withdrawn";
const unitName = (tree: Tree, id: string) => tree.byId.get(id)?.name ?? id;
const companyOf = (tree: Tree, entityId: string) => tree.legalUnit(entityId);

// ---- The advert -------------------------------------------------------------------------------

/** Save the advert, and publish it if asked. Publishing needs the role open. */
export async function saveAdvert(env: Env, tree: Tree, email: string, id: string, input: AdvertIn) {
  const row = await vacancyRow(env, id);
  const v = await viewer(env, tree, email);
  if (!keepsVacancy(v, row)) throw new InvoiceError("Adverts are written by HR officers where the role is", 403);
  if (row.status !== "open" && row.status !== "on_hold") throw new InvoiceError(row.status === "pending" ? "The role is still waiting for approval" : `The role is ${row.status}`, 409);
  if (input.publish && row.status !== "open") throw new InvoiceError("The role is on hold. Open it again to publish the advert.", 409);
  const today = isoToday();
  if (row.internalFirst && input.publish && !input.internalUntil && !row.publishedAt) throw new InvoiceError("This role is to be advertised inside the group first. Give the day it opens to the careers page.");
  if (input.internalUntil && row.closesOn && input.internalUntil > row.closesOn) throw new InvoiceError("Applications close before the role would reach the careers page");
  if (input.publish && row.closesOn && row.closesOn < today) throw new InvoiceError("The closing date has passed. Change the vacancy's closing date first.", 409);
  const publishing = input.publish && row.advertStatus !== "published";
  const status = input.publish || row.advertStatus === "published" ? "published" : "draft";
  await db(env)
    .update(vacancies)
    .set({
      advertSummary: input.summary,
      advertDuties: input.duties,
      advertRequirements: input.requirements,
      advertHowToApply: input.howToApply,
      advertLocation: input.location,
      internalUntil: input.internalUntil,
      advertStatus: status,
      advertDownNote: "",
      ...(publishing ? { publishedAt: nowIso(), publishedBy: email } : {}),
      updatedAt: nowIso(),
    })
    .where(eq(vacancies.id, id));
  return { row, published: publishing };
}

export async function takeAdvertDown(env: Env, tree: Tree, email: string, id: string, note: string) {
  const row = await vacancyRow(env, id);
  const v = await viewer(env, tree, email);
  if (!keepsVacancy(v, row)) throw new InvoiceError("Adverts are handled by HR officers where the role is", 403);
  if (row.advertStatus !== "published") throw new InvoiceError("The advert is not published", 409);
  await db(env).update(vacancies).set({ advertStatus: "down", advertDownNote: note || "Taken down by HR", updatedAt: nowIso() }).where(eq(vacancies.id, id));
  return row;
}

// ---- Open roles inside Centra -----------------------------------------------------------------

async function myEmployee(env: Env, email: string) {
  const [p] = await db(env).select().from(employees).where(eq(employees.emailNorm, normaliseEmail(email))).limit(1);
  return p && p.status === "active" ? p : null;
}

function roleOut(tree: Tree, r: VacancyRow, applied: boolean): OpenRole {
  return {
    id: r.id,
    companyId: companyOf(tree, r.entityId).id,
    entityName: unitName(tree, r.entityId),
    jobTitle: r.jobTitle,
    category: r.category,
    location: r.advertLocation,
    closesOn: r.closesOn,
    summary: r.advertSummary,
    duties: r.advertDuties,
    requirements: r.advertRequirements,
    howToApply: r.advertHowToApply,
    publishedAt: r.publishedAt,
    internalUntil: r.internalUntil && r.internalUntil > isoToday() ? r.internalUntil : null,
    applied,
  };
}

/** What an applicant sees of their own application: plain words, not the stage HR uses. */
function plainStatus(stage: AppRow["stage"]) {
  if (stage === "hired") return "Appointed";
  if (stage === "rejected") return "Not taken forward";
  if (stage === "withdrawn") return "You withdrew";
  if (stage === "offer") return "Offer stage";
  if (stage === "interview" || stage === "assessment") return "Shortlisted";
  return "Under consideration";
}

export async function openRoles(env: Env, tree: Tree, email: string): Promise<OpenRoles> {
  const me = await myEmployee(env, email);
  const published = (await db(env).select().from(vacancies).where(eq(vacancies.advertStatus, "published")).orderBy(desc(vacancies.publishedAt)).limit(200)).filter((r) => advertLive(r));
  let mine: (AppRow & { vac: VacancyRow })[] = [];
  if (me) {
    const cands = await db(env).select({ id: candidates.id }).from(candidates).where(eq(candidates.employeeId, me.id));
    if (cands.length) {
      const apps = await db(env).select().from(applications).where(and(inArray(applications.candidateId, cands.map((c) => c.id)), eq(applications.channel, "internal"))).orderBy(desc(applications.createdAt)).limit(50);
      const vacs = apps.length ? await db(env).select().from(vacancies).where(inArray(vacancies.id, apps.map((a) => a.vacancyId))) : [];
      mine = apps.map((a) => ({ ...a, vac: vacs.find((x) => x.id === a.vacancyId)! })).filter((a) => a.vac);
    }
  }
  const appliedTo = new Set(mine.filter((a) => a.stage !== "withdrawn").map((a) => a.vacancyId));
  return {
    roles: published.map((r) => roleOut(tree, r, appliedTo.has(r.id))),
    mine: mine.map(
      (a): MyApplication => ({ id: a.id, vacancyId: a.vacancyId, jobTitle: a.vac.jobTitle, entityName: unitName(tree, a.vac.entityId), status: plainStatus(a.stage), appliedAt: a.createdAt, hasCv: Boolean(a.cvKey) }),
    ),
    canApply: Boolean(me),
  };
}

/** An employee applies from inside Centra. Their CV follows as a second upload. */
export async function applyInside(env: Env, tree: Tree, email: string, vacancyId: string, note: string) {
  const me = await myEmployee(env, email);
  if (!me) throw new InvoiceError("Applying from inside Centra needs your sign-in linked to your employee record. Ask HR.", 403);
  const vac = await vacancyRow(env, vacancyId);
  if (!advertLive(vac)) throw new InvoiceError("This role is no longer advertised", 409);
  if (normaliseEmail(vac.hiringManager) === normaliseEmail(email)) throw new InvoiceError("You are the hiring manager for this role", 409);
  let [cand] = await db(env).select().from(candidates).where(eq(candidates.employeeId, me.id)).limit(1);
  if (!cand) {
    cand = { id: crypto.randomUUID(), firstName: me.preferredName || me.firstName, lastName: me.lastName, email: normaliseEmail(email), phone: me.workPhone, source: "Internal", createdBy: email, createdAt: nowIso(), employeeId: me.id };
    await db(env).insert(candidates).values(cand);
  }
  const [dupe] = await db(env).select().from(applications).where(and(eq(applications.vacancyId, vacancyId), eq(applications.candidateId, cand.id))).limit(1);
  const now = savedAt();
  let id: string;
  if (dupe && dupe.stage !== "withdrawn") throw new InvoiceError("You have already applied for this role", 409);
  if (dupe) {
    // Applying again after withdrawing reopens the same application.
    id = dupe.id;
    await db(env).update(applications).set({ stage: "applied", note, updatedAt: now }).where(eq(applications.id, id));
  } else {
    id = crypto.randomUUID();
    await db(env).insert(applications).values({ id, vacancyId, candidateId: cand.id, stage: "applied", rating: null, employeeId: null, createdBy: email, createdAt: now, updatedAt: now, channel: "internal", note });
  }
  await event(env, id, "applied", `Applied from inside Centra: ${note}`, email);
  const name = displayName(me);
  const keepers = await keepersFor(env, tree, vac.entityId);
  await notify(env, [vac.hiringManager, ...keepers], { unitId: vac.entityId, kind: "hr", recordId: vac.id, title: `${name} applied for ${vac.jobTitle}`, body: "An internal application, from Open roles.", link: LINK(vac.id) }, email);
  const manager = routeOf(await lineManagerOf(env, { id: me.id, emailNorm: me.emailNorm }));
  if (manager && normaliseEmail(manager) !== normaliseEmail(vac.hiringManager)) {
    await notify(env, [manager], { unitId: vac.entityId, kind: "hr", recordId: vac.id, title: `${name} applied for a role`, body: `${vac.jobTitle}, ${unitName(tree, vac.entityId)}. You are told because you are their line manager.`, link: "next/hr/team" }, email);
  }
  return { vac, applicationId: id, name };
}

async function ownApplication(env: Env, email: string, id: string) {
  const me = await myEmployee(env, email);
  const app = await appRow(env, id);
  const [cand] = await db(env).select().from(candidates).where(eq(candidates.id, app.candidateId)).limit(1);
  if (!me || cand?.employeeId !== me.id) throw new InvoiceError("There is no such application", 404);
  return app;
}

export async function myCv(env: Env, email: string, id: string, fileName: string, bytes: Uint8Array) {
  const app = await ownApplication(env, email, id);
  if (closed(app.stage)) throw new InvoiceError(`This application is closed (${STAGE_LABEL[app.stage].toLowerCase()})`, 409);
  await storeCv(env, app, fileName, bytes);
  return app;
}

export async function withdrawMine(env: Env, email: string, id: string) {
  const app = await ownApplication(env, email, id);
  if (closed(app.stage)) throw new InvoiceError(`This application is closed (${STAGE_LABEL[app.stage].toLowerCase()})`, 409);
  const [live] = await db(env).select({ id: offers.id }).from(offers).where(and(eq(offers.applicationId, id), inArray(offers.status, ["pending", "approved", "accepted"]))).limit(1);
  if (live) throw new InvoiceError("There is an offer on this application. Tell HR you are withdrawing.", 409);
  await db(env).update(applications).set({ stage: "withdrawn", updatedAt: savedAt() }).where(eq(applications.id, id));
  await event(env, id, "withdrawn", "Withdrew from Open roles", email);
  return app;
}

// ---- CVs --------------------------------------------------------------------------------------

/** A CV: PDF or Word, up to 5 MB, and really what its name says. */
function checkCv(fileName: string, bytes: Uint8Array) {
  const { ext } = cleanFileName(fileName);
  if (!CV_EXTENSIONS.includes(ext)) throw new InvoiceError("Send your CV as a PDF or a Word (.docx) file");
  if (bytes.length > CV_MAX_BYTES) throw new InvoiceError("CVs can be up to 5 MB", 413);
  return checkUpload(fileName, bytes);
}

async function storeCv(env: Env, app: AppRow, fileName: string, bytes: Uint8Array) {
  const { name, type } = checkCv(fileName, bytes);
  const store = bucket(env);
  const key = `recruit/${app.id}/${crypto.randomUUID()}`;
  await store.put(key, bytes, { httpMetadata: { contentType: type }, customMetadata: { name } });
  await db(env).update(applications).set({ cvKey: key, cvName: name, cvType: type, cvSize: bytes.length, updatedAt: savedAt() }).where(eq(applications.id, app.id));
  if (app.cvKey) await store.delete(app.cvKey).catch(() => undefined);
}

/** The CV, for those running the pipeline, the interview panel and the applicant themselves. */
export async function openCv(env: Env, tree: Tree, email: string, id: string): Promise<Response> {
  const app = await appRow(env, id);
  const vac = await vacancyRow(env, app.vacancyId);
  const v = await viewer(env, tree, email);
  let allowed = runsPipeline(v, vac);
  if (!allowed) {
    const [onPanel] = await db(env).select({ id: interviewScores.id }).from(interviewScores).where(and(eq(interviewScores.applicationId, id), eq(interviewScores.interviewerNorm, normaliseEmail(email)))).limit(1);
    allowed = Boolean(onPanel) || (await ownApplication(env, email, id).then(() => true).catch(() => false));
  }
  if (!allowed) throw new InvoiceError("There is no such application", 404);
  if (!app.cvKey) throw new InvoiceError("No CV was sent with this application", 404);
  const object = await bucket(env).get(app.cvKey);
  if (!object) throw new InvoiceError("The CV is missing from storage", 410);
  return fileDownload(object.body, app.cvName, app.cvType, app.cvSize);
}

// ---- The interview panel ----------------------------------------------------------------------

/** Name the interviewers. Those dropped before they scored come off; scores already in stay. */
export async function setPanel(env: Env, tree: Tree, email: string, id: string, input: PanelIn) {
  const app = await appRow(env, id);
  const vac = await vacancyRow(env, app.vacancyId);
  const v = await viewer(env, tree, email);
  if (!keepsVacancy(v, vac)) throw new InvoiceError("The interview panel is named by HR officers where the role is", 403);
  if (closed(app.stage)) throw new InvoiceError("This application is closed", 409);
  const wanted = [...new Set(input.interviewers.map(normaliseEmail))];
  const known = await db(env).select({ email: users.email, emailNorm: users.emailNorm }).from(users).where(and(inArray(users.emailNorm, wanted), eq(users.active, 1)));
  const missing = wanted.filter((w) => !known.some((k) => k.emailNorm === w));
  if (missing.length) throw new InvoiceError(`Interviewers score in Centra, so they need a Centra sign-in: ${missing.join(", ")}`);
  const [cand] = await db(env).select().from(candidates).where(eq(candidates.id, app.candidateId)).limit(1);
  if (cand?.email && wanted.includes(normaliseEmail(cand.email))) throw new InvoiceError("The candidate can't be on their own panel");
  const current = await db(env).select().from(interviewScores).where(eq(interviewScores.applicationId, id));
  const drop = current.filter((r) => !wanted.includes(r.interviewerNorm) && !r.submittedAt);
  const add = known.filter((k) => !current.some((r) => r.interviewerNorm === k.emailNorm));
  const now = nowIso();
  const ops = [
    ...drop.map((r) => db(env).delete(interviewScores).where(eq(interviewScores.id, r.id))),
    ...add.map((k) => db(env).insert(interviewScores).values({ id: crypto.randomUUID(), applicationId: id, interviewer: k.email, interviewerNorm: k.emailNorm, interviewOn: input.interviewOn, score: null, recommendation: null, notes: "", submittedAt: null, namedBy: email, namedAt: now })),
    db(env).update(interviewScores).set({ interviewOn: input.interviewOn }).where(and(eq(interviewScores.applicationId, id), inArray(interviewScores.interviewerNorm, wanted))),
  ];
  await db(env).batch(ops as never);
  const name = cand ? `${cand.firstName} ${cand.lastName}` : "the candidate";
  if (add.length) {
    await notify(env, add.map((k) => k.email), { unitId: vac.entityId, kind: "hr", recordId: id, title: `You are interviewing ${name}`, body: `${vac.jobTitle}${input.interviewOn ? `, on ${input.interviewOn}` : ""}. Record your score and notes in Centra afterwards.`, link: "next/hr/interviews" }, email);
  }
  const names = await namesOf(env, wanted);
  await event(env, id, app.stage, `Interview panel: ${wanted.map((w) => names.get(w) || w).join(", ")}${input.interviewOn ? `, on ${input.interviewOn}` : ""}`, email);
  return { vac, application: await applicationView(env, tree, email, id) };
}

export async function myInterviews(env: Env, tree: Tree, email: string): Promise<{ interviews: Interview[] }> {
  const rows = await db(env).select().from(interviewScores).where(eq(interviewScores.interviewerNorm, normaliseEmail(email))).orderBy(desc(interviewScores.namedAt)).limit(90);
  if (!rows.length) return { interviews: [] };
  const apps = await db(env).select().from(applications).where(inArray(applications.id, rows.map((r) => r.applicationId)));
  const [cands, vacs] = await Promise.all([
    db(env).select().from(candidates).where(inArray(candidates.id, [...new Set(apps.map((a) => a.candidateId))].slice(0, 90))),
    db(env).select().from(vacancies).where(inArray(vacancies.id, [...new Set(apps.map((a) => a.vacancyId))].slice(0, 90))),
  ]);
  const out: Interview[] = [];
  for (const r of rows) {
    const a = apps.find((x) => x.id === r.applicationId);
    const c = a && cands.find((x) => x.id === a.candidateId);
    const vac = a && vacs.find((x) => x.id === a.vacancyId);
    if (!a || !c || !vac) continue;
    out.push({
      id: r.id,
      applicationId: a.id,
      candidate: `${c.firstName} ${c.lastName}`,
      vacancyId: vac.id,
      jobTitle: vac.jobTitle,
      entityName: unitName(tree, vac.entityId),
      interviewOn: r.interviewOn,
      score: r.score,
      recommendation: r.recommendation,
      notes: r.notes,
      submittedAt: r.submittedAt,
      hasCv: Boolean(a.cvKey),
      description: vac.description,
      requirements: vac.advertRequirements || vac.requirements,
    });
  }
  return { interviews: out };
}

/** An interviewer records (or corrects) their score while the application is still open. */
export async function recordScore(env: Env, tree: Tree, email: string, id: string, input: ScoreIn) {
  const [row] = await db(env).select().from(interviewScores).where(eq(interviewScores.id, id)).limit(1);
  if (!row || row.interviewerNorm !== normaliseEmail(email)) throw new InvoiceError("You are not on this interview panel", 404);
  const app = await appRow(env, row.applicationId);
  if (closed(app.stage)) throw new InvoiceError("This application is closed, so the scores are final", 409);
  const vac = await vacancyRow(env, app.vacancyId);
  const first = !row.submittedAt;
  await db(env).update(interviewScores).set({ score: input.score, recommendation: input.recommendation, notes: input.notes, submittedAt: nowIso() }).where(eq(interviewScores.id, id));
  if (first) {
    const panel = await db(env).select({ submittedAt: interviewScores.submittedAt }).from(interviewScores).where(eq(interviewScores.applicationId, app.id));
    const left = panel.filter((p) => !p.submittedAt).length;
    await notify(env, [row.namedBy, vac.hiringManager], { unitId: vac.entityId, kind: "hr", recordId: vac.id, title: `An interview score is in for ${vac.jobTitle}`, body: left ? `${left} more to come.` : "The whole panel has scored.", link: LINK(vac.id) }, email);
  }
  return { vac, app };
}

// ---- The public careers page ------------------------------------------------------------------

function companyFor(tree: Tree, companyId: string) {
  const unit = tree.byId.get(companyId);
  if (!unit || tree.legalUnit(companyId).id !== companyId) throw new InvoiceError("There is no such careers page", 404);
  return unit;
}

async function careersRows(env: Env, tree: Tree, companyId: string) {
  const rows = await db(env).select().from(vacancies).where(eq(vacancies.advertStatus, "published")).orderBy(desc(vacancies.publishedAt)).limit(200);
  return rows.filter((r) => onCareersPage(r) && companyOf(tree, r.entityId).id === companyId);
}

export async function careersPage(env: Env, tree: Tree, companyId: string): Promise<CareersPage> {
  const unit = companyFor(tree, companyId);
  const rows = await careersRows(env, tree, companyId);
  return { companyId, company: unit.name, roles: rows.map((r) => ({ id: r.id, jobTitle: r.jobTitle, category: r.category, location: r.advertLocation, closesOn: r.closesOn, summary: r.advertSummary })) };
}

async function careersVacancy(env: Env, tree: Tree, companyId: string, id: string) {
  companyFor(tree, companyId);
  const [r] = await db(env).select().from(vacancies).where(eq(vacancies.id, id)).limit(1);
  if (!r || !onCareersPage(r) || companyOf(tree, r.entityId).id !== companyId) throw new InvoiceError("This role is not advertised, or applications have closed", 404);
  return r;
}

export async function careersRole(env: Env, tree: Tree, companyId: string, id: string): Promise<CareersRole> {
  const unit = companyFor(tree, companyId);
  const r = await careersVacancy(env, tree, companyId, id);
  return { companyId, company: unit.name, id: r.id, jobTitle: r.jobTitle, category: r.category, location: r.advertLocation, closesOn: r.closesOn, summary: r.advertSummary, duties: r.advertDuties, requirements: r.advertRequirements, howToApply: r.advertHowToApply };
}

const THANKS = (company: string) => `Thank you. ${company} has your application and will be in touch. We have emailed you a copy of this acknowledgement.`;

/** Someone applying through the careers page: the form's fields and the CV as one form post. */
export async function careersApply(env: Env, tree: Tree, companyId: string, id: string, form: FormData) {
  const unit = companyFor(tree, companyId);
  const fields: Record<string, unknown> = {};
  for (const k of ["firstName", "lastName", "email", "phone", "note", "website"]) fields[k] = String(form.get(k) ?? "");
  fields.consent = form.get("consent") === "true" || form.get("consent") === "on";
  const parsed = CareersApplication.safeParse(fields);
  if (!parsed.success) throw new InvoiceError(parsed.error.issues[0].message);
  const input = parsed.data;
  // The hidden field: people never see it, robots fill it. Answer as if it worked and keep nothing.
  if (input.website) return { ok: true as const, message: THANKS(unit.name), vac: null };
  const vac = await careersVacancy(env, tree, companyId, id);
  const file = form.get("cv");
  if (!file || typeof file === "string") throw new InvoiceError("Attach your CV as a PDF or Word file");
  const bytes = new Uint8Array(await (file as File).arrayBuffer());
  checkCv((file as File).name, bytes);
  const emailNorm = normaliseEmail(input.email);
  let [cand] = await db(env).select().from(candidates).where(eq(candidates.email, emailNorm)).limit(1);
  if (!cand) {
    cand = { id: crypto.randomUUID(), firstName: input.firstName, lastName: input.lastName, email: emailNorm, phone: input.phone, source: "Careers page", createdBy: "careers page", createdAt: nowIso(), employeeId: null };
    await db(env).insert(candidates).values(cand);
  }
  const [dupe] = await db(env).select({ id: applications.id }).from(applications).where(and(eq(applications.vacancyId, id), eq(applications.candidateId, cand.id))).limit(1);
  if (dupe) throw new InvoiceError("An application from this email is already in for this role. To add to it, reply to the acknowledgement email.", 409);
  const now = savedAt();
  const appId = crypto.randomUUID();
  const row = { id: appId, vacancyId: id, candidateId: cand.id, stage: "applied" as const, rating: null, employeeId: null, createdBy: "careers page", createdAt: now, updatedAt: now, channel: "careers" as const, note: input.note, consentAt: now };
  await db(env).insert(applications).values(row);
  try {
    await storeCv(env, { ...row, cvKey: null, cvName: "", cvType: "", cvSize: 0, contractDocId: null }, (file as File).name, bytes);
  } catch (e) {
    await db(env).delete(applications).where(eq(applications.id, appId));
    throw e;
  }
  await db(env).insert(applicationEvents).values({ id: crypto.randomUUID(), applicationId: appId, stage: "applied", note: `Applied on the careers page as ${input.firstName} ${input.lastName}, ${input.phone}${input.note ? `: ${input.note}` : ""}`, byEmail: emailNorm, at: now });
  const keepers = await keepersFor(env, tree, vac.entityId);
  await notify(env, [vac.hiringManager, ...keepers], { unitId: vac.entityId, kind: "hr", recordId: vac.id, title: `New application for ${vac.jobTitle}`, body: `${input.firstName} ${input.lastName}, from the careers page.`, link: LINK(vac.id) }, "careers page");
  await acknowledge(env, unit.name, vac, input.email, input.firstName);
  return { ok: true as const, message: THANKS(unit.name), vac };
}

async function acknowledge(env: Env, company: string, vac: VacancyRow, to: string, firstName: string) {
  const app = appUrl(env);
  const clean = (t: string) => t.replace(/[<>&"]/g, "");
  const heading = `Your application to ${company}`;
  const html = layout({
    app,
    module: "hr",
    preheader: `${vac.jobTitle}: we have your application`,
    heading,
    body: `<tr><td style="padding:0 0 14px">Dear ${clean(firstName)}, thank you for applying for the role of ${clean(vac.jobTitle)} at ${clean(company)}. We have your application and CV, and the team will be in touch${vac.closesOn ? ` after applications close on ${vac.closesOn}` : ""}.</td></tr>`,
    footnote: "If you did not apply, ignore this email; nothing more will be sent.",
  });
  const text = [heading, "", `Dear ${firstName},`, "", `Thank you for applying for the role of ${vac.jobTitle} at ${company}. We have your application and CV, and the team will be in touch.`].join("\n");
  await sendMail(env, to, { subject: heading.slice(0, 120), text, html }, "hr").catch(() => false);
}

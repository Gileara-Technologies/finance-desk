import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import { devices, subscribe, unsubscribe } from "./push";
import { deviceOf, devSignIn, passkeySignIn, requestCode, sessionOf, signOut, verifyCode } from "./auth";
import { listPasskeys, loginOptions, registerPasskey, registrationOptions, removePasskey } from "./passkeys";
import { cleanup } from "./cleanup";
import type { Env } from "./env";
import { Expenses } from "./expenditure";
import { InvoiceRequests } from "./requests";
import { groupSummary } from "./group";
import { body, json } from "./http";
import { search } from "./search";
import { changesSince, seedCostCentres } from "./workflow";
import { listOnlinePayments, refundPayment, listSettlements } from "./online";
import { listTemplates, removeTemplate, saveTemplate } from "./templates";
import { NOTICE_CATEGORIES } from "./notify";
import { addUnit, finishOnboarding, grant, listPeople, listUnits, photoOf, photosFor, profileOf, putAsset, putPhoto, putSignature, signatureOf, renameUnit, revoke, updatePerson, updateProfile } from "./people";
import { MAX_FILE_BYTES, downloadAttachment, listAttachments, parseKind, removeAttachment, uploadAttachment } from "./attachments";
import { listForUnit } from "./receipts";
import { Store } from "./store";
import { Tree, accessFor, requireRole, resolveAsset, type Role } from "./units";
import { recordVatPayment, vatPosition } from "./vat";
import { insights } from "./insights";
import { readBudget, saveBudget } from "./budget";
import { latestRates } from "./fx";
import { listActivity, logActivity, type ActivityInput } from "./activity";
import { listNotifications, markRead, notify, peopleWithRoles } from "./notify";
import { tracker } from "./tracker";
import { autoMatch, importStatement, listAccounts, listLines, matchLine, saveAccount, unmatchLine } from "./bank";
import { createLink, linkState, paystackWebhook, publicView, revokeLinks, startPayment, verifyPayment } from "./online";
import { clientBalances, clientStatement } from "./statements";
import { vatReturn } from "./tax";
import { accountLedger, addJournal, balanceSheet, chartFor, entriesFor, financeCompanies, groupEntries, listJournals, listPeriods, profitAndLoss, reverseJournal, setPeriod, trialBalance } from "./ledger";
import { certificateFor, listAdvances, listSuppliers, saveSupplier, withholdingRegister } from "./payables";
import { composeEmail, emailsFor, openPixel, overdueForReminders, sendInvoiceEmail } from "./outbound";
import { cashView } from "./cash";
import { auditPack } from "./auditpack";
import { invoiceProject, listProjects, saveProject, tagInvoice } from "./projects";
import { addAsset, disposeAsset, listAssets, runDepreciation } from "./assets";
import { addComment, listComments, mentionable, parseCommentKind, removeComment } from "./comments";
import { endAllOfPerson, endMine, listSessions, sessionsOfPerson } from "./sessions";
import { addStandIn, cancelStandIn, colleagues, listStandIns, readRules, saveRules, sendDigests } from "./controls";
import { addCreditNote, creditNotesFor, listCreditNotes } from "./credits";
import { addRecurring, listRecurring, runDueRecurring, runRecurringNow, updateRecurring } from "./recurring";
import { batchFile, cancelBatch, createBatch, getBatch, listBatches, markBatchPaid } from "./batches";
import { recordWhtPayment, whtReturn } from "./wht";
import { addAdjustment, listAdjustments, postDueReleases, stopPrepayment } from "./adjustments";
import { listScenarios, parseWhatIf, removeScenario, saveScenario } from "./cash";
import { dutiesReport } from "./sod";
import { confirmFactor, factorState, factorsOf, removeFactorFor, removeOwnFactor, startFactor } from "./totp";
import { sendStaleReminders } from "./stale";
import { mySubscriptions, sendReportNow, sendScheduledReports, setSubscription } from "./reports";
import { actOnQuote, createQuote, deleteQuote, getQuote, listQuotes, updateQuote } from "./quotes";
import { actOnOrder, getOrder, listOrders, requestFromOrder, saveOrder } from "./purchase-orders";
import { addEntry, keepsPettyCash, listBoxes, saveBox } from "./petty";
import { importPayroll, payrollMonth, recordPayrollPayment, reversePayroll } from "./payroll";
import { exportBooks } from "./exporting";
import { downloadBackup, listBackups, requireTopAdmin, runBackup } from "./backups";
import { clearPresence, heartbeat } from "./presence";
import { grantModuleRole, moduleRolesFor, moduleViewFor, MODULE_ROLE_GUIDE, revokeModuleRole, setModule } from "./modules";
import { assignOffice, endLine, managerOf, orgView, reportsOf, saveOrgUnit, setLine, syncMdSetting, vacateOffice } from "./org";
import { chainHistory, listChains, resolveChain, saveChain } from "./approvals";
import { readReceipt, readerReady } from "./reader";
import { listErrors, pruneErrors, recordError, reportFromScreen, resolveError } from "./errors";
import { allow, limitsFrom } from "./ratelimit";
import { accessAudit, grantVault, listGrants, myVault, readVault, revokeVault, saveMyVault, updateVault, vaultReach } from "./vault";

const DIGEST_CRON = "0 6 * * *";
const DEFAULT_ORIGINS = ["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost"];

/** Record what happened. Never undoes or fails the step it describes. */
async function record(env: Env, input: ActivityInput): Promise<void> {
  await logActivity(env, input);
}

/** Step names as a notice says them. */
const EXPENSE_STEP: Record<string, string> = {
  endorsement: "endorsement",
  ops: "operational review",
  verification: "finance verification",
  authorisation: "authorisation",
  payment: "payment",
};

/** Who hears about an expenditure request now, and what they are told. No amounts or names of payees. */
async function expenseNotices(
  env: Env,
  tree: Tree,
  unitId: string,
  saved: { id: string; number?: string | null; status: string; requestedBy?: string; lineManagerEmail?: string; mdEmail?: string; signoffsNeeded?: { label: string; approvers: string[] }[] },
  actor: string,
) {
  const ref = saved.number || "An expenditure request";
  const base = { unitId, kind: "expense", recordId: saved.id, link: "expenditure.html" };
  const pending = saved.status === "authorisation" ? saved.signoffsNeeded || [] : [];
  if (pending.length) {
    // Amount rules: the named signers hear first; finance authorises after them.
    const signers = pending.flatMap((t) => t.approvers).filter((p) => p.toLowerCase() !== String(saved.requestedBy || "").toLowerCase());
    await notify(env, signers, { ...base, title: `${ref} is waiting for your sign-off`, body: `Its amount needs sign-off (${pending.map((t) => t.label).join(", ")}) before finance can authorise it.` }, actor);
    return;
  }
  const step = EXPENSE_STEP[saved.status];
  // The named line manager, then the Company MD, hear by name rather than everyone with a role.
  const named = saved.status === "endorsement" ? saved.lineManagerEmail : saved.status === "ops" ? saved.mdEmail : "";
  if (step && named) {
    const what = saved.status === "endorsement" ? "your approval as line manager" : "your operational oversight";
    await notify(env, [named], { ...base, title: `${ref} is waiting for ${what}`, body: "Open it, check it and sign, or send it back." }, actor);
    return;
  }
  if (step) {
    const roles: Role[] = saved.status === "endorsement" || saved.status === "ops" ? ["approver", "finance", "admin"] : ["finance", "admin"];
    // The requester is never asked to endorse their own request.
    const people = (await peopleWithRoles(env, tree, unitId, roles)).filter((p) => p.toLowerCase() !== String(saved.requestedBy || "").toLowerCase());
    await notify(env, people, { ...base, title: `${ref} is waiting for ${step}`, body: "It needs someone with your role to take the next step." }, actor);
    return;
  }
  const toRequester: Record<string, string> = {
    returned: `${ref} was sent back to you`,
    rejected: `${ref} was rejected`,
    paid: `${ref} has been paid`,
    cancelled: `${ref} was cancelled`,
  };
  if (toRequester[saved.status] && saved.requestedBy) {
    const body = saved.status === "returned" ? "Open it to see what needs correcting, then submit it again. The reference stays the same." : "";
    await notify(env, [saved.requestedBy], { ...base, title: toRequester[saved.status], body }, actor);
  }
}

/** Who hears about an invoice request now. */
async function requestNotices(env: Env, tree: Tree, unitId: string, saved: { id: string; number?: string | null; status: string; requestedBy?: string; documentNumber?: string | null }, actor: string) {
  const ref = saved.number || "An invoice request";
  const base = { unitId, kind: "request", recordId: saved.id, link: "request.html" };
  if (saved.status === "waiting") {
    await notify(env, await peopleWithRoles(env, tree, unitId, ["finance", "admin"]), { ...base, title: `${ref} is waiting for finance`, body: "Accept it and draft the invoice, or send it back." }, actor);
    return;
  }
  if (saved.status === "delivered") {
    await notify(env, await peopleWithRoles(env, tree, unitId, ["finance", "admin"]), { ...base, title: `The work on ${ref} was delivered`, body: "Close the ticket once the invoice is paid." }, actor);
    return;
  }
  const toRequester: Record<string, string> = {
    accepted: `Finance accepted ${ref}`,
    invoiced: `Finance is drafting the invoice for ${ref}`,
    closed: `${ref} is closed`,
    returned: `${ref} was sent back to you`,
    declined: `${ref} was declined`,
    issued: `Invoice ${saved.documentNumber || ""} was issued for ${ref}`.replace("  ", " "),
  };
  if (toRequester[saved.status] && saved.requestedBy) await notify(env, [saved.requestedBy], { ...base, title: toRequester[saved.status] }, actor);
}

function cors(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS ? env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()) : DEFAULT_ORIGINS).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Unit",
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

function image(row: { content_type: string; data: string } | null): Response {
  if (!row) return json({ error: "No image" }, 404);
  const bytes = Uint8Array.from(atob(row.data), (c) => c.charCodeAt(0));
  return new Response(bytes, { headers: { "Content-Type": row.content_type, "Cache-Control": "private, max-age=300" } });
}

interface Ctx {
  request: Request;
  env: Env;
  email: string;
  sessionId: string;
  sessionEndsAt: string;
  tree: Tree;
  access: Map<string, Role>;
}

/** Routes that are not tied to one unit: me, units, people, group. */
async function groupRoutes(ctx: Ctx, parts: string[], method: string): Promise<Response | null> {
  const { request, env, tree, access, email } = ctx;
  const [, area, id, sub, name] = parts;
  const query = new URL(request.url).searchParams;
  if (area === "me" && !id && method === "GET") {
    const units = listUnits(tree, access);
    const [modules, manager, functional, reports, vault] = await Promise.all([
      moduleViewFor(env, tree, email, units.map((u: { id: string }) => u.id)),
      managerOf(env, email, "operational"),
      managerOf(env, email, "functional"),
      reportsOf(env, email),
      vaultReach(env, tree, access, email),
    ]);
    return json({
      ...(await profileOf(env, email)),
      units: units.map((u: { id: string }) => ({ ...u, ...modules[u.id] })),
      pettyCustodian: await keepsPettyCash(env, email),
      sessionEndsAt: ctx.sessionEndsAt,
      noticeCategories: NOTICE_CATEGORIES,
      lineManager: manager,
      functionalSupervisor: functional,
      reportsCount: reports.length,
      vault,
      receiptReading: readerReady(env),
    });
  }
  if (area === "me" && id === "vault") {
    if (method === "GET") return json(await myVault(env, email));
    if (method === "PUT") {
      const saved = await saveMyVault(env, email, await body(request));
      await record(env, { unitId: null, kind: "people", action: "vault", summary: "Updated their own private details", actor: email });
      return json(saved);
    }
  }
  if (area === "me" && id === "passkeys") {
    if (!sub && method === "GET") return json(await listPasskeys(env, email));
    if (sub === "options" && method === "POST") return json(await registrationOptions(env, request, email));
    if (!sub && method === "POST") {
      const done = await registerPasskey(env, request, email, await body(request));
      await record(env, { unitId: null, kind: "people", action: "passkey", summary: "Added a passkey for signing in", actor: email });
      return json(done, 201);
    }
    if (sub && method === "DELETE") {
      const done = await removePasskey(env, email, sub);
      await record(env, { unitId: null, kind: "people", action: "passkey", summary: "Removed a passkey", actor: email });
      return json(done);
    }
  }
  if (area === "me" && id === "push") {
    if (!sub && method === "GET") return json(await devices(env, email));
    if (!sub && method === "POST") return json(await subscribe(env, email, await body(request), deviceOf(request, true)), 201);
    if (!sub && method === "DELETE") return json(await unsubscribe(env, email, await body(request)));
    if (sub === "test" && method === "POST") {
      await notify(env, [email], { unitId: null, kind: "people", title: "Lock-screen notices are on", body: "This is how notices from Centra arrive on this device.", link: "profile.html" });
      return json({ sent: true });
    }
  }
  if (area === "me" && id === "reports" && method === "GET") return json({ reports: await reportsOf(env, email) });
  if (area === "org") {
    if (!id && method === "GET") return json(await orgView(env, tree, access, email));
    if (id === "units" && method === "POST") {
      const saved = await saveOrgUnit(env, tree, access, email, await body(request));
      await record(env, { unitId: saved.unitId, kind: "org", action: "unit", summary: `Saved the org unit ${saved.code} ${saved.name}`, actor: email });
      return json(saved, 201);
    }
    if (id === "offices" && sub && name === "holder" && method === "PUT") {
      const done = await assignOffice(env, tree, access, email, sub, await body(request));
      if (done.office.kind === "company_md") await syncMdSetting(env, done.office.unitId, done.holder.email);
      await record(env, { unitId: done.office.unitId, kind: "org", action: "office", summary: `Appointed ${done.holder.name || done.holder.email} as ${done.office.title} of ${tree.get(done.office.unitId).name} from ${done.startsOn}`, actor: email });
      await notify(env, [done.holder.email], { unitId: done.office.unitId, kind: "org", title: `You hold the office of ${done.office.title} (${tree.get(done.office.unitId).name}) from ${done.startsOn}`, body: "Approvals that name this office now come to you.", link: "org.html" }, email);
      return json(done);
    }
    if (id === "offices" && sub && name === "vacate" && method === "POST") {
      const done = await vacateOffice(env, tree, access, email, sub);
      if (done.office.kind === "company_md") await syncMdSetting(env, done.office.unitId, "");
      await record(env, { unitId: done.office.unitId, kind: "org", action: "office", summary: `Left the office of ${done.office.title} of ${tree.get(done.office.unitId).name} empty`, actor: email });
      return json(done);
    }
    if (id === "lines" && !sub && method === "PUT") {
      const done = await setLine(env, tree, access, email, await body(request));
      await record(env, { unitId: null, kind: "org", action: "line", summary: `${done.person.name || done.person.email} reports to ${done.manager.name || done.manager.email} (${done.line}) from ${done.startsOn}`, actor: email });
      await notify(env, [done.person.email], { unitId: null, kind: "org", title: `Your ${done.line === "operational" ? "line manager" : "functional supervisor"} is ${done.manager.name || done.manager.email} from ${done.startsOn}`, link: "org.html" }, email);
      return json(done);
    }
    if (id === "lines" && sub === "end" && method === "POST") {
      const payload = await body(request);
      const done = await endLine(env, tree, access, email, payload);
      await record(env, { unitId: null, kind: "org", action: "line", summary: `Ended the ${done.line} line of ${String(payload.email || "")}`, actor: email });
      return json(done);
    }
  }
  if (area === "receipts" && id === "read" && method === "POST") {
    const payload = await body(request);
    requireRole(access, String(payload.unitId || request.headers.get("X-Unit") || ""), "staff");
    return json(await readReceipt(env, email, payload));
  }
  if (area === "errors") {
    if (!id && method === "POST") return json(await reportFromScreen(env, email, await body(request), request.headers.get("User-Agent") || ""), 202);
    if (!id && method === "GET") return json(await listErrors(env, tree, access, query.get("show") || "open"));
    if (id && sub === "resolve" && method === "POST") return json(await resolveError(env, tree, access, email, id));
  }
  if (area === "approvals") {
    if (!id && method === "GET") return json(await listChains(env, tree, access, email));
    if (id === "resolve" && method === "POST") {
      const payload = await body(request);
      const unitId = String(payload.unitId || "");
      requireRole(access, unitId, "viewer");
      return json(await resolveChain(env, tree, String(payload.area || ""), unitId, String(payload.subject || email), (payload.facts || {}) as Record<string, unknown>));
    }
    if (!id && method === "POST") {
      const saved = await saveChain(env, tree, access, email, null, await body(request));
      await record(env, { unitId: null, kind: "settings", action: "chain", summary: `Added the approval chain "${saved.title}"`, actor: email });
      return json(saved, 201);
    }
    if (id && !sub && method === "PUT") {
      const saved = await saveChain(env, tree, access, email, id, await body(request));
      await record(env, { unitId: null, kind: "settings", action: "chain", summary: `Changed the approval chain "${saved.title}"`, actor: email });
      return json(saved);
    }
    if (id && sub === "history" && method === "GET") return json(await chainHistory(env, id));
  }
  if (area === "vault") {
    if (id === "open" && method === "POST") {
      const payload = await body(request);
      return json(await readVault(env, tree, email, String(payload.email || ""), payload.reason));
    }
    if (id === "record" && method === "PUT") {
      const payload = await body(request);
      return json(await updateVault(env, tree, email, String(payload.email || ""), payload));
    }
    if (id === "grants" && !sub && method === "GET") return json(await listGrants(env, tree, access, email));
    if (id === "grants" && !sub && method === "POST") {
      const done = await grantVault(env, tree, access, email, await body(request));
      await record(env, { unitId: null, kind: "people", action: "vault", summary: `Gave ${done.granted.name || done.granted.email} access to restricted records`, actor: email });
      await notify(env, [done.granted.email], { unitId: null, kind: "people", title: "You can now open restricted records", body: "Each time you open one you give a reason, and it is logged for the access audit.", link: "org.html#vault" }, email);
      return json(done, 201);
    }
    if (id === "grants" && sub === "revoke" && method === "POST") {
      const done = await revokeVault(env, tree, access, await body(request));
      await record(env, { unitId: null, kind: "people", action: "vault", summary: `Removed restricted-record access from ${done.revoked}`, actor: email });
      return json(done);
    }
    if (id === "audit" && method === "GET") return json(await accessAudit(env, tree, access, email, query.get("from") || "", query.get("to") || ""));
  }
  if (area === "me" && id === "templates") {
    if (!sub && method === "GET") return json(await listTemplates(env, email, query.get("unit") || ""));
    if (!sub && method === "POST") return json(await saveTemplate(env, tree, access, email, await body(request)), 201);
    if (sub && method === "DELETE") return json(await removeTemplate(env, email, sub));
  }
  if (area === "me" && id === "photo" && method === "PUT") return json(await putPhoto(env, email, await body(request)));
  if (area === "me" && id === "signature" && method === "GET") return json({ signature: await signatureOf(env, email) });
  if (area === "me" && id === "signature" && method === "PUT") return json(await putSignature(env, email, await body(request)));
  if (area === "me" && id === "onboarded" && method === "POST") return json(await finishOnboarding(env, email));
  if (area === "people" && id === "photos" && method === "GET") return json({ photos: await photosFor(env, access) });
  if (area === "people" && id === "photo" && method === "GET") return image(await photoOf(env, query.get("email") || email));
  if (area === "me" && !id && method === "PUT") return json({ ...(await updateProfile(env, email, await body(request))), units: listUnits(tree, access) });
  if (area === "group" && method === "GET") return json(await groupSummary(env, tree, access));
  if (area === "insights" && method === "GET") {
    const unitId = query.get("unit") || request.headers.get("X-Unit") || "";
    return json(await insights(env, tree, access, { scope: query.get("scope") === "unit" ? "unit" : "all", unitId, year: Number(query.get("year")) || undefined }));
  }
  if (area === "tracker" && method === "GET") return json(await tracker(env, tree, access, email));
  if (area === "search" && method === "GET") return json(await search(env, tree, access, email, query.get("q") || ""));
  if (area === "changes" && method === "GET") return json(await changesSince(env, access, query.get("since") || ""));
  if (area === "activity" && method === "GET") {
    return json(await listActivity(env, tree, access, { unitId: query.get("unit") || undefined, recordId: query.get("record") || undefined, limit: Number(query.get("limit")) || 30 }));
  }
  if (area === "me" && id === "second-factor") {
    if (!sub && method === "GET") return json(await factorState(env, email));
    if (sub === "start" && method === "POST") return json(await startFactor(env, email));
    if (sub === "confirm" && method === "POST") {
      const done = await confirmFactor(env, email, (await body(request)).code);
      await record(env, { unitId: null, kind: "people", action: "secondFactor", summary: "Turned on an authenticator app for signing in", actor: email });
      return json(done);
    }
    if (sub === "remove" && method === "POST") {
      const done = await removeOwnFactor(env, email, (await body(request)).code);
      await record(env, { unitId: null, kind: "people", action: "secondFactor", summary: "Removed their authenticator app", actor: email });
      return json(done);
    }
  }
  if (area === "people" && id === "second-factor" && sub === "remove" && method === "POST") {
    const target = String((await body(request)).email || "");
    const done = await removeFactorFor(env, access, email, target);
    await record(env, { unitId: null, kind: "people", action: "secondFactor", summary: `Removed the authenticator app of ${target}`, actor: email });
    if (done.removed) await notify(env, [target], { unitId: null, kind: "people", title: "Your authenticator app was removed from Centra", body: "An admin removed it, for example after a lost phone. Sign in with the emailed code, then set it up again under Profile.", link: "profile.html" }, email);
    return json(done);
  }
  if (area === "backups") {
    requireTopAdmin(tree, access);
    if (!id && method === "GET") return json(await listBackups(env));
    if (id === "run" && method === "POST") {
      const done = await runBackup(env);
      await record(env, { unitId: null, kind: "settings", action: "backup", summary: `Made a backup now (${done.tables} tables, ${done.rows} rows)`, actor: email });
      return json(done, 201);
    }
    if (id && sub === "download" && method === "GET") {
      await record(env, { unitId: null, kind: "settings", action: "backup", summary: "Downloaded a backup of the register", actor: email });
      return downloadBackup(env, id);
    }
  }
  if (area === "notifications" && !id && method === "GET") return json(await listNotifications(env, email));
  if (area === "notifications" && id === "read" && method === "POST") return json(await markRead(env, email, (await body(request)).ids));
  if (area === "rates" && method === "GET") return json(await latestRates(env));
  if (area === "sessions" && !id && method === "GET") return json(await listSessions(env, email, ctx.sessionId));
  if (area === "sessions" && id && sub === "end" && method === "POST") {
    const done = await endMine(env, email, id, ctx.sessionId);
    await record(env, { unitId: null, kind: "people", action: "session", summary: id === "others" ? `Signed out ${done.ended} other session(s)` : "Ended a session", actor: email });
    return json(done);
  }
  if (area === "people" && id === "sessions" && method === "GET") return json(await sessionsOfPerson(env, access, new URL(request.url).searchParams.get("email") || ""));
  if (area === "people" && id === "sessions" && sub === "end" && method === "POST") {
    const target = String((await body(request)).email || "");
    const done = await endAllOfPerson(env, access, email, target);
    await record(env, { unitId: null, kind: "people", action: "session", summary: `Signed ${target} out everywhere (${done.ended} session(s))`, actor: email });
    return json(done);
  }
  if (area === "colleagues" && method === "GET") return json(await colleagues(env, tree, access));
  if (area === "stand-ins") {
    if (!id && method === "GET") return json(await listStandIns(env, access, email));
    if (!id && method === "POST") {
      const saved = await addStandIn(env, access, email, await body(request));
      await record(env, { unitId: null, kind: "people", action: "standIn", summary: `Set ${saved.standInName || saved.standIn} to stand in for ${saved.personName || saved.person} from ${saved.startsOn} to ${saved.endsOn}`, actor: email });
      await notify(env, [saved.standIn], { unitId: null, kind: "people", title: `You are standing in for ${saved.personName || saved.person} from ${saved.startsOn} to ${saved.endsOn}`, body: "You will receive their notices and can act with their roles on those days.", link: "tracker.html" }, email);
      return json(saved, 201);
    }
    if (id && sub === "cancel" && method === "POST") {
      const saved = await cancelStandIn(env, access, email, id);
      await record(env, { unitId: null, kind: "people", action: "standIn", summary: `Cancelled the stand-in for ${saved.personName || saved.person}`, actor: email });
      return json(saved);
    }
  }
  if (area === "units") {
    if (!id && method === "GET") return json({ units: listUnits(tree, access) });
    if (!id && method === "POST") return json(await addUnit(env, tree, access, await body(request)), 201);
    if (id && !sub && method === "PUT") return json(await renameUnit(env, tree, access, id, await body(request)));
    if (id && sub === "modules" && method === "PUT") {
      const done = await setModule(env, access, email, id, await body(request));
      await record(env, { unitId: id, kind: "settings", action: "module", summary: `Switched ${done.module} ${done.enabled ? "on" : "off"} for ${tree.get(id).name}`, actor: email });
      return json(done);
    }
    if (id && sub === "assets" && name && method === "PUT") return json(await putAsset(env, access, id, name, await body(request)));
    if (id && sub === "assets" && name && method === "GET") {
      requireRole(access, id, "viewer");
      return image(await resolveAsset(env, tree, id, name));
    }
  }
  if (area === "people") {
    if (!id && method === "GET") {
      const listed = await listPeople(env, access);
      const on = await factorsOf(env, listed.people.map((p: { email: string }) => p.email));
      const mods = await moduleRolesFor(env, listed.people.map((p: { email: string }) => p.email));
      return json({ ...listed, moduleRoles: MODULE_ROLE_GUIDE, people: listed.people.map((p: { email: string }) => ({ ...p, secondFactor: on.has(normaliseEmail(p.email)), moduleRoles: mods.get(normaliseEmail(p.email)) || [] })) });
    }
    if (id === "modules" && !sub && method === "PUT") {
      const done = await grantModuleRole(env, tree, access, email, await body(request));
      await record(env, { unitId: done.granted.unitId, kind: "people", action: "grant", summary: `Gave ${done.granted.name || done.granted.email} the ${done.granted.label} role`, actor: email });
      await notify(env, [done.granted.email], { unitId: done.granted.unitId, kind: "people", title: `You now have the ${done.granted.label} role on ${tree.get(done.granted.unitId).name}`, link: "org.html" }, email);
      return json(done);
    }
    if (id === "modules" && sub === "revoke" && method === "POST") {
      const payload = await body(request);
      const done = await revokeModuleRole(env, tree, access, email, payload);
      await record(env, { unitId: done.revoked.unitId, kind: "people", action: "revoke", summary: `Removed the ${done.revoked.module === "hr" ? "HR" : "Procurement"} role from ${done.revoked.email}`, actor: email });
      return json(done);
    }
    if (!id && method === "PUT") {
      const done = await grant(env, access, await body(request));
      await record(env, { unitId: done.granted.unitId, kind: "people", action: "grant", summary: `Gave ${done.granted.name || done.granted.email} the ${done.granted.role} role`, actor: email });
      await notify(env, [done.granted.email], { unitId: done.granted.unitId, kind: "people", title: `You now have the ${done.granted.role} role on ${tree.get(done.granted.unitId).name}`, link: "dashboard.html" }, email);
      return json(done);
    }
    if (id === "revoke" && method === "POST") {
      const payload = await body(request);
      const done = await revoke(env, access, email, payload);
      await record(env, { unitId: done.revoked.unitId, kind: "people", action: "revoke", summary: `Removed a role from ${String(payload.email || "")}`, actor: email });
      return json(done);
    }
    if (id === "update" && method === "POST") {
      const done = await updatePerson(env, access, email, await body(request));
      const scope = [...access].find(([, r]) => r === "admin")?.[0] ?? null;
      await record(env, { unitId: scope, kind: "people", action: "update", summary: `Updated ${done.person.name || done.person.email}${done.person.active ? "" : " (switched off)"}`, actor: email });
      return json(done);
    }
  }
  return null;
}

/** A matched payment out marks the expenditure request reconciled. Never fails the match. */
async function reconcileExpenses(ctx: Ctx, ids: string[]) {
  for (const id of ids) {
    const row = await ctx.env.DB.prepare("SELECT entity_id, status, number FROM expenditures WHERE id = ?").bind(id).first<{ entity_id: string; status: string; number: string | null }>();
    if (!row || row.status !== "paid") continue;
    const role = ctx.access.get(row.entity_id);
    if (!role) continue;
    await new Expenses(ctx.env, ctx.tree, row.entity_id, ctx.email, role)
      .act(id, { action: "reconcile" })
      .then(() => record(ctx.env, { unitId: row.entity_id, kind: "expense", recordId: id, action: "reconcile", summary: `Reconciled ${row.number} to the bank statement`, actor: ctx.email }))
      .catch(() => undefined);
  }
}

/** Suppliers, withholding, bank accounts and reconciliation: the unit's legal company. */
async function payablesRoutes(ctx: Ctx, unitId: string, role: Role, parts: string[], method: string): Promise<Response | null> {
  const { request, env, tree, access, email } = ctx;
  const need = (r: Role) => requireRole(access, unitId, r);
  const [, area, a, b, c] = parts;
  const q = new URL(request.url).searchParams;
  if (area === "invoices" && a && b === "email") {
    need("finance");
    if (!c && method === "GET") {
      const kind = q.get("kind") === "reminder" ? "reminder" : "invoice";
      return json({ draft: await composeEmail(env, tree, unitId, a, kind), ...(await emailsFor(env, unitId, a)) });
    }
    if (!c && method === "POST") {
      const sent = await sendInvoiceEmail(env, tree, unitId, a, await body(request), email);
      await record(env, { unitId, kind: "invoice", recordId: a, action: "email", summary: `Emailed ${sent.kind === "reminder" ? "a reminder about" : ""} ${sent.number} to the client`.replace("  ", " "), actor: email });
      return json(sent, 201);
    }
  }
  if (area === "online-payments") {
    need("finance");
    if (!a && method === "GET") return json(await listOnlinePayments(env, tree, unitId));
    if (a === "settlements" && method === "GET") return json(await listSettlements(env, tree, unitId));
    if (a && b === "refund" && method === "POST") return json(await refundPayment(env, tree, unitId, decodeURIComponent(a), (await body(request)).reason, email));
  }
  if (area === "projects") {
    if (!a && method === "GET") return json(await listProjects(env, tree, unitId));
    if (a === "standard" && method === "POST") {
      need("finance");
      const made = await seedCostCentres(env, tree, unitId, email);
      await record(env, { unitId, kind: "budget", action: "project", summary: `Set up ${made.made} standard cost centres`, actor: email });
      return json({ ...made, ...(await listProjects(env, tree, unitId)) });
    }
    if ((!a && method === "POST") || (a && method === "PUT")) {
      need("finance");
      const saved = await saveProject(env, tree, unitId, await body(request), email, a || "");
      await record(env, { unitId, kind: "budget", recordId: saved.id, action: a ? "project" : "project", summary: `${a ? "Updated" : "Added"} ${saved.kind === "project" ? "project" : "cost centre"} ${saved.code}`, actor: email });
      return json(saved, a ? 200 : 201);
    }
  }
  if (area === "invoices" && a && b === "project") {
    if (method === "GET") return json({ projectId: await invoiceProject(env, a) });
    if (method === "PUT") {
      need("staff");
      return json(await tagInvoice(env, tree, unitId, a, String((await body(request)).projectId || "")));
    }
  }
  if (area === "cash" && method === "GET") {
    need("finance");
    return json(await cashView(env, tree, access, unitId, q.get("scope") === "group" ? "group" : "company"));
  }
  if (area === "advances" && method === "GET") {
    need("finance");
    return json(await listAdvances(env, tree, unitId));
  }
  if (area === "reminders" && method === "GET") {
    need("finance");
    return json(await overdueForReminders(env, unitId));
  }
  if (area === "invoices" && a && b === "pay-link") {
    need("finance");
    if (!c && method === "GET") return json(await linkState(env, a));
    if (!c && method === "POST") {
      const made = await createLink(env, tree, unitId, a, email);
      await record(env, { unitId, kind: "invoice", recordId: a, action: "payLink", summary: `Made a payment link for ${made.number}`, actor: email });
      return json(made, 201);
    }
    if (c === "revoke" && method === "POST") {
      const done = await revokeLinks(env, unitId, a, email);
      await record(env, { unitId, kind: "invoice", recordId: a, action: "payLink", summary: "Withdrew the payment link", actor: email });
      return json(done);
    }
  }
  if (area === "comments") {
    if (a === "people" && method === "GET") return json(await mentionable(env, tree, unitId));
    if (!a && method === "GET") return json(await listComments(env, unitId, parseCommentKind(q.get("kind")), q.get("record") || ""));
    if (!a && method === "POST") {
      const kind = parseCommentKind(q.get("kind"));
      const recordId = q.get("record") || "";
      const saved = await addComment(env, tree, unitId, kind, recordId, await body(request), email);
      await record(env, { unitId, kind, recordId, action: "comment", summary: saved.mentions.length ? `Commented and mentioned ${saved.mentions.length} person(s)` : "Commented", actor: email });
      return json(saved, 201);
    }
    if (a && b === "remove" && method === "POST") return json(await removeComment(env, unitId, a, email));
  }
  if (area === "invoices" && a && b === "credit-notes") {
    if (method === "GET") return json(await creditNotesFor(env, unitId, a));
    if (method === "POST") {
      need("finance");
      const made = await addCreditNote(env, tree, unitId, a, await body(request), email);
      await record(env, { unitId, kind: "invoice", recordId: a, action: "credit", summary: `Raised credit note ${made.number} on ${made.invoiceNumber}${Number(made.refund) > 0 ? `, with a refund to the client` : ""}`, actor: email });
      return json(made, 201);
    }
  }
  if (area === "credit-notes" && !a && method === "GET") {
    const year = new Date().getUTCFullYear();
    const iso = (v: string | null, f: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : f);
    return json(await listCreditNotes(env, unitId, iso(q.get("from"), `${year}-01-01`), iso(q.get("to"), `${year}-12-31`)));
  }
  if (area === "recurring") {
    if (!a && method === "GET") return json(await listRecurring(env, unitId));
    need("finance");
    if (!a && method === "POST") {
      const made = await addRecurring(env, unitId, await body(request), email);
      await record(env, { unitId, kind: "invoice", recordId: made.sourceInvoiceId, action: "recurring", summary: `Set ${made.sourceNumber || "an invoice"} to repeat ${made.everyLabel.toLowerCase()}${made.autoIssue ? ", issued automatically" : ", as drafts"}`, actor: email });
      return json(made, 201);
    }
    if (a && !b && method === "PUT") {
      const saved = await updateRecurring(env, unitId, a, await body(request));
      await record(env, { unitId, kind: "invoice", recordId: saved.sourceInvoiceId, action: "recurring", summary: `${saved.active ? "Changed" : "Stopped"} the repeat of ${saved.sourceNumber || "an invoice"}`, actor: email });
      return json(saved);
    }
    if (a && b === "run" && method === "POST") {
      const done = await runRecurringNow(env, tree, unitId, a);
      await record(env, { unitId, kind: "invoice", recordId: done.schedule.sourceInvoiceId, action: "recurring", summary: `Made the next invoice from the repeat of ${done.schedule.sourceNumber}${done.numbers.length ? ` (${done.numbers.join(", ")})` : " as a draft"}`, actor: email });
      return json(done);
    }
  }
  if (area === "batches") {
    need("finance");
    if (!a && method === "GET") return json(await listBatches(env, tree, access, unitId));
    if (!a && method === "POST") {
      const made = await createBatch(env, tree, access, unitId, await body(request), email);
      await record(env, { unitId, kind: "expense", recordId: made.id, action: "batch", summary: `Prepared payment batch ${made.number}: ${made.count} payment(s)`, actor: email });
      return json(made, 201);
    }
    if (a && !b && method === "GET") return json(await getBatch(env, tree, unitId, a));
    if (a && b === "file" && method === "GET") {
      const f = await batchFile(env, tree, unitId, a);
      await record(env, { unitId, kind: "expense", recordId: a, action: "batch", summary: `Downloaded the upload file for ${f.name.replace(/\.csv$/, "")}`, actor: email });
      return new Response(f.text, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${f.name}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
    }
    if (a && b === "paid" && method === "POST") {
      const done = await markBatchPaid(env, tree, access, unitId, a, email);
      await record(env, { unitId, kind: "expense", recordId: a, action: "batch", summary: `Marked payment batch ${done.number} paid: ${done.paid} paid${done.failed.length ? `, ${done.failed.length} could not be` : ""}`, actor: email });
      for (const item of done.items.filter((i) => i.result === "paid")) {
        const row = await env.DB.prepare("SELECT entity_id, number, requested_by FROM expenditures WHERE id = ?").bind(item.expenseId).first<{ entity_id: string; number: string | null; requested_by: string }>();
        if (!row) continue;
        await record(env, { unitId: row.entity_id, kind: "expense", recordId: item.expenseId, action: "pay", summary: `Paid ${row.number} in batch ${done.number}`, actor: email });
        await expenseNotices(env, tree, row.entity_id, { id: item.expenseId, number: row.number, status: "paid", requestedBy: row.requested_by }, email);
      }
      return json(done);
    }
    if (a && b === "cancel" && method === "POST") {
      const done = await cancelBatch(env, tree, unitId, a, email);
      await record(env, { unitId, kind: "expense", recordId: a, action: "batch", summary: `Cancelled payment batch ${done.number}`, actor: email });
      return json(done);
    }
  }
  if (area === "tax" && a === "wht-return" && method === "GET") {
    need("finance");
    return json(await whtReturn(env, tree, unitId, q.get("month") || new Date().toISOString().slice(0, 7)));
  }
  if (area === "tax" && a === "wht-payments" && method === "POST") {
    need("finance");
    const payload = await body(request);
    const done = await recordWhtPayment(env, tree, unitId, payload, email);
    await record(env, { unitId: tree.legalUnit(unitId).id, kind: "ledger", action: "wht", summary: `Recorded withholding tax paid to the GRA for ${done.month} (${String(payload.reference || "")})`, actor: email });
    return json(done, 201);
  }
  if (area === "cash" && a === "what-if" && method === "POST") {
    need("finance");
    const payload = await body(request);
    return json(await cashView(env, tree, access, unitId, payload.scope === "group" ? "group" : "company", parseWhatIf(payload.items)));
  }
  if (area === "scenarios") {
    need("finance");
    if (!a && method === "GET") return json(await listScenarios(env, tree, unitId));
    if ((!a && method === "POST") || (a && method === "PUT")) return json(await saveScenario(env, tree, unitId, await body(request), email, a || ""), a ? 200 : 201);
    if (a && method === "DELETE") return json(await removeScenario(env, tree, unitId, a));
  }
  if (area === "duties" && method === "GET") {
    const year = new Date().getUTCFullYear();
    return json(await dutiesReport(env, tree, access, unitId, q.get("from") || `${year}-01-01`, q.get("to") || new Date().toISOString().slice(0, 10)));
  }
  if (area === "reports" && a === "subscriptions") {
    if (method === "GET") return json(await mySubscriptions(env, tree, access, email, unitId));
    if (method === "PUT") return json(await setSubscription(env, tree, access, email, unitId, await body(request)));
  }
  if (area === "reports" && a === "send" && method === "POST") {
    const done = await sendReportNow(env, tree, access, email, unitId, (await body(request)).report);
    await record(env, { unitId: tree.legalUnit(unitId).id, kind: "ledger", action: "report", summary: `Sent themselves the ${String(done.report).replace("_", " ")} report`, actor: email });
    return json(done);
  }
  if (area === "presence" && method === "POST") return json(await heartbeat(env, email, await body(request)));
  if (area === "quotes") {
    if (!a && method === "GET") return json(await listQuotes(env, tree, unitId));
    need("staff");
    if (!a && method === "POST") return json(await createQuote(env, tree, unitId, email, await body(request)), 201);
    if (a && !b && method === "GET") return json(await getQuote(env, tree, unitId, a));
    if (a && !b && method === "PUT") return json(await updateQuote(env, tree, unitId, a, await body(request)));
    if (a && !b && method === "DELETE") return json(await deleteQuote(env, unitId, a));
    if (a && b && method === "POST") {
      if (b === "invoice") need("staff");
      const saved = await actOnQuote(env, tree, unitId, a, b, await body(request), email);
      const said: Record<string, string> = { send: `Sent quote ${saved.number}`, accept: `Marked quote ${saved.number} accepted`, decline: `Marked quote ${saved.number} declined`, invoice: `Made a draft invoice from quote ${saved.number}` };
      await record(env, { unitId, kind: "invoice", recordId: b === "invoice" && saved.invoice ? saved.invoice.id : a, action: `quote-${b}`, summary: said[b] || "Updated a quote", actor: email });
      return json(saved);
    }
  }
  if (area === "purchase-orders") {
    if (!a && method === "GET") return json(await listOrders(env, tree, unitId));
    need("staff");
    if (!a && method === "POST") return json(await saveOrder(env, tree, unitId, await body(request), email), 201);
    if (a && !b && method === "GET") return json(await getOrder(env, tree, unitId, a));
    if (a && !b && method === "PUT") return json(await saveOrder(env, tree, unitId, await body(request), email, a));
    if (a && b === "request" && method === "POST") {
      const done = await requestFromOrder(env, tree, unitId, a, email, role);
      await record(env, { unitId, kind: "expense", recordId: done.requestId, action: "fromOrder", summary: `Raised a payment request from purchase order ${done.order.number}`, actor: email });
      return json(done, 201);
    }
    if (a && b && method === "POST") {
      const saved = await actOnOrder(env, tree, access, unitId, a, b, await body(request), email);
      const said: Record<string, string> = { submit: "Sent a purchase order for approval", approve: `Approved purchase order ${saved.number}`, receive: `Marked ${saved.number} received`, close: `Closed ${saved.number}`, cancel: `Cancelled ${saved.number || "a draft purchase order"}` };
      await record(env, { unitId, kind: "purchase", recordId: a, action: b, summary: said[b] || "Updated a purchase order", actor: email });
      return json(saved);
    }
  }
  if (area === "petty") {
    if (!a && method === "GET") return json(await listBoxes(env, tree, access, unitId, email));
    if ((!a && method === "POST") || (a && !b && method === "PUT")) {
      const saved = await saveBox(env, tree, access, unitId, await body(request), email, a || "");
      await record(env, { unitId: tree.legalUnit(unitId).id, kind: "bank", recordId: saved.id, action: "petty", summary: `${a ? "Changed" : "Set up"} a petty cash box`, actor: email });
      return json(saved, a ? 200 : 201);
    }
    if (a && b === "entries" && method === "POST") {
      const payload = await body(request);
      const done = await addEntry(env, tree, access, unitId, a, payload, email);
      const said: Record<string, string> = { topup: "Topped up petty cash", spend: "Recorded a petty cash payment", count: `Counted petty cash${done.variance && Number(done.variance) ? ` (difference ${done.variance})` : ""}` };
      await record(env, { unitId: tree.legalUnit(unitId).id, kind: "bank", recordId: a, action: "petty", summary: said[String(payload.kind)] || "Petty cash", actor: email });
      return json(done, 201);
    }
  }
  if (area === "payroll") {
    need("finance");
    if (!a && method === "GET") return json(await payrollMonth(env, tree, unitId, q.get("month") || new Date().toISOString().slice(0, 7)));
    if (!a && method === "POST") {
      const done = await importPayroll(env, tree, unitId, await body(request), email);
      await record(env, { unitId: tree.legalUnit(unitId).id, kind: "ledger", recordId: done.id, action: "payroll", summary: `Imported the payroll for ${done.month}: ${done.totals.employees} employees (${done.journal})`, actor: email });
      return json(done, 201);
    }
    if (a === "payments" && method === "POST") {
      const payload = await body(request);
      const done = await recordPayrollPayment(env, tree, unitId, payload, email);
      await record(env, { unitId: tree.legalUnit(unitId).id, kind: "ledger", action: "payroll", summary: `Recorded ${String(payload.kind).replace("_", " ")} paid for ${done.month} (${String(payload.reference || "")})`, actor: email });
      return json(done, 201);
    }
    if (a && b === "reverse" && method === "POST") {
      const done = await reversePayroll(env, tree, unitId, a, email);
      await record(env, { unitId: tree.legalUnit(unitId).id, kind: "ledger", recordId: a, action: "payroll", summary: `Reversed the payroll for ${done.month}`, actor: email });
      return json(done);
    }
  }
  if (area === "books") {
    need("finance");
    const legalId = tree.legalUnit(unitId).id;
    const today = new Date().toISOString().slice(0, 10);
    const dateOr = (v: string | null, fallback: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : fallback);
    const group = q.get("scope") === "group";
    const books = async (to: string) => {
      if (!group) return entriesFor(env, tree, legalId, to);
      const companies = financeCompanies(tree, access);
      if (!companies.length) throw new InvoiceError("The group view needs the finance role on at least one company", 403);
      return groupEntries(env, tree, companies, to);
    };
    const name = group ? "The group, consolidated" : tree.get(legalId).legalName || tree.get(legalId).name;
    if (a === "accounts" && method === "GET") return json({ company: name, ...(await chartFor(env, legalId)), bankCode: undefined });
    if (a === "trial-balance" && method === "GET") {
      const to = dateOr(q.get("to"), today);
      const { entries, accounts } = await books(to);
      return json({ company: name, ...trialBalance(entries, accounts, to) });
    }
    if (a === "pl" && method === "GET") {
      const to = dateOr(q.get("to"), today);
      const from = dateOr(q.get("from"), `${to.slice(0, 4)}-01-01`);
      const { entries, accounts } = await books(to);
      return json({ company: name, ...profitAndLoss(entries, accounts, from, to) });
    }
    if (a === "balance-sheet" && method === "GET") {
      const at = dateOr(q.get("at"), today);
      const { entries, accounts } = await books(at);
      return json({ company: name, ...balanceSheet(entries, accounts, at) });
    }
    if (a === "ledger" && method === "GET") {
      const to = dateOr(q.get("to"), today);
      const from = dateOr(q.get("from"), `${to.slice(0, 4)}-01-01`);
      const { entries, accounts } = await books(to);
      return json({ company: name, ...accountLedger(entries, accounts, q.get("code") || "", from, to) });
    }
    if (a === "journals" && !b && method === "GET") return json(await listJournals(env, legalId));
    if (a === "journals" && !b && method === "POST") {
      const made = await addJournal(env, tree, unitId, await body(request), email);
      await record(env, { unitId: legalId, kind: "ledger", recordId: made.id, action: "journal", summary: `Posted journal ${made.number}: ${made.memo}`, actor: email });
      return json(made, 201);
    }
    if (a === "journals" && b && c === "reverse" && method === "POST") {
      const made = await reverseJournal(env, tree, unitId, b, await body(request), email);
      await record(env, { unitId: legalId, kind: "ledger", recordId: made.id, action: "journal", summary: `Posted ${made.number}, ${made.memo}`, actor: email });
      return json(made, 201);
    }
    if (a === "audit-pack" && method === "GET") {
      const pack = await auditPack(env, tree, unitId, dateOr(q.get("from"), `${today.slice(0, 4)}-01-01`), dateOr(q.get("to"), today), email);
      await record(env, { unitId: legalId, kind: "ledger", action: "auditPack", summary: `Downloaded the audit pack ${pack.name}`, actor: email });
      return new Response(pack.bytes, { headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${pack.name}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
    }
    if (a === "export" && method === "GET") {
      const f = await exportBooks(env, tree, legalId, q.get("format") || "generic", dateOr(q.get("from"), `${today.slice(0, 4)}-01-01`), dateOr(q.get("to"), today));
      await record(env, { unitId: legalId, kind: "ledger", action: "export", summary: `Exported the books for accounting software (${f.name})`, actor: email });
      return new Response(f.text, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${f.name}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
    }
    if (a === "adjustments" && !b && method === "GET") return json(await listAdjustments(env, tree, unitId));
    if (a === "adjustments" && !b && method === "POST") {
      const made = await addAdjustment(env, tree, unitId, await body(request), email);
      await record(env, { unitId: legalId, kind: "ledger", recordId: made.id, action: made.kind, summary: `Added ${made.kind === "accrual" ? "an accrual" : `a prepayment over ${made.months} months`}: ${made.memo}`, actor: email });
      return json(made, 201);
    }
    if (a === "adjustments" && b && c === "stop" && method === "POST") {
      const done = await stopPrepayment(env, tree, unitId, b, email);
      await record(env, { unitId: legalId, kind: "ledger", recordId: b, action: "prepayment", summary: `Stopped the prepayment ${done.memo} and released the rest`, actor: email });
      return json(done);
    }
    if (a === "assets" && !b && method === "GET") return json(await listAssets(env, tree, unitId));
    if (a === "assets" && !b && method === "POST") {
      const made = await addAsset(env, tree, unitId, await body(request), email);
      await record(env, { unitId: legalId, kind: "ledger", recordId: made.id, action: "asset", summary: `Added a fixed asset (${made.journal})`, actor: email });
      return json(made, 201);
    }
    if (a === "assets" && b === "depreciate" && method === "POST") {
      const done = await runDepreciation(env, tree, unitId, String((await body(request)).month || ""), email);
      await record(env, { unitId: legalId, kind: "ledger", action: "depreciation", summary: `Charged depreciation for ${done.month}: ${done.total} on ${done.assets} asset(s) (${done.journal})`, actor: email });
      return json(done, 201);
    }
    if (a === "assets" && b && c === "dispose" && method === "POST") {
      const done = await disposeAsset(env, tree, unitId, b, await body(request), email);
      await record(env, { unitId: legalId, kind: "ledger", recordId: b, action: "asset", summary: `Disposed of a fixed asset (${done.journal})`, actor: email });
      return json(done);
    }
    if (a === "periods" && method === "GET") return json(await listPeriods(env, tree, unitId, Number(q.get("year")) || Number(today.slice(0, 4))));
    if (a === "periods" && method === "POST") {
      const payload = await body(request);
      const done = await setPeriod(env, tree, access, unitId, payload, email);
      await record(env, { unitId: legalId, kind: "period", action: String(payload.action), summary: `${payload.action === "close" ? "Closed" : "Reopened"} ${String(payload.month)}${payload.note ? `: ${String(payload.note).slice(0, 120)}` : ""}`, actor: email });
      return json(done);
    }
  }
  if (area === "tax" && a === "vat-return" && method === "GET") {
    need("finance");
    return json(await vatReturn(env, tree, unitId, q.get("month") || new Date().toISOString().slice(0, 7)));
  }
  if (area === "clients" && a === "balances" && method === "GET") return json(await clientBalances(env, unitId));
  if (area === "clients" && a === "statement" && method === "GET") {
    const year = new Date().getUTCFullYear();
    return json(await clientStatement(env, unitId, q.get("client") || "", q.get("from") || `${year}-01-01`, q.get("to") || new Date().toISOString().slice(0, 10)));
  }
  if (area === "suppliers") {
    if (!a && method === "GET") return json(await listSuppliers(env, tree, unitId, q.get("all") === "1"));
    if ((!a && method === "POST") || (a && method === "PUT")) {
      need("finance");
      const payload = await body(request);
      const saved = await saveSupplier(env, tree, unitId, { ...payload, id: a || "" }, email);
      await record(env, { unitId, kind: "supplier", recordId: saved.id, action: a ? "update" : "add", summary: `${a ? "Updated" : "Added"} supplier ${saved.name}${saved.active ? "" : " (inactive)"}`, actor: email });
      return json(saved, a ? 200 : 201);
    }
  }
  if (area === "withholding") {
    need("finance");
    if (!a && method === "GET") return json(await withholdingRegister(env, tree, unitId, q.get("month") || new Date().toISOString().slice(0, 7)));
    if (a && b === "certificate" && method === "GET") return json(await certificateFor(env, tree, unitId, a));
  }
  if (area === "bank") {
    need("finance");
    if (a === "accounts" && !b && method === "GET") return json(await listAccounts(env, tree, unitId));
    if (a === "accounts" && !b && method === "POST") {
      const saved = await saveAccount(env, tree, unitId, await body(request), email);
      await record(env, { unitId, kind: "bank", recordId: saved.id, action: "add", summary: `Added the account ${saved.name}`, actor: email });
      return json(saved, 201);
    }
    if (a === "accounts" && b && !c && method === "PUT") {
      const saved = await saveAccount(env, tree, unitId, await body(request), email, b);
      await record(env, { unitId, kind: "bank", recordId: b, action: "update", summary: `Updated the account ${saved.name}`, actor: email });
      return json(saved);
    }
    if (a === "accounts" && b && c === "lines" && method === "GET") return json(await listLines(env, tree, unitId, b, { show: q.get("show") || "", from: q.get("from") || "", to: q.get("to") || "" }));
    if (a === "accounts" && b && c === "import" && method === "POST") {
      const done = await importStatement(env, tree, unitId, b, await body(request), email);
      if ("added" in done) {
        await record(env, { unitId, kind: "bank", recordId: b, action: "import", summary: `Imported a statement: ${done.added} new lines, ${done.matched} matched`, actor: email });
        await reconcileExpenses(ctx, done.matchedExpenses || []);
      }
      return json(done);
    }
    if (a === "accounts" && b && c === "auto-match" && method === "POST") {
      const done = await autoMatch(env, tree, unitId, b, email);
      await reconcileExpenses(ctx, done.expenses);
      return json(done);
    }
    if (a === "lines" && b && c === "match" && method === "POST") {
      const done = await matchLine(env, tree, unitId, b, await body(request), email);
      if (done.kind === "expense" && done.matchId) await reconcileExpenses(ctx, [done.matchId]);
      return json(done);
    }
    if (a === "lines" && b && c === "unmatch" && method === "POST") return json(await unmatchLine(env, tree, unitId, b));
  }
  void role;
  return null;
}

/** Routes that act on the unit named in the X-Unit header. */
async function unitRoutes(ctx: Ctx, parts: string[], method: string): Promise<Response> {
  const { request, env, tree, access, email } = ctx;
  const unitId = request.headers.get("X-Unit") || "";
  const role = requireRole(access, unitId, "viewer");
  const need = (r: Role) => requireRole(access, unitId, r);
  const store = new Store(env, tree, unitId);

  const payables = await payablesRoutes(ctx, unitId, role, parts, method);
  if (payables) return payables;

  if (parts.length === 2) {
    const [, area] = parts;
    if (area === "bootstrap" && method === "GET") {
      const [settings, catalogue, clients, listing] = await Promise.all([store.settings(), store.catalogue(), store.listClients(), store.listInvoices()]);
      return json({
        settings,
        catalogue: catalogue.items,
        catalogueSource: catalogue.source,
        clients,
        invoices: listing.invoices,
        nextNumber: listing.nextNumber,
        invoicesTotal: listing.total,
        invoicesMore: listing.more,
        invoicesNext: listing.next,
        user: { email, role },
        unit: tree.get(unitId),
        units: listUnits(tree, access),
      });
    }
    if (area === "settings" && method === "GET") return json(await store.settings());
    if (area === "settings" && method === "PUT") {
      need("finance");
      const saved = await store.saveSettings(await body(request), email);
      await record(env, { unitId, kind: "settings", action: "save", summary: "Changed the unit's details", actor: email });
      return json(saved);
    }
    if (area === "quote" && method === "POST") return json(await store.preview(await body(request)));
    if (area === "invoices" && method === "GET") {
      const q = new URL(request.url).searchParams;
      return json(await store.listInvoices({ limit: Number(q.get("limit")) || undefined, before: q.get("before") || "", q: q.get("q") || "", status: q.get("status") || "", from: q.get("from") || "", to: q.get("to") || "", all: q.get("all") === "1" }));
    }
    if (area === "attachments") {
      const q = new URL(request.url).searchParams;
      const kind = parseKind(q.get("kind"));
      const recordId = q.get("record") || "";
      if (method === "GET") return json(await listAttachments(env, unitId, kind, recordId));
      if (method === "POST") {
        need("staff");
        const declared = Number(request.headers.get("Content-Length") || "0");
        if (declared > MAX_FILE_BYTES) throw new InvoiceError("Files can be up to 10 MB. Scan at a lower resolution or split the file.", 413);
        const bytes = new Uint8Array(await request.arrayBuffer());
        const asEvidence = kind === "expense"
          ? (name: string) => new Expenses(env, tree, unitId, email, role).act(recordId, { action: "addEvidence", evidence: { name, note: "Uploaded file" } })
          : undefined;
        const saved = await uploadAttachment(env, unitId, { kind, recordId, fileName: q.get("name"), bytes, by: email, asEvidence });
        await record(env, { unitId, kind, recordId, action: "attach", summary: "Added a file", actor: email });
        return json(saved, 201);
      }
    }
    if (area === "receipts" && method === "GET") {
      const q = new URL(request.url).searchParams;
      const year = new Date().getUTCFullYear();
      const from = /^\d{4}-\d{2}-\d{2}$/.test(q.get("from") || "") ? q.get("from")! : `${year}-01-01`;
      const to = /^\d{4}-\d{2}-\d{2}$/.test(q.get("to") || "") ? q.get("to")! : `${year}-12-31`;
      return json(await listForUnit(env, unitId, from, to));
    }
    if (area === "invoices" && method === "POST") {
      need("staff");
      return json(await store.create(), 201);
    }
    if (area === "clients" && method === "GET") return json({ clients: await store.listClients() });
    if (area === "clients" && method === "PUT") {
      need("staff");
      return json(await store.saveClient(await body(request)));
    }
    if (area === "icon" && method === "GET") return image(await resolveAsset(env, tree, unitId, "icon"));
    if (area === "logo" && method === "GET") return image(await resolveAsset(env, tree, unitId, "logo"));
    if (area === "vat" && method === "GET") {
      need("finance");
      const settings = await store.settings();
      if (!settings.onlineVatPayments) return json({ enabled: false });
      return json({ enabled: true, ...(await vatPosition(env, tree, unitId)) });
    }
    if (area === "invoice-requests" && method === "GET") return json(await new InvoiceRequests(env, tree, unitId, email, role).list());
    if (area === "invoice-requests" && method === "POST") {
      need("staff");
      return json(await new InvoiceRequests(env, tree, unitId, email, role).create(), 201);
    }
    if (area === "approval-rules" && method === "GET") return json(await readRules(env, tree, unitId));
    if (area === "approval-rules" && method === "PUT") {
      const saved = await saveRules(env, tree, access, unitId, await body(request), email);
      await record(env, { unitId, kind: "settings", action: "rules", summary: saved.own ? `Set approval rules by amount (${saved.tiers.length} tier${saved.tiers.length === 1 ? "" : "s"})` : "Removed this unit's own approval rules", actor: email });
      return json(saved);
    }
    if (area === "budget" && method === "GET") {
      const y = Number(new URL(request.url).searchParams.get("year"));
      return json(await readBudget(env, tree, unitId, Number.isInteger(y) && y >= 2020 && y <= 2100 ? y : undefined));
    }
    if (area === "budget" && method === "PUT") {
      need("finance");
      const saved = await saveBudget(env, unitId, email, await body(request));
      await record(env, { unitId, kind: "budget", action: "save", summary: `Changed the ${saved.year} budget`, actor: email });
      return json(saved);
    }
    if (area === "expenses" && method === "GET") return json(await new Expenses(env, tree, unitId, email, role).list());
    if (area === "expenses" && method === "POST") {
      need("staff");
      return json(await new Expenses(env, tree, unitId, email, role).create(), 201);
    }
  }
  if (parts.length === 3 && parts[1] === "vat" && parts[2] === "payments" && method === "POST") {
    need("finance");
    const settings = await store.settings();
    if (!settings.onlineVatPayments) throw new InvoiceError("Online VAT payment is turned off", 403);
    if (!settings.vatRegistered) throw new InvoiceError("Turn on VAT registration before recording a VAT payment", 409);
    const legal = tree.legalUnit(unitId);
    await recordVatPayment(env, legal.id, email, await body(request));
    return json(await vatPosition(env, tree, unitId), 201);
  }
  if (parts[1] === "attachments" && parts.length === 3 && method === "GET") return downloadAttachment(env, unitId, parts[2]);
  if (parts[1] === "attachments" && parts.length === 4 && parts[3] === "remove" && method === "POST") {
    need("staff");
    const removed = await removeAttachment(env, unitId, parts[2], email, ["finance", "admin"].includes(role));
    await record(env, { unitId, kind: removed.recordKind, recordId: removed.recordId, action: "remove-file", summary: "Removed a file", actor: email });
    return json(removed);
  }
  if (parts.length === 3 && parts[1] === "clients" && method === "DELETE") {
    need("staff");
    return json(await store.deleteClient(parts[2]));
  }
  if (parts.length >= 3 && parts[1] === "invoices") {
    const id = parts[2];
    const action = parts[3];
    if (!action) {
      if (method === "GET") return json(await store.get(id));
      if (method === "PUT") {
        need("staff");
        return json(await store.update(id, await body(request)));
      }
      if (method === "DELETE") {
        need("staff");
        await store.delete(id);
        return json({ deleted: id });
      }
    } else if (method === "POST") {
      if (action === "issue") {
        need("finance");
        const issued = await store.issue(id, email);
        await record(env, { unitId, kind: "invoice", recordId: id, action: "issue", summary: `Issued ${issued.number}`, actor: email });
        return json(issued);
      }
      if (action === "copy") {
        need("staff");
        return json(await store.copy(id), 201);
      }
      if (action === "payments" && !parts[4]) {
        need("finance");
        const got = await store.addPayment(id, await body(request), email);
        await record(env, { unitId, kind: "invoice", recordId: id, action: "payment", summary: `Recorded a payment on ${got.number}${got.status === "paid" ? ", now paid in full" : ""}`, actor: email });
        return json(got, 201);
      }
      if (action === "payments" && parts[4] && parts[5] === "reverse") {
        need("finance");
        const got = await store.reversePayment(id, parts[4], (await body(request)).reason, email);
        await record(env, { unitId, kind: "invoice", recordId: id, action: "reverse-payment", summary: `Reversed a payment on ${got.number}`, actor: email });
        return json(got);
      }
      if (action === "pay") {
        need("finance");
        const paid = await store.markPaid(id, await body(request), email);
        await record(env, { unitId, kind: "invoice", recordId: id, action: "pay", summary: `Marked ${paid.number} paid`, actor: email });
        return json(paid);
      }
      if (action === "void") {
        need("finance");
        const voided = await store.void(id);
        await record(env, { unitId, kind: "invoice", recordId: id, action: "void", summary: `Voided ${voided.number}`, actor: email });
        return json(voided);
      }
      if (action === "receipt") {
        need("finance");
        const got = await store.recordReceipt(id, (await body(request)).amountReceived, email);
        await record(env, { unitId, kind: "invoice", recordId: id, action: "receipt", summary: `Recorded a receipt on ${got.number}`, actor: email });
        return json(got);
      }
    }
  }
  if (parts.length >= 3 && parts[1] === "invoice-requests") {
    const requests = new InvoiceRequests(env, tree, unitId, email, role);
    const id = parts[2];
    const action = parts[3];
    if (!action && method === "GET") return json(await requests.get(id));
    if (!action && method === "PUT") {
      need("staff");
      return json(await requests.update(id, await body(request)));
    }
    if (method === "POST" && action === "submit") {
      need("staff");
      const saved = await requests.submit(id);
      await record(env, { unitId, kind: "request", recordId: id, action: "submit", summary: `Sent ${saved.number} to finance`, actor: email });
      await requestNotices(env, tree, unitId, saved, email);
      return json(saved);
    }
    if (method === "POST" && action === "act") {
      need("staff");
      const payload = await body(request);
      const saved = await requests.act(id, String(payload.action || ""), payload);
      const said: Record<string, string> = { accept: "Accepted", return: "Sent back", decline: "Declined", draftInvoice: "Drafted the invoice for", delivered: "Marked the work delivered on", close: "Closed", reopen: "Reopened" };
      await record(env, { unitId, kind: "request", recordId: id, action: String(payload.action || ""), summary: `${said[String(payload.action)] || "Answered"} ${saved.number}`, actor: email });
      await requestNotices(env, tree, unitId, saved, email);
      return json(saved);
    }
  }
  if (parts.length >= 3 && parts[1] === "expenses") {
    const id = parts[2];
    const action = parts[3];
    const expenses = new Expenses(env, tree, unitId, email, role);
    if (!action) {
      if (method === "GET") return json(await expenses.get(id));
      if (method === "PUT") {
        need("staff");
        return json(await expenses.update(id, await body(request)));
      }
      if (method === "DELETE") {
        need("staff");
        await expenses.delete(id);
        return json({ deleted: id });
      }
    } else if (method === "POST") {
      if (action === "submit") {
        need("staff");
        const saved = await expenses.submit(id, { opsRequired: Boolean((await body(request)).opsRequired) });
        await record(env, { unitId, kind: "expense", recordId: id, action: "submit", summary: `Submitted ${saved.number}`, actor: email });
        await expenseNotices(env, tree, unitId, saved, email);
        return json(saved);
      }
      if (action === "duplicate") {
        need("staff");
        return json(await expenses.duplicate(id), 201);
      }
      if (action === "act") {
        const payload = await body(request);
        // A sign-off is checked against the named signers instead of the role on the unit.
        if (payload.action !== "signOff") need("staff");
        const saved = await expenses.act(id, payload);
        const said: Record<string, string> = { submit: "Submitted", endorse: "Endorsed", review: "Reviewed", verify: "Verified", authorise: "Authorised", signOff: `Signed off (${String(payload.tier || "")})`, retire: "Recorded a retirement on", pay: "Paid", reconcile: "Reconciled", sendBack: "Sent back", reject: "Rejected", cancel: "Cancelled", addEvidence: "Added evidence to", fileEvidence: "Filed evidence on", awaitingEvidence: "Asked for evidence on" };
        await record(env, { unitId, kind: "expense", recordId: id, action: String(payload.action || ""), summary: `${said[String(payload.action)] || "Updated"} ${saved.number || "a draft"}`, actor: email });
        if (!["addEvidence", "fileEvidence", "retire"].includes(String(payload.action))) await expenseNotices(env, tree, unitId, saved, email);
        return json(saved);
      }
      if (action === "status") {
        need("staff");
        return json(await expenses.setStatus(id, String((await body(request)).status || "")));
      }
    }
  }
  return json({ error: "That address is not part of Centra" }, 404);
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  try {
    if (path === "/health" && request.method === "GET") return json({ ok: true });
    // The web app (centra.gileara.org): its home is the Home page; every other file is a static asset.
    // Centra's hub is the front door; each module has its own address.
    const MODULE_HOMES: Record<string, string> = { "/": "/hub.html", "/finance": "/dashboard.html", "/hr": "/hr.html", "/procurement": "/procurement.html" };
    const home = MODULE_HOMES[path.replace(/\/+$/, "") || "/"];
    if (env.ASSETS && home && request.method === "GET") return Response.redirect(new URL(home, request.url).toString(), 302);
    if (path === "/auth/code" && request.method === "POST") return await requestCode(request, env);
    if (path === "/auth/verify" && request.method === "POST") return await verifyCode(request, env);
    if (path === "/auth/dev" && request.method === "POST") return await devSignIn(request, env);
    if (path === "/auth/signout" && request.method === "POST") return await signOut(request, env);
    if (path === "/auth/passkey/options" && request.method === "POST") return json(await loginOptions(env, request));
    if (path === "/auth/passkey/verify" && request.method === "POST") return await passkeySignIn(request, env);
    if (path === "/auth/me" && request.method === "GET") {
      const session = await sessionOf(request, env);
      return session ? json({ email: session.email }) : json({ error: "Sign in first" }, 401);
    }
    // Public: a client paying an invoice from a payment link, and Paystack's webhook. No sign-in.
    if (path === "/webhooks/paystack" && request.method === "POST") return await paystackWebhook(request, env, await Tree.load(env));
    const pixel = /^\/o\/([0-9a-f]+)\.gif$/.exec(path);
    if (pixel && request.method === "GET") return await openPixel(env, pixel[1]);
    if (path.startsWith("/pay/api/")) {
      const ip = request.headers.get("CF-Connecting-IP") || "local";
      if (!allow(`pay:${ip}`, limitsFrom(env).publicPerIp, 60_000)) return json({ error: "Too many requests. Wait a minute and try again." }, 429);
      const [, , , token, step] = path.split("/");
      const tree = await Tree.load(env);
      if (!step && request.method === "GET") return json(await publicView(env, tree, token));
      if (step === "start" && request.method === "POST") return json(await startPayment(env, tree, token, await body(request)));
      if (step === "verify" && request.method === "GET") return json(await verifyPayment(env, tree, token, url.searchParams.get("ref") || ""));
      return json({ error: "Not found" }, 404);
    }
    if (path.startsWith("/api/")) {
      const session = await sessionOf(request, env);
      if (!session) return json({ error: "Sign in first" }, 401);
      const limits = limitsFrom(env);
      const write = request.method !== "GET" && request.method !== "HEAD";
      if (!allow(`r:${session.id}`, limits.reads, 60_000) || (write && !allow(`w:${session.id}`, limits.writes, 60_000))) {
        return json({ error: "Too many requests at once. Wait a minute and try again." }, 429);
      }
      const tree = await Tree.load(env);
      const access = await accessFor(env, tree, session.email);
      const ctx: Ctx = { request, env, email: session.email, sessionId: session.id, sessionEndsAt: session.expiresAt, tree, access };
      // Path parts arrive encoded (an office id "ceo@afh" as "ceo%40afh").
      const parts = path.split("/").filter(Boolean).map((p) => {
        try {
          return decodeURIComponent(p);
        } catch {
          return p;
        }
      });
      const method = request.method;
      const grouped = await groupRoutes(ctx, parts, method);
      if (grouped) return grouped;
      return await unitRoutes(ctx, parts, method);
    }
    if (env.ASSETS && (request.method === "GET" || request.method === "HEAD")) return env.ASSETS.fetch(request);
    return json({ error: "Not found" }, 404);
  } catch (error) {
    if (error instanceof InvoiceError) return json({ error: error.message }, error.status);
    console.error(error);
    const e = error as Error;
    await recordError(env, { source: "server", message: e?.message || String(error), detail: e?.stack || "", page: `${request.method} ${path}` });
    return json({ error: "Centra could not do that. Try again." }, 500);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const headers = cors(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    const response = await route(request, env);
    for (const [k, v] of Object.entries(headers)) response.headers.set(k, v);
    return response;
  },
  async scheduled(event: ScheduledController, env: Env): Promise<void> {
    // 06:00 in Accra (GMT): the daily digest. The other trigger is the nightly housekeeping.
    if (event.cron === DIGEST_CRON) {
      // Reminders first, so they are in this morning's digest; then the reports by email.
      await sendStaleReminders(env).catch((e) => console.error("stale reminders failed", e));
      await sendScheduledReports(env).catch((e) => console.error("scheduled reports failed", e));
      await sendDigests(env);
      return;
    }
    await cleanup(env);
    await pruneErrors(env).catch(() => undefined);
    await latestRates(env).catch(() => undefined);
    await runDueRecurring(env).catch((e) => console.error("recurring invoices failed", e));
    await clearPresence(env).catch(() => undefined);
    await runBackup(env).catch((e) => console.error("backup failed", e));
    await postDueReleases(env, await Tree.load(env), null).catch((e) => console.error("prepayment releases failed", e));
  },
} satisfies ExportedHandler<Env>;

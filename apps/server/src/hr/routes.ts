// Centra HR's routes, on Hono. Each request body is checked against @finance-desk/contracts.
import { DecideLeave, LeaveAdjustment, LeavePolicyInput, LeaveQuoteInput, LeaveTypeEdit, NewHoliday, NewLeaveRequest, RecordLeave } from "@finance-desk/contracts";
import { AskDetailChange, CONTRACT_TYPE_LABEL, ConfirmProbation, ContractEdit, DOCUMENT_CATEGORY_LABEL, DecideDetailChange, DocumentUpload, EmployeeDetails, EmploymentChange, NewContract, NewEmployee, OpenDocument, RENEWAL_LABEL, RenewalDecision } from "@finance-desk/contracts";
import { ASSET_STATUS_LABEL, AssignTask, CloseChecklist, IssueAsset, SettleAsset, StartExit, StartOnboarding, TASK_STATUS_LABEL, TaskUpdate, TemplateInput } from "@finance-desk/contracts";
import { BandInput, PAY_KIND_LABEL, PreparePayroll, ProposePay, RecordPay } from "@finance-desk/contracts";
import { AssignInvestigator, AttendanceSettingsInput, CASE_KIND_LABEL, CaseNote, Clock, CorrectAttendance, DecideCase, ImportAttendance, NewCase, OUTCOME_LABEL, ReportKey } from "@finance-desk/contracts";
import { AcknowledgeReview, AdvertDown, AdvertInput, CV_MAX_BYTES, InternalApply, PanelInput, ScoreInput, GoalInput, Hire, ManagerReview, MoveApplication, NewApplication, NewCycle, NewOffer, NewVacancy, OfferResponse, REVIEW_KIND_LABEL, SelfReview, STAGE_LABEL, StartProbationReviews, VacancyStatusChange } from "@finance-desk/contracts";
import { CONTRACT_DOC_KIND_LABEL, CancelContractDoc, ContractTemplateInput, DraftContractDoc, EditContractDoc, RecommendRenewal, SignContractDoc } from "@finance-desk/contracts";
import { BookPeople, CompleteBooking, CourseInput, DecideTraining, NeedInput, Nominate, SessionInput } from "@finance-desk/contracts";
import { DecideStudy, SetCosting } from "@finance-desk/contracts";
import { ActingInput, ApproveIntake, CreateIntakeInvite, CreateOrRotateCompanyLinkInput, DecideLineRequest, EndLine, MoveTeam, PositionInput, SetLine, ToggleCompanyLinkInput } from "@finance-desk/contracts";
import { InvoiceError } from "@finance-desk/core";
import { MAX_FILE_BYTES } from "../attachments";
import { Hono, type MiddlewareHandler } from "hono";
import { logActivity } from "../activity";
import { json } from "../http";
import { ctxWaitUntil, dispatchIntegrationEvent } from "../integrations";
import type { AppEnv } from "../hono";
import { valid, validValue } from "../hono";
import { moduleAccessFor, modulesOf } from "../modules";
import { addTemplate as addContractTemplate, cancelDoc, contractDoc, downloadAttachment, draftDoc, editDoc, editTemplate as editContractTemplate, listDocs, listTemplates, paperDoc, recommendRenewal, resendLink, signDoc, submitDoc, uploadAttachment, uploadSignedDoc } from "./contractdocs";
import { askChange, decideChange, listForHr, myChanges, withdrawChange } from "./changes";
import { addContract, confirmProbation, decideRenewal, dueForHr, editContract, openDocument, personnelFile, removeDocument, uploadDocument, verifyDocument } from "./files";
import { addHoliday, addPolicy, adjustLeave, askLeave, cancelLeave, decideLeave, editPolicy, editType, leaveApprovals, leaveCalendar, leaveSettings, myLeave, personLeave, quoteLeave, recordLeave, removeHoliday, removePolicy, withdrawLeave } from "./leave";
import { addTemplate, assignTask, autoOnboard, cancelChecklist, checklistSettings, completeChecklist, editTemplate, issueAsset, kindWord, lifecycleBoard, myTasks, personLifecycle, reasonWord, removeTemplate, settleAsset, startExit, startOnboarding, updateTask } from "./lifecycle";
import { decideFlow, flowView, hrApprovals, withdrawFlow } from "./flow";
import { addBand, editBand, paySettings, personPay, preparePayroll, previewPayroll, proposePay, recordPay, removeBand } from "./pay";
import { attendanceDay, clock, correctAttendance, importAttendance, myAttendance, saveAttendanceSettings } from "./attendance";
import { addCaseNote, assignInvestigator, caseView, closeCase, decideCase, listCases, raiseCase } from "./cases";
import { hrDashboard, hrReport } from "./insights";
import { applyInside, myCv, myInterviews, openCv, openRoles, recordScore, saveAdvert, setPanel, takeAdvertDown, withdrawMine } from "./hiring";
import { addApplication, askVacancy, hire, listVacancies, makeOffer, moveApplication, respondOffer, setVacancyStatus, vacancyView } from "./recruit";
import { acknowledge, addGoal, cancelReview, closeCycle, editGoal, myReviews, performanceBoard, personReviews, startCycle, startProbationReviews, submitManager, submitSelf } from "./reviews";
import { addCertificate, bookPeople, decideStudy, reportStudy, studyView, cancelBooking, completeBooking, decideBooking, decideNeed, dropNeed, myTraining, nominate, personTraining, raiseNeed, saveCourse, saveSession, trainingBoard } from "./training";
import { askLine, decideLine, endActing, endLine, linesView, moveTeam, myTeam, savePosition, setActing, setLine, withdrawLine } from "./lines";
import { personCosting, setCosting } from "./costing";
import { addEmployee, changeEmployment, employeeRecord, hrOptions, listEmployees, myRecord, updateEmployee } from "./people";
import { approveIntakeInvite, cancelIntakeInvite, createIntakeInvite, ensureOrRotateCompanyIntakeLink, listCompanyIntakeLinks, listIntakeInvites, toggleCompanyIntakeLink } from "./intake";

function requireHrModule(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const { env, tree, email, request, access: financeAccess } = c.get("ctx");
    const explicitUnit =
      c.req.query("entityId") ||
      c.req.query("unitId") ||
      c.req.query("entity") ||
      c.req.query("unit") ||
      request.headers.get("X-Unit") ||
      "";
    if (explicitUnit && tree.byId.has(explicitUnit)) {
      const mods = await modulesOf(env, tree, explicitUnit);
      if (!mods.hr) {
        throw new InvoiceError("Centra HR is switched off for this company", 403);
      }
      await next();
      return;
    }
    const modAccess = await moduleAccessFor(env, tree, email, "hr");
    const unitIds = modAccess.size ? [...modAccess.keys()] : [...financeAccess.keys()];
    if (unitIds.length > 0) {
      const legalIds = [...new Set(unitIds.filter((id) => tree.byId.has(id)).map((id) => tree.legalUnit(id).id))];
      let anyEnabled = false;
      for (const id of legalIds) {
        const mods = await modulesOf(env, tree, id);
        if (mods.hr) {
          anyEnabled = true;
          break;
        }
      }
      if (!anyEnabled) {
        throw new InvoiceError("Centra HR is switched off for your companies", 403);
      }
    }
    await next();
  };
}

export const hr = new Hono<AppEnv>();

hr.use("*", requireHrModule());

hr.get("/options", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await hrOptions(env, tree, email));
});

hr.get("/me", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await myRecord(env, tree, email));
});

// ---- positions and reporting lines (docs/HR-0.17-PLAN.md, section A) ----

hr.get("/lines", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await linesView(env, tree, email, c.req.query("entityId") || c.req.header("X-Unit") || undefined));
});

hr.post("/positions", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await savePosition(env, tree, email, null, await valid(request, PositionInput)), 201);
});

hr.put("/positions/:id", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await savePosition(env, tree, email, c.req.param("id"), await valid(request, PositionInput)));
});

hr.post("/lines", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await setLine(env, tree, email, await valid(request, SetLine)), 201);
});

hr.post("/lines/end", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await endLine(env, tree, email, await valid(request, EndLine)));
});

hr.post("/lines/move-team", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await moveTeam(env, tree, email, await valid(request, MoveTeam)));
});

hr.post("/acting", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await setActing(env, tree, email, await valid(request, ActingInput)), 201);
});

hr.post("/acting/:id/end", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await endActing(env, tree, email, c.req.param("id")));
});

hr.get("/team", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await myTeam(env, tree, email));
});

hr.post("/line-requests", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await askLine(env, tree, email, await valid(request, SetLine)), 201);
});

hr.post("/line-requests/:id/decide", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await decideLine(env, tree, email, c.req.param("id"), await valid(request, DecideLineRequest)));
});

hr.post("/line-requests/:id/withdraw", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await withdrawLine(env, tree, email, c.req.param("id")));
});

hr.get("/people", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await listEmployees(env, tree, email, { q: c.req.query("q"), unit: c.req.query("unit") || c.req.header("X-Unit") || undefined, status: c.req.query("status") }));
});

hr.post("/people", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const saved = await addEmployee(env, tree, email, await valid(request, NewEmployee));
  await logActivity(env, { unitId: saved.current?.entityId ?? null, kind: "hr", recordId: saved.id, action: "employee", summary: `Added ${saved.name} as employee ${saved.id} (${saved.current?.jobTitle ?? ""})`, actor: email });
  const onboarding = await autoOnboard(env, tree, email, saved.id);
  if (onboarding) await logActivity(env, { unitId: onboarding.entityId, kind: "hr", recordId: saved.id, action: "checklist", summary: `Started onboarding for ${saved.name} (${saved.id}) from ${onboarding.anchorOn}`, actor: email });
  const onboardUnitId = saved.current?.entityId;
  if (onboardUnitId) {
    const companyName = tree.byId.get(onboardUnitId)?.name ?? onboardUnitId;
    await dispatchIntegrationEvent(
      env,
      {
        entityId: onboardUnitId,
        event: "hr.staff_onboarded",
        title: `New staff onboarded: ${saved.name}`,
        description: `**${saved.name}** (${saved.id}) has been added to **${companyName}**.`,
        fields: [
          { name: "Staff ID", value: saved.id, inline: true },
          { name: "Job Title", value: saved.current?.jobTitle || "–", inline: true },
          { name: "Company", value: companyName, inline: true },
          { name: "Added by", value: email, inline: true },
        ],
        url: "/next/hr/people",
      },
      ctxWaitUntil(c),
    );
  }
  return json(saved, 201);
});

hr.get("/people/:id", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await employeeRecord(env, tree, email, c.req.param("id")));
});

hr.put("/people/:id", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const saved = await updateEmployee(env, tree, email, c.req.param("id"), await valid(request, EmployeeDetails));
  await logActivity(env, { unitId: saved.current?.entityId ?? null, kind: "hr", recordId: saved.id, action: "details", summary: `Changed the details of ${saved.name} (${saved.id})`, actor: email });
  return json(saved);
});

hr.post("/people/:id/employment", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const saved = await changeEmployment(env, tree, email, c.req.param("id"), await valid(request, EmploymentChange));
  const latest = saved.history[0];
  await logActivity(env, { unitId: latest?.entityId ?? null, kind: "hr", recordId: saved.id, action: "employment", summary: `Recorded a job change for ${saved.name} from ${latest?.effectiveFrom}: ${latest?.jobTitle}, ${latest?.entityName} (${latest?.reason})`, actor: email });
  return json(saved);
});

// People ask for changes to their own details; HR verifies them.
hr.get("/me/changes", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await myChanges(env, tree, email));
});

hr.post("/me/changes", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const saved = await askChange(env, tree, email, await valid(request, AskDetailChange));
  await logActivity(env, { unitId: null, kind: "hr", recordId: saved.employeeId, action: "detailsAsked", summary: `${saved.employeeName} asked HR to change ${Object.keys(saved.proposed).length} of their details`, actor: email });
  return json(saved, 201);
});

hr.post("/me/changes/:id/withdraw", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await withdrawChange(env, tree, email, c.req.param("id")));
});

hr.get("/changes", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await listForHr(env, tree, email));
});

hr.post("/changes/:id/decide", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const saved = await decideChange(env, tree, email, c.req.param("id"), await valid(request, DecideDetailChange));
  await logActivity(env, { unitId: null, kind: "hr", recordId: saved.employeeId, action: "detailsDecided", summary: `${saved.status === "approved" ? "Approved" : "Declined"} the change ${saved.employeeName} asked for to their details`, actor: email });
  return json(saved);
});

// Contracts and the personnel file (step 2).
hr.get("/people/:id/file", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await personnelFile(env, tree, email, c.req.param("id")));
});

hr.post("/people/:id/contracts", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { contract, record } = await addContract(env, tree, email, c.req.param("id"), await valid(request, NewContract));
  await logActivity(env, { unitId: record.current?.entityId ?? null, kind: "hr", recordId: record.id, action: "contract", summary: `Added a ${CONTRACT_TYPE_LABEL[contract.type].toLowerCase()} contract for ${record.name} from ${contract.startsOn}${contract.endsOn ? ` to ${contract.endsOn}` : ""}`, actor: email });
  return json(contract, 201);
});

hr.put("/contracts/:id", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { contract, record, extended } = await editContract(env, tree, email, c.req.param("id"), await valid(request, ContractEdit));
  await logActivity(env, { unitId: record.current?.entityId ?? null, kind: "hr", recordId: record.id, action: "contract", summary: extended ? `Changed the end of ${record.name}'s contract to ${contract.endsOn ?? "no end date"}` : `Corrected ${record.name}'s contract from ${contract.startsOn}`, actor: email });
  return json(contract);
});

hr.post("/contracts/:id/renewal", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { contract, record } = await decideRenewal(env, tree, email, c.req.param("id"), await valid(request, RenewalDecision));
  await logActivity(env, { unitId: record.current?.entityId ?? null, kind: "hr", recordId: record.id, action: "renewal", summary: `${record.name}'s contract ending ${contract.endsOn}: ${RENEWAL_LABEL[contract.renewal].toLowerCase()}`, actor: email });
  return json(contract);
});

hr.post("/contracts/:id/confirm-probation", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { contract, record } = await confirmProbation(env, tree, email, c.req.param("id"), await valid(request, ConfirmProbation));
  await logActivity(env, { unitId: record.current?.entityId ?? null, kind: "hr", recordId: record.id, action: "probation", summary: `Confirmed ${record.name}'s probation on ${contract.probationConfirmedOn}`, actor: email });
  return json(contract);
});

// The file is the request body; what it is comes in the query string.
hr.post("/people/:id/documents", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const input = validValue(c.req.query(), DocumentUpload);
  if (Number(request.headers.get("Content-Length") || "0") > MAX_FILE_BYTES) throw new InvoiceError("Files can be up to 10 MB. Scan at a lower resolution or split the file.", 413);
  const { document, record } = await uploadDocument(env, tree, email, c.req.param("id"), input, new Uint8Array(await request.arrayBuffer()));
  await logActivity(env, { unitId: record.current?.entityId ?? null, kind: "hr", recordId: record.id, action: "document", summary: `Added a document (${DOCUMENT_CATEGORY_LABEL[document.category].toLowerCase()}) to ${record.name}'s file`, actor: email });
  return json(document, 201);
});

hr.post("/documents/:id/file", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { reason } = await valid(request, OpenDocument);
  return openDocument(env, tree, email, c.req.param("id"), reason);
});

hr.post("/documents/:id/verify", async (c) => {
  const { env, tree, email } = c.get("ctx");
  const { document, record } = await verifyDocument(env, tree, email, c.req.param("id"));
  await logActivity(env, { unitId: record.current?.entityId ?? null, kind: "hr", recordId: record.id, action: "document", summary: `Verified a document (${DOCUMENT_CATEGORY_LABEL[document.category].toLowerCase()}) in ${record.name}'s file`, actor: email });
  return json(document);
});

hr.post("/documents/:id/remove", async (c) => {
  const { env, tree, email } = c.get("ctx");
  const { document, record } = await removeDocument(env, tree, email, c.req.param("id"));
  await logActivity(env, { unitId: record.current?.entityId ?? null, kind: "hr", recordId: record.id, action: "document", summary: `Removed a document (${DOCUMENT_CATEGORY_LABEL[document.category].toLowerCase()}) from ${record.name}'s file`, actor: email });
  return json(document);
});

// ---- capacity development (docs/HR-0.17-PLAN.md, section D) ----

hr.get("/training/me", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await myTraining(env, tree, email));
});

hr.get("/training", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await trainingBoard(env, tree, email));
});

hr.get("/people/:id/training", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await personTraining(env, tree, email, c.req.param("id")));
});

hr.post("/training/needs", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { person, need } = await raiseNeed(env, tree, email, await valid(request, NeedInput));
  await logActivity(env, { unitId: person.entityId, kind: "hr", recordId: person.id, action: "training", summary: `Raised a training need for ${person.name}: ${need.title}`, actor: email });
  return json(need, 201);
});

hr.post("/training/needs/:id/decide", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { person, need } = await decideNeed(env, tree, email, c.req.param("id"), await valid(request, DecideTraining));
  await logActivity(env, { unitId: person.entityId, kind: "hr", recordId: person.id, action: "training", summary: `${need.status === "agreed" ? "Agreed" : "Did not agree"} ${person.name}'s training need: ${need.title}`, actor: email });
  return json(need);
});

hr.post("/training/needs/:id/drop", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await dropNeed(env, tree, email, c.req.param("id")));
});

hr.post("/training/courses", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const course = await saveCourse(env, tree, email, null, await valid(request, CourseInput));
  await logActivity(env, { unitId: course.entityId, kind: "hr", recordId: course.id, action: "training", summary: `Added the course ${course.title}`, actor: email });
  return json(course, 201);
});

hr.put("/training/courses/:id", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const course = await saveCourse(env, tree, email, c.req.param("id"), await valid(request, CourseInput));
  await logActivity(env, { unitId: course.entityId, kind: "hr", recordId: course.id, action: "training", summary: `Changed the course ${course.title}`, actor: email });
  return json(course);
});

hr.post("/training/sessions", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await saveSession(env, tree, email, null, await valid(request, SessionInput)), 201);
});

hr.put("/training/sessions/:id", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await saveSession(env, tree, email, c.req.param("id"), await valid(request, SessionInput)));
});

hr.post("/training/sessions/:id/book", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { course, booked, session } = await bookPeople(env, tree, email, c.req.param("id"), await valid(request, BookPeople));
  if (booked.length) await logActivity(env, { unitId: course.entityId, kind: "hr", recordId: session.id, action: "training", summary: `Booked ${booked.join(", ")} on ${course.title} (${session.startsOn})`, actor: email });
  return json(session);
});

hr.post("/training/sessions/:id/nominate", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await nominate(env, tree, email, c.req.param("id"), await valid(request, Nominate)), 201);
});

hr.post("/training/bookings/:id/decide", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await decideBooking(env, tree, email, c.req.param("id"), await valid(request, DecideTraining)));
});

hr.post("/training/bookings/:id/complete", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { person, booking } = await completeBooking(env, tree, email, c.req.param("id"), await valid(request, CompleteBooking));
  await logActivity(env, { unitId: person.entityId, kind: "hr", recordId: person.id, action: "training", summary: `Recorded ${person.name} as ${booking.status === "attended" ? `attending ${booking.courseTitle} (${booking.outcome})` : `absent from ${booking.courseTitle}`}`, actor: email });
  return json(booking);
});

hr.post("/training/bookings/:id/cancel", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await cancelBooking(env, tree, email, c.req.param("id")));
});

// Self-paced courses: the certificate is the request body; the day finished, a note and the file name are in the query string.
hr.get("/training/study", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await studyView(env, tree, email));
});

hr.post("/training/courses/:id/report", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  if (Number(request.headers.get("Content-Length") || "0") > MAX_FILE_BYTES) throw new InvoiceError("Files can be up to 10 MB. Scan at a lower resolution or split the file.", 413);
  const saved = await reportStudy(env, tree, email, c.req.param("id"), { completedOn: c.req.query("completedOn") || "", note: c.req.query("note") || "", fileName: c.req.query("name") || "certificate" }, new Uint8Array(await request.arrayBuffer()));
  await logActivity(env, { unitId: null, kind: "hr", recordId: saved.employeeId, action: "training", summary: `${saved.employeeName} reported finishing ${saved.courseTitle}`, actor: email });
  return json(saved, 201);
});

hr.post("/training/study/:id/decide", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const input = await valid(request, DecideStudy);
  const saved = await decideStudy(env, tree, email, c.req.param("id"), input);
  await logActivity(env, { unitId: null, kind: "hr", recordId: saved.employeeId, action: "training", summary: `${input.decision === "verified" ? "Verified" : "Did not accept"} ${saved.employeeName}'s completion of ${saved.courseTitle}`, actor: email });
  return json(saved);
});

// The certificate is the request body; its name and expiry come in the query string.
hr.post("/training/bookings/:id/certificate", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  if (Number(request.headers.get("Content-Length") || "0") > MAX_FILE_BYTES) throw new InvoiceError("Files can be up to 10 MB. Scan at a lower resolution or split the file.", 413);
  const expires = c.req.query("expiresOn") || "";
  if (expires && !/^\d{4}-\d{2}-\d{2}$/.test(expires)) throw new InvoiceError("Use a date like 2026-12-03 for the expiry");
  const { record, booking } = await addCertificate(env, tree, email, c.req.param("id"), { name: c.req.query("name") || "", expiresOn: expires || null }, new Uint8Array(await request.arrayBuffer()));
  await logActivity(env, { unitId: record.current?.entityId ?? null, kind: "hr", recordId: record.id, action: "document", summary: `Added a certificate for ${booking.courseTitle} to ${record.name}'s file`, actor: email });
  return json(booking, 201);
});

// ---- contract documents (docs/HR-0.17-PLAN.md, section B) ----

hr.get("/contract-templates", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await listTemplates(env, tree, email, c.req.query("unit") || c.req.header("X-Unit") || undefined));
});

hr.post("/contract-templates", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const t = await addContractTemplate(env, tree, email, await valid(request, ContractTemplateInput));
  await logActivity(env, { unitId: t.entityId, kind: "hr", recordId: t.id, action: "contract-template", summary: `Added the contract template "${t.title}"`, actor: email });
  return json(t, 201);
});

hr.put("/contract-templates/:id", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const t = await editContractTemplate(env, tree, email, c.req.param("id"), await valid(request, ContractTemplateInput));
  await logActivity(env, { unitId: t.entityId, kind: "hr", recordId: t.id, action: "contract-template", summary: `Changed the contract template "${t.title}"`, actor: email });
  return json(t);
});

hr.get("/contract-docs", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await listDocs(env, tree, email, { employeeId: c.req.query("employeeId") || undefined, unitId: c.req.query("unit") || c.req.header("X-Unit") || undefined }));
});

hr.post("/people/:id/contract-docs", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const d = await draftDoc(env, tree, email, c.req.param("id"), await valid(request, DraftContractDoc));
  await logActivity(env, { unitId: d.entityId, kind: "hr", recordId: d.employeeId, action: "contract-doc", summary: `Drafted ${d.reference}, ${CONTRACT_DOC_KIND_LABEL[d.kind].toLowerCase()} for ${d.employeeName}`, actor: email });
  return json(d, 201);
});

hr.post("/people/:id/contract-docs/upload-signed", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  if (Number(request.headers.get("Content-Length") || "0") > MAX_FILE_BYTES) throw new InvoiceError("Files can be up to 10 MB. Scan at a lower resolution or split the file.", 413);
  const kind = (c.req.query("kind") || "new") as "new" | "renewal" | "amendment" | "termination" | "nda" | "policy" | "agreement";
  const d = await uploadSignedDoc(
    env,
    tree,
    email,
    c.req.param("id"),
    {
      kind,
      title: c.req.query("title") || "",
      roleType: c.req.query("roleType") || "",
      signedOn: c.req.query("signedOn") || "",
      contractType: (c.req.query("contractType") || undefined) as never,
      startsOn: c.req.query("startsOn") || null,
      endsOn: c.req.query("endsOn") || null,
      reason: c.req.query("reason") || "",
      fileName: c.req.query("name") || "signed-document.pdf",
    },
    new Uint8Array(await request.arrayBuffer()),
  );
  await logActivity(env, { unitId: d.entityId, kind: "hr", recordId: d.employeeId, action: "contract-doc", summary: `Uploaded signed ${CONTRACT_DOC_KIND_LABEL[d.kind].toLowerCase()} ${d.reference} (signed ${d.signedOn}) for ${d.employeeName}`, actor: email });
  return json(d, 201);
});

hr.get("/contract-docs/:id/attachment", async (c) => {
  const { env, tree, email } = c.get("ctx");
  const file = await downloadAttachment(env, tree, email, c.req.param("id"));
  return new Response(file.bytes, {
    headers: {
      "Content-Type": file.type,
      "Content-Disposition": `inline; filename="${file.name.replace(/"/g, "")}"`,
      "Cache-Control": "private, no-store",
    },
  });
});

hr.post("/contract-docs/:id/attachment", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  if (Number(request.headers.get("Content-Length") || "0") > MAX_FILE_BYTES) throw new InvoiceError("Files can be up to 10 MB.", 413);
  const d = await uploadAttachment(env, tree, email, c.req.param("id"), c.req.query("name") || "attachment.pdf", new Uint8Array(await request.arrayBuffer()));
  await logActivity(env, { unitId: d.entityId, kind: "hr", recordId: d.employeeId, action: "contract-doc", summary: `Attached "${d.attachment?.name || "file"}" to ${d.reference}`, actor: email });
  return json(d);
});

hr.get("/contract-docs/:id", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await contractDoc(env, tree, email, c.req.param("id")));
});

hr.put("/contract-docs/:id", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await editDoc(env, tree, email, c.req.param("id"), await valid(request, EditContractDoc)));
});

hr.post("/contract-docs/:id/submit", async (c) => {
  const { env, tree, email } = c.get("ctx");
  const d = await submitDoc(env, tree, email, c.req.param("id"));
  await logActivity(env, { unitId: d.entityId, kind: "hr", recordId: d.employeeId, action: "contract-doc", summary: `Sent ${d.reference} ${d.status === "approval" ? "for approval" : "for signature"}`, actor: email });
  return json(d);
});

hr.post("/contract-docs/:id/sign", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const d = await signDoc(env, tree, email, c.req.param("id"), await valid(request, SignContractDoc));
  await logActivity(env, { unitId: d.entityId, kind: "hr", recordId: d.employeeId, action: "contract-doc", summary: d.status === "signed" ? `Signed ${d.reference} for the company` : `Signed ${d.reference}`, actor: email });
  const companyName = tree.byId.get(d.entityId)?.name ?? d.entityId;
  await dispatchIntegrationEvent(
    env,
    {
      entityId: d.entityId,
      event: "hr.contract_signed",
      title: d.status === "signed" ? `Contract ${d.reference} fully signed` : `Contract ${d.reference} signed by employee`,
      description:
        d.status === "signed"
          ? `**${d.title}** (${d.reference}) has been countersigned for **${companyName}** and filed.`
          : `**${d.employeeName || d.employeeId}** signed **${d.title}** (${d.reference}), awaiting company countersignature.`,
      fields: [
        { name: "Reference", value: d.reference, inline: true },
        { name: "Employee", value: d.employeeName || d.employeeId, inline: true },
        { name: "Company", value: companyName, inline: true },
        { name: "Signed by", value: email, inline: true },
      ],
      url: "/next/hr/contracts",
    },
    ctxWaitUntil(c),
  );
  return json(d);
});

hr.post("/contract-docs/:id/cancel", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { reason } = await valid(request, CancelContractDoc);
  const d = await cancelDoc(env, tree, email, c.req.param("id"), reason);
  await logActivity(env, { unitId: d.entityId, kind: "hr", recordId: d.employeeId, action: "contract-doc", summary: `Cancelled ${d.reference}: ${reason}`, actor: email });
  return json(d);
});

hr.post("/contract-docs/:id/resend", async (c) => {
  const { env, tree, email } = c.get("ctx");
  const d = await resendLink(env, tree, email, c.req.param("id"));
  await logActivity(env, { unitId: d.entityId, kind: "hr", recordId: d.employeeId, action: "contract-doc", summary: `Sent a fresh signing link for ${d.reference}`, actor: email });
  return json(d);
});

// A copy signed on paper: the file is the body; the reason, signedOn date and file name come in the query string.
hr.post("/contract-docs/:id/paper", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  if (Number(request.headers.get("Content-Length") || "0") > MAX_FILE_BYTES) throw new InvoiceError("Files can be up to 10 MB. Scan at a lower resolution or split the file.", 413);
  const d = await paperDoc(
    env,
    tree,
    email,
    c.req.param("id"),
    { reason: c.req.query("reason") || "", name: c.req.query("name") || "", signedOn: c.req.query("signedOn") || undefined },
    new Uint8Array(await request.arrayBuffer()),
  );
  await logActivity(env, { unitId: d.entityId, kind: "hr", recordId: d.employeeId, action: "contract-doc", summary: `Filed ${d.reference} as signed on paper (${d.signedOn || "today"}): ${d.paperReason}`, actor: email });
  return json(d);
});

hr.post("/contracts/:id/recommend", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await recommendRenewal(env, tree, email, c.req.param("id"), await valid(request, RecommendRenewal)));
});

hr.get("/due", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await dueForHr(env, tree, email));
});

// Leave (step 3).
const year = (raw: string | undefined) => (raw && /^\d{4}$/.test(raw) ? Number(raw) : undefined);

hr.get("/leave/me", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await myLeave(env, tree, email, year(c.req.query("year"))));
});

hr.post("/leave/quote", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await quoteLeave(env, tree, email, await valid(request, LeaveQuoteInput)));
});

hr.post("/leave/requests", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { request: saved, person } = await askLeave(env, tree, email, await valid(request, NewLeaveRequest));
  await logActivity(env, { unitId: person.entityId, kind: "hr", recordId: person.id, action: "leaveAsked", summary: `${person.name} asked for ${saved.days} day${saved.days === 1 ? "" : "s"} of ${saved.typeName.toLowerCase()} (${saved.startsOn} to ${saved.endsOn})`, actor: email });
  return json(saved, 201);
});

hr.post("/leave/requests/:id/withdraw", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await withdrawLeave(env, tree, email, c.req.param("id")));
});

hr.post("/leave/requests/:id/cancel", async (c) => {
  const { env, tree, email } = c.get("ctx");
  const { request: saved, person } = await cancelLeave(env, tree, email, c.req.param("id"));
  await logActivity(env, { unitId: person.entityId, kind: "hr", recordId: person.id, action: "leaveCancelled", summary: `Cancelled ${person.name}'s ${saved.typeName.toLowerCase()} (${saved.startsOn} to ${saved.endsOn}); ${saved.days} days returned`, actor: email });
  return json(saved);
});

hr.post("/leave/requests/:id/decide", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { request: saved, person, type } = await decideLeave(env, tree, email, c.req.param("id"), await valid(request, DecideLeave));
  const what = saved.status === "approved" ? "Approved" : saved.status === "declined" ? "Declined" : "Approved a step of";
  await logActivity(env, { unitId: person.entityId, kind: "hr", recordId: person.id, action: "leaveDecided", summary: `${what} ${person.name}'s ${type.name.toLowerCase()} (${saved.startsOn} to ${saved.endsOn})`, actor: email });
  return json(saved);
});

hr.get("/leave/approvals", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await leaveApprovals(env, tree, email));
});

hr.get("/leave/calendar", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await leaveCalendar(env, tree, email, c.req.query("month") || ""));
});

hr.get("/people/:id/leave", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await personLeave(env, tree, email, c.req.param("id"), year(c.req.query("year"))));
});

hr.post("/people/:id/leave", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { request: r, person, type } = await recordLeave(env, tree, email, c.req.param("id"), await valid(request, RecordLeave));
  await logActivity(env, { unitId: person.entityId, kind: "hr", recordId: person.id, action: "leave", summary: `Recorded ${r.days} day${r.days === 1 ? "" : "s"} of ${type.name.toLowerCase()} for ${person.name} (${r.startsOn} to ${r.endsOn})`, actor: email });
  return json(r, 201);
});

hr.post("/people/:id/leave/adjust", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const input = await valid(request, LeaveAdjustment);
  const { leave, record, type } = await adjustLeave(env, tree, email, c.req.param("id"), input);
  await logActivity(env, { unitId: record.current?.entityId ?? null, kind: "hr", recordId: record.id, action: "leaveAdjusted", summary: `Adjusted ${record.name}'s ${type.name.toLowerCase()} for ${input.year} by ${input.days > 0 ? "+" : ""}${input.days} days: ${input.note}`, actor: email });
  return json(leave);
});

hr.get("/leave/settings", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await leaveSettings(env, tree, email, year(c.req.query("year"))));
});

hr.put("/leave/types/:id", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const saved = await editType(env, tree, email, c.req.param("id"), await valid(request, LeaveTypeEdit));
  await logActivity(env, { unitId: null, kind: "hr", recordId: saved.id, action: "leaveSettings", summary: `Changed the leave type ${saved.name}: ${saved.tracked ? `${saved.days} days a year` : saved.days ? `at most ${saved.days} days at a time` : "no limit"}${saved.paid ? "" : ", unpaid"}${saved.active ? "" : ", not offered"}`, actor: email });
  return json(saved);
});

hr.post("/leave/policies", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const saved = await addPolicy(env, tree, email, await valid(request, LeavePolicyInput));
  await logActivity(env, { unitId: saved.entityId, kind: "hr", recordId: saved.id, action: "leaveSettings", summary: `Added a leave policy: ${saved.typeId}, ${saved.entityName}${saved.category ? ` (${saved.category})` : ""}, ${saved.days} days ${saved.accrual}, carry over up to ${saved.carryOverMax}`, actor: email });
  return json(saved, 201);
});

hr.put("/leave/policies/:id", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const saved = await editPolicy(env, tree, email, c.req.param("id"), await valid(request, LeavePolicyInput));
  await logActivity(env, { unitId: saved.entityId, kind: "hr", recordId: saved.id, action: "leaveSettings", summary: `Changed a leave policy: ${saved.typeId}, ${saved.entityName}${saved.category ? ` (${saved.category})` : ""}, ${saved.days} days ${saved.accrual}, carry over up to ${saved.carryOverMax}`, actor: email });
  return json(saved);
});

hr.post("/leave/policies/:id/remove", async (c) => {
  const { env, tree, email } = c.get("ctx");
  const saved = await removePolicy(env, tree, email, c.req.param("id"));
  await logActivity(env, { unitId: saved.entityId, kind: "hr", recordId: saved.id, action: "leaveSettings", summary: `Removed the leave policy for ${saved.typeId}, ${saved.entityName}${saved.category ? ` (${saved.category})` : ""}`, actor: email });
  return json(saved);
});

hr.post("/leave/holidays", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const saved = await addHoliday(env, tree, email, await valid(request, NewHoliday));
  await logActivity(env, { unitId: saved.entityId, kind: "hr", recordId: saved.id, action: "leaveSettings", summary: `Added ${saved.name} on ${saved.day} (${saved.entityName})`, actor: email });
  return json(saved, 201);
});

hr.post("/leave/holidays/:id/remove", async (c) => {
  const { env, tree, email } = c.get("ctx");
  const saved = await removeHoliday(env, tree, email, c.req.param("id"));
  await logActivity(env, { unitId: saved.entityId, kind: "hr", recordId: saved.id, action: "leaveSettings", summary: `Removed ${saved.name} on ${saved.day} (${saved.entityName})`, actor: email });
  return json(saved);
});

// Onboarding and exit checklists, and assets held by staff (step 4).
hr.get("/people/:id/lifecycle", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await personLifecycle(env, tree, email, c.req.param("id")));
});

hr.post("/people/:id/onboarding", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const saved = await startOnboarding(env, tree, email, c.req.param("id"), await valid(request, StartOnboarding));
  await logActivity(env, { unitId: null, kind: "hr", recordId: saved.employeeId, action: "checklist", summary: `Started onboarding for ${saved.employeeName} (${saved.employeeId}) from ${saved.anchorOn}, ${saved.tasks.length} steps`, actor: email });
  return json(saved, 201);
});

hr.post("/people/:id/exit", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const saved = await startExit(env, tree, email, c.req.param("id"), await valid(request, StartExit));
  await logActivity(env, { unitId: null, kind: "hr", recordId: saved.employeeId, action: "checklist", summary: `Started the exit of ${saved.employeeName} (${saved.employeeId}): ${reasonWord(saved.reason)}, leaving ${saved.anchorOn}`, actor: email });
  return json(saved, 201);
});

hr.post("/checklists/:id/complete", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const saved = await completeChecklist(env, tree, email, c.req.param("id"), await valid(request, CloseChecklist));
  const summary = saved.kind === "exit" ? `Completed the exit of ${saved.employeeName} (${saved.employeeId}); left on ${saved.anchorOn}` : `Completed the onboarding of ${saved.employeeName} (${saved.employeeId})`;
  await logActivity(env, { unitId: null, kind: "hr", recordId: saved.employeeId, action: "checklist", summary, actor: email });
  return json(saved);
});

hr.post("/checklists/:id/cancel", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const saved = await cancelChecklist(env, tree, email, c.req.param("id"), await valid(request, CloseChecklist));
  await logActivity(env, { unitId: null, kind: "hr", recordId: saved.employeeId, action: "checklist", summary: `Cancelled the ${kindWord(saved.kind)} of ${saved.employeeName} (${saved.employeeId}): ${saved.closeNote}`, actor: email });
  return json(saved);
});

hr.put("/tasks/:id", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { task, checklist, subject } = await updateTask(env, tree, email, c.req.param("id"), await valid(request, TaskUpdate));
  await logActivity(env, { unitId: checklist.entityId, kind: "hr", recordId: subject.id, action: "checklistStep", summary: `${subject.name}'s ${kindWord(checklist.kind)}: "${task.title}" is ${TASK_STATUS_LABEL[task.status].toLowerCase()}${task.note ? ` (${task.note})` : ""}`, actor: email });
  return json(task);
});

hr.post("/tasks/:id/assign", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { task, checklist, subject } = await assignTask(env, tree, email, c.req.param("id"), await valid(request, AssignTask));
  await logActivity(env, { unitId: checklist.entityId, kind: "hr", recordId: subject.id, action: "checklistStep", summary: `${subject.name}'s ${kindWord(checklist.kind)}: "${task.title}" ${task.assignee ? `handed to ${task.assignee}` : "given back to its owner"}`, actor: email });
  return json(task);
});

hr.get("/tasks/me", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await myTasks(env, tree, email));
});

hr.get("/lifecycle", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await lifecycleBoard(env, tree, email));
});

hr.post("/people/:id/assets", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { asset, subject } = await issueAsset(env, tree, email, c.req.param("id"), await valid(request, IssueAsset));
  await logActivity(env, { unitId: subject.entityId, kind: "hr", recordId: subject.id, action: "asset", summary: `Issued ${asset.item}${asset.serial ? ` (${asset.serial})` : ""} to ${subject.name} on ${asset.issuedOn}`, actor: email });
  return json(asset, 201);
});

hr.post("/assets/:id/settle", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { asset, subject } = await settleAsset(env, tree, email, c.req.param("id"), await valid(request, SettleAsset));
  await logActivity(env, { unitId: subject.entityId, kind: "hr", recordId: subject.id, action: "asset", summary: `${asset.item} from ${subject.name}: ${ASSET_STATUS_LABEL[asset.status].toLowerCase()} on ${asset.settledOn}${asset.settleNote ? ` (${asset.settleNote})` : ""}`, actor: email });
  return json(asset);
});

hr.get("/checklists/settings", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await checklistSettings(env, tree, email));
});

hr.post("/checklists/templates", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const saved = await addTemplate(env, tree, email, await valid(request, TemplateInput));
  await logActivity(env, { unitId: saved.entityId, kind: "hr", recordId: saved.id, action: "checklistSettings", summary: `Added the ${kindWord(saved.kind)} step "${saved.title}" (${saved.entityName}, ${saved.ownerLabel})`, actor: email });
  return json(saved, 201);
});

hr.put("/checklists/templates/:id", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const saved = await editTemplate(env, tree, email, c.req.param("id"), await valid(request, TemplateInput));
  await logActivity(env, { unitId: saved.entityId, kind: "hr", recordId: saved.id, action: "checklistSettings", summary: `Changed the ${kindWord(saved.kind)} step "${saved.title}" (${saved.entityName}, ${saved.ownerLabel}, day ${saved.dueDays})`, actor: email });
  return json(saved);
});

hr.post("/checklists/templates/:id/remove", async (c) => {
  const { env, tree, email } = c.get("ctx");
  const saved = await removeTemplate(env, tree, email, c.req.param("id"));
  await logActivity(env, { unitId: saved.entityId, kind: "hr", recordId: saved.id, action: "checklistSettings", summary: `Removed the ${kindWord(saved.kind)} step "${saved.title}" (${saved.entityName})`, actor: email });
  return json(saved);
});

// Cost centres and loan arrangements on a person's record.
hr.get("/people/:id/costing", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await personCosting(env, tree, email, c.req.param("id")));
});

hr.put("/people/:id/costing", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const id = c.req.param("id");
  const saved = await setCosting(env, tree, email, id, await valid(request, SetCosting));
  const names = saved.current?.shares.map((s) => `${s.percent}% ${s.code}${s.loan ? " (loan)" : ""}`).join(", ") ?? "";
  await logActivity(env, { unitId: null, kind: "hr", recordId: id, action: "costing", summary: `Set the cost centres for ${id}: ${names}`, actor: email });
  return json(saved);
});

// Pay, salary bands, payroll from HR, and HR approvals (step 5).
hr.get("/people/:id/pay", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await personPay(env, tree, email, c.req.param("id"), c.req.query("reason") ?? ""));
});

hr.post("/people/:id/pay", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const input = await valid(request, RecordPay);
  const { pay, subject } = await recordPay(env, tree, email, c.req.param("id"), input);
  await logActivity(env, { unitId: subject.entityId, kind: "hr", recordId: subject.id, action: "pay", summary: `Recorded pay for ${subject.name} (${subject.id}) from ${input.effectiveFrom}: ${input.reason}`, actor: email });
  return json(pay, 201);
});

hr.post("/people/:id/pay-changes", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { flowId, subject, kind } = await proposePay(env, tree, email, c.req.param("id"), await valid(request, ProposePay));
  await logActivity(env, { unitId: subject.entityId, kind: "hr", recordId: subject.id, action: "payChange", summary: `Proposed a pay change (${PAY_KIND_LABEL[kind].toLowerCase()}) for ${subject.name} (${subject.id})`, actor: email });
  return json(await flowView(env, tree, email, flowId), 201);
});

hr.get("/pay/settings", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await paySettings(env, tree, email));
});

hr.post("/pay/bands", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const saved = await addBand(env, tree, email, await valid(request, BandInput));
  await logActivity(env, { unitId: saved.entityId, kind: "hr", recordId: saved.id, action: "payBands", summary: `Added the salary band for ${saved.grade} (${saved.entityName}): ${saved.min} to ${saved.max}`, actor: email });
  return json(saved, 201);
});

hr.put("/pay/bands/:id", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const saved = await editBand(env, tree, email, c.req.param("id"), await valid(request, BandInput));
  await logActivity(env, { unitId: saved.entityId, kind: "hr", recordId: saved.id, action: "payBands", summary: `Changed the salary band for ${saved.grade} (${saved.entityName}): ${saved.min} to ${saved.max}`, actor: email });
  return json(saved);
});

hr.post("/pay/bands/:id/remove", async (c) => {
  const { env, tree, email } = c.get("ctx");
  const saved = await removeBand(env, tree, email, c.req.param("id"));
  await logActivity(env, { unitId: saved.entityId, kind: "hr", recordId: saved.id, action: "payBands", summary: `Removed the salary band for ${saved.grade} (${saved.entityName})`, actor: email });
  return json(saved);
});

hr.get("/payroll", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await previewPayroll(env, tree, email, c.req.query("entity") ?? "", c.req.query("month") ?? ""));
});

hr.post("/payroll", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const input = await valid(request, PreparePayroll);
  const saved = await preparePayroll(env, tree, email, input.entityId, input.month);
  await logActivity(env, { unitId: saved.entityId, kind: "hr", recordId: `${saved.entityId}:${saved.month}`, action: "payroll", summary: `Prepared the payroll for ${saved.entityName}, ${saved.month}: ${saved.totals.employees} employees`, actor: email });
  return json(saved, 201);
});

hr.get("/approvals", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await hrApprovals(env, tree, email));
});

hr.post("/approvals/:id/decide", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const input = await valid(request, DecideLeave);
  const saved = await decideFlow(env, tree, email, c.req.param("id"), input);
  const decidedStep = [...saved.steps].reverse().find((s) => s.decisions.some((d) => d.by === email && d.decision === input.decision));
  await logActivity(env, { unitId: null, kind: "hr", recordId: saved.employeeId ?? saved.id, action: "approval", summary: `${input.decision === "approve" ? "Approved" : "Declined"} at "${decidedStep?.label ?? "the last step"}": ${saved.title}${input.note ? ` (${input.note})` : ""}`, actor: email });
  return json(saved);
});

hr.post("/approvals/:id/withdraw", async (c) => {
  const { env, tree, email } = c.get("ctx");
  const saved = await withdrawFlow(env, tree, email, c.req.param("id"));
  await logActivity(env, { unitId: null, kind: "hr", recordId: saved.employeeId ?? saved.id, action: "approval", summary: `Withdrew: ${saved.title}`, actor: email });
  return json(saved);
});

// Step 6: recruitment.

hr.get("/vacancies", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await listVacancies(env, tree, email));
});

hr.post("/vacancies", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { id, row } = await askVacancy(env, tree, email, await valid(request, NewVacancy));
  await logActivity(env, { unitId: row.entityId, kind: "hr", recordId: id, action: "vacancy", summary: `Asked for a vacancy: ${row.jobTitle}`, actor: email });
  return json(await vacancyView(env, tree, email, id), 201);
});

hr.get("/vacancies/:id", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await vacancyView(env, tree, email, c.req.param("id")));
});

hr.post("/vacancies/:id/status", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const input = await valid(request, VacancyStatusChange);
  const row = await setVacancyStatus(env, tree, email, c.req.param("id"), input);
  await logActivity(env, { unitId: row.entityId, kind: "hr", recordId: row.id, action: "vacancy", summary: `Set the vacancy ${row.jobTitle} to ${input.status.replace("_", " ")}${input.note ? ` (${input.note})` : ""}`, actor: email });
  return json(await vacancyView(env, tree, email, row.id));
});

hr.post("/vacancies/:id/applications", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { vac, application, name } = await addApplication(env, tree, email, c.req.param("id"), await valid(request, NewApplication));
  await logActivity(env, { unitId: vac.entityId, kind: "hr", recordId: vac.id, action: "candidate", summary: `Added ${name} as a candidate for ${vac.jobTitle}`, actor: email });
  return json(application, 201);
});

hr.post("/applications/:id/move", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const input = await valid(request, MoveApplication);
  const { vac, application } = await moveApplication(env, tree, email, c.req.param("id"), input);
  await logActivity(env, { unitId: vac.entityId, kind: "hr", recordId: vac.id, action: "candidate", summary: `Moved ${application.name} to ${STAGE_LABEL[input.stage].toLowerCase()} for ${vac.jobTitle}`, actor: email });
  return json(application);
});

hr.post("/applications/:id/offers", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { vac, name, offer } = await makeOffer(env, tree, email, c.req.param("id"), await valid(request, NewOffer));
  await logActivity(env, { unitId: vac.entityId, kind: "hr", recordId: vac.id, action: "offer", summary: `Drafted an offer to ${name} for ${vac.jobTitle}`, actor: email });
  return json(offer, 201);
});

hr.post("/offers/:id/respond", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const input = await valid(request, OfferResponse);
  const { vac, offer } = await respondOffer(env, tree, email, c.req.param("id"), input);
  await logActivity(env, { unitId: vac.entityId, kind: "hr", recordId: vac.id, action: "offer", summary: `Recorded that the offer for ${vac.jobTitle} was ${input.answer === "accepted" ? "accepted" : "turned down"}`, actor: email });
  return json(offer);
});

hr.post("/applications/:id/hire", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { record, vac, contract } = await hire(env, tree, email, c.req.param("id"), await valid(request, Hire));
  await logActivity(env, { unitId: vac.entityId, kind: "hr", recordId: record.id, action: "hire", summary: `Hired ${record.name} (${record.id}) as ${vac.jobTitle}${contract ? `; ${contract} sent to sign` : ""}`, actor: email });
  return json(record, 201);
});

// 0.17 step 3: the advert, Open roles, CVs and the interview panel.

hr.put("/vacancies/:id/advert", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const input = await valid(request, AdvertInput);
  const { row, published } = await saveAdvert(env, tree, email, c.req.param("id"), input);
  await logActivity(env, { unitId: row.entityId, kind: "hr", recordId: row.id, action: "vacancy", summary: `${published ? "Published" : "Saved"} the advert for ${row.jobTitle}`, actor: email });
  return json(await vacancyView(env, tree, email, row.id));
});

hr.post("/vacancies/:id/advert/down", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { note } = await valid(request, AdvertDown);
  const row = await takeAdvertDown(env, tree, email, c.req.param("id"), note);
  await logActivity(env, { unitId: row.entityId, kind: "hr", recordId: row.id, action: "vacancy", summary: `Took down the advert for ${row.jobTitle}${note ? ` (${note})` : ""}`, actor: email });
  return json(await vacancyView(env, tree, email, row.id));
});

hr.post("/applications/:id/cv", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return openCv(env, tree, email, c.req.param("id"));
});

hr.post("/applications/:id/panel", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { vac, application } = await setPanel(env, tree, email, c.req.param("id"), await valid(request, PanelInput));
  await logActivity(env, { unitId: vac.entityId, kind: "hr", recordId: vac.id, action: "candidate", summary: `Named the interview panel for ${application.name} (${vac.jobTitle})`, actor: email });
  return json(application);
});

hr.get("/open-roles", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await openRoles(env, tree, email));
});

hr.post("/open-roles/:id/apply", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { note } = await valid(request, InternalApply);
  const { vac, name } = await applyInside(env, tree, email, c.req.param("id"), note);
  await logActivity(env, { unitId: vac.entityId, kind: "hr", recordId: vac.id, action: "candidate", summary: `${name} applied for ${vac.jobTitle} from Open roles`, actor: email });
  return json(await openRoles(env, tree, email), 201);
});

// The CV is the body; its file name comes in the query string.
hr.post("/my-applications/:id/cv", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  if (Number(request.headers.get("Content-Length") || "0") > CV_MAX_BYTES) {
    throw new InvoiceError("CVs can be up to 5 MB", 413);
  }
  await myCv(env, email, c.req.param("id"), c.req.query("name") || "", new Uint8Array(await request.arrayBuffer()));
  return json(await openRoles(env, tree, email));
});

hr.post("/my-applications/:id/withdraw", async (c) => {
  const { env, tree, email } = c.get("ctx");
  await withdrawMine(env, email, c.req.param("id"));
  return json(await openRoles(env, tree, email));
});

hr.get("/interviews", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await myInterviews(env, tree, email));
});

hr.post("/interviews/:id", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { vac } = await recordScore(env, tree, email, c.req.param("id"), await valid(request, ScoreInput));
  await logActivity(env, { unitId: vac.entityId, kind: "hr", recordId: vac.id, action: "candidate", summary: `Recorded an interview score for ${vac.jobTitle}`, actor: email });
  return json(await myInterviews(env, tree, email));
});

// Step 6: performance.

hr.get("/reviews/me", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await myReviews(env, tree, email));
});

hr.get("/performance", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await performanceBoard(env, tree, email));
});

hr.post("/review-cycles", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { cycle, started, skipped } = await startCycle(env, tree, email, await valid(request, NewCycle));
  await logActivity(env, { unitId: cycle.entityId, kind: "hr", recordId: cycle.id, action: "reviewCycle", summary: `Started ${cycle.title}: ${started} reviews${skipped.length ? `; ${skipped.length} without a line manager left out` : ""}`, actor: email });
  return json(cycle, 201);
});

hr.post("/review-cycles/:id/close", async (c) => {
  const { env, tree, email } = c.get("ctx");
  const cycle = await closeCycle(env, tree, email, c.req.param("id"));
  await logActivity(env, { unitId: cycle.entityId, kind: "hr", recordId: cycle.id, action: "reviewCycle", summary: `Closed ${cycle.title}`, actor: email });
  return json(cycle);
});

hr.get("/people/:id/reviews", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await personReviews(env, tree, email, c.req.param("id")));
});

hr.post("/people/:id/probation-reviews", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { subject, reviews } = await startProbationReviews(env, tree, email, c.req.param("id"), await valid(request, StartProbationReviews));
  await logActivity(env, { unitId: subject.entityId, kind: "hr", recordId: subject.id, action: "review", summary: `Set up probation reviews for ${subject.name} (${subject.id})`, actor: email });
  return json({ reviews }, 201);
});

hr.post("/reviews/:id/self", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await submitSelf(env, tree, email, c.req.param("id"), await valid(request, SelfReview)));
});

hr.post("/reviews/:id/manager", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const { subject, review } = await submitManager(env, tree, email, c.req.param("id"), await valid(request, ManagerReview));
  await logActivity(env, { unitId: subject.entityId, kind: "hr", recordId: subject.id, action: "review", summary: `Handed in the ${REVIEW_KIND_LABEL[review.kind].toLowerCase()} for ${subject.name}`, actor: email });
  return json(review);
});

hr.post("/reviews/:id/acknowledge", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await acknowledge(env, tree, email, c.req.param("id"), await valid(request, AcknowledgeReview)));
});

hr.post("/reviews/:id/cancel", async (c) => {
  const { env, tree, email } = c.get("ctx");
  const { subject, review } = await cancelReview(env, tree, email, c.req.param("id"));
  await logActivity(env, { unitId: subject.entityId, kind: "hr", recordId: subject.id, action: "review", summary: `Cancelled the ${REVIEW_KIND_LABEL[review.kind].toLowerCase()} for ${subject.name}`, actor: email });
  return json(review);
});

hr.post("/goals", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await addGoal(env, tree, email, await valid(request, GoalInput)), 201);
});

hr.put("/goals/:id", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await editGoal(env, tree, email, c.req.param("id"), await valid(request, GoalInput)));
});

// Step 7: cases. Responses after a change don't ask a vault holder for a reason again.

hr.get("/cases", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await listCases(env, tree, email));
});

hr.post("/cases", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const row = await raiseCase(env, tree, email, await valid(request, NewCase));
  await logActivity(env, { unitId: row.entityId, kind: "hr", recordId: row.id, action: "case", summary: `Raised ${CASE_KIND_LABEL[row.kind].toLowerCase()} case ${row.ref}`, actor: row.anonymous ? "anonymous" : email });
  return json(await caseView(env, tree, email, row.id, "", true), 201);
});

hr.get("/cases/:id", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await caseView(env, tree, email, c.req.param("id"), c.req.query("reason") ?? ""));
});

hr.post("/cases/:id/investigator", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const row = await assignInvestigator(env, tree, email, c.req.param("id"), await valid(request, AssignInvestigator));
  await logActivity(env, { unitId: row.entityId, kind: "hr", recordId: row.id, action: "case", summary: `Named the investigator for ${row.ref}`, actor: email });
  return json(await caseView(env, tree, email, row.id, "", true));
});

hr.post("/cases/:id/notes", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const row = await addCaseNote(env, tree, email, c.req.param("id"), await valid(request, CaseNote));
  return json(await caseView(env, tree, email, row.id, "", true));
});

hr.post("/cases/:id/decide", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const input = await valid(request, DecideCase);
  const row = await decideCase(env, tree, email, c.req.param("id"), input);
  await logActivity(env, { unitId: row.entityId, kind: "hr", recordId: row.id, action: "case", summary: `Decided ${row.ref}: ${OUTCOME_LABEL[input.outcomeKind].toLowerCase()}`, actor: email });
  return json(await caseView(env, tree, email, row.id, "", true));
});

hr.post("/cases/:id/close", async (c) => {
  const { env, tree, email } = c.get("ctx");
  const row = await closeCase(env, tree, email, c.req.param("id"));
  await logActivity(env, { unitId: row.entityId, kind: "hr", recordId: row.id, action: "case", summary: `Closed ${row.ref}`, actor: email });
  return json(await caseView(env, tree, email, row.id, "", true));
});

// Step 7: attendance.

hr.get("/attendance/me", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await myAttendance(env, tree, email));
});

hr.post("/attendance/clock", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await clock(env, tree, email, await valid(request, Clock)));
});

hr.get("/attendance", async (c) => {
  const { env, tree, email } = c.get("ctx");
  const day = c.req.query("day") || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new InvoiceError("Use a date like 2026-12-03");
  return json(await attendanceDay(env, tree, email, day));
});

hr.post("/attendance/correct", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const input = await valid(request, CorrectAttendance);
  const { subject, entry } = await correctAttendance(env, tree, email, input);
  await logActivity(env, { unitId: subject.entityId, kind: "hr", recordId: subject.id, action: "attendance", summary: `Corrected ${subject.name}'s attendance on ${input.day}: ${input.note}`, actor: email });
  return json(entry);
});

hr.post("/attendance/import", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const result = await importAttendance(env, tree, email, (await valid(request, ImportAttendance)).csv);
  await logActivity(env, { unitId: null, kind: "hr", action: "attendance", summary: `Imported attendance: ${result.saved} days saved, ${result.skipped.length} rows skipped`, actor: email });
  return json(result);
});

hr.put("/attendance/settings", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const input = await valid(request, AttendanceSettingsInput);
  const saved = await saveAttendanceSettings(env, tree, email, input);
  await logActivity(env, { unitId: input.entityId, kind: "hr", action: "attendance", summary: `Set working hours to ${input.workStart}-${input.workEnd} with ${input.graceMinutes} minutes' grace`, actor: email });
  return json(saved);
});

// Step 7: the HR dashboard and reports.

hr.get("/dashboard", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await hrDashboard(env, tree, email, undefined, c.req.query("unit") || c.req.header("X-Unit") || undefined));
});

hr.get("/reports/:key", async (c) => {
  const { env, tree, email } = c.get("ctx");
  const key = ReportKey.safeParse(c.req.param("key"));
  if (!key.success) throw new InvoiceError("There is no such report", 404);
  return json(await hrReport(env, tree, email, key.data, { from: c.req.query("from"), to: c.req.query("to") }));
});

// Self-service staff data intake invites and HR approval queue.
hr.get("/intake", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await listIntakeInvites(env, tree, email, c.req.query("unit") || c.req.header("X-Unit") || undefined));
});

hr.post("/intake", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const input = await valid(request, CreateIntakeInvite);
  const created = await createIntakeInvite(env, tree, email, input);
  await logActivity(env, { unitId: input.entityId, kind: "hr", recordId: created.invite.id, action: "intake", summary: `Invited ${input.firstName} ${input.lastName} (${input.email}) to fill in their staff details`, actor: email });
  return json(created, 201);
});

hr.post("/intake/:id/cancel", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await cancelIntakeInvite(env, tree, email, c.req.param("id")));
});

hr.post("/intake/:id/approve", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const input = await valid(request, ApproveIntake);
  const approved = await approveIntakeInvite(env, tree, email, c.req.param("id"), input);
  await logActivity(env, { unitId: input.entityId, kind: "hr", recordId: approved.employee.id, action: "intake", summary: `Approved ${approved.employee.name}'s intake form and created ${approved.employee.id}`, actor: email });
  const companyName = tree.byId.get(input.entityId)?.name ?? input.entityId;
  await dispatchIntegrationEvent(
    env,
    {
      entityId: input.entityId,
      event: "hr.staff_onboarded",
      title: `Staff onboarding approved: ${approved.employee.name}`,
      description: `Self-service intake approved for **${approved.employee.name}** (${approved.employee.id}) at **${companyName}**.`,
      fields: [
        { name: "Staff ID", value: approved.employee.id, inline: true },
        { name: "Job Title", value: approved.employee.current?.jobTitle || input.jobTitle || "–", inline: true },
        { name: "Company", value: companyName, inline: true },
        { name: "Approved by", value: email, inline: true },
      ],
      url: "/next/hr/people",
    },
    ctxWaitUntil(c),
  );
  return json(approved, 201);
});

hr.get("/intake/companies", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await listCompanyIntakeLinks(env, tree, email));
});

hr.post("/intake/companies", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const input = await valid(request, CreateOrRotateCompanyLinkInput);
  const result = await ensureOrRotateCompanyIntakeLink(env, tree, email, input.entityId, input.rotate);
  await logActivity(env, {
    unitId: input.entityId,
    kind: "hr",
    recordId: input.entityId,
    action: "intake",
    summary: input.rotate ? `Rotated the company onboarding link for ${result.record.entityName}` : `Created the company onboarding link for ${result.record.entityName}`,
    actor: email,
  });
  return json(result, input.rotate ? 200 : 201);
});

hr.post("/intake/companies/toggle", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const input = await valid(request, ToggleCompanyLinkInput);
  const record = await toggleCompanyIntakeLink(env, tree, email, input.entityId, input.active);
  await logActivity(env, {
    unitId: input.entityId,
    kind: "hr",
    recordId: input.entityId,
    action: "intake",
    summary: `${input.active ? "Enabled" : "Paused"} the company onboarding link for ${record.entityName}`,
    actor: email,
  });
  return json(record);
});

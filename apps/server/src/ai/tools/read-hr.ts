// Stage 1 (T0) HR read-only tools.
// STRICT VAULT RULE: NEVER touch vault data (pay, salary, bank, SSNIT, TIN, ID numbers, DOB,
// home address, HR cases/discipline, CVs, or contract document content/attachments).
// Every tool declares `touchesVault: false` at the type level and mirrors the REST route's role check.
import { myAttendance } from "../../hr/attendance";
import { listDocs } from "../../hr/contractdocs";
import { openRoles } from "../../hr/hiring";
import { leaveApprovals, leaveCalendar, myLeave } from "../../hr/leave";
import { listEmployees, myRecord } from "../../hr/people";
import { listVacancies } from "../../hr/recruit";
import { myReviews } from "../../hr/reviews";
import { myTraining } from "../../hr/training";
import { listTimesheets } from "../../hr/timesheets";
import { moduleAtLeast } from "../../modules";
import type { AgentRuntimeContext } from "../context";
import type { ToolExecutionResult } from "../types";
import {
  capRows,
  cleanLimit,
  cleanLower,
  cleanQuery,
  isValidIsoDate,
  isValidMonth,
  readDenied,
  readOk,
  type Stage1ReadTool,
} from "./read-helpers";

const ok = null;

const requiresHrAccess = (ctx: AgentRuntimeContext) =>
  ctx.mods.hr && ctx.hrRole ? ok : "Centra HR access in this company is needed for this data";

const requiresHrManager = (ctx: AgentRuntimeContext) =>
  ctx.mods.hr && ctx.hrRole && moduleAtLeast("hr", ctx.hrRole, "manager")
    ? ok
    : "An HR manager, officer, or admin role in this company is needed for team HR data";

const requiresHrOfficer = (ctx: AgentRuntimeContext) =>
  ctx.mods.hr && ctx.hrRole && moduleAtLeast("hr", ctx.hrRole, "officer")
    ? ok
    : "An HR officer or admin role in this company is needed for this HR data";

const requiresStaffDirectory = (ctx: AgentRuntimeContext) =>
  ctx.mods.hr && ctx.hrRole && moduleAtLeast("hr", ctx.hrRole, "officer")
    ? ok
    : "The staff directory is for HR officers and admins";

// ---- 1. get_my_hr_record ----

export async function toolGetMyHrRecord(
  ctx: AgentRuntimeContext,
  _args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresHrAccess(ctx);
  if (denied) return readDenied("get_my_hr_record", "My HR record", denied);

  const { record } = await myRecord(ctx.env, ctx.tree, ctx.email);
  if (!record) {
    return readOk("get_my_hr_record", "My HR record", "No employee record linked to your sign-in", {
      found: false,
      record: null,
    });
  }

  // Whitelisted non-vault employment fields ONLY (no pay, DOB, address, IDs, SSNIT, TIN, bank).
  const safeRecord = {
    employeeId: record.id,
    name: record.name,
    workEmail: record.workEmail || record.email || null,
    status: record.status,
    joinedOn: record.joinedOn,
    jobTitle: record.current?.jobTitle ?? null,
    department: record.current?.departmentName ?? null,
    company: record.current?.entityName ?? null,
    category: record.current?.category ?? null,
    workLocation: record.current?.workLocation ?? null,
    lineManager: record.lineManager?.name ?? null,
  };

  return readOk(
    "get_my_hr_record",
    "My HR record",
    `Loaded employment profile for ${safeRecord.name}`,
    { found: true, record: safeRecord },
  );
}

// ---- 2. get_my_leave ----

export async function toolGetMyLeave(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresHrAccess(ctx);
  if (denied) return readDenied("get_my_leave", "My leave", denied);

  const rawYear = Number(args.year);
  const year = Number.isInteger(rawYear) && rawYear >= 2020 && rawYear <= 2100 ? rawYear : Number(ctx.today.slice(0, 4));
  const limit = cleanLimit(args.limit);

  const res = await myLeave(ctx.env, ctx.tree, ctx.email, year);
  const balances = res.balances.map((b) => ({
    type: b.typeName,
    entitlement: b.entitlement,
    carriedIn: b.carriedIn,
    taken: b.taken,
    pending: b.pending,
    available: b.available,
  }));
  const cappedRequests = capRows(
    res.requests.map((r) => ({
      id: r.id,
      type: r.typeName,
      startsOn: r.startsOn,
      endsOn: r.endsOn,
      days: r.days,
      status: r.status,
    })),
    limit,
  );

  return readOk(
    "get_my_leave",
    "My leave balance and requests",
    `${year} leave: ${balances.length} balance type${balances.length === 1 ? "" : "s"}, ${cappedRequests.totalCount} request${cappedRequests.totalCount === 1 ? "" : "s"}`,
    {
      year: res.year,
      balances,
      count: cappedRequests.count,
      totalCount: cappedRequests.totalCount,
      truncated: cappedRequests.truncated,
      requests: cappedRequests.items,
    },
  );
}

// ---- 3. list_my_timesheets ----

export async function toolListMyTimesheets(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  if (!ctx.unitIds.length) {
    return readDenied("list_my_timesheets", "Timesheets", "No active company scope");
  }

  const week = isValidIsoDate(args.week) ? args.week.trim() : undefined;
  const requestedScope = cleanLower(args.scope, 20);
  const scope = requestedScope === "approvals" ? "approvals" : "mine";
  const limit = cleanLimit(args.limit);

  const res = await listTimesheets(ctx.env, ctx.tree, ctx.email, ctx.access, { week, scope });
  const totalHours = Number(res.entries.reduce((s, e) => s + e.hours, 0).toFixed(2));
  const capped = capRows(
    res.entries.map((e) => ({
      id: e.id,
      employeeName: e.employeeName,
      workDate: e.workDate,
      hours: e.hours,
      costCenter: e.costCenter || null,
      targetEntity: e.targetEntityName,
      status: e.status,
      description: e.description || "",
    })),
    limit,
  );

  return readOk(
    "list_my_timesheets",
    scope === "approvals" ? "Timesheet approvals" : "My timesheets",
    `${res.weekStart} to ${res.weekEnd}: ${capped.totalCount} entr${capped.totalCount === 1 ? "y" : "ies"} (${totalHours}h)`,
    {
      scope,
      weekStart: res.weekStart,
      weekEnd: res.weekEnd,
      totalHours,
      count: capped.count,
      totalCount: capped.totalCount,
      truncated: capped.truncated,
      entries: capped.items,
    },
  );
}

// ---- 4. get_my_attendance ----

export async function toolGetMyAttendance(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresHrAccess(ctx);
  if (denied) return readDenied("get_my_attendance", "My attendance", denied);

  const limit = cleanLimit(args.limit);
  const res = await myAttendance(ctx.env, ctx.tree, ctx.email, ctx.today);

  const todayEntry = res.today
    ? {
        day: res.today.day,
        clockIn: res.today.clockIn,
        clockOut: res.today.clockOut,
        late: res.today.late,
        hours: res.today.hours,
      }
    : null;

  const capped = capRows(
    res.recent.map((r) => ({
      day: r.day,
      clockIn: r.clockIn,
      clockOut: r.clockOut,
      late: r.late,
      hours: r.hours,
    })),
    limit,
  );

  return readOk(
    "get_my_attendance",
    "My attendance",
    todayEntry
      ? `Today (${todayEntry.day}): ${todayEntry.late ? "late" : "on time"}${todayEntry.clockIn ? ` (in ${todayEntry.clockIn})` : ""}`
      : `No clock-in recorded for ${ctx.today}`,
    {
      workHours: res.hours,
      today: todayEntry,
      count: capped.count,
      totalCount: capped.totalCount,
      truncated: capped.truncated,
      recent: capped.items,
    },
  );
}

// ---- 5. get_my_reviews ----

export async function toolGetMyReviews(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresHrAccess(ctx);
  if (denied) return readDenied("get_my_reviews", "My reviews and goals", denied);

  const limit = cleanLimit(args.limit);
  const res = await myReviews(ctx.env, ctx.tree, ctx.email);

  const cappedReviews = capRows(
    res.mine.map((r) => ({
      cycleTitle: r.cycleTitle,
      kind: r.kind,
      status: r.status,
      dueOn: r.dueOn,
      reviewerName: r.reviewerName,
      rating: r.rating,
    })),
    limit,
  );
  const cappedToReview = capRows(
    res.toReview.map((r) => ({
      employeeName: r.employeeName,
      cycleTitle: r.cycleTitle,
      kind: r.kind,
      status: r.status,
      dueOn: r.dueOn,
    })),
    limit,
  );
  const cappedGoals = capRows(
    res.goals.map((g) => ({
      employeeName: g.employeeName,
      title: g.title,
      status: g.status,
      dueOn: g.dueOn,
      progress: g.progress,
    })),
    limit,
  );

  return readOk(
    "get_my_reviews",
    "Reviews and goals",
    `${cappedReviews.totalCount} own review${cappedReviews.totalCount === 1 ? "" : "s"}, ${cappedToReview.totalCount} to review, ${cappedGoals.totalCount} goal${cappedGoals.totalCount === 1 ? "" : "s"}`,
    {
      count: cappedReviews.count,
      totalCount: cappedReviews.totalCount,
      truncated: cappedReviews.truncated,
      myReviews: cappedReviews.items,
      toReviewCount: cappedToReview.totalCount,
      toReview: cappedToReview.items,
      goalsCount: cappedGoals.totalCount,
      goalsTruncated: cappedGoals.truncated,
      goals: cappedGoals.items,
    },
  );
}

// ---- 6. get_team_leave ----

export async function toolGetTeamLeave(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresHrManager(ctx);
  if (denied) return readDenied("get_team_leave", "Team leave and approvals", denied);

  const month = isValidMonth(args.month) ? args.month.trim() : ctx.today.slice(0, 7);
  const limit = cleanLimit(args.limit);

  const [cal, approvals] = await Promise.all([
    leaveCalendar(ctx.env, ctx.tree, ctx.email, month),
    leaveApprovals(ctx.env, ctx.tree, ctx.email),
  ]);

  const cappedAbsences = capRows(
    cal.absences.map((a) => ({
      requestId: a.requestId,
      employeeName: a.employeeName,
      type: a.typeName,
      startsOn: a.startsOn,
      endsOn: a.endsOn,
      status: a.status,
    })),
    limit,
  );
  const cappedWaiting = capRows(
    approvals.waiting.map((w) => ({
      requestId: w.id,
      employeeName: w.employeeName,
      type: w.typeName,
      startsOn: w.startsOn,
      endsOn: w.endsOn,
      days: w.days,
      status: w.status,
    })),
    limit,
  );

  return readOk(
    "get_team_leave",
    "Team leave calendar & approvals",
    `${month}: ${cappedAbsences.totalCount} team absence${cappedAbsences.totalCount === 1 ? "" : "s"}, ${cappedWaiting.totalCount} awaiting your approval`,
    {
      month: cal.month,
      holidays: cal.holidays,
      count: cappedAbsences.count,
      totalCount: cappedAbsences.totalCount,
      truncated: cappedAbsences.truncated,
      absences: cappedAbsences.items,
      approvalsWaitingCount: cappedWaiting.totalCount,
      approvalsTruncated: cappedWaiting.truncated,
      approvalsWaiting: cappedWaiting.items,
    },
  );
}

// ---- 7. search_staff ----

export async function toolSearchStaff(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresStaffDirectory(ctx);
  if (denied) return readDenied("search_staff", "Search staff directory", denied);

  const query = cleanQuery(args.query, 80);
  const limit = cleanLimit(args.limit);
  const { people } = await listEmployees(ctx.env, ctx.tree, ctx.email, { q: query || undefined });

  const capped = capRows(
    people.map((p) => ({
      fullName: p.name,
      jobTitle: p.jobTitle,
      department: p.departmentName || "Unassigned",
      company: p.entityName,
    })),
    limit,
  );

  return readOk(
    "search_staff",
    "Search staff directory",
    `Found ${capped.totalCount} active staff member${capped.totalCount === 1 ? "" : "s"}${query ? ` matching "${query}"` : ""}${capped.truncated ? ` (showing ${capped.count})` : ""}`,
    {
      count: capped.count,
      totalCount: capped.totalCount,
      truncated: capped.truncated,
      shown: capped.count,
      staff: capped.items,
    },
  );
}

// ---- 8. list_open_roles ----

export async function toolListOpenRoles(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresHrAccess(ctx);
  if (denied) return readDenied("list_open_roles", "Open roles and recruitment", denied);

  const query = cleanLower(args.query, 80);
  const includePipeline = Boolean(args.includePipeline);
  const limit = cleanLimit(args.limit);

  // HR officers/admins may view recruitment pipeline counts (counts only — NEVER salary bands or CVs).
  if (includePipeline) {
    const officerDenied = requiresHrOfficer(ctx);
    if (officerDenied) return readDenied("list_open_roles", "Recruitment pipeline", officerDenied);

    const res = await listVacancies(ctx.env, ctx.tree, ctx.email);
    const filtered = res.vacancies.filter((v) => {
      if (!query) return true;
      return `${v.jobTitle} ${v.entityName} ${v.departmentCode || ""} ${v.status}`.toLowerCase().includes(query);
    });
    const capped = capRows(
      filtered.map((v) => ({
        jobTitle: v.jobTitle,
        company: v.entityName,
        departmentCode: v.departmentCode || null,
        status: v.status,
        headcount: v.headcount,
        filled: v.filled,
        closesOn: v.closesOn,
        applicantCount: v.applications,
        stages: v.stages,
      })),
      limit,
    );
    return readOk(
      "list_open_roles",
      "Recruitment pipeline counts",
      `Found ${capped.totalCount} vacanc${capped.totalCount === 1 ? "y" : "ies"}${capped.truncated ? ` (showing ${capped.count})` : ""}`,
      {
        view: "pipeline",
        count: capped.count,
        totalCount: capped.totalCount,
        truncated: capped.truncated,
        vacancies: capped.items,
      },
    );
  }

  const res = await openRoles(ctx.env, ctx.tree, ctx.email);
  const filtered = res.roles.filter((r) => {
    if (!query) return true;
    return `${r.jobTitle} ${r.entityName} ${r.location}`.toLowerCase().includes(query);
  });
  const capped = capRows(
    filtered.map((r) => ({
      jobTitle: r.jobTitle,
      company: r.entityName,
      category: r.category,
      location: r.location || null,
      closesOn: r.closesOn,
      applied: r.applied,
    })),
    limit,
  );
  return readOk(
    "list_open_roles",
    "Open roles",
    `Found ${capped.totalCount} open role${capped.totalCount === 1 ? "" : "s"}${capped.truncated ? ` (showing ${capped.count})` : ""}`,
    {
      view: "open_roles",
      count: capped.count,
      totalCount: capped.totalCount,
      truncated: capped.truncated,
      roles: capped.items,
    },
  );
}

// ---- 9. list_contract_doc_status ----

export async function toolListContractDocStatus(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresHrOfficer(ctx);
  if (denied) return readDenied("list_contract_doc_status", "Contract document status", denied);

  const status = cleanLower(args.status, 30);
  const query = cleanLower(args.query, 80);
  const limit = cleanLimit(args.limit);

  // Returns ONLY status metadata — NEVER contract text, terms, salary/basic pay, or attachments.
  const res = await listDocs(ctx.env, ctx.tree, ctx.email, { unitId: ctx.legalId });
  const combined = [...res.toSign, ...res.kept];
  const dedup = new Map<string, (typeof combined)[number]>();
  for (const d of combined) dedup.set(d.id, d);

  const filtered = [...dedup.values()].filter((d) => {
    if (status && d.status.toLowerCase() !== status) return false;
    if (query) {
      const hay = `${d.reference} ${d.employeeName} ${d.title} ${d.kind} ${d.status}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  const capped = capRows(
    filtered.map((d) => ({
      reference: d.reference,
      employeeName: d.employeeName,
      kind: d.kind,
      title: d.title,
      status: d.status,
      waiting: d.waiting,
      updatedAt: d.updatedAt,
      company: d.entityName,
    })),
    limit,
  );

  return readOk(
    "list_contract_doc_status",
    "Contract document status",
    `Found ${capped.totalCount} contract document${capped.totalCount === 1 ? "" : "s"}${capped.truncated ? ` (showing ${capped.count})` : ""}`,
    {
      count: capped.count,
      totalCount: capped.totalCount,
      truncated: capped.truncated,
      documents: capped.items,
    },
  );
}

// ---- 10. list_my_training ----

export async function toolListMyTraining(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresHrAccess(ctx);
  if (denied) return readDenied("list_my_training", "My training", denied);

  const status = cleanLower(args.status, 20);
  const query = cleanLower(args.query, 80);
  const limit = cleanLimit(args.limit);
  const res = await myTraining(ctx.env, ctx.tree, ctx.email, ctx.today);

  const needs = capRows(
    res.needs
      .filter((n) => (!status || n.status === status) && (!query || `${n.title} ${n.courseTitle || ""}`.toLowerCase().includes(query)))
      .map((n) => ({
        title: n.title,
        kind: n.kind,
        priority: n.priority,
        status: n.status,
        targetOn: n.targetOn,
        course: n.courseTitle,
        source: n.source,
        decisionNote: n.decisionNote || "",
        raisedOn: n.createdAt.slice(0, 10),
      })),
    limit,
  );
  const bookings = capRows(
    res.bookings.map((b) => ({
      course: b.courseTitle,
      status: b.status,
      outcome: b.outcome,
      startsOn: b.startsOn,
      endsOn: b.endsOn,
      place: b.place || null,
    })),
    limit,
  );
  const sessions = capRows(
    res.sessions.map((s) => ({
      course: s.courseTitle,
      startsOn: s.startsOn,
      endsOn: s.endsOn,
      place: s.place || null,
      seatsLeft: s.seatsLeft,
    })),
    limit,
  );
  const courses = capRows(res.courses.map((c) => ({ title: c.title })), limit);
  const mandatory = capRows(
    res.mandatory.map((m) => ({ course: m.courseTitle, status: m.status, expiresOn: m.expiresOn })),
    limit,
  );

  return readOk(
    "list_my_training",
    "My training",
    `${needs.totalCount} training request${needs.totalCount === 1 ? "" : "s"}, ${bookings.totalCount} booking${bookings.totalCount === 1 ? "" : "s"}, ${sessions.totalCount} upcoming session${sessions.totalCount === 1 ? "" : "s"}`,
    {
      count: needs.count,
      totalCount: needs.totalCount,
      truncated: needs.truncated,
      requests: needs.items,
      bookingsTotalCount: bookings.totalCount,
      bookingsTruncated: bookings.truncated,
      bookings: bookings.items,
      upcomingSessionsTotalCount: sessions.totalCount,
      upcomingSessionsTruncated: sessions.truncated,
      upcomingSessions: sessions.items,
      catalogueTotalCount: courses.totalCount,
      catalogueTruncated: courses.truncated,
      catalogue: courses.items,
      mandatoryTotalCount: mandatory.totalCount,
      mandatoryTruncated: mandatory.truncated,
      mandatory: mandatory.items,
    },
  );
}

// ---- Tool definitions ----

export const HR_READ_TOOLS: readonly Stage1ReadTool[] = [
  {
    name: "get_my_hr_record",
    module: "hr",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: "args: `{}`. Your own non-vault employment record (staff ID, title, department, company, join date, line manager). Never returns pay or vault data.",
    requires: requiresHrAccess,
    fields: ["employeeId", "name", "workEmail", "status", "joinedOn", "jobTitle", "department", "company", "category", "workLocation", "lineManager"],
    run: toolGetMyHrRecord,
  },
  {
    name: "get_my_leave",
    module: "hr",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "year"?: number, "limit"?: number }`. Your own leave balances and recent leave requests.',
    requires: requiresHrAccess,
    fields: ["type", "entitlement", "carriedIn", "taken", "pending", "available", "startsOn", "endsOn", "days", "status"],
    run: toolGetMyLeave,
  },
  {
    name: "list_my_timesheets",
    module: "hr",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "week"?: "YYYY-MM-DD", "scope"?: "mine"|"approvals", "limit"?: number }`. Your weekly timesheet entries (or timesheets awaiting your approval if you are a manager).',
    requires: (ctx) => (ctx.unitIds.length ? ok : "No active company scope"),
    fields: ["id", "employeeName", "workDate", "hours", "costCenter", "targetEntity", "status", "description"],
    run: toolListMyTimesheets,
  },
  {
    name: "get_my_attendance",
    module: "hr",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "limit"?: number }`. Your own attendance for today and recent clock-in/out records.',
    requires: requiresHrAccess,
    fields: ["day", "clockIn", "clockOut", "late", "hours", "workHours"],
    run: toolGetMyAttendance,
  },
  {
    name: "get_my_reviews",
    module: "hr",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "limit"?: number }`. Your own performance reviews, reviews awaiting your manager input, and goals.',
    requires: requiresHrAccess,
    fields: ["cycleTitle", "kind", "status", "dueOn", "reviewerName", "rating", "employeeName", "title", "progress"],
    run: toolGetMyReviews,
  },
  {
    name: "get_team_leave",
    module: "hr",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "month"?: "YYYY-MM", "limit"?: number }`. Team leave calendar (who is off) and pending leave approvals queue. HR manager role or above required.',
    requires: requiresHrManager,
    fields: ["requestId", "employeeName", "type", "startsOn", "endsOn", "days", "status", "holidays"],
    run: toolGetTeamLeave,
  },
  {
    name: "search_staff",
    module: "hr",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "query"?: string, "limit"?: number }`. Up to 10 active staff (fullName, jobTitle, department, company only). HR officer or admin role required.',
    requires: requiresStaffDirectory,
    fields: ["fullName", "jobTitle", "department", "company"],
    run: toolSearchStaff,
  },
  {
    name: "list_open_roles",
    module: "hr",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "query"?: string, "includePipeline"?: boolean, "limit"?: number }`. Published open roles (all HR users), or recruitment pipeline counts per vacancy when `includePipeline: true` (HR officer/admin only; counts only, never CVs or salary).',
    requires: requiresHrAccess,
    fields: ["jobTitle", "company", "category", "location", "closesOn", "applied", "departmentCode", "status", "headcount", "filled", "applicantCount", "stages"],
    run: toolListOpenRoles,
  },
  {
    name: "list_my_training",
    module: "hr",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "status"?: "raised"|"agreed"|"declined"|"planned"|"done"|"dropped", "query"?: string, "limit"?: number }`. Your own training requests and their approval status, session bookings, upcoming sessions you can join, the course catalogue and mandatory-course compliance. No cost data exists in Centra training.',
    requires: requiresHrAccess,
    fields: ["title", "kind", "priority", "status", "targetOn", "course", "source", "decisionNote", "raisedOn", "outcome", "startsOn", "endsOn", "place", "seatsLeft", "expiresOn"],
    run: toolListMyTraining,
  },
  {
    name: "list_contract_doc_status",
    module: "hr",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "status"?: "draft"|"approval"|"signing"|"signed"|"cancelled", "query"?: string, "limit"?: number }`. Contract document status metadata only (never contract text, pay terms, or attachments). HR officer or admin role required.',
    requires: requiresHrOfficer,
    fields: ["reference", "employeeName", "kind", "title", "status", "waiting", "updatedAt", "company"],
    run: toolListContractDocStatus,
  },
];

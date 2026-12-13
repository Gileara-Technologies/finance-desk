// Slice 3: Staff Timesheets & Cross-Subsidiary Internal Billing (% of Monthly Salary).
//
// Staff log daily/weekly hours against their home company or any active subsidiary & cost center.
// Cross-subsidiary entries require dual approval (borrowing entity manager -> home entity manager,
// or single-step when the approver manages both entities, e.g. a group admin).
// Finance previews and generates monthly internal recharges calculated as:
//   salarySharePct = round((hours / standardMonthlyHours) * 100, 2)
//   amountPesewas  = round(basicPesewas * (hours / standardMonthlyHours))
// Privacy rule: raw salary (basicPesewas) is NEVER stored on internal_recharges or returned by any API.

import type {
  InternalRecharge,
  RechargeCostCenterSummary,
  RechargeLineItem,
  RechargeListResponse,
  RechargePreviewGroup,
  RechargePreviewResponse,
  RechargeStatus,
  SubmitWeekResponse,
  TimesheetCompanyOption,
  TimesheetEntry,
  TimesheetListResponse,
  TimesheetScope,
  TimesheetSettingsResponse,
  TimesheetStatus,
} from "@finance-desk/contracts";
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import type { z } from "zod";
import type { Env } from "../env";
import { nowIso } from "../http";
import { moduleAccessFor, moduleAtLeast } from "../modules";
import { atLeast, type Role, type Tree } from "../units";

const DEFAULT_STANDARD_MONTHLY_HOURS = 160;

type CreateIn = z.output<typeof import("@finance-desk/contracts").CreateTimesheetEntry>;
type UpdateIn = z.output<typeof import("@finance-desk/contracts").UpdateTimesheetEntry>;
type DecideIn = z.output<typeof import("@finance-desk/contracts").DecideTimesheetInput>;
type GenerateIn = z.output<typeof import("@finance-desk/contracts").GenerateRechargeInput>;
type StatusIn = z.output<typeof import("@finance-desk/contracts").UpdateRechargeStatusInput>;
type SettingsIn = z.output<typeof import("@finance-desk/contracts").TimesheetSettingsInput>;

interface TimesheetEntryRow {
  id: string;
  employee_id: string;
  first_name: string;
  last_name: string;
  preferred_name: string;
  home_entity_id: string;
  target_entity_id: string;
  cost_center: string;
  project_id: string | null;
  work_date: string;
  week_start: string;
  hours: number;
  description: string;
  is_cross_subsidiary: number;
  status: TimesheetStatus;
  borrowing_approved_by: string | null;
  borrowing_approved_at: string | null;
  home_approved_by: string | null;
  home_approved_at: string | null;
  rejected_by: string | null;
  rejected_reason: string;
  recharge_id: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

interface RechargeRow {
  id: string;
  reference: string;
  month: string;
  lending_entity_id: string;
  borrowing_entity_id: string;
  standard_monthly_hours: number;
  total_hours: number;
  total_pesewas: number;
  currency: string;
  status: RechargeStatus;
  notes: string;
  line_items: string;
  created_by: string;
  created_at: string;
  issued_at: string | null;
  settled_at: string | null;
}

interface CallerEmployee {
  employeeId: string;
  employeeName: string;
  homeEntityId: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function formatEmployeeName(row: { first_name: string; last_name: string; preferred_name?: string | null }): string {
  const pref = (row.preferred_name || "").trim();
  if (pref) return `${pref} ${row.last_name}`.trim();
  return `${row.first_name} ${row.last_name}`.trim();
}

/** Returns the Monday (YYYY-MM-DD) of the ISO week containing `isoDate`. */
export function weekStartOf(isoDate: string): string {
  const y = Number(isoDate.slice(0, 4));
  const m = Number(isoDate.slice(5, 7));
  const d = Number(isoDate.slice(8, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
  const diff = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

function shiftDate(isoDate: string, days: number): string {
  const y = Number(isoDate.slice(0, 4));
  const m = Number(isoDate.slice(5, 7));
  const d = Number(isoDate.slice(8, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function entityLabel(tree: Tree, entityId: string): string {
  const u = tree.byId.get(entityId);
  return u ? u.name : entityId;
}

function legalLabel(tree: Tree, entityId: string): string {
  const u = tree.byId.get(entityId);
  if (!u) return entityId;
  return u.legalName || u.name;
}

function companyOptions(tree: Tree): TimesheetCompanyOption[] {
  return [...tree.byId.values()]
    .filter((u) => u.active)
    .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
    .map((u) => ({
      id: u.id,
      name: u.name,
      legalName: u.legalName,
      legalEntityId: tree.legalUnit(u.id).id,
      kind: u.kind,
    }));
}

async function resolveCallerEmployee(env: Env, email: string): Promise<CallerEmployee | null> {
  const norm = normaliseEmail(email);
  const emp = await env.DB.prepare(
    `SELECT id, first_name, last_name, preferred_name
     FROM employees
     WHERE email_norm = ?
     ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END, joined_on DESC
     LIMIT 1`,
  )
    .bind(norm)
    .first<{ id: string; first_name: string; last_name: string; preferred_name: string }>();

  if (!emp) return null;

  const today = isoToday();
  const curJob = await env.DB.prepare(
    `SELECT entity_id
     FROM employment
     WHERE employee_id = ? AND effective_from <= ?
     ORDER BY effective_from DESC, recorded_at DESC
     LIMIT 1`,
  )
    .bind(emp.id, today)
    .first<{ entity_id: string }>();

  const fallbackJob =
    curJob ??
    (await env.DB.prepare(
      `SELECT entity_id
       FROM employment
       WHERE employee_id = ?
       ORDER BY effective_from DESC, recorded_at DESC
       LIMIT 1`,
    )
      .bind(emp.id)
      .first<{ entity_id: string }>());

  if (!fallbackJob) return null;

  return {
    employeeId: emp.id,
    employeeName: formatEmployeeName(emp),
    homeEntityId: fallbackJob.entity_id,
  };
}

interface ManagerAuthority {
  canManage: (entityId: string) => boolean;
  canApproveAny: boolean;
}

async function buildManagerAuthority(env: Env, tree: Tree, email: string, access: Map<string, Role>): Promise<ManagerAuthority> {
  const [hrAccess, projAccess] = await Promise.all([
    moduleAccessFor(env, tree, email, "hr"),
    moduleAccessFor(env, tree, email, "projects"),
  ]);

  const canManage = (entityId: string): boolean => {
    if (atLeast(access.get(entityId), "approver")) return true;
    if (moduleAtLeast("hr", hrAccess.get(entityId), "manager")) return true;
    if (moduleAtLeast("projects", projAccess.get(entityId), "manager")) return true;
    if (tree.byId.has(entityId)) {
      const legalId = tree.legalUnit(entityId).id;
      if (atLeast(access.get(legalId), "approver")) return true;
      if (moduleAtLeast("hr", hrAccess.get(legalId), "manager")) return true;
      if (moduleAtLeast("projects", projAccess.get(legalId), "manager")) return true;
    }
    return false;
  };

  let canApproveAny = false;
  for (const id of tree.byId.keys()) {
    if (canManage(id)) {
      canApproveAny = true;
      break;
    }
  }

  return { canManage, canApproveAny };
}

function hasFinanceAccessOn(tree: Tree, access: Map<string, Role>, entityId: string): boolean {
  if (atLeast(access.get(entityId), "finance")) return true;
  if (tree.byId.has(entityId)) {
    const legalId = tree.legalUnit(entityId).id;
    if (atLeast(access.get(legalId), "finance")) return true;
  }
  return false;
}

function hasAnyFinanceAccess(access: Map<string, Role>): boolean {
  for (const role of access.values()) {
    if (atLeast(role, "finance")) return true;
  }
  return false;
}

function evaluateApproval(
  row: TimesheetEntryRow,
  auth: ManagerAuthority,
): { canApprove: boolean; canReject: boolean; approvalStep: "borrowing" | "home" | "both" | null } {
  if (row.status !== "submitted" && row.status !== "borrowing_approved") {
    return { canApprove: false, canReject: false, approvalStep: null };
  }
  const managesHome = auth.canManage(row.home_entity_id);
  const managesBorrowing = auth.canManage(row.target_entity_id);
  const isCross = Boolean(row.is_cross_subsidiary);

  if (!isCross) {
    if (row.status === "submitted" && managesHome) {
      return { canApprove: true, canReject: true, approvalStep: "home" };
    }
    return { canApprove: false, canReject: false, approvalStep: null };
  }

  // Cross-subsidiary workflow
  if (managesBorrowing && managesHome) {
    return { canApprove: true, canReject: true, approvalStep: "both" };
  }
  if (row.status === "submitted") {
    return {
      canApprove: managesBorrowing,
      canReject: managesBorrowing || managesHome,
      approvalStep: managesBorrowing ? "borrowing" : null,
    };
  }
  // status === "borrowing_approved"
  return {
    canApprove: managesHome,
    canReject: managesHome,
    approvalStep: managesHome ? "home" : null,
  };
}

function toEntryOut(
  tree: Tree,
  row: TimesheetEntryRow,
  callerEmpId: string | null,
  auth: ManagerAuthority,
): TimesheetEntry {
  const isOwner = Boolean(callerEmpId && row.employee_id === callerEmpId);
  const canEdit = isOwner && (row.status === "draft" || row.status === "rejected");
  const { canApprove, canReject, approvalStep } = evaluateApproval(row, auth);

  return {
    id: row.id,
    employeeId: row.employee_id,
    employeeName: formatEmployeeName(row),
    homeEntityId: row.home_entity_id,
    homeEntityName: entityLabel(tree, row.home_entity_id),
    targetEntityId: row.target_entity_id,
    targetEntityName: entityLabel(tree, row.target_entity_id),
    costCenter: row.cost_center,
    projectId: row.project_id,
    workDate: row.work_date,
    weekStart: row.week_start,
    hours: Number(row.hours),
    description: row.description,
    isCrossSubsidiary: Boolean(row.is_cross_subsidiary),
    status: row.status,
    borrowingApprovedBy: row.borrowing_approved_by,
    borrowingApprovedAt: row.borrowing_approved_at,
    homeApprovedBy: row.home_approved_by,
    homeApprovedAt: row.home_approved_at,
    rejectedBy: row.rejected_by,
    rejectedReason: row.rejected_reason,
    rechargeId: row.recharge_id,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    canEdit,
    canApprove,
    canReject,
    approvalStep,
  };
}

const ENTRY_SELECT = `
  SELECT
    t.id, t.employee_id, e.first_name, e.last_name, e.preferred_name,
    t.home_entity_id, t.target_entity_id, t.cost_center, t.project_id,
    t.work_date, t.week_start, t.hours, t.description, t.is_cross_subsidiary,
    t.status, t.borrowing_approved_by, t.borrowing_approved_at,
    t.home_approved_by, t.home_approved_at, t.rejected_by, t.rejected_reason,
    t.recharge_id, t.created_by, t.created_at, t.updated_at
  FROM timesheet_entries t
  JOIN employees e ON e.id = t.employee_id
`;

async function getEntryRow(env: Env, id: string): Promise<TimesheetEntryRow | null> {
  return env.DB.prepare(`${ENTRY_SELECT} WHERE t.id = ? LIMIT 1`).bind(id).first<TimesheetEntryRow>();
}

// ---- Timesheet Operations ----

export async function listTimesheets(
  env: Env,
  tree: Tree,
  email: string,
  access: Map<string, Role>,
  opts: { week?: string; scope?: string } = {},
): Promise<TimesheetListResponse> {
  const scope: TimesheetScope = opts.scope === "approvals" || opts.scope === "all" ? opts.scope : "mine";
  const weekInput = opts.week && /^\d{4}-\d{2}-\d{2}$/.test(opts.week) ? opts.week : "";
  const weekStart = weekStartOf(weekInput || isoToday());
  const weekEnd = shiftDate(weekStart, 6);

  const [caller, auth] = await Promise.all([
    resolveCallerEmployee(env, email),
    buildManagerAuthority(env, tree, email, access),
  ]);

  let rows: TimesheetEntryRow[] = [];

  if (scope === "mine") {
    if (caller) {
      const res = await env.DB.prepare(
        `${ENTRY_SELECT} WHERE t.employee_id = ? AND t.week_start = ? ORDER BY t.work_date ASC, t.created_at ASC`,
      )
        .bind(caller.employeeId, weekStart)
        .all<TimesheetEntryRow>();
      rows = res.results;
    }
  } else if (scope === "approvals") {
    if (auth.canApproveAny) {
      const sql = weekInput
        ? `${ENTRY_SELECT} WHERE t.status IN ('submitted', 'borrowing_approved') AND t.week_start = ? ORDER BY t.work_date DESC, t.created_at ASC`
        : `${ENTRY_SELECT} WHERE t.status IN ('submitted', 'borrowing_approved') ORDER BY t.work_date DESC, t.created_at ASC`;
      const res = weekInput
        ? await env.DB.prepare(sql).bind(weekStart).all<TimesheetEntryRow>()
        : await env.DB.prepare(sql).all<TimesheetEntryRow>();
      rows = res.results.filter((r) => {
        const evalResult = evaluateApproval(r, auth);
        return evalResult.canApprove || evalResult.canReject;
      });
    }
  } else {
    // scope === "all"
    if (!auth.canApproveAny && !hasAnyFinanceAccess(access)) {
      throw new InvoiceError("You need manager or finance access to view team timesheets", 403);
    }
    const res = await env.DB.prepare(
      `${ENTRY_SELECT} WHERE t.week_start = ? ORDER BY t.work_date ASC, e.last_name ASC, t.created_at ASC`,
    )
      .bind(weekStart)
      .all<TimesheetEntryRow>();
    rows = res.results.filter(
      (r) =>
        auth.canManage(r.home_entity_id) ||
        auth.canManage(r.target_entity_id) ||
        hasFinanceAccessOn(tree, access, r.home_entity_id) ||
        hasFinanceAccessOn(tree, access, r.target_entity_id),
    );
  }

  const entries = rows.map((r) => toEntryOut(tree, r, caller?.employeeId ?? null, auth));

  let totalHours = 0;
  let homeHours = 0;
  let crossSubsidiaryHours = 0;
  let draftCount = 0;
  for (const e of entries) {
    totalHours += e.hours;
    if (e.isCrossSubsidiary) crossSubsidiaryHours += e.hours;
    else homeHours += e.hours;
    if (e.status === "draft") draftCount += 1;
  }

  return {
    weekStart,
    weekEnd,
    scope,
    employeeId: caller?.employeeId ?? null,
    homeEntityId: caller?.homeEntityId ?? null,
    homeEntityName: caller ? entityLabel(tree, caller.homeEntityId) : null,
    homeLegalEntityId: caller && tree.byId.has(caller.homeEntityId) ? tree.legalUnit(caller.homeEntityId).id : null,
    canApproveAny: auth.canApproveAny,
    companies: companyOptions(tree),
    entries,
    totals: {
      totalHours: round2(totalHours),
      homeHours: round2(homeHours),
      crossSubsidiaryHours: round2(crossSubsidiaryHours),
      draftCount,
    },
  };
}

export async function createTimesheetEntry(
  env: Env,
  tree: Tree,
  email: string,
  access: Map<string, Role>,
  input: CreateIn,
): Promise<TimesheetEntry> {
  const caller = await resolveCallerEmployee(env, email);
  if (!caller) {
    throw new InvoiceError("Your sign-in is not linked to an active staff record yet", 409);
  }

  const target = tree.byId.get(input.targetEntityId);
  if (!target || !target.active) {
    throw new InvoiceError("Choose an active company or subsidiary", 400);
  }

  // Ensure daily hours do not exceed 24
  const existing = await env.DB.prepare(
    `SELECT COALESCE(SUM(hours), 0) AS total FROM timesheet_entries WHERE employee_id = ? AND work_date = ? AND status != 'rejected'`,
  )
    .bind(caller.employeeId, input.workDate)
    .first<{ total: number }>();
  if ((existing?.total ?? 0) + input.hours > 24) {
    throw new InvoiceError(`Logged hours for ${input.workDate} would exceed 24 hours`, 400);
  }

  const weekStart = weekStartOf(input.workDate);
  const isCross = tree.legalUnit(caller.homeEntityId).id !== tree.legalUnit(target.id).id ? 1 : 0;
  const id = crypto.randomUUID();
  const now = nowIso();

  await env.DB.prepare(
    `INSERT INTO timesheet_entries (
      id, employee_id, home_entity_id, target_entity_id, cost_center, project_id,
      work_date, week_start, hours, description, is_cross_subsidiary, status,
      created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)`,
  )
    .bind(
      id,
      caller.employeeId,
      caller.homeEntityId,
      target.id,
      input.costCenter || "",
      input.projectId ?? null,
      input.workDate,
      weekStart,
      round2(input.hours),
      input.description || "",
      isCross,
      email,
      now,
      now,
    )
    .run();

  const row = await getEntryRow(env, id);
  if (!row) throw new InvoiceError("Could not load saved timesheet entry", 500);
  const auth = await buildManagerAuthority(env, tree, email, access);
  return toEntryOut(tree, row, caller.employeeId, auth);
}

export async function updateTimesheetEntry(
  env: Env,
  tree: Tree,
  email: string,
  access: Map<string, Role>,
  id: string,
  input: UpdateIn,
): Promise<TimesheetEntry> {
  const caller = await resolveCallerEmployee(env, email);
  if (!caller) {
    throw new InvoiceError("Your sign-in is not linked to an active staff record yet", 409);
  }

  const row = await getEntryRow(env, id);
  if (!row) throw new InvoiceError("Timesheet entry not found", 404);
  if (row.employee_id !== caller.employeeId) {
    throw new InvoiceError("You can only edit your own timesheet entries", 403);
  }
  if (row.status !== "draft" && row.status !== "rejected") {
    throw new InvoiceError("Only draft or rejected timesheet entries can be edited", 409);
  }

  const targetEntityId = input.targetEntityId ?? row.target_entity_id;
  const target = tree.byId.get(targetEntityId);
  if (!target || !target.active) {
    throw new InvoiceError("Choose an active company or subsidiary", 400);
  }

  const workDate = input.workDate ?? row.work_date;
  const hours = input.hours !== undefined ? round2(input.hours) : Number(row.hours);
  const costCenter = input.costCenter !== undefined ? input.costCenter : row.cost_center;
  const projectId = input.projectId !== undefined ? input.projectId : row.project_id;
  const description = input.description !== undefined ? input.description : row.description;

  const existing = await env.DB.prepare(
    `SELECT COALESCE(SUM(hours), 0) AS total FROM timesheet_entries WHERE employee_id = ? AND work_date = ? AND id != ? AND status != 'rejected'`,
  )
    .bind(caller.employeeId, workDate, id)
    .first<{ total: number }>();
  if ((existing?.total ?? 0) + hours > 24) {
    throw new InvoiceError(`Logged hours for ${workDate} would exceed 24 hours`, 400);
  }

  const weekStart = weekStartOf(workDate);
  const isCross = tree.legalUnit(row.home_entity_id).id !== tree.legalUnit(target.id).id ? 1 : 0;
  const now = nowIso();

  await env.DB.prepare(
    `UPDATE timesheet_entries
     SET target_entity_id = ?, cost_center = ?, project_id = ?, work_date = ?, week_start = ?,
         hours = ?, description = ?, is_cross_subsidiary = ?,
         status = 'draft', rejected_by = NULL, rejected_reason = '',
         borrowing_approved_by = NULL, borrowing_approved_at = NULL,
         home_approved_by = NULL, home_approved_at = NULL,
         updated_at = ?
     WHERE id = ?`,
  )
    .bind(targetEntityId, costCenter, projectId, workDate, weekStart, hours, description, isCross, now, id)
    .run();

  const updated = await getEntryRow(env, id);
  if (!updated) throw new InvoiceError("Timesheet entry not found", 404);
  const auth = await buildManagerAuthority(env, tree, email, access);
  return toEntryOut(tree, updated, caller.employeeId, auth);
}

export async function deleteTimesheetEntry(env: Env, email: string, id: string): Promise<{ ok: true }> {
  const caller = await resolveCallerEmployee(env, email);
  if (!caller) {
    throw new InvoiceError("Your sign-in is not linked to an active staff record yet", 409);
  }

  const row = await env.DB.prepare(`SELECT id, employee_id, status FROM timesheet_entries WHERE id = ? LIMIT 1`)
    .bind(id)
    .first<{ id: string; employee_id: string; status: TimesheetStatus }>();
  if (!row) throw new InvoiceError("Timesheet entry not found", 404);
  if (row.employee_id !== caller.employeeId) {
    throw new InvoiceError("You can only delete your own timesheet entries", 403);
  }
  if (row.status !== "draft" && row.status !== "rejected") {
    throw new InvoiceError("Only draft or rejected timesheet entries can be deleted", 409);
  }

  await env.DB.prepare(`DELETE FROM timesheet_entries WHERE id = ?`).bind(id).run();
  return { ok: true };
}

export async function submitWeek(env: Env, email: string, weekStartInput: string): Promise<SubmitWeekResponse> {
  const caller = await resolveCallerEmployee(env, email);
  if (!caller) {
    throw new InvoiceError("Your sign-in is not linked to an active staff record yet", 409);
  }

  const weekStart = weekStartOf(weekStartInput);
  const now = nowIso();
  const res = await env.DB.prepare(
    `UPDATE timesheet_entries
     SET status = 'submitted', updated_at = ?
     WHERE employee_id = ? AND week_start = ? AND status = 'draft'`,
  )
    .bind(now, caller.employeeId, weekStart)
    .run();

  const submittedCount = Number(res.meta?.changes ?? 0);
  if (submittedCount === 0) {
    throw new InvoiceError("There are no draft entries to submit for this week", 409);
  }

  return { ok: true, weekStart, submittedCount };
}

export async function decideEntry(
  env: Env,
  tree: Tree,
  email: string,
  access: Map<string, Role>,
  id: string,
  input: DecideIn,
): Promise<TimesheetEntry> {
  const row = await getEntryRow(env, id);
  if (!row) throw new InvoiceError("Timesheet entry not found", 404);
  if (row.status !== "submitted" && row.status !== "borrowing_approved") {
    throw new InvoiceError("Only submitted or borrowing-approved entries can be decided", 409);
  }

  const [caller, auth] = await Promise.all([
    resolveCallerEmployee(env, email),
    buildManagerAuthority(env, tree, email, access),
  ]);

  const managesHome = auth.canManage(row.home_entity_id);
  const managesBorrowing = auth.canManage(row.target_entity_id);
  const isCross = Boolean(row.is_cross_subsidiary);
  const now = nowIso();

  if (input.decision === "reject") {
    const allowed = !isCross
      ? managesHome
      : row.status === "submitted"
        ? managesBorrowing || managesHome
        : managesHome;
    if (!allowed) {
      throw new InvoiceError("You do not have approval authority for this timesheet entry", 403);
    }
    await env.DB.prepare(
      `UPDATE timesheet_entries
       SET status = 'rejected', rejected_by = ?, rejected_reason = ?, updated_at = ?
       WHERE id = ?`,
    )
      .bind(email, input.reason || "", now, id)
      .run();
  } else {
    // approve
    if (!isCross) {
      if (!managesHome) {
        throw new InvoiceError("Manager or HR approval on the employee's company is required", 403);
      }
      await env.DB.prepare(
        `UPDATE timesheet_entries
         SET status = 'approved', home_approved_by = ?, home_approved_at = ?, updated_at = ?
         WHERE id = ?`,
      )
        .bind(email, now, now, id)
        .run();
    } else if (managesBorrowing && managesHome) {
      // Group manager / admin with authority over both entities approves in one step.
      await env.DB.prepare(
        `UPDATE timesheet_entries
         SET status = 'approved',
             borrowing_approved_by = COALESCE(borrowing_approved_by, ?),
             borrowing_approved_at = COALESCE(borrowing_approved_at, ?),
             home_approved_by = ?,
             home_approved_at = ?,
             updated_at = ?
         WHERE id = ?`,
      )
        .bind(email, now, email, now, now, id)
        .run();
    } else if (row.status === "submitted") {
      if (!managesBorrowing) {
        throw new InvoiceError("Borrowing subsidiary manager approval is required first", 403);
      }
      await env.DB.prepare(
        `UPDATE timesheet_entries
         SET status = 'borrowing_approved', borrowing_approved_by = ?, borrowing_approved_at = ?, updated_at = ?
         WHERE id = ?`,
      )
        .bind(email, now, now, id)
        .run();
    } else {
      // status === "borrowing_approved"
      if (!managesHome) {
        throw new InvoiceError("Home company manager approval is required to finalise", 403);
      }
      await env.DB.prepare(
        `UPDATE timesheet_entries
         SET status = 'approved', home_approved_by = ?, home_approved_at = ?, updated_at = ?
         WHERE id = ?`,
      )
        .bind(email, now, now, id)
        .run();
    }
  }

  const updated = await getEntryRow(env, id);
  if (!updated) throw new InvoiceError("Timesheet entry not found", 404);
  return toEntryOut(tree, updated, caller?.employeeId ?? null, auth);
}

// ---- Settings ----

async function getStandardMonthlyHours(env: Env, legalEntityId: string): Promise<number> {
  const row = await env.DB.prepare(`SELECT standard_monthly_hours FROM timesheet_settings WHERE entity_id = ? LIMIT 1`)
    .bind(legalEntityId)
    .first<{ standard_monthly_hours: number }>();
  return row && Number(row.standard_monthly_hours) > 0 ? Number(row.standard_monthly_hours) : DEFAULT_STANDARD_MONTHLY_HOURS;
}

export async function getTimesheetSettings(
  env: Env,
  tree: Tree,
  access: Map<string, Role>,
  requestedEntityId?: string,
): Promise<TimesheetSettingsResponse> {
  const unitId =
    (requestedEntityId && tree.byId.has(requestedEntityId) ? requestedEntityId : undefined) ??
    [...access.keys()].find((id) => tree.byId.has(id)) ??
    [...tree.byId.keys()][0];
  if (!unitId) throw new InvoiceError("No company unit found", 404);

  const legal = tree.legalUnit(unitId);
  const row = await env.DB.prepare(
    `SELECT entity_id, standard_monthly_hours, updated_by, updated_at FROM timesheet_settings WHERE entity_id = ? LIMIT 1`,
  )
    .bind(legal.id)
    .first<{ entity_id: string; standard_monthly_hours: number; updated_by: string; updated_at: string }>();

  return {
    entityId: legal.id,
    entityName: legal.legalName || legal.name,
    standardMonthlyHours: row ? Number(row.standard_monthly_hours) : DEFAULT_STANDARD_MONTHLY_HOURS,
    updatedBy: row?.updated_by ?? null,
    updatedAt: row?.updated_at ?? null,
  };
}

export async function updateTimesheetSettings(
  env: Env,
  tree: Tree,
  email: string,
  access: Map<string, Role>,
  input: SettingsIn,
  headerUnitId?: string,
): Promise<TimesheetSettingsResponse> {
  const unitId =
    (input.entityId && tree.byId.has(input.entityId) ? input.entityId : undefined) ??
    (headerUnitId && tree.byId.has(headerUnitId) ? headerUnitId : undefined) ??
    [...access.keys()].find((id) => atLeast(access.get(id), "finance") && tree.byId.has(id));

  if (!unitId) throw new InvoiceError("Choose a company unit to update settings for", 400);
  const legal = tree.legalUnit(unitId);
  if (!hasFinanceAccessOn(tree, access, legal.id)) {
    throw new InvoiceError("Finance or admin access on this company is required to change standard monthly hours", 403);
  }

  const now = nowIso();
  const hours = round2(input.standardMonthlyHours);
  await env.DB.prepare(
    `INSERT INTO timesheet_settings (entity_id, standard_monthly_hours, updated_by, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (entity_id) DO UPDATE SET
       standard_monthly_hours = excluded.standard_monthly_hours,
       updated_by = excluded.updated_by,
       updated_at = excluded.updated_at`,
  )
    .bind(legal.id, hours, email, now)
    .run();

  return {
    entityId: legal.id,
    entityName: legal.legalName || legal.name,
    standardMonthlyHours: hours,
    updatedBy: email,
    updatedAt: now,
  };
}

// ---- Cross-Subsidiary Internal Recharges (% of Monthly Salary) ----

interface UnbilledCrossRow {
  id: string;
  employee_id: string;
  first_name: string;
  last_name: string;
  preferred_name: string;
  home_entity_id: string;
  target_entity_id: string;
  cost_center: string;
  hours: number;
}

interface ComputedGroup {
  preview: RechargePreviewGroup;
  entryIds: string[];
  storedLineItems: Array<{
    employeeId: string;
    employeeName: string;
    costCenter: string;
    hours: number;
    salarySharePct: number;
    amountPesewas: number;
  }>;
}

async function computeUnbilledGroups(
  env: Env,
  tree: Tree,
  access: Map<string, Role>,
  month: string,
  filterPair?: { lendingEntityId: string; borrowingEntityId: string },
): Promise<ComputedGroup[]> {
  const res = await env.DB.prepare(
    `SELECT t.id, t.employee_id, e.first_name, e.last_name, e.preferred_name,
            t.home_entity_id, t.target_entity_id, t.cost_center, t.hours
     FROM timesheet_entries t
     JOIN employees e ON e.id = t.employee_id
     WHERE t.status = 'approved'
       AND t.recharge_id IS NULL
       AND t.is_cross_subsidiary = 1
       AND substr(t.work_date, 1, 7) = ?
     ORDER BY e.last_name ASC, e.first_name ASC, t.cost_center ASC`,
  )
    .bind(month)
    .all<UnbilledCrossRow>();

  const pairMap = new Map<string, { lendingId: string; borrowingId: string; rows: UnbilledCrossRow[] }>();

  for (const r of res.results) {
    if (!tree.byId.has(r.home_entity_id) || !tree.byId.has(r.target_entity_id)) continue;
    const lendingId = tree.legalUnit(r.home_entity_id).id;
    const borrowingId = tree.legalUnit(r.target_entity_id).id;
    if (lendingId === borrowingId) continue;

    if (filterPair) {
      if (lendingId !== filterPair.lendingEntityId || borrowingId !== filterPair.borrowingEntityId) continue;
    }

    // Caller must have finance/admin role on either lending or borrowing legal company
    if (!hasFinanceAccessOn(tree, access, lendingId) && !hasFinanceAccessOn(tree, access, borrowingId)) continue;

    const key = `${lendingId}::${borrowingId}`;
    let bucket = pairMap.get(key);
    if (!bucket) {
      bucket = { lendingId, borrowingId, rows: [] };
      pairMap.set(key, bucket);
    }
    bucket.rows.push(r);
  }

  if (pairMap.size === 0) return [];

  // Look up active basic salary for each unique employee (kept strictly server-side, NEVER returned).
  const employeeIds = [...new Set([...pairMap.values()].flatMap((b) => b.rows.map((r) => r.employee_id)))];
  const salaryMap = new Map<string, number | null>();
  const monthEnd = `${month}-31`;
  for (const empId of employeeIds) {
    const comp = await env.DB.prepare(
      `SELECT basic_pesewas
       FROM compensation
       WHERE employee_id = ? AND effective_from <= ?
       ORDER BY effective_from DESC, recorded_at DESC
       LIMIT 1`,
    )
      .bind(empId, monthEnd)
      .first<{ basic_pesewas: number }>();
    salaryMap.set(empId, comp ? Number(comp.basic_pesewas) : null);
  }

  // Look up standard_monthly_hours per lending company
  const stdHoursCache = new Map<string, number>();
  const getStdHours = async (lendingId: string) => {
    const cached = stdHoursCache.get(lendingId);
    if (cached !== undefined) return cached;
    const h = await getStandardMonthlyHours(env, lendingId);
    stdHoursCache.set(lendingId, h);
    return h;
  };

  const out: ComputedGroup[] = [];

  for (const bucket of pairMap.values()) {
    const standardMonthlyHours = await getStdHours(bucket.lendingId);

    // Aggregate by (employeeId, costCenter)
    const lineBuckets = new Map<string, { employeeId: string; employeeName: string; costCenter: string; hours: number }>();
    for (const r of bucket.rows) {
      const cc = (r.cost_center || "").trim() || "General";
      const k = `${r.employee_id}::${cc}`;
      let lb = lineBuckets.get(k);
      if (!lb) {
        lb = { employeeId: r.employee_id, employeeName: formatEmployeeName(r), costCenter: cc, hours: 0 };
        lineBuckets.set(k, lb);
      }
      lb.hours += Number(r.hours);
    }

    const lineItems: RechargeLineItem[] = [];
    const storedLineItems: ComputedGroup["storedLineItems"] = [];
    const costCenterMap = new Map<string, { hours: number; amountPesewas: number }>();
    const missingSalaryEmployees = new Set<string>();

    let totalHours = 0;
    let totalPesewas = 0;

    for (const lb of lineBuckets.values()) {
      const hours = round2(lb.hours);
      const basicPesewas = salaryMap.get(lb.employeeId) ?? null;
      const hasSalary = basicPesewas !== null;
      if (!hasSalary) missingSalaryEmployees.add(lb.employeeId);

      const salarySharePct = Number(((hours / standardMonthlyHours) * 100).toFixed(2));
      const amountPesewas = hasSalary ? Math.round(basicPesewas * (hours / standardMonthlyHours)) : 0;

      totalHours += hours;
      totalPesewas += amountPesewas;

      lineItems.push({
        employeeId: lb.employeeId,
        employeeName: lb.employeeName,
        costCenter: lb.costCenter,
        hours,
        salarySharePct,
        amountPesewas,
        hasSalary,
      });

      // Stored line_items strictly omit raw salary and internal flags
      storedLineItems.push({
        employeeId: lb.employeeId,
        employeeName: lb.employeeName,
        costCenter: lb.costCenter,
        hours,
        salarySharePct,
        amountPesewas,
      });

      const ccAgg = costCenterMap.get(lb.costCenter) ?? { hours: 0, amountPesewas: 0 };
      ccAgg.hours += hours;
      ccAgg.amountPesewas += amountPesewas;
      costCenterMap.set(lb.costCenter, ccAgg);
    }

    const costCenters: RechargeCostCenterSummary[] = [...costCenterMap.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([costCenter, agg]) => ({
        costCenter,
        hours: round2(agg.hours),
        salarySharePct: Number(((agg.hours / standardMonthlyHours) * 100).toFixed(2)),
        amountPesewas: agg.amountPesewas,
      }));

    out.push({
      preview: {
        lendingEntityId: bucket.lendingId,
        lendingEntityName: legalLabel(tree, bucket.lendingId),
        borrowingEntityId: bucket.borrowingId,
        borrowingEntityName: legalLabel(tree, bucket.borrowingId),
        standardMonthlyHours,
        totalHours: round2(totalHours),
        totalSalarySharePct: Number(((totalHours / standardMonthlyHours) * 100).toFixed(2)),
        totalPesewas,
        currency: "GHS",
        entryCount: bucket.rows.length,
        missingSalaryCount: missingSalaryEmployees.size,
        costCenters,
        lineItems,
      },
      entryIds: bucket.rows.map((r) => r.id),
      storedLineItems,
    });
  }

  out.sort(
    (a, b) =>
      a.preview.lendingEntityName.localeCompare(b.preview.lendingEntityName) ||
      a.preview.borrowingEntityName.localeCompare(b.preview.borrowingEntityName),
  );
  return out;
}

function parseLineItems(raw: string): RechargeLineItem[] {
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.map((item) => ({
      employeeId: String(item.employeeId || ""),
      employeeName: String(item.employeeName || ""),
      costCenter: String(item.costCenter || "General"),
      hours: Number(item.hours) || 0,
      salarySharePct: Number(item.salarySharePct) || 0,
      amountPesewas: Math.round(Number(item.amountPesewas) || 0),
    }));
  } catch {
    return [];
  }
}

function toRechargeOut(tree: Tree, row: RechargeRow): InternalRecharge {
  return {
    id: row.id,
    reference: row.reference,
    month: row.month,
    lendingEntityId: row.lending_entity_id,
    lendingEntityName: legalLabel(tree, row.lending_entity_id),
    borrowingEntityId: row.borrowing_entity_id,
    borrowingEntityName: legalLabel(tree, row.borrowing_entity_id),
    standardMonthlyHours: Number(row.standard_monthly_hours),
    totalHours: Number(row.total_hours),
    totalPesewas: Number(row.total_pesewas),
    currency: row.currency,
    status: row.status,
    notes: row.notes,
    lineItems: parseLineItems(row.line_items),
    createdBy: row.created_by,
    createdAt: row.created_at,
    issuedAt: row.issued_at,
    settledAt: row.settled_at,
  };
}

function defaultMonth(): string {
  return isoToday().slice(0, 7);
}

export async function previewRecharges(
  env: Env,
  tree: Tree,
  access: Map<string, Role>,
  monthInput?: string,
): Promise<RechargePreviewResponse> {
  if (!hasAnyFinanceAccess(access)) {
    throw new InvoiceError("Finance or admin access is required to preview internal recharges", 403);
  }
  const month = monthInput && /^\d{4}-\d{2}$/.test(monthInput) ? monthInput : defaultMonth();
  const computed = await computeUnbilledGroups(env, tree, access, month);
  return {
    month,
    groups: computed.map((c) => c.preview),
  };
}

export async function listRecharges(
  env: Env,
  tree: Tree,
  access: Map<string, Role>,
  monthInput?: string,
): Promise<RechargeListResponse> {
  if (!hasAnyFinanceAccess(access)) {
    throw new InvoiceError("Finance or admin access is required to view internal recharges", 403);
  }
  const month = monthInput && /^\d{4}-\d{2}$/.test(monthInput) ? monthInput : defaultMonth();
  const res = await env.DB.prepare(
    `SELECT * FROM internal_recharges WHERE month = ? ORDER BY created_at DESC`,
  )
    .bind(month)
    .all<RechargeRow>();

  const visible = res.results.filter(
    (r) =>
      hasFinanceAccessOn(tree, access, r.lending_entity_id) ||
      hasFinanceAccessOn(tree, access, r.borrowing_entity_id),
  );

  return {
    month,
    recharges: visible.map((r) => toRechargeOut(tree, r)),
  };
}

export async function generateRecharge(
  env: Env,
  tree: Tree,
  email: string,
  access: Map<string, Role>,
  input: GenerateIn,
): Promise<InternalRecharge> {
  if (!tree.byId.has(input.lendingEntityId) || !tree.byId.has(input.borrowingEntityId)) {
    throw new InvoiceError("Choose valid lending and borrowing companies", 400);
  }

  const lendingLegalId = tree.legalUnit(input.lendingEntityId).id;
  const borrowingLegalId = tree.legalUnit(input.borrowingEntityId).id;
  if (lendingLegalId === borrowingLegalId) {
    throw new InvoiceError("Lending and borrowing companies must be different legal entities", 400);
  }

  if (!hasFinanceAccessOn(tree, access, lendingLegalId) && !hasFinanceAccessOn(tree, access, borrowingLegalId)) {
    throw new InvoiceError("Finance or admin access on the lending or borrowing company is required", 403);
  }

  const computed = await computeUnbilledGroups(env, tree, access, input.month, {
    lendingEntityId: lendingLegalId,
    borrowingEntityId: borrowingLegalId,
  });

  const group = computed[0];
  if (!group || group.entryIds.length === 0) {
    throw new InvoiceError("There are no approved unbilled cross-subsidiary hours for this company pair and month", 409);
  }

  const yy = input.month.slice(2, 4);
  const counter = await env.DB.prepare(
    `INSERT INTO hr_counters (key, last) VALUES (?, 1) ON CONFLICT (key) DO UPDATE SET last = last + 1 RETURNING last`,
  )
    .bind(`int-recharge-${yy}`)
    .first<{ last: number }>();

  const seq = Number(counter?.last ?? 1);
  const reference = `INT-${yy}-${String(seq).padStart(4, "0")}`;
  const id = crypto.randomUUID();
  const now = nowIso();

  const insertStmt = env.DB.prepare(
    `INSERT INTO internal_recharges (
      id, reference, month, lending_entity_id, borrowing_entity_id,
      standard_monthly_hours, total_hours, total_pesewas, currency,
      status, notes, line_items, created_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'GHS', 'draft', ?, ?, ?, ?)`,
  ).bind(
    id,
    reference,
    input.month,
    lendingLegalId,
    borrowingLegalId,
    group.preview.standardMonthlyHours,
    group.preview.totalHours,
    group.preview.totalPesewas,
    input.notes || "",
    JSON.stringify(group.storedLineItems),
    email,
    now,
  );

  const updateStmts = group.entryIds.map((entryId) =>
    env.DB.prepare(
      `UPDATE timesheet_entries SET status = 'billed', recharge_id = ?, updated_at = ? WHERE id = ? AND status = 'approved' AND recharge_id IS NULL`,
    ).bind(id, now, entryId),
  );

  await env.DB.batch([insertStmt, ...updateStmts]);

  const saved = await env.DB.prepare(`SELECT * FROM internal_recharges WHERE id = ? LIMIT 1`).bind(id).first<RechargeRow>();
  if (!saved) throw new InvoiceError("Could not load created internal recharge", 500);
  return toRechargeOut(tree, saved);
}

export async function updateRechargeStatus(
  env: Env,
  tree: Tree,
  access: Map<string, Role>,
  id: string,
  input: StatusIn,
): Promise<InternalRecharge> {
  const row = await env.DB.prepare(`SELECT * FROM internal_recharges WHERE id = ? LIMIT 1`).bind(id).first<RechargeRow>();
  if (!row) throw new InvoiceError("Internal recharge not found", 404);

  if (
    !hasFinanceAccessOn(tree, access, row.lending_entity_id) &&
    !hasFinanceAccessOn(tree, access, row.borrowing_entity_id)
  ) {
    throw new InvoiceError("Finance or admin access on the lending or borrowing company is required", 403);
  }

  const now = nowIso();
  if (input.status === "issued") {
    if (row.status !== "draft") {
      throw new InvoiceError("Only draft internal recharges can be issued", 409);
    }
    await env.DB.prepare(`UPDATE internal_recharges SET status = 'issued', issued_at = ? WHERE id = ?`)
      .bind(now, id)
      .run();
  } else if (input.status === "settled") {
    if (row.status !== "issued") {
      throw new InvoiceError("Only issued internal recharges can be marked settled", 409);
    }
    await env.DB.prepare(`UPDATE internal_recharges SET status = 'settled', settled_at = ? WHERE id = ?`)
      .bind(now, id)
      .run();
  }

  const updated = await env.DB.prepare(`SELECT * FROM internal_recharges WHERE id = ? LIMIT 1`).bind(id).first<RechargeRow>();
  if (!updated) throw new InvoiceError("Internal recharge not found", 404);
  return toRechargeOut(tree, updated);
}

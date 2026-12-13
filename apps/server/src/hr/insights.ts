// Centra HR, step 7: the HR dashboard and reports (docs/HR-FRAMEWORK.md, 0.17 step 7).
//
// Both cover the companies the person keeps HR records for. Payroll cost and the restricted
// access log are for vault holders only, and opening them is itself logged.
import type { HrDashboard, HrReport, ReportKey } from "@finance-desk/contracts";
import { CATEGORY_LABEL, REPORTS } from "@finance-desk/contracts";
import { addDays, InvoiceError, isoToday } from "@finance-desk/core";
import { drizzle } from "drizzle-orm/d1";
import { employment } from "../db/hr";
import type { Env } from "../env";
import { fromPesewas } from "../receipts";
import type { Tree } from "../units";
import { logRead, reach } from "../vault";
import { dueForHr } from "./files";
import { subjectsFor, type Subject } from "./lifecycle";
import { currentOf, hrAccess, keeps } from "./people";
import { completedIn, complianceFor, keptPeople } from "./training";

interface Staff extends Subject {
  joinedOn: string;
  leftOn: string | null;
  departmentCode: string | null;
  jobTitle: string;
  category: string;
}

async function all<T>(env: Env, sql: string, ...binds: unknown[]) {
  return (await env.DB.prepare(sql).bind(...binds).all<T>()).results;
}

/** Everyone, joined or left, in the companies this person keeps records for, with their job today. */
async function keptStaff(env: Env, tree: Tree, email: string, today = isoToday(), unitId?: string) {
  const access = await hrAccess(env, tree, email);
  const allKept = [...tree.byId.keys()].filter((id) => keeps(access, id));
  if (!allKept.length) throw new InvoiceError("HR reports are for HR officers and admins", 403);
  const kept = unitId && tree.byId.has(unitId) && allKept.includes(unitId)
    ? tree.subtree(unitId).map((u) => u.id).filter((id) => allKept.includes(id))
    : allKept;
  const keptSet = new Set(kept);
  const people = await all<{ id: string; joined_on: string; left_on: string | null }>(env, "SELECT id, joined_on, left_on FROM employees");
  const jobs = await drizzle(env.DB).select().from(employment);
  const subjects = await subjectsFor(env, people.map((p) => p.id));
  const out: Staff[] = [];
  for (const p of people) {
    const s = subjects.get(p.id);
    if (!s || !keptSet.has(s.entityId)) continue;
    const job = currentOf(jobs.filter((j) => j.employeeId === p.id), today);
    out.push({ ...s, joinedOn: p.joined_on, leftOn: p.left_on, departmentCode: job?.departmentCode ?? null, jobTitle: job?.jobTitle ?? "", category: job?.category ?? "" });
  }
  return { staff: out, access, kept, keptSet };
}

const monthOf = (d: string) => d.slice(0, 7);
function lastMonths(today: string, n: number) {
  const out: string[] = [];
  const [y, m] = today.split("-").map(Number);
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(d.toISOString().slice(0, 7));
  }
  return out;
}

export async function hrDashboard(env: Env, tree: Tree, email: string, today = isoToday(), unitId?: string): Promise<HrDashboard> {
  const { staff, keptSet } = await keptStaff(env, tree, email, today, unitId);
  const active = staff.filter((s) => s.status === "active");
  const ids = new Set(staff.map((s) => s.id));
  const month = monthOf(today);
  const yearAgo = addDays(today, -365);
  const leavers12 = staff.filter((s) => s.leftOn && s.leftOn > yearAgo && s.leftOn <= today).length;
  const vault = (await reach(env, tree, email)) === "all";
  const [leave, present, reviewsOpen, checklistsOpen, vacanciesOpen, vacanciesPending, cases, overdueReviews, overdueTasks] = await Promise.all([
    all<{ employee_id: string }>(env, "SELECT DISTINCT employee_id FROM leave_requests WHERE status = 'approved' AND starts_on <= ? AND ends_on >= ?", today, today),
    all<{ employee_id: string; late: number }>(env, "SELECT employee_id, late FROM attendance WHERE day = ? AND clock_in IS NOT NULL", today),
    all<{ employee_id: string }>(env, "SELECT employee_id FROM reviews WHERE status IN ('self', 'manager', 'acknowledge')"),
    all<{ employee_id: string }>(env, "SELECT employee_id FROM hr_checklists WHERE status = 'open'"),
    all<{ entity_id: string }>(env, "SELECT entity_id FROM vacancies WHERE status = 'open'"),
    all<{ entity_id: string }>(env, "SELECT entity_id FROM vacancies WHERE status = 'pending'"),
    vault ? all<{ n: number }>(env, "SELECT COUNT(*) AS n FROM hr_cases WHERE status NOT IN ('closed')") : Promise.resolve(null),
    all<{ employee_id: string }>(env, "SELECT employee_id FROM reviews WHERE status IN ('self', 'manager', 'acknowledge') AND due_on < ?", today),
    all<{ employee_id: string }>(env, "SELECT c.employee_id FROM hr_checklist_tasks t JOIN hr_checklists c ON c.id = t.checklist_id WHERE c.status = 'open' AND t.status NOT IN ('completed', 'waived') AND t.due_on < ?", today),
  ]);
  const mine = <T extends { employee_id: string }>(rows: T[]) => rows.filter((r) => ids.has(r.employee_id));
  const keptUnit = (rows: { entity_id: string }[]) => rows.filter((r) => keptSet.has(r.entity_id)).length;
  const byCompany = new Map<string, number>();
  const byCategory = new Map<string, number>();
  for (const s of active) {
    const legal = tree.legalUnit(s.entityId);
    byCompany.set(legal.name, (byCompany.get(legal.name) ?? 0) + 1);
    byCategory.set(s.category, (byCategory.get(s.category) ?? 0) + 1);
  }
  const due = await dueForHr(env, tree, email, today);
  const presentToday = mine(present);
  const alerts: HrDashboard["alerts"] = [];
  const add = (n: number, tone: "warn" | "danger" | "neutral", text: string, link: string) => n > 0 && alerts.push({ tone, text: text.replace("{n}", String(n)).replace("{s}", n === 1 ? "" : "s"), link });
  add(due.contractsEnding.length, "warn", "{n} contract{s} ending soon", "/hr/contracts");
  add(due.probationsEnding.length, "warn", "{n} probation{s} ending soon", "/hr/contracts");
  add(due.documentsExpiring.length, "warn", "{n} document{s} expiring", "/hr/contracts");
  add(due.documentsToVerify.length, "neutral", "{n} document{s} to verify", "/hr/contracts");
  add(mine(overdueReviews).length, "danger", "{n} review{s} overdue", "/hr/performance");
  add(mine(overdueTasks).length, "danger", "{n} onboarding or exit step{s} overdue", "/hr/lifecycle");
  add(keptUnit(vacanciesPending), "neutral", "{n} vacanc{s} waiting for approval".replace("vacanc{s}", keptUnit(vacanciesPending) === 1 ? "vacancy" : "vacancies"), "/hr/recruitment");
  add(presentToday.filter((p) => p.late).length, "neutral", "{n} late today", "/hr/attendance");
  // Mandatory training not held, or lapsed, and certificates lapsing within 60 days.
  const kept = await keptPeople(env, tree, email);
  const compliance = await complianceFor(env, tree, kept.people, today);
  add(compliance.filter((r) => r.status === "missing" || r.status === "lapsed").length, "danger", "{n} mandatory training gap{s}", "/hr/training");
  add(compliance.filter((r) => r.status === "expiring").length, "warn", "{n} training certificate{s} lapsing soon", "/hr/training");
  return {
    figures: {
      headcount: active.length,
      joinersThisMonth: staff.filter((s) => monthOf(s.joinedOn) === month).length,
      leaversThisMonth: staff.filter((s) => s.leftOn && monthOf(s.leftOn) === month).length,
      turnover12m: active.length ? Math.round((leavers12 / active.length) * 1000) / 10 : 0,
      openVacancies: keptUnit(vacanciesOpen),
      onLeaveToday: mine(leave).length,
      presentToday: presentToday.length,
      lateToday: presentToday.filter((p) => p.late).length,
      reviewsInProgress: mine(reviewsOpen).length,
      openChecklists: mine(checklistsOpen).length,
      openCases: cases ? cases[0].n : null,
    },
    byCompany: [...byCompany].map(([name, headcount]) => ({ name, headcount })).sort((a, b) => b.headcount - a.headcount),
    byCategory: [...byCategory].map(([category, headcount]) => ({ category: CATEGORY_LABEL[category as keyof typeof CATEGORY_LABEL] ?? category, headcount })).sort((a, b) => b.headcount - a.headcount),
    movements: lastMonths(today, 12).map((m) => ({ month: m, joiners: staff.filter((s) => monthOf(s.joinedOn) === m).length, leavers: staff.filter((s) => s.leftOn && monthOf(s.leftOn) === m).length })),
    alerts,
  };
}

const cell = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (columns: string[], rows: (string | number)[][]) => [columns, ...rows].map((r) => r.map(cell).join(",")).join("\n");

/** One HR report, with the same rows as CSV. */
export async function hrReport(env: Env, tree: Tree, email: string, key: ReportKey, range: { from?: string; to?: string }, today = isoToday()): Promise<HrReport> {
  const meta = REPORTS.find((r) => r.key === key)!;
  const from = meta.range ? range.from || `${today.slice(0, 4)}-01-01` : null;
  const to = meta.range ? range.to || today : null;
  if (meta.vault) {
    if ((await reach(env, tree, email)) !== "all") throw new InvoiceError("This report needs a vault grant", 403);
    await logRead(env, email, `report:${key}`, "read", [key], `Ran the ${meta.title.toLowerCase()} report for ${from} to ${to}`);
  }
  const { staff, access } = meta.vault ? { staff: [] as Staff[], access: new Map<string, string>() } : await keptStaff(env, tree, email, today);
  const byId = new Map(staff.map((s) => [s.id, s]));
  const unit = (s: Staff) => tree.byId.get(s.entityId)?.name ?? s.entityId;
  const cat = (c: string) => CATEGORY_LABEL[c as keyof typeof CATEGORY_LABEL] ?? c;
  let columns: string[] = [];
  let rows: (string | number)[][] = [];
  switch (key) {
    case "headcount":
      columns = ["Staff ID", "Name", "Company", "Department", "Job", "Category", "Joined"];
      rows = staff.filter((s) => s.status === "active").map((s) => [s.id, s.name, unit(s), s.departmentCode ?? "", s.jobTitle, cat(s.category), s.joinedOn]);
      break;
    case "movements":
      columns = ["Staff ID", "Name", "Company", "Movement", "Date", "Job"];
      rows = [
        ...staff.filter((s) => s.joinedOn >= from! && s.joinedOn <= to!).map((s) => [s.id, s.name, unit(s), "Joined", s.joinedOn, s.jobTitle]),
        ...staff.filter((s) => s.leftOn && s.leftOn >= from! && s.leftOn <= to!).map((s) => [s.id, s.name, unit(s), "Left", s.leftOn!, s.jobTitle]),
      ].sort((a, b) => String(a[4]).localeCompare(String(b[4])));
      break;
    case "leave_taken": {
      const list = await all<{ employee_id: string; name: string; starts_on: string; ends_on: string; days: number; paid: number }>(env, "SELECT r.employee_id, t.name, r.starts_on, r.ends_on, r.days, t.paid FROM leave_requests r JOIN leave_types t ON t.id = r.type_id WHERE r.status = 'approved' AND r.starts_on <= ? AND r.ends_on >= ? ORDER BY r.starts_on", to, from);
      columns = ["Staff ID", "Name", "Company", "Leave", "From", "To", "Days", "Paid"];
      rows = list.filter((l) => byId.has(l.employee_id)).map((l) => { const s = byId.get(l.employee_id)!; return [s.id, s.name, unit(s), l.name, l.starts_on, l.ends_on, l.days, l.paid ? "Yes" : "No"]; });
      break;
    }
    case "leave_balances": {
      const year = Number(today.slice(0, 4));
      const list = await all<{ employee_id: string; name: string; days: number }>(env, "SELECT l.employee_id, t.name, SUM(l.days) AS days FROM leave_ledger l JOIN leave_types t ON t.id = l.type_id WHERE l.year = ? AND t.tracked = 1 GROUP BY l.employee_id, t.name ORDER BY l.employee_id", year);
      columns = ["Staff ID", "Name", "Company", "Leave", "Year", "Days left"];
      rows = list.filter((l) => byId.get(l.employee_id)?.status === "active").map((l) => { const s = byId.get(l.employee_id)!; return [s.id, s.name, unit(s), l.name, year, Math.round(l.days * 10) / 10]; });
      break;
    }
    case "contracts": {
      const list = await all<{ employee_id: string; type: string; reference: string; starts_on: string; ends_on: string | null; renewal: string }>(env, "SELECT employee_id, type, reference, starts_on, ends_on, renewal FROM employee_contracts WHERE starts_on <= ? AND (ends_on IS NULL OR ends_on >= ?) ORDER BY ends_on IS NULL, ends_on", today, today);
      columns = ["Staff ID", "Name", "Company", "Type", "Reference", "Starts", "Ends", "Renewal"];
      rows = list.filter((c) => byId.has(c.employee_id)).map((c) => { const s = byId.get(c.employee_id)!; return [s.id, s.name, unit(s), c.type.replace("_", " "), c.reference, c.starts_on, c.ends_on ?? "Open-ended", c.renewal]; });
      break;
    }
    case "probation": {
      const list = await all<{ employee_id: string; starts_on: string; probation_months: number; probation_confirmed_on: string | null }>(env, "SELECT employee_id, starts_on, probation_months, probation_confirmed_on FROM employee_contracts WHERE probation_months > 0 ORDER BY starts_on DESC");
      const revs = await all<{ employee_id: string; kind: string; status: string; recommendation: string | null }>(env, "SELECT employee_id, kind, status, recommendation FROM reviews WHERE kind LIKE 'probation_%' AND status != 'cancelled'");
      columns = ["Staff ID", "Name", "Company", "Started", "Probation ends", "Confirmed", "Reviews done", "Latest recommendation"];
      rows = list.filter((c) => byId.get(c.employee_id)?.status === "active").map((c) => {
        const s = byId.get(c.employee_id)!;
        const [y, m, d] = c.starts_on.split("-").map(Number);
        const ends = new Date(Date.UTC(y, m - 1 + c.probation_months, d)).toISOString().slice(0, 10);
        const mineR = revs.filter((r) => r.employee_id === c.employee_id);
        const latest = mineR.filter((r) => r.recommendation).sort((a, b) => b.kind.localeCompare(a.kind))[0];
        return [s.id, s.name, unit(s), c.starts_on, ends, c.probation_confirmed_on ?? "", `${mineR.filter((r) => r.status === "done" || r.status === "acknowledge").length} of ${mineR.length}`, latest?.recommendation ?? ""];
      });
      break;
    }
    case "recruitment": {
      const vacs = await all<{ id: string; entity_id: string; job_title: string; status: string; headcount: number; filled: number; created_at: string }>(env, "SELECT id, entity_id, job_title, status, headcount, filled, created_at FROM vacancies ORDER BY created_at DESC");
      const apps = await all<{ vacancy_id: string; stage: string }>(env, "SELECT vacancy_id, stage FROM applications");
      columns = ["Vacancy", "Company", "Status", "Asked for", "Candidates", "At interview", "At offer", "Hired", "Filled"];
      rows = vacs
        .filter((v) => keeps(access, v.entity_id) && v.created_at.slice(0, 10) >= from! && v.created_at.slice(0, 10) <= to!)
        .map((v) => {
          const a = apps.filter((x) => x.vacancy_id === v.id);
          const n = (s: string) => a.filter((x) => x.stage === s).length;
          return [v.job_title, tree.byId.get(v.entity_id)?.name ?? v.entity_id, v.status.replace("_", " "), v.created_at.slice(0, 10), a.length, n("interview"), n("offer"), n("hired"), `${v.filled} of ${v.headcount}`];
        });
      break;
    }
    case "reviews": {
      const list = await all<{ employee_id: string; kind: string; status: string; due_on: string; rating: number | null; self_rating: number | null; reviewer: string }>(env, "SELECT employee_id, kind, status, due_on, rating, self_rating, reviewer FROM reviews WHERE status != 'cancelled' AND due_on >= ? AND due_on <= ? ORDER BY due_on", from, to);
      columns = ["Staff ID", "Name", "Company", "Review", "Due", "Status", "Reviewer", "Own rating", "Rating"];
      rows = list.filter((r) => byId.has(r.employee_id)).map((r) => { const s = byId.get(r.employee_id)!; return [s.id, s.name, unit(s), r.kind.replace("_", " "), r.due_on, r.status, r.reviewer, r.self_rating ?? "", r.rating ?? ""]; });
      break;
    }
    case "documents": {
      const soon = addDays(today, 90);
      const list = await all<{ employee_id: string; title: string; category: string; expires_on: string | null; verified_at: string | null }>(env, "SELECT employee_id, title, category, expires_on, verified_at FROM employee_documents WHERE removed_at IS NULL AND ((expires_on IS NOT NULL AND expires_on <= ?) OR verified_at IS NULL) ORDER BY expires_on", soon);
      columns = ["Staff ID", "Name", "Company", "Document", "Category", "Expires", "State"];
      rows = list.filter((d) => byId.has(d.employee_id)).map((d) => { const s = byId.get(d.employee_id)!; return [s.id, s.name, unit(s), d.title, d.category, d.expires_on ?? "", d.expires_on && d.expires_on < today ? "Expired" : d.expires_on && d.expires_on <= soon ? "Expiring" : "Not verified"]; });
      break;
    }
    case "attendance": {
      const list = await all<{ employee_id: string; day: string; late: number; clock_in: string | null; clock_out: string | null }>(env, "SELECT employee_id, day, late, clock_in, clock_out FROM attendance WHERE day >= ? AND day <= ?", from, to);
      columns = ["Staff ID", "Name", "Company", "Days present", "Days late", "Hours"];
      const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
      rows = staff
        .filter((s) => s.status === "active")
        .map((s) => {
          const mineA = list.filter((a) => a.employee_id === s.id && a.clock_in);
          const hours = mineA.reduce((h, a) => h + (a.clock_in && a.clock_out ? (minutes(a.clock_out) - minutes(a.clock_in)) / 60 : 0), 0);
          return [s.id, s.name, unit(s), mineA.length, mineA.filter((a) => a.late).length, Math.round(hours * 10) / 10];
        });
      break;
    }
    case "payroll_cost": {
      const list = await all<{ entity_id: string; month: string; totals: string; prepared_by: string; prepared_at: string }>(env, "SELECT entity_id, month, totals, prepared_by, prepared_at FROM payroll_drafts WHERE month >= ? AND month <= ? ORDER BY month, prepared_at", from!.slice(0, 7), to!.slice(0, 7));
      const latest = new Map<string, (typeof list)[number]>();
      for (const p of list) latest.set(`${p.entity_id}:${p.month}`, p);
      columns = ["Company", "Month", "People", "Gross", "SSNIT employer 13%", "Cost to the company", "PAYE", "Net", "Prepared by"];
      rows = [...latest.values()].map((p) => {
        const t = JSON.parse(p.totals) as { employees: number; gross: string; ssnitEmployer: string; paye: string; net: string };
        const cost = Math.round((Number(t.gross) + Number(t.ssnitEmployer)) * 100);
        return [tree.byId.get(p.entity_id)?.name ?? p.entity_id, p.month, t.employees, t.gross, t.ssnitEmployer, fromPesewas(cost), t.paye, t.net, p.prepared_by];
      });
      break;
    }
    case "training_completed": {
      const list = await completedIn(env, staff.map((s) => s.id), from!, to!);
      columns = ["Staff ID", "Name", "Company", "Department", "Course", "Provider", "Completed", "Outcome"];
      rows = list
        .map((r) => { const s = byId.get(r.employeeId)!; return [s.id, s.name, unit(s), s.departmentCode ?? "", r.courseTitle, r.provider, r.completedOn ?? r.startsOn, r.outcome ?? ""]; })
        .sort((a, b) => String(a[6]).localeCompare(String(b[6])));
      break;
    }
    case "training_compliance": {
      const { people } = await keptPeople(env, tree, email);
      const list = await complianceFor(env, tree, people, today);
      const word = { ok: "Held", expiring: "Lapses within 60 days", lapsed: "Lapsed", missing: "Not held" } as const;
      columns = ["Staff ID", "Name", "Company", "Department", "Course", "State", "Valid until"];
      rows = list.map((r) => [r.employeeId, r.employeeName, r.entityName, r.department ?? "", r.courseTitle, word[r.status], r.expiresOn ?? ""]);
      break;
    }
    case "access_audit": {
      const list = await all<{ reader: string; subject: string; action: string; fields: string; reason: string; at: string }>(env, "SELECT reader, subject, action, fields, reason, at FROM restricted_reads WHERE substr(at, 1, 10) >= ? AND substr(at, 1, 10) <= ? ORDER BY at DESC LIMIT 5000", from, to);
      columns = ["When", "Who", "Whose record", "Action", "What", "Reason"];
      rows = list.map((r) => [r.at, r.reader, r.subject, r.action === "read" ? "Opened" : "Changed", r.fields, r.reason]);
      break;
    }
  }
  return { key, title: meta.title, from, to, columns, rows, csv: toCsv(columns, rows) };
}

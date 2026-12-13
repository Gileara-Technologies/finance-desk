import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { saveBlob } from "./platform";
import { useCurrentUnit } from "./session";

const useHrUnit = () => useCurrentUnit()?.id;

export const hrKeys = {
  options: ["hr", "options"] as const,
  me: ["hr", "me"] as const,
  people: (q: Record<string, string | undefined>) => ["hr", "people", q] as const,
  person: (id: string) => ["hr", "person", id] as const,
  myChanges: ["hr", "me", "changes"] as const,
  changes: ["hr", "changes"] as const,
  file: (id: string) => ["hr", "file", id] as const,
  due: ["hr", "due"] as const,
  myLeave: (year: number) => ["hr", "leave", "me", year] as const,
  leaveApprovals: ["hr", "leave", "approvals"] as const,
  calendar: (month: string) => ["hr", "leave", "calendar", month] as const,
  personLeave: (id: string, year: number) => ["hr", "leave", "person", id, year] as const,
  leaveSettings: (year: number) => ["hr", "leave", "settings", year] as const,
  lifecycle: (id: string) => ["hr", "life", "person", id] as const,
  myTasks: ["hr", "life", "tasks"] as const,
  board: ["hr", "life", "board"] as const,
  checklistSettings: ["hr", "life", "settings"] as const,
  pay: (id: string, reason: string) => ["hr", "pay", "person", id, reason] as const,
  paySettings: ["hr", "pay", "settings"] as const,
  payroll: (entity: string, month: string) => ["hr", "pay", "payroll", entity, month] as const,
  approvals: ["hr", "approvals"] as const,
  vacancies: ["hr", "recruit", "list"] as const,
  vacancy: (id: string) => ["hr", "recruit", "vacancy", id] as const,
  myReviews: ["hr", "perf", "me"] as const,
  performance: ["hr", "perf", "board"] as const,
  personReviews: (id: string) => ["hr", "perf", "person", id] as const,
  cases: ["hr", "cases", "list"] as const,
  case: (id: string, reason: string) => ["hr", "cases", "one", id, reason] as const,
  myAttendance: ["hr", "attendance", "me"] as const,
  attendanceDay: (day: string) => ["hr", "attendance", "day", day] as const,
  dashboard: ["hr", "dashboard"] as const,
  report: (key: string, from: string, to: string) => ["hr", "report", key, from, to] as const,
  lines: (entityId: string) => ["hr", "lines", "view", entityId] as const,
  team: ["hr", "lines", "team"] as const,
  contractTemplates: ["hr", "contract-docs", "templates"] as const,
  contractDocs: ["hr", "contract-docs", "list"] as const,
  contractDoc: (id: string) => ["hr", "contract-docs", "one", id] as const,
  openRoles: ["hr", "recruit", "open-roles"] as const,
  interviews: ["hr", "recruit", "interviews"] as const,
  myTraining: ["hr", "training", "me"] as const,
  training: ["hr", "training", "board"] as const,
  personTraining: (id: string) => ["hr", "training", "person", id] as const,
};

export const useMyTraining = () => useQuery({ queryKey: hrKeys.myTraining, queryFn: () => api("GET /api/hr/training/me") });
export const useTrainingBoard = () => {
  const unit = useHrUnit();
  return useQuery({ queryKey: [...hrKeys.training, unit], queryFn: () => api("GET /api/hr/training", { unit }), retry: false });
};
export const usePersonTraining = (id: string) => useQuery({ queryKey: hrKeys.personTraining(id), queryFn: () => api("GET /api/hr/people/:id/training", { params: { id } }), retry: false });

export const useHrOptions = () => useQuery({ queryKey: hrKeys.options, queryFn: () => api("GET /api/hr/options"), staleTime: 5 * 60_000 });
export const useMyRecord = () => useQuery({ queryKey: hrKeys.me, queryFn: () => api("GET /api/hr/me") });
export const usePeople = (q: { q?: string; unit?: string; status?: string }) => {
  const activeUnit = useHrUnit();
  const effective = { ...q, unit: q.unit ?? activeUnit };
  return useQuery({ queryKey: hrKeys.people(effective), queryFn: () => api("GET /api/hr/people", { query: effective, unit: effective.unit }) });
};
export const usePerson = (id: string) => useQuery({ queryKey: hrKeys.person(id), queryFn: () => api("GET /api/hr/people/:id", { params: { id } }) });

export const useLines = (entityId: string) => {
  const activeUnit = useHrUnit();
  const resolved = entityId || activeUnit || "";
  return useQuery({ queryKey: hrKeys.lines(resolved), queryFn: () => api("GET /api/hr/lines", { query: resolved ? { entityId: resolved } : {}, unit: activeUnit }) });
};
export const useContractTemplates = (enabled = true) => {
  const unit = useHrUnit();
  return useQuery({ queryKey: [...hrKeys.contractTemplates, unit], queryFn: () => api("GET /api/hr/contract-templates", { unit }), enabled, retry: false });
};
export const useContractDocs = () => {
  const unit = useHrUnit();
  return useQuery({ queryKey: [...hrKeys.contractDocs, unit], queryFn: () => api("GET /api/hr/contract-docs", { unit }) });
};
export const useContractDoc = (id: string) => useQuery({ queryKey: hrKeys.contractDoc(id), queryFn: () => api("GET /api/hr/contract-docs/:id", { params: { id } }), retry: false });
export const useMyTeam = () => useQuery({ queryKey: hrKeys.team, queryFn: () => api("GET /api/hr/team") });

export const useMyChanges = () => useQuery({ queryKey: hrKeys.myChanges, queryFn: () => api("GET /api/hr/me/changes") });
export const useChangesForHr = (enabled = true) => {
  const unit = useHrUnit();
  return useQuery({ queryKey: [...hrKeys.changes, unit], queryFn: () => api("GET /api/hr/changes", { unit }), enabled });
};

export const usePersonnelFile = (id: string) => useQuery({ queryKey: hrKeys.file(id), queryFn: () => api("GET /api/hr/people/:id/file", { params: { id } }) });
export const useDue = (enabled = true) => {
  const unit = useHrUnit();
  return useQuery({ queryKey: [...hrKeys.due, unit], queryFn: () => api("GET /api/hr/due", { unit }), enabled });
};

export const useMyLeave = (year: number) => useQuery({ queryKey: hrKeys.myLeave(year), queryFn: () => api("GET /api/hr/leave/me", { query: { year: String(year) } }) });
export const useLeaveApprovals = () => {
  const unit = useHrUnit();
  return useQuery({ queryKey: [...hrKeys.leaveApprovals, unit], queryFn: () => api("GET /api/hr/leave/approvals", { unit }) });
};
export const useLeaveCalendar = (month: string) => {
  const unit = useHrUnit();
  return useQuery({ queryKey: [...hrKeys.calendar(month), unit], queryFn: () => api("GET /api/hr/leave/calendar", { query: { month }, unit }) });
};
export const usePersonLeave = (id: string, year: number) => useQuery({ queryKey: hrKeys.personLeave(id, year), queryFn: () => api("GET /api/hr/people/:id/leave", { params: { id }, query: { year: String(year) } }) });
export const useLeaveSettings = (year: number, enabled = true) => useQuery({ queryKey: hrKeys.leaveSettings(year), queryFn: () => api("GET /api/hr/leave/settings", { query: { year: String(year) } }), enabled });

export const useLifecycle = (id: string) => useQuery({ queryKey: hrKeys.lifecycle(id), queryFn: () => api("GET /api/hr/people/:id/lifecycle", { params: { id } }) });
export const useMyTasks = () => useQuery({ queryKey: hrKeys.myTasks, queryFn: () => api("GET /api/hr/tasks/me") });
export const useLifecycleBoard = (enabled = true) => {
  const unit = useHrUnit();
  return useQuery({ queryKey: [...hrKeys.board, unit], queryFn: () => api("GET /api/hr/lifecycle", { unit }), enabled });
};
export const useChecklistSettings = () => useQuery({ queryKey: hrKeys.checklistSettings, queryFn: () => api("GET /api/hr/checklists/settings") });

export const usePersonPay = (id: string, reason: string, enabled = true) =>
  useQuery({ queryKey: hrKeys.pay(id, reason), queryFn: () => api("GET /api/hr/people/:id/pay", { params: { id }, query: { reason: reason || undefined } }), enabled, retry: false });
export const usePaySettings = () => useQuery({ queryKey: hrKeys.paySettings, queryFn: () => api("GET /api/hr/pay/settings") });
export const useHrApprovals = () => {
  const unit = useHrUnit();
  return useQuery({ queryKey: [...hrKeys.approvals, unit], queryFn: () => api("GET /api/hr/approvals", { unit }) });
};

export const useVacancies = () => {
  const unit = useHrUnit();
  return useQuery({ queryKey: [...hrKeys.vacancies, unit], queryFn: () => api("GET /api/hr/vacancies", { unit }) });
};
export const useVacancy = (id: string) => useQuery({ queryKey: hrKeys.vacancy(id), queryFn: () => api("GET /api/hr/vacancies/:id", { params: { id } }) });
export const useOpenRoles = () => useQuery({ queryKey: hrKeys.openRoles, queryFn: () => api("GET /api/hr/open-roles") });
export const useInterviews = () => useQuery({ queryKey: hrKeys.interviews, queryFn: () => api("GET /api/hr/interviews") });
export const useMyReviews = () => useQuery({ queryKey: hrKeys.myReviews, queryFn: () => api("GET /api/hr/reviews/me") });
export const usePerformance = (enabled = true) => {
  const unit = useHrUnit();
  return useQuery({ queryKey: [...hrKeys.performance, unit], queryFn: () => api("GET /api/hr/performance", { unit }), enabled });
};
export const usePersonReviews = (id: string) => useQuery({ queryKey: hrKeys.personReviews(id), queryFn: () => api("GET /api/hr/people/:id/reviews", { params: { id } }), retry: false });

export const useCases = () => {
  const unit = useHrUnit();
  return useQuery({ queryKey: [...hrKeys.cases, unit], queryFn: () => api("GET /api/hr/cases", { unit }) });
};
export const useCase = (id: string, reason: string) => useQuery({ queryKey: hrKeys.case(id, reason), queryFn: () => api("GET /api/hr/cases/:id", { params: { id }, query: { reason: reason || undefined } }), retry: false });
export const useMyAttendance = () => useQuery({ queryKey: hrKeys.myAttendance, queryFn: () => api("GET /api/hr/attendance/me") });
export const useAttendanceDay = (day: string, enabled = true) => {
  const unit = useHrUnit();
  return useQuery({ queryKey: [...hrKeys.attendanceDay(day), unit], queryFn: () => api("GET /api/hr/attendance", { query: { day }, unit }), enabled, retry: false });
};
export const useHrDashboard = (enabled = true) => {
  const unit = useHrUnit();
  return useQuery({ queryKey: [...hrKeys.dashboard, unit], queryFn: () => api("GET /api/hr/dashboard", { unit }), enabled, retry: false });
};
export const useReport = (key: string, from: string, to: string, enabled: boolean) => {
  const unit = useHrUnit();
  return useQuery({ queryKey: [...hrKeys.report(key, from, to), unit], queryFn: () => api("GET /api/hr/reports/:key", { params: { key }, query: { from: from || undefined, to: to || undefined }, unit }), enabled, retry: false });
};

/** Save text as a file the browser downloads. */
export function downloadText(text: string, name: string, type = "text/csv") {
  return saveBlob(new Blob([text], { type }), name);
}

/** "GHS 5,500.00" from "5500.00" */
export const cedis = (amount: string | number) => `GHS ${Number(amount).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** "3 days before", "on the day", "14 days after" */
export const dueDaysText = (n: number, anchor: string) => (n === 0 ? `on the ${anchor}` : `${Math.abs(n)} day${Math.abs(n) === 1 ? "" : "s"} ${n < 0 ? "before" : "after"}`);

/** "4 days", "½ day", "2½ days" */
export const daysText = (n: number) => {
  const whole = Math.floor(n);
  const half = n - whole >= 0.5 ? "½" : "";
  const shown = whole === 0 && half ? half : `${whole}${half}`;
  return `${shown} day${n === 1 || n === 0.5 ? "" : "s"}`;
};

/** "1.2 MB" */
export const fileSize = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** "3 Dec 2026" */
export const day = (iso: string | null | undefined) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");

export const today = () => new Date().toISOString().slice(0, 10);

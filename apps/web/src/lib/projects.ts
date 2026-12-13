import {
  DEFAULT_PM_WORKFLOW_STAGES,
  DEV_PM_WORKFLOW_STAGES,
  PM_ASSIGNMENT_STATUS_LABEL,
  PM_PROJECT_STATUS_LABEL,
  PM_RECURRENCE_RULE_LABEL,
  PM_TASK_CATEGORY_LABEL,
  PM_TASK_PRIORITY_LABEL,
  PM_TASK_STATUS_LABEL,
  PM_TASK_VISIBILITY_LABEL,
  type PmAssignmentStatus,
  type PmProjectStatus,
  type PmRecurrenceRule,
  type PmTask,
  type PmTaskCategory,
  type PmTaskPriority,
  type PmTaskStatus,
  type PmTaskVisibility,
} from "@finance-desk/contracts";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { useCurrentUnit } from "./session";

export const pmKeys = {
  all: ["pm"] as const,
  options: ["pm", "options"] as const,
  dashboard: (entityId?: string) => ["pm", "dashboard", entityId ?? ""] as const,
  departments: (entityId?: string) => ["pm", "departments", entityId ?? ""] as const,
  department: (id: string) => ["pm", "department", id] as const,
  projects: (q?: Record<string, string | undefined>) => ["pm", "projects", q ?? {}] as const,
  project: (id: string) => ["pm", "project", id] as const,
  tasks: (q?: Record<string, string | undefined>) => ["pm", "tasks", q ?? {}] as const,
  task: (id: string) => ["pm", "task", id] as const,
};

// ---- Typed TanStack Query hooks ----

export const usePmOptions = () => {
  const unit = useCurrentUnit()?.id;
  return useQuery({
    queryKey: [...pmKeys.options, unit ?? ""],
    queryFn: () => api("GET /api/projects/options", { unit }),
    staleTime: 60_000,
  });
};

export const usePmDashboard = (entityId?: string) =>
  useQuery({
    queryKey: pmKeys.dashboard(entityId),
    queryFn: () => api("GET /api/projects/dashboard", { query: entityId ? { entityId } : undefined }),
  });

export const usePmDepartments = (entityId?: string) =>
  useQuery({
    queryKey: pmKeys.departments(entityId),
    queryFn: () => api("GET /api/projects/departments", { query: entityId ? { entityId } : undefined }),
  });

export const usePmDepartment = (id: string, enabled = true) =>
  useQuery({
    queryKey: pmKeys.department(id),
    queryFn: () => api("GET /api/projects/departments/:id", { params: { id } }),
    enabled: Boolean(id) && enabled,
  });

export const usePmProjects = (query?: { entityId?: string; status?: string; q?: string }) =>
  useQuery({
    queryKey: pmKeys.projects(query),
    queryFn: () => api("GET /api/projects/projects", { query }),
  });

export const usePmProject = (id: string, enabled = true) =>
  useQuery({
    queryKey: pmKeys.project(id),
    queryFn: () => api("GET /api/projects/projects/:id", { params: { id } }),
    enabled: Boolean(id) && enabled,
  });

export type PmTasksQuery = {
  entityId?: string;
  scope?: string;
  status?: string;
  priority?: string;
  category?: string;
  departmentId?: string;
  projectId?: string;
  assigneeId?: string;
  archived?: string;
  q?: string;
};

export const usePmTasks = (query?: PmTasksQuery) =>
  useQuery({
    queryKey: pmKeys.tasks(query),
    queryFn: () => api("GET /api/projects/tasks", { query }),
  });

export const usePmTask = (id: string, enabled = true) =>
  useQuery({
    queryKey: pmKeys.task(id),
    queryFn: () => api("GET /api/projects/tasks/:id", { params: { id } }),
    enabled: Boolean(id) && enabled,
  });

// ---- Status, priority & category tones ----

export type PmTone = "ok" | "warn" | "danger" | "neutral";

export const PM_TASK_STATUSES: PmTaskStatus[] = [
  "BACKLOG",
  "NEW",
  "TODO",
  "IN_PROGRESS",
  "IN_REVIEW",
  "TESTING",
  "BUSINESS_ACCEPTANCE",
  "COMPLETED",
  "BLOCKED",
  "CLOSED",
];

export const PM_TASK_PRIORITIES: PmTaskPriority[] = ["P0", "P1", "P2", "P3"];
export const PM_TASK_CATEGORIES: PmTaskCategory[] = ["INDIVIDUAL", "DEPARTMENT", "CROSS_DEPARTMENT"];
export const PM_TASK_VISIBILITIES: PmTaskVisibility[] = ["PUBLIC", "DEPARTMENT", "PRIVATE"];
export const PM_PROJECT_STATUSES: PmProjectStatus[] = ["PLANNING", "ACTIVE", "ON_HOLD", "COMPLETED", "ARCHIVED"];
export const PM_RECURRENCE_RULES: PmRecurrenceRule[] = ["none", "weekly", "biweekly", "monthly", "quarterly"];

export const PM_TASK_STATUS_TONE: Record<PmTaskStatus, PmTone> = {
  BACKLOG: "neutral",
  NEW: "neutral",
  TODO: "neutral",
  IN_PROGRESS: "warn",
  IN_REVIEW: "warn",
  TESTING: "warn",
  BUSINESS_ACCEPTANCE: "warn",
  COMPLETED: "ok",
  BLOCKED: "danger",
  CLOSED: "neutral",
};

export const PM_TASK_PRIORITY_TONE: Record<PmTaskPriority, PmTone> = {
  P0: "danger",
  P1: "warn",
  P2: "neutral",
  P3: "neutral",
};

export const PM_PROJECT_STATUS_TONE: Record<PmProjectStatus, PmTone> = {
  PLANNING: "neutral",
  ACTIVE: "ok",
  ON_HOLD: "warn",
  COMPLETED: "ok",
  ARCHIVED: "neutral",
};

export const PM_ASSIGNMENT_STATUS_TONE: Record<PmAssignmentStatus, PmTone> = {
  TODO: "neutral",
  IN_PROGRESS: "warn",
  COMPLETED: "ok",
  BLOCKED: "danger",
};

export const PM_TASK_CATEGORY_TONE: Record<PmTaskCategory, PmTone> = {
  INDIVIDUAL: "neutral",
  DEPARTMENT: "ok",
  CROSS_DEPARTMENT: "warn",
};

export const PM_TASK_VISIBILITY_TONE: Record<PmTaskVisibility, PmTone> = {
  PUBLIC: "neutral",
  DEPARTMENT: "warn",
  PRIVATE: "danger",
};

// ---- Helpers ----

export const todayIso = () => new Date().toISOString().slice(0, 10);

export function isTaskClosed(status: PmTaskStatus): boolean {
  return status === "COMPLETED" || status === "CLOSED";
}

export function isTaskOverdue(task: Pick<PmTask, "dueDate" | "status">): boolean {
  if (!task.dueDate || isTaskClosed(task.status)) return false;
  return task.dueDate.slice(0, 10) < todayIso();
}

/** Format ISO date or timestamp as "10 Dec 2026". */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return iso;
  return new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** Format ISO timestamp as "10 Dec 2026, 14:30". */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return formatDate(iso);
  return parsed.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** Format bytes as human-readable size (e.g. "240 KB"). */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export const errMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

export {
  DEFAULT_PM_WORKFLOW_STAGES,
  DEV_PM_WORKFLOW_STAGES,
  PM_ASSIGNMENT_STATUS_LABEL,
  PM_PROJECT_STATUS_LABEL,
  PM_RECURRENCE_RULE_LABEL,
  PM_TASK_CATEGORY_LABEL,
  PM_TASK_PRIORITY_LABEL,
  PM_TASK_STATUS_LABEL,
  PM_TASK_VISIBILITY_LABEL,
};

import {
  PM_PROJECT_STATUS_LABEL,
  PM_RECURRENCE_RULE_LABEL,
  PM_TASK_CATEGORY_LABEL,
  PM_TASK_PRIORITY_LABEL,
  PM_TASK_STATUS_LABEL,
  type PmProject,
  type PmProjectStatus,
  type PmTask,
  type PmTaskPriority,
  type PmTaskStatus,
} from "@finance-desk/contracts";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { AlertTriangle, Calendar, CheckCircle2, FolderKanban, ListChecks, Repeat, Search, ShieldAlert } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { z } from "zod";
import {
  EmptyState,
  FilterBar,
  FlatSection,
  MetricTile,
  PageBody,
  PageHeader,
  PageShell,
  StatStrip,
} from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { TableSkeleton } from "@/components/ui/skeleton";
import { useCurrentUnit } from "@/lib/session";
import { api } from "../../../lib/api";

const RoadmapTab = z.enum(["active", "planning", "on_hold", "completed", "all"]);
type RoadmapTab = z.infer<typeof RoadmapTab>;

export const Route = createFileRoute("/_app/projects/roadmap")({
  validateSearch: z.object({
    status: RoadmapTab.optional(),
    projectId: z.string().optional(),
  }),
  component: ProjectsRoadmapPage,
});

const STATUS_TABS: { id: RoadmapTab; label: string }[] = [
  { id: "active", label: "Active" },
  { id: "planning", label: "Planning" },
  { id: "on_hold", label: "On Hold" },
  { id: "completed", label: "Completed" },
  { id: "all", label: "All projects" },
];

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function formatDay(iso?: string | null) {
  if (!iso) return "—";
  const day = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return iso;
  return new Date(`${day}T00:00:00`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function daysBetween(aIso: string, bIso: string): number {
  const a = new Date(`${aIso.slice(0, 10)}T00:00:00`).getTime();
  const b = new Date(`${bIso.slice(0, 10)}T00:00:00`).getTime();
  return Math.round((b - a) / 86_400_000);
}

function isTaskOpen(status: PmTaskStatus): boolean {
  return status !== "COMPLETED" && status !== "CLOSED";
}

function isTaskOverdue(task: PmTask, today: string): boolean {
  return Boolean(task.dueDate) && task.dueDate!.slice(0, 10) < today && isTaskOpen(task.status);
}

function projectStatusTone(status: PmProjectStatus): "ok" | "warn" | "danger" | "neutral" {
  switch (status) {
    case "ACTIVE":
    case "COMPLETED":
      return "ok";
    case "ON_HOLD":
      return "warn";
    default:
      return "neutral";
  }
}

function taskStatusTone(status: PmTaskStatus): "ok" | "warn" | "danger" | "neutral" {
  if (status === "COMPLETED") return "ok";
  if (status === "BLOCKED") return "danger";
  if (status === "IN_PROGRESS" || status === "IN_REVIEW" || status === "TESTING" || status === "BUSINESS_ACCEPTANCE") {
    return "warn";
  }
  return "neutral";
}

function priorityTone(priority: PmTaskPriority): "danger" | "warn" | "neutral" {
  if (priority === "P0") return "danger";
  if (priority === "P1") return "warn";
  return "neutral";
}

function matchesStatusTab(status: PmProjectStatus, tab: RoadmapTab): boolean {
  if (tab === "all") return true;
  if (tab === "active") return status === "ACTIVE";
  if (tab === "planning") return status === "PLANNING";
  if (tab === "on_hold") return status === "ON_HOLD";
  return status === "COMPLETED" || status === "ARCHIVED";
}

function sortTasksForRoadmap(tasks: PmTask[]): PmTask[] {
  return [...tasks].sort((a, b) => {
    const aDue = a.dueDate?.slice(0, 10) ?? "9999-12-31";
    const bDue = b.dueDate?.slice(0, 10) ?? "9999-12-31";
    if (aDue !== bDue) return aDue.localeCompare(bDue);
    return a.priority.localeCompare(b.priority);
  });
}

function ProjectsRoadmapPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const unit = useCurrentUnit();
  const unitId = unit?.id ?? "";
  const statusTab: RoadmapTab = search.status ?? (search.projectId ? "all" : "active");

  const optionsQuery = useQuery({
    queryKey: ["projects", "options", unitId],
    queryFn: () => api("GET /api/projects/options", { unit: unitId || undefined }),
    staleTime: 60_000,
  });

  const options = optionsQuery.data;
  const companies = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    for (const u of options?.units ?? []) {
      if (!map.has(u.legalId)) {
        const legal = options?.units.find((x) => x.id === u.legalId);
        map.set(u.legalId, { id: u.legalId, name: legal?.name ?? u.name });
      }
    }
    return [...map.values()];
  }, [options?.units]);

  const defaultEntityId = useMemo(() => {
    const match = options?.units.find((u) => u.id === unitId);
    return match?.legalId ?? companies[0]?.id ?? unitId;
  }, [options?.units, unitId, companies]);

  const [selectedEntityId, setSelectedEntityId] = useState("");
  const entityId = selectedEntityId || defaultEntityId;
  const peopleById = useMemo(
    () => new Map((options?.people ?? []).map((p) => [p.id, p])),
    [options?.people],
  );

  const projectsQuery = useQuery({
    queryKey: ["projects", "projects", entityId],
    queryFn: () => api("GET /api/projects/projects", { unit: entityId || undefined }),
    enabled: Boolean(entityId) || !optionsQuery.isLoading,
  });

  const tasksQuery = useQuery({
    queryKey: ["projects", "tasks", "roadmap", entityId],
    queryFn: () => api("GET /api/projects/tasks", { unit: entityId || undefined }),
    enabled: Boolean(entityId) || !optionsQuery.isLoading,
  });

  const [q, setQ] = useState("");
  const deferredQ = useDeferredValue(q);
  const [projectFilter, setProjectFilter] = useState(search.projectId ?? "");
  const [taskFilter, setTaskFilter] = useState<"all" | "open" | "overdue">("all");

  const projects = projectsQuery.data?.projects ?? [];
  const tasks = tasksQuery.data?.tasks ?? [];
  const today = todayIso();

  const tasksByProject = useMemo(() => {
    const map = new Map<string, PmTask[]>();
    for (const t of tasks) {
      const key = t.projectId ?? "__unassigned__";
      const list = map.get(key) ?? [];
      list.push(t);
      map.set(key, list);
    }
    return map;
  }, [tasks]);

  const visibleGroups = useMemo(() => {
    const needle = deferredQ.trim().toLowerCase();

    const matchesTask = (t: PmTask) => {
      if (taskFilter === "open" && !isTaskOpen(t.status)) return false;
      if (taskFilter === "overdue" && !isTaskOverdue(t, today)) return false;
      return true;
    };

    return projects
      .filter((p) => {
        if (projectFilter && p.id !== projectFilter) return false;
        if (!projectFilter && !matchesStatusTab(p.status, statusTab)) return false;
        return true;
      })
      .map((project) => {
        const allProjectTasks = tasksByProject.get(project.id) ?? [];
        const completedCount =
          allProjectTasks.length > 0
            ? allProjectTasks.filter((t) => t.status === "COMPLETED").length
            : (project.completedTaskCount ?? 0);
        const totalCount =
          allProjectTasks.length > 0 ? allProjectTasks.length : (project.taskCount ?? 0);
        const overdueCount = allProjectTasks.filter((t) => isTaskOverdue(t, today)).length;

        const projectNameMatches =
          !needle ||
          project.name.toLowerCase().includes(needle) ||
          project.description.toLowerCase().includes(needle);

        const filteredTasks = sortTasksForRoadmap(
          allProjectTasks.filter((t) => {
            if (!matchesTask(t)) return false;
            if (!needle || projectNameMatches) return true;
            return (
              t.title.toLowerCase().includes(needle) ||
              (t.departmentName ?? "").toLowerCase().includes(needle) ||
              t.assignees.some((a) => a.name.toLowerCase().includes(needle))
            );
          }),
        );

        const include =
          (projectNameMatches && (taskFilter === "all" || filteredTasks.length > 0)) ||
          filteredTasks.length > 0;

        return {
          project,
          tasks: filteredTasks,
          totalCount,
          completedCount,
          overdueCount,
          include,
        };
      })
      .filter((g) => g.include);
  }, [projects, tasksByProject, projectFilter, statusTab, deferredQ, taskFilter, today]);

  const summary = useMemo(() => {
    let totalTasks = 0;
    let completedTasks = 0;
    let overdueTasks = 0;
    for (const g of visibleGroups) {
      totalTasks += g.totalCount;
      completedTasks += g.completedCount;
      overdueTasks += g.overdueCount;
    }
    return {
      projectCount: visibleGroups.length,
      totalTasks,
      completedTasks,
      overdueTasks,
    };
  }, [visibleGroups]);

  const setStatusTab = (next: RoadmapTab) => {
    setProjectFilter("");
    void navigate({
      search: (s) => ({ ...s, status: next === "active" ? undefined : next, projectId: undefined }),
      replace: true,
    });
  };

  const handleProjectFilterChange = (nextProjectId: string) => {
    setProjectFilter(nextProjectId);
    void navigate({
      search: (s) => ({
        ...s,
        projectId: nextProjectId || undefined,
        status: nextProjectId ? "all" : s.status,
      }),
      replace: true,
    });
  };

  const isLoading = projectsQuery.isLoading || tasksQuery.isLoading;
  const error = projectsQuery.error || tasksQuery.error || optionsQuery.error;

  return (
    <PageShell>
      <PageHeader
        icon={<Calendar />}
        title="Roadmap & schedule"
        subtitle="Review project date spans, task completion progress, and milestone deadlines across active initiatives."
        actions={
          <Button variant="secondary" size="sm" onClick={() => void navigate({ to: "/projects/projects" })}>
            <FolderKanban className="h-3.5 w-3.5" aria-hidden /> Manage projects
          </Button>
        }
        tabs={
          <SectionTabs
            label="Roadmap project status filter"
            items={STATUS_TABS}
            value={statusTab}
            onChange={setStatusTab}
          />
        }
      />

      <PageBody flush>
        <StatStrip cols={3} aria-label="Roadmap summary">
          <MetricTile label="Projects shown" value={summary.projectCount} tone="accent" />
          <MetricTile
            label="Tasks completed"
            value={`${summary.completedTasks} / ${summary.totalTasks}`}
            tone="ok"
          />
          <MetricTile
            label="Overdue milestones"
            value={summary.overdueTasks}
            tone={summary.overdueTasks > 0 ? "danger" : "ok"}
          />
        </StatStrip>

        {error && (
          <p role="alert" className="rounded-lg border border-danger/30 bg-danger-bg px-4 py-3 text-sm text-danger">
            {errText(error)}
          </p>
        )}

        <FilterBar>
          <Field label="Search" htmlFor="rm-search" className="cx-wide min-w-[220px] flex-1">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
                aria-hidden
              />
              <Input
                id="rm-search"
                type="search"
                aria-label="Search roadmap"
                placeholder="Search projects, tasks or assignees"
                className="h-8 pl-8"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
          </Field>
          {companies.length > 1 && (
            <Field label="Company" htmlFor="rm-company" className="min-w-[160px]">
              <Select
                id="rm-company"
                className="h-8"
                value={entityId}
                onChange={(e) => {
                  setSelectedEntityId(e.target.value);
                  handleProjectFilterChange("");
                }}
              >
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Project" htmlFor="rm-project" className="min-w-[170px]">
            <Select
              id="rm-project"
              className="h-8"
              value={projectFilter}
              onChange={(e) => handleProjectFilterChange(e.target.value)}
            >
              <option value="">All projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Milestones" htmlFor="rm-tasks" className="min-w-[150px]">
            <Select
              id="rm-tasks"
              className="h-8"
              value={taskFilter}
              onChange={(e) => setTaskFilter(e.target.value as typeof taskFilter)}
            >
              <option value="all">All tasks</option>
              <option value="open">Open only</option>
              <option value="overdue">Overdue only</option>
            </Select>
          </Field>
        </FilterBar>

        {/* Grouped Project Timelines */}
        {isLoading ? (
          <div className="py-4">
            <TableSkeleton rows={6} />
          </div>
        ) : visibleGroups.length === 0 ? (
          <EmptyState
            icon={<Calendar className="h-5 w-5" />}
            title={
              q || projectFilter || taskFilter !== "all"
                ? "No projects or milestones match your filters"
                : "No projects in this view yet"
            }
            description={
              q || projectFilter || taskFilter !== "all"
                ? "Try clearing or adjusting your filter criteria."
                : "Create a project to start plotting your roadmap."
            }
          />
        ) : (
          <div className="flex flex-col gap-7">
            {visibleGroups.map(({ project, tasks: groupTasks, totalCount, completedCount, overdueCount }) => (
              <ProjectRoadmapSection
                key={project.id}
                project={project}
                managerName={project.managerName || peopleById.get(project.managerUserId)?.name || "—"}
                tasks={groupTasks}
                totalCount={totalCount}
                completedCount={completedCount}
                overdueCount={overdueCount}
                today={today}
              />
            ))}
          </div>
        )}
      </PageBody>
    </PageShell>
  );
}

function ProjectRoadmapSection({
  project,
  managerName,
  tasks,
  totalCount,
  completedCount,
  overdueCount,
  today,
}: {
  project: PmProject;
  managerName: string;
  tasks: PmTask[];
  totalCount: number;
  completedCount: number;
  overdueCount: number;
  today: string;
}) {
  const pct = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;
  const isProjectOverdue =
    Boolean(project.dueDate) &&
    project.dueDate!.slice(0, 10) < today &&
    project.status !== "COMPLETED" &&
    project.status !== "ARCHIVED";

  const schedulePct = useMemo(() => {
    if (!project.startDate || !project.dueDate) return null;
    const totalDays = daysBetween(project.startDate, project.dueDate);
    if (totalDays <= 0) return 100;
    const elapsed = daysBetween(project.startDate, today);
    return Math.max(0, Math.min(100, Math.round((elapsed / totalDays) * 100)));
  }, [project.startDate, project.dueDate, today]);

  return (
    <FlatSection
      title={project.name}
      icon={<FolderKanban />}
      badge={
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={projectStatusTone(project.status)}>{PM_PROJECT_STATUS_LABEL[project.status]}</Badge>
          {overdueCount > 0 && (
            <Badge tone="danger">
              <AlertTriangle className="mr-1 h-3 w-3" aria-hidden />
              {overdueCount} overdue
            </Badge>
          )}
        </div>
      }
      action={
        <div className="flex items-center gap-1.5 text-xs tabular-nums text-muted">
          <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>
            {formatDay(project.startDate)} –{" "}
            <span className={isProjectOverdue ? "font-semibold text-danger" : "font-medium text-text"}>
              {formatDay(project.dueDate)}
            </span>
          </span>
        </div>
      }
    >
      {/* Project summary & progress bars */}
      <div className="border-b border-border/70 bg-surface-2/25 px-0 py-3.5">
        <p className="mb-3 text-xs text-muted">
          Manager: <span className="font-medium text-text">{managerName}</span>
          {project.description ? ` · ${project.description}` : ""}
        </p>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-muted">Task completion</span>
              <span className="font-semibold tabular-nums">
                {pct}% ({completedCount}/{totalCount})
              </span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
              <div
                className="h-full rounded-full bg-accent transition-all"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-muted">Timeline span</span>
              <span className="tabular-nums text-muted">
                {schedulePct !== null
                  ? isProjectOverdue
                    ? `${Math.abs(daysBetween(today, project.dueDate!))}d past due`
                    : `${schedulePct}% elapsed`
                  : "Dates not fully set"}
              </span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
              {schedulePct !== null && (
                <div
                  className={`h-full rounded-full transition-all ${isProjectOverdue ? "bg-danger" : "bg-primary/60"}`}
                  style={{ width: `${schedulePct}%` }}
                />
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Milestones table */}
      {tasks.length === 0 ? (
        <p className="py-5 text-sm text-muted">No tasks scheduled under this project match your current filters.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="stack-table w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
                <th className="py-2.5 pr-3 font-medium">Milestone / task</th>
                <th className="px-3 py-2.5 font-medium">Priority</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
                <th className="px-3 py-2.5 font-medium">Assignees</th>
                <th className="px-3 py-2.5 font-medium">Start</th>
                <th className="py-2.5 pl-3 font-medium">Due date</th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((task) => {
                const overdue = isTaskOverdue(task, today);
                const lateDays = overdue && task.dueDate ? Math.abs(daysBetween(today, task.dueDate)) : 0;
                const assigneeNames = task.assignees.map((a) => a.name).join(", ");
                return (
                  <tr
                    key={task.id}
                    className={`border-b border-border last:border-0 hover:bg-surface-2/60 ${overdue ? "bg-danger-bg/30" : ""}`}
                  >
                    <td className="py-3 pr-3" data-stack-title>
                      <Link
                        to="/projects/tasks/$id"
                        params={{ id: task.id }}
                        className="font-medium text-text hover:text-accent hover:underline"
                      >
                        {task.title}
                      </Link>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                        <span>
                          {PM_TASK_CATEGORY_LABEL[task.category]}
                          {task.departmentName ? ` · ${task.departmentName}` : ""}
                        </span>
                        {(task.subtaskCount ?? 0) > 0 && (
                          <span
                            className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-2 px-2 py-0.5 text-[11px] font-medium tabular-nums text-text"
                            title={`${task.subtaskDoneCount ?? 0} of ${task.subtaskCount} subtasks completed`}
                          >
                            <ListChecks className="h-3 w-3 text-muted" aria-hidden />
                            {task.subtaskDoneCount ?? 0}/{task.subtaskCount}
                          </span>
                        )}
                        {task.recurrenceRule && task.recurrenceRule !== "none" && (
                          <Badge tone="neutral">
                            <Repeat className="mr-1 h-3 w-3" aria-hidden />
                            {PM_RECURRENCE_RULE_LABEL[task.recurrenceRule]}
                          </Badge>
                        )}
                        {(task.blockerCount ?? 0) > 0 && (
                          <Badge tone="warn">
                            <ShieldAlert className="mr-1 h-3 w-3" aria-hidden />
                            Blocked by {task.blockerCount}
                          </Badge>
                        )}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3" data-label="Priority">
                      <Badge tone={priorityTone(task.priority)}>{PM_TASK_PRIORITY_LABEL[task.priority]}</Badge>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3" data-label="Status">
                      <Badge tone={taskStatusTone(task.status)}>
                        {task.status === "COMPLETED" && <CheckCircle2 className="mr-1 h-3 w-3" aria-hidden />}
                        {PM_TASK_STATUS_LABEL[task.status]}
                      </Badge>
                    </td>
                    <td className="px-3 py-3 text-muted" data-label="Assignees">
                      {assigneeNames || "Unassigned"}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-xs tabular-nums text-muted" data-label="Start">
                      {formatDay(task.startDate)}
                    </td>
                    <td className="whitespace-nowrap py-3 pl-3 text-xs tabular-nums" data-label="Due date">
                      {overdue ? (
                        <span className="inline-flex flex-wrap items-center gap-1.5 font-semibold text-danger">
                          {formatDay(task.dueDate)}
                          <Badge tone="danger">{lateDays}d overdue</Badge>
                        </span>
                      ) : (
                        <span className="text-text">{formatDay(task.dueDate)}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </FlatSection>
  );
}

import {
  DEFAULT_PM_WORKFLOW_STAGES,
  PM_RECURRENCE_RULE_LABEL,
  PM_TASK_PRIORITY_LABEL,
  PM_TASK_STATUS_LABEL,
  type PmTask,
  type PmTaskPriority,
  type PmTaskStatus,
  type PmWorkflowStage,
} from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { AlertCircle, ChevronLeft, ChevronRight, Kanban, List, ListChecks, Repeat, ShieldAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { FilterBar, PageBody, PageHeader, PageShell } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { TableSkeleton } from "@/components/ui/skeleton";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";
import { api } from "../../../lib/api";

export const Route = createFileRoute("/_app/projects/board")({
  component: ProjectsBoardPage,
});

const ALL_PRIORITIES: PmTaskPriority[] = ["P0", "P1", "P2", "P3"];

function priorityTone(priority: PmTaskPriority): "neutral" | "ok" | "warn" | "danger" {
  switch (priority) {
    case "P0":
      return "danger";
    case "P1":
      return "warn";
    default:
      return "neutral";
  }
}

function stageTone(status: PmTaskStatus): "neutral" | "ok" | "warn" | "danger" {
  switch (status) {
    case "COMPLETED":
      return "ok";
    case "BLOCKED":
      return "danger";
    case "IN_PROGRESS":
    case "IN_REVIEW":
    case "TESTING":
    case "BUSINESS_ACCEPTANCE":
      return "warn";
    default:
      return "neutral";
  }
}

function formatShortDay(iso?: string | null) {
  if (!iso) return "";
  const d = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return iso;
  return new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });
}

function isOverdue(task: PmTask): boolean {
  if (!task.dueDate || task.status === "COMPLETED" || task.status === "CLOSED") return false;
  return task.dueDate.slice(0, 10) < new Date().toISOString().slice(0, 10);
}

function ProjectsBoardPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const currentUnit = useCurrentUnit();

  const [search, setSearch] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  // The card being dragged and the column it is over, so the column can show where it will land.
  const [dragId, setDragId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<PmTaskStatus | null>(null);

  const optionsQuery = useQuery({
    queryKey: ["projects", "options", currentUnit?.id ?? ""],
    queryFn: () => api("GET /api/projects/options", { unit: currentUnit?.id }),
    staleTime: 60_000,
  });

  const tasksQuery = useQuery({
    queryKey: ["projects", "tasks", currentUnit?.id ?? ""],
    queryFn: () => api("GET /api/projects/tasks", { unit: currentUnit?.id }),
  });

  const options = optionsQuery.data;
  const allTasks = tasksQuery.data?.tasks ?? [];

  const departmentById = useMemo(() => {
    const map = new Map<
      string,
      typeof options extends undefined ? never : NonNullable<typeof options>["departments"][number]
    >();
    for (const d of options?.departments ?? []) {
      map.set(d.id, d);
    }
    return map;
  }, [options?.departments]);

  const projectNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of options?.projects ?? []) {
      map.set(p.id, p.name);
    }
    return map;
  }, [options?.projects]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allTasks.filter((t) => {
      if (t.status === "CLOSED") return false;
      if (projectFilter && t.projectId !== projectFilter) return false;
      if (priorityFilter && t.priority !== priorityFilter) return false;
      if (departmentFilter) {
        const matchesPrimary = t.departmentId === departmentFilter;
        const matchesParticipating = (t.participatingDepartmentIds ?? []).includes(departmentFilter);
        if (!matchesPrimary && !matchesParticipating) return false;
      }
      if (q) {
        const hay = [
          t.title,
          t.projectName ?? (t.projectId ? projectNameById.get(t.projectId) : ""),
          ...t.labels,
          ...t.assignees.map((a) => a.name),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allTasks, projectFilter, priorityFilter, departmentFilter, search, projectNameById]);

  const columns = useMemo<PmWorkflowStage[]>(() => {
    const selectedDept = departmentFilter ? departmentById.get(departmentFilter) : undefined;
    const base: PmWorkflowStage[] =
      selectedDept && selectedDept.workflowStatuses.length > 0
        ? [...selectedDept.workflowStatuses]
        : [...DEFAULT_PM_WORKFLOW_STAGES];

    const seen = new Set<PmTaskStatus>(base.map((s) => s.id));
    for (const task of filteredTasks) {
      if (!seen.has(task.status)) {
        seen.add(task.status);
        base.push({ id: task.status, label: PM_TASK_STATUS_LABEL[task.status] });
      }
    }
    return base;
  }, [departmentFilter, departmentById, filteredTasks]);

  const tasksByStage = useMemo(() => {
    const grouped = new Map<PmTaskStatus, PmTask[]>();
    for (const col of columns) grouped.set(col.id, []);
    for (const task of filteredTasks) {
      const list = grouped.get(task.status);
      if (list) list.push(task);
    }
    return grouped;
  }, [columns, filteredTasks]);

  const moveMut = useMutation({
    mutationFn: ({ taskId, status }: { taskId: string; status: PmTaskStatus }) =>
      api("PUT /api/projects/tasks/:id", {
        params: { id: taskId },
        body: { status },
      }),
    onSuccess: (updated) => {
      qc.invalidateQueries({ queryKey: ["projects"] });
      toast(`Moved "${updated.title}" to ${PM_TASK_STATUS_LABEL[updated.status]}.`);
    },
  });

  const dragged = dragId ? allTasks.find((t) => t.id === dragId) : undefined;
  /** A card can only land in a column that is one of its own stages. */
  const canDropIn = (col: PmTaskStatus) =>
    !!dragged && dragged.status !== col && stagesForTask(dragged).some((s) => s.id === col);
  const endDrag = () => {
    setDragId(null);
    setOverCol(null);
  };

  function stagesForTask(task: PmTask): PmWorkflowStage[] {
    if (task.departmentId) {
      const dept = departmentById.get(task.departmentId);
      if (dept && dept.workflowStatuses.length > 0) {
        if (!dept.workflowStatuses.some((s) => s.id === task.status)) {
          return [...dept.workflowStatuses, { id: task.status, label: PM_TASK_STATUS_LABEL[task.status] }];
        }
        return dept.workflowStatuses;
      }
    }
    return columns;
  }

  return (
    <PageShell>
      <PageHeader
        icon={<Kanban />}
        title="Task board"
        actions={
          <Button variant="secondary" size="sm" onClick={() => void navigate({ to: "/projects/tasks" })}>
            <List className="h-3.5 w-3.5" aria-hidden /> All Tasks
          </Button>
        }
      />

      <PageBody flush>
        <FilterBar>
          <Field label="Search" htmlFor="board-search" className="cx-wide min-w-[200px] flex-1">
            <Input
              id="board-search"
              className="h-8"
              placeholder="Filter cards by title, label, assignee…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </Field>
          <Field label="Department" htmlFor="board-dept" className="min-w-[180px]">
            <Select
              id="board-dept"
              className="h-8"
              value={departmentFilter}
              onChange={(e) => setDepartmentFilter(e.target.value)}
            >
              <option value="">All departments (standard)</option>
              {(options?.departments ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Project" htmlFor="board-project" className="min-w-[180px]">
            <Select
              id="board-project"
              className="h-8"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
            >
              <option value="">All projects</option>
              {(options?.projects ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Priority" htmlFor="board-priority" className="min-w-[150px]">
            <Select
              id="board-priority"
              className="h-8"
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
            >
              <option value="">All priorities</option>
              {ALL_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {PM_TASK_PRIORITY_LABEL[p]}
                </option>
              ))}
            </Select>
          </Field>
        </FilterBar>

        {(tasksQuery.error || moveMut.error) && (
          <p role="alert" className="rounded-md border border-danger/40 bg-danger-bg px-4 py-3 text-sm text-danger">
            {(tasksQuery.error || moveMut.error)?.message}
          </p>
        )}

        {/* Kanban Board inside flat outer canvas */}
        {tasksQuery.isLoading ? (
          <div className="py-4">
            <TableSkeleton rows={5} />
          </div>
        ) : (
          <div className="overflow-x-auto pb-3">
            <div className="flex min-w-max items-start gap-4">
              {columns.map((col) => {
                const items = tasksByStage.get(col.id) ?? [];
                return (
                  <section
                    key={col.id}
                    aria-label={col.label}
                    onDragOver={(e) => {
                      if (!canDropIn(col.id)) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (overCol !== col.id) setOverCol(col.id);
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOverCol((c) => (c === col.id ? null : c));
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragged && canDropIn(col.id)) moveMut.mutate({ taskId: dragged.id, status: col.id });
                      endDrag();
                    }}
                    className={`flex w-[280px] shrink-0 flex-col gap-2.5 rounded-lg border bg-surface-2/40 p-3 sm:w-[300px] ${
                      overCol === col.id ? "border-accent bg-accent/5" : "border-border"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-border/70 pb-2">
                      <h2 className="truncate text-xs font-semibold text-text/80">
                        {col.label}
                      </h2>
                      <Badge tone={stageTone(col.id)}>{items.length}</Badge>
                    </div>

                    {items.length === 0 ? (
                      <div className="rounded-md border border-dashed border-border px-3 py-6 text-center text-xs text-muted">
                        No tasks in {col.label}
                      </div>
                    ) : (
                      <div className="flex flex-col gap-3">
                        {items.map((task) => {
                          const overdue = isOverdue(task);
                          const taskStages = stagesForTask(task);
                          const taskStageIdx = taskStages.findIndex((s) => s.id === task.status);
                          const prevStage = taskStageIdx > 0 ? taskStages[taskStageIdx - 1] : null;
                          const nextStage =
                            taskStageIdx >= 0 && taskStageIdx < taskStages.length - 1
                              ? taskStages[taskStageIdx + 1]
                              : null;
                          const projLabel =
                            task.projectName || (task.projectId ? projectNameById.get(task.projectId) : null);
                          const deptLabel =
                            task.departmentName || (task.departmentId ? departmentById.get(task.departmentId)?.name : null);

                          return (
                            <article
                              key={task.id}
                              draggable={!moveMut.isPending}
                              onDragStart={(e) => {
                                e.dataTransfer.effectAllowed = "move";
                                e.dataTransfer.setData("text/plain", task.id);
                                setDragId(task.id);
                              }}
                              onDragEnd={endDrag}
                              className={`rounded-lg border border-border bg-surface p-3 transition-colors hover:border-border-strong ${
                                moveMut.isPending ? "" : "cursor-grab active:cursor-grabbing"
                              } ${dragId === task.id ? "opacity-50" : ""}`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <Link
                                  to="/projects/tasks/$id"
                                  params={{ id: task.id }}
                                  className="line-clamp-2 text-sm font-medium text-text hover:text-accent hover:underline"
                                >
                                  {task.title}
                                </Link>
                                <Badge tone={priorityTone(task.priority)} className="shrink-0">
                                  {task.priority}
                                </Badge>
                              </div>

                              {(projLabel || deptLabel) && (
                                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                                  {projLabel && <span className="truncate">{projLabel}</span>}
                                  {projLabel && deptLabel && <span>·</span>}
                                  {deptLabel && <span className="truncate">{deptLabel}</span>}
                                </div>
                              )}

                              {((task.subtaskCount ?? 0) > 0 ||
                                (task.recurrenceRule && task.recurrenceRule !== "none") ||
                                (task.blockerCount ?? 0) > 0) && (
                                <div className="mt-2 flex flex-wrap items-center gap-1.5">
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
                              )}

                              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                                <span className="truncate">
                                  {task.assignees.length === 0
                                    ? "Unassigned"
                                    : task.assignees.length === 1
                                      ? task.assignees[0].name
                                      : `${task.assignees[0].name} +${task.assignees.length - 1}`}
                                </span>
                                {task.dueDate && (
                                  <span
                                    className={
                                      overdue
                                        ? "inline-flex items-center gap-1 font-medium tabular-nums text-danger"
                                        : "tabular-nums text-muted"
                                    }
                                  >
                                    {overdue && <AlertCircle className="h-3 w-3 shrink-0" />}
                                    {formatShortDay(task.dueDate)}
                                  </span>
                                )}
                              </div>

                              {/* Quick stage move controls */}
                              <div className="mt-2.5 flex items-center gap-1.5 border-t border-border/70 pt-2">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7 shrink-0"
                                  aria-label={prevStage ? `Move back to ${prevStage.label}` : "No previous stage"}
                                  disabled={!prevStage || moveMut.isPending}
                                  onClick={() =>
                                    prevStage && moveMut.mutate({ taskId: task.id, status: prevStage.id })
                                  }
                                >
                                  <ChevronLeft className="h-3.5 w-3.5" />
                                </Button>
                                <Select
                                  aria-label={`Move "${task.title}" to stage`}
                                  className="h-7 min-w-0 flex-1 text-xs"
                                  value={task.status}
                                  disabled={moveMut.isPending}
                                  onChange={(e) =>
                                    moveMut.mutate({
                                      taskId: task.id,
                                      status: e.target.value as PmTaskStatus,
                                    })
                                  }
                                >
                                  {taskStages.map((st) => (
                                    <option key={st.id} value={st.id}>
                                      {st.label}
                                    </option>
                                  ))}
                                </Select>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7 shrink-0"
                                  aria-label={nextStage ? `Move forward to ${nextStage.label}` : "No next stage"}
                                  disabled={!nextStage || moveMut.isPending}
                                  onClick={() =>
                                    nextStage && moveMut.mutate({ taskId: task.id, status: nextStage.id })
                                  }
                                >
                                  <ChevronRight className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          </div>
        )}
      </PageBody>
    </PageShell>
  );
}

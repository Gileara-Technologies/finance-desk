import {
  DEFAULT_PM_WORKFLOW_STAGES,
  PM_ASSIGNMENT_STATUS_LABEL,
  PM_RECURRENCE_RULE_LABEL,
  PM_TASK_CATEGORY_LABEL,
  PM_TASK_PRIORITY_LABEL,
  PM_TASK_STATUS_LABEL,
  PM_TASK_VISIBILITY_LABEL,
  type PmAssignmentStatus,
  type PmOptions,
  type PmRecurrenceRule,
  type PmTask,
  type PmTaskCategory,
  type PmTaskPriority,
  type PmTaskStatus,
  type PmTaskVisibility,
} from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  AlertCircle,
  Download,
  ExternalLink,
  ListChecks,
  MessageSquare,
  Paperclip,
  Plus,
  Repeat,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { DetailSheet, EmptyState, FilterBar, InspectorRow, PageBody, PageHeader, PageShell } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { TableSkeleton } from "@/components/ui/skeleton";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";
import { api } from "../../../lib/api";
import { exportCsv } from "../../../lib/export";

export const Route = createFileRoute("/_app/projects/tasks")({
  // ?new=1 opens a new task; ?assignee=a@x,b@y opens one already given to them.
  validateSearch: (s: Record<string, unknown>): { new?: string; assignee?: string } => ({
    new: s.new ? "1" : undefined,
    assignee: typeof s.assignee === "string" && s.assignee ? s.assignee : undefined,
  }),
  component: ProjectsTasksPage,
});

type TabId = "active" | "blocked" | "completed" | "all";

const ALL_PRIORITIES: PmTaskPriority[] = ["P0", "P1", "P2", "P3"];
const ALL_CATEGORIES: PmTaskCategory[] = ["INDIVIDUAL", "DEPARTMENT", "CROSS_DEPARTMENT"];
const ALL_VISIBILITIES: PmTaskVisibility[] = ["PUBLIC", "DEPARTMENT", "PRIVATE"];
const ALL_RECURRENCE_RULES: PmRecurrenceRule[] = ["none", "weekly", "biweekly", "monthly", "quarterly"];

const PRIORITY_OPTIONS: ComboboxOption[] = [
  { value: "", label: "All priorities" },
  ...ALL_PRIORITIES.map((p) => ({ value: p, label: PM_TASK_PRIORITY_LABEL[p] })),
];

const CATEGORY_OPTIONS: ComboboxOption[] = [
  { value: "", label: "All categories" },
  ...ALL_CATEGORIES.map((c) => ({ value: c, label: PM_TASK_CATEGORY_LABEL[c] })),
];

const PRIORITY_RANK: Record<PmTaskPriority, number> = {
  P0: 0,
  P1: 1,
  P2: 2,
  P3: 3,
};

const STATUS_RANK: Record<PmTaskStatus, number> = {
  BLOCKED: 0,
  BACKLOG: 1,
  NEW: 2,
  TODO: 3,
  IN_PROGRESS: 4,
  IN_REVIEW: 5,
  TESTING: 6,
  BUSINESS_ACCEPTANCE: 7,
  COMPLETED: 8,
  CLOSED: 9,
};

function statusTone(status: PmTaskStatus): "neutral" | "ok" | "warn" | "danger" {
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

function formatDay(iso?: string | null) {
  if (!iso) return "–";
  const d = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return iso;
  return new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function isOverdue(task: PmTask): boolean {
  if (!task.dueDate || task.status === "COMPLETED" || task.status === "CLOSED") return false;
  const today = new Date().toISOString().slice(0, 10);
  return task.dueDate.slice(0, 10) < today;
}

function ProjectsTasksPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const currentUnit = useCurrentUnit();

  const [tab, setTab] = useState<TabId>("active");
  const [search, setSearch] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("");
  const asked = Route.useSearch();
  const [createOpen, setCreateOpen] = useState(Boolean(asked.new || asked.assignee));
  const closeCreate = () => {
    setCreateOpen(false);
    if (asked.new || asked.assignee) void navigate({ to: "/projects/tasks", search: {}, replace: true });
  };
  const [previewTaskId, setPreviewTaskId] = useState<string | null>(null);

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

  const previewTask = useMemo(
    () => (previewTaskId ? allTasks.find((t) => t.id === previewTaskId) ?? null : null),
    [allTasks, previewTaskId],
  );

  const departmentNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of options?.departments ?? []) {
      map.set(d.id, d.name);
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

  const counts = useMemo(() => {
    let active = 0;
    let blocked = 0;
    let completed = 0;
    for (const t of allTasks) {
      if (t.status === "COMPLETED") {
        completed++;
      } else if (t.status === "BLOCKED") {
        blocked++;
        active++;
      } else if (t.status !== "CLOSED") {
        active++;
      }
    }
    return { active, blocked, completed, all: allTasks.length };
  }, [allTasks]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allTasks.filter((t) => {
      if (tab === "active" && (t.status === "COMPLETED" || t.status === "CLOSED")) return false;
      if (tab === "blocked" && t.status !== "BLOCKED") return false;
      if (tab === "completed" && t.status !== "COMPLETED") return false;
      if (priorityFilter && t.priority !== priorityFilter) return false;
      if (categoryFilter && t.category !== categoryFilter) return false;
      if (projectFilter && t.projectId !== projectFilter) return false;
      if (departmentFilter) {
        const matchesPrimary = t.departmentId === departmentFilter;
        const matchesParticipating = (t.participatingDepartmentIds ?? []).includes(departmentFilter);
        if (!matchesPrimary && !matchesParticipating) return false;
      }
      if (q) {
        const deptNames = [
          t.departmentName ?? (t.departmentId ? departmentNameById.get(t.departmentId) : ""),
          ...(t.participatingDepartmentIds ?? []).map((id) => departmentNameById.get(id) ?? ""),
        ];
        const hay = [
          t.title,
          t.description,
          t.projectName ?? (t.projectId ? projectNameById.get(t.projectId) : ""),
          ...deptNames,
          ...t.labels,
          ...t.assignees.map((a) => `${a.name} ${a.responsibility}`),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allTasks, tab, priorityFilter, categoryFilter, projectFilter, departmentFilter, search, departmentNameById, projectNameById]);

  const projectOptions = useMemo<ComboboxOption[]>(
    () => [
      { value: "", label: "All projects" },
      ...(options?.projects ?? []).map((p) => ({ value: p.id, label: p.name })),
    ],
    [options?.projects],
  );

  const departmentOptions = useMemo<ComboboxOption[]>(
    () => [
      { value: "", label: "All departments" },
      ...(options?.departments ?? []).map((d) => ({ value: d.id, label: d.name })),
    ],
    [options?.departments],
  );

  const defaultEntityId = useMemo(() => {
    const units = options?.units ?? [];
    if (currentUnit) {
      const match = units.find((u) => u.id === currentUnit.id);
      if (match) return match.legalId;
    }
    return units[0]?.legalId ?? "";
  }, [options?.units, currentUnit]);

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ["projects"] });
  };

  function departmentLabel(task: PmTask): string {
    if (task.category === "CROSS_DEPARTMENT" && (task.participatingDepartmentIds?.length ?? 0) > 0) {
      return (task.participatingDepartmentIds ?? [])
        .map((id) => departmentNameById.get(id) || id)
        .join(", ");
    }
    if (task.departmentName) return task.departmentName;
    if (task.departmentId) return departmentNameById.get(task.departmentId) || task.departmentId;
    return "–";
  }

  const columns = useMemo<DataGridColumn<PmTask>[]>(
    () => [
      {
        key: "task",
        header: "Task",
        stickyLeft: true,
        hideable: false,
        sortable: true,
        sortValue: (task) => task.title,
        minWidth: 260,
        render: (task) => {
          const projectLabel =
            task.projectName || (task.projectId ? projectNameById.get(task.projectId) : null);
          return (
            <div className="min-w-0">
              <div className="font-medium text-text">
                <Link
                  to="/projects/tasks/$id"
                  params={{ id: task.id }}
                  className="hover:underline"
                  onClick={(e) => e.stopPropagation()}
                >
                  {task.title}
                </Link>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                <span>{PM_TASK_CATEGORY_LABEL[task.category]}</span>
                {projectLabel && (
                  <>
                    <span>·</span>
                    <span>{projectLabel}</span>
                  </>
                )}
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
                {task.labels.slice(0, 3).map((lbl) => (
                  <span
                    key={lbl}
                    className="rounded border border-border bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted"
                  >
                    {lbl}
                  </span>
                ))}
                {task.labels.length > 3 && (
                  <span className="text-[11px] text-muted">+{task.labels.length - 3}</span>
                )}
              </div>
            </div>
          );
        },
      },
      {
        key: "status",
        header: "Status",
        sortable: true,
        sortValue: (task) => STATUS_RANK[task.status] ?? 99,
        width: 140,
        minWidth: 110,
        render: (task) => (
          <Badge tone={statusTone(task.status)}>{PM_TASK_STATUS_LABEL[task.status]}</Badge>
        ),
      },
      {
        key: "priority",
        header: "Priority",
        sortable: true,
        sortValue: (task) => PRIORITY_RANK[task.priority] ?? 99,
        width: 96,
        minWidth: 80,
        render: (task) => <Badge tone={priorityTone(task.priority)}>{task.priority}</Badge>,
      },
      {
        key: "department",
        header: "Department",
        sortable: true,
        sortValue: (task) => departmentLabel(task),
        width: 160,
        minWidth: 110,
        render: (task) => <span className="text-muted">{departmentLabel(task)}</span>,
      },
      {
        key: "assignees",
        header: "Assignees",
        sortable: true,
        sortValue: (task) => task.assignees.map((a) => a.name).join(", "),
        width: 170,
        minWidth: 120,
        render: (task) =>
          task.assignees.length === 0
            ? "Unassigned"
            : task.assignees.length <= 2
              ? task.assignees.map((a) => a.name).join(", ")
              : `${task.assignees[0].name}, ${task.assignees[1].name} +${task.assignees.length - 2}`,
      },
      {
        key: "dueDate",
        header: "Due date",
        sortable: true,
        sortValue: (task) => (task.dueDate ? task.dueDate.slice(0, 10) : "9999-99-99"),
        width: 132,
        minWidth: 110,
        render: (task) => {
          const overdue = isOverdue(task);
          return (
            <span
              className={
                overdue
                  ? "inline-flex items-center gap-1 whitespace-nowrap font-medium text-danger"
                  : "whitespace-nowrap"
              }
            >
              {overdue && <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />}
              {formatDay(task.dueDate)}
            </span>
          );
        },
      },
      {
        key: "action",
        header: "Action",
        align: "right",
        hideable: false,
        width: 88,
        minWidth: 76,
        render: (task) => (
          <Link
            to="/projects/tasks/$id"
            params={{ id: task.id }}
            onClick={(e) => e.stopPropagation()}
            className="inline-flex h-7 items-center justify-center rounded-md border border-border-strong bg-surface px-2.5 text-xs font-medium text-text transition-colors hover:bg-surface-2"
          >
            Open
          </Link>
        ),
      },
    ],
    [departmentNameById, projectNameById],
  );

  async function handleExportCsv() {
    if (filtered.length === 0) {
      toast("No tasks match the current view to export.", "warn");
      return;
    }
    try {
      const headers = [
        "Title",
        "Status",
        "Priority",
        "Category",
        "Assignees",
        "Project",
        "Department",
        "Due Date",
        "Subtasks",
        "Recurrence",
      ];
      const rows = filtered.map((t) => {
        const proj = t.projectName || (t.projectId ? projectNameById.get(t.projectId) ?? "" : "");
        const dept = departmentLabel(t);
        const subtaskProgress =
          (t.subtaskCount ?? 0) > 0 ? `${t.subtaskDoneCount ?? 0}/${t.subtaskCount}` : "";
        const recurrence =
          t.recurrenceRule && t.recurrenceRule !== "none" ? PM_RECURRENCE_RULE_LABEL[t.recurrenceRule] : "None";
        return [
          t.title,
          PM_TASK_STATUS_LABEL[t.status],
          PM_TASK_PRIORITY_LABEL[t.priority],
          PM_TASK_CATEGORY_LABEL[t.category],
          t.assignees.map((a) => a.name).join("; ") || "Unassigned",
          proj,
          dept === "–" ? "" : dept,
          t.dueDate ? t.dueDate.slice(0, 10) : "",
          subtaskProgress,
          recurrence,
        ];
      });
      const msg = await exportCsv("Projects-Tasks", headers, rows, { unit: currentUnit });
      toast(msg);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not export CSV.", "warn");
    }
  }

  return (
    <PageShell>
      <PageHeader
        icon={<ListChecks />}
        title="All tasks"
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => void handleExportCsv()} disabled={filtered.length === 0}>
              <Download className="h-4 w-4" aria-hidden /> Export CSV
            </Button>
            <Button size="sm" onClick={() => setCreateOpen(true)} disabled={!options}>
              <Plus className="h-4 w-4" /> New task
            </Button>
          </>
        }
        tabs={
          <SectionTabs<TabId>
            label="Task views"
            value={tab}
            onChange={setTab}
            items={[
              { id: "active", label: `Active (${counts.active})` },
              {
                id: "blocked",
                label: (
                  <span className="inline-flex items-center gap-1.5">
                    Blocked
                    {counts.blocked > 0 && <Badge tone="danger">{counts.blocked}</Badge>}
                  </span>
                ),
              },
              { id: "completed", label: `Completed (${counts.completed})` },
              { id: "all", label: `All (${counts.all})` },
            ]}
          />
        }
      />

      <PageBody flush>
        <FilterBar>
          <Field label="Search" htmlFor="tasks-search" className="cx-wide min-w-[200px] flex-1">
            <Input
              id="tasks-search"
              className="h-8"
              placeholder="Title, label, assignee, project…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </Field>
          <Field label="Priority" htmlFor="tasks-priority" className="min-w-[140px]">
            <Combobox
              id="tasks-priority"
              aria-label="Filter by priority"
              options={PRIORITY_OPTIONS}
              value={priorityFilter}
              onChange={setPriorityFilter}
              placeholder="All priorities"
              searchPlaceholder="Search priorities…"
              className="h-8"
            />
          </Field>
          <Field label="Category" htmlFor="tasks-category" className="min-w-[160px]">
            <Combobox
              id="tasks-category"
              aria-label="Filter by category"
              options={CATEGORY_OPTIONS}
              value={categoryFilter}
              onChange={setCategoryFilter}
              placeholder="All categories"
              searchPlaceholder="Search categories…"
              className="h-8"
            />
          </Field>
          <Field label="Project" htmlFor="tasks-project" className="min-w-[170px]">
            <Combobox
              id="tasks-project"
              aria-label="Filter by project"
              options={projectOptions}
              value={projectFilter}
              onChange={setProjectFilter}
              placeholder="All projects"
              searchPlaceholder="Search projects…"
              className="h-8"
            />
          </Field>
          <Field label="Department" htmlFor="tasks-dept" className="min-w-[170px] basis-full!">
            <Combobox
              id="tasks-dept"
              aria-label="Filter by department"
              options={departmentOptions}
              value={departmentFilter}
              onChange={setDepartmentFilter}
              placeholder="All departments"
              searchPlaceholder="Search departments…"
              className="h-8"
            />
          </Field>
        </FilterBar>

        {tasksQuery.error && (
          <div className="border-b border-danger/30 bg-danger-bg px-5 py-3 md:px-6">
            <p role="alert" className="text-sm text-danger">
              {tasksQuery.error.message}
            </p>
          </div>
        )}

        {tasksQuery.isLoading ? (
          <div className="px-5 py-4 md:px-6">
            <TableSkeleton rows={6} />
          </div>
        ) : (
          <DataGrid
            flush
            id="projects-tasks"
            columns={columns}
            rows={filtered}
            rowKey={(task) => task.id}
            onRowOpen={(task) => setPreviewTaskId(task.id)}
            rowClassName={(task) => (previewTaskId === task.id ? "bg-[var(--cx-accent-tint)]/50" : "")}
            toolbarLeft={
              <span className="text-xs font-medium tabular-nums text-muted">
                {filtered.length.toLocaleString("en-GB")} {filtered.length === 1 ? "task" : "tasks"}
              </span>
            }
            empty={
              <EmptyState
                icon={<ListChecks className="h-5 w-5" />}
                title="No tasks match this view"
                description={
                  search || priorityFilter || categoryFilter || projectFilter || departmentFilter
                    ? "Try adjusting or clearing your filters."
                    : "Create a new task to get work moving."
                }
                action={
                  options ? (
                    <Button size="sm" onClick={() => setCreateOpen(true)}>
                      <Plus className="h-4 w-4" /> New task
                    </Button>
                  ) : undefined
                }
              />
            }
          />
        )}
      </PageBody>

      <TaskPreviewSheet
        task={previewTask}
        projectLabel={
          previewTask
            ? previewTask.projectName || (previewTask.projectId ? projectNameById.get(previewTask.projectId) ?? null : null)
            : null
        }
        departmentLabel={previewTask ? departmentLabel(previewTask) : "–"}
        onClose={() => setPreviewTaskId(null)}
        onPopOut={(id) => {
          setPreviewTaskId(null);
          void navigate({ to: "/projects/tasks/$id", params: { id } });
        }}
      />

      {createOpen && options && (
        <CreateTaskDialog
          options={options}
          defaultEntityId={defaultEntityId}
          initialAssignees={asked.assignee?.split(",").filter(Boolean)}
          onClose={closeCreate}
          onCreated={(created) => {
            invalidateAll();
            closeCreate();
            toast(`Task "${created.title}" created.`);
            void navigate({ to: "/projects/tasks/$id", params: { id: created.id } });
          }}
        />
      )}
    </PageShell>
  );
}

function assignmentStatusTone(status: PmAssignmentStatus): "neutral" | "ok" | "warn" | "danger" {
  switch (status) {
    case "COMPLETED":
      return "ok";
    case "BLOCKED":
      return "danger";
    case "IN_PROGRESS":
      return "warn";
    default:
      return "neutral";
  }
}

function TaskPreviewSheet({
  task,
  projectLabel,
  departmentLabel,
  onClose,
  onPopOut,
}: {
  task: PmTask | null;
  projectLabel: string | null;
  departmentLabel: string;
  onClose: () => void;
  onPopOut: (taskId: string) => void;
}) {
  const subtaskTotal = task?.subtaskCount ?? 0;
  const subtaskDone = task?.subtaskDoneCount ?? 0;
  const subtaskPct = subtaskTotal > 0 ? Math.round((subtaskDone / subtaskTotal) * 100) : 0;
  const overdue = task ? isOverdue(task) : false;

  return (
    <DetailSheet
      open={Boolean(task)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={task?.title ?? ""}
      subtitle={
        task
          ? [PM_TASK_CATEGORY_LABEL[task.category], projectLabel].filter(Boolean).join(" · ")
          : undefined
      }
      badge={
        task ? (
          <>
            <Badge tone={statusTone(task.status)}>{PM_TASK_STATUS_LABEL[task.status]}</Badge>
            <Badge tone={priorityTone(task.priority)}>{PM_TASK_PRIORITY_LABEL[task.priority]}</Badge>
          </>
        ) : undefined
      }
      copyUrl={task ? `/projects/tasks/${task.id}` : undefined}
      onPopOut={task ? () => onPopOut(task.id) : undefined}
      popOutLabel="Pop out"
      width="md"
    >
      {task && (
        <div className="space-y-5">
          {(task.blockerCount ?? 0) > 0 && (
            <div className="flex items-center gap-2 rounded-lg border border-warn/40 bg-warn-bg px-3.5 py-2.5 text-xs font-medium text-text">
              <ShieldAlert className="h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
              <span>
                Blocked by {task.blockerCount} {task.blockerCount === 1 ? "task" : "tasks"}
              </span>
            </div>
          )}

          {/* Core metadata inspector */}
          <section aria-label="Task metadata">
            <h3 className="mb-2 text-[11px] font-semibold text-muted">
              Details
            </h3>
            <div className="rounded-lg border border-border bg-surface-2/40 px-3.5 py-1">
              <InspectorRow
                label="Status"
                value={<Badge tone={statusTone(task.status)}>{PM_TASK_STATUS_LABEL[task.status]}</Badge>}
              />
              <InspectorRow
                label="Priority"
                value={<Badge tone={priorityTone(task.priority)}>{PM_TASK_PRIORITY_LABEL[task.priority]}</Badge>}
              />
              <InspectorRow label="Project" value={projectLabel ?? "–"} />
              <InspectorRow label="Department" value={departmentLabel} />
              <InspectorRow label="Category" value={PM_TASK_CATEGORY_LABEL[task.category]} />
              <InspectorRow label="Visibility" value={PM_TASK_VISIBILITY_LABEL[task.visibility]} />
              <InspectorRow
                label="Due date"
                value={
                  <span
                    className={
                      overdue
                        ? "inline-flex items-center gap-1 whitespace-nowrap font-medium text-danger"
                        : "whitespace-nowrap"
                    }
                  >
                    {overdue && <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                    {formatDay(task.dueDate)}
                  </span>
                }
              />
              {task.startDate && <InspectorRow label="Start date" value={formatDay(task.startDate)} />}
              {task.recurrenceRule && task.recurrenceRule !== "none" && (
                <InspectorRow
                  label="Recurrence"
                  value={
                    <span className="inline-flex items-center gap-1">
                      <Repeat className="h-3 w-3 shrink-0 text-muted" aria-hidden="true" />
                      {PM_RECURRENCE_RULE_LABEL[task.recurrenceRule]}
                    </span>
                  }
                />
              )}
              {task.creatorName && <InspectorRow label="Created by" value={task.creatorName} />}
            </div>
          </section>

          {/* Subtask progress */}
          {subtaskTotal > 0 && (
            <section aria-label="Subtask progress">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <h3 className="text-[11px] font-semibold text-muted">
                  Subtasks
                </h3>
                <span className="text-xs font-medium tabular-nums text-text">
                  {subtaskDone}/{subtaskTotal} ({subtaskPct}%)
                </span>
              </div>
              <div
                role="progressbar"
                aria-valuenow={subtaskPct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Subtask completion"
                className="h-2 w-full overflow-hidden rounded-full bg-surface-2 ring-1 ring-inset ring-border"
              >
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-200"
                  style={{ width: `${subtaskPct}%` }}
                />
              </div>
            </section>
          )}

          {/* Assignees */}
          <section aria-label="Assignees">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-[11px] font-semibold text-muted">
                Assignees
              </h3>
              <span className="text-xs tabular-nums text-muted">{task.assignees.length}</span>
            </div>
            {task.assignees.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border px-3.5 py-2.5 text-xs text-muted">
                Unassigned
              </p>
            ) : (
              <ul className="divide-y divide-border/70 rounded-lg border border-border bg-surface-2/30">
                {task.assignees.map((assignee) => (
                  <li key={assignee.assignmentId || assignee.id} className="flex items-start justify-between gap-3 px-3.5 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium text-text">{assignee.name}</div>
                      {assignee.responsibility && (
                        <div className="mt-0.5 text-xs text-muted">{assignee.responsibility}</div>
                      )}
                    </div>
                    <Badge tone={assignmentStatusTone(assignee.status)}>
                      {PM_ASSIGNMENT_STATUS_LABEL[assignee.status]}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Labels */}
          {task.labels.length > 0 && (
            <section aria-label="Labels">
              <h3 className="mb-2 text-[11px] font-semibold text-muted">
                Labels
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {task.labels.map((lbl) => (
                  <span
                    key={lbl}
                    className="rounded-md border border-border bg-surface-2 px-2 py-0.5 text-xs text-text"
                  >
                    {lbl}
                  </span>
                ))}
              </div>
            </section>
          )}

          {/* Description */}
          <section aria-label="Description">
            <h3 className="mb-2 text-[11px] font-semibold text-muted">
              Description
            </h3>
            {task.description.trim() ? (
              <div className="whitespace-pre-wrap break-words rounded-lg border border-border bg-bg/60 px-3.5 py-3 text-[13px] leading-relaxed text-text">
                {task.description}
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-border px-3.5 py-3 text-xs text-muted">
                No description provided.
              </p>
            )}
          </section>

          {/* Footer summary & full page link */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <div className="flex items-center gap-3 text-xs text-muted tabular-nums">
              {typeof task.commentCount === "number" && (
                <span className="inline-flex items-center gap-1">
                  <MessageSquare className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {task.commentCount} {task.commentCount === 1 ? "comment" : "comments"}
                </span>
              )}
              {typeof task.attachmentCount === "number" && (
                <span className="inline-flex items-center gap-1">
                  <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {task.attachmentCount} {task.attachmentCount === 1 ? "file" : "files"}
                </span>
              )}
            </div>
            <Button size="sm" variant="primary" onClick={() => onPopOut(task.id)}>
              <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Open full task
            </Button>
          </div>
        </div>
      )}
    </DetailSheet>
  );
}

interface DraftAssignee {
  userId: string;
  responsibility: string;
}

function CreateTaskDialog({
  options,
  defaultEntityId,
  initialAssignees,
  onClose,
  onCreated,
}: {
  options: PmOptions;
  defaultEntityId: string;
  initialAssignees?: string[];
  onClose: () => void;
  onCreated: (task: PmTask) => void;
}) {
  const entities = useMemo(() => {
    const seen = new Map<string, string>();
    for (const u of options.units) {
      if (!seen.has(u.legalId)) {
        seen.set(u.legalId, u.path[0] || u.name);
      }
    }
    return Array.from(seen.entries()).map(([id, name]) => ({ id, name }));
  }, [options.units]);

  const [entityId, setEntityId] = useState(defaultEntityId || entities[0]?.id || "");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<PmTaskCategory>("INDIVIDUAL");
  const [visibility, setVisibility] = useState<PmTaskVisibility>("PUBLIC");
  const [priority, setPriority] = useState<PmTaskPriority>("P2");
  const [projectId, setProjectId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [departmentIds, setDepartmentIds] = useState<string[]>([]);
  const [status, setStatus] = useState<PmTaskStatus>("TODO");
  const [startDate, setStartDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [recurrenceRule, setRecurrenceRule] = useState<PmRecurrenceRule>("none");
  const [labelsInput, setLabelsInput] = useState("");
  const [assignees, setAssignees] = useState<DraftAssignee[]>(() =>
    initialAssignees?.length ? initialAssignees.map((userId) => ({ userId, responsibility: "" })) : [{ userId: "", responsibility: "" }],
  );
  const [validationError, setValidationError] = useState("");

  const availableDepartments = useMemo(
    () => options.departments.filter((d) => !entityId || d.entityId === entityId),
    [options.departments, entityId],
  );

  const availableProjects = useMemo(
    () => options.projects.filter((p) => (!entityId || p.entityId === entityId) && p.status !== "ARCHIVED"),
    [options.projects, entityId],
  );

  const workflowStages = useMemo(() => {
    if (category === "DEPARTMENT" && departmentId) {
      const dept = availableDepartments.find((d) => d.id === departmentId);
      if (dept && dept.workflowStatuses.length > 0) return dept.workflowStatuses;
    }
    return DEFAULT_PM_WORKFLOW_STAGES;
  }, [category, departmentId, availableDepartments]);

  const parsedLabels = useMemo(() => {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const raw of labelsInput.split(",")) {
      const clean = raw.trim().slice(0, 40);
      if (clean && !seen.has(clean.toLowerCase())) {
        seen.add(clean.toLowerCase());
        result.push(clean);
      }
    }
    return result.slice(0, 20);
  }, [labelsInput]);

  const create = useMutation({
    mutationFn: () => {
      const cleanAssignees = assignees.filter((a) => a.userId);
      const uniqueIds: string[] = [];
      const responsibilities: { userId: string; responsibility: string }[] = [];
      for (const a of cleanAssignees) {
        if (!uniqueIds.includes(a.userId)) {
          uniqueIds.push(a.userId);
          responsibilities.push({ userId: a.userId, responsibility: a.responsibility.trim() });
        }
      }

      const validStatus = workflowStages.some((s) => s.id === status) ? status : workflowStages[0]?.id ?? "TODO";

      return api("POST /api/projects/tasks", {
        body: {
          entityId,
          title: title.trim(),
          description: description.trim(),
          category,
          visibility,
          status: validStatus,
          priority,
          projectId: projectId || null,
          departmentId: category === "CROSS_DEPARTMENT" ? null : departmentId || null,
          departmentIds: category === "CROSS_DEPARTMENT" ? departmentIds : [],
          assigneeIds: uniqueIds,
          responsibilities,
          startDate: startDate || null,
          dueDate: dueDate || null,
          recurrenceRule,
          labels: parsedLabels,
        },
      });
    },
    onSuccess: (created) => onCreated(created),
  });

  function toggleCrossDepartment(id: string) {
    setDepartmentIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function handleSubmit() {
    setValidationError("");
    if (!entityId) return setValidationError("Choose the company for this task.");
    if (!title.trim()) return setValidationError("Enter a task title.");
    if (category === "DEPARTMENT" && !departmentId) {
      return setValidationError("Choose a department for this departmental task.");
    }
    if (category === "CROSS_DEPARTMENT" && departmentIds.length < 2) {
      return setValidationError("Select at least two departments for a cross-department task.");
    }
    if (startDate && dueDate && dueDate < startDate) {
      return setValidationError("Due date must be on or after the start date.");
    }
    for (let i = 0; i < assignees.length; i++) {
      if (!assignees[i].userId) {
        return setValidationError(`Select a person for assignee #${i + 1} or remove the empty row.`);
      }
    }
    create.mutate();
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title="New task"
      description="Create a task, assign team members with responsibilities, and link it to a project or department."
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={create.isPending}>
            Cancel
          </Button>
          <Button type="button" disabled={create.isPending} onClick={handleSubmit}>
            {create.isPending ? "Creating…" : "Create task"}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Field label="Title" htmlFor="nt-title">
          <Input
            id="nt-title"
            placeholder="e.g. Finalise Q3 procurement audit checklist"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={240}
          />
        </Field>

        <Field label="Description" htmlFor="nt-desc">
          <Textarea
            id="nt-desc"
            className="min-h-24"
            placeholder="Scope, acceptance criteria, or supporting context…"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {entities.length > 1 && (
            <Field label="Company" htmlFor="nt-entity">
              <Select
                id="nt-entity"
                value={entityId}
                onChange={(e) => {
                  setEntityId(e.target.value);
                  setProjectId("");
                  setDepartmentId("");
                  setDepartmentIds([]);
                }}
              >
                {entities.map((ent) => (
                  <option key={ent.id} value={ent.id}>
                    {ent.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Category" htmlFor="nt-category">
            <Select
              id="nt-category"
              value={category}
              onChange={(e) => {
                const next = e.target.value as PmTaskCategory;
                setCategory(next);
                if (next !== "CROSS_DEPARTMENT") setDepartmentIds([]);
              }}
            >
              {ALL_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {PM_TASK_CATEGORY_LABEL[c]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Visibility" htmlFor="nt-visibility">
            <Select
              id="nt-visibility"
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as PmTaskVisibility)}
            >
              {ALL_VISIBILITIES.map((v) => (
                <option key={v} value={v}>
                  {PM_TASK_VISIBILITY_LABEL[v]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Priority" htmlFor="nt-priority">
            <Select
              id="nt-priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value as PmTaskPriority)}
            >
              {ALL_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {PM_TASK_PRIORITY_LABEL[p]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Initial status" htmlFor="nt-status">
            <Select
              id="nt-status"
              value={workflowStages.some((s) => s.id === status) ? status : workflowStages[0]?.id ?? "TODO"}
              onChange={(e) => setStatus(e.target.value as PmTaskStatus)}
            >
              {workflowStages.map((stage) => (
                <option key={stage.id} value={stage.id}>
                  {stage.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Project" htmlFor="nt-project">
            <Select id="nt-project" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">No project</option>
              {availableProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          {category !== "CROSS_DEPARTMENT" && (
            <Field label={category === "DEPARTMENT" ? "Department (required)" : "Department (optional)"} htmlFor="nt-dept">
              <Select id="nt-dept" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                <option value="">{category === "DEPARTMENT" ? "Select department…" : "None"}</option>
                {availableDepartments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Start date" htmlFor="nt-start">
            <Input id="nt-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          <Field label="Due date" htmlFor="nt-due">
            <Input id="nt-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </Field>
          <Field label="Recurrence" htmlFor="nt-recurrence">
            <Select
              id="nt-recurrence"
              value={recurrenceRule}
              onChange={(e) => setRecurrenceRule(e.target.value as PmRecurrenceRule)}
            >
              {ALL_RECURRENCE_RULES.map((rule) => (
                <option key={rule} value={rule}>
                  {PM_RECURRENCE_RULE_LABEL[rule]}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {category === "CROSS_DEPARTMENT" && (
          <div className="grid gap-2 rounded-md border border-border bg-surface-2 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">Participating departments (pick 2 or more)</span>
              <span className="text-xs text-muted">{departmentIds.length} selected</span>
            </div>
            {availableDepartments.length === 0 ? (
              <p className="text-xs text-muted">No departments exist yet for this company.</p>
            ) : (
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {availableDepartments.map((d) => {
                  const checked = departmentIds.includes(d.id);
                  return (
                    <label
                      key={d.id}
                      className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-surface"
                    >
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded border-border"
                        checked={checked}
                        onChange={() => toggleCrossDepartment(d.id)}
                      />
                      <span className="truncate">{d.name}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <Field label="Labels (comma-separated)" htmlFor="nt-labels">
          <Input
            id="nt-labels"
            placeholder="e.g. compliance, q3, urgent"
            value={labelsInput}
            onChange={(e) => setLabelsInput(e.target.value)}
          />
        </Field>
        {parsedLabels.length > 0 && (
          <div className="-mt-2 flex flex-wrap gap-1.5">
            {parsedLabels.map((lbl) => (
              <Badge key={lbl} tone="neutral">
                {lbl}
              </Badge>
            ))}
          </div>
        )}

        {/* Multi-Assignees & Responsibilities */}
        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium">Assignees &amp; responsibilities</span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setAssignees((prev) => [...prev, { userId: "", responsibility: "" }])}
            >
              <Plus className="h-3.5 w-3.5" /> Add assignee
            </Button>
          </div>
          {assignees.length === 0 ? (
            <p className="text-xs text-muted">No assignees yet.</p>
          ) : (
            assignees.map((row, idx) => (
              <div
                key={idx}
                className="grid grid-cols-1 gap-2 rounded-md border border-border bg-surface-2 p-3 sm:grid-cols-12"
              >
                <div className="sm:col-span-5">
                  <Field label={`Person #${idx + 1}`} htmlFor={`nt-assignee-${idx}`}>
                    <Select
                      id={`nt-assignee-${idx}`}
                      value={row.userId}
                      onChange={(e) =>
                        setAssignees((prev) =>
                          prev.map((a, i) => (i === idx ? { ...a, userId: e.target.value } : a)),
                        )
                      }
                    >
                      <option value="">Select person…</option>
                      {options.people.map((person) => (
                        <option key={person.id} value={person.id}>
                          {person.name}
                          {person.title ? `, ${person.title}` : ""} ({person.email})
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <div className="sm:col-span-6">
                  <Field label="Responsibility" htmlFor={`nt-resp-${idx}`}>
                    <Input
                      id={`nt-resp-${idx}`}
                      placeholder="e.g. Draft report, review figures"
                      value={row.responsibility}
                      maxLength={300}
                      onChange={(e) =>
                        setAssignees((prev) =>
                          prev.map((a, i) => (i === idx ? { ...a, responsibility: e.target.value } : a)),
                        )
                      }
                    />
                  </Field>
                </div>
                <div className="flex items-end justify-end sm:col-span-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove assignee ${idx + 1}`}
                    onClick={() => setAssignees((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <Trash2 className="h-4 w-4 text-muted" />
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>

        {(validationError || create.error) && (
          <p role="alert" className="text-sm text-danger">
            {validationError || create.error?.message}
          </p>
        )}
      </div>
    </Dialog>
  );
}

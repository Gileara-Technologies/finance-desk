import {
  DEFAULT_PM_WORKFLOW_STAGES,
  PM_RECURRENCE_RULE_LABEL,
  PM_TASK_CATEGORY_LABEL,
  PM_TASK_PRIORITY_LABEL,
  PM_TASK_STATUS_LABEL,
  PM_TASK_VISIBILITY_LABEL,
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
import { AlertCircle, Download, ListChecks, Plus, Repeat, ShieldAlert, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Toolbar } from "@/components/ui/toolbar";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";
import { api } from "../../../lib/api";
import { exportCsv } from "../../../lib/export";

export const Route = createFileRoute("/_app/projects/tasks")({
  component: ProjectsTasksPage,
});

type TabId = "active" | "blocked" | "completed" | "all";

const ALL_PRIORITIES: PmTaskPriority[] = ["P0", "P1", "P2", "P3"];
const ALL_CATEGORIES: PmTaskCategory[] = ["INDIVIDUAL", "DEPARTMENT", "CROSS_DEPARTMENT"];
const ALL_VISIBILITIES: PmTaskVisibility[] = ["PUBLIC", "DEPARTMENT", "PRIVATE"];
const ALL_RECURRENCE_RULES: PmRecurrenceRule[] = ["none", "weekly", "biweekly", "monthly", "quarterly"];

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
  if (!iso) return "—";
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
  const [createOpen, setCreateOpen] = useState(false);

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
    return "—";
  }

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
          dept === "—" ? "" : dept,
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
    <div className="mx-auto max-w-6xl px-4 py-6 md:px-8">
      {/* Zone 1: Heading */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold">All Tasks</h1>
          <p className="mt-1 text-sm text-muted">
            Track individual, departmental, and cross-department work across projects and teams.
          </p>
        </div>
        <div className="cx-actions">
          <Button onClick={() => setCreateOpen(true)} disabled={!options}>
            <Plus className="h-4 w-4" /> New task
          </Button>
        </div>
      </div>

      {/* Zone 2: Sections */}
      <div className="mt-5">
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
      </div>

      {/* Zones 3 & 4: Fields & Actions */}
      <Toolbar
        actions={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void handleExportCsv()}
            disabled={filtered.length === 0}
          >
            <Download className="h-4 w-4" aria-hidden /> Export CSV
          </Button>
        }
      >
        <Field label="Search" htmlFor="tasks-search" className="cx-wide min-w-[200px] flex-1">
          <Input
            id="tasks-search"
            placeholder="Title, label, assignee, project…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </Field>
        <Field label="Priority" htmlFor="tasks-priority" className="min-w-[140px]">
          <Select id="tasks-priority" value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
            <option value="">All priorities</option>
            {ALL_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PM_TASK_PRIORITY_LABEL[p]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Category" htmlFor="tasks-category" className="min-w-[160px]">
          <Select id="tasks-category" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
            <option value="">All categories</option>
            {ALL_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {PM_TASK_CATEGORY_LABEL[c]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Project" htmlFor="tasks-project" className="min-w-[170px]">
          <Select id="tasks-project" value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)}>
            <option value="">All projects</option>
            {(options?.projects ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Department" htmlFor="tasks-dept" className="min-w-[170px]">
          <Select id="tasks-dept" value={departmentFilter} onChange={(e) => setDepartmentFilter(e.target.value)}>
            <option value="">All departments</option>
            {(options?.departments ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </Field>
      </Toolbar>

      {/* Zone 5: Records */}
      {tasksQuery.error && (
        <p role="alert" className="mt-4 rounded-md border border-danger/40 bg-danger-bg px-4 py-3 text-sm text-danger">
          {tasksQuery.error.message}
        </p>
      )}

      <Card className="mt-4 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="stack-table w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-surface-2 text-xs uppercase tracking-wide text-muted">
                <th className="px-4 py-3 font-semibold">Task</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Priority</th>
                <th className="px-4 py-3 font-semibold">Department</th>
                <th className="px-4 py-3 font-semibold">Assignees</th>
                <th className="px-4 py-3 font-semibold">Due date</th>
                <th className="px-4 py-3 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody>
              {tasksQuery.isLoading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-muted">
                    Loading tasks…
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-muted">
                    No tasks match this view.
                  </td>
                </tr>
              ) : (
                filtered.map((task) => {
                  const overdue = isOverdue(task);
                  const projectLabel =
                    task.projectName || (task.projectId ? projectNameById.get(task.projectId) : null);
                  const assigneeSummary =
                    task.assignees.length === 0
                      ? "Unassigned"
                      : task.assignees.length <= 2
                        ? task.assignees.map((a) => a.name).join(", ")
                        : `${task.assignees[0].name}, ${task.assignees[1].name} +${task.assignees.length - 2}`;

                  return (
                    <tr
                      key={task.id}
                      className="cursor-pointer border-b border-border transition-colors last:border-0 hover:bg-surface-2/60"
                      onClick={() => navigate({ to: "/projects/tasks/$id", params: { id: task.id } })}
                    >
                      <td data-stack-title="" className="px-4 py-3">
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
                              className="rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted border border-border"
                            >
                              {lbl}
                            </span>
                          ))}
                          {task.labels.length > 3 && (
                            <span className="text-[11px] text-muted">+{task.labels.length - 3}</span>
                          )}
                        </div>
                      </td>
                      <td data-label="Status" className="px-4 py-3">
                        <Badge tone={statusTone(task.status)}>{PM_TASK_STATUS_LABEL[task.status]}</Badge>
                      </td>
                      <td data-label="Priority" className="px-4 py-3">
                        <Badge tone={priorityTone(task.priority)}>{task.priority}</Badge>
                      </td>
                      <td data-label="Department" className="px-4 py-3">
                        {departmentLabel(task)}
                      </td>
                      <td data-label="Assignees" className="px-4 py-3">
                        {assigneeSummary}
                      </td>
                      <td data-label="Due date" className="px-4 py-3">
                        <span className={overdue ? "inline-flex items-center gap-1 font-medium text-danger" : ""}>
                          {overdue && <AlertCircle className="h-3.5 w-3.5 shrink-0" />}
                          {formatDay(task.dueDate)}
                        </span>
                      </td>
                      <td
                        data-actions=""
                        className="px-4 py-3 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Link
                          to="/projects/tasks/$id"
                          params={{ id: task.id }}
                          className="inline-flex h-8 items-center justify-center rounded-md border border-border-strong bg-surface px-3 text-sm font-medium text-text transition-colors hover:bg-surface-2"
                        >
                          Open
                        </Link>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {createOpen && options && (
        <CreateTaskDialog
          options={options}
          defaultEntityId={defaultEntityId}
          onClose={() => setCreateOpen(false)}
          onCreated={(created) => {
            invalidateAll();
            setCreateOpen(false);
            toast(`Task "${created.title}" created.`);
          }}
        />
      )}
    </div>
  );
}

interface DraftAssignee {
  userId: string;
  responsibility: string;
}

function CreateTaskDialog({
  options,
  defaultEntityId,
  onClose,
  onCreated,
}: {
  options: PmOptions;
  defaultEntityId: string;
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
  const [assignees, setAssignees] = useState<DraftAssignee[]>([{ userId: "", responsibility: "" }]);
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
      title="New task"
      description="Create a task, assign team members with responsibilities, and link it to a project or department."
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
            <p className="text-xs text-muted">No assignees added yet. You can assign people now or after creating the task.</p>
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
                          {person.title ? ` — ${person.title}` : ""} ({person.email})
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

        <div className="cx-actions flex flex-wrap justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={create.isPending} onClick={handleSubmit}>
            {create.isPending ? "Creating…" : "Create task"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

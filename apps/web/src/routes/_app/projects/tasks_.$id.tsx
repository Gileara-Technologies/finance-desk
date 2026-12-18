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
  type PmTaskActivity,
  type PmTaskAttachment,
  type PmTaskPriority,
  type PmTaskStatus,
  type PmTaskVisibility,
} from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  Download,
  Link2,
  ListChecks,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Plus,
  Repeat,
  RotateCcw,
  Send,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import {
  ActionMenu,
  type ActionMenuItem,
  FlatSection,
  InspectorRail,
  InspectorRow,
  InspectorSection,
  PageBody,
  PageHeader,
  PageShell,
  SplitCanvas,
} from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { TableSkeleton } from "@/components/ui/skeleton";
import { address, requestInit, saveBlob } from "@/lib/platform";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";
import { api, currentUnitId, pathFor, upload } from "../../../lib/api";

export const Route = createFileRoute("/_app/projects/tasks_/$id")({
  component: ProjectTaskDetailPage,
});

type FeedTab = "comments" | "activity";

const ALL_PRIORITIES: PmTaskPriority[] = ["P0", "P1", "P2", "P3"];
const ALL_VISIBILITIES: PmTaskVisibility[] = ["PUBLIC", "DEPARTMENT", "PRIVATE"];
const ALL_ASSIGNMENT_STATUSES: PmAssignmentStatus[] = ["TODO", "IN_PROGRESS", "COMPLETED", "BLOCKED"];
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
  if (!iso) return "–";
  const d = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return iso;
  return new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatDateTime(iso?: string | null) {
  if (!iso) return "–";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isOverdue(task: PmTask): boolean {
  if (!task.dueDate || task.status === "COMPLETED" || task.status === "CLOSED") return false;
  return task.dueDate.slice(0, 10) < new Date().toISOString().slice(0, 10);
}

function formatActivityAction(act: PmTaskActivity): string {
  const label = act.action.replaceAll("_", " ").toLowerCase();
  const pretty = label.charAt(0).toUpperCase() + label.slice(1);
  const d = act.detail || {};
  const parts: string[] = [];
  if (typeof d.from === "string" && typeof d.to === "string") {
    parts.push(`${d.from} → ${d.to}`);
  } else if (typeof d.status === "string") {
    parts.push(d.status);
  }
  if (typeof d.reason === "string" && d.reason) {
    parts.push(`Reason: ${d.reason}`);
  }
  if (typeof d.fileName === "string" && d.fileName) {
    parts.push(d.fileName);
  }
  if (typeof d.title === "string" && d.title) {
    parts.push(d.title);
  }
  return parts.length > 0 ? `${pretty} (${parts.join(" · ")})` : pretty;
}

function ProjectTaskDetailPage() {
  const { id } = Route.useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const currentUnit = useCurrentUnit();
  const me = useMe().data;
  const meEmail = (me?.email || "").toLowerCase();

  const [feedTab, setFeedTab] = useState<FeedTab>("comments");
  const [commentBody, setCommentBody] = useState("");
  const [newSubtaskTitle, setNewSubtaskTitle] = useState("");
  const [selectedBlockerId, setSelectedBlockerId] = useState("");
  const [editOpen, setEditOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [assigneesOpen, setAssigneesOpen] = useState(false);
  const [deleteAttId, setDeleteAttId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const detailQuery = useQuery({
    queryKey: ["projects", "task", id, currentUnit?.id ?? ""],
    queryFn: () => api("GET /api/projects/tasks/:id", { params: { id } }),
  });

  const optionsQuery = useQuery({
    queryKey: ["projects", "options", currentUnit?.id ?? ""],
    queryFn: () => api("GET /api/projects/options"),
    staleTime: 60_000,
  });

  const allTasksQuery = useQuery({
    queryKey: ["projects", "tasks", currentUnit?.id ?? ""],
    queryFn: () => api("GET /api/projects/tasks"),
    staleTime: 30_000,
  });

  const detail = detailQuery.data;
  const task = detail?.task;
  const options = optionsQuery.data;
  const subtasks = detail?.subtasks ?? [];
  const dependencies = detail?.dependencies ?? [];

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["projects", "task", id] });
    qc.invalidateQueries({ queryKey: ["projects", "tasks"] });
    qc.invalidateQueries({ queryKey: ["projects", "dashboard"] });
  };

  const statusMut = useMutation({
    mutationFn: (nextStatus: PmTaskStatus) =>
      api("PUT /api/projects/tasks/:id", {
        params: { id },
        body: { status: nextStatus },
      }),
    onSuccess: (updated) => {
      invalidate();
      toast(`Status updated to ${PM_TASK_STATUS_LABEL[updated.status]}.`);
    },
  });

  const reopenMut = useMutation({
    mutationFn: () => api("POST /api/projects/tasks/:id/reopen", { params: { id } }),
    onSuccess: () => {
      invalidate();
      toast("Task reopened.");
    },
  });

  const deleteMut = useMutation({
    mutationFn: () => api("DELETE /api/projects/tasks/:id", { params: { id } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["projects"] });
      toast("Task deleted.");
      navigate({ to: "/projects/tasks" });
    },
  });

  const assigneeStatusMut = useMutation({
    mutationFn: ({ assignmentId, status }: { assignmentId: string; status: PmAssignmentStatus }) =>
      api("PUT /api/projects/tasks/:id/assignments/:assignmentId", {
        params: { id, assignmentId },
        body: { status },
      }),
    onSuccess: () => {
      invalidate();
      toast("Assignee status updated.");
    },
  });

  const removeAssigneeMut = useMutation({
    mutationFn: (removeUserId: string) => {
      const remaining = (task?.assignees ?? []).filter((a) => a.id !== removeUserId);
      return api("POST /api/projects/tasks/:id/assignments", {
        params: { id },
        body: {
          assigneeIds: remaining.map((a) => a.id),
          responsibilities: remaining.map((a) => ({ userId: a.id, responsibility: a.responsibility })),
        },
      });
    },
    onSuccess: () => {
      invalidate();
      toast("Assignee removed.");
    },
  });

  const uploadMut = useMutation({
    mutationFn: (file: File) =>
      upload("POST /api/projects/tasks/:id/attachments", file, {
        params: { id },
        query: { name: file.name },
      }),
    onSuccess: (att) => {
      invalidate();
      toast(`Uploaded ${att.originalName}.`);
    },
  });

  const deleteAttMut = useMutation({
    mutationFn: (attachmentId: string) =>
      api("DELETE /api/projects/tasks/:id/attachments/:attachmentId", {
        params: { id, attachmentId },
      }),
    onSuccess: () => {
      setDeleteAttId(null);
      invalidate();
      toast("Attachment removed.");
    },
  });

  const commentMut = useMutation({
    mutationFn: () =>
      api("POST /api/projects/tasks/:id/comments", {
        params: { id },
        body: { body: commentBody.trim() },
      }),
    onSuccess: () => {
      setCommentBody("");
      invalidate();
      toast("Comment posted.");
    },
  });

  const addSubtaskMut = useMutation({
    mutationFn: (title: string) =>
      api("POST /api/projects/tasks/:id/subtasks", {
        params: { id },
        body: { title },
      }),
    onSuccess: () => {
      setNewSubtaskTitle("");
      invalidate();
      toast("Subtask added.");
    },
  });

  const toggleSubtaskMut = useMutation({
    mutationFn: ({ subtaskId, done }: { subtaskId: string; done: boolean }) =>
      api("PATCH /api/projects/tasks/:id/subtasks/:subtaskId", {
        params: { id, subtaskId },
        body: { done },
      }),
    onSuccess: () => {
      invalidate();
    },
  });

  const deleteSubtaskMut = useMutation({
    mutationFn: (subtaskId: string) =>
      api("DELETE /api/projects/tasks/:id/subtasks/:subtaskId", {
        params: { id, subtaskId },
      }),
    onSuccess: () => {
      invalidate();
      toast("Subtask removed.");
    },
  });

  const addDepMut = useMutation({
    mutationFn: (dependsOnTaskId: string) =>
      api("POST /api/projects/tasks/:id/dependencies", {
        params: { id },
        body: { dependsOnTaskId },
      }),
    onSuccess: () => {
      setSelectedBlockerId("");
      invalidate();
      toast("Dependency added.");
    },
  });

  const removeDepMut = useMutation({
    mutationFn: (dependsOnId: string) =>
      api("DELETE /api/projects/tasks/:id/dependencies/:dependsOnId", {
        params: { id, dependsOnId },
      }),
    onSuccess: () => {
      invalidate();
      toast("Dependency removed.");
    },
  });

  const isAssignedToMe = useMemo(
    () => (task?.assignees ?? []).some((a) => (a.email || "").toLowerCase() === meEmail && Boolean(meEmail)),
    [task?.assignees, meEmail],
  );

  const subtaskDoneCount = useMemo(() => subtasks.filter((s) => s.done).length, [subtasks]);
  const subtaskPct = subtasks.length > 0 ? Math.round((subtaskDoneCount / subtasks.length) * 100) : 0;

  const availableBlockerTasks = useMemo(() => {
    if (!task) return [];
    const existingIds = new Set(dependencies.map((d) => d.dependsOnTaskId));
    return (allTasksQuery.data?.tasks ?? []).filter(
      (t) => t.id !== task.id && t.entityId === task.entityId && t.status !== "CLOSED" && !existingIds.has(t.id),
    );
  }, [allTasksQuery.data?.tasks, task, dependencies]);

  const workflowStages = useMemo(() => {
    const base =
      detail?.workflowStatuses && detail.workflowStatuses.length > 0
        ? detail.workflowStatuses
        : DEFAULT_PM_WORKFLOW_STAGES;
    if (task && !base.some((s) => s.id === task.status)) {
      return [...base, { id: task.status, label: PM_TASK_STATUS_LABEL[task.status] }];
    }
    return base;
  }, [detail?.workflowStatuses, task]);

  const departmentNames = useMemo(() => {
    if (!task) return "–";
    const map = new Map<string, string>();
    for (const d of options?.departments ?? []) map.set(d.id, d.name);
    if (task.category === "CROSS_DEPARTMENT" && (task.participatingDepartmentIds?.length ?? 0) > 0) {
      return (task.participatingDepartmentIds ?? []).map((did) => map.get(did) || did).join(", ");
    }
    if (task.departmentName) return task.departmentName;
    if (task.departmentId) return map.get(task.departmentId) || task.departmentId;
    return "–";
  }, [task, options?.departments]);

  const overflowActions = useMemo<ActionMenuItem[]>(() => {
    if (!detail || !task) return [];
    const items: ActionMenuItem[] = [];
    if (detail.canReopen && (task.status === "COMPLETED" || task.status === "CLOSED")) {
      items.push({
        label: "Reopen task",
        description: "Return this task to an active workflow stage",
        icon: <RotateCcw />,
        onSelect: () => {
          if (!reopenMut.isPending) reopenMut.mutate();
        },
      });
    }
    if (detail.canClose && task.status !== "COMPLETED" && task.status !== "CLOSED") {
      items.push({
        label: "Cancel task",
        description: "Archive with a cancellation reason",
        icon: <Ban />,
        onSelect: () => setCloseOpen(true),
      });
    }
    if (detail.canDelete) {
      items.push({
        label: "Delete task",
        description: "Permanently remove this task and its history",
        icon: <Trash2 />,
        danger: true,
        onSelect: () => setDeleteOpen(true),
      });
    }
    return items;
  }, [detail, task, reopenMut]);

  async function handleDownload(att: PmTaskAttachment) {
    setDownloadingId(att.id);
    try {
      const unitId = currentUnitId();
      const url = address(
        pathFor("/api/projects/tasks/:id/attachments/:attachmentId", { id, attachmentId: att.id }),
      );
      const res = await fetch(
        url,
        requestInit({ headers: unitId ? { "X-Unit": unitId } : {} }),
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        throw new Error(String(data.error || `Download failed (${res.status})`));
      }
      await saveBlob(await res.blob(), att.originalName);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not download attachment.");
    } finally {
      setDownloadingId(null);
    }
  }

  const anyError =
    statusMut.error ||
    reopenMut.error ||
    deleteMut.error ||
    assigneeStatusMut.error ||
    removeAssigneeMut.error ||
    uploadMut.error ||
    deleteAttMut.error ||
    commentMut.error ||
    addSubtaskMut.error ||
    toggleSubtaskMut.error ||
    deleteSubtaskMut.error ||
    addDepMut.error ||
    removeDepMut.error;

  return (
    <PageShell>
      <PageHeader
        icon={<ListChecks />}
        title={task ? task.title : "Task details"}
        subtitle={
          <Link
            to="/projects/tasks"
            className="inline-flex items-center gap-1 text-xs font-medium text-muted transition-colors hover:text-text"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to All Tasks
          </Link>
        }
        badge={
          task ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={statusTone(task.status)}>{PM_TASK_STATUS_LABEL[task.status]}</Badge>
              <Badge tone={priorityTone(task.priority)}>{PM_TASK_PRIORITY_LABEL[task.priority]}</Badge>
              {isOverdue(task) && (
                <Badge tone="danger">
                  <AlertCircle className="mr-1 h-3 w-3" /> Overdue
                </Badge>
              )}
            </div>
          ) : undefined
        }
        actions={
          detail && task ? (
            <>
              {detail.canEdit && (
                <Button size="sm" onClick={() => setEditOpen(true)}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit task
                </Button>
              )}
              {overflowActions.length > 0 && (
                <ActionMenu
                  label="More"
                  icon={<MoreHorizontal className="h-3.5 w-3.5" aria-hidden />}
                  variant="secondary"
                  size="sm"
                  items={overflowActions}
                />
              )}
            </>
          ) : undefined
        }
      />

      <PageBody flush>
        {detailQuery.isLoading && (
          <div className="py-4">
            <TableSkeleton rows={6} />
          </div>
        )}

        {detailQuery.error && (
          <p role="alert" className="rounded-md border border-danger/40 bg-danger-bg px-4 py-3 text-sm text-danger">
            {detailQuery.error.message}
          </p>
        )}

        {detail && task && (
          <SplitCanvas
            rail={
              <InspectorRail>
                <InspectorSection title="Workflow & Details">
                  {detail.canEdit && task.status !== "CLOSED" && (
                    <div className="mb-3">
                      <Field label="Workflow stage" htmlFor="td-status">
                        <Select
                          id="td-status"
                          aria-label="Workflow stage"
                          className="h-8 text-xs"
                          value={task.status}
                          disabled={statusMut.isPending}
                          onChange={(e) => statusMut.mutate(e.target.value as PmTaskStatus)}
                        >
                          {workflowStages.map((st) => (
                            <option key={st.id} value={st.id}>
                              {st.label}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    </div>
                  )}

                  <div className="divide-y divide-border/70">
                    <InspectorRow
                      label="Status"
                      value={<Badge tone={statusTone(task.status)}>{PM_TASK_STATUS_LABEL[task.status]}</Badge>}
                    />
                    <InspectorRow
                      label="Priority"
                      value={<Badge tone={priorityTone(task.priority)}>{PM_TASK_PRIORITY_LABEL[task.priority]}</Badge>}
                    />
                    <InspectorRow label="Category" value={PM_TASK_CATEGORY_LABEL[task.category]} />
                    <InspectorRow label="Visibility" value={PM_TASK_VISIBILITY_LABEL[task.visibility]} />
                    <InspectorRow label="Project" value={task.projectName || "–"} />
                    <InspectorRow label="Department" value={departmentNames} />
                    <InspectorRow label="Created by" value={task.creatorName || task.creatorUserId} />
                    <InspectorRow label="Start date" value={formatDay(task.startDate)} />
                    <InspectorRow
                      label="Due date"
                      value={
                        <span className={isOverdue(task) ? "font-medium text-danger" : ""}>
                          {formatDay(task.dueDate)}
                        </span>
                      }
                    />
                    <InspectorRow
                      label="Recurrence"
                      value={
                        task.recurrenceRule && task.recurrenceRule !== "none" ? (
                          <span className="inline-flex items-center gap-1">
                            <Repeat className="h-3 w-3 text-muted" aria-hidden />
                            {PM_RECURRENCE_RULE_LABEL[task.recurrenceRule]}
                          </span>
                        ) : (
                          PM_RECURRENCE_RULE_LABEL["none"]
                        )
                      }
                    />
                    <InspectorRow label="Updated" value={formatDateTime(task.updatedAt)} />
                  </div>

                  {task.labels.length > 0 && (
                    <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border pt-3">
                      {task.labels.map((lbl) => (
                        <Badge key={lbl} tone="neutral">
                          {lbl}
                        </Badge>
                      ))}
                    </div>
                  )}
                </InspectorSection>

                <InspectorSection
                  title={`Assignees (${task.assignees.length})`}
                  action={
                    detail.canEdit && options ? (
                      <Button variant="secondary" size="sm" onClick={() => setAssigneesOpen(true)}>
                        <Users className="h-3.5 w-3.5" aria-hidden /> Manage
                      </Button>
                    ) : undefined
                  }
                >
                  {task.assignees.length === 0 ? (
                    <p className="text-xs text-muted">No one is assigned to this task yet.</p>
                  ) : (
                    <div className="divide-y divide-border">
                      {task.assignees.map((assignee) => {
                        const isSelf = (assignee.email || "").toLowerCase() === meEmail;
                        const canChangeStatus = (detail.canEdit || isSelf) && task.status !== "CLOSED";
                        return (
                          <div key={assignee.assignmentId} className="py-3 first:pt-0 last:pb-0">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-xs font-medium text-text">{assignee.name}</div>
                                <div className="mt-0.5 text-[11px] text-muted">
                                  {assignee.responsibility || "No specific responsibility noted"}
                                </div>
                              </div>
                              {detail.canEdit && task.assignees.length > 1 && (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7 shrink-0"
                                  aria-label={`Remove ${assignee.name}`}
                                  disabled={removeAssigneeMut.isPending}
                                  onClick={() => removeAssigneeMut.mutate(assignee.id)}
                                >
                                  <Trash2 className="h-3.5 w-3.5 text-muted" />
                                </Button>
                              )}
                            </div>
                            <div className="mt-2">
                              <Select
                                aria-label={`Status for ${assignee.name}`}
                                className="h-8 text-xs"
                                value={assignee.status}
                                disabled={!canChangeStatus || assigneeStatusMut.isPending}
                                onChange={(e) =>
                                  assigneeStatusMut.mutate({
                                    assignmentId: assignee.assignmentId,
                                    status: e.target.value as PmAssignmentStatus,
                                  })
                                }
                              >
                                {ALL_ASSIGNMENT_STATUSES.map((st) => (
                                  <option key={st} value={st}>
                                    {PM_ASSIGNMENT_STATUS_LABEL[st]}
                                  </option>
                                ))}
                              </Select>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </InspectorSection>
              </InspectorRail>
            }
          >
            {anyError && (
              <p role="alert" className="rounded-md border border-danger/40 bg-danger-bg px-4 py-3 text-sm text-danger">
                {anyError.message}
              </p>
            )}

            {task.status === "CLOSED" && (
              <div className="rounded-lg border border-danger/30 bg-danger-bg px-4 py-3 text-sm">
                <div className="font-medium text-danger">Task cancelled</div>
                {task.closureReason && <p className="mt-1 text-text">{task.closureReason}</p>}
                {task.closedAt && <p className="mt-1 text-xs text-muted">Closed on {formatDateTime(task.closedAt)}</p>}
              </div>
            )}

            {task.status === "COMPLETED" && task.completedAt && (
              <div className="rounded-lg border border-success/30 bg-success-bg px-4 py-3 text-sm text-success">
                Completed on {formatDateTime(task.completedAt)}.
              </div>
            )}

            <FlatSection title="Description" padded>
              {task.description ? (
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-text">{task.description}</p>
              ) : (
                <p className="text-sm text-muted">No description provided.</p>
              )}
            </FlatSection>

            <FlatSection
              title="Deliverable checklist (subtasks)"
              icon={<ListChecks />}
              badge={
                subtasks.length > 0 ? (
                  <span className="text-xs font-medium tabular-nums text-muted">
                    {subtaskDoneCount}/{subtasks.length} done ({subtaskPct}%)
                  </span>
                ) : undefined
              }
              padded
            >
              {subtasks.length > 0 && (
                <div className="mb-3 h-2 w-full overflow-hidden rounded-full bg-surface-2">
                  <div
                    className="h-full rounded-full bg-accent transition-all"
                    style={{ width: `${subtaskPct}%` }}
                  />
                </div>
              )}

              {subtasks.length === 0 ? (
                <p className="text-sm text-muted">
                  No checklist items yet. Break this task into smaller deliverables below.
                </p>
              ) : (
                <ul className="divide-y divide-border border-y border-border">
                  {subtasks.map((sub) => {
                    const canToggle = (detail.canEdit || isAssignedToMe) && task.status !== "CLOSED";
                    return (
                      <li key={sub.id} className="flex items-center justify-between gap-3 py-2.5">
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-sm">
                          <input
                            type="checkbox"
                            className="h-4 w-4 shrink-0 rounded border-border-strong accent-primary"
                            checked={sub.done}
                            disabled={!canToggle || toggleSubtaskMut.isPending}
                            onChange={() => toggleSubtaskMut.mutate({ subtaskId: sub.id, done: !sub.done })}
                          />
                          <span className={sub.done ? "break-words text-muted line-through" : "break-words text-text"}>
                            {sub.title}
                          </span>
                        </label>
                        {detail.canEdit && task.status !== "CLOSED" && (
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Delete subtask ${sub.title}`}
                            disabled={deleteSubtaskMut.isPending}
                            onClick={() => deleteSubtaskMut.mutate(sub.id)}
                          >
                            <Trash2 className="h-4 w-4 text-muted" />
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}

              {detail.canEdit && task.status !== "CLOSED" && (
                <form
                  className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const clean = newSubtaskTitle.trim();
                    if (!clean) return;
                    addSubtaskMut.mutate(clean);
                  }}
                >
                  <Field label="Add deliverable" htmlFor="td-new-subtask" className="min-w-0 flex-1">
                    <Input
                      id="td-new-subtask"
                      placeholder="e.g. Confirm vendor quotes, attach sign-off memo…"
                      value={newSubtaskTitle}
                      maxLength={240}
                      onChange={(e) => setNewSubtaskTitle(e.target.value)}
                    />
                  </Field>
                  <Button
                    type="submit"
                    variant="secondary"
                    disabled={!newSubtaskTitle.trim() || addSubtaskMut.isPending}
                  >
                    <Plus className="h-4 w-4" aria-hidden /> {addSubtaskMut.isPending ? "Adding…" : "Add item"}
                  </Button>
                </form>
              )}
            </FlatSection>

            <FlatSection
              title="Dependencies (Blocked by)"
              icon={<Link2 />}
              badge={dependencies.length > 0 ? <Badge tone="warn">{dependencies.length}</Badge> : undefined}
              padded
            >
              {dependencies.length === 0 ? (
                <p className="text-sm text-muted">No prerequisite blockers linked to this task.</p>
              ) : (
                <ul className="divide-y divide-border border-y border-border">
                  {dependencies.map((dep) => (
                    <li
                      key={dep.dependsOnTaskId}
                      className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 flex-1">
                        <Link
                          to="/projects/tasks/$id"
                          params={{ id: dep.dependsOnTaskId }}
                          className="break-words font-medium text-text hover:text-accent hover:underline"
                        >
                          {dep.title}
                        </Link>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                          <Badge tone={statusTone(dep.status)}>{PM_TASK_STATUS_LABEL[dep.status]}</Badge>
                          <Badge tone={priorityTone(dep.priority)}>{dep.priority}</Badge>
                          {dep.dueDate && <span>Due {formatDay(dep.dueDate)}</span>}
                        </div>
                      </div>
                      {detail.canEdit && (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove blocker ${dep.title}`}
                          disabled={removeDepMut.isPending}
                          onClick={() => removeDepMut.mutate(dep.dependsOnTaskId)}
                        >
                          <X className="h-4 w-4 text-muted" />
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {detail.canEdit && task.status !== "CLOSED" && (
                <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end">
                  <Field label="Add blocker" htmlFor="td-add-blocker" className="min-w-0 flex-1">
                    <Select
                      id="td-add-blocker"
                      value={selectedBlockerId}
                      onChange={(e) => setSelectedBlockerId(e.target.value)}
                    >
                      <option value="">Select prerequisite task…</option>
                      {availableBlockerTasks.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title} ({PM_TASK_STATUS_LABEL[t.status]})
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Button
                    variant="secondary"
                    disabled={!selectedBlockerId || addDepMut.isPending}
                    onClick={() => selectedBlockerId && addDepMut.mutate(selectedBlockerId)}
                  >
                    <Plus className="h-4 w-4" aria-hidden /> {addDepMut.isPending ? "Linking…" : "Add blocker"}
                  </Button>
                </div>
              )}

              {addDepMut.error && (
                <p role="alert" className="mt-2 text-sm text-danger">
                  {addDepMut.error.message}
                </p>
              )}
            </FlatSection>

            <FlatSection
              title="Attachments"
              icon={<Paperclip />}
              badge={<Badge tone="neutral">{detail.attachments.length}</Badge>}
              action={
                detail.canEdit ? (
                  <>
                    <input
                      ref={fileInputRef}
                      type="file"
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) uploadMut.mutate(file);
                        e.target.value = "";
                      }}
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={uploadMut.isPending}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload className="h-3.5 w-3.5" aria-hidden />
                      {uploadMut.isPending ? "Uploading…" : "Upload file"}
                    </Button>
                  </>
                ) : undefined
              }
              padded
            >
              {detail.attachments.length === 0 ? (
                <p className="text-sm text-muted">No files attached to this task.</p>
              ) : (
                <div className="divide-y divide-border border-y border-border">
                  {detail.attachments.map((att) => (
                    <div
                      key={att.id}
                      className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-text">{att.originalName}</div>
                        <div className="mt-0.5 text-xs text-muted">
                          {formatBytes(att.sizeBytes)} · Added by {att.addedByName || att.addedById} on{" "}
                          {formatDateTime(att.createdAt)}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={downloadingId === att.id}
                          onClick={() => handleDownload(att)}
                        >
                          <Download className="h-3.5 w-3.5" />
                          {downloadingId === att.id ? "Saving…" : "Download"}
                        </Button>
                        {detail.canEdit &&
                          (deleteAttId === att.id ? (
                            <div className="flex items-center gap-1.5">
                              <Button
                                variant="danger"
                                size="sm"
                                disabled={deleteAttMut.isPending}
                                onClick={() => deleteAttMut.mutate(att.id)}
                              >
                                Confirm
                              </Button>
                              <Button variant="ghost" size="sm" onClick={() => setDeleteAttId(null)}>
                                Cancel
                              </Button>
                            </div>
                          ) : (
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Delete ${att.originalName}`}
                              onClick={() => setDeleteAttId(att.id)}
                            >
                              <Trash2 className="h-4 w-4 text-muted" />
                            </Button>
                          ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </FlatSection>

            <FlatSection title="Conversation & Activity" padded>
              <SectionTabs<FeedTab>
                label="Task conversation and history"
                value={feedTab}
                onChange={setFeedTab}
                items={[
                  { id: "comments", label: `Comments (${detail.comments.length})` },
                  { id: "activity", label: `Activity (${detail.activity.length})` },
                ]}
              />

              {feedTab === "comments" ? (
                <div className="mt-4 grid gap-4">
                  {detail.comments.length === 0 ? (
                    <p className="text-sm text-muted">No comments yet. Add an update below.</p>
                  ) : (
                    <div className="divide-y divide-border border-y border-border">
                      {detail.comments.map((c) => (
                        <div key={c.id} className="py-3.5">
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <span className="text-sm font-medium text-text">{c.authorName || c.authorUserId}</span>
                            <span className="text-xs text-muted">{formatDateTime(c.createdAt)}</span>
                          </div>
                          <p className="mt-1.5 whitespace-pre-wrap text-sm text-text">{c.body}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="grid gap-2">
                    <Field label="Add a comment" htmlFor="td-comment">
                      <Textarea
                        id="td-comment"
                        className="min-h-20"
                        placeholder="Write an update, question, or handover note…"
                        value={commentBody}
                        onChange={(e) => setCommentBody(e.target.value)}
                      />
                    </Field>
                    <div className="flex justify-end">
                      <Button
                        disabled={!commentBody.trim() || commentMut.isPending}
                        onClick={() => commentMut.mutate()}
                      >
                        <Send className="h-4 w-4" /> {commentMut.isPending ? "Posting…" : "Post comment"}
                      </Button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mt-4">
                  {detail.activity.length === 0 ? (
                    <p className="text-sm text-muted">No activity recorded yet.</p>
                  ) : (
                    <ol className="divide-y divide-border border-y border-border text-sm">
                      {detail.activity.map((act) => (
                        <li
                          key={act.id}
                          className="flex flex-col gap-1 py-3 sm:flex-row sm:items-baseline sm:justify-between"
                        >
                          <div>
                            <span className="font-medium text-text">{act.actorName || act.actorUserId || "System"}</span>{" "}
                            <span className="text-muted">· {formatActivityAction(act)}</span>
                          </div>
                          <span className="shrink-0 text-xs text-muted">{formatDateTime(act.createdAt)}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              )}
            </FlatSection>
          </SplitCanvas>
        )}
      </PageBody>

      {/* Edit Task Dialog */}
      {editOpen && detail && task && (
        <EditTaskDialog
          task={task}
          options={options}
          onClose={() => setEditOpen(false)}
          onSaved={() => {
            setEditOpen(false);
            invalidate();
            toast("Task updated.");
          }}
        />
      )}

      {/* Manage Assignees Dialog */}
      {assigneesOpen && detail && task && options && (
        <ManageAssigneesDialog
          task={task}
          options={options}
          onClose={() => setAssigneesOpen(false)}
          onSaved={() => {
            setAssigneesOpen(false);
            invalidate();
            toast("Assignees updated.");
          }}
        />
      )}

      {/* Close / Cancel Task Dialog */}
      {closeOpen && task && (
        <CloseTaskDialog
          task={task}
          onClose={() => setCloseOpen(false)}
          onClosed={() => {
            setCloseOpen(false);
            invalidate();
            toast("Task cancelled.");
          }}
        />
      )}

      {/* Delete Task Confirmation Dialog */}
      {deleteOpen && task && (
        <Dialog
          open
          onOpenChange={(o) => !o && setDeleteOpen(false)}
          size="sm"
          title="Delete task permanently?"
          description={`"${task.title}" and its comments, assignments, and attachments will be permanently removed.`}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDeleteOpen(false)} disabled={deleteMut.isPending}>
                Cancel
              </Button>
              <Button variant="danger" disabled={deleteMut.isPending} onClick={() => deleteMut.mutate()}>
                {deleteMut.isPending ? "Deleting…" : "Delete task"}
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">This action cannot be undone.</p>
        </Dialog>
      )}
    </PageShell>
  );
}

function EditTaskDialog({
  task,
  options,
  onClose,
  onSaved,
}: {
  task: PmTask;
  options?: PmOptions;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const [priority, setPriority] = useState<PmTaskPriority>(task.priority);
  const [visibility, setVisibility] = useState<PmTaskVisibility>(task.visibility);
  const [projectId, setProjectId] = useState(task.projectId ?? "");
  const [startDate, setStartDate] = useState(task.startDate?.slice(0, 10) ?? "");
  const [dueDate, setDueDate] = useState(task.dueDate?.slice(0, 10) ?? "");
  const [recurrenceRule, setRecurrenceRule] = useState<PmRecurrenceRule>(task.recurrenceRule ?? "none");
  const [labelsInput, setLabelsInput] = useState(task.labels.join(", "));
  const [validationError, setValidationError] = useState("");

  const saveMut = useMutation({
    mutationFn: () => {
      const labels = labelsInput
        .split(",")
        .map((s) => s.trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 20);
      return api("PUT /api/projects/tasks/:id", {
        params: { id: task.id },
        body: {
          title: title.trim(),
          description: description.trim(),
          priority,
          visibility,
          projectId: projectId || null,
          startDate: startDate || null,
          dueDate: dueDate || null,
          recurrenceRule,
          labels,
        },
      });
    },
    onSuccess: () => onSaved(),
  });

  function handleSave() {
    setValidationError("");
    if (!title.trim()) return setValidationError("Enter a task title.");
    if (startDate && dueDate && dueDate < startDate) {
      return setValidationError("Due date must be on or after the start date.");
    }
    saveMut.mutate();
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title="Edit task"
      description="Update the task scope, priority, schedule, and project assignment."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saveMut.isPending}>
            Cancel
          </Button>
          <Button disabled={saveMut.isPending} onClick={handleSave}>
            {saveMut.isPending ? "Saving…" : "Save changes"}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Field label="Title" htmlFor="et-title">
          <Input id="et-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={240} />
        </Field>
        <Field label="Description" htmlFor="et-desc">
          <Textarea id="et-desc" className="min-h-24" value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Priority" htmlFor="et-priority">
            <Select id="et-priority" value={priority} onChange={(e) => setPriority(e.target.value as PmTaskPriority)}>
              {ALL_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {PM_TASK_PRIORITY_LABEL[p]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Visibility" htmlFor="et-visibility">
            <Select
              id="et-visibility"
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
          <Field label="Project" htmlFor="et-project">
            <Select id="et-project" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">No project</option>
              {(options?.projects ?? [])
                .filter((p) => p.entityId === task.entityId)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="Labels (comma-separated)" htmlFor="et-labels">
            <Input id="et-labels" value={labelsInput} onChange={(e) => setLabelsInput(e.target.value)} />
          </Field>
          <Field label="Start date" htmlFor="et-start">
            <Input id="et-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          <Field label="Due date" htmlFor="et-due">
            <Input id="et-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </Field>
          <Field label="Recurrence" htmlFor="et-recurrence" className="sm:col-span-2">
            <Select
              id="et-recurrence"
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

        {(validationError || saveMut.error) && (
          <p role="alert" className="text-sm text-danger">
            {validationError || saveMut.error?.message}
          </p>
        )}
      </div>
    </Dialog>
  );
}

function ManageAssigneesDialog({
  task,
  options,
  onClose,
  onSaved,
}: {
  task: PmTask;
  options: PmOptions;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [rows, setRows] = useState<{ userId: string; responsibility: string }[]>(() =>
    task.assignees.length > 0
      ? task.assignees.map((a) => ({ userId: a.id, responsibility: a.responsibility }))
      : [{ userId: "", responsibility: "" }],
  );
  const [validationError, setValidationError] = useState("");

  const saveMut = useMutation({
    mutationFn: () => {
      const uniqueIds: string[] = [];
      const responsibilities: { userId: string; responsibility: string }[] = [];
      for (const r of rows) {
        if (r.userId && !uniqueIds.includes(r.userId)) {
          uniqueIds.push(r.userId);
          responsibilities.push({ userId: r.userId, responsibility: r.responsibility.trim() });
        }
      }
      return api("POST /api/projects/tasks/:id/assignments", {
        params: { id: task.id },
        body: { assigneeIds: uniqueIds, responsibilities },
      });
    },
    onSuccess: () => onSaved(),
  });

  function handleSave() {
    setValidationError("");
    const valid = rows.filter((r) => r.userId);
    if (valid.length === 0) return setValidationError("Choose at least one assignee.");
    saveMut.mutate();
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title="Manage assignees"
      description="Add or remove assignees and clarify each person's responsibility on this task."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saveMut.isPending}>
            Cancel
          </Button>
          <Button disabled={saveMut.isPending} onClick={handleSave}>
            {saveMut.isPending ? "Saving…" : "Save assignees"}
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <div className="flex justify-end">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setRows((prev) => [...prev, { userId: "", responsibility: "" }])}
          >
            <Plus className="h-3.5 w-3.5" /> Add assignee
          </Button>
        </div>
        {rows.map((row, idx) => (
          <div
            key={idx}
            className="grid grid-cols-1 gap-2 rounded-md border border-border bg-surface-2 p-3 sm:grid-cols-12"
          >
            <div className="sm:col-span-5">
              <Field label={`Person #${idx + 1}`} htmlFor={`ma-user-${idx}`}>
                <Select
                  id={`ma-user-${idx}`}
                  value={row.userId}
                  onChange={(e) =>
                    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, userId: e.target.value } : r)))
                  }
                >
                  <option value="">Select person…</option>
                  {options.people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.email})
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="sm:col-span-6">
              <Field label="Responsibility" htmlFor={`ma-resp-${idx}`}>
                <Input
                  id={`ma-resp-${idx}`}
                  placeholder="Optional responsibility"
                  value={row.responsibility}
                  maxLength={300}
                  onChange={(e) =>
                    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, responsibility: e.target.value } : r)))
                  }
                />
              </Field>
            </div>
            <div className="flex items-end justify-end sm:col-span-1">
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove row ${idx + 1}`}
                disabled={rows.length <= 1}
                onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
              >
                <Trash2 className="h-4 w-4 text-muted" />
              </Button>
            </div>
          </div>
        ))}

        {(validationError || saveMut.error) && (
          <p role="alert" className="text-sm text-danger">
            {validationError || saveMut.error?.message}
          </p>
        )}
      </div>
    </Dialog>
  );
}

function CloseTaskDialog({
  task,
  onClose,
  onClosed,
}: {
  task: PmTask;
  onClose: () => void;
  onClosed: () => void;
}) {
  const [reason, setReason] = useState("");
  const [validationError, setValidationError] = useState("");

  const closeMut = useMutation({
    mutationFn: () =>
      api("POST /api/projects/tasks/:id/close", {
        params: { id: task.id },
        body: { reason: reason.trim() },
      }),
    onSuccess: () => onClosed(),
  });

  function handleConfirm() {
    setValidationError("");
    if (!reason.trim()) return setValidationError("Provide a cancellation reason before closing this task.");
    closeMut.mutate();
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="sm"
      title="Cancel / close task"
      description="Closing a task moves it to the archive. Provide a clear reason for the audit trail."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={closeMut.isPending}>
            Keep open
          </Button>
          <Button variant="danger" disabled={closeMut.isPending} onClick={handleConfirm}>
            {closeMut.isPending ? "Closing…" : "Confirm cancel"}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Field label="Cancellation reason" htmlFor="ct-reason">
          <Textarea
            id="ct-reason"
            className="min-h-24"
            placeholder="e.g. Superseded by Q4 scope change approved by Finance"
            value={reason}
            maxLength={2000}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        {(validationError || closeMut.error) && (
          <p role="alert" className="text-sm text-danger">
            {validationError || closeMut.error?.message}
          </p>
        )}
      </div>
    </Dialog>
  );
}

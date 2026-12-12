import {
  PM_TASK_CATEGORY_LABEL,
  PM_TASK_STATUS_LABEL,
  type PmTask,
  type PmTaskPriority,
} from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { RotateCcw } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Toolbar } from "@/components/ui/toolbar";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";
import { api } from "../../../lib/api";

export const Route = createFileRoute("/_app/projects/archive")({
  component: ProjectsArchivePage,
});

type ArchiveTab = "all" | "COMPLETED" | "CLOSED";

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

function formatDateTime(iso?: string | null) {
  if (!iso) return "—";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function ProjectsArchivePage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const currentUnit = useCurrentUnit();

  const [tab, setTab] = useState<ArchiveTab>("all");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("");
  const [reopeningId, setReopeningId] = useState<string | null>(null);

  const optionsQuery = useQuery({
    queryKey: ["projects", "options", currentUnit?.id ?? ""],
    queryFn: () => api("GET /api/projects/options"),
    staleTime: 60_000,
  });

  const tasksQuery = useQuery({
    queryKey: ["projects", "tasks", currentUnit?.id ?? ""],
    queryFn: () => api("GET /api/projects/tasks"),
  });

  const options = optionsQuery.data;
  const archivedTasks = useMemo(
    () => (tasksQuery.data?.tasks ?? []).filter((t) => t.status === "COMPLETED" || t.status === "CLOSED"),
    [tasksQuery.data?.tasks],
  );

  const departmentNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of options?.departments ?? []) map.set(d.id, d.name);
    return map;
  }, [options?.departments]);

  const projectNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of options?.projects ?? []) map.set(p.id, p.name);
    return map;
  }, [options?.projects]);

  const counts = useMemo(() => {
    let completed = 0;
    let closed = 0;
    for (const t of archivedTasks) {
      if (t.status === "COMPLETED") completed++;
      if (t.status === "CLOSED") closed++;
    }
    return { all: archivedTasks.length, completed, closed };
  }, [archivedTasks]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return archivedTasks
      .filter((t) => {
        if (tab === "COMPLETED" && t.status !== "COMPLETED") return false;
        if (tab === "CLOSED" && t.status !== "CLOSED") return false;
        if (tab === "all" && statusFilter && t.status !== statusFilter) return false;
        if (projectFilter && t.projectId !== projectFilter) return false;
        if (departmentFilter) {
          const matchesPrimary = t.departmentId === departmentFilter;
          const matchesParticipating = (t.participatingDepartmentIds ?? []).includes(departmentFilter);
          if (!matchesPrimary && !matchesParticipating) return false;
        }
        if (q) {
          const hay = [
            t.title,
            t.closureReason ?? "",
            t.projectName ?? (t.projectId ? projectNameById.get(t.projectId) : ""),
            t.departmentName ?? (t.departmentId ? departmentNameById.get(t.departmentId) : ""),
            ...t.assignees.map((a) => a.name),
          ]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const da = a.closedAt || a.completedAt || a.updatedAt;
        const db = b.closedAt || b.completedAt || b.updatedAt;
        return db.localeCompare(da);
      });
  }, [archivedTasks, tab, statusFilter, projectFilter, departmentFilter, search, projectNameById, departmentNameById]);

  const reopenMut = useMutation({
    mutationFn: (taskId: string) => {
      setReopeningId(taskId);
      return api("POST /api/projects/tasks/:id/reopen", { params: { id: taskId } });
    },
    onSuccess: (task) => {
      qc.invalidateQueries({ queryKey: ["projects"] });
      toast(`Reopened "${task.title}".`);
    },
    onSettled: () => setReopeningId(null),
  });

  function taskSubline(task: PmTask): string {
    const parts: string[] = [PM_TASK_CATEGORY_LABEL[task.category]];
    const proj = task.projectName || (task.projectId ? projectNameById.get(task.projectId) : "");
    const dept = task.departmentName || (task.departmentId ? departmentNameById.get(task.departmentId) : "");
    if (proj) parts.push(proj);
    if (dept) parts.push(dept);
    return parts.join(" · ");
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 md:px-8">
      {/* Zone 1: Heading */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold">Task Archive</h1>
          <p className="mt-1 text-sm text-muted">
            Review completed and cancelled tasks with completion dates, cancellation reasons, and reopen controls.
          </p>
        </div>
      </div>

      {/* Zone 2: Sections */}
      <div className="mt-5">
        <SectionTabs<ArchiveTab>
          label="Archive views"
          value={tab}
          onChange={setTab}
          items={[
            { id: "all", label: `All Archived (${counts.all})` },
            { id: "COMPLETED", label: `Completed (${counts.completed})` },
            { id: "CLOSED", label: `Cancelled (${counts.closed})` },
          ]}
        />
      </div>

      {/* Zones 3 & 4: Filters */}
      <Toolbar>
        <Field label="Search" htmlFor="arch-search" className="cx-wide min-w-[200px] flex-1">
          <Input
            id="arch-search"
            placeholder="Title, closure reason, project, assignee…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </Field>
        {tab === "all" && (
          <Field label="Status" htmlFor="arch-status" className="min-w-[150px]">
            <Select id="arch-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All statuses</option>
              <option value="COMPLETED">{PM_TASK_STATUS_LABEL.COMPLETED}</option>
              <option value="CLOSED">{PM_TASK_STATUS_LABEL.CLOSED}</option>
            </Select>
          </Field>
        )}
        <Field label="Project" htmlFor="arch-project" className="min-w-[170px]">
          <Select id="arch-project" value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)}>
            <option value="">All projects</option>
            {(options?.projects ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Department" htmlFor="arch-dept" className="min-w-[170px]">
          <Select id="arch-dept" value={departmentFilter} onChange={(e) => setDepartmentFilter(e.target.value)}>
            <option value="">All departments</option>
            {(options?.departments ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </Field>
      </Toolbar>

      {(tasksQuery.error || reopenMut.error) && (
        <p role="alert" className="mt-4 rounded-md border border-danger/40 bg-danger-bg px-4 py-3 text-sm text-danger">
          {(tasksQuery.error || reopenMut.error)?.message}
        </p>
      )}

      {/* Zone 5: Records */}
      <Card className="mt-4 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="stack-table w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-surface-2 text-xs uppercase tracking-wide text-muted">
                <th className="px-4 py-3 font-semibold">Task</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Priority</th>
                <th className="px-4 py-3 font-semibold">Completed / Closed</th>
                <th className="px-4 py-3 font-semibold">Closure reason</th>
                <th className="px-4 py-3 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody>
              {tasksQuery.isLoading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-muted">
                    Loading archived tasks…
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-muted">
                    No archived tasks match this view.
                  </td>
                </tr>
              ) : (
                filtered.map((task) => {
                  const archiveDate = task.status === "CLOSED" ? task.closedAt || task.updatedAt : task.completedAt || task.updatedAt;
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
                        <div className="mt-0.5 text-xs text-muted">{taskSubline(task)}</div>
                      </td>
                      <td data-label="Status" className="px-4 py-3">
                        <Badge tone={task.status === "COMPLETED" ? "ok" : "neutral"}>
                          {PM_TASK_STATUS_LABEL[task.status]}
                        </Badge>
                      </td>
                      <td data-label="Priority" className="px-4 py-3">
                        <Badge tone={priorityTone(task.priority)}>{task.priority}</Badge>
                      </td>
                      <td data-label="Completed / Closed" className="px-4 py-3">
                        {formatDateTime(archiveDate)}
                      </td>
                      <td data-label="Closure reason" className="max-w-xs px-4 py-3 text-muted">
                        <span className="line-clamp-2">{task.closureReason || "—"}</span>
                      </td>
                      <td
                        data-actions=""
                        className="px-4 py-3 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex flex-wrap items-center justify-end gap-2">
                          {options?.canManage && (
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={reopeningId === task.id}
                              onClick={() => reopenMut.mutate(task.id)}
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              {reopeningId === task.id ? "Reopening…" : "Reopen"}
                            </Button>
                          )}
                          <Link
                            to="/projects/tasks/$id"
                            params={{ id: task.id }}
                            className="inline-flex h-8 items-center justify-center rounded-md border border-border-strong bg-surface px-3 text-sm font-medium text-text transition-colors hover:bg-surface-2"
                          >
                            Open
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

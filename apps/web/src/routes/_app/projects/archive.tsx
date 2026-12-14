import {
  PM_TASK_CATEGORY_LABEL,
  PM_TASK_STATUS_LABEL,
  type PmTask,
  type PmTaskPriority,
} from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Archive, RotateCcw, Search } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import {
  EmptyState,
  FilterBar,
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
      void qc.invalidateQueries({ queryKey: ["projects"] });
      toast(`Reopened "${task.title}".`);
    },
    onSettled: () => setReopeningId(null),
  });

  const taskSubline = useCallback(
    (task: PmTask): string => {
      const parts: string[] = [PM_TASK_CATEGORY_LABEL[task.category]];
      const proj = task.projectName || (task.projectId ? projectNameById.get(task.projectId) : "");
      const dept = task.departmentName || (task.departmentId ? departmentNameById.get(task.departmentId) : "");
      if (proj) parts.push(proj);
      if (dept) parts.push(dept);
      return parts.join(" · ");
    },
    [projectNameById, departmentNameById],
  );

  const canManage = Boolean(options?.canManage);

  const columns = useMemo<DataGridColumn<PmTask>[]>(
    () => [
      {
        key: "task",
        header: "Task",
        sortable: true,
        sortValue: (t) => t.title.toLowerCase(),
        minWidth: 220,
        render: (task) => (
          <div>
            <Link
              to="/projects/tasks/$id"
              params={{ id: task.id }}
              className="font-medium text-text hover:text-accent hover:underline"
              onClick={(e) => e.stopPropagation()}
            >
              {task.title}
            </Link>
            <div className="mt-0.5 text-xs text-muted">{taskSubline(task)}</div>
          </div>
        ),
      },
      {
        key: "status",
        header: "Status",
        sortable: true,
        sortValue: (t) => t.status,
        width: 130,
        render: (task) => (
          <Badge tone={task.status === "COMPLETED" ? "ok" : "neutral"}>
            {PM_TASK_STATUS_LABEL[task.status]}
          </Badge>
        ),
      },
      {
        key: "priority",
        header: "Priority",
        sortable: true,
        sortValue: (t) => t.priority,
        width: 100,
        render: (task) => <Badge tone={priorityTone(task.priority)}>{task.priority}</Badge>,
      },
      {
        key: "archivedAt",
        header: "Completed / Closed",
        sortable: true,
        sortValue: (t) => (t.status === "CLOSED" ? t.closedAt || t.updatedAt : t.completedAt || t.updatedAt),
        width: 155,
        render: (task) => {
          const archiveDate =
            task.status === "CLOSED" ? task.closedAt || task.updatedAt : task.completedAt || task.updatedAt;
          return <span className="whitespace-nowrap tabular-nums">{formatDateTime(archiveDate)}</span>;
        },
      },
      {
        key: "closureReason",
        header: "Closure reason",
        minWidth: 180,
        render: (task) => <span className="line-clamp-2 text-muted">{task.closureReason || "—"}</span>,
      },
      {
        key: "actions",
        header: "Action",
        align: "right",
        width: canManage ? 185 : 95,
        hideable: false,
        render: (task) => (
          <div
            className="inline-flex flex-wrap items-center justify-end gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            {canManage && (
              <Button
                variant="secondary"
                size="sm"
                disabled={reopeningId === task.id}
                onClick={() => reopenMut.mutate(task.id)}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                {reopeningId === task.id ? "Reopening…" : "Reopen"}
              </Button>
            )}
            <Link
              to="/projects/tasks/$id"
              params={{ id: task.id }}
              className="inline-flex h-7 items-center justify-center rounded-md border border-border-strong bg-surface px-2.5 text-xs font-medium text-text transition-colors hover:bg-surface-2"
            >
              Open
            </Link>
          </div>
        ),
      },
    ],
    [canManage, reopeningId, reopenMut, taskSubline],
  );

  return (
    <PageShell>
      <PageHeader
        icon={<Archive />}
        title="Task Archive"
        subtitle="Review completed and cancelled tasks with completion dates, cancellation reasons, and reopen controls."
        badge={<Badge tone="neutral">{counts.all}</Badge>}
        tabs={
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
        }
      />

      <PageBody flush>
        <StatStrip cols={3}>
          <MetricTile label="All archived" value={counts.all} tone="accent" hint="Completed & cancelled tasks" />
          <MetricTile label="Completed" value={counts.completed} tone="ok" hint="Finished deliverables" />
          <MetricTile
            label="Cancelled"
            value={counts.closed}
            tone={counts.closed > 0 ? "warn" : "default"}
            hint="Closed without completion"
          />
        </StatStrip>

        <FilterBar>
          <div className="cx-wide relative min-w-[220px] flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <Input
              id="arch-search"
              type="search"
              aria-label="Search archived tasks"
              placeholder="Title, closure reason, project, assignee…"
              className="pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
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
        </FilterBar>

        {(tasksQuery.error || reopenMut.error) && (
          <p role="alert" className="rounded-md border border-danger/40 bg-danger-bg px-4 py-3 text-sm text-danger">
            {(tasksQuery.error || reopenMut.error)?.message}
          </p>
        )}

        {tasksQuery.isLoading ? (
          <EmptyState
            icon={<Archive className="h-5 w-5" />}
            title="Loading archived tasks…"
            description="Retrieving completed and cancelled task history."
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Archive className="h-5 w-5" />}
            title="No archived tasks match this view"
            description={
              search || statusFilter || projectFilter || departmentFilter
                ? "Try adjusting or clearing your filters."
                : "Completed and cancelled tasks will appear here."
            }
          />
        ) : (
          <DataGrid
            flush
            id="projects-archive"
            columns={columns}
            rows={filtered}
            rowKey={(t) => t.id}
            onRowOpen={(task) => void navigate({ to: "/projects/tasks/$id", params: { id: task.id } })}
          />
        )}
      </PageBody>
    </PageShell>
  );
}

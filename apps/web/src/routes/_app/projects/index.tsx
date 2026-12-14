import type {
  PmDepartment,
  PmPerson,
  PmProject,
  PmRecurrenceRule,
  PmTask,
  PmTaskCategory,
  PmTaskPriority,
  PmTaskStatus,
  PmTaskVisibility,
} from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FolderKanban,
  Kanban,
  ListChecks,
  ListTodo,
  Plus,
  RefreshCw,
  Repeat,
  ShieldAlert,
  Users,
  UsersRound,
} from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { DonutChart, MiniBarChart } from "@/components/charts";
import {
  ActionMenu,
  FilterBar,
  FlatSection,
  InspectorRail,
  InspectorSection,
  MetricTile,
  PageBody,
  PageHeader,
  PageShell,
  SplitCanvas,
  StatStrip,
} from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { StatStripSkeleton, TableSkeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import {
  PM_PROJECT_STATUS_LABEL,
  PM_PROJECT_STATUS_TONE,
  PM_RECURRENCE_RULE_LABEL,
  PM_RECURRENCE_RULES,
  PM_TASK_CATEGORIES,
  PM_TASK_CATEGORY_LABEL,
  PM_TASK_CATEGORY_TONE,
  PM_TASK_PRIORITIES,
  PM_TASK_PRIORITY_LABEL,
  PM_TASK_PRIORITY_TONE,
  PM_TASK_STATUSES,
  PM_TASK_STATUS_LABEL,
  PM_TASK_STATUS_TONE,
  PM_TASK_VISIBILITIES,
  PM_TASK_VISIBILITY_LABEL,
  errMessage,
  formatDate,
  isTaskClosed,
  isTaskOverdue,
  pmKeys,
  usePmDashboard,
  usePmOptions,
  usePmTasks,
} from "@/lib/projects";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";
import { exportCsv } from "../../../lib/export";

export const Route = createFileRoute("/_app/projects/")({ component: ProjectsOverviewPage });

type TabId = "overview" | "assigned" | "created" | "attention";

const PRIORITY_RANK: Record<PmTaskPriority, number> = { P0: 0, P1: 1, P2: 2, P3: 3 };

function ProjectsOverviewPage() {
  const me = useMe().data;
  const unit = useCurrentUnit();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [tab, setTab] = useState<TabId>("overview");
  const [createOpen, setCreateOpen] = useState(false);

  // Task tab filters
  const [searchText, setSearchText] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("open");
  const [priorityFilter, setPriorityFilter] = useState<string>("");
  const [projectFilter, setProjectFilter] = useState<string>("");

  // Overview tab filters
  const [overviewDept, setOverviewDept] = useState<string>("");
  const [overviewSearch, setOverviewSearch] = useState<string>("");

  const entityId = unit?.id || undefined;
  const options = usePmOptions();
  const dashboard = usePmDashboard(entityId);
  const tasksQuery = usePmTasks({ entityId });

  const myEmail = (me?.email ?? "").toLowerCase();
  const people = options.data?.people ?? [];
  const projects = options.data?.projects ?? [];
  const departments = options.data?.departments ?? [];

  const myPerson = useMemo(
    () => people.find((p) => p.email.toLowerCase() === myEmail) ?? null,
    [people, myEmail],
  );

  const statusChange = useMutation({
    mutationFn: ({ id, status }: { id: string; status: PmTaskStatus }) =>
      api("PUT /api/projects/tasks/:id", { params: { id }, body: { status } }),
    onSuccess: (updated) => {
      toast(`Moved "${updated.title}" to ${PM_TASK_STATUS_LABEL[updated.status]}.`);
      void qc.invalidateQueries({ queryKey: pmKeys.all });
    },
    onError: (err) => toast(errMessage(err), "warn"),
  });

  const allTasks = tasksQuery.data?.tasks ?? [];

  const isAssignedToMe = (t: PmTask) => {
    if (myPerson && t.primaryAssigneeId === myPerson.id) return true;
    return t.assignees.some(
      (a) =>
        (myPerson && a.id === myPerson.id) ||
        (a.email && myEmail && a.email.toLowerCase() === myEmail),
    );
  };

  const isCreatedByMe = (t: PmTask) => {
    if (myPerson && t.creatorUserId === myPerson.id) return true;
    return Boolean(myEmail) && t.creatorUserId.toLowerCase() === myEmail;
  };

  const assignedTasks = useMemo(() => allTasks.filter(isAssignedToMe), [allTasks, myPerson, myEmail]);
  const createdTasks = useMemo(() => allTasks.filter(isCreatedByMe), [allTasks, myPerson, myEmail]);
  const attentionTasks = useMemo(
    () => allTasks.filter((t) => !isTaskClosed(t.status) && (isTaskOverdue(t) || t.status === "BLOCKED")),
    [allTasks],
  );

  const assignedOpenCount = useMemo(
    () => assignedTasks.filter((t) => !isTaskClosed(t.status)).length,
    [assignedTasks],
  );
  const createdOpenCount = useMemo(
    () => createdTasks.filter((t) => !isTaskClosed(t.status)).length,
    [createdTasks],
  );

  const activeSourceTasks = useMemo(() => {
    if (tab === "assigned") return assignedTasks;
    if (tab === "created") return createdTasks;
    if (tab === "attention") return attentionTasks;
    return [];
  }, [tab, assignedTasks, createdTasks, attentionTasks]);

  const filteredTasks = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return activeSourceTasks
      .filter((t) => {
        if (tab !== "attention") {
          if (statusFilter === "open" && isTaskClosed(t.status)) return false;
          if (statusFilter !== "open" && statusFilter !== "all" && t.status !== statusFilter) return false;
        }
        if (priorityFilter && t.priority !== priorityFilter) return false;
        if (projectFilter && (t.projectId ?? "") !== projectFilter) return false;
        if (!q) return true;
        return (
          t.title.toLowerCase().includes(q) ||
          (t.projectName ?? "").toLowerCase().includes(q) ||
          (t.departmentName ?? "").toLowerCase().includes(q) ||
          t.assignees.some((a) => a.name.toLowerCase().includes(q)) ||
          t.labels.some((l) => l.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => {
        const overdueDiff = Number(isTaskOverdue(b)) - Number(isTaskOverdue(a));
        if (overdueDiff !== 0) return overdueDiff;
        const prioDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
        if (prioDiff !== 0) return prioDiff;
        if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
        if (a.dueDate) return -1;
        if (b.dueDate) return 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [activeSourceTasks, tab, statusFilter, priorityFilter, projectFilter, searchText]);

  const dashData = dashboard.data;
  const kpis = dashData?.kpis;

  const completedThisWeek = useMemo(() => {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 7);
    const cutoffIso = cutoff.toISOString();
    return allTasks.filter((t) => {
      if (t.status !== "COMPLETED") return false;
      const ts = t.completedAt ?? t.updatedAt;
      return ts >= cutoffIso;
    }).length;
  }, [allTasks]);

  const filteredOverviewAttention = useMemo(() => {
    const q = overviewSearch.trim().toLowerCase();
    return attentionTasks
      .filter((t) => {
        if (overviewDept && t.departmentId !== overviewDept) return false;
        if (!q) return true;
        return (
          t.title.toLowerCase().includes(q) ||
          (t.projectName ?? "").toLowerCase().includes(q) ||
          (t.departmentName ?? "").toLowerCase().includes(q) ||
          t.assignees.some((a) => a.name.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => {
        const overdueDiff = Number(isTaskOverdue(b)) - Number(isTaskOverdue(a));
        if (overdueDiff !== 0) return overdueDiff;
        const prioDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
        if (prioDiff !== 0) return prioDiff;
        if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
        if (a.dueDate) return -1;
        if (b.dueDate) return 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [attentionTasks, overviewDept, overviewSearch]);

  const filteredDepts = useMemo(() => {
    const list = dashData?.departmentSummary ?? [];
    const q = overviewSearch.trim().toLowerCase();
    return list.filter((d) => {
      if (overviewDept && d.departmentId !== overviewDept) return false;
      if (!q) return true;
      return d.name.toLowerCase().includes(q);
    });
  }, [dashData?.departmentSummary, overviewDept, overviewSearch]);

  const deptTotals = useMemo(
    () =>
      filteredDepts.reduce(
        (acc, d) => ({
          members: acc.members + d.memberCount,
          open: acc.open + d.openCount,
          completed: acc.completed + d.completedCount,
          overdue: acc.overdue + d.overdueCount,
        }),
        { members: 0, open: 0, completed: 0, overdue: 0 },
      ),
    [filteredDepts],
  );

  const filteredActiveProjects = useMemo(() => {
    const list = dashData?.activeProjects ?? [];
    const q = overviewSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.managerName ?? "").toLowerCase().includes(q),
    );
  }, [dashData?.activeProjects, overviewSearch]);

  const managedReportsTasks = dashData?.managedReportsTasks ?? [];

  const filteredReportsTasks = useMemo(() => {
    const q = overviewSearch.trim().toLowerCase();
    return managedReportsTasks
      .filter((t) => {
        if (overviewDept && t.departmentId !== overviewDept) return false;
        if (!q) return true;
        return (
          t.title.toLowerCase().includes(q) ||
          (t.projectName ?? "").toLowerCase().includes(q) ||
          (t.departmentName ?? "").toLowerCase().includes(q) ||
          t.assignees.some((a) => a.name.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => {
        const overdueDiff = Number(isTaskOverdue(b)) - Number(isTaskOverdue(a));
        if (overdueDiff !== 0) return overdueDiff;
        const prioDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
        if (prioDiff !== 0) return prioDiff;
        if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
        if (a.dueDate) return -1;
        if (b.dueDate) return 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [managedReportsTasks, overviewDept, overviewSearch]);

  const handleExportTeamWorkload = async () => {
    if (filteredDepts.length === 0) {
      toast("No team workload rows to export.", "warn");
      return;
    }
    try {
      const headers = ["Team", "Members", "Open Tasks", "Completed Tasks", "Overdue Tasks"];
      const rows = [
        ...filteredDepts.map((d) => [d.name, d.memberCount, d.openCount, d.completedCount, d.overdueCount]),
        ["Total", deptTotals.members, deptTotals.open, deptTotals.completed, deptTotals.overdue],
      ];
      const msg = await exportCsv("Team-Workload", headers, rows, { unit });
      toast(msg);
    } catch (err) {
      toast(errMessage(err), "warn");
    }
  };

  const handleExportOverdueSla = async () => {
    if (filteredOverviewAttention.length === 0) {
      toast("No overdue or blocked tasks to export.", "warn");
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
        "Team",
        "Due Date",
        "Overdue",
        "Blockers",
        "Subtasks",
        "Recurrence",
      ];
      const rows = filteredOverviewAttention.map((t) => [
        t.title,
        PM_TASK_STATUS_LABEL[t.status],
        PM_TASK_PRIORITY_LABEL[t.priority],
        PM_TASK_CATEGORY_LABEL[t.category],
        t.assignees.map((a) => a.name).join("; ") || "Unassigned",
        t.projectName ?? "",
        t.departmentName ?? "",
        t.dueDate ? t.dueDate.slice(0, 10) : "",
        isTaskOverdue(t),
        t.blockerCount ?? 0,
        (t.subtaskCount ?? 0) > 0 ? `${t.subtaskDoneCount ?? 0}/${t.subtaskCount}` : "",
        t.recurrenceRule && t.recurrenceRule !== "none" ? PM_RECURRENCE_RULE_LABEL[t.recurrenceRule] : "None",
      ]);
      const msg = await exportCsv("Overdue-SLA", headers, rows, { unit });
      toast(msg);
    } catch (err) {
      toast(errMessage(err), "warn");
    }
  };

  const refreshAll = () => {
    void qc.invalidateQueries({ queryKey: pmKeys.all });
  };

  return (
    <PageShell>
      <PageHeader
        icon={<FolderKanban />}
        title="Centra Projects"
        subtitle={unit?.name}
        actions={
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden /> New task
          </Button>
        }
        tabs={
          <SectionTabs<TabId>
            label="Projects sections"
            value={tab}
            onChange={setTab}
            items={[
              { id: "overview", label: "Overview" },
              {
                id: "assigned",
                label: (
                  <>
                    <span>My Tasks</span>
                    {assignedOpenCount > 0 && <Badge tone="neutral">{assignedOpenCount}</Badge>}
                  </>
                ),
              },
              {
                id: "created",
                label: (
                  <>
                    <span>Created by Me</span>
                    {createdOpenCount > 0 && <Badge tone="neutral">{createdOpenCount}</Badge>}
                  </>
                ),
              },
              {
                id: "attention",
                label: (
                  <>
                    <span>Overdue &amp; Blocked</span>
                    {attentionTasks.length > 0 && <Badge tone="danger">{attentionTasks.length}</Badge>}
                  </>
                ),
              },
            ]}
          />
        }
      />

      <PageBody flush>
        {/* FilterBar (Filters + Secondary Actions) */}
        {tab !== "overview" ? (
          <FilterBar
            actions={
              <>
                <Link to={"/projects/board" as never}>
                  <Button variant="secondary" size="sm">
                    <Kanban className="h-3.5 w-3.5" aria-hidden /> Board
                  </Button>
                </Link>
                <Link to={"/projects/tasks" as never}>
                  <Button variant="secondary" size="sm">
                    <ListChecks className="h-3.5 w-3.5" aria-hidden /> All tasks
                  </Button>
                </Link>
                <Button variant="secondary" size="sm" onClick={refreshAll}>
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh
                </Button>
              </>
            }
          >
            <Field label="Search" htmlFor="pm-my-search" className="min-w-[200px] flex-1">
              <Input
                id="pm-my-search"
                type="search"
                className="h-8"
                placeholder="Task, project, team or label…"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
              />
            </Field>
            {tab !== "attention" && (
              <Field label="Status" htmlFor="pm-my-status" className="min-w-[140px]">
                <Select
                  id="pm-my-status"
                  className="h-8"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="open">Open tasks</option>
                  <option value="all">All statuses</option>
                  {PM_TASK_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {PM_TASK_STATUS_LABEL[s]}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label="Priority" htmlFor="pm-my-priority" className="min-w-[140px]">
              <Select
                id="pm-my-priority"
                className="h-8"
                value={priorityFilter}
                onChange={(e) => setPriorityFilter(e.target.value)}
              >
                <option value="">All priorities</option>
                {PM_TASK_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {PM_TASK_PRIORITY_LABEL[p]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Project" htmlFor="pm-my-project" className="min-w-[160px]">
              <Select
                id="pm-my-project"
                className="h-8"
                value={projectFilter}
                onChange={(e) => setProjectFilter(e.target.value)}
              >
                <option value="">All projects</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
          </FilterBar>
        ) : (
          <FilterBar
            actions={
              <>
                <ActionMenu
                  label="Export"
                  icon={<Download className="h-3.5 w-3.5" aria-hidden />}
                  variant="secondary"
                  size="sm"
                  items={[
                    {
                      label: "Team workload CSV",
                      description: "Active load per team",
                      icon: <Download />,
                      onSelect: () => {
                        if (dashData && filteredDepts.length > 0) void handleExportTeamWorkload();
                      },
                    },
                    {
                      label: "Overdue & SLA CSV",
                      description: "Overdue and due-soon tasks",
                      icon: <Download />,
                      onSelect: () => {
                        if (dashData && filteredOverviewAttention.length > 0) void handleExportOverdueSla();
                      },
                    },
                  ]}
                />
                <Button variant="secondary" size="sm" onClick={() => void navigate({ to: "/projects/projects" })}>
                  <FolderKanban className="h-3.5 w-3.5" aria-hidden /> Projects
                </Button>
                <Button variant="secondary" size="sm" onClick={() => void navigate({ to: "/projects/teams" })}>
                  <UsersRound className="h-3.5 w-3.5" aria-hidden /> Teams
                </Button>
                <Button variant="secondary" size="sm" onClick={refreshAll}>
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh
                </Button>
              </>
            }
          >
            <Field label="Team" htmlFor="pm-ov-dept" className="min-w-[160px]">
              <Select
                id="pm-ov-dept"
                className="h-8"
                value={overviewDept}
                onChange={(e) => setOverviewDept(e.target.value)}
              >
                <option value="">All teams</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Search" htmlFor="pm-ov-search" className="min-w-[220px] flex-1">
              <Input
                id="pm-ov-search"
                type="search"
                className="h-8"
                placeholder="Filter tasks, teams or projects…"
                value={overviewSearch}
                onChange={(e) => setOverviewSearch(e.target.value)}
              />
            </Field>
          </FilterBar>
        )}

        {/* Records */}
        {tab !== "overview" && (
          <div className="flex flex-col">
          {tasksQuery.isLoading && (
            <div className="px-5 py-4 md:px-6">
              <TableSkeleton rows={6} />
            </div>
          )}
          {tasksQuery.error && (
            <p className="px-5 py-4 text-sm text-danger md:px-6">{errMessage(tasksQuery.error)}</p>
          )}
          {tasksQuery.data && (
            <FlatSection
              title={
                tab === "assigned"
                  ? "My Tasks"
                  : tab === "created"
                    ? "Created by Me"
                    : "Overdue & Blocked"
              }
              badge={<Badge tone={tab === "attention" && filteredTasks.length > 0 ? "danger" : "neutral"}>{filteredTasks.length}</Badge>}
            >
              <div className="overflow-x-auto">
                <table className="stack-table w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                      <th className="px-5 py-2.5 font-semibold md:px-6">Task</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                      <th className="px-4 py-2.5 font-semibold">Priority</th>
                      <th className="px-4 py-2.5 font-semibold">Assignees</th>
                      <th className="px-5 py-2.5 font-semibold md:px-6">Due</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTasks.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-5 py-8 text-center text-muted md:px-6">
                          {searchText || priorityFilter || projectFilter || (tab !== "attention" && statusFilter !== "open")
                            ? "No tasks match the current filters."
                            : tab === "assigned"
                              ? "No tasks assigned to you right now."
                              : tab === "created"
                                ? "You have not created any tasks here yet."
                                : "No overdue or blocked tasks. Everything is on track."}
                        </td>
                      </tr>
                    ) : (
                      filteredTasks.map((task) => {
                        const overdue = isTaskOverdue(task);
                        const busy = statusChange.isPending && statusChange.variables?.id === task.id;
                        return (
                          <tr key={task.id} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                            <td className="px-5 py-3 md:px-6">
                              <Link
                                to={`/projects/tasks/${task.id}` as never}
                                className="font-medium text-text hover:text-accent hover:underline"
                              >
                                {task.title}
                              </Link>
                              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                                <Badge tone={PM_TASK_CATEGORY_TONE[task.category]}>
                                  {PM_TASK_CATEGORY_LABEL[task.category]}
                                </Badge>
                                {task.projectName && <span>{task.projectName}</span>}
                                {task.departmentName && <span>· {task.departmentName}</span>}
                                {overdue && <Badge tone="danger">Overdue</Badge>}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <Select
                                aria-label={`Status for ${task.title}`}
                                value={task.status}
                                disabled={busy}
                                onChange={(e) =>
                                  statusChange.mutate({ id: task.id, status: e.target.value as PmTaskStatus })
                                }
                                className="h-9 min-w-36 text-xs"
                              >
                                {PM_TASK_STATUSES.map((s) => (
                                  <option key={s} value={s}>
                                    {PM_TASK_STATUS_LABEL[s]}
                                  </option>
                                ))}
                              </Select>
                            </td>
                            <td className="whitespace-nowrap px-4 py-3">
                              <Badge tone={PM_TASK_PRIORITY_TONE[task.priority]}>
                                {PM_TASK_PRIORITY_LABEL[task.priority]}
                              </Badge>
                            </td>
                            <td className="px-4 py-3 text-muted">
                              {task.assignees.length === 0
                                ? "Unassigned"
                                : task.assignees.length <= 2
                                  ? task.assignees.map((a) => a.name).join(", ")
                                  : `${task.assignees[0]!.name} +${task.assignees.length - 1}`}
                            </td>
                            <td
                              className={`whitespace-nowrap px-5 py-3 tabular-nums md:px-6 ${
                                overdue ? "font-medium text-danger" : "text-muted"
                              }`}
                            >
                              {task.dueDate ? formatDate(task.dueDate) : "—"}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </FlatSection>
          )}
        </div>
      )}

      {tab === "overview" && (
        <div className="flex min-h-0 flex-1 flex-col">
          {dashboard.isLoading && (
            <div>
              <StatStripSkeleton cols={4} />
              <div className="px-5 py-4 md:px-6">
                <TableSkeleton rows={6} />
              </div>
            </div>
          )}
          {dashboard.error && (
            <p className="px-5 py-4 text-sm text-danger md:px-6">{errMessage(dashboard.error)}</p>
          )}
          {dashData && kpis && (
            <>
              <StatStrip cols={5} aria-label="Projects KPIs">
                <MetricTile
                  to="/projects/tasks"
                  label="Active tasks"
                  value={kpis.open}
                  hint={`${kpis.activeProjects} project${kpis.activeProjects === 1 ? "" : "s"} · ${kpis.departments} team${kpis.departments === 1 ? "" : "s"}`}
                  badge={<ListChecks className="h-3.5 w-3.5 text-muted" aria-hidden />}
                  tone="accent"
                />
                <MetricTile
                  onClick={() => setTab("assigned")}
                  label="Assigned to me"
                  value={kpis.assigned}
                  hint="Active items in your queue"
                  badge={<ListTodo className="h-3.5 w-3.5 text-muted" aria-hidden />}
                />
                <MetricTile
                  onClick={() => setTab("attention")}
                  label="Overdue"
                  value={kpis.overdue}
                  hint="Past due date"
                  badge={<AlertTriangle className={`h-3.5 w-3.5 ${kpis.overdue > 0 ? "text-danger" : "text-muted"}`} aria-hidden />}
                  tone={kpis.overdue > 0 ? "danger" : "default"}
                />
                <MetricTile
                  onClick={() => setTab("attention")}
                  label="Blocked"
                  value={kpis.blocked}
                  hint="Waiting on blockers"
                  badge={<ShieldAlert className={`h-3.5 w-3.5 ${kpis.blocked > 0 ? "text-warn" : "text-muted"}`} aria-hidden />}
                  tone={kpis.blocked > 0 ? "warn" : "default"}
                />
                <MetricTile
                  to="/projects/tasks"
                  label="Completed this week"
                  value={completedThisWeek}
                  hint={`${kpis.completed} completed total`}
                  badge={<CheckCircle2 className="h-3.5 w-3.5 text-success" aria-hidden />}
                  tone="ok"
                />
              </StatStrip>

              <SplitCanvas
                rail={
                  <InspectorRail>
                    <InspectorSection
                      title="Active projects"
                      action={
                        <Link to={"/projects/projects" as never} className="text-xs font-medium text-accent hover:underline">
                          All projects
                        </Link>
                      }
                    >
                      {filteredActiveProjects.length === 0 ? (
                        <p className="text-xs text-muted">No active projects match the current filter.</p>
                      ) : (
                        <div className="divide-y divide-border">
                          {filteredActiveProjects.map((project) => {
                            const total = project.taskCount ?? 0;
                            const done = project.completedTaskCount ?? 0;
                            const pct = total > 0 ? Math.round((done / total) * 100) : 0;
                            return (
                              <Link
                                key={project.id}
                                to={"/projects/projects" as never}
                                className="block py-3 first:pt-0 last:pb-0 transition-colors hover:bg-surface-2/40 rounded-md px-1.5 -mx-1.5"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <h3 className="truncate text-xs font-semibold text-text">{project.name}</h3>
                                  <Badge tone={PM_PROJECT_STATUS_TONE[project.status]}>
                                    {PM_PROJECT_STATUS_LABEL[project.status]}
                                  </Badge>
                                </div>
                                <p className="mt-1 truncate text-[11px] text-muted">
                                  {project.managerName ? `Lead: ${project.managerName}` : "No lead assigned"}
                                  {project.dueDate ? ` · Due ${formatDate(project.dueDate)}` : ""}
                                </p>
                                <div className="mt-2.5">
                                  <div className="flex items-center justify-between text-[11px]">
                                    <span className="inline-flex items-center gap-1 text-muted">
                                      <CheckCircle2 className="h-3 w-3 text-success" aria-hidden />
                                      {done}/{total} tasks
                                    </span>
                                    <span className="font-mono font-medium tabular-nums text-text">{pct}%</span>
                                  </div>
                                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
                                    <div
                                      className="h-full rounded-full bg-accent transition-all"
                                      style={{ width: `${pct}%` }}
                                    />
                                  </div>
                                </div>
                              </Link>
                            );
                          })}
                        </div>
                      )}
                    </InspectorSection>
                  </InspectorRail>
                }
              >
                <FlatSection title="Delivery & workload" padded>
                  <div className="grid gap-6 md:grid-cols-2 md:divide-x md:divide-border">
                    <DonutChart
                      title="Task breakdown"
                      totalLabel="Tasks"
                      segments={[
                        { label: "Completed", value: kpis.completed, tone: "ok" },
                        {
                          label: "On track",
                          value: Math.max(0, kpis.open - kpis.overdue - kpis.blocked),
                          tone: "accent",
                        },
                        { label: "Blocked", value: kpis.blocked, tone: "warn" },
                        { label: "Overdue", value: kpis.overdue, tone: "danger" },
                      ]}
                    />
                    <div className="md:pl-6">
                      <MiniBarChart
                        title="Team workload (open tasks)"
                        items={filteredDepts.slice(0, 6).map((d) => ({
                          label: d.name,
                          value: d.openCount,
                          formatted: `${d.openCount} open${d.overdueCount > 0 ? ` · ${d.overdueCount} late` : ""}`,
                          tone: d.overdueCount > 0 ? "warn" : "accent",
                        }))}
                      />
                    </div>
                  </div>
                </FlatSection>

                {managedReportsTasks.length > 0 && (
                  <FlatSection
                    title="Your Direct & Functional Reports' Tasks"
                    icon={<Users />}
                    badge={<Badge tone="neutral">{filteredReportsTasks.length}</Badge>}
                    action={
                      <Link to={"/projects/tasks" as never}>
                        <Button variant="secondary" size="sm">
                          All tasks
                        </Button>
                      </Link>
                    }
                  >
                    <div className="overflow-x-auto">
                      <table className="stack-table w-full text-left text-sm">
                        <thead>
                          <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                            <th className="px-5 py-2.5 font-semibold md:px-6">Task</th>
                            <th className="px-4 py-2.5 font-semibold">Assignee</th>
                            <th className="px-4 py-2.5 font-semibold">Status</th>
                            <th className="px-4 py-2.5 font-semibold">Priority</th>
                            <th className="px-5 py-2.5 font-semibold md:px-6">Due</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredReportsTasks.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="px-5 py-6 text-center text-muted md:px-6">
                                No direct or functional report tasks match the current filter.
                              </td>
                            </tr>
                          ) : (
                            filteredReportsTasks.map((task) => {
                              const overdue = isTaskOverdue(task);
                              return (
                                <tr key={task.id} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                                  <td data-stack-title="" className="px-5 py-3 font-medium md:px-6">
                                    <Link
                                      to={`/projects/tasks/${task.id}` as never}
                                      className="text-text hover:text-accent hover:underline"
                                    >
                                      {task.title}
                                    </Link>
                                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs font-normal text-muted">
                                      {task.projectName && <span>{task.projectName}</span>}
                                      {task.departmentName && (
                                        <span>
                                          {task.projectName ? "· " : ""}
                                          {task.departmentName}
                                        </span>
                                      )}
                                      {(task.subtaskCount ?? 0) > 0 && (
                                        <Badge tone="neutral">
                                          <ListChecks className="mr-1 h-3 w-3" aria-hidden />
                                          {task.subtaskDoneCount ?? 0}/{task.subtaskCount}
                                        </Badge>
                                      )}
                                      {task.recurrenceRule && task.recurrenceRule !== "none" && (
                                        <Badge tone="neutral">
                                          <Repeat className="mr-1 h-3 w-3" aria-hidden />
                                          {PM_RECURRENCE_RULE_LABEL[task.recurrenceRule]}
                                        </Badge>
                                      )}
                                      {(task.blockerCount ?? 0) > 0 && (
                                        <Badge tone="warn">
                                          Blocked by {task.blockerCount}
                                        </Badge>
                                      )}
                                      {overdue && <Badge tone="danger">Overdue</Badge>}
                                    </div>
                                  </td>
                                  <td data-label="Assignee" className="px-4 py-3 text-muted">
                                    {task.assignees.length === 0
                                      ? "Unassigned"
                                      : task.assignees.length <= 2
                                        ? task.assignees.map((a) => a.name).join(", ")
                                        : `${task.assignees[0]!.name} +${task.assignees.length - 1}`}
                                  </td>
                                  <td data-label="Status" className="whitespace-nowrap px-4 py-3">
                                    <Badge tone={PM_TASK_STATUS_TONE[task.status]}>
                                      {PM_TASK_STATUS_LABEL[task.status]}
                                    </Badge>
                                  </td>
                                  <td data-label="Priority" className="whitespace-nowrap px-4 py-3">
                                    <Badge tone={PM_TASK_PRIORITY_TONE[task.priority]}>
                                      {PM_TASK_PRIORITY_LABEL[task.priority]}
                                    </Badge>
                                  </td>
                                  <td
                                    data-label="Due"
                                    className={`whitespace-nowrap px-5 py-3 tabular-nums md:px-6 ${
                                      overdue ? "font-medium text-danger" : "text-muted"
                                    }`}
                                  >
                                    {task.dueDate ? formatDate(task.dueDate) : "—"}
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </FlatSection>
                )}

                <FlatSection
                  title="Needs attention"
                  badge={
                    filteredOverviewAttention.length > 0 ? (
                      <Badge tone="danger">{filteredOverviewAttention.length}</Badge>
                    ) : undefined
                  }
                  action={
                    <Button variant="secondary" size="sm" onClick={() => setTab("attention")}>
                      View all
                    </Button>
                  }
                >
                  <div className="overflow-x-auto">
                    <table className="stack-table w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                          <th className="px-5 py-2.5 font-semibold md:px-6">Task</th>
                          <th className="px-4 py-2.5 font-semibold">Status</th>
                          <th className="px-4 py-2.5 font-semibold">Priority</th>
                          <th className="px-4 py-2.5 font-semibold">Assignees</th>
                          <th className="px-5 py-2.5 font-semibold md:px-6">Due</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredOverviewAttention.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-5 py-6 text-center text-muted md:px-6">
                              No overdue or blocked tasks right now. Everything is on track.
                            </td>
                          </tr>
                        ) : (
                          filteredOverviewAttention.slice(0, 8).map((task) => {
                            const overdue = isTaskOverdue(task);
                            return (
                              <tr key={task.id} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                                <td className="px-5 py-3 font-medium md:px-6">
                                  <Link
                                    to={`/projects/tasks/${task.id}` as never}
                                    className="text-text hover:text-accent hover:underline"
                                  >
                                    {task.title}
                                  </Link>
                                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs font-normal text-muted">
                                    {task.projectName && <span>{task.projectName}</span>}
                                    {task.departmentName && (
                                      <span>
                                        {task.projectName ? "· " : ""}
                                        {task.departmentName}
                                      </span>
                                    )}
                                    {overdue && <Badge tone="danger">Overdue</Badge>}
                                  </div>
                                </td>
                                <td className="whitespace-nowrap px-4 py-3">
                                  <Badge tone={PM_TASK_STATUS_TONE[task.status]}>
                                    {PM_TASK_STATUS_LABEL[task.status]}
                                  </Badge>
                                </td>
                                <td className="whitespace-nowrap px-4 py-3">
                                  <Badge tone={PM_TASK_PRIORITY_TONE[task.priority]}>
                                    {PM_TASK_PRIORITY_LABEL[task.priority]}
                                  </Badge>
                                </td>
                                <td className="px-4 py-3 text-muted">
                                  {task.assignees.length === 0
                                    ? "Unassigned"
                                    : task.assignees.length <= 2
                                      ? task.assignees.map((a) => a.name).join(", ")
                                      : `${task.assignees[0]!.name} +${task.assignees.length - 1}`}
                                </td>
                                <td
                                  className={`whitespace-nowrap px-5 py-3 tabular-nums md:px-6 ${
                                    overdue ? "font-medium text-danger" : "text-muted"
                                  }`}
                                >
                                  {task.dueDate ? formatDate(task.dueDate) : "—"}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </FlatSection>

                <FlatSection
                  title="Team workload"
                  action={
                    <Link to={"/projects/teams" as never}>
                      <Button variant="secondary" size="sm">
                        Manage teams
                      </Button>
                    </Link>
                  }
                >
                  <div className="overflow-x-auto">
                    <table className="stack-table w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                          <th className="px-5 py-2.5 font-semibold md:px-6">Team</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Members</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Open</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Completed</th>
                          <th className="px-5 py-2.5 text-right font-semibold md:px-6">Overdue</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredDepts.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-5 py-6 text-center text-muted md:px-6">
                              No teams found for this company yet.
                            </td>
                          </tr>
                        ) : (
                          filteredDepts.map((dept) => (
                            <tr key={dept.departmentId} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                              <td className="px-5 py-3 font-medium md:px-6">
                                <Link
                                  to={`/projects/teams/${dept.departmentId}` as never}
                                  className="text-text hover:text-accent hover:underline"
                                >
                                  {dept.name}
                                </Link>
                              </td>
                              <td className="px-4 py-3 text-right font-mono">{dept.memberCount}</td>
                              <td className="px-4 py-3 text-right font-mono">{dept.openCount}</td>
                              <td className="px-4 py-3 text-right font-mono text-muted">{dept.completedCount}</td>
                              <td className="px-5 py-3 text-right md:px-6">
                                {dept.overdueCount > 0 ? (
                                  <Badge tone="danger">{dept.overdueCount}</Badge>
                                ) : (
                                  <span className="font-mono text-muted">0</span>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                      {filteredDepts.length > 0 && (
                        <tfoot>
                          <tr className="border-t border-border bg-surface-2 font-semibold">
                            <td className="px-5 py-3 md:px-6">Total</td>
                            <td className="px-4 py-3 text-right font-mono">{deptTotals.members}</td>
                            <td className="px-4 py-3 text-right font-mono">{deptTotals.open}</td>
                            <td className="px-4 py-3 text-right font-mono">{deptTotals.completed}</td>
                            <td className="px-5 py-3 text-right font-mono md:px-6">{deptTotals.overdue}</td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                </FlatSection>
              </SplitCanvas>
            </>
          )}
        </div>
      )}

      </PageBody>

      <CreateTaskDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        entityId={entityId ?? options.data?.units[0]?.id ?? ""}
        projects={projects}
        departments={departments}
        people={people}
        defaultAssigneeId={myPerson?.id ?? ""}
        onCreated={async () => {
          await qc.invalidateQueries({ queryKey: pmKeys.all });
        }}
      />
    </PageShell>
  );
}

function CreateTaskDialog({
  open,
  onOpenChange,
  entityId,
  projects,
  departments,
  people,
  defaultAssigneeId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entityId: string;
  projects: PmProject[];
  departments: PmDepartment[];
  people: PmPerson[];
  defaultAssigneeId: string;
  onCreated: () => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<PmTaskCategory>("INDIVIDUAL");
  const [visibility, setVisibility] = useState<PmTaskVisibility>("PUBLIC");
  const [priority, setPriority] = useState<PmTaskPriority>("P2");
  const [status, setStatus] = useState<PmTaskStatus>("TODO");
  const [projectId, setProjectId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [departmentIds, setDepartmentIds] = useState<string[]>([]);
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [startDate, setStartDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [recurrenceRule, setRecurrenceRule] = useState<PmRecurrenceRule>("none");
  const [labelsInput, setLabelsInput] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setTitle("");
      setDescription("");
      setCategory("INDIVIDUAL");
      setVisibility("PUBLIC");
      setPriority("P2");
      setStatus("TODO");
      setProjectId("");
      setDepartmentId("");
      setDepartmentIds([]);
      setAssigneeIds(defaultAssigneeId ? [defaultAssigneeId] : []);
      setStartDate("");
      setDueDate("");
      setRecurrenceRule("none");
      setLabelsInput("");
      setError("");
    }
  }, [open, defaultAssigneeId]);

  const toggleId = (list: string[], id: string) =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setError("Enter a task title before saving.");
      return;
    }
    if (!entityId) {
      setError("Select a company in the top bar before creating a task.");
      return;
    }
    if (category === "DEPARTMENT" && !departmentId) {
      setError("Choose a team for a department task.");
      return;
    }
    if (category === "CROSS_DEPARTMENT" && departmentIds.length < 2) {
      setError("Select at least two teams for a cross-department task.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      const labels = labelsInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 20);
      await api("POST /api/projects/tasks", {
        body: {
          entityId,
          title: trimmed,
          description: description.trim(),
          category,
          visibility,
          priority,
          status,
          projectId: projectId || null,
          departmentId: category === "DEPARTMENT" ? departmentId : departmentId || null,
          departmentIds: category === "CROSS_DEPARTMENT" ? departmentIds : [],
          assigneeIds,
          startDate: startDate || null,
          dueDate: dueDate || null,
          recurrenceRule,
          labels,
        },
      });
      toast(`Created "${trimmed}".`);
      onOpenChange(false);
      await onCreated();
    } catch (err) {
      setError(errMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="New task"
      description="Create an individual, team, or cross-department task and assign owners."
      footer={
        <>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="pm-overview-create-task-form" disabled={saving}>
            {saving ? "Creating…" : "Create task"}
          </Button>
        </>
      }
    >
      <form id="pm-overview-create-task-form" onSubmit={(e) => void submit(e)} className="space-y-4">
        <Field label="Task title" htmlFor="pm-new-title">
          <Input
            id="pm-new-title"
            required
            maxLength={240}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Prepare Q4 budget variance pack"
          />
        </Field>

        <Field label="Description (optional)" htmlFor="pm-new-desc">
          <Textarea
            id="pm-new-desc"
            maxLength={10000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Context, deliverables, or acceptance criteria…"
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Category" htmlFor="pm-new-category">
            <Select
              id="pm-new-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as PmTaskCategory)}
            >
              {PM_TASK_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {PM_TASK_CATEGORY_LABEL[c]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Priority" htmlFor="pm-new-priority">
            <Select
              id="pm-new-priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value as PmTaskPriority)}
            >
              {PM_TASK_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {PM_TASK_PRIORITY_LABEL[p]}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Status" htmlFor="pm-new-status">
            <Select
              id="pm-new-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as PmTaskStatus)}
            >
              {PM_TASK_STATUSES.filter((s) => s !== "CLOSED").map((s) => (
                <option key={s} value={s}>
                  {PM_TASK_STATUS_LABEL[s]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Visibility" htmlFor="pm-new-visibility">
            <Select
              id="pm-new-visibility"
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as PmTaskVisibility)}
            >
              {PM_TASK_VISIBILITIES.map((v) => (
                <option key={v} value={v}>
                  {PM_TASK_VISIBILITY_LABEL[v]}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Project (optional)" htmlFor="pm-new-project">
            <Select id="pm-new-project" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">No project</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          {category !== "CROSS_DEPARTMENT" && (
            <Field label={category === "DEPARTMENT" ? "Team" : "Team (optional)"} htmlFor="pm-new-dept">
              <Select
                id="pm-new-dept"
                required={category === "DEPARTMENT"}
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
              >
                <option value="">{category === "DEPARTMENT" ? "Choose a team…" : "No team"}</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </div>

        {category === "CROSS_DEPARTMENT" && (
          <div>
            <span className="mb-1.5 block text-sm font-medium">Participating teams (choose at least two)</span>
            <div className="flex max-h-32 flex-wrap gap-2 overflow-y-auto rounded-md border border-border p-2.5">
              {departments.length === 0 ? (
                <span className="text-xs text-muted">No teams configured yet.</span>
              ) : (
                departments.map((d) => (
                  <label key={d.id} className="inline-flex items-center gap-1.5 text-sm">
                    <input
                      type="checkbox"
                      checked={departmentIds.includes(d.id)}
                      onChange={() => setDepartmentIds((prev) => toggleId(prev, d.id))}
                      className="h-4 w-4 rounded border-border-strong accent-primary"
                    />
                    <span>{d.name}</span>
                  </label>
                ))
              )}
            </div>
          </div>
        )}

        <div>
          <span className="mb-1.5 block text-sm font-medium">Assignees</span>
          <div className="flex max-h-36 flex-wrap gap-x-4 gap-y-2 overflow-y-auto rounded-md border border-border p-2.5">
            {people.length === 0 ? (
              <span className="text-xs text-muted">No colleagues loaded yet.</span>
            ) : (
              people.map((person) => (
                <label key={person.id} className="inline-flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    checked={assigneeIds.includes(person.id)}
                    onChange={() => setAssigneeIds((prev) => toggleId(prev, person.id))}
                    className="h-4 w-4 rounded border-border-strong accent-primary"
                  />
                  <span>{person.name || person.email}</span>
                </label>
              ))
            )}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Start date (optional)" htmlFor="pm-new-start">
            <Input id="pm-new-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          <Field label="Due date (optional)" htmlFor="pm-new-due">
            <Input id="pm-new-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </Field>
        </div>

        <Field label="Recurrence" htmlFor="pm-new-recurrence">
          <Select
            id="pm-new-recurrence"
            value={recurrenceRule}
            onChange={(e) => setRecurrenceRule(e.target.value as PmRecurrenceRule)}
          >
            {PM_RECURRENCE_RULES.map((rule) => (
              <option key={rule} value={rule}>
                {PM_RECURRENCE_RULE_LABEL[rule]}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Labels (comma-separated, optional)" htmlFor="pm-new-labels">
          <Input
            id="pm-new-labels"
            value={labelsInput}
            onChange={(e) => setLabelsInput(e.target.value)}
            placeholder="finance, q4, urgent"
          />
        </Field>

        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

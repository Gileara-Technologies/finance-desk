import {
  DEFAULT_PM_WORKFLOW_STAGES,
  DEV_PM_WORKFLOW_STAGES,
  PM_TASK_CATEGORY_LABEL,
  PM_TASK_PRIORITY_LABEL,
  PM_TASK_STATUS_LABEL,
  PmTaskPriority,
  PmTaskStatus,
  type PmDepartment,
  type PmPerson,
  type PmTask,
  type PmWorkflowStage,
} from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  GitBranch,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useState, type FormEvent } from "react";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Toolbar } from "@/components/ui/toolbar";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";
import { api } from "../../../lib/api";

const TeamTab = z.enum(["tasks", "members", "workflow"]);
type TeamTab = z.infer<typeof TeamTab>;

export const Route = createFileRoute("/_app/projects/teams/$id")({
  validateSearch: z.object({
    tab: TeamTab.optional(),
  }),
  component: TeamDetailPage,
});

const TABS: { id: TeamTab; label: string }[] = [
  { id: "tasks", label: "Team Tasks" },
  { id: "members", label: "Members" },
  { id: "workflow", label: "Workflow" },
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

function TeamDetailPage() {
  const { id } = Route.useParams();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const qc = useQueryClient();
  const unit = useCurrentUnit();
  const me = useMe().data;
  const unitId = unit?.id ?? "";
  const tab: TeamTab = search.tab ?? "tasks";

  const optionsQuery = useQuery({
    queryKey: ["projects", "options", unitId],
    queryFn: () => api("GET /api/projects/options", { unit: unitId || undefined }),
    staleTime: 60_000,
  });

  const deptQuery = useQuery({
    queryKey: ["projects", "department", id, unitId],
    queryFn: () => api("GET /api/projects/departments/:id", { params: { id }, unit: unitId || undefined }),
  });

  const dept = deptQuery.data;
  const people = optionsQuery.data?.people ?? [];
  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const myPersonId = useMemo(
    () => (me?.email ? people.find((p) => p.email.toLowerCase() === me.email.toLowerCase())?.id ?? "" : ""),
    [me?.email, people],
  );

  const canManageTeam = Boolean(
    optionsQuery.data?.canManage ||
      optionsQuery.data?.canLead ||
      (dept?.headUserId && myPersonId && dept.headUserId === myPersonId),
  );

  const setTab = (next: TeamTab) => {
    void navigate({ search: (s) => ({ ...s, tab: next === "tasks" ? undefined : next }), replace: true });
  };

  const refreshTeam = () => {
    void qc.invalidateQueries({ queryKey: ["projects", "department", id] });
    void qc.invalidateQueries({ queryKey: ["projects", "departments"] });
    void qc.invalidateQueries({ queryKey: ["projects", "options"] });
  };

  if (deptQuery.isLoading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
        <p className="text-sm text-muted">Loading team details…</p>
      </div>
    );
  }

  if (deptQuery.error || !dept) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
        <Link
          to="/projects/teams"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-text"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden /> Back to teams
        </Link>
        <p role="alert" className="mt-4 rounded-lg border border-danger/30 bg-danger-bg px-4 py-3 text-sm text-danger">
          {deptQuery.error ? errText(deptQuery.error) : "Team not found."}
        </p>
      </div>
    );
  }

  const headPerson = dept.headUserId ? peopleById.get(dept.headUserId) : undefined;
  const headName = dept.headName || headPerson?.name || "Unassigned";
  const memberCount = dept.members?.length ?? dept.memberCount ?? dept.memberIds?.length ?? 0;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      {/* Zone 1: Heading */}
      <div>
        <Link
          to="/projects/teams"
          className="inline-flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted hover:text-text"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Teams &amp; departments
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold">{dept.name}</h1>
            <p className="mt-1 text-sm text-muted">
              Head: {headName} · {memberCount} {memberCount === 1 ? "member" : "members"} ·{" "}
              {dept.workflowStatuses.length} workflow stages
            </p>
          </div>
        </div>
      </div>

      {/* Zone 2: Sections */}
      <div className="mt-5">
        <SectionTabs label="Team detail sections" items={TABS} value={tab} onChange={setTab} />
      </div>

      {tab === "tasks" && <TeamTasksTab dept={dept} unitId={dept.entityId || unitId} />}
      {tab === "members" && (
        <TeamMembersTab
          dept={dept}
          people={people}
          peopleById={peopleById}
          canManage={canManageTeam}
          onUpdated={refreshTeam}
        />
      )}
      {tab === "workflow" && (
        <TeamWorkflowTab dept={dept} canManage={canManageTeam} onUpdated={refreshTeam} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab 1: Team Tasks
// ---------------------------------------------------------------------------

function TeamTasksTab({ dept, unitId }: { dept: PmDepartment; unitId: string }) {
  const [q, setQ] = useState("");
  const deferredQ = useDeferredValue(q);
  const [statusFilter, setStatusFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");

  const tasksQuery = useQuery({
    queryKey: ["projects", "tasks", "department", dept.id, unitId],
    queryFn: () =>
      api("GET /api/projects/tasks", {
        unit: unitId || undefined,
        query: { departmentId: dept.id },
      }),
  });

  const stageLabelById = useMemo(
    () => new Map(dept.workflowStatuses.map((s) => [s.id, s.label])),
    [dept.workflowStatuses],
  );

  const tasks = useMemo(() => {
    const raw = tasksQuery.data?.tasks ?? [];
    return raw.filter(
      (t) => t.departmentId === dept.id || (t.participatingDepartmentIds ?? []).includes(dept.id),
    );
  }, [tasksQuery.data?.tasks, dept.id]);

  const filtered = useMemo(() => {
    const needle = deferredQ.trim().toLowerCase();
    return tasks.filter((t) => {
      if (statusFilter && t.status !== statusFilter) return false;
      if (priorityFilter && t.priority !== priorityFilter) return false;
      if (!needle) return true;
      return (
        t.title.toLowerCase().includes(needle) ||
        (t.projectName ?? "").toLowerCase().includes(needle) ||
        t.assignees.some((a) => a.name.toLowerCase().includes(needle))
      );
    });
  }, [tasks, statusFilter, priorityFilter, deferredQ]);

  const today = todayIso();

  return (
    <>
      <Toolbar>
        <div className="cx-wide relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            type="search"
            aria-label="Search team tasks"
            placeholder="Search by task title, project or assignee"
            className="pl-9"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <Field label="Status" htmlFor="tt-status">
          <Select id="tt-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All statuses</option>
            {dept.workflowStatuses.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
            <option value="CLOSED">{PM_TASK_STATUS_LABEL.CLOSED}</option>
          </Select>
        </Field>
        <Field label="Priority" htmlFor="tt-priority">
          <Select id="tt-priority" value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
            <option value="">All priorities</option>
            {PmTaskPriority.options.map((p) => (
              <option key={p} value={p}>
                {PM_TASK_PRIORITY_LABEL[p]}
              </option>
            ))}
          </Select>
        </Field>
      </Toolbar>

      <Card className="mt-4">
        <CardBody className="p-0">
          {tasksQuery.isLoading && <p className="p-5 text-sm text-muted">Loading team tasks…</p>}
          {tasksQuery.error && <p className="p-5 text-sm text-danger">{errText(tasksQuery.error)}</p>}
          {!tasksQuery.isLoading && !tasksQuery.error && (
            <div className="overflow-x-auto">
              <table className="stack-table w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
                    <th className="px-4 py-3 font-medium">Task</th>
                    <th className="px-3 py-3 font-medium">Priority</th>
                    <th className="px-3 py-3 font-medium">Status</th>
                    <th className="px-3 py-3 font-medium">Assignees</th>
                    <th className="px-4 py-3 font-medium">Due date</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((task) => {
                    const isOverdue =
                      Boolean(task.dueDate) &&
                      task.dueDate!.slice(0, 10) < today &&
                      task.status !== "COMPLETED" &&
                      task.status !== "CLOSED";
                    const statusLabel = stageLabelById.get(task.status) ?? PM_TASK_STATUS_LABEL[task.status];
                    return (
                      <tr key={task.id} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                        <td className="px-4 py-3" data-stack-title>
                          <Link
                            to="/projects/tasks/$id"
                            params={{ id: task.id }}
                            className="font-medium text-text hover:text-accent hover:underline"
                          >
                            {task.title}
                          </Link>
                          <span className="mt-0.5 block text-xs text-muted">
                            {PM_TASK_CATEGORY_LABEL[task.category]}
                            {task.projectName ? ` · ${task.projectName}` : ""}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3" data-label="Priority">
                          <Badge tone={priorityTone(task.priority)}>{PM_TASK_PRIORITY_LABEL[task.priority]}</Badge>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3" data-label="Status">
                          <Badge tone={taskStatusTone(task.status)}>{statusLabel}</Badge>
                        </td>
                        <td className="px-3 py-3 text-muted" data-label="Assignees">
                          {task.assignees.length ? task.assignees.map((a) => a.name).join(", ") : "Unassigned"}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs" data-label="Due date">
                          {isOverdue ? (
                            <span className="inline-flex items-center gap-1.5 font-semibold text-danger">
                              {formatDay(task.dueDate)}
                              <Badge tone="danger">Overdue</Badge>
                            </span>
                          ) : (
                            formatDay(task.dueDate)
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {!filtered.length && (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-muted">
                        {q || statusFilter || priorityFilter
                          ? "No team tasks match your filters."
                          : "No tasks are assigned to this team yet."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>
    </>
  );
}

// ---------------------------------------------------------------------------
// Tab 2: Members
// ---------------------------------------------------------------------------

function TeamMembersTab({
  dept,
  people,
  peopleById,
  canManage,
  onUpdated,
}: {
  dept: PmDepartment;
  people: PmPerson[];
  peopleById: Map<string, PmPerson>;
  canManage: boolean;
  onUpdated: () => void;
}) {
  const [q, setQ] = useState("");
  const deferredQ = useDeferredValue(q);
  const [editingTeam, setEditingTeam] = useState(false);
  const [addingMember, setAddingMember] = useState(false);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  const members: PmPerson[] = useMemo(() => {
    if (dept.members?.length) return dept.members;
    const ids = dept.memberIds ?? [];
    return ids
      .map((uid) => peopleById.get(uid))
      .filter((p): p is PmPerson => Boolean(p));
  }, [dept.members, dept.memberIds, peopleById]);

  const headPerson = dept.headUserId ? peopleById.get(dept.headUserId) : undefined;
  const headName = dept.headName || headPerson?.name || "No team head assigned";

  const filtered = useMemo(() => {
    const needle = deferredQ.trim().toLowerCase();
    if (!needle) return members;
    return members.filter(
      (m) =>
        m.name.toLowerCase().includes(needle) ||
        m.email.toLowerCase().includes(needle) ||
        (m.title ?? "").toLowerCase().includes(needle),
    );
  }, [members, deferredQ]);

  const removeMember = useMutation({
    mutationFn: (userId: string) =>
      api("DELETE /api/projects/departments/:id/members/:userId", {
        params: { id: dept.id, userId },
        unit: dept.entityId || undefined,
      }),
    onSuccess: () => {
      setConfirmRemoveId(null);
      toast("Removed member from team.");
      onUpdated();
    },
    onError: (e) => toast(errText(e), "warn"),
  });

  const memberIdSet = useMemo(() => new Set(members.map((m) => m.id)), [members]);
  const availableToAdd = useMemo(() => people.filter((p) => !memberIdSet.has(p.id)), [people, memberIdSet]);

  return (
    <>
      <Toolbar
        actions={
          canManage ? (
            <>
              <Button variant="secondary" size="sm" onClick={() => setEditingTeam(true)}>
                <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit team
              </Button>
              <Button size="sm" onClick={() => setAddingMember(true)} disabled={availableToAdd.length === 0}>
                <UserPlus className="h-4 w-4" aria-hidden /> Add member
              </Button>
            </>
          ) : undefined
        }
      >
        <div className="cx-wide relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            type="search"
            aria-label="Search team members"
            placeholder="Search members by name, title or email"
            className="pl-9"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      </Toolbar>

      {/* Team head summary card */}
      <Card className="mt-4">
        <CardBody className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted">Team head</p>
            <p className="mt-0.5 text-base font-semibold">{headName}</p>
            {headPerson && (
              <p className="text-xs text-muted">
                {headPerson.title ? `${headPerson.title} · ` : ""}
                {headPerson.email}
              </p>
            )}
          </div>
          <Badge tone={dept.headUserId ? "ok" : "neutral"}>
            {dept.headUserId ? "Assigned" : "Unassigned"}
          </Badge>
        </CardBody>
      </Card>

      {/* Members table */}
      <Card className="mt-4">
        <CardBody className="p-0">
          <div className="overflow-x-auto">
            <table className="stack-table w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
                  <th className="px-4 py-3 font-medium">Member</th>
                  <th className="px-3 py-3 font-medium">Title</th>
                  <th className="px-3 py-3 font-medium">Email</th>
                  {canManage && <th className="px-4 py-3 text-right font-medium">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {filtered.map((member) => {
                  const isHead = dept.headUserId === member.id;
                  const confirming = confirmRemoveId === member.id;
                  return (
                    <tr key={member.id} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                      <td className="px-4 py-3" data-stack-title>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{member.name}</span>
                          {isHead && <Badge tone="ok">Team head</Badge>}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-muted" data-label="Title">
                        {member.title || "—"}
                      </td>
                      <td className="px-3 py-3 text-muted" data-label="Email">
                        {member.email}
                      </td>
                      {canManage && (
                        <td className="px-4 py-3 text-right" data-actions>
                          {confirming ? (
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => setConfirmRemoveId(null)}
                                disabled={removeMember.isPending}
                              >
                                Cancel
                              </Button>
                              <Button
                                size="sm"
                                variant="danger"
                                onClick={() => removeMember.mutate(member.id)}
                                disabled={removeMember.isPending}
                              >
                                {removeMember.isPending ? "Removing…" : "Confirm remove"}
                              </Button>
                            </div>
                          ) : (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setConfirmRemoveId(member.id)}
                              className="text-danger hover:bg-danger-bg hover:text-danger"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden /> Remove
                            </Button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
                {!filtered.length && (
                  <tr>
                    <td colSpan={canManage ? 4 : 3} className="px-4 py-8 text-center text-muted">
                      {q
                        ? "No team members match your search."
                        : "No members in this team yet. Add team members to assign department tasks."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardBody>
      </Card>

      {editingTeam && (
        <EditTeamDialog
          dept={dept}
          people={people}
          initialMemberIds={members.map((m) => m.id)}
          onClose={() => setEditingTeam(false)}
          onSaved={() => {
            setEditingTeam(false);
            onUpdated();
          }}
        />
      )}

      {addingMember && (
        <AddMemberDialog
          dept={dept}
          availablePeople={availableToAdd}
          onClose={() => setAddingMember(false)}
          onAdded={() => {
            setAddingMember(false);
            onUpdated();
          }}
        />
      )}
    </>
  );
}

function EditTeamDialog({
  dept,
  people,
  initialMemberIds,
  onClose,
  onSaved,
}: {
  dept: PmDepartment;
  people: PmPerson[];
  initialMemberIds: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(dept.name);
  const [headUserId, setHeadUserId] = useState(dept.headUserId ?? "");
  const [memberIds, setMemberIds] = useState<string[]>(initialMemberIds);
  const [memberSearch, setMemberSearch] = useState("");
  const [formError, setFormError] = useState("");

  const visiblePeople = useMemo(() => {
    const needle = memberSearch.trim().toLowerCase();
    if (!needle) return people;
    return people.filter(
      (p) =>
        p.name.toLowerCase().includes(needle) ||
        p.email.toLowerCase().includes(needle) ||
        (p.title ?? "").toLowerCase().includes(needle),
    );
  }, [people, memberSearch]);

  const toggleMember = (id: string) => {
    setMemberIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const save = useMutation({
    mutationFn: () =>
      api("PUT /api/projects/departments/:id", {
        params: { id: dept.id },
        unit: dept.entityId || undefined,
        body: {
          name: name.trim(),
          headUserId: headUserId || null,
          memberIds,
        },
      }),
    onSuccess: (updated) => {
      toast(`Updated ${updated.name}.`);
      onSaved();
    },
    onError: (e) => {
      const msg = errText(e);
      setFormError(msg);
      toast(msg, "warn");
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setFormError("");
    if (!name.trim()) return setFormError("Enter the team name.");
    if (!save.isPending) save.mutate();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Edit team · ${dept.name}`}
      description="Rename the team, change the team head, or update the member roster."
    >
      <form onSubmit={submit} className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Team name *" htmlFor="ed-team-name">
            <Input
              id="ed-team-name"
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="Team head" htmlFor="ed-team-head">
            <Select id="ed-team-head" value={headUserId} onChange={(e) => setHeadUserId(e.target.value)}>
              <option value="">No head assigned</option>
              {people.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                  {person.title ? ` · ${person.title}` : ""}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <div className="grid gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="ed-member-search" className="text-sm font-medium">
              Team members ({memberIds.length} selected)
            </label>
            {memberIds.length > 0 && (
              <button
                type="button"
                className="text-xs font-medium text-muted hover:text-text"
                onClick={() => setMemberIds([])}
              >
                Clear all
              </button>
            )}
          </div>
          <Input
            id="ed-member-search"
            type="search"
            placeholder="Filter people by name or email"
            value={memberSearch}
            onChange={(e) => setMemberSearch(e.target.value)}
          />
          <div className="max-h-48 overflow-y-auto rounded-md border border-border bg-surface-2/30 p-2">
            {visiblePeople.length === 0 ? (
              <p className="px-2 py-3 text-center text-xs text-muted">No matching people found.</p>
            ) : (
              <div className="grid gap-1 sm:grid-cols-2">
                {visiblePeople.map((person) => (
                  <label
                    key={person.id}
                    className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-surface-2"
                  >
                    <input
                      type="checkbox"
                      className="mt-1 shrink-0"
                      checked={memberIds.includes(person.id)}
                      onChange={() => toggleMember(person.id)}
                    />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{person.name}</span>
                      <span className="block truncate text-xs text-muted">{person.title || person.email}</span>
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>

        {formError && (
          <p role="alert" className="text-sm text-danger">
            {formError}
          </p>
        )}

        <div className="cx-actions flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            <Users className="h-4 w-4" aria-hidden />
            {save.isPending ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function AddMemberDialog({
  dept,
  availablePeople,
  onClose,
  onAdded,
}: {
  dept: PmDepartment;
  availablePeople: PmPerson[];
  onClose: () => void;
  onAdded: () => void;
}) {
  const [userId, setUserId] = useState(availablePeople[0]?.id ?? "");
  const [formError, setFormError] = useState("");

  const add = useMutation({
    mutationFn: () =>
      api("POST /api/projects/departments/:id/members", {
        params: { id: dept.id },
        unit: dept.entityId || undefined,
        body: { userId },
      }),
    onSuccess: () => {
      toast("Added member to team.");
      onAdded();
    },
    onError: (e) => {
      const msg = errText(e);
      setFormError(msg);
      toast(msg, "warn");
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setFormError("");
    if (!userId) return setFormError("Choose a person to add to this team.");
    if (!add.isPending) add.mutate();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Add team member"
      description={`Add a colleague to ${dept.name}.`}
    >
      <form onSubmit={submit} className="grid gap-4">
        <Field label="Person *" htmlFor="add-member-select">
          <Select id="add-member-select" value={userId} onChange={(e) => setUserId(e.target.value)}>
            {availablePeople.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
                {person.title ? ` · ${person.title}` : ""} ({person.email})
              </option>
            ))}
          </Select>
        </Field>

        {formError && (
          <p role="alert" className="text-sm text-danger">
            {formError}
          </p>
        )}

        <div className="cx-actions flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={add.isPending || !userId}>
            <UserPlus className="h-4 w-4" aria-hidden />
            {add.isPending ? "Adding…" : "Add member"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Tab 3: Workflow Editor
// ---------------------------------------------------------------------------

function TeamWorkflowTab({
  dept,
  canManage,
  onUpdated,
}: {
  dept: PmDepartment;
  canManage: boolean;
  onUpdated: () => void;
}) {
  const [stages, setStages] = useState<PmWorkflowStage[]>(() =>
    dept.workflowStatuses.map((s) => ({ ...s })),
  );
  const [formError, setFormError] = useState("");

  useEffect(() => {
    setStages(dept.workflowStatuses.map((s) => ({ ...s })));
  }, [dept.workflowStatuses]);

  const isDirty = useMemo(() => {
    if (stages.length !== dept.workflowStatuses.length) return true;
    return stages.some(
      (s, i) => s.id !== dept.workflowStatuses[i]?.id || s.label.trim() !== dept.workflowStatuses[i]?.label,
    );
  }, [stages, dept.workflowStatuses]);

  const activeIds = useMemo(() => new Set(stages.map((s) => s.id)), [stages]);
  const inactiveStatuses = useMemo(
    () => PmTaskStatus.options.filter((st) => !activeIds.has(st)),
    [activeIds],
  );

  const moveStage = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= stages.length) return;
    setStages((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
    setFormError("");
  };

  const renameStage = (index: number, label: string) => {
    setStages((prev) => prev.map((s, i) => (i === index ? { ...s, label } : s)));
    setFormError("");
  };

  const removeStage = (index: number) => {
    if (stages.length <= 2) {
      setFormError("Keep at least two workflow stages.");
      return;
    }
    setStages((prev) => prev.filter((_, i) => i !== index));
    setFormError("");
  };

  const addStage = (statusId: PmTaskStatus) => {
    if (stages.length >= 12) {
      setFormError("A workflow can have at most 12 stages.");
      return;
    }
    setStages((prev) => [...prev, { id: statusId, label: PM_TASK_STATUS_LABEL[statusId] }]);
    setFormError("");
  };

  const applyPreset = (preset: PmWorkflowStage[]) => {
    setStages(preset.map((s) => ({ ...s })));
    setFormError("");
  };

  const save = useMutation({
    mutationFn: () => {
      const cleaned = stages.map((s) => ({ id: s.id, label: s.label.trim() }));
      return api("PUT /api/projects/departments/:id/workflow", {
        params: { id: dept.id },
        unit: dept.entityId || undefined,
        body: { workflowStatuses: cleaned },
      });
    },
    onSuccess: () => {
      toast("Saved team workflow stages.");
      onUpdated();
    },
    onError: (e) => {
      const msg = errText(e);
      setFormError(msg);
      toast(msg, "warn");
    },
  });

  const handleSave = () => {
    setFormError("");
    if (stages.length < 2) return setFormError("Add at least two workflow stages before saving.");
    if (stages.some((s) => !s.label.trim())) return setFormError("Give every active stage a non-empty label.");
    if (!save.isPending) save.mutate();
  };

  return (
    <div className="mt-4 grid gap-4">
      {/* Live visual flow preview */}
      <Card>
        <CardHeader>
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2">
              <GitBranch className="h-4 w-4 text-muted" aria-hidden />
              Workflow preview ({stages.length} stages)
            </CardTitle>
            <p className="mt-0.5 text-xs text-muted">
              Tasks owned by {dept.name} move through these columns on the Kanban board and task detail view.
            </p>
          </div>
          {canManage && (
            <div className="cx-actions flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => applyPreset(DEFAULT_PM_WORKFLOW_STAGES)}
              >
                Standard preset
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => applyPreset(DEV_PM_WORKFLOW_STAGES)}
              >
                Development preset
              </Button>
              {isDirty && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setStages(dept.workflowStatuses.map((s) => ({ ...s })));
                    setFormError("");
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Reset
                </Button>
              )}
              <Button size="sm" onClick={handleSave} disabled={!isDirty || save.isPending}>
                <Save className="h-4 w-4" aria-hidden />
                {save.isPending ? "Saving…" : "Save workflow"}
              </Button>
            </div>
          )}
        </CardHeader>
        <CardBody>
          <div className="flex flex-wrap items-center gap-2">
            {stages.map((stage, idx) => (
              <div key={stage.id} className="inline-flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-2/60 px-2.5 py-1 text-xs font-medium">
                  <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-surface text-[11px] font-semibold tabular-nums text-muted">
                    {idx + 1}
                  </span>
                  <span>{stage.label.trim() || PM_TASK_STATUS_LABEL[stage.id]}</span>
                </span>
                {idx < stages.length - 1 && (
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
                )}
              </div>
            ))}
          </div>
        </CardBody>
      </Card>

      {formError && (
        <p role="alert" className="rounded-lg border border-danger/30 bg-danger-bg px-4 py-3 text-sm text-danger">
          {formError}
        </p>
      )}

      {/* Active stages editor */}
      <Card>
        <CardHeader>
          <CardTitle>Active stages</CardTitle>
          <span className="text-xs text-muted">
            {canManage ? "Reorder, rename, or remove stages (minimum 2)." : "Read-only view"}
          </span>
        </CardHeader>
        <CardBody className="p-0">
          <div className="divide-y divide-border">
            {stages.map((stage, idx) => (
              <div
                key={stage.id}
                className="flex flex-wrap items-center gap-3 px-4 py-3 sm:flex-nowrap"
              >
                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-2 text-xs font-semibold tabular-nums text-muted">
                  {idx + 1}
                </span>

                <div className="min-w-0 flex-1">
                  {canManage ? (
                    <Input
                      aria-label={`Label for ${stage.id}`}
                      maxLength={60}
                      value={stage.label}
                      onChange={(e) => renameStage(idx, e.target.value)}
                    />
                  ) : (
                    <span className="font-medium">{stage.label}</span>
                  )}
                </div>

                <Badge className="shrink-0 font-mono text-[11px]">{stage.id}</Badge>

                {canManage && (
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      size="icon"
                      variant="secondary"
                      aria-label={`Move ${stage.label} up`}
                      disabled={idx === 0}
                      onClick={() => moveStage(idx, -1)}
                    >
                      <ArrowUp className="h-4 w-4" aria-hidden />
                    </Button>
                    <Button
                      size="icon"
                      variant="secondary"
                      aria-label={`Move ${stage.label} down`}
                      disabled={idx === stages.length - 1}
                      onClick={() => moveStage(idx, 1)}
                    >
                      <ArrowDown className="h-4 w-4" aria-hidden />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Remove ${stage.label}`}
                      disabled={stages.length <= 2}
                      onClick={() => removeStage(idx)}
                      className="text-danger hover:bg-danger-bg hover:text-danger"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </CardBody>
      </Card>

      {/* Inactive / Available stages */}
      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle>Available stages</CardTitle>
            <span className="text-xs text-muted">Add any built-in status to this team&apos;s workflow.</span>
          </CardHeader>
          <CardBody>
            {inactiveStatuses.length === 0 ? (
              <p className="flex items-center gap-1.5 text-sm text-muted">
                <Check className="h-4 w-4 text-success" aria-hidden /> All built-in task statuses are active in this workflow.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {inactiveStatuses.map((statusId) => (
                  <Button
                    key={statusId}
                    variant="secondary"
                    size="sm"
                    onClick={() => addStage(statusId)}
                    disabled={stages.length >= 12}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden />
                    {PM_TASK_STATUS_LABEL[statusId]}
                    <span className="font-mono text-[11px] text-muted">({statusId})</span>
                  </Button>
                ))}
              </div>
            )}
          </CardBody>
        </Card>
      )}
    </div>
  );
}

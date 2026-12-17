import { useCreateIntent } from "@/lib/intent";
import {
  PM_PROJECT_STATUS_LABEL,
  PmProjectStatus,
  type PmPerson,
  type PmProject,
} from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Calendar, FolderKanban, Pencil, Plus, Search, Users } from "lucide-react";
import { useDeferredValue, useMemo, useState, type FormEvent } from "react";
import { z } from "zod";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import {
  EmptyState,
  FilterBar,
  InspectorRow,
  MetricTile,
  PageBody,
  PageHeader,
  PageShell,
  StatStrip,
} from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { TableSkeleton } from "@/components/ui/skeleton";
import { StepModal, type StepModalStep } from "@/components/ui/step-modal";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";
import { api } from "../../../lib/api";

const ProjectTab = z.enum(["active", "planning", "on_hold", "closed", "all"]);
type ProjectTab = z.infer<typeof ProjectTab>;

export const Route = createFileRoute("/_app/projects/projects")({
  validateSearch: z.object({
    tab: ProjectTab.optional(),
  }),
  component: ProjectsListPage,
});

const TABS: { id: ProjectTab; label: string }[] = [
  { id: "active", label: "Active" },
  { id: "planning", label: "Planning" },
  { id: "on_hold", label: "On Hold" },
  { id: "closed", label: "Completed & Archived" },
  { id: "all", label: "All" },
];

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function formatDay(iso?: string | null) {
  if (!iso) return "–";
  const day = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return iso;
  return new Date(`${day}T00:00:00`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function statusTone(status: PmProjectStatus): "ok" | "warn" | "danger" | "neutral" {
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

function matchesTab(status: PmProjectStatus, tab: ProjectTab): boolean {
  if (tab === "all") return true;
  if (tab === "active") return status === "ACTIVE";
  if (tab === "planning") return status === "PLANNING";
  if (tab === "on_hold") return status === "ON_HOLD";
  return status === "COMPLETED" || status === "ARCHIVED";
}

function ProjectsListPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const qc = useQueryClient();
  const unit = useCurrentUnit();
  const me = useMe().data;
  const unitId = unit?.id ?? "";
  const tab: ProjectTab = search.tab ?? "active";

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
  const people = options?.people ?? [];
  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const myPersonId = useMemo(
    () => (me?.email ? people.find((p) => p.email.toLowerCase() === me.email.toLowerCase())?.id ?? "" : ""),
    [me?.email, people],
  );
  const canCreate = Boolean(options?.canManage || options?.canLead);

  const projectsQuery = useQuery({
    queryKey: ["projects", "projects", entityId],
    queryFn: () => api("GET /api/projects/projects", { unit: entityId || undefined }),
    enabled: Boolean(entityId) || !optionsQuery.isLoading,
  });

  const [q, setQ] = useState("");
  const deferredQ = useDeferredValue(q);
  const [managerFilter, setManagerFilter] = useState("");
  const [editing, setEditing] = useState<PmProject | "new" | null>(null);
  useCreateIntent("/projects/projects", true, () => setEditing("new"));

  const projects = projectsQuery.data?.projects ?? [];

  const tabCounts = useMemo(() => {
    const counts: Record<ProjectTab, number> = {
      active: 0,
      planning: 0,
      on_hold: 0,
      closed: 0,
      all: projects.length,
    };
    for (const p of projects) {
      if (p.status === "ACTIVE") counts.active++;
      else if (p.status === "PLANNING") counts.planning++;
      else if (p.status === "ON_HOLD") counts.on_hold++;
      else counts.closed++;
    }
    return counts;
  }, [projects]);

  const filtered = useMemo(() => {
    const needle = deferredQ.trim().toLowerCase();
    return projects.filter((p) => {
      if (!matchesTab(p.status, tab)) return false;
      if (managerFilter && p.managerUserId !== managerFilter) return false;
      if (!needle) return true;
      const mgrName = p.managerName || peopleById.get(p.managerUserId)?.name || "";
      return (
        p.name.toLowerCase().includes(needle) ||
        p.description.toLowerCase().includes(needle) ||
        mgrName.toLowerCase().includes(needle)
      );
    });
  }, [projects, tab, managerFilter, deferredQ, peopleById]);

  const setTab = (next: ProjectTab) => {
    void navigate({ search: (s) => ({ ...s, tab: next === "active" ? undefined : next }), replace: true });
  };

  const today = todayIso();

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: ["projects", "projects"] });
    void qc.invalidateQueries({ queryKey: ["projects", "options"] });
    void qc.invalidateQueries({ queryKey: ["projects", "dashboard"] });
  };

  const columns = useMemo<DataGridColumn<PmProject>[]>(
    () => [
      {
        key: "name",
        header: "Project",
        stickyLeft: true,
        hideable: false,
        sortable: true,
        sortValue: (p) => p.name,
        minWidth: 240,
        render: (project) => (
          <div className="min-w-0">
            <Link
              to="/projects/roadmap"
              search={{ projectId: project.id }}
              className="font-medium text-text hover:text-accent hover:underline"
              onClick={(e) => e.stopPropagation()}
            >
              {project.name}
            </Link>
            {project.description && (
              <span className="mt-0.5 block line-clamp-1 max-w-md text-xs text-muted">
                {project.description}
              </span>
            )}
          </div>
        ),
      },
      {
        key: "manager",
        header: "Manager",
        sortable: true,
        sortValue: (p) => p.managerName || peopleById.get(p.managerUserId)?.name || "",
        width: 170,
        minWidth: 130,
        render: (project) => project.managerName || peopleById.get(project.managerUserId)?.name || "–",
      },
      {
        key: "status",
        header: "Status",
        sortable: true,
        sortValue: (p) => p.status,
        width: 130,
        minWidth: 110,
        render: (project) => (
          <Badge tone={statusTone(project.status)}>{PM_PROJECT_STATUS_LABEL[project.status]}</Badge>
        ),
      },
      {
        key: "members",
        header: "Members",
        align: "right",
        sortable: true,
        sortValue: (p) => p.members?.length ?? p.memberIds?.length ?? 0,
        width: 100,
        minWidth: 85,
        render: (project) => {
          const memberCount = project.members?.length ?? project.memberIds?.length ?? 0;
          return (
            <span className="inline-flex items-center gap-1 tabular-nums text-muted">
              <Users className="h-3.5 w-3.5" aria-hidden />
              {memberCount}
            </span>
          );
        },
      },
      {
        key: "progress",
        header: "Task progress",
        sortable: true,
        sortValue: (p) => {
          const total = p.taskCount ?? 0;
          const done = p.completedTaskCount ?? 0;
          return total > 0 ? Math.round((done / total) * 100) : -1;
        },
        width: 170,
        minWidth: 140,
        render: (project) => {
          const totalTasks = project.taskCount ?? 0;
          const doneTasks = project.completedTaskCount ?? 0;
          const pct = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0;
          if (totalTasks === 0) return <span className="text-xs text-muted">No tasks yet</span>;
          return (
            <div className="min-w-28 max-w-44">
              <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                <span className="font-medium">{pct}%</span>
                <span className="text-muted">
                  {doneTasks}/{totalTasks}
                </span>
              </div>
              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
                <div
                  className="h-full rounded-full bg-accent transition-all"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        },
      },
      {
        key: "dates",
        header: "Dates",
        sortable: true,
        sortValue: (p) => p.dueDate?.slice(0, 10) ?? "9999-99-99",
        width: 210,
        minWidth: 180,
        render: (project) => {
          const isOverdue =
            Boolean(project.dueDate) &&
            project.dueDate! < today &&
            project.status !== "COMPLETED" &&
            project.status !== "ARCHIVED";
          return (
            <div className="whitespace-nowrap text-xs">
              <div className="flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
                <span>
                  {formatDay(project.startDate)} –{" "}
                  <span className={isOverdue ? "font-semibold text-danger" : ""}>
                    {formatDay(project.dueDate)}
                  </span>
                </span>
              </div>
              {isOverdue && <span className="mt-0.5 block font-medium text-danger">Past due date</span>}
            </div>
          );
        },
      },
      {
        key: "actions",
        header: "Actions",
        align: "right",
        hideable: false,
        width: 96,
        minWidth: 80,
        render: (project) => {
          const canEditRow = canCreate || (myPersonId !== "" && project.managerUserId === myPersonId);
          if (!canEditRow) return null;
          return (
            <Button
              size="sm"
              variant="secondary"
              onClick={(e) => {
                e.stopPropagation();
                setEditing(project);
              }}
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit
            </Button>
          );
        },
      },
    ],
    [peopleById, today, canCreate, myPersonId],
  );

  return (
    <PageShell>
      <PageHeader
        icon={<FolderKanban />}
        title="Projects"
        actions={
          canCreate ? (
            <Button size="sm" onClick={() => setEditing("new")}>
              <Plus className="h-4 w-4" aria-hidden /> New project
            </Button>
          ) : undefined
        }
        tabs={
          <SectionTabs
            label="Project status sections"
            items={TABS.map((t) => ({
              id: t.id,
              label: (
                <>
                  {t.label}
                  <span className="rounded-full bg-surface-2 px-1.5 py-0.5 text-xs tabular-nums text-muted">
                    {tabCounts[t.id]}
                  </span>
                </>
              ),
            }))}
            value={tab}
            onChange={setTab}
          />
        }
      />

      <PageBody flush>
        <StatStrip cols={4} aria-label="Projects summary">
          <MetricTile label="Active" value={tabCounts.active} tone="accent" onClick={() => setTab("active")} />
          <MetricTile label="Planning" value={tabCounts.planning} onClick={() => setTab("planning")} />
          <MetricTile
            label="On hold"
            value={tabCounts.on_hold}
            tone={tabCounts.on_hold > 0 ? "warn" : "default"}
            onClick={() => setTab("on_hold")}
          />
          <MetricTile label="Completed & Archived" value={tabCounts.closed} tone="ok" onClick={() => setTab("closed")} />
        </StatStrip>

        {optionsQuery.error && (
          <div className="border-b border-danger/30 bg-danger-bg px-4 py-3">
            <p role="alert" className="text-sm text-danger">
              {errText(optionsQuery.error)}
            </p>
          </div>
        )}

        <FilterBar>
          <Field label="Search" htmlFor="proj-search" className="cx-wide min-w-[220px] flex-1">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
                aria-hidden
              />
              <Input
                id="proj-search"
                type="search"
                aria-label="Search projects"
                placeholder="Search by project name, description or manager"
                className="h-8 pl-8"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
          </Field>
          {companies.length > 1 && (
            <Field label="Company" htmlFor="proj-company" className="min-w-[170px]">
              <Select
                id="proj-company"
                className="h-8"
                value={entityId}
                onChange={(e) => setSelectedEntityId(e.target.value)}
              >
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Manager" htmlFor="proj-manager" className="min-w-[170px]">
            <Select
              id="proj-manager"
              className="h-8"
              value={managerFilter}
              onChange={(e) => setManagerFilter(e.target.value)}
            >
              <option value="">All managers</option>
              {people.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </Select>
          </Field>
        </FilterBar>

        {projectsQuery.error && (
          <div className="border-b border-danger/30 bg-danger-bg px-4 py-3">
            <p role="alert" className="text-sm text-danger">
              {errText(projectsQuery.error)}
            </p>
          </div>
        )}

        {projectsQuery.isLoading ? (
          <div className="py-4">
            <TableSkeleton rows={6} />
          </div>
        ) : (
          <DataGrid
            flush
            id="projects-list"
            columns={columns}
            rows={filtered}
            rowKey={(p) => p.id}
            toolbarLeft={
              <span className="text-xs font-medium tabular-nums text-muted">
                {filtered.length.toLocaleString("en-GB")} {filtered.length === 1 ? "project" : "projects"}
              </span>
            }
            empty={
              <EmptyState
                icon={<FolderKanban className="h-5 w-5" />}
                title={
                  q || managerFilter
                    ? "No projects match your filters"
                    : tab === "all"
                      ? "No projects yet"
                      : `No ${TABS.find((t) => t.id === tab)?.label.toLowerCase()} projects right now`
                }
                description={
                  q || managerFilter
                    ? "Try clearing your search or manager filter."
                    : "Create your first project to organise tasks and timelines."
                }
                action={
                  !q && !managerFilter && canCreate ? (
                    <Button size="sm" onClick={() => setEditing("new")}>
                      <Plus className="h-4 w-4" aria-hidden /> New project
                    </Button>
                  ) : undefined
                }
              />
            }
          />
        )}
      </PageBody>

      {editing === "new" && (
        <NewProjectStepModal
          entityId={entityId}
          people={people}
          defaultManagerId={myPersonId || people[0]?.id || ""}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            invalidateAll();
          }}
        />
      )}

      {editing && editing !== "new" && (
        <EditProjectDialog
          project={editing}
          entityId={entityId}
          people={people}
          defaultManagerId={myPersonId || people[0]?.id || ""}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            invalidateAll();
          }}
        />
      )}
    </PageShell>
  );
}

function NewProjectStepModal({
  entityId,
  people,
  defaultManagerId,
  onClose,
  onSaved,
}: {
  entityId: string;
  people: PmPerson[];
  defaultManagerId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [managerUserId, setManagerUserId] = useState(defaultManagerId);
  const [status, setStatus] = useState<PmProjectStatus>("ACTIVE");
  const [startDate, setStartDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [memberSearch, setMemberSearch] = useState("");
  const [apiError, setApiError] = useState("");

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

  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  const toggleMember = (id: string) => {
    setMemberIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const create = useMutation({
    mutationFn: () =>
      api("POST /api/projects/projects", {
        unit: entityId || undefined,
        body: {
          entityId,
          name: name.trim(),
          description: description.trim(),
          managerUserId: managerUserId || undefined,
          status,
          startDate: startDate || null,
          dueDate: dueDate || null,
          memberIds,
        },
      }),
    onSuccess: (saved) => {
      toast(`Created project ${saved.name}.`);
      onSaved();
    },
    onError: (e) => {
      const msg = errText(e);
      setApiError(msg);
      toast(msg, "warn");
    },
  });

  const managerName = managerUserId ? peopleById.get(managerUserId)?.name ?? "Default (you)" : "Default (you)";
  const selectedMembers = memberIds.map((id) => peopleById.get(id)?.name ?? id);

  const steps: StepModalStep[] = [
    {
      id: "team",
      title: "Project & Team",
      subtitle: "Name the project, assign the project manager, and pick contributing team members.",
      validate: () => {
        if (!name.trim()) return "Enter the project name.";
        if (!entityId) return "Choose a company before creating a project.";
        return null;
      },
      content: (
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Project name *" htmlFor="new-proj-name" className="sm:col-span-2">
              <Input
                id="new-proj-name"
                required
                maxLength={160}
                placeholder="e.g. Q3 ERP Rollout"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field label="Project manager" htmlFor="new-proj-mgr" className="sm:col-span-2">
              <Select id="new-proj-mgr" value={managerUserId} onChange={(e) => setManagerUserId(e.target.value)}>
                <option value="">Default (you)</option>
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
              <label htmlFor="new-proj-member-search" className="text-sm font-medium">
                Project members ({memberIds.length} selected)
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
              id="new-proj-member-search"
              type="search"
              placeholder="Filter people by name or email"
              value={memberSearch}
              onChange={(e) => setMemberSearch(e.target.value)}
            />
            <div className="max-h-44 overflow-y-auto rounded-md border border-border bg-surface-2/30 p-2">
              {visiblePeople.length === 0 ? (
                <p className="px-2 py-3 text-center text-xs text-muted">No matching people found.</p>
              ) : (
                <div className="grid gap-1 sm:grid-cols-2">
                  {visiblePeople.map((person) => {
                    const checked = memberIds.includes(person.id);
                    return (
                      <label
                        key={person.id}
                        className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-surface-2"
                      >
                        <input
                          type="checkbox"
                          className="mt-1 shrink-0"
                          checked={checked}
                          onChange={() => toggleMember(person.id)}
                        />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{person.name}</span>
                          <span className="block truncate text-xs text-muted">{person.title || person.email}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      ),
    },
    {
      id: "schedule",
      title: "Schedule & Scope",
      subtitle: "Set the lifecycle status, target start and due dates, and scope description.",
      validate: () => {
        if (startDate && dueDate && dueDate < startDate) {
          return "Choose a due date on or after the start date.";
        }
        return null;
      },
      content: (
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Status" htmlFor="new-proj-status" className="sm:col-span-2">
              <Select
                id="new-proj-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as PmProjectStatus)}
              >
                {PmProjectStatus.options.map((st) => (
                  <option key={st} value={st}>
                    {PM_PROJECT_STATUS_LABEL[st]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Start date" htmlFor="new-proj-start">
              <Input id="new-proj-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </Field>
            <Field label="Due date" htmlFor="new-proj-due">
              <Input id="new-proj-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </Field>
            <Field label="Description & scope" htmlFor="new-proj-desc" className="sm:col-span-2">
              <Textarea
                id="new-proj-desc"
                rows={4}
                maxLength={4000}
                placeholder="Scope, goals, and key deliverables"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </Field>
          </div>
        </div>
      ),
    },
    {
      id: "review",
      title: "Review & Create",
      subtitle: "Confirm the project configuration before creating it.",
      content: (
        <div className="grid gap-4">
          <div className="rounded-lg border border-border bg-surface-2/40 px-4 py-1">
            <InspectorRow label="Project name" value={name.trim() || "–"} />
            <InspectorRow label="Project manager" value={managerName} />
            <InspectorRow
              label="Status"
              value={<Badge tone={statusTone(status)}>{PM_PROJECT_STATUS_LABEL[status]}</Badge>}
            />
            <InspectorRow label="Start date" value={formatDay(startDate)} />
            <InspectorRow label="Due date" value={formatDay(dueDate)} />
            <InspectorRow
              label="Members"
              value={
                selectedMembers.length === 0
                  ? "None selected"
                  : selectedMembers.length <= 4
                    ? selectedMembers.join(", ")
                    : `${selectedMembers.slice(0, 4).join(", ")} +${selectedMembers.length - 4} more`
              }
            />
          </div>

          {description.trim() && (
            <div>
              <span className="mb-1.5 block text-[11px] font-semibold text-muted">
                Description
              </span>
              <p className="whitespace-pre-wrap rounded-lg border border-border bg-surface-2/25 px-3.5 py-2.5 text-xs leading-relaxed text-text">
                {description.trim()}
              </p>
            </div>
          )}

          {apiError && (
            <p role="alert" className="text-sm text-danger">
              {apiError}
            </p>
          )}
        </div>
      ),
    },
  ];

  return (
    <StepModal
      open
      onOpenChange={(o) => !o && onClose()}
      title="New project"
      description="Create a project with an owner, team members, and target schedule."
      size="lg"
      steps={steps}
      finishLabel="Create project"
      loading={create.isPending}
      onFinish={async () => {
        setApiError("");
        await create.mutateAsync();
      }}
    />
  );
}

function EditProjectDialog({
  project,
  entityId,
  people,
  defaultManagerId,
  onClose,
  onSaved,
}: {
  project: PmProject;
  entityId: string;
  people: PmPerson[];
  defaultManagerId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description);
  const [managerUserId, setManagerUserId] = useState(project.managerUserId ?? defaultManagerId);
  const [status, setStatus] = useState<PmProjectStatus>(project.status);
  const [startDate, setStartDate] = useState(project.startDate?.slice(0, 10) ?? "");
  const [dueDate, setDueDate] = useState(project.dueDate?.slice(0, 10) ?? "");
  const [memberIds, setMemberIds] = useState<string[]>(() => {
    if (project.memberIds?.length) return project.memberIds;
    if (project.members?.length) return project.members.map((m) => m.id);
    return [];
  });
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
      api("PUT /api/projects/projects/:id", {
        params: { id: project.id },
        unit: project.entityId || entityId || undefined,
        body: {
          name: name.trim(),
          description: description.trim(),
          managerUserId: managerUserId || undefined,
          status,
          startDate: startDate || null,
          dueDate: dueDate || null,
          memberIds,
        },
      }),
    onSuccess: (saved) => {
      toast(`Updated ${saved.name}.`);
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
    if (!name.trim()) return setFormError("Enter the project name.");
    if (startDate && dueDate && dueDate < startDate) {
      return setFormError("Choose a due date on or after the start date.");
    }
    if (!save.isPending) save.mutate();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={`Edit project · ${project.name}`}
      description="Update the project owner, schedule dates, status, and contributing team members."
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="edit-project-form" disabled={save.isPending}>
            <FolderKanban className="h-4 w-4" aria-hidden />
            {save.isPending ? "Saving…" : "Save changes"}
          </Button>
        </>
      }
    >
      <form id="edit-project-form" onSubmit={submit} className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Project name *" htmlFor="proj-name" className="sm:col-span-2">
            <Input
              id="proj-name"
              required
              maxLength={160}
              placeholder="e.g. Q3 ERP Rollout"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="Description" htmlFor="proj-desc" className="sm:col-span-2">
            <Textarea
              id="proj-desc"
              rows={3}
              maxLength={4000}
              placeholder="Scope, goals, and key deliverables"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
          <Field label="Project manager" htmlFor="proj-mgr">
            <Select id="proj-mgr" value={managerUserId} onChange={(e) => setManagerUserId(e.target.value)}>
              <option value="">Default (you)</option>
              {people.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                  {person.title ? ` · ${person.title}` : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Status" htmlFor="proj-status">
            <Select
              id="proj-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as PmProjectStatus)}
            >
              {PmProjectStatus.options.map((st) => (
                <option key={st} value={st}>
                  {PM_PROJECT_STATUS_LABEL[st]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Start date" htmlFor="proj-start">
            <Input id="proj-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          <Field label="Due date" htmlFor="proj-due">
            <Input id="proj-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </Field>
        </div>

        <div className="grid gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="proj-member-search" className="text-sm font-medium">
              Project members ({memberIds.length} selected)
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
            id="proj-member-search"
            type="search"
            placeholder="Filter people by name or email"
            value={memberSearch}
            onChange={(e) => setMemberSearch(e.target.value)}
          />
          <div className="max-h-44 overflow-y-auto rounded-md border border-border bg-surface-2/30 p-2">
            {visiblePeople.length === 0 ? (
              <p className="px-2 py-3 text-center text-xs text-muted">No matching people found.</p>
            ) : (
              <div className="grid gap-1 sm:grid-cols-2">
                {visiblePeople.map((person) => {
                  const checked = memberIds.includes(person.id);
                  return (
                    <label
                      key={person.id}
                      className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-surface-2"
                    >
                      <input
                        type="checkbox"
                        className="mt-1 shrink-0"
                        checked={checked}
                        onChange={() => toggleMember(person.id)}
                      />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{person.name}</span>
                        <span className="block truncate text-xs text-muted">{person.title || person.email}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {formError && (
          <p role="alert" className="text-sm text-danger">
            {formError}
          </p>
        )}
      </form>
    </Dialog>
  );
}

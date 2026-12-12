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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Toolbar } from "@/components/ui/toolbar";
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
  if (!iso) return "—";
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

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      {/* Zone 1: Heading */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Centra Projects</p>
          <h1 className="text-2xl font-semibold">Projects</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            Organise initiatives, assign project managers and team members, and monitor delivery progress against target dates.
          </p>
        </div>
        {canCreate && (
          <Button onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" aria-hidden /> New project
          </Button>
        )}
      </div>

      {/* Zone 2: Sections */}
      <div className="mt-5">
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
      </div>

      {optionsQuery.error && (
        <p role="alert" className="mt-4 rounded-lg border border-danger/30 bg-danger-bg px-4 py-3 text-sm text-danger">
          {errText(optionsQuery.error)}
        </p>
      )}

      {/* Zone 3 & 4: Toolbar */}
      <Toolbar>
        <div className="cx-wide relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            type="search"
            aria-label="Search projects"
            placeholder="Search by project name, description or manager"
            className="pl-9"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        {companies.length > 1 && (
          <Field label="Company" htmlFor="proj-company">
            <Select id="proj-company" value={entityId} onChange={(e) => setSelectedEntityId(e.target.value)}>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Manager" htmlFor="proj-manager">
          <Select id="proj-manager" value={managerFilter} onChange={(e) => setManagerFilter(e.target.value)}>
            <option value="">All managers</option>
            {people.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </Select>
        </Field>
      </Toolbar>

      {/* Zone 5: Records */}
      <Card className="mt-4">
        <CardBody className="p-0">
          {projectsQuery.isLoading && <p className="p-5 text-sm text-muted">Loading projects…</p>}
          {projectsQuery.error && <p className="p-5 text-sm text-danger">{errText(projectsQuery.error)}</p>}
          {!projectsQuery.isLoading && !projectsQuery.error && (
            <div className="overflow-x-auto">
              <table className="stack-table w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
                    <th className="px-4 py-3 font-medium">Project</th>
                    <th className="px-3 py-3 font-medium">Manager</th>
                    <th className="px-3 py-3 font-medium">Status</th>
                    <th className="px-3 py-3 text-right font-medium">Members</th>
                    <th className="px-3 py-3 font-medium">Task progress</th>
                    <th className="px-3 py-3 font-medium">Dates</th>
                    <th className="px-4 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((project) => {
                    const mgrName = project.managerName || peopleById.get(project.managerUserId)?.name || "—";
                    const memberCount = project.members?.length ?? project.memberIds?.length ?? 0;
                    const totalTasks = project.taskCount ?? 0;
                    const doneTasks = project.completedTaskCount ?? 0;
                    const pct = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0;
                    const isOverdue =
                      Boolean(project.dueDate) &&
                      project.dueDate! < today &&
                      project.status !== "COMPLETED" &&
                      project.status !== "ARCHIVED";
                    const canEditRow = canCreate || (myPersonId !== "" && project.managerUserId === myPersonId);

                    return (
                      <tr key={project.id} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                        <td className="px-4 py-3" data-stack-title>
                          <Link
                            to="/projects/roadmap"
                            search={{ projectId: project.id }}
                            className="font-medium text-text hover:text-accent hover:underline"
                          >
                            {project.name}
                          </Link>
                          {project.description && (
                            <span className="mt-0.5 block line-clamp-1 max-w-md text-xs text-muted">
                              {project.description}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3" data-label="Manager">
                          {mgrName}
                        </td>
                        <td className="px-3 py-3" data-label="Status">
                          <Badge tone={statusTone(project.status)}>{PM_PROJECT_STATUS_LABEL[project.status]}</Badge>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums" data-label="Members">
                          <span className="inline-flex items-center gap-1 text-muted">
                            <Users className="h-3.5 w-3.5" aria-hidden />
                            {memberCount}
                          </span>
                        </td>
                        <td className="px-3 py-3" data-label="Task progress">
                          {totalTasks > 0 ? (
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
                          ) : (
                            <span className="text-xs text-muted">No tasks yet</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-xs" data-label="Dates">
                          <div className="flex items-center gap-1.5">
                            <Calendar className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
                            <span>
                              {formatDay(project.startDate)} –{" "}
                              <span className={isOverdue ? "font-semibold text-danger" : ""}>
                                {formatDay(project.dueDate)}
                              </span>
                            </span>
                          </div>
                          {isOverdue && (
                            <span className="mt-0.5 block font-medium text-danger">Past due date</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right" data-actions>
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {canEditRow && (
                              <Button size="sm" variant="secondary" onClick={() => setEditing(project)}>
                                <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {!filtered.length && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-muted">
                        {q || managerFilter
                          ? "No projects match your filters."
                          : tab === "all"
                            ? "No projects yet. Create your first project to organise tasks and timelines."
                            : `No ${TABS.find((t) => t.id === tab)?.label.toLowerCase()} projects right now.`}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      {editing && (
        <ProjectDialog
          project={editing === "new" ? null : editing}
          entityId={entityId}
          people={people}
          defaultManagerId={myPersonId || people[0]?.id || ""}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void qc.invalidateQueries({ queryKey: ["projects", "projects"] });
            void qc.invalidateQueries({ queryKey: ["projects", "options"] });
            void qc.invalidateQueries({ queryKey: ["projects", "dashboard"] });
          }}
        />
      )}
    </div>
  );
}

function ProjectDialog({
  project,
  entityId,
  people,
  defaultManagerId,
  onClose,
  onSaved,
}: {
  project: PmProject | null;
  entityId: string;
  people: PmPerson[];
  defaultManagerId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(project?.name ?? "");
  const [description, setDescription] = useState(project?.description ?? "");
  const [managerUserId, setManagerUserId] = useState(project?.managerUserId ?? defaultManagerId);
  const [status, setStatus] = useState<PmProjectStatus>(project?.status ?? "ACTIVE");
  const [startDate, setStartDate] = useState(project?.startDate?.slice(0, 10) ?? "");
  const [dueDate, setDueDate] = useState(project?.dueDate?.slice(0, 10) ?? "");
  const [memberIds, setMemberIds] = useState<string[]>(() => {
    if (project?.memberIds?.length) return project.memberIds;
    if (project?.members?.length) return project.members.map((m) => m.id);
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
    mutationFn: async () => {
      if (project) {
        return api("PUT /api/projects/projects/:id", {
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
        });
      }
      return api("POST /api/projects/projects", {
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
      });
    },
    onSuccess: (saved) => {
      toast(project ? `Updated ${saved.name}.` : `Created project ${saved.name}.`);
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
    if (!project && !entityId) return setFormError("Choose a company before creating a project.");
    if (startDate && dueDate && dueDate < startDate) {
      return setFormError("Choose a due date on or after the start date.");
    }
    if (!save.isPending) save.mutate();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={project ? `Edit project · ${project.name}` : "New project"}
      description="Set the project owner, schedule dates, status, and contributing team members."
    >
      <form onSubmit={submit} className="grid gap-4">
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

        {/* Multi-member picker */}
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

        <div className="cx-actions flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            <FolderKanban className="h-4 w-4" aria-hidden />
            {save.isPending ? "Saving…" : project ? "Save changes" : "Create project"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

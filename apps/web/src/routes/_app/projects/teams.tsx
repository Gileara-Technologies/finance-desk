import {
  DEFAULT_PM_WORKFLOW_STAGES,
  DEV_PM_WORKFLOW_STAGES,
  type PmDepartment,
  type PmPerson,
} from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, GitBranch, Plus, Search, Users } from "lucide-react";
import { useDeferredValue, useMemo, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Toolbar } from "@/components/ui/toolbar";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";
import { api } from "../../../lib/api";

export const Route = createFileRoute("/_app/projects/teams")({
  component: ProjectsTeamsPage,
});

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function ProjectsTeamsPage() {
  const qc = useQueryClient();
  const unit = useCurrentUnit();
  const unitId = unit?.id ?? "";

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
  const canCreate = Boolean(options?.canManage || options?.canLead);

  const departmentsQuery = useQuery({
    queryKey: ["projects", "departments", entityId],
    queryFn: () => api("GET /api/projects/departments", { unit: entityId || undefined }),
    enabled: Boolean(entityId) || !optionsQuery.isLoading,
  });

  const [q, setQ] = useState("");
  const deferredQ = useDeferredValue(q);
  const [creating, setCreating] = useState(false);

  const departments = departmentsQuery.data?.departments ?? [];

  const filtered = useMemo(() => {
    const needle = deferredQ.trim().toLowerCase();
    if (!needle) return departments;
    return departments.filter((d) => {
      const headName = d.headName || (d.headUserId ? peopleById.get(d.headUserId)?.name : "") || "";
      return d.name.toLowerCase().includes(needle) || headName.toLowerCase().includes(needle);
    });
  }, [departments, deferredQ, peopleById]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      {/* Zone 1: Heading */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Centra Projects</p>
          <h1 className="text-2xl font-semibold">Teams &amp; departments</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            Manage functional teams, assign team heads and members, and configure custom task workflow stages per department.
          </p>
        </div>
        {canCreate && (
          <Button onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" aria-hidden /> New team
          </Button>
        )}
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
            aria-label="Search teams"
            placeholder="Search by team name or team head"
            className="pl-9"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        {companies.length > 1 && (
          <Field label="Company" htmlFor="teams-company">
            <Select id="teams-company" value={entityId} onChange={(e) => setSelectedEntityId(e.target.value)}>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </Toolbar>

      {/* Zone 5: Records */}
      <Card className="mt-4">
        <CardBody className="p-0">
          {departmentsQuery.isLoading && <p className="p-5 text-sm text-muted">Loading teams…</p>}
          {departmentsQuery.error && <p className="p-5 text-sm text-danger">{errText(departmentsQuery.error)}</p>}
          {!departmentsQuery.isLoading && !departmentsQuery.error && (
            <div className="overflow-x-auto">
              <table className="stack-table w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
                    <th className="px-4 py-3 font-medium">Team</th>
                    <th className="px-3 py-3 font-medium">Team head</th>
                    <th className="px-3 py-3 text-right font-medium">Members</th>
                    <th className="px-3 py-3 font-medium">Workflow stages</th>
                    <th className="px-3 py-3 text-right font-medium">Open tasks</th>
                    <th className="px-4 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((dept) => (
                    <TeamRow key={dept.id} dept={dept} peopleById={peopleById} />
                  ))}
                  {!filtered.length && (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-muted">
                        {q
                          ? "No teams match your search."
                          : "No teams yet. Create a team to group members and customise workflow stages."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      {creating && (
        <CreateTeamDialog
          entityId={entityId}
          people={people}
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            void qc.invalidateQueries({ queryKey: ["projects", "departments"] });
            void qc.invalidateQueries({ queryKey: ["projects", "options"] });
            void qc.invalidateQueries({ queryKey: ["projects", "dashboard"] });
          }}
        />
      )}
    </div>
  );
}

function TeamRow({ dept, peopleById }: { dept: PmDepartment; peopleById: Map<string, PmPerson> }) {
  const headName = dept.headName || (dept.headUserId ? peopleById.get(dept.headUserId)?.name : "") || "Unassigned";
  const memberCount = dept.memberCount ?? dept.members?.length ?? dept.memberIds?.length ?? 0;
  const stageCount = dept.workflowStatuses.length;
  const stagePreview = dept.workflowStatuses
    .slice(0, 3)
    .map((s) => s.label)
    .join(" → ");
  const openTasks = dept.openTaskCount ?? 0;

  return (
    <tr className="border-b border-border last:border-0 hover:bg-surface-2/60">
      <td className="px-4 py-3" data-stack-title>
        <Link
          to="/projects/teams/$id"
          params={{ id: dept.id }}
          className="font-medium text-text hover:text-accent hover:underline"
        >
          {dept.name}
        </Link>
      </td>
      <td className="px-3 py-3 text-muted" data-label="Team head">
        {headName}
      </td>
      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums" data-label="Members">
        <span className="inline-flex items-center gap-1 text-muted">
          <Users className="h-3.5 w-3.5" aria-hidden />
          {memberCount}
        </span>
      </td>
      <td className="px-3 py-3" data-label="Workflow stages">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge>
            <GitBranch className="mr-1 h-3 w-3" aria-hidden />
            {stageCount} stages
          </Badge>
          {stagePreview && (
            <span className="hidden text-xs text-muted lg:inline">
              {stagePreview}
              {stageCount > 3 ? " …" : ""}
            </span>
          )}
        </div>
      </td>
      <td className="whitespace-nowrap px-3 py-3 text-right font-medium tabular-nums" data-label="Open tasks">
        {openTasks}
      </td>
      <td className="px-4 py-3 text-right" data-actions>
        <Link
          to="/projects/teams/$id"
          params={{ id: dept.id }}
          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-sm font-medium text-text transition-colors hover:bg-surface-2"
        >
          Open <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      </td>
    </tr>
  );
}

function CreateTeamDialog({
  entityId,
  people,
  onClose,
  onSaved,
}: {
  entityId: string;
  people: PmPerson[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState("");
  const [headUserId, setHeadUserId] = useState("");
  const [preset, setPreset] = useState<"standard" | "dev">("standard");
  const [memberIds, setMemberIds] = useState<string[]>([]);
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
      api("POST /api/projects/departments", {
        unit: entityId || undefined,
        body: {
          entityId,
          name: name.trim(),
          headUserId: headUserId || null,
          memberIds,
          workflowStatuses: preset === "dev" ? DEV_PM_WORKFLOW_STAGES : DEFAULT_PM_WORKFLOW_STAGES,
        },
      }),
    onSuccess: (created) => {
      toast(`Created team ${created.name}.`);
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
    if (!entityId) return setFormError("Choose a company before creating a team.");
    if (!save.isPending) save.mutate();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="New team"
      description="Create a department or functional team, assign a head and initial members, and pick a starting workflow."
    >
      <form onSubmit={submit} className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Team name *" htmlFor="team-name" className="sm:col-span-2">
            <Input
              id="team-name"
              required
              maxLength={120}
              placeholder="e.g. Engineering, Finance Operations"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="Team head" htmlFor="team-head">
            <Select id="team-head" value={headUserId} onChange={(e) => setHeadUserId(e.target.value)}>
              <option value="">No head assigned</option>
              {people.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                  {person.title ? ` · ${person.title}` : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Starting workflow" htmlFor="team-preset">
            <Select
              id="team-preset"
              value={preset}
              onChange={(e) => setPreset(e.target.value as "standard" | "dev")}
            >
              <option value="standard">Standard ({DEFAULT_PM_WORKFLOW_STAGES.length} stages)</option>
              <option value="dev">Development ({DEV_PM_WORKFLOW_STAGES.length} stages)</option>
            </Select>
          </Field>
        </div>

        {/* Members multi-select */}
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="team-member-search" className="text-sm font-medium">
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
            id="team-member-search"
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
            <Users className="h-4 w-4" aria-hidden />
            {save.isPending ? "Creating…" : "Create team"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

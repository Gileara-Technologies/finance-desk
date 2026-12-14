import { SectionTabs } from "@/components/ui/section-tabs";
import { describeAccess, type PeopleAccessRole, type PeopleTeams, type PersonEntry, type StandIn, type Unit } from "@finance-desk/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Building2, Download, Pencil, Plus, Search, Shield, UserCheck, UserPlus, Users } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { exportCsv } from "@/lib/export";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/people")({ component: PeoplePage });

type Tab = "people" | "units" | "stand-ins";
type StatusFilter = "all" | "active" | "inactive";
type ModuleKey = "finance" | "hr" | "procurement" | "inventory" | "projects";
type ModuleFilter = "all" | ModuleKey;
type EffectiveLevel = "admin" | "team" | "manager" | "staff" | "off";
type UnitModulesMap = Record<string, Record<ModuleKey, boolean>>;

const MODULE_META: { key: ModuleKey; code: string; label: string }[] = [
  { key: "finance", code: "FIN", label: "Finance" },
  { key: "hr", code: "HR", label: "HR" },
  { key: "procurement", code: "PROC", label: "Procurement" },
  { key: "inventory", code: "INV", label: "Inventory" },
  { key: "projects", code: "PROJ", label: "Projects" },
];

const LEVEL_RANK: Record<EffectiveLevel, number> = {
  off: 0,
  staff: 1,
  manager: 2,
  team: 3,
  admin: 4,
};

const LEVEL_LABEL: Record<EffectiveLevel, string> = {
  admin: "Admin",
  team: "Team",
  manager: "Manager",
  staff: "Staff",
  off: "Off",
};

interface EffectiveModuleInfo {
  level: EffectiveLevel;
  disabledByCompany: boolean;
}

function computeEffectiveModules(
  person: PersonEntry,
  unitModules?: UnitModulesMap,
  developerOverride?: boolean,
): Record<ModuleKey, EffectiveModuleInfo> {
  const isDev = developerOverride ?? person.developer;
  if (isDev) {
    return {
      finance: { level: "admin", disabledByCompany: false },
      hr: { level: "admin", disabledByCompany: false },
      procurement: { level: "admin", disabledByCompany: false },
      inventory: { level: "admin", disabledByCompany: false },
      projects: { level: "admin", disabledByCompany: false },
    };
  }

  const accessList = person.access || [];
  const out = {} as Record<ModuleKey, EffectiveModuleInfo>;

  for (const { key: mod } of MODULE_META) {
    let best: EffectiveLevel = "off";
    let enabledOnAny = false;

    for (const a of accessList) {
      const enabled = unitModules?.[a.unitId]?.[mod] ?? true;
      if (!enabled) continue;
      enabledOnAny = true;

      let candidate: EffectiveLevel = "staff";
      if (a.role === "admin") candidate = "admin";
      else if (a.teams?.[mod]) candidate = "team";
      else if (a.role === "manager") candidate = "manager";
      else if (a.role === "staff") candidate = "staff";

      if (LEVEL_RANK[candidate] > LEVEL_RANK[best]) best = candidate;
    }

    out[mod] = {
      level: best,
      disabledByCompany: accessList.length > 0 && !enabledOnAny,
    };
  }

  return out;
}

function roleLabel(role: string): string {
  if (role === "admin") return "Admin";
  if (role === "manager") return "Manager";
  return "Staff";
}

function modulePillTooltip(
  mod: { key: ModuleKey; label: string },
  info: EffectiveModuleInfo,
  person: PersonEntry,
  unitName: (id: string) => string,
  unitModules?: UnitModulesMap,
): string {
  if (person.developer) return `${mod.label}: Admin (Developer)`;
  if (info.level === "off") {
    return info.disabledByCompany ? `${mod.label}: Off (disabled for company)` : `${mod.label}: Off`;
  }
  const grants = (person.access || [])
    .filter((a) => unitModules?.[a.unitId]?.[mod.key] ?? true)
    .map((a) => {
      const level = a.role === "admin" ? "Admin" : a.teams?.[mod.key] ? `${mod.label} team` : roleLabel(a.role);
      return `${level} · ${unitName(a.unitId)}`;
    });
  return grants.length ? `${mod.label}: ${grants.join(" | ")}` : `${mod.label}: ${LEVEL_LABEL[info.level]}`;
}

function moduleSummaryTooltip(effective: Record<ModuleKey, EffectiveModuleInfo>, isDeveloper: boolean): string {
  return MODULE_META.map(({ key, label }) => {
    const info = effective[key];
    if (isDeveloper) return `${label}: Admin (Developer)`;
    if (info.level === "off") {
      return info.disabledByCompany ? `${label}: Off (disabled for company)` : `${label}: Off`;
    }
    return `${label}: ${LEVEL_LABEL[info.level]}`;
  }).join(" · ");
}

function modulePillClass(level: EffectiveLevel): string {
  switch (level) {
    case "admin":
      return "border-danger/30 bg-danger-bg text-danger";
    case "team":
      return "border-success/30 bg-success-bg text-success";
    case "manager":
      return "border-warn/30 bg-warn-bg text-warn";
    case "staff":
      return "border-border-strong bg-surface-2 text-text";
    case "off":
      return "border-border/60 bg-surface-2/40 text-muted/55";
  }
}

function effectiveLevelTone(level: EffectiveLevel): "neutral" | "ok" | "warn" | "danger" {
  if (level === "admin") return "danger";
  if (level === "team") return "ok";
  if (level === "manager") return "warn";
  return "neutral";
}

function moduleExplanation(label: string, info: EffectiveModuleInfo, isDeveloper: boolean): string {
  if (isDeveloper) return "Full platform access across every company via the Developer role.";
  switch (info.level) {
    case "admin":
      return `Full ${label} oversight and configuration across their assigned companies.`;
    case "team":
      return `Runs day-to-day ${label} operations as a module team member.`;
    case "manager":
      return `Approves and reviews ${label} records for their company.`;
    case "staff":
      return `Standard self-service ${label} access on their assigned companies.`;
    case "off":
      return info.disabledByCompany
        ? `${label} is switched off at the company level for all of their assigned units.`
        : "No role assigned on any company.";
  }
}

const ACCESS_OPTIONS: [PeopleAccessRole, string][] = [
  ["staff", "Staff"],
  ["manager", "Manager"],
  ["admin", "Admin"],
];

const TEAM_OPTIONS: [keyof PeopleTeams, string][] = [
  ["finance", "Finance"],
  ["hr", "HR"],
  ["procurement", "Procurement"],
  ["inventory", "Inventory"],
  ["projects", "Projects"],
];

const EMPTY_TEAMS: PeopleTeams = { finance: false, hr: false, procurement: false, inventory: false, projects: false };

function initials(p: { name?: string; email: string }): string {
  const source = p.name || p.email.split("@")[0] || "";
  return (
    source
      .split(/[\s._-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((x) => x[0]!.toUpperCase())
      .join("") || "?"
  );
}

function relativeTime(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms)) return iso.slice(0, 10);
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return iso.slice(0, 10);
}

/** Order units in tree hierarchy (parent before children) with depth for indentation. */
function orderUnits<T extends { id: string; parentId: string | null; name: string }>(units: T[]): { unit: T; depth: number }[] {
  const byId = new Map(units.map((u) => [u.id, u]));
  const children = new Map<string | null, T[]>();
  for (const u of units) {
    const pid = u.parentId && byId.has(u.parentId) ? u.parentId : null;
    const list = children.get(pid) ?? [];
    list.push(u);
    children.set(pid, list);
  }
  const out: { unit: T; depth: number }[] = [];
  const walk = (pid: string | null, depth: number) => {
    const list = children.get(pid) ?? [];
    for (const u of list) {
      out.push({ unit: u, depth });
      walk(u.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

function roleTone(role: string): "neutral" | "ok" | "warn" | "danger" {
  if (role === "admin") return "danger";
  if (role === "manager") return "warn";
  return "neutral";
}

function accessChipClass(role: string): string {
  if (role === "admin") return "border-danger/30 bg-danger-bg text-danger";
  if (role === "manager") return "border-warn/30 bg-warn-bg text-warn";
  return "border-border-strong bg-surface-2 text-text";
}

function PeoplePage() {
  const me = useMe().data;
  const currentUnit = useCurrentUnit();
  const qc = useQueryClient();

  const [tab, setTab] = useState<Tab>("people");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [moduleFilter, setModuleFilter] = useState<ModuleFilter>("all");
  const [addOpen, setAddOpen] = useState(false);
  const [managingEmail, setManagingEmail] = useState<string | null>(null);
  const [addUnitOpen, setAddUnitOpen] = useState(false);
  const [editingUnit, setEditingUnit] = useState<{ id: string; name: string; active: boolean; isHolding: boolean } | null>(null);
  const [addStandInOpen, setAddStandInOpen] = useState(false);

  const meUnits = me?.units ?? [];
  const orderedMeUnits = useMemo(() => orderUnits(meUnits), [meUnits]);
  const adminUnits = useMemo(() => orderedMeUnits.filter((x) => x.unit.role === "admin"), [orderedMeUnits]);
  const managedUnitIds = useMemo(() => new Set(adminUnits.map((x) => x.unit.id)), [adminUnits]);
  const isAdmin = adminUnits.length > 0;

  const unitName = (id: string) => meUnits.find((u) => u.id === id)?.name ?? id;

  const peopleQuery = useQuery({
    queryKey: ["people"],
    queryFn: () => api("GET /api/people"),
    enabled: isAdmin,
  });

  const unitsQuery = useQuery({
    queryKey: ["units"],
    queryFn: () => api("GET /api/units"),
    enabled: isAdmin && tab === "units",
  });

  const standInsQuery = useQuery({
    queryKey: ["stand-ins"],
    queryFn: () => api("GET /api/stand-ins"),
    enabled: isAdmin && tab === "stand-ins",
  });

  const colleaguesQuery = useQuery({
    queryKey: ["colleagues"],
    queryFn: () => api("GET /api/colleagues"),
    enabled: isAdmin && (tab === "stand-ins" || addStandInOpen),
  });

  const data = peopleQuery.data;
  const allPeople = data?.people ?? [];

  const filteredPeople = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allPeople.filter((p) => {
      if (statusFilter === "active" && !p.active) return false;
      if (statusFilter === "inactive" && p.active) return false;
      if (moduleFilter !== "all") {
        const eff = computeEffectiveModules(p, data?.unitModules);
        if (eff[moduleFilter].level === "off") return false;
      }
      if (!q) return true;
      return `${p.name} ${p.title} ${p.email}`.toLowerCase().includes(q);
    });
  }, [allPeople, data?.unitModules, search, statusFilter, moduleFilter]);

  const managingPerson = useMemo(
    () => (managingEmail ? allPeople.find((p) => p.email.toLowerCase() === managingEmail.toLowerCase()) ?? null : null),
    [allPeople, managingEmail],
  );

  const handleExport = async () => {
    if (!data) return;
    try {
      const msg = await exportCsv(
        "People",
        ["Name", "Email", "Job title", "Access", "Last sign-in", "Can sign in"],
        data.people.map((p) => [
          p.name,
          p.email,
          p.title,
          [...(p.access || []).map((a) => `${describeAccess(a)} on ${unitName(a.unitId)}`), ...(p.developer ? ["Developer"] : [])].join("; "),
          p.lastSignIn ? String(p.lastSignIn).slice(0, 16).replace("T", " ") : "Never",
          Boolean(p.active),
        ]),
        { unit: currentUnit, groupWide: true },
      );
      toast(msg);
    } catch (e) {
      toast((e as Error).message, "warn");
    }
  };

  if (me && !isAdmin) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
        <p className="text-xs font-medium uppercase tracking-wide text-muted">Admin</p>
        <h1 className="text-2xl font-semibold">People and access</h1>
        <Card className="mt-6">
          <CardBody>
            <p className="text-sm text-muted">People and access is for admins. Ask an admin if your role needs to change.</p>
          </CardBody>
        </Card>
      </div>
    );
  }

  const tabs: { id: Tab; label: string; icon: typeof Users }[] = [
    { id: "people", label: "People", icon: Users },
    { id: "units", label: "Units & modules", icon: Building2 },
    { id: "stand-ins", label: "Stand-ins", icon: UserCheck },
  ];

  const activeCount = allPeople.filter((p) => p.active).length;
  const adminCount = allPeople.filter((p) => (p.access || []).some((a) => a.role === "admin")).length;
  const neverSignedIn = allPeople.filter((p) => !p.lastSignIn).length;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">Admin</p>
      <h1 className="text-2xl font-semibold">People and access</h1>
      <p className="mt-1 max-w-3xl text-sm text-muted">
        Who can sign in to Centra, their job title, and what they can do on each unit. A role covers the unit and every unit beneath it.
      </p>

      <SectionTabs
        label="Admin sections"
        items={tabs.map(({ id, label, icon: Icon }) => ({ id, label: <><Icon className="h-4 w-4" aria-hidden />{label}</> }))}
        value={tab}
        onChange={setTab}
      />

      {tab === "people" && (
        <>
          {peopleQuery.error && <p className="mt-6 text-sm text-danger">{(peopleQuery.error as Error).message}</p>}
          {peopleQuery.isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}

          {data && (
            <>
              <section aria-label="People summary" className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard label="People" value={allPeople.length} detail="With a role on your units" />
                <StatCard label="Active" value={activeCount} detail="Can sign in" />
                <StatCard label="Admins" value={adminCount} detail="See everything, manage the platform" />
                <StatCard label="Not signed in yet" value={neverSignedIn} detail="Added, never used Centra" />
              </section>

              <Card className="mt-6">
                <CardHeader className="flex-wrap gap-3">
                  <h2 className="text-base font-semibold">People</h2>
                  <div className="cx-actions flex flex-wrap items-center gap-2">
                    <div className="cx-wide relative">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
                      <Input
                        type="search"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search name, title or email"
                        aria-label="Search people"
                        className="h-9 w-60 pl-9"
                      />
                    </div>
                    <Select aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as StatusFilter)} className="h-9 w-36">
                      <option value="all">All statuses</option>
                      <option value="active">Active</option>
                      <option value="inactive">Switched off</option>
                    </Select>
                    <Select aria-label="Filter by module" value={moduleFilter} onChange={(e) => setModuleFilter(e.target.value as ModuleFilter)} className="h-9 w-40">
                      <option value="all">All modules</option>
                      {MODULE_META.map((m) => (
                        <option key={m.key} value={m.key}>
                          {m.label}
                        </option>
                      ))}
                    </Select>
                    <Button variant="secondary" size="sm" onClick={() => void handleExport()}>
                      <Download className="h-4 w-4" aria-hidden /> Export
                    </Button>
                    <Button size="sm" onClick={() => setAddOpen(true)}>
                      <UserPlus className="h-4 w-4" aria-hidden /> Add a person
                    </Button>
                  </div>
                </CardHeader>
                <CardBody className="p-0">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border text-left text-xs text-muted">
                          <th className="px-5 py-3 font-medium">Person</th>
                          <th className="px-3 py-3 font-medium">Job title</th>
                          <th className="px-3 py-3 font-medium">Access</th>
                          <th className="px-3 py-3 font-medium">Modules</th>
                          <th className="px-3 py-3 font-medium">Last sign-in</th>
                          <th className="px-3 py-3 font-medium">Status</th>
                          <th className="px-5 py-3 text-right font-medium"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredPeople.map((p) => {
                          const effective = computeEffectiveModules(p, data?.unitModules);
                          const tooltip = moduleSummaryTooltip(effective, p.developer);
                          return (
                            <tr key={p.email} className={cn("border-b border-border last:border-0", !p.active && "opacity-65")}>
                              <td className="px-5 py-3">
                                <div className="flex items-center gap-3">
                                  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-2 text-xs font-semibold text-text">
                                    {initials(p)}
                                  </span>
                                  <div className="min-w-0">
                                    <div className="truncate font-medium">{p.name || "No name yet"}</div>
                                    <div className="truncate text-xs text-muted">{p.email}</div>
                                  </div>
                                </div>
                              </td>
                              <td className="px-3 py-3 text-muted">{p.title || "—"}</td>
                              <td className="px-3 py-3">
                                <div className="flex flex-col items-start gap-1.5">
                                  {(p.access || []).map((a) => (
                                    <div key={`${a.unitId}-${a.role}`} className="flex max-w-[240px] items-center gap-1.5">
                                      <span
                                        className={cn(
                                          "inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold leading-tight",
                                          accessChipClass(a.role),
                                        )}
                                      >
                                        {roleLabel(a.role)}
                                      </span>
                                      <span className="truncate text-xs text-muted" title={unitName(a.unitId)}>
                                        {unitName(a.unitId)}
                                      </span>
                                    </div>
                                  ))}
                                  {p.developer && (
                                    <span className="inline-flex items-center whitespace-nowrap rounded-md border border-success/30 bg-success-bg px-2 py-0.5 text-[11px] font-semibold leading-tight text-success">
                                      Developer
                                    </span>
                                  )}
                                  {!p.access?.length && !p.developer && <span className="text-xs text-muted">No role</span>}
                                </div>
                              </td>
                              <td className="whitespace-nowrap px-3 py-3">
                                <div className="flex items-center gap-1" title={tooltip}>
                                  {MODULE_META.map((m) => {
                                    const info = effective[m.key];
                                    return (
                                      <span
                                        key={m.key}
                                        title={modulePillTooltip(m, info, p, unitName, data?.unitModules)}
                                        className={cn(
                                          "inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold tracking-wide",
                                          modulePillClass(info.level),
                                        )}
                                      >
                                        {m.code}
                                      </span>
                                    );
                                  })}
                                </div>
                              </td>
                              <td className="whitespace-nowrap px-3 py-3 text-muted">{relativeTime(p.lastSignIn)}</td>
                              <td className="whitespace-nowrap px-3 py-3">
                                <Badge tone={p.active ? "ok" : "warn"}>{p.active ? "Active" : "Switched off"}</Badge>
                              </td>
                              <td className="whitespace-nowrap px-5 py-3 text-right">
                                <Button variant="secondary" size="sm" onClick={() => setManagingEmail(p.email)}>
                                  Manage
                                </Button>
                              </td>
                            </tr>
                          );
                        })}
                        {!filteredPeople.length && (
                          <tr>
                            <td colSpan={7} className="px-5 py-8 text-center text-sm text-muted">
                              {search || statusFilter !== "all" || moduleFilter !== "all" ? "No one matches that filter." : "No one yet."}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </CardBody>
              </Card>

              {data.access?.length > 0 && (
                <Card className="mt-6">
                  <CardHeader>
                    <h2 className="text-base font-semibold">What each role can do</h2>
                  </CardHeader>
                  <CardBody>
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {data.access.map((r) => (
                        <div key={r.key} className="rounded-lg border border-border bg-surface-2/40 p-4">
                          <Badge tone={r.key === "admin" ? "danger" : r.key === "manager" ? "warn" : r.key === "developer" ? "ok" : "neutral"}>
                            {r.label}
                          </Badge>
                          <ul className="mt-3 list-disc space-y-1 pl-4 text-xs text-muted">
                            {r.can.map((line) => (
                              <li key={line}>{line}</li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  </CardBody>
                </Card>
              )}
            </>
          )}
        </>
      )}

      {tab === "units" && (
        <UnitsPanel
          units={unitsQuery.data?.units ?? []}
          meUnits={meUnits}
          managedUnitIds={managedUnitIds}
          isLoading={unitsQuery.isLoading}
          error={unitsQuery.error as Error | null}
          onAdd={() => setAddUnitOpen(true)}
          onEdit={(u) => setEditingUnit(u)}
          onToggleModule={async (unitId, mod, enabled) => {
            try {
              await api("PUT /api/units/:id/modules", { params: { id: unitId }, body: { module: mod, enabled } });
              toast(`${mod.toUpperCase()} switched ${enabled ? "on" : "off"} for ${unitName(unitId)}.`);
              await Promise.all([qc.invalidateQueries({ queryKey: ["units"] }), qc.invalidateQueries({ queryKey: ["me"] }), qc.invalidateQueries({ queryKey: ["people"] })]);
            } catch (e) {
              toast((e as Error).message, "warn");
            }
          }}
        />
      )}

      {tab === "stand-ins" && (
        <StandInsPanel
          standIns={standInsQuery.data?.standIns ?? []}
          isLoading={standInsQuery.isLoading}
          error={standInsQuery.error as Error | null}
          onAdd={() => setAddStandInOpen(true)}
          onCancel={async (id) => {
            try {
              await api("POST /api/stand-ins/:id/cancel", { params: { id } });
              toast("Stand-in cancelled.");
              await qc.invalidateQueries({ queryKey: ["stand-ins"] });
            } catch (e) {
              toast((e as Error).message, "warn");
            }
          }}
        />
      )}

      <AddPersonDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        adminUnits={adminUnits}
        unitName={unitName}
        onSaved={async (msg) => {
          toast(msg);
          await qc.invalidateQueries({ queryKey: ["people"] });
        }}
      />

      {managingPerson && (
        <ManagePersonDialog
          open={Boolean(managingPerson)}
          onOpenChange={(open) => {
            if (!open) {
              setManagingEmail(null);
              void qc.invalidateQueries({ queryKey: ["people"] });
            }
          }}
          person={managingPerson}
          adminUnits={adminUnits}
          managedUnitIds={managedUnitIds}
          canDeveloper={Boolean(data?.canDeveloper)}
          unitModules={data?.unitModules}
          unitName={unitName}
          onChanged={() => void qc.invalidateQueries({ queryKey: ["people"] })}
        />
      )}

      <AddUnitDialog
        open={addUnitOpen}
        onOpenChange={setAddUnitOpen}
        adminUnits={adminUnits}
        onSaved={async () => {
          toast("Unit added.");
          await Promise.all([qc.invalidateQueries({ queryKey: ["units"] }), qc.invalidateQueries({ queryKey: ["me"] })]);
        }}
      />

      {editingUnit && (
        <EditUnitDialog
          open={Boolean(editingUnit)}
          onOpenChange={(open) => !open && setEditingUnit(null)}
          unit={editingUnit}
          onSaved={async () => {
            toast("Unit updated.");
            setEditingUnit(null);
            await Promise.all([qc.invalidateQueries({ queryKey: ["units"] }), qc.invalidateQueries({ queryKey: ["me"] })]);
          }}
        />
      )}

      <AddStandInDialog
        open={addStandInOpen}
        onOpenChange={setAddStandInOpen}
        colleagues={colleaguesQuery.data?.people ?? []}
        myEmail={me?.email ?? ""}
        onSaved={async () => {
          toast("Stand-in added.");
          await qc.invalidateQueries({ queryKey: ["stand-ins"] });
        }}
      />
    </div>
  );
}

function StatCard({ label, value, detail }: { label: string; value: number; detail: string }) {
  return (
    <div className="rounded-lg border border-border bg-surface p-4">
      <span className="text-xs font-medium uppercase tracking-wide text-muted">{label}</span>
      <strong className="mt-1 block text-2xl font-semibold tabular-nums">{value}</strong>
      <span className="text-sm text-muted">{detail}</span>
    </div>
  );
}

function TeamCheckboxes({
  teams,
  onChange,
  disabled,
  labelSuffix,
}: {
  teams: PeopleTeams;
  onChange: (next: PeopleTeams) => void;
  disabled?: boolean;
  labelSuffix?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      {TEAM_OPTIONS.map(([key, label]) => (
        <label key={key} className="inline-flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            checked={Boolean(teams[key])}
            disabled={disabled}
            aria-label={`${label} team${labelSuffix ? ` on ${labelSuffix}` : ""}`}
            onChange={(e) => onChange({ ...teams, [key]: e.target.checked })}
            className="h-4 w-4 rounded border-border-strong accent-primary"
          />
          <span>{label}</span>
        </label>
      ))}
    </div>
  );
}

function AddPersonDialog({
  open,
  onOpenChange,
  adminUnits,
  unitName,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  adminUnits: { unit: Unit; depth: number }[];
  unitName: (id: string) => string;
  onSaved: (message: string) => Promise<void>;
}) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [unitId, setUnitId] = useState("");
  const [role, setRole] = useState<PeopleAccessRole>("staff");
  const [teams, setTeams] = useState<PeopleTeams>(EMPTY_TEAMS);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const minDepth = adminUnits.length ? Math.min(...adminUnits.map((x) => x.depth)) : 0;

  useEffect(() => {
    if (open) {
      setEmail("");
      setName("");
      setTitle("");
      setUnitId(adminUnits[0]?.unit.id ?? "");
      setRole("staff");
      setTeams(EMPTY_TEAMS);
      setError("");
    }
  }, [open, adminUnits]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const { granted } = await api("PUT /api/people", {
        body: { email, name, title, unitId, role, teams },
      });
      onOpenChange(false);
      await onSaved(`${name || email} can now sign in as ${granted.label} on ${unitName(unitId)}. They have been notified.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add a person"
      description="They sign in with a code sent to this email. The role covers the company or unit and every unit beneath it."
    >
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <Field label="Email" htmlFor="add-person-email">
          <Input id="add-person-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" autoComplete="off" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor="add-person-name">
            <Input id="add-person-name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="Amos Mensah" />
          </Field>
          <Field label="Job title" htmlFor="add-person-title">
            <Input id="add-person-title" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Finance Officer" />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Company or unit" htmlFor="add-person-unit">
            <Select id="add-person-unit" value={unitId} onChange={(e) => setUnitId(e.target.value)}>
              {adminUnits.map(({ unit, depth }) => (
                <option key={unit.id} value={unit.id}>
                  {"\u2003".repeat(Math.max(0, depth - minDepth))}
                  {unit.name} ({unit.prefix})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Role" htmlFor="add-person-role">
            <Select id="add-person-role" value={role} onChange={(e) => setRole(e.target.value as PeopleAccessRole)}>
              {ACCESS_OPTIONS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div>
          <span className="mb-1.5 block text-sm font-medium">Module teams they run (optional)</span>
          <TeamCheckboxes teams={teams} onChange={setTeams} />
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="cx-actions flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Adding…" : "Add person"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function ManagePersonDialog({
  open,
  onOpenChange,
  person,
  adminUnits,
  managedUnitIds,
  canDeveloper,
  unitModules,
  unitName,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  person: PersonEntry;
  adminUnits: { unit: Unit; depth: number }[];
  managedUnitIds: Set<string>;
  canDeveloper: boolean;
  unitModules?: UnitModulesMap;
  unitName: (id: string) => string;
  onChanged: () => void;
}) {
  const [email, setEmail] = useState(person.email);
  const [name, setName] = useState(person.name);
  const [title, setTitle] = useState(person.title);
  const [active, setActive] = useState(person.active);
  const [developer, setDeveloper] = useState(person.developer);
  const [secondFactor, setSecondFactor] = useState(person.secondFactor);
  const [newUnitId, setNewUnitId] = useState("");
  const [newRole, setNewRole] = useState<PeopleAccessRole>("staff");
  const [newTeams, setNewTeams] = useState<PeopleTeams>(EMPTY_TEAMS);
  const [accessNote, setAccessNote] = useState<{ text: string; ok: boolean } | null>(null);
  const [devNote, setDevNote] = useState<{ text: string; ok: boolean } | null>(null);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [busyAction, setBusyAction] = useState(false);

  const minDepth = adminUnits.length ? Math.min(...adminUnits.map((x) => x.depth)) : 0;

  const defaultNewUnitId = useMemo(() => {
    const held = new Set((person.access || []).map((a) => a.unitId));
    return adminUnits.find((x) => !held.has(x.unit.id))?.unit.id ?? adminUnits[0]?.unit.id ?? "";
  }, [adminUnits, person.access]);

  useEffect(() => {
    setEmail(person.email);
    setName(person.name);
    setTitle(person.title);
    setActive(person.active);
    setDeveloper(person.developer);
    setSecondFactor(person.secondFactor);
    setNewUnitId((cur) => cur || defaultNewUnitId);
  }, [person.email, person.name, person.title, person.active, person.developer, person.secondFactor, defaultNewUnitId]);

  const sessionsQuery = useQuery({
    queryKey: ["person-sessions", person.email],
    queryFn: () => api("GET /api/people/sessions", { query: { email: person.email } }),
    enabled: open,
  });

  const saveAccess = async (unitId: string, role: PeopleAccessRole, teams: PeopleTeams) => {
    setBusyAction(true);
    try {
      const { granted } = await api("PUT /api/people", {
        body: { email: person.email, unitId, role, teams },
      });
      setAccessNote({ text: `${person.name || person.email} is now ${granted.label} on ${unitName(granted.unitId)}.`, ok: true });
      onChanged();
      return true;
    } catch (err) {
      setAccessNote({ text: (err as Error).message, ok: false });
      return false;
    } finally {
      setBusyAction(false);
    }
  };

  const revokeAccess = async (unitId: string) => {
    setBusyAction(true);
    try {
      const res = await api("POST /api/people/revoke", { body: { email: person.email, unitId } });
      setAccessNote({
        text: res.remainingRoles ? `Removed from ${unitName(unitId)}.` : "That was their last role. They can no longer sign in.",
        ok: true,
      });
      onChanged();
    } catch (err) {
      setAccessNote({ text: (err as Error).message, ok: false });
    } finally {
      setBusyAction(false);
    }
  };

  const addRole = async () => {
    if (!newUnitId) {
      setAccessNote({ text: "Choose the company or unit first: the role covers it and every unit beneath it.", ok: false });
      return;
    }
    const ok = await saveAccess(newUnitId, newRole, newTeams);
    if (ok) {
      setNewUnitId("");
      setNewRole("staff");
      setNewTeams(EMPTY_TEAMS);
    }
  };

  const toggleDeveloper = async (next: boolean) => {
    setDeveloper(next);
    try {
      await api("POST /api/people/developer", { body: { email: person.email, on: next } });
      setDevNote({ text: next ? "Developer is on: they reach every part of Centra on every company." : "Developer is off.", ok: true });
      onChanged();
    } catch (err) {
      setDeveloper(!next);
      setDevNote({ text: (err as Error).message, ok: false });
    }
  };

  const endSessions = async () => {
    setBusyAction(true);
    try {
      const done = await api("POST /api/people/sessions/end", { body: { email: person.email } });
      toast(`Signed out of ${done.ended} session${done.ended === 1 ? "" : "s"}. They sign in again with a new code.`);
      await sessionsQuery.refetch();
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setBusyAction(false);
    }
  };

  const removeSecondFactor = async () => {
    setBusyAction(true);
    try {
      await api("POST /api/people/second-factor/remove", { body: { email: person.email } });
      setSecondFactor(false);
      toast("Authenticator app removed.");
      onChanged();
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setBusyAction(false);
    }
  };

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError("");
    try {
      const trimmedEmail = email.trim().toLowerCase();
      const emailChanged = trimmedEmail !== person.email.toLowerCase();
      const { person: saved } = await api("POST /api/people/update", {
        body: { email: person.email, newEmail: emailChanged ? trimmedEmail : undefined, name, title, active },
      });
      toast(emailChanged ? `Saved ${name || saved.email}. Email updated to ${saved.email}.` : `Saved ${name || saved.email}.`);
      onOpenChange(false);
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const sessions = sessionsQuery.data?.sessions ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={person.name || person.email} description={person.email}>
      <form onSubmit={(e) => void saveProfile(e)} className="space-y-5">
        <Field label="Email" htmlFor="edit-person-email" hint="Changing the email signs them out everywhere and moves all their roles to the new address.">
          <Input id="edit-person-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor="edit-person-name">
            <Input id="edit-person-name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Job title" htmlFor="edit-person-title">
            <Input id="edit-person-title" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
        </div>

        {/* Role and teams per unit */}
        <div className="space-y-3 rounded-lg border border-border p-4">
          <div>
            <h3 className="text-sm font-semibold">Role and teams</h3>
            <p className="mt-0.5 text-xs text-muted">
              One role per company or unit, the same in every module: Staff use Centra, Managers approve and see their company&apos;s records, Admins see everything and manage the platform. Tick the module teams they run.
            </p>
          </div>

          <div className="space-y-2">
            {!(person.access || []).length && <p className="text-xs text-muted">No role yet.</p>}
            {(person.access || []).map((a) => {
              const canEdit = managedUnitIds.has(a.unitId);
              return (
                <div key={a.unitId} className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-surface-2/40 px-3 py-2">
                  <span className="min-w-28 flex-1 text-sm font-medium">{unitName(a.unitId)}</span>
                  {canEdit ? (
                    <>
                      <Select
                        aria-label={`Role on ${unitName(a.unitId)}`}
                        value={a.role}
                        disabled={busyAction}
                        onChange={(e) => void saveAccess(a.unitId, e.target.value as PeopleAccessRole, a.teams)}
                        className="h-8 w-28"
                      >
                        {ACCESS_OPTIONS.map(([val, lbl]) => (
                          <option key={val} value={val}>
                            {lbl}
                          </option>
                        ))}
                      </Select>
                      <TeamCheckboxes
                        teams={a.teams}
                        disabled={busyAction}
                        labelSuffix={unitName(a.unitId)}
                        onChange={(nextTeams) => void saveAccess(a.unitId, a.role, nextTeams)}
                      />
                      <Button variant="secondary" size="sm" disabled={busyAction} onClick={() => void revokeAccess(a.unitId)}>
                        Remove
                      </Button>
                    </>
                  ) : (
                    <>
                      <Badge tone={roleTone(a.role)}>{describeAccess(a)}</Badge>
                      <span className="text-xs text-muted">Managed by another admin</span>
                    </>
                  )}
                </div>
              );
            })}
          </div>

          {/* Add new role */}
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <Select
              aria-label="Company or unit for the new role"
              value={newUnitId}
              onChange={(e) => setNewUnitId(e.target.value)}
              className="h-8 min-w-40 flex-1"
            >
              <option value="">Give a role on…</option>
              {adminUnits.map(({ unit, depth }) => (
                <option key={unit.id} value={unit.id}>
                  {"\u2003".repeat(Math.max(0, depth - minDepth))}
                  {unit.name} ({unit.prefix})
                </option>
              ))}
            </Select>
            <Select aria-label="Role" value={newRole} onChange={(e) => setNewRole(e.target.value as PeopleAccessRole)} className="h-8 w-28">
              {ACCESS_OPTIONS.map(([val, lbl]) => (
                <option key={val} value={val}>
                  {lbl}
                </option>
              ))}
            </Select>
            <TeamCheckboxes teams={newTeams} onChange={setNewTeams} labelSuffix="the new role" />
            <Button variant="secondary" size="sm" disabled={busyAction} onClick={() => void addRole()}>
              Give role
            </Button>
          </div>

          {accessNote && <p className={cn("text-xs", accessNote.ok ? "text-success" : "text-danger")}>{accessNote.text}</p>}

          {canDeveloper && (
            <div className="border-t border-border pt-3">
              <label className="inline-flex items-center gap-2 text-sm font-medium">
                <input
                  type="checkbox"
                  checked={developer}
                  onChange={(e) => void toggleDeveloper(e.target.checked)}
                  className="h-4 w-4 rounded border-border-strong accent-primary"
                />
                <Shield className="h-4 w-4 text-muted" aria-hidden />
                Developer
              </label>
              <p className="mt-1 text-xs text-muted">
                For the people building Centra: every part of Centra on every company, but not the private vault (pay, TIN, SSNIT and ID numbers keep their own grant). Only the group&apos;s top admin can switch it.
              </p>
              {devNote && <p className={cn("mt-1 text-xs", devNote.ok ? "text-success" : "text-danger")}>{devNote.text}</p>}
            </div>
          )}
        </div>

        {/* Effective module access summary */}
        {(() => {
          const effective = computeEffectiveModules(person, unitModules, developer);
          return (
            <div className="space-y-3 rounded-lg border border-border bg-surface-2/30 p-4">
              <div>
                <h3 className="text-sm font-semibold">Effective module access</h3>
                <p className="mt-0.5 text-xs text-muted">
                  Highest access level across their assigned companies, taking company-level module switches into account.
                </p>
              </div>
              <div className="divide-y divide-border rounded-md border border-border bg-surface">
                {MODULE_META.map((m) => {
                  const info = effective[m.key];
                  return (
                    <div key={m.key} className="flex items-start justify-between gap-3 px-3 py-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={cn(
                              "inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold tracking-wide",
                              modulePillClass(info.level),
                            )}
                          >
                            {m.code}
                          </span>
                          <span className="text-sm font-medium">{m.label}</span>
                        </div>
                        <p className="mt-0.5 text-xs text-muted">{moduleExplanation(m.label, info, developer)}</p>
                      </div>
                      <Badge
                        tone={effectiveLevelTone(info.level)}
                        className={cn("shrink-0", info.level === "off" && "opacity-65")}
                      >
                        {LEVEL_LABEL[info.level]}
                      </Badge>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}

        {/* Active switch */}
        <div>
          <label className="inline-flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4 rounded border-border-strong accent-primary" />
            Can sign in to Centra
          </label>
          <p className="mt-1 text-xs text-muted">Switching someone off ends their sessions at once. Their records and history stay.</p>
        </div>

        {/* Sessions */}
        <div className="space-y-2 rounded-lg border border-border p-4">
          <h3 className="text-sm font-semibold">Signed in on</h3>
          <p className="text-xs text-muted">
            {sessionsQuery.isLoading
              ? "Checking where they are signed in…"
              : sessionsQuery.error
                ? (sessionsQuery.error as Error).message
                : sessions.length
                  ? sessions.map((s) => `${s.device}, last used ${relativeTime(s.lastSeenAt)}`).join(" · ")
                  : "Not signed in anywhere now."}
          </p>
          {sessions.length > 0 && (
            <Button variant="secondary" size="sm" disabled={busyAction} onClick={() => void endSessions()}>
              Sign out everywhere
            </Button>
          )}
        </div>

        {/* Authenticator app (2FA) */}
        <div className="space-y-2 rounded-lg border border-border p-4">
          <h3 className="text-sm font-semibold">Authenticator app</h3>
          <p className="text-xs text-muted">
            {secondFactor
              ? "On: they sign in with the emailed code and a code from their authenticator app."
              : "Off: they sign in with the emailed code only. They can turn it on under Profile."}
          </p>
          {secondFactor && (
            <Button variant="secondary" size="sm" disabled={busyAction} onClick={() => void removeSecondFactor()}>
              Remove their authenticator app
            </Button>
          )}
        </div>

        {formError && (
          <p role="alert" className="text-sm text-danger">
            {formError}
          </p>
        )}

        <div className="cx-actions flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function UnitsPanel({
  units,
  meUnits,
  managedUnitIds,
  isLoading,
  error,
  onAdd,
  onEdit,
  onToggleModule,
}: {
  units: { id: string; parentId: string | null; kind: string; name: string; legalName?: string | null; prefix: string; active?: boolean | number; role?: string | null }[];
  meUnits: Unit[];
  managedUnitIds: Set<string>;
  isLoading: boolean;
  error: Error | null;
  onAdd: () => void;
  onEdit: (u: { id: string; name: string; active: boolean; isHolding: boolean }) => void;
  onToggleModule: (unitId: string, mod: "finance" | "hr" | "procurement" | "inventory" | "projects", enabled: boolean) => Promise<void>;
}) {
  const ordered = useMemo(() => orderUnits(units), [units]);
  const modulesById = useMemo(() => new Map(meUnits.map((u) => [u.id, u.modules])), [meUnits]);

  return (
    <Card className="mt-6">
      <CardHeader className="flex-wrap gap-3">
        <div>
          <h2 className="text-base font-semibold">Companies and units</h2>
          <p className="text-xs text-muted">Manage units and which modules (Finance, HR, Procurement, Inventory, Projects) are switched on for each unit.</p>
        </div>
        <Button size="sm" onClick={onAdd}>
          <Plus className="h-4 w-4" aria-hidden /> Add a unit
        </Button>
      </CardHeader>
      <CardBody className="p-0">
        {error && <p className="p-5 text-sm text-danger">{error.message}</p>}
        {isLoading && <p className="p-5 text-sm text-muted">Loading…</p>}
        {!isLoading && !error && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted">
                  <th className="px-5 py-3 font-medium">Unit</th>
                  <th className="px-3 py-3 font-medium">Prefix</th>
                  <th className="px-3 py-3 font-medium">Type</th>
                  <th className="px-3 py-3 font-medium">Modules</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 text-right font-medium"></th>
                </tr>
              </thead>
              <tbody>
                {ordered.map(({ unit, depth }) => {
                  const canEdit = managedUnitIds.has(unit.id);
                  const mods = modulesById.get(unit.id) ?? { finance: true, hr: true, procurement: true, inventory: true, projects: true };
                  const isActive = unit.active === undefined ? true : Boolean(unit.active);
                  return (
                    <tr key={unit.id} className={cn("border-b border-border last:border-0", !isActive && "opacity-65")}>
                      <td className="px-5 py-3 font-medium" style={{ paddingLeft: `${20 + depth * 20}px` }}>
                        <div>{unit.name}</div>
                        {unit.legalName && <div className="text-xs font-normal text-muted">{unit.legalName}</div>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 font-mono text-xs">{unit.prefix}</td>
                      <td className="whitespace-nowrap px-3 py-3 capitalize text-muted">{unit.kind}</td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap items-center gap-3">
                          <label className="inline-flex items-center gap-1.5 text-xs text-muted">
                            <input type="checkbox" checked disabled className="h-3.5 w-3.5 rounded accent-primary" />
                            Finance
                          </label>
                          {(["hr", "procurement", "inventory", "projects"] as const).map((m) => (
                            <label key={m} className="inline-flex items-center gap-1.5 text-xs">
                              <input
                                type="checkbox"
                                checked={mods[m] !== false}
                                disabled={!canEdit}
                                onChange={(e) => void onToggleModule(unit.id, m, e.target.checked)}
                                className="h-3.5 w-3.5 rounded border-border-strong accent-primary"
                              />
                              {m === "hr" ? "HR" : m === "procurement" ? "Procurement" : m === "inventory" ? "Inventory" : "Projects"}
                            </label>
                          ))}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <Badge tone={isActive ? "ok" : "warn"}>{isActive ? "Active" : "Switched off"}</Badge>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right">
                        {canEdit && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => onEdit({ id: unit.id, name: unit.name, active: isActive, isHolding: !unit.parentId })}
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!ordered.length && (
                  <tr>
                    <td colSpan={6} className="px-5 py-8 text-center text-sm text-muted">
                      No units found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

function AddUnitDialog({
  open,
  onOpenChange,
  adminUnits,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  adminUnits: { unit: Unit; depth: number }[];
  onSaved: () => Promise<void>;
}) {
  const [parentId, setParentId] = useState("");
  const [name, setName] = useState("");
  const [prefix, setPrefix] = useState("");
  const [legalName, setLegalName] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const minDepth = adminUnits.length ? Math.min(...adminUnits.map((x) => x.depth)) : 0;
  const selectedParent = adminUnits.find((x) => x.unit.id === parentId)?.unit;

  useEffect(() => {
    if (open) {
      setParentId(adminUnits[0]?.unit.id ?? "");
      setName("");
      setPrefix("");
      setLegalName("");
      setError("");
    }
  }, [open, adminUnits]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api("POST /api/units", {
        body: { parentId, name, prefix: prefix.toUpperCase(), legalName: selectedParent?.kind === "holding" ? legalName || null : undefined },
      });
      onOpenChange(false);
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Add a unit" description="Add a subsidiary under the holding company, or a component unit beneath a subsidiary.">
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <Field label="Parent unit" htmlFor="add-unit-parent">
          <Select id="add-unit-parent" value={parentId} onChange={(e) => setParentId(e.target.value)}>
            {adminUnits.map(({ unit, depth }) => (
              <option key={unit.id} value={unit.id}>
                {"\u2003".repeat(Math.max(0, depth - minDepth))}
                {unit.name} ({unit.prefix})
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Unit name" htmlFor="add-unit-name">
            <Input id="add-unit-name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Gileara Markets" />
          </Field>
          <Field label="Prefix (2–5 capital letters)" htmlFor="add-unit-prefix">
            <Input id="add-unit-prefix" required maxLength={5} value={prefix} onChange={(e) => setPrefix(e.target.value.toUpperCase())} placeholder="GMK" />
          </Field>
        </div>
        {selectedParent?.kind === "holding" && (
          <Field label="Legal name (optional)" htmlFor="add-unit-legal">
            <Input id="add-unit-legal" value={legalName} onChange={(e) => setLegalName(e.target.value)} placeholder="Gileara Markets Ltd" />
          </Field>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="cx-actions flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Adding…" : "Add unit"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function EditUnitDialog({
  open,
  onOpenChange,
  unit,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  unit: { id: string; name: string; active: boolean; isHolding: boolean };
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(unit.name);
  const [active, setActive] = useState(unit.active);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setName(unit.name);
    setActive(unit.active);
    setError("");
  }, [unit.id, unit.name, unit.active]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api("PUT /api/units/:id", { params: { id: unit.id }, body: { name, active } });
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Edit unit">
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <Field label="Unit name" htmlFor="edit-unit-name">
          <Input id="edit-unit-name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        {!unit.isHolding && (
          <label className="inline-flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4 rounded border-border-strong accent-primary" />
            Unit is active
          </label>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="cx-actions flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function StandInsPanel({
  standIns,
  isLoading,
  error,
  onAdd,
  onCancel,
}: {
  standIns: StandIn[];
  isLoading: boolean;
  error: Error | null;
  onAdd: () => void;
  onCancel: (id: string) => Promise<void>;
}) {
  const stateTone = (s: StandIn["state"]): "ok" | "warn" | "neutral" | "danger" => {
    if (s === "active") return "ok";
    if (s === "planned") return "warn";
    return "neutral";
  };

  return (
    <Card className="mt-6">
      <CardHeader className="flex-wrap gap-3">
        <div>
          <h2 className="text-base font-semibold">Stand-ins</h2>
          <p className="text-xs text-muted">
            When someone is away, their stand-in receives their notices and can act with their roles (admin is capped at finance) for the dates set.
          </p>
        </div>
        <Button size="sm" onClick={onAdd}>
          <Plus className="h-4 w-4" aria-hidden /> Add a stand-in
        </Button>
      </CardHeader>
      <CardBody className="p-0">
        {error && <p className="p-5 text-sm text-danger">{error.message}</p>}
        {isLoading && <p className="p-5 text-sm text-muted">Loading…</p>}
        {!isLoading && !error && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted">
                  <th className="px-5 py-3 font-medium">Away person</th>
                  <th className="px-3 py-3 font-medium">Stand-in</th>
                  <th className="px-3 py-3 font-medium">Dates</th>
                  <th className="px-3 py-3 font-medium">Note</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 text-right font-medium"></th>
                </tr>
              </thead>
              <tbody>
                {standIns.map((s) => (
                  <tr key={s.id} className={cn("border-b border-border last:border-0", s.cancelled && "opacity-60")}>
                    <td className="px-5 py-3">
                      <div className="font-medium">{s.personName || s.person}</div>
                      {s.personName && <div className="text-xs text-muted">{s.person}</div>}
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-medium">{s.standInName || s.standIn}</div>
                      {s.standInName && <div className="text-xs text-muted">{s.standIn}</div>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 tabular-nums text-muted">
                      {s.startsOn} → {s.endsOn}
                    </td>
                    <td className="px-3 py-3 text-muted">{s.note || "—"}</td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <Badge tone={stateTone(s.state)} className="capitalize">
                        {s.state}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right">
                      {!s.cancelled && s.state !== "ended" && (
                        <Button variant="secondary" size="sm" onClick={() => void onCancel(s.id)}>
                          Cancel
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
                {!standIns.length && (
                  <tr>
                    <td colSpan={6} className="px-5 py-8 text-center text-sm text-muted">
                      No current or upcoming stand-ins.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

function AddStandInDialog({
  open,
  onOpenChange,
  colleagues,
  myEmail,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  colleagues: { email: string; name: string; title: string }[];
  myEmail: string;
  onSaved: () => Promise<void>;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const [person, setPerson] = useState(myEmail);
  const [standIn, setStandIn] = useState("");
  const [startsOn, setStartsOn] = useState(today);
  const [endsOn, setEndsOn] = useState(today);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setPerson(myEmail || colleagues[0]?.email || "");
      setStandIn("");
      setStartsOn(today);
      setEndsOn(today);
      setNote("");
      setError("");
    }
  }, [open, myEmail, colleagues, today]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api("POST /api/stand-ins", { body: { person, standIn, startsOn, endsOn, note } });
      onOpenChange(false);
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Add a stand-in" description="Set someone to cover notices and approvals while a colleague is away (up to 3 months).">
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <Field label="Person who is away" htmlFor="si-person">
          <Select id="si-person" value={person} onChange={(e) => setPerson(e.target.value)}>
            {colleagues.map((c) => (
              <option key={c.email} value={c.email}>
                {c.name ? `${c.name} (${c.email})` : c.email}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Who stands in" htmlFor="si-standin">
          <Select id="si-standin" required value={standIn} onChange={(e) => setStandIn(e.target.value)}>
            <option value="">Choose a colleague…</option>
            {colleagues
              .filter((c) => c.email !== person)
              .map((c) => (
                <option key={c.email} value={c.email}>
                  {c.name ? `${c.name} (${c.email})` : c.email}
                </option>
              ))}
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="First day away" htmlFor="si-start">
            <Input id="si-start" type="date" required value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
          </Field>
          <Field label="Last day away" htmlFor="si-end">
            <Input id="si-end" type="date" required value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
          </Field>
        </div>
        <Field label="Note (optional)" htmlFor="si-note">
          <Input id="si-note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Annual leave" />
        </Field>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="cx-actions flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Set stand-in"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

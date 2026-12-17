import type { DepartmentsView, OrgView } from "@finance-desk/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Building2, Network, Plus, Wrench, Workflow } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { ActionMenu, EmptyState, PageBody, PageHeader, PageShell } from "@/components/layout";
import { OrgCanvas, type CanvasNode } from "@/components/org/OrgCanvas";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { TableSkeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/hr/organogram")({ component: OrganogramPage });

type Mode = "structure" | "people";

const ACCENT = { holding: "#b08a18", company: "#2198b0", service: "#6d5ce8", component: "#1f9d68", team: "#8a97a8" };

const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

/** Holding, companies, their Service and Component units, then teams. */
type Act = { addUnit: (type: "service" | "component", companyId: string, parent?: { id: string; name: string }) => void; removeCompany: (id: string, name: string) => void };

function structureNodes(org: OrgView, departments: DepartmentsView, act: Act): CanvasNode[] {
  const nodes: CanvasNode[] = [];
  const holder = (unitId: string) => {
    const office = org.offices.find((o) => o.unitId === unitId && o.holder && ["ceo", "company_md", "component_manager", "board_chair"].includes(o.kind));
    return office?.holder ? `${office.holder.name || office.holder.email}, ${office.title}` : "";
  };
  const keeps = new Set(departments.companies.filter((c) => c.canEdit).map((c) => c.id));
  for (const e of org.entities.filter((x) => x.active)) {
    const company = e.kind === "subsidiary";
    const menu: CanvasNode["menu"] = [];
    if (company && keeps.has(e.id)) menu.push({ label: "Add a service unit", onSelect: () => act.addUnit("service", e.id) }, { label: "Add a component unit", onSelect: () => act.addUnit("component", e.id) });
    if (company) menu.push({ label: "Remove from the group", danger: true, onSelect: () => act.removeCompany(e.id, e.name) });
    nodes.push({ id: e.id, parentId: e.parentId, title: e.name, subtitle: holder(e.id), tag: e.kind === "holding" ? "Holding company" : company ? "Company" : "Not yet a component unit", accent: e.kind === "holding" ? ACCENT.holding : ACCENT.company, menu });
  }
  for (const c of departments.companies) {
    for (const [type, label] of [["service", "Service units"], ["component", "Component units"]] as const) {
      const tops = c.departments.filter((d) => !d.parentId && d.type === type);
      if (!tops.length) continue;
      const group = `${c.id}:${type}`;
      nodes.push({ id: group, parentId: c.id, title: label, subtitle: c.name, accent: ACCENT[type] });
      for (const d of tops) {
        nodes.push({ id: d.id, parentId: group, title: d.name, subtitle: [d.headName, people(d.members.length)].filter(Boolean).join(" · "), tag: type === "service" ? "Service unit" : "Component unit", accent: ACCENT[type], menu: c.canEdit ? [{ label: "Add a team", onSelect: () => act.addUnit(type, c.id, { id: d.id, name: d.name }) }] : undefined });
        for (const t of c.departments.filter((x) => x.parentId === d.id)) {
          nodes.push({ id: t.id, parentId: d.id, title: t.name, subtitle: [t.headName, people(t.members.length)].filter(Boolean).join(" · "), tag: "Team", accent: ACCENT.team });
        }
      }
    }
  }
  return nodes;
}

/** Who reports to whom, from each person's line manager. */
function peopleNodes(org: OrgView): CanvasNode[] {
  const lines = org.lines.filter((l) => l.line === "operational");
  const managerOf = new Map(lines.map((l) => [l.email.toLowerCase(), l.manager.toLowerCase()]));
  const inChart = new Set(lines.flatMap((l) => [l.email.toLowerCase(), l.manager.toLowerCase()]));
  const info = new Map(org.people.map((p) => [p.email.toLowerCase(), p]));
  const names = new Map(lines.flatMap((l) => [[l.manager.toLowerCase(), l.managerName] as const, [l.email.toLowerCase(), l.name] as const]));
  // A loop in the lines would hang the layout: cut it where it closes.
  const loops = (start: string) => {
    const seen = new Set([start]);
    for (let at = managerOf.get(start); at; at = managerOf.get(at)) {
      if (at === start) return true;
      if (seen.has(at)) return false;
      seen.add(at);
    }
    return false;
  };
  return [...inChart].map((email) => {
    const p = info.get(email);
    return { id: email, parentId: loops(email) ? null : (managerOf.get(email) ?? null), title: p?.name || names.get(email) || email, subtitle: p?.title ?? "" };
  });
}

function OrganogramPage() {
  const qc = useQueryClient();
  const [mode, setMode] = useState<Mode>("structure");
  const [adding, setAdding] = useState<null | { kind: "company" } | { kind: "unit"; type: "service" | "component"; companyId?: string; parent?: { id: string; name: string } }>(null);
  const [removing, setRemoving] = useState<null | { id: string; name: string }>(null);
  const org = useQuery({ queryKey: ["org"], queryFn: () => api("GET /api/org") });
  const departments = useQuery({ queryKey: ["departments"], queryFn: () => api("GET /api/departments") });
  const nodes = useMemo(() => {
    if (!org.data) return [];
    if (mode === "people") return peopleNodes(org.data);
    return departments.data ? structureNodes(org.data, departments.data, { addUnit: (type, companyId, parent) => setAdding({ kind: "unit", type, companyId, parent }), removeCompany: (id, name) => setRemoving({ id, name }) }) : [];
  }, [mode, org.data, departments.data]);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["org"] }), qc.invalidateQueries({ queryKey: ["departments"] }), qc.invalidateQueries({ queryKey: ["units"] })]);
  const canAdd = Boolean(departments.data?.companies.some((c) => c.canEdit)) || Boolean(org.data?.keeps.length);
  const loading = org.isLoading || departments.isLoading;
  const error = (org.error ?? departments.error) as Error | null;

  return (
    <PageShell>
      <PageHeader
        icon={<Network />}
        title="Organogram"
        actions={
          mode === "structure" && canAdd ? (
            <ActionMenu
              label="Add a card"
              icon={<Plus className="h-4 w-4" aria-hidden />}
              items={[
                { label: "Company", description: "A company in the group, under the holding company", icon: <Building2 />, onSelect: () => setAdding({ kind: "company" }) },
                { label: "Service unit", description: "Finance, HR, Procurement and other shared services", icon: <Wrench />, onSelect: () => setAdding({ kind: "unit", type: "service" }) },
                { label: "Component unit", description: "A part of a company that serves clients", icon: <Workflow />, onSelect: () => setAdding({ kind: "unit", type: "component" }) },
              ]}
            />
          ) : undefined
        }
        tabs={
          <SectionTabs<Mode>
            label="Chart"
            value={mode}
            onChange={setMode}
            items={[
              { id: "structure", label: "Structure" },
              { id: "people", label: "People" },
            ]}
          />
        }
      />
      <PageBody>
        {error && <p className="text-sm text-danger">{error.message}</p>}
        {loading && <TableSkeleton rows={6} />}
        {!loading && !error && (
          <div className="flex h-[calc(100vh-230px)] min-h-[480px] flex-col">
            <OrgCanvas key={mode} storageKey={`centra.organogram.${mode}`} nodes={nodes} empty={<EmptyState title={mode === "people" ? "No reporting lines yet" : "Nothing to show"} />} />
          </div>
        )}
      </PageBody>
      {adding?.kind === "company" && org.data && <AddCompanyDialog org={org.data} onClose={() => setAdding(null)} onSaved={async () => { setAdding(null); await refresh(); }} />}
      {adding?.kind === "unit" && departments.data && <AddUnitDialog view={departments.data} adding={adding} onClose={() => setAdding(null)} onSaved={async () => { setAdding(null); await refresh(); }} />}
      {removing && <RemoveCompanyDialog target={removing} onClose={() => setRemoving(null)} onSaved={async () => { setRemoving(null); await refresh(); }} />}
    </PageShell>
  );
}

function AddCompanyDialog({ org, onClose, onSaved }: { org: OrgView; onClose: () => void; onSaved: () => Promise<void> }) {
  const holding = org.entities.find((e) => e.kind === "holding" && e.active);
  const [name, setName] = useState("");
  const [legalName, setLegalName] = useState("");
  const [prefix, setPrefix] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!holding) return;
    setBusy(true);
    setErr("");
    try {
      const made = await api("POST /api/units", { body: { parentId: holding.id, name, prefix, legalName: legalName || null } });
      toast(`${made.name} is now a company in the group.`);
      await onSaved();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(v) => !v && !busy && onClose()} title="Add a company" description={`A company under ${holding?.name ?? "the holding company"}. It has its own books, people and units. You can remove it from the group later; its records stay.`}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name" htmlFor="co-name">
          <Input id="co-name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        <Field label="Legal name (optional)" htmlFor="co-legal">
          <Input id="co-legal" maxLength={120} value={legalName} onChange={(e) => setLegalName(e.target.value)} placeholder="As registered, e.g. Salvation Limited" />
        </Field>
        <Field label="Prefix" htmlFor="co-prefix" hint="2 to 5 capital letters, used on document numbers">
          <Input id="co-prefix" required minLength={2} maxLength={5} value={prefix} onChange={(e) => setPrefix(e.target.value.toUpperCase())} className="w-28 uppercase" />
        </Field>
        {err && <p className="text-sm text-danger">{err}</p>}
        <div className="cx-actions flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" disabled={busy || !name.trim() || prefix.length < 2}>{busy ? "Adding…" : "Add the company"}</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** A service unit, a component unit, or (with a parent) a team under one. */
function AddUnitDialog({ view, adding, onClose, onSaved }: { view: DepartmentsView; adding: { type: "service" | "component"; companyId?: string; parent?: { id: string; name: string } }; onClose: () => void; onSaved: () => Promise<void> }) {
  const companies = view.companies.filter((c) => c.canEdit);
  const [companyId, setCompanyId] = useState(adding.companyId ?? companies[0]?.id ?? "");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const what = adding.parent ? "team" : adding.type === "service" ? "service unit" : "component unit";
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api("POST /api/departments", { body: { entityId: companyId, type: adding.parent ? "team" : adding.type, name, parentId: adding.parent?.id } });
      toast(`${name} added as a ${what}.`);
      await onSaved();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(v) => !v && !busy && onClose()} title={adding.parent ? `Add a team to ${adding.parent.name}` : `Add a ${what}`} description={adding.parent ? undefined : adding.type === "service" ? "A shared service that supports the company, such as Finance or HR." : "A part of the company that serves clients and earns for it."}>
      <form onSubmit={submit} className="space-y-4">
        {!adding.companyId && (
          <Field label="Company" htmlFor="unit-company">
            <Select id="unit-company" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Name" htmlFor="unit-name">
          <Input id="unit-name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        {err && <p className="text-sm text-danger">{err}</p>}
        <div className="cx-actions flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" disabled={busy || !name.trim() || !companyId}>{busy ? "Adding…" : `Add the ${what}`}</Button>
        </div>
      </form>
    </Dialog>
  );
}

function RemoveCompanyDialog({ target, onClose, onSaved }: { target: { id: string; name: string }; onClose: () => void; onSaved: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const confirm = async () => {
    setBusy(true);
    setErr("");
    try {
      await api("PUT /api/units/:id", { params: { id: target.id }, body: { active: false } });
      toast(`${target.name} is no longer in the group.`);
      await onSaved();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(v) => !v && !busy && onClose()} title={`Remove ${target.name} from the group?`} description="The company leaves the chart and the company list. Its invoices, people and records stay, and an admin can switch it back on in People and access.">
      {err && <p className="mb-3 text-sm text-danger">{err}</p>}
      <div className="cx-actions flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="danger" onClick={confirm} disabled={busy}>{busy ? "Removing…" : "Remove it"}</Button>
      </div>
    </Dialog>
  );
}

import type { DepartmentsView, OrgView } from "@finance-desk/contracts";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Network } from "lucide-react";
import { useMemo, useState } from "react";
import { EmptyState, PageBody, PageHeader, PageShell } from "@/components/layout";
import { OrgCanvas, type CanvasNode } from "@/components/org/OrgCanvas";
import { SectionTabs } from "@/components/ui/section-tabs";
import { TableSkeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";

export const Route = createFileRoute("/_app/hr/organogram")({ component: OrganogramPage });

type Mode = "structure" | "people";

const ACCENT = { holding: "#b08a18", company: "#2198b0", service: "#6d5ce8", component: "#1f9d68", team: "#8a97a8" };

const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

/** Holding, companies, their Service and Component units, then teams. */
function structureNodes(org: OrgView, departments: DepartmentsView): CanvasNode[] {
  const nodes: CanvasNode[] = [];
  const holder = (unitId: string) => {
    const office = org.offices.find((o) => o.unitId === unitId && o.holder && ["ceo", "company_md", "component_manager", "board_chair"].includes(o.kind));
    return office?.holder ? `${office.holder.name || office.holder.email}, ${office.title}` : "";
  };
  for (const e of org.entities.filter((x) => x.active)) {
    nodes.push({ id: e.id, parentId: e.parentId, title: e.name, subtitle: holder(e.id), tag: e.kind === "holding" ? "Holding company" : e.kind === "subsidiary" ? "Company" : "Not yet a department", accent: e.kind === "holding" ? ACCENT.holding : ACCENT.company });
  }
  for (const c of departments.companies) {
    for (const [type, label] of [["service", "Service units"], ["component", "Component units"]] as const) {
      const tops = c.departments.filter((d) => !d.parentId && d.type === type);
      if (!tops.length) continue;
      const group = `${c.id}:${type}`;
      nodes.push({ id: group, parentId: c.id, title: label, subtitle: c.name, accent: ACCENT[type] });
      for (const d of tops) {
        nodes.push({ id: d.id, parentId: group, title: d.name, subtitle: [d.headName, people(d.members.length)].filter(Boolean).join(" · "), tag: type === "service" ? "Service unit" : "Component unit", accent: ACCENT[type] });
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
  const [mode, setMode] = useState<Mode>("structure");
  const org = useQuery({ queryKey: ["org"], queryFn: () => api("GET /api/org") });
  const departments = useQuery({ queryKey: ["departments"], queryFn: () => api("GET /api/departments") });
  const nodes = useMemo(() => {
    if (!org.data) return [];
    if (mode === "people") return peopleNodes(org.data);
    return departments.data ? structureNodes(org.data, departments.data) : [];
  }, [mode, org.data, departments.data]);
  const loading = org.isLoading || departments.isLoading;
  const error = (org.error ?? departments.error) as Error | null;

  return (
    <PageShell>
      <PageHeader
        icon={<Network />}
        title="Organogram"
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
    </PageShell>
  );
}

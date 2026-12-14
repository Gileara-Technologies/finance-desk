import type { ProcPolicy } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { FileSearch, Scale, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { FilterBar, PageBody, PageHeader, PageShell } from "@/components/layout";
import { SettingsLayout, type SettingsNavGroup } from "@/components/layout/SettingsLayout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { TableSkeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { cedis, day, usePolicy, useProcOptions } from "@/lib/procurement";

export const Route = createFileRoute("/_app/procurement/policy")({ component: Policy });

const SOURCE = {
  company: "Set for this company",
  group: "Taken from the group",
  default: "Centra's starting policy",
} as const;

type Row = {
  label: string;
  hint?: string;
  get: (p: ProcPolicy) => string | number;
  set: (p: ProcPolicy, v: string) => ProcPolicy;
  money?: boolean;
};

const int = (v: string) => Math.max(0, Math.round(Number(v) || 0));

type PolicyTab = "thresholds" | "sourcing" | "compliance";

/** Every number the procurement rules use, grouped as the written policy groups them. */
const GROUPS: { tab: PolicyTab; title: string; note: string; rows: Row[] }[] = [
  {
    tab: "thresholds",
    title: "Value bands",
    note: "The estimated value of a requisition sets its band. Above the medium limit is the large band.",
    rows: [
      { label: "Micro (petty cash) up to", money: true, get: (p) => p.bands.micro, set: (p, v) => ({ ...p, bands: { ...p.bands, micro: v } }) },
      { label: "Small up to", money: true, get: (p) => p.bands.small, set: (p, v) => ({ ...p, bands: { ...p.bands, small: v } }) },
      { label: "Medium up to", money: true, get: (p) => p.bands.medium, set: (p, v) => ({ ...p, bands: { ...p.bands, medium: v } }) },
    ],
  },
  {
    tab: "thresholds",
    title: "Competition",
    note: "The least number of quotes or bids, and of evaluators. Fewer responsive bids sends the award down the stricter direct-award chain.",
    rows: [
      { label: "Quotes, small band", get: (p) => p.minQuotes.small, set: (p, v) => ({ ...p, minQuotes: { ...p.minQuotes, small: int(v) } }) },
      { label: "Quotes, medium band", get: (p) => p.minQuotes.medium, set: (p, v) => ({ ...p, minQuotes: { ...p.minQuotes, medium: int(v) } }) },
      { label: "Bids, large band", get: (p) => p.minQuotes.large, set: (p, v) => ({ ...p, minQuotes: { ...p.minQuotes, large: int(v) } }) },
      { label: "Evaluation panel, medium band", get: (p) => p.panel.medium, set: (p, v) => ({ ...p, panel: { ...p.panel, medium: int(v) } }) },
      { label: "Evaluation panel, large band", get: (p) => p.panel.large, set: (p, v) => ({ ...p, panel: { ...p.panel, large: int(v) } }) },
    ],
  },
  {
    tab: "sourcing",
    title: "Requests for proposal",
    note: "Quality and cost weights must add up to 100. Proposals under the pass mark are not priced.",
    rows: [
      { label: "Quality weight (%)", get: (p) => p.rfp.quality, set: (p, v) => ({ ...p, rfp: { ...p.rfp, quality: int(v) } }) },
      { label: "Cost weight (%)", get: (p) => p.rfp.cost, set: (p, v) => ({ ...p, rfp: { ...p.rfp, cost: int(v) } }) },
      { label: "Technical pass mark", get: (p) => p.rfp.passMark, set: (p, v) => ({ ...p, rfp: { ...p.rfp, passMark: int(v) } }) },
    ],
  },
  {
    tab: "sourcing",
    title: "Suppliers",
    note: "Awards at or above this value need a current GRA tax clearance and SSNIT clearance.",
    rows: [
      { label: "Clearances needed from", money: true, get: (p) => p.clearanceFrom, set: (p, v) => ({ ...p, clearanceFrom: v }) },
      { label: "Warn of lapsing clearance (days)", get: (p) => p.clearanceWarnDays, set: (p, v) => ({ ...p, clearanceWarnDays: int(v) }) },
      { label: "Gift and hospitality limit", money: true, get: (p) => p.giftLimit, set: (p, v) => ({ ...p, giftLimit: v }) },
    ],
  },
  {
    tab: "compliance",
    title: "Controls",
    note: "Splitting looks back this many days for similar requisitions. Invoices within the tolerance of the order and receipt pass the three-way match.",
    rows: [
      { label: "Split-purchase look-back (days)", get: (p) => p.splitDays, set: (p, v) => ({ ...p, splitDays: int(v) }) },
      { label: "Match tolerance (%)", get: (p) => p.tolerancePercent, set: (p, v) => ({ ...p, tolerancePercent: v }) },
      { label: "Match tolerance (GHS)", money: true, get: (p) => p.toleranceAmount, set: (p, v) => ({ ...p, toleranceAmount: v }) },
      { label: "Emergency purchase to be regularised within (days)", get: (p) => p.emergencyDays, set: (p, v) => ({ ...p, emergencyDays: int(v) }) },
    ],
  },
  {
    tab: "compliance",
    title: "Frameworks and records",
    note: "Standard duration, renewal reminders, and statutory retention periods.",
    rows: [
      { label: "Usual framework length (months)", get: (p) => p.frameworkMonths, set: (p, v) => ({ ...p, frameworkMonths: int(v) }) },
      { label: "Warn before a framework ends (days)", get: (p) => p.frameworkWarnDays, set: (p, v) => ({ ...p, frameworkWarnDays: int(v) }) },
      { label: "Keep records for (years)", get: (p) => p.retentionYears, set: (p, v) => ({ ...p, retentionYears: int(v) }) },
    ],
  },
];

const POLICY_NAV_GROUPS: SettingsNavGroup[] = [
  {
    heading: "Policy",
    items: [
      { id: "thresholds", label: "Thresholds & methods", icon: <Scale /> },
      { id: "sourcing", label: "Sourcing & suppliers", icon: <FileSearch /> },
      { id: "compliance", label: "Controls & compliance", icon: <ShieldCheck /> },
    ],
  },
];

/** Focused single-column section header inside SettingsLayout. */
function SettingsSection({
  title,
  description,
  action,
  first = false,
  children,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  first?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={cn("space-y-5", !first && "mt-8 border-t border-border pt-7")}>
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border/70 pb-4">
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-text">{title}</h2>
          {description && <p className="text-[12.5px] leading-relaxed text-muted">{description}</p>}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      <div className="min-w-0 space-y-4">{children}</div>
    </section>
  );
}

function Policy() {
  const options = useProcOptions().data;
  const companies = [...new Map((options?.units ?? []).map((u) => [u.legalId, options?.units.find((x) => x.id === u.legalId)?.name ?? u.name])).entries()];
  const [entityId, setEntityId] = useState("");
  const [activeTab, setActiveTab] = useState<PolicyTab>("thresholds");
  const chosen = entityId || companies[0]?.[0] || "";
  const { data, isLoading, error } = usePolicy(chosen);
  const [draft, setDraft] = useState<ProcPolicy | null>(null);
  useEffect(() => setDraft(data?.policy ?? null), [data]);
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (p: ProcPolicy) => api("PUT /api/procurement/policy/:entityId", { params: { entityId: chosen }, body: p }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["proc"] }),
  });
  const p = draft ?? data?.policy;
  const edit = Boolean(data?.canEdit);
  const visibleGroups = GROUPS.filter((g) => g.tab === activeTab);

  return (
    <PageShell>
      <PageHeader
        title="Procurement policy"
        subtitle="Thresholds, sourcing rules, and compliance controls per company."
        icon={<SlidersHorizontal />}
        badge={data ? <Badge>{SOURCE[data.source]}</Badge> : undefined}
      />
      <PageBody>
        <FilterBar
          actions={
            data?.updatedAt ? (
              <span className="text-xs text-muted">
                Changed by {data.updatedBy} on {day(data.updatedAt)}
              </span>
            ) : undefined
          }
        >
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="pol-co" className="text-xs font-medium text-muted">
              Company
            </label>
            <Select id="pol-co" className="h-8 w-auto" value={chosen} onChange={(e) => setEntityId(e.target.value)}>
              {companies.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </div>
        </FilterBar>

        {isLoading && <TableSkeleton rows={5} />}
        {error && (
          <p role="alert" className="rounded-lg border border-danger/30 bg-danger-bg px-4 py-3 text-sm text-danger">
            {error.message}
          </p>
        )}

        {p && (
          <SettingsLayout
            title="Procurement policy sections"
            groups={POLICY_NAV_GROUPS}
            activeId={activeTab}
            onSelect={(id) => setActiveTab(id as PolicyTab)}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                save.mutate(p);
              }}
              className="space-y-6"
            >
              {visibleGroups.map((g, idx) => (
                <SettingsSection key={g.title} title={g.title} description={g.note || undefined} first={idx === 0}>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {g.rows.map((r) =>
                      edit ? (
                        <Field key={r.label} label={r.label} htmlFor={`pol-${r.label}`}>
                          <Input
                            id={`pol-${r.label}`}
                            inputMode="decimal"
                            className="tabular-nums"
                            value={String(r.get(p))}
                            onChange={(e) => setDraft(r.set(p, e.target.value))}
                          />
                        </Field>
                      ) : (
                        <div key={r.label} className="border-b border-border/60 pb-2.5 text-sm">
                          <p className="text-xs text-muted">{r.label}</p>
                          <p className="mt-0.5 font-medium tabular-nums">
                            {r.money ? cedis(String(r.get(p))) : r.get(p)}
                          </p>
                        </div>
                      ),
                    )}
                  </div>
                </SettingsSection>
              ))}

              {edit ? (
                <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border/70 pt-5">
                  {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
                  {save.isSuccess && !save.isPending && <p className="text-sm text-success">Saved.</p>}
                  <Button type="submit" disabled={save.isPending} loading={save.isPending}>
                    Save for this company
                  </Button>
                </div>
              ) : (
                <p className="border-t border-border/70 pt-5 text-sm text-muted">
                  Only the Procurement team or an Admin of this company can change it.
                </p>
              )}
            </form>
          </SettingsLayout>
        )}
      </PageBody>
    </PageShell>
  );
}

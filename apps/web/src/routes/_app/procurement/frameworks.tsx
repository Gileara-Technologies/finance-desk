import { PROC_CATEGORY_LABEL, ProcCategory } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertTriangle, FileSignature, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { EmptyState, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { TableSkeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { STATUS_TONE, cedis, day, today, useFrameworks, useProcOptions, useSuppliers } from "@/lib/procurement";

export const Route = createFileRoute("/_app/procurement/frameworks")({ component: Frameworks });

/** Framework agreements: their terms, what has been called off and what is left. */
function Frameworks() {
  const { data, isLoading, error } = useFrameworks();
  const [adding, setAdding] = useState(false);

  const stats = useMemo(() => {
    const list = data?.frameworks ?? [];
    const live = list.filter((f) => f.live).length;
    const totalRemaining = list.reduce((sum, f) => sum + (Number(f.remaining) || 0), 0);
    const warnings = list.reduce((sum, f) => sum + f.warnings.length, 0);
    return { total: list.length, live, totalRemaining, warnings };
  }, [data]);

  return (
    <PageShell>
      <PageHeader
        title="Framework agreements"
        subtitle="Agreements competed once, with rates, a per-order limit and a ceiling. Orders under them are call-offs, with no new competition."
        icon={<FileSignature />}
        actions={
          data?.team ? (
            <Button size="sm" variant="primary" onClick={() => setAdding(true)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Record agreement
            </Button>
          ) : undefined
        }
      />
      <PageBody flush>
        {isLoading && <TableSkeleton rows={4} />}
        {error && (
          <p role="alert" className="rounded-lg border border-danger/30 bg-danger-bg px-4 py-3 text-sm text-danger">
            {error.message}
          </p>
        )}
        {data && (
          <>
            <StatStrip cols={4}>
              <MetricTile label="Agreements" value={stats.total} />
              <MetricTile label="In force" value={stats.live} tone={stats.live ? "ok" : "default"} />
              <MetricTile label="Remaining ceiling" value={cedis(stats.totalRemaining.toFixed(2))} tone="accent" />
              <MetricTile label="Alerts" value={stats.warnings} tone={stats.warnings ? "warn" : "default"} />
            </StatStrip>

            <FlatSection
              title="Agreements"
              icon={<FileSignature />}
              badge={<Badge>{data.frameworks.length}</Badge>}
            >
              {data.frameworks.length === 0 ? (
                <div className="py-6">
                  <EmptyState
                    compact
                    icon={<FileSignature />}
                    title="No framework agreements yet"
                    description="An RFQ, tender or RFP can set one up at award."
                    action={
                      data.team ? (
                        <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Record an existing agreement
                        </Button>
                      ) : undefined
                    }
                  />
                </div>
              ) : (
                <ul className="divide-y divide-border">
                  {data.frameworks.map((f) => {
                    const pct = Math.min(100, (Number(f.used) / Math.max(1, Number(f.ceiling))) * 100);
                    return (
                      <li key={f.id} className="grid gap-1.5 py-4 text-sm transition-colors hover:bg-surface-2/30">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs text-muted">{f.number}</span>
                            <span className="font-medium text-text">{f.title}</span>
                            <Badge tone={f.live ? "ok" : STATUS_TONE[f.status]}>
                              {f.live ? "In force" : f.status === "active" ? "Not in force" : f.status}
                            </Badge>
                            <Badge>{PROC_CATEGORY_LABEL[f.category]}</Badge>
                          </p>
                          {f.eventId && (
                            <Link
                              to="/procurement/sourcing/$id"
                              params={{ id: f.eventId }}
                              className="text-xs font-medium text-accent hover:underline"
                            >
                              View competition
                            </Link>
                          )}
                        </div>
                        <p className="text-xs text-muted">
                          {f.supplierName} · {f.entityName} · {day(f.startsOn)} to {day(f.endsOn)} · up to{" "}
                          <span className="tabular-nums font-medium text-text">{cedis(f.perOrder)}</span> per order
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-3">
                          <div className="h-2 w-48 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
                            <div className="h-full bg-accent transition-all" style={{ width: `${pct}%` }} />
                          </div>
                          <span className="text-xs tabular-nums text-muted">
                            <span className="font-medium text-text">{cedis(f.used)}</span> of {cedis(f.ceiling)} called off ({f.callOffs}),{" "}
                            <span className="font-medium text-text">{cedis(f.remaining)}</span> left
                          </span>
                        </div>
                        {f.warnings.map((w) => (
                          <p key={w} className="flex items-center gap-1.5 text-xs text-warn">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> {w}
                          </p>
                        ))}
                        {f.rates && <p className="whitespace-pre-line text-xs text-muted">{f.rates}</p>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </FlatSection>
          </>
        )}
        {adding && <AddFramework onClose={() => setAdding(false)} />}
      </PageBody>
    </PageShell>
  );
}

function AddFramework({ onClose }: { onClose: () => void }) {
  const options = useProcOptions().data;
  const companies = [...new Set((options?.units ?? []).filter((u) => u.team).map((u) => u.legalId))];
  const [entityId, setEntityId] = useState(companies[0] ?? "");
  const chosenEntityId = entityId || companies[0] || "";
  const suppliers = (useSuppliers(chosenEntityId, Boolean(chosenEntityId)).data?.suppliers ?? []).filter(
    (s) => s.status === "approved",
  );
  const [v, setV] = useState({
    supplierId: "",
    category: "goods" as ProcCategory,
    title: "",
    startsOn: today(),
    endsOn: "",
    perOrder: "",
    ceiling: "",
    rates: "",
  });
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => api("POST /api/procurement/frameworks", { body: { entityId: chosenEntityId, ...v } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["proc"] });
      onClose();
    },
  });

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title="Record an existing framework agreement"
      description="For an agreement already signed with an approved supplier. New ones are set up through an RFQ, tender or RFP."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="add-framework-form" variant="primary" loading={save.isPending}>
            Record agreement
          </Button>
        </>
      }
    >
      <form
        id="add-framework-form"
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label="Company" htmlFor="fa-co">
          <Select
            id="fa-co"
            value={chosenEntityId}
            onChange={(e) => {
              setEntityId(e.target.value);
              setV((cur) => ({ ...cur, supplierId: "" }));
            }}
          >
            {companies.map((id) => (
              <option key={id} value={id}>
                {options?.units.find((u) => u.id === id)?.name ?? id}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Supplier" htmlFor="fa-sup">
          <Select id="fa-sup" value={v.supplierId} onChange={(e) => setV({ ...v, supplierId: e.target.value })} required>
            <option value="">Choose an approved supplier…</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Title" htmlFor="fa-title">
          <Input id="fa-title" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} required />
        </Field>
        <Field label="Category" htmlFor="fa-cat">
          <Select id="fa-cat" value={v.category} onChange={(e) => setV({ ...v, category: e.target.value as ProcCategory })}>
            {ProcCategory.options.map((c) => (
              <option key={c} value={c}>
                {PROC_CATEGORY_LABEL[c]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Starts" htmlFor="fa-start">
          <Input id="fa-start" type="date" value={v.startsOn} onChange={(e) => setV({ ...v, startsOn: e.target.value })} required />
        </Field>
        <Field label="Ends" htmlFor="fa-end">
          <Input id="fa-end" type="date" value={v.endsOn} onChange={(e) => setV({ ...v, endsOn: e.target.value })} required />
        </Field>
        <Field label="Per-order limit (GHS)" htmlFor="fa-per">
          <Input id="fa-per" inputMode="decimal" className="tabular-nums" value={v.perOrder} onChange={(e) => setV({ ...v, perOrder: e.target.value })} required />
        </Field>
        <Field label="Ceiling (GHS)" htmlFor="fa-ceil">
          <Input id="fa-ceil" inputMode="decimal" className="tabular-nums" value={v.ceiling} onChange={(e) => setV({ ...v, ceiling: e.target.value })} required />
        </Field>
        <Field label="Rates or price schedule" htmlFor="fa-rates" className="sm:col-span-2">
          <Textarea id="fa-rates" rows={3} value={v.rates} onChange={(e) => setV({ ...v, rates: e.target.value })} />
        </Field>
        {save.error && (
          <p role="alert" className="text-sm text-danger sm:col-span-2">
            {save.error.message}
          </p>
        )}
      </form>
    </Dialog>
  );
}

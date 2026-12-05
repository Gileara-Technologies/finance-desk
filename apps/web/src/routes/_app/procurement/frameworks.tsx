import { PROC_CATEGORY_LABEL, ProcCategory } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertTriangle, Plus } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { api } from "@/lib/api";
import { STATUS_TONE, cedis, day, today, useFrameworks, useProcOptions, useSuppliers } from "@/lib/procurement";

export const Route = createFileRoute("/_app/procurement/frameworks")({ component: Frameworks });

/** Framework agreements: their terms, what has been called off and what is left. */
function Frameworks() {
  const { data, isLoading, error } = useFrameworks();
  const [adding, setAdding] = useState(false);
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Framework agreements</h1>
          <p className="mt-1 text-sm text-muted">Agreements competed once, with rates, a per-order limit and a ceiling. Orders under them are call-offs, with no new competition.</p>
        </div>
        <div className="cx-actions">
          {data?.team && (
            <Button variant="secondary" onClick={() => setAdding(true)}>
              <Plus className="h-4 w-4" /> Record an existing agreement
            </Button>
          )}
        </div>
      </div>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle>Agreements</CardTitle>
            <span className="text-sm text-muted">{data.frameworks.length}</span>
          </CardHeader>
          {data.frameworks.length === 0 && <p className="px-5 pb-4 text-sm text-muted">None yet. An RFQ, tender or RFP can set one up at award.</p>}
          <ul>
            {data.frameworks.map((f) => (
              <li key={f.id} className="grid gap-1 border-b border-border px-5 py-3 text-sm last:border-0">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-muted">{f.number}</span>
                  <span className="font-medium">{f.title}</span>
                  <Badge tone={f.live ? "ok" : STATUS_TONE[f.status]}>{f.live ? "In force" : f.status === "active" ? "Not in force" : f.status}</Badge>
                  <Badge>{PROC_CATEGORY_LABEL[f.category]}</Badge>
                </p>
                <p className="text-muted">
                  {f.supplierName} · {f.entityName} · {day(f.startsOn)} to {day(f.endsOn)} · up to {cedis(f.perOrder)} per order
                </p>
                <div className="flex items-center gap-3">
                  <div className="h-2 w-48 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                    <div className="h-full bg-accent" style={{ width: `${Math.min(100, (Number(f.used) / Math.max(1, Number(f.ceiling))) * 100)}%` }} />
                  </div>
                  <span>
                    {cedis(f.used)} of {cedis(f.ceiling)} called off ({f.callOffs}), {cedis(f.remaining)} left
                  </span>
                </div>
                {f.warnings.map((w) => (
                  <p key={w} className="flex items-center gap-1 text-xs text-warn">
                    <AlertTriangle className="h-3.5 w-3.5" /> {w}
                  </p>
                ))}
                {f.rates && <p className="whitespace-pre-line text-xs text-muted">{f.rates}</p>}
                {f.eventId && (
                  <Link to="/procurement/sourcing/$id" params={{ id: f.eventId }} className="text-xs text-accent hover:underline">
                    The competition that set it up
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {adding && <AddFramework onClose={() => setAdding(false)} />}
    </div>
  );
}

function AddFramework({ onClose }: { onClose: () => void }) {
  const options = useProcOptions().data;
  const companies = [...new Set((options?.units ?? []).filter((u) => u.team).map((u) => u.legalId))];
  const [entityId, setEntityId] = useState(companies[0] ?? "");
  const chosenEntityId = entityId || companies[0] || "";
  const suppliers = (useSuppliers(chosenEntityId, Boolean(chosenEntityId)).data?.suppliers ?? []).filter((s) => s.status === "approved");
  const [v, setV] = useState({ supplierId: "", category: "goods" as ProcCategory, title: "", startsOn: today(), endsOn: "", perOrder: "", ceiling: "", rates: "" });
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => api("POST /api/procurement/frameworks", { body: { entityId: chosenEntityId, ...v } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["proc"] });
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Record an existing framework agreement" description="For an agreement already signed with an approved supplier. New ones are set up through an RFQ, tender or RFP.">
      <form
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
          <Input id="fa-per" inputMode="decimal" value={v.perOrder} onChange={(e) => setV({ ...v, perOrder: e.target.value })} required />
        </Field>
        <Field label="Ceiling (GHS)" htmlFor="fa-ceil">
          <Input id="fa-ceil" inputMode="decimal" value={v.ceiling} onChange={(e) => setV({ ...v, ceiling: e.target.value })} required />
        </Field>
        <Field label="Rates or price schedule" htmlFor="fa-rates" className="sm:col-span-2">
          <Textarea id="fa-rates" rows={3} value={v.rates} onChange={(e) => setV({ ...v, rates: e.target.value })} />
        </Field>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <div className="flex justify-end sm:col-span-2">
          <Button type="submit" disabled={save.isPending}>
            Record
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

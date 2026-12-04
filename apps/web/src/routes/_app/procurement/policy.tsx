import type { ProcPolicy } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cedis, day, useProcOptions, usePolicy } from "@/lib/procurement";

export const Route = createFileRoute("/_app/procurement/policy")({ component: Policy });

const SOURCE = { company: "Set for this company", group: "Taken from the group", default: "Centra's starting policy" } as const;

type Row = { label: string; hint?: string; get: (p: ProcPolicy) => string | number; set: (p: ProcPolicy, v: string) => ProcPolicy; money?: boolean };
const int = (v: string) => Math.max(0, Math.round(Number(v) || 0));

/** Every number the procurement rules use, grouped as the written policy groups them. */
const GROUPS: { title: string; note: string; rows: Row[] }[] = [
  {
    title: "Value bands",
    note: "The estimated value of a requisition sets its band. Above the medium limit is the large band.",
    rows: [
      { label: "Micro (petty cash) up to", money: true, get: (p) => p.bands.micro, set: (p, v) => ({ ...p, bands: { ...p.bands, micro: v } }) },
      { label: "Small up to", money: true, get: (p) => p.bands.small, set: (p, v) => ({ ...p, bands: { ...p.bands, small: v } }) },
      { label: "Medium up to", money: true, get: (p) => p.bands.medium, set: (p, v) => ({ ...p, bands: { ...p.bands, medium: v } }) },
    ],
  },
  {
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
    title: "Requests for proposal",
    note: "Quality and cost weights must add up to 100. Proposals under the pass mark are not priced.",
    rows: [
      { label: "Quality weight (%)", get: (p) => p.rfp.quality, set: (p, v) => ({ ...p, rfp: { ...p.rfp, quality: int(v) } }) },
      { label: "Cost weight (%)", get: (p) => p.rfp.cost, set: (p, v) => ({ ...p, rfp: { ...p.rfp, cost: int(v) } }) },
      { label: "Technical pass mark", get: (p) => p.rfp.passMark, set: (p, v) => ({ ...p, rfp: { ...p.rfp, passMark: int(v) } }) },
    ],
  },
  {
    title: "Suppliers",
    note: "Awards at or above this value need a current GRA tax clearance and SSNIT clearance.",
    rows: [
      { label: "Clearances needed from", money: true, get: (p) => p.clearanceFrom, set: (p, v) => ({ ...p, clearanceFrom: v }) },
      { label: "Warn of lapsing clearance (days)", get: (p) => p.clearanceWarnDays, set: (p, v) => ({ ...p, clearanceWarnDays: int(v) }) },
      { label: "Gift and hospitality limit", money: true, get: (p) => p.giftLimit, set: (p, v) => ({ ...p, giftLimit: v }) },
    ],
  },
  {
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
    title: "Frameworks and records",
    note: "",
    rows: [
      { label: "Usual framework length (months)", get: (p) => p.frameworkMonths, set: (p, v) => ({ ...p, frameworkMonths: int(v) }) },
      { label: "Warn before a framework ends (days)", get: (p) => p.frameworkWarnDays, set: (p, v) => ({ ...p, frameworkWarnDays: int(v) }) },
      { label: "Keep records for (years)", get: (p) => p.retentionYears, set: (p, v) => ({ ...p, retentionYears: int(v) }) },
    ],
  },
];

function Policy() {
  const options = useProcOptions().data;
  const companies = [...new Map((options?.units ?? []).map((u) => [u.legalId, options?.units.find((x) => x.id === u.legalId)?.name ?? u.name])).entries()];
  const [entityId, setEntityId] = useState("");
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
  return (
    <div className="mx-auto max-w-4xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold">Procurement policy</h1>
      <p className="mt-1 text-sm text-muted">
        The numbers Centra enforces for each company. Approval chains for requisitions and awards are kept on the Organisation page. The written policy, with its reasons, is in the 0.18 plan.
      </p>
      <div className="mt-6 flex flex-wrap items-end gap-4">
        <Field label="Company" htmlFor="pol-co">
          <Select id="pol-co" value={chosen} onChange={(e) => setEntityId(e.target.value)}>
            {companies.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
        </Field>
        {data && (
          <p className="pb-2 text-sm text-muted">
            <Badge>{SOURCE[data.source]}</Badge>
            {data.updatedAt && ` · changed by ${data.updatedBy} on ${day(data.updatedAt)}`}
          </p>
        )}
      </div>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {p && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(p);
          }}
        >
          {GROUPS.map((g) => (
            <Card key={g.title} className="mt-6">
              <CardHeader>
                <CardTitle>{g.title}</CardTitle>
              </CardHeader>
              {g.note && <p className="px-5 text-sm text-muted">{g.note}</p>}
              <div className="grid gap-4 px-5 py-4 sm:grid-cols-2">
                {g.rows.map((r) =>
                  edit ? (
                    <Field key={r.label} label={r.label} htmlFor={`pol-${r.label}`}>
                      <Input id={`pol-${r.label}`} inputMode="decimal" value={String(r.get(p))} onChange={(e) => setDraft(r.set(p, e.target.value))} />
                    </Field>
                  ) : (
                    <div key={r.label} className="text-sm">
                      <p className="text-muted">{r.label}</p>
                      <p className="font-medium">{r.money ? cedis(String(r.get(p))) : r.get(p)}</p>
                    </div>
                  ),
                )}
              </div>
            </Card>
          ))}
          {edit && (
            <div className="mt-6 flex items-center justify-end gap-3">
              {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
              {save.isSuccess && !save.isPending && <p className="text-sm text-success">Saved.</p>}
              <Button type="submit" disabled={save.isPending}>
                Save for this company
              </Button>
            </div>
          )}
          {!edit && <p className="mt-6 text-sm text-muted">Only the Procurement team or an Admin of this company can change it.</p>}
        </form>
      )}
    </div>
  );
}

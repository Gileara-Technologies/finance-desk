import { CASE_KIND_LABEL, CASE_STATUS_LABEL, CaseKind, NewCase, OUTCOME_LABEL, type CaseStatus } from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Lock, Plus } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { api } from "@/lib/api";
import { day, useCases, useHrOptions, usePeople } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/cases/")({ component: Cases });

export const CASE_TONE: Record<CaseStatus, "ok" | "warn" | "danger" | "neutral"> = { open: "warn", investigating: "warn", awaiting_approval: "warn", decided: "ok", closed: "neutral" };

/** Cases this person raised, investigates, or (with a vault grant) oversees. */
function Cases() {
  const { data, isLoading, error } = useCases();
  const [raising, setRaising] = useState(false);
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Cases</h1>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-muted">
            <Lock className="h-3.5 w-3.5" /> Grievances, harassment complaints, whistleblowing and disciplinary cases. Each is seen only by the person who raised it, the investigator and people with a vault grant.
          </p>
        </div>
        <div className="cx-actions">
          <Button onClick={() => setRaising(true)}>
            <Plus className="h-4 w-4" /> Raise a case
          </Button>
        </div>
      </div>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle>{data.vault ? "All cases" : "Your cases"}</CardTitle>
            <span className="text-sm text-muted">{data.cases.length}</span>
          </CardHeader>
          {data.cases.length === 0 && <p className="px-5 pb-4 text-sm text-muted">No cases.</p>}
          <ul>
            {data.cases.map((c) => (
              <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-3 text-sm last:border-0">
                <div>
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs text-muted">{c.ref}</span>
                    <Link to="/hr/cases/$id" params={{ id: c.id }} className="font-medium hover:underline">
                      {c.title}
                    </Link>
                    <Badge>{CASE_KIND_LABEL[c.kind]}</Badge>
                    <Badge tone={CASE_TONE[c.status]}>{CASE_STATUS_LABEL[c.status]}</Badge>
                  </p>
                  <p className="mt-1 text-muted">
                    {c.entityName}
                    {c.subjectName && ` · about ${c.subjectName}`} · raised by {c.raisedBy} on {day(c.createdAt)}
                    {c.investigator && ` · investigator ${c.investigator}`}
                    {c.outcomeKind && ` · ${OUTCOME_LABEL[c.outcomeKind]}`}
                  </p>
                </div>
                <span className="text-xs text-muted">{c.as === "raiser" ? "You raised it" : c.as === "investigator" ? "You investigate" : c.as === "subject" ? "About you" : ""}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {raising && <Raise onClose={() => setRaising(false)} />}
    </div>
  );
}

function Raise({ onClose }: { onClose: () => void }) {
  const options = useHrOptions().data;
  const people = usePeople({}).data?.people ?? [];
  const form = useForm({ resolver: zodResolver(NewCase), defaultValues: { kind: "grievance" as const, entityId: "", subjectEmployeeId: "", title: "", summary: "", anonymous: false } });
  const kind = form.watch("kind");
  const qc = useQueryClient();
  const navigate = useNavigate();
  const save = useMutation({
    mutationFn: (body: NewCase) => api("POST /api/hr/cases", { body }),
    onSuccess: (c) => {
      qc.invalidateQueries({ queryKey: ["hr", "cases"] });
      navigate({ to: "/hr/cases/$id", params: { id: c.id } });
    },
  });
  const e = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Raise a case" description="People with a vault grant are told and name an investigator. You can follow the case here and you are told the outcome.">
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        <Field label="Kind" htmlFor="k-kind">
          <Select id="k-kind" {...form.register("kind")}>
            {CaseKind.options.map((k) => (
              <option key={k} value={k}>
                {CASE_KIND_LABEL[k]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Company" htmlFor="k-entity" error={e.entityId?.message}>
          <Select id="k-entity" {...form.register("entityId")}>
            <option value="">Choose…</option>
            {options?.units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.path.join(" › ")}
              </option>
            ))}
          </Select>
        </Field>
        <div className="sm:col-span-2">
          <Field label={kind === "disciplinary" ? "About" : "About (optional)"} htmlFor="k-subject" error={e.subjectEmployeeId?.message} hint={people.length ? undefined : "Only HR and managers can pick a person from the register; describe them below instead."}>
            <Select id="k-subject" {...form.register("subjectEmployeeId")} disabled={!people.length}>
              <option value="">Nobody named</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.id})
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Title" htmlFor="k-title" error={e.title?.message}>
            <Input id="k-title" {...form.register("title")} />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="What happened" htmlFor="k-summary" error={e.summary?.message} hint="When, where, who was there. Facts rather than conclusions.">
            <Textarea id="k-summary" rows={6} {...form.register("summary")} />
          </Field>
        </div>
        {kind === "whistleblower" && (
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" {...form.register("anonymous")} /> Keep my name from everyone except people with a vault grant
          </label>
        )}
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Raise it
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

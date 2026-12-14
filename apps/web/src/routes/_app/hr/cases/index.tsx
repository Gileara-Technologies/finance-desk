import { CASE_KIND_LABEL, CASE_STATUS_LABEL, CaseKind, NewCase, OUTCOME_LABEL, type CaseStatus } from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Lock, Plus, Search, ShieldAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { EmptyState, FilterBar, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { StepModal, type StepModalStep } from "@/components/ui/step-modal";
import { api } from "@/lib/api";
import { day, useCases, useHrOptions, usePeople } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/cases/")({ component: Cases });

export const CASE_TONE: Record<CaseStatus, "ok" | "warn" | "danger" | "neutral"> = { open: "warn", investigating: "warn", awaiting_approval: "warn", decided: "ok", closed: "neutral" };

/** Cases this person raised, investigates, or (with a vault grant) oversees. */
function Cases() {
  const { data, isLoading, error } = useCases();
  const [raising, setRaising] = useState(false);
  const [search, setSearch] = useState("");
  const [kindFilter, setKindFilter] = useState("");

  const filtered = useMemo(() => {
    const rows = data?.cases ?? [];
    const q = search.trim().toLowerCase();
    return rows.filter((c) => {
      if (kindFilter && c.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        c.ref.toLowerCase().includes(q) ||
        c.entityName.toLowerCase().includes(q) ||
        (c.subjectName ?? "").toLowerCase().includes(q) ||
        c.raisedBy.toLowerCase().includes(q)
      );
    });
  }, [data?.cases, search, kindFilter]);

  const activeCount = data?.cases.filter((c) => c.status === "open" || c.status === "investigating").length ?? 0;
  const awaitingCount = data?.cases.filter((c) => c.status === "awaiting_approval").length ?? 0;
  const resolvedCount = data?.cases.filter((c) => c.status === "decided" || c.status === "closed").length ?? 0;

  return (
    <PageShell>
      <PageHeader
        title="Cases"
        subtitle={
          <span className="inline-flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 shrink-0" /> Grievances, harassment complaints, whistleblowing and disciplinary cases. Each is seen only by the person who raised it, the investigator and people with a vault grant.
          </span>
        }
        badge={data ? <Badge>{data.cases.length}</Badge> : undefined}
        actions={
          <Button size="sm" onClick={() => setRaising(true)}>
            <Plus className="h-4 w-4" /> Raise case
          </Button>
        }
      />
      <PageBody flush>
        {isLoading && <EmptyState compact icon={<ShieldAlert />} title="Loading cases…" />}
        {error && <p className="text-sm text-danger">{error.message}</p>}
        {data && (
          <>
            <StatStrip cols={3}>
              <MetricTile label="Open & investigating" value={activeCount} tone={activeCount ? "warn" : "default"} />
              <MetricTile label="Awaiting approval" value={awaitingCount} tone={awaitingCount ? "accent" : "default"} />
              <MetricTile label="Decided & closed" value={resolvedCount} tone="ok" />
            </StatStrip>

            <FilterBar>
              <div className="relative min-w-[220px] max-w-sm flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search reference, title, or party…"
                  className="pl-8"
                  aria-label="Search cases"
                />
              </div>
              <div className="w-48">
                <Select value={kindFilter} onChange={(e) => setKindFilter(e.target.value)} aria-label="Filter by case kind">
                  <option value="">All categories</option>
                  {CaseKind.options.map((k) => (
                    <option key={k} value={k}>
                      {CASE_KIND_LABEL[k]}
                    </option>
                  ))}
                </Select>
              </div>
            </FilterBar>

            <FlatSection title={data.vault ? "All cases" : "Your cases"} badge={<Badge>{filtered.length}</Badge>}>
              {filtered.length === 0 ? (
                <div className="py-4">
                  <EmptyState
                    compact
                    icon={<ShieldAlert />}
                    title={search.trim() || kindFilter ? "No cases match your filters." : "No cases."}
                  />
                </div>
              ) : (
                <ul className="divide-y divide-border">
                  {filtered.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs text-muted">{c.ref}</span>
                          <Link to="/hr/cases/$id" params={{ id: c.id }} className="font-medium text-text hover:text-accent hover:underline">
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
                      <span className="shrink-0 text-xs text-muted">{c.as === "raiser" ? "You raised it" : c.as === "investigator" ? "You investigate" : c.as === "subject" ? "About you" : ""}</span>
                    </li>
                  ))}
                </ul>
              )}
            </FlatSection>
          </>
        )}
        {raising && <Raise onClose={() => setRaising(false)} />}
      </PageBody>
    </PageShell>
  );
}

function Raise({ onClose }: { onClose: () => void }) {
  const options = useHrOptions().data;
  const people = usePeople({}).data?.people ?? [];
  const form = useForm({
    resolver: zodResolver(NewCase),
    defaultValues: { kind: "grievance" as const, entityId: "", subjectEmployeeId: "", title: "", summary: "", anonymous: false },
  });
  const values = form.watch();
  const kind = values.kind;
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

  const selectedUnit = options?.units.find((u) => u.id === values.entityId)?.path.join(" › ") ?? "—";
  const selectedSubject = people.find((p) => p.id === values.subjectEmployeeId);

  const steps: StepModalStep[] = [
    {
      id: "parties-category",
      title: "Parties & Category",
      subtitle: "Identify the case category, company, and any named person.",
      validate: () => {
        const v = form.getValues();
        if (!v.entityId) return "Choose a company.";
        if (v.kind === "disciplinary" && people.length > 0 && !v.subjectEmployeeId) {
          return "Select the person the disciplinary case is about.";
        }
        return null;
      },
      content: (
        <div className="grid gap-4 sm:grid-cols-2">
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
            <Field
              label={kind === "disciplinary" ? "About" : "About (optional)"}
              htmlFor="k-subject"
              error={e.subjectEmployeeId?.message}
              hint={people.length ? undefined : "Only HR and managers can pick a person from the register; describe them on the next step instead."}
            >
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
        </div>
      ),
    },
    {
      id: "summary-details",
      title: "Summary & Details",
      subtitle: "Provide a clear title and factual account of what happened.",
      validate: () => {
        const parsed = NewCase.safeParse(form.getValues());
        if (!parsed.success) {
          return parsed.error.issues[0]?.message ?? "Complete the required case details.";
        }
        return null;
      },
      content: (
        <div className="grid gap-4">
          <Field label="Title" htmlFor="k-title" error={e.title?.message}>
            <Input id="k-title" {...form.register("title")} />
          </Field>
          <Field label="What happened" htmlFor="k-summary" error={e.summary?.message} hint="When, where, who was there. Facts rather than conclusions.">
            <Textarea id="k-summary" rows={6} {...form.register("summary")} />
          </Field>
        </div>
      ),
    },
    {
      id: "confidentiality-submit",
      title: "Confidentiality & Submit",
      subtitle: "Review access restrictions and confirm submission to vault holders.",
      content: (
        <div className="space-y-4 text-sm">
          <div className="flex items-start gap-2.5 rounded-lg border border-border bg-surface-2/40 p-3.5 text-xs text-muted">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-text" />
            <p>
              This case is restricted immediately upon submission. Only you, the appointed investigator, and people with a vault grant can view it. Every access outside the case team is recorded in the access log.
            </p>
          </div>

          {kind === "whistleblower" && (
            <label className="flex items-center gap-2 rounded-lg border border-border px-3.5 py-2.5 text-sm">
              <input type="checkbox" {...form.register("anonymous")} /> Keep my name from everyone except people with a vault grant
            </label>
          )}

          <dl className="grid gap-x-6 gap-y-2.5 rounded-lg border border-border bg-surface-2/25 p-4 sm:grid-cols-[130px_1fr]">
            <dt className="text-muted">Category</dt>
            <dd className="font-medium text-text">{CASE_KIND_LABEL[kind]}</dd>
            <dt className="text-muted">Company</dt>
            <dd>{selectedUnit}</dd>
            <dt className="text-muted">About</dt>
            <dd>{selectedSubject ? `${selectedSubject.name} (${selectedSubject.id})` : "Nobody named"}</dd>
            <dt className="text-muted">Title</dt>
            <dd className="font-medium text-text">{values.title || "—"}</dd>
            {kind === "whistleblower" && (
              <>
                <dt className="text-muted">Anonymity</dt>
                <dd>{values.anonymous ? "Name hidden except from vault holders" : "Name visible to investigator"}</dd>
              </>
            )}
          </dl>

          {values.summary && (
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted">What happened</p>
              <p className="mt-1 whitespace-pre-line text-text/85">{values.summary}</p>
            </div>
          )}

          {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
        </div>
      ),
    },
  ];

  const handleFinish = async () => {
    const parsed = NewCase.safeParse(form.getValues());
    if (!parsed.success) return;
    await save.mutateAsync(parsed.data);
  };

  return (
    <StepModal
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title="Raise a case"
      description="People with a vault grant are told and name an investigator. You can follow the case here and you are told the outcome."
      steps={steps}
      finishLabel="Raise case"
      loading={save.isPending}
      onFinish={handleFinish}
    />
  );
}

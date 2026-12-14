import { NewCycle, RATING_LABEL, type PerformanceBoard } from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Award, Plus } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { ReviewItem } from "@/components/hr/ReviewParts";
import { EmptyState, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { day, usePerformance } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/performance")({ component: Performance });

/** HR's view: review cycles and their progress, and every review still in progress. */
function Performance() {
  const { data, isLoading, error } = usePerformance();
  const [starting, setStarting] = useState(false);
  const [closingCycle, setClosingCycle] = useState<PerformanceBoard["cycles"][number] | null>(null);
  const [cancellingReview, setCancellingReview] = useState<PerformanceBoard["open"][number] | null>(null);
  const qc = useQueryClient();
  const close = useMutation({
    mutationFn: (id: string) => api("POST /api/hr/review-cycles/:id/close", { params: { id } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr", "perf"] });
      setClosingCycle(null);
    },
  });
  const cancel = useMutation({
    mutationFn: (id: string) => api("POST /api/hr/reviews/:id/cancel", { params: { id } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr", "perf"] });
      setCancellingReview(null);
    },
  });
  const canStart = data && (data.groupAdmin || data.adminUnits.length > 0);
  return (
    <PageShell>
      <PageHeader
        title="Performance"
        subtitle="Review cycles for the companies you keep HR records for. Probation reviews are set up from the person's record."
        actions={
          canStart ? (
            <Button size="sm" onClick={() => setStarting(true)}>
              <Plus className="h-4 w-4" /> Start cycle
            </Button>
          ) : undefined
        }
      />
      <PageBody flush>
        {isLoading && <EmptyState compact icon={<Award />} title="Loading performance cycles…" />}
        {error && <p className="text-sm text-danger">{error.message}</p>}
        {(close.error || cancel.error) && <p className="text-sm text-danger">{(close.error ?? cancel.error)?.message}</p>}
        {data && (
          <>
            <StatStrip cols={3}>
              <MetricTile label="Open cycles" value={data.cycles.filter((c) => c.status === "open").length} tone="accent" />
              <MetricTile label="Total cycles" value={data.cycles.length} tone="default" />
              <MetricTile label="Reviews in progress" value={data.open.length} tone={data.open.length ? "warn" : "ok"} />
            </StatStrip>

            <FlatSection title="Review cycles" badge={<Badge>{data.cycles.length}</Badge>}>
              {data.cycles.length === 0 ? (
                <div className="py-4">
                  <EmptyState compact icon={<Award />} title="No cycles yet." />
                </div>
              ) : (
                <ul className="divide-y divide-border">
                  {data.cycles.map((c) => {
                    const pct = c.progress.total ? Math.round((c.progress.done / c.progress.total) * 100) : 0;
                    return (
                      <li key={c.id} className="flex flex-wrap items-start justify-between gap-4 py-3.5 text-sm">
                        <div className="min-w-0 flex-1">
                          <p className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-text">{c.title}</span>
                            <Badge tone={c.status === "open" ? "ok" : "neutral"}>{c.status === "open" ? "Open" : "Closed"}</Badge>
                          </p>
                          <p className="mt-1 text-muted">
                            {c.entityName} · {day(c.periodFrom)} to {day(c.periodTo)} · employees by {day(c.selfDue)}, reviewers by {day(c.managerDue)}
                          </p>
                          <div className="mt-2 h-2 max-w-md rounded-full bg-surface-2">
                            <div className="h-2 rounded-full bg-primary" style={{ width: `${pct}%` }} />
                          </div>
                          <p className="mt-1 text-xs text-muted tabular-nums">
                            {c.progress.done} of {c.progress.total} done · {c.progress.self} with employees · {c.progress.manager} with reviewers · {c.progress.acknowledge} to acknowledge
                          </p>
                          {Object.keys(c.ratings).length > 0 && (
                            <p className="mt-1 text-xs text-muted">
                              Ratings:{" "}
                              {Object.entries(c.ratings)
                                .sort(([a], [b]) => Number(b) - Number(a))
                                .map(([r, n]) => `${n} × ${RATING_LABEL[Number(r)].toLowerCase()}`)
                                .join(", ")}
                            </p>
                          )}
                        </div>
                        {c.can.close && (
                          <Button variant="secondary" size="sm" onClick={() => setClosingCycle(c)}>
                            Close cycle
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </FlatSection>

            <FlatSection title="Reviews in progress" badge={<Badge>{data.open.length}</Badge>}>
              {data.open.length === 0 ? (
                <div className="py-4">
                  <EmptyState compact icon={<Award />} title="No reviews in progress." />
                </div>
              ) : (
                <ul>
                  {data.open.map((r) => (
                    <ReviewItem
                      key={r.id}
                      review={r}
                      showPerson
                      actions={
                        r.can.cancel ? (
                          <Button variant="ghost" size="sm" onClick={() => setCancellingReview(r)}>
                            Cancel
                          </Button>
                        ) : undefined
                      }
                    />
                  ))}
                </ul>
              )}
            </FlatSection>
          </>
        )}
        {starting && data && <StartCycle data={data} onClose={() => setStarting(false)} />}
        {closingCycle && (
          <Dialog
            open
            size="sm"
            onOpenChange={(o) => !o && setClosingCycle(null)}
            title={`Close ${closingCycle.title}`}
            description="Reviews still in progress can still be finished."
            footer={
              <>
                <Button variant="ghost" onClick={() => setClosingCycle(null)} disabled={close.isPending}>
                  Keep open
                </Button>
                <Button variant="danger" loading={close.isPending} onClick={() => close.mutate(closingCycle.id)}>
                  Close cycle
                </Button>
              </>
            }
          >
            <p className="text-sm text-muted">This marks the review cycle as closed for {closingCycle.entityName}.</p>
          </Dialog>
        )}
        {cancellingReview && (
          <Dialog
            open
            size="sm"
            onOpenChange={(o) => !o && setCancellingReview(null)}
            title={`Cancel ${cancellingReview.employeeName}'s review`}
            description="This removes the review from the active queue."
            footer={
              <>
                <Button variant="ghost" onClick={() => setCancellingReview(null)} disabled={cancel.isPending}>
                  Keep review
                </Button>
                <Button variant="danger" loading={cancel.isPending} onClick={() => cancel.mutate(cancellingReview.id)}>
                  Cancel review
                </Button>
              </>
            }
          >
            <p className="text-sm text-muted">Are you sure you want to cancel this in-progress review?</p>
          </Dialog>
        )}
      </PageBody>
    </PageShell>
  );
}

function StartCycle({ data, onClose }: { data: PerformanceBoard; onClose: () => void }) {
  const year = new Date().getFullYear();
  const form = useForm({
    resolver: zodResolver(NewCycle),
    defaultValues: { entityId: data.groupAdmin ? "" : (data.adminUnits[0]?.id ?? ""), title: `${year} annual review`, kind: "annual" as const, periodFrom: `${year}-01-01`, periodTo: `${year}-12-31`, selfDue: `${year + 1}-01-15`, managerDue: `${year + 1}-01-31` },
  });
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (body: NewCycle) => api("POST /api/hr/review-cycles", { body }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr", "perf"] });
      onClose();
    },
  });
  const e = form.formState.errors;
  return (
    <Dialog
      open
      size="md"
      onOpenChange={(o) => !o && onClose()}
      title="Start a review cycle"
      description="Everyone active in the company who has a line manager gets a review and a notification. People without a line manager are left out; add their reporting line first."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="start-cycle-form" loading={save.isPending}>
            Start cycle
          </Button>
        </>
      }
    >
      <form id="start-cycle-form" onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="Name" htmlFor="cy-title" error={e.title?.message}>
            <Input id="cy-title" {...form.register("title")} />
          </Field>
        </div>
        <Field label="For" htmlFor="cy-entity">
          <Select id="cy-entity" {...form.register("entityId")}>
            {data.groupAdmin && <option value="">Whole group</option>}
            {data.adminUnits.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Kind" htmlFor="cy-kind">
          <Select id="cy-kind" {...form.register("kind")}>
            <option value="annual">Annual</option>
            <option value="mid_year">Mid-year</option>
          </Select>
        </Field>
        <Field label="Period from" htmlFor="cy-from">
          <Input id="cy-from" type="date" {...form.register("periodFrom")} />
        </Field>
        <Field label="Period to" htmlFor="cy-to" error={e.periodTo?.message}>
          <Input id="cy-to" type="date" {...form.register("periodTo")} />
        </Field>
        <Field label="Employees hand in by" htmlFor="cy-self">
          <Input id="cy-self" type="date" {...form.register("selfDue")} />
        </Field>
        <Field label="Reviewers hand in by" htmlFor="cy-mgr" error={e.managerDue?.message}>
          <Input id="cy-mgr" type="date" {...form.register("managerDue")} />
        </Field>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
      </form>
    </Dialog>
  );
}

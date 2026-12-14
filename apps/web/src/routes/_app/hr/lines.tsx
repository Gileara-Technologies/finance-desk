import type { LinePerson, ManagerRef, Position, PositionInput } from "@finance-desk/contracts";
import { useMutation } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ArrowRightLeft, Network, Pencil, Plus, UserCog, X } from "lucide-react";
import { useMemo, useState } from "react";
import { ActingDialog, ActingList, LineDialog, Managers, PersonLink, RequestList, useLinesSaved } from "@/components/hr/LineParts";
import {
  EmptyState,
  FlatSection,
  InspectorRail,
  InspectorSection,
  MetricTile,
  PageBody,
  PageHeader,
  PageShell,
  SplitCanvas,
  StatStrip,
} from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { Skeleton, StatStripSkeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { today, useHrOptions, useLines } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/lines")({ component: Lines });

/** Who reports to whom in a company, the positions it has, and who stands in for whom. For HR. */
function Lines() {
  const [entityId, setEntity] = useState("");
  const { data, isLoading, error } = useLines(entityId);
  const [changing, setChanging] = useState<LinePerson | null>(null);
  const [moving, setMoving] = useState<LinePerson | null>(null);
  const [ending, setEnding] = useState<{ p: LinePerson; m: ManagerRef } | null>(null);
  const [acting, setActing] = useState(false);
  const [position, setPosition] = useState<Position | "new" | null>(null);
  const people = data?.people ?? [];
  const chart = useMemo(() => orgChart(people), [people]);
  const loose = people.filter((p) => !p.lineManager);
  const waiting = data?.requests.filter((r) => r.status === "pending") ?? [];

  return (
    <PageShell>
      <PageHeader
        icon={<Network />}
        title="Reporting lines"
        subtitle="Who each person reports to, from staff records. Changes keep their history; the person and both managers are told."
        actions={
          data ? (
            <div className="flex flex-wrap items-center gap-2">
              {data.companies.length > 1 && (
                <Select aria-label="Company" className="w-full sm:w-auto sm:min-w-52" value={data.entityId} onChange={(e) => setEntity(e.target.value)}>
                  {data.companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              )}
              <Button size="sm" variant="primary" onClick={() => setPosition("new")}>
                <Plus className="h-3.5 w-3.5" /> Add position
              </Button>
            </div>
          ) : undefined
        }
      />
      <PageBody flush>
        {isLoading && (
          <div className="space-y-6" role="status" aria-label="Loading reporting lines">
            <StatStripSkeleton cols={4} />
            <Skeleton className="h-56 w-full" />
          </div>
        )}
        {error && <p className="text-sm text-danger">{error.message}</p>}

        {data && (
          <>
            <StatStrip cols={4}>
              <MetricTile label="People" value={people.length} tone="accent" />
              <MetricTile label="No line manager" value={loose.length} tone={loose.length ? "warn" : "ok"} />
              <MetricTile label="Pending changes" value={waiting.length} tone={waiting.length ? "warn" : "default"} />
              <MetricTile label="Positions" value={data.positions.length} tone="default" />
            </StatStrip>

            <SplitCanvas
              rail={
                <InspectorRail>
                  <InspectorSection
                    title="No line manager"
                    action={<Badge tone={loose.length ? "warn" : "ok"}>{loose.length}</Badge>}
                  >
                    {loose.length ? (
                      <ul className="divide-y divide-border">
                        {loose.map((p) => (
                          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm first:pt-0 last:pb-0">
                            <div className="min-w-0">
                              <PersonLink id={p.id} name={p.name} />
                              <p className="truncate text-xs text-muted">{p.jobTitle}</p>
                            </div>
                            <Button size="sm" variant="secondary" onClick={() => setChanging(p)}>
                              Set manager
                            </Button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-muted">Everyone has a line manager.</p>
                    )}
                  </InspectorSection>

                  <InspectorSection
                    title="Acting managers"
                    action={
                      <Button size="sm" variant="secondary" onClick={() => setActing(true)}>
                        <UserCog className="h-3.5 w-3.5" /> Name one
                      </Button>
                    }
                  >
                    <ActingList rows={data.acting} empty="Nobody is standing in for anyone." />
                  </InspectorSection>
                </InspectorRail>
              }
            >
              {data.requests.length > 0 && (
                <FlatSection
                  title="Changes managers asked for"
                  badge={<Badge tone={waiting.length ? "warn" : "ok"}>{waiting.length} waiting</Badge>}
                >
                  <RequestList rows={data.requests} empty="" />
                </FlatSection>
              )}

              <FlatSection
                title="Org chart"
                badge={<span className="text-xs text-muted tabular-nums">{people.length} people</span>}
              >
                {people.length ? (
                  <ul className="divide-y divide-border/60 py-1">
                    {chart.map((n) => (
                      <ChartRow key={n.p.id} node={n} depth={0} onChange={setChanging} onMove={setMoving} onEnd={(p, m) => setEnding({ p, m })} />
                    ))}
                  </ul>
                ) : (
                  <div className="py-4">
                    <EmptyState compact title="Nobody works here yet." />
                  </div>
                )}
              </FlatSection>

              <FlatSection
                title="Positions"
                badge={<Badge>{data.positions.length}</Badge>}
                action={
                  <Button size="sm" variant="secondary" onClick={() => setPosition("new")}>
                    <Plus className="h-3.5 w-3.5" /> Add position
                  </Button>
                }
              >
                {data.positions.length ? (
                  <ul className="divide-y divide-border">
                    {data.positions.map((p) => (
                      <li key={p.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm transition-colors hover:bg-surface-2/40">
                        <div className="min-w-0">
                          <p>
                            <strong className="font-medium text-text">{p.title}</strong>
                            {p.grade && <span className="text-muted"> · {p.grade}</span>}
                            {!p.active && (
                              <>
                                {" "}
                                <Badge>Closed</Badge>
                              </>
                            )}
                          </p>
                          <p className="text-xs text-muted">
                            {[p.departmentName, p.orgUnitName, p.reportsToTitle ? `reports to ${p.reportsToTitle}` : null, p.entityName].filter(Boolean).join(" · ")}
                          </p>
                          <p className="text-xs text-muted">{p.holders.length ? `Held by ${p.holders.map((h) => h.name).join(", ")}` : "Vacant"}</p>
                        </div>
                        <Button size="sm" variant="ghost" onClick={() => setPosition(p)} aria-label={`Edit ${p.title}`}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="py-4">
                    <EmptyState compact title="No positions yet" description="Add the jobs this company has; job entries and vacancies can then name one." />
                  </div>
                )}
              </FlatSection>
            </SplitCanvas>

            <LineDialog person={changing} choices={people} mode="set" onClose={() => setChanging(null)} />
            <MoveTeamDialog from={moving} people={people} onClose={() => setMoving(null)} />
            <EndLineDialog target={ending} onClose={() => setEnding(null)} />
            <ActingDialog open={acting} choices={people} onClose={() => setActing(false)} />
            {position && <PositionDialog position={position === "new" ? null : position} entityId={data.entityId} positions={data.positions} onClose={() => setPosition(null)} />}
          </>
        )}
      </PageBody>
    </PageShell>
  );
}

type Node = { p: LinePerson; reports: Node[] };

/** People under their line managers. Those whose manager works elsewhere sit at the top. */
function orgChart(people: LinePerson[]): Node[] {
  const here = new Map(people.map((p) => [p.id, p]));
  const under = new Map<string, LinePerson[]>();
  const tops: LinePerson[] = [];
  for (const p of people) {
    const m = p.lineManager?.employeeId;
    if (m && here.has(m)) under.set(m, [...(under.get(m) ?? []), p]);
    else tops.push(p);
  }
  const seen = new Set<string>();
  const build = (p: LinePerson): Node => {
    seen.add(p.id);
    return { p, reports: (under.get(p.id) ?? []).filter((r) => !seen.has(r.id)).map(build) };
  };
  return tops.map(build);
}

function ChartRow({ node, depth, onChange, onMove, onEnd }: { node: Node; depth: number; onChange: (p: LinePerson) => void; onMove: (p: LinePerson) => void; onEnd: (p: LinePerson, m: ManagerRef) => void }) {
  const { p } = node;
  return (
    <>
      <li className="flex flex-wrap items-center justify-between gap-2 py-2.5 transition-colors hover:bg-surface-2/40" style={{ paddingLeft: `${depth * 1.5}rem` }}>
        <div className="min-w-0">
          <p className="text-sm">
            {depth > 0 && <span className="text-muted">└ </span>}
            <PersonLink id={p.id} name={p.name} /> <span className="text-muted">· {p.jobTitle}</span>
            {!p.hasSignIn && <span className="text-xs text-muted"> · no sign-in</span>}
            {node.reports.length > 0 && <span className="text-xs text-muted"> · {node.reports.length} direct</span>}
          </p>
          <p className="text-xs">
            {depth === 0 && <Managers p={{ ...p, functional: [] }} />}
            {p.functional.map((m) => (
              <span key={`${m.employeeId}-${m.functionName}`} className="mr-3 inline-flex items-center gap-1 text-muted">
                {m.functionName || "Functional"}: {m.name}
                <button type="button" className="rounded p-0.5 hover:bg-surface hover:text-danger" aria-label={`End ${m.name} as functional manager`} onClick={() => onEnd(p, m)}>
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </p>
        </div>
        <div className="flex gap-1">
          {node.reports.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => onMove(p)}>
              <ArrowRightLeft className="h-3.5 w-3.5" /> Move team
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => onChange(p)}>
            Change
          </Button>
        </div>
      </li>
      {node.reports.map((r) => (
        <ChartRow key={r.p.id} node={r} depth={depth + 1} onChange={onChange} onMove={onMove} onEnd={onEnd} />
      ))}
    </>
  );
}

function MoveTeamDialog({ from, people, onClose }: { from: LinePerson | null; people: LinePerson[]; onClose: () => void }) {
  const [to, setTo] = useState("");
  const [startsOn, setStarts] = useState(today());
  const [reason, setReason] = useState("");
  const [result, setResult] = useState<{ moved: string[]; skipped: string[] } | null>(null);
  const saved = useLinesSaved();
  const close = () => {
    setTo("");
    setReason("");
    setResult(null);
    move.reset();
    onClose();
  };
  const move = useMutation({
    mutationFn: () => api("POST /api/hr/lines/move-team", { body: { fromEmployeeId: from!.id, toEmployeeId: to, startsOn, reason } }),
    onSuccess: (r) => {
      saved();
      if (r.skipped.length) setResult(r);
      else close();
    },
  });
  const team = people.filter((p) => p.lineManager?.employeeId === from?.id);
  return (
    <Dialog
      open={!!from}
      onOpenChange={(o) => !o && close()}
      size="md"
      title={`Move ${from?.name ?? ""}'s team`}
      description={`${team.map((p) => p.name).join(", ")} will report to the new manager from the date you give.`}
      footer={
        result ? (
          <>
            <span />
            <Button type="button" onClick={close}>
              Done
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" form="move-team-form" loading={move.isPending} disabled={!to || !reason.trim()}>
              Move {team.length === 1 ? "1 person" : `${team.length} people`}
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="grid gap-3 text-sm">
          <p>Moved: {result.moved.join(", ") || "nobody"}.</p>
          <p className="text-danger">Not moved:</p>
          <ul className="list-disc pl-5 text-danger">
            {result.skipped.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </div>
      ) : (
        <form
          id="move-team-form"
          onSubmit={(e) => {
            e.preventDefault();
            move.mutate();
          }}
          className="grid gap-4"
        >
          <Field label="New manager" htmlFor="move-to">
            <Select id="move-to" required value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">Choose…</option>
              {people
                .filter((p) => p.id !== from?.id)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}, {p.jobTitle}
                  </option>
                ))}
            </Select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="From" htmlFor="move-from">
              <Input id="move-from" type="date" required value={startsOn} onChange={(e) => setStarts(e.target.value)} />
            </Field>
            <Field label="Reason" htmlFor="move-reason" hint="For example: Restructure of operations">
              <Input id="move-reason" required value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
          </div>
          {move.error && <p className="text-sm text-danger">{move.error.message}</p>}
        </form>
      )}
    </Dialog>
  );
}

function EndLineDialog({ target, onClose }: { target: { p: LinePerson; m: ManagerRef } | null; onClose: () => void }) {
  const [endsOn, setEnds] = useState(today());
  const [reason, setReason] = useState("");
  const saved = useLinesSaved();
  const close = () => {
    setReason("");
    end.reset();
    onClose();
  };
  const end = useMutation({
    mutationFn: () => api("POST /api/hr/lines/end", { body: { employeeId: target!.p.id, line: target!.m.line, managerEmployeeId: target!.m.employeeId, endsOn, reason } }),
    onSuccess: () => {
      saved();
      close();
    },
  });
  return (
    <Dialog
      open={!!target}
      onOpenChange={(o) => !o && close()}
      size="sm"
      title="End a functional line"
      description={target ? `${target.p.name} stops reporting to ${target.m.name}${target.m.functionName ? ` for ${target.m.functionName}` : ""}.` : undefined}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="end-line-form" variant="danger" loading={end.isPending} disabled={!reason.trim()}>
            End the line
          </Button>
        </>
      }
    >
      <form
        id="end-line-form"
        onSubmit={(e) => {
          e.preventDefault();
          end.mutate();
        }}
        className="grid gap-4 sm:grid-cols-2"
      >
        <Field label="From" htmlFor="end-from">
          <Input id="end-from" type="date" required value={endsOn} onChange={(e) => setEnds(e.target.value)} />
        </Field>
        <Field label="Reason" htmlFor="end-reason">
          <Input id="end-reason" required value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {end.error && <p className="text-sm text-danger sm:col-span-2">{end.error.message}</p>}
      </form>
    </Dialog>
  );
}

function PositionDialog({ position, entityId, positions, onClose }: { position: Position | null; entityId: string; positions: Position[]; onClose: () => void }) {
  const options = useHrOptions().data;
  const [v, setV] = useState<PositionInput>({
    entityId: position?.entityId ?? entityId,
    title: position?.title ?? "",
    grade: position?.grade ?? "",
    departmentCode: position?.departmentCode ?? "",
    orgUnitId: position?.orgUnitId ?? "",
    reportsTo: position?.reportsTo ?? "",
    description: position?.description ?? "",
    active: position?.active ?? true,
  });
  const set = (k: keyof PositionInput, value: string | boolean) => setV((x) => ({ ...x, [k]: value }));
  const saved = useLinesSaved();
  const save = useMutation({
    mutationFn: () => (position ? api("PUT /api/hr/positions/:id", { params: { id: position.id }, body: v }) : api("POST /api/hr/positions", { body: v })),
    onSuccess: () => {
      saved();
      onClose();
    },
  });
  const companies = options?.units.filter((u) => u.canAdd) ?? [];
  const orgUnits = options?.orgUnits.filter((o) => o.entityId === v.entityId) ?? [];
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={position ? `Edit ${position.title}` : "Add a position"}
      description="A job this company has. Job entries and vacancies can name it."
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="position-form" loading={save.isPending} disabled={!v.title.trim()}>
            Save position
          </Button>
        </>
      }
    >
      <form
        id="position-form"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="grid gap-4 sm:grid-cols-2"
      >
        <Field label="Company or unit" htmlFor="pos-entity" className="sm:col-span-2">
          <Select id="pos-entity" value={v.entityId} disabled={!!position} onChange={(e) => set("entityId", e.target.value)}>
            {companies.map((u) => (
              <option key={u.id} value={u.id}>
                {u.path.join(" › ")}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Title" htmlFor="pos-title">
          <Input id="pos-title" required autoFocus value={v.title} onChange={(e) => set("title", e.target.value)} />
        </Field>
        <Field label="Grade" htmlFor="pos-grade" hint="Optional">
          <Input id="pos-grade" value={v.grade} onChange={(e) => set("grade", e.target.value)} />
        </Field>
        <Field label="Department" htmlFor="pos-dep">
          <Select id="pos-dep" value={v.departmentCode ?? ""} onChange={(e) => set("departmentCode", e.target.value)}>
            <option value="">None</option>
            {options?.departments.map((d) => (
              <option key={d.code} value={d.code}>
                {d.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Org unit" htmlFor="pos-unit">
          <Select id="pos-unit" value={v.orgUnitId ?? ""} disabled={!orgUnits.length} onChange={(e) => set("orgUnitId", e.target.value)}>
            <option value="">None</option>
            {orgUnits.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Reports to" htmlFor="pos-up" className="sm:col-span-2">
          <Select id="pos-up" value={v.reportsTo ?? ""} onChange={(e) => set("reportsTo", e.target.value)}>
            <option value="">None</option>
            {positions
              .filter((p) => p.id !== position?.id && p.active)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
          </Select>
        </Field>
        <Field label="Job description" htmlFor="pos-desc" className="sm:col-span-2" hint="Purpose, main duties and requirements. Adverts and contracts use it.">
          <Textarea id="pos-desc" rows={6} value={v.description} onChange={(e) => set("description", e.target.value)} />
        </Field>
        {position && (
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={!v.active} onChange={(e) => set("active", !e.target.checked)} /> Closed: no longer offered for new job entries
          </label>
        )}
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
      </form>
    </Dialog>
  );
}

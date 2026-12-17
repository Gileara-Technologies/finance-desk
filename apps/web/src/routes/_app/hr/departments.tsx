import type { CompanyDepartments, Department, MergeCandidate, UnitType } from "@finance-desk/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Plus, UsersRound, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { EmptyState, PageBody, PageHeader, PageShell } from "@/components/layout";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { TableSkeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/hr/departments")({ component: DepartmentsPage });

type Adding = { type: UnitType; parent?: Department };

const fail = (e: unknown) => toast((e as Error).message, "warn");

/** A company's Service Units and Component Units, their teams, and who is in each. */
function DepartmentsPage() {
  const qc = useQueryClient();
  const current = useCurrentUnit();
  const view = useQuery({ queryKey: ["departments"], queryFn: () => api("GET /api/departments") });
  const [picked, setPicked] = useState("");
  const [adding, setAdding] = useState<Adding | null>(null);
  const [converting, setConverting] = useState<MergeCandidate | null>(null);

  const companies = view.data?.companies ?? [];
  const company = companies.find((c) => c.id === picked) ?? companies.find((c) => c.id === current?.id) ?? companies[0];
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["departments"] }), qc.invalidateQueries({ queryKey: ["org"] })]);
  const act = async (work: () => Promise<unknown>) => {
    try {
      await work();
      await refresh();
    } catch (e) {
      fail(e);
    }
  };

  return (
    <PageShell>
      <PageHeader
        icon={<UsersRound />}
        title="Units and teams"
        actions={
          companies.length > 1 && (
            <Select aria-label="Company" value={company?.id ?? ""} onChange={(e) => setPicked(e.target.value)} className="h-9 w-52">
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          )
        }
      />
      <PageBody>
        {view.error && <p className="text-sm text-danger">{(view.error as Error).message}</p>}
        {view.isLoading && <TableSkeleton rows={6} />}
        {view.data && !company && <EmptyState title="No companies to show" />}
        {company && (
          <div className="flex flex-col gap-4 md:gap-6">
            {company.mergeable.map((m) => (
              <Card key={m.id}>
                <CardBody className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{m.name} is still set up like a company</p>
                    <p className="text-sm text-muted">Make it a component unit of {company.name}. Its records move to {company.name} and keep their numbers.</p>
                  </div>
                  <Button size="sm" onClick={() => setConverting(m)}>
                    Make it a component unit
                  </Button>
                </CardBody>
              </Card>
            ))}
            <div className="grid items-start gap-4 md:gap-6 lg:grid-cols-2">
              <Group company={company} type="service" title="Service units" hint="Keep the company running: Finance, HR, Procurement and so on." onAdd={setAdding} act={act} />
              <Group company={company} type="component" title="Component units" hint="Deliver the company's services to clients." onAdd={setAdding} act={act} />
            </div>
          </div>
        )}
      </PageBody>

      {adding && company && (
        <AddDialog
          company={company}
          adding={adding}
          onClose={() => setAdding(null)}
          onSaved={async () => {
            setAdding(null);
            await refresh();
          }}
        />
      )}
      {converting && company && (
        <ConvertDialog
          company={company}
          candidate={converting}
          onClose={() => setConverting(null)}
          onDone={async () => {
            setConverting(null);
            await qc.invalidateQueries();
          }}
        />
      )}
    </PageShell>
  );
}

function Group({ company, type, title, hint, onAdd, act }: { company: CompanyDepartments; type: "service" | "component"; title: string; hint: string; onAdd: (a: Adding) => void; act: (work: () => Promise<unknown>) => Promise<void> }) {
  const departments = company.departments.filter((d) => !d.parentId && d.type === type);
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="text-xs text-muted">{hint}</p>
        </div>
        {company.canEdit && (
          <div className="flex gap-1.5">
            {type === "service" && !departments.length && (
              <Button size="sm" variant="secondary" onClick={() => void act(() => api("POST /api/departments/standard", { body: { entityId: company.id } }))}>
                Add the usual ones
              </Button>
            )}
            <Button size="sm" variant="secondary" onClick={() => onAdd({ type })}>
              <Plus className="h-3.5 w-3.5" aria-hidden /> Add
            </Button>
          </div>
        )}
      </div>
      {!departments.length && <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted">None yet.</p>}
      {departments.map((d) => (
        <Card key={d.id}>
          <CardHeader>
            <CardTitle>{d.name}</CardTitle>
            {company.canEdit && (
              <div className="flex gap-1.5">
                <Button size="sm" variant="ghost" onClick={() => onAdd({ type: "team", parent: d })}>
                  <Plus className="h-3.5 w-3.5" aria-hidden /> Team
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void act(() => api("PATCH /api/departments/:id", { params: { id: d.id }, body: { active: false } }))}>
                  Close
                </Button>
              </div>
            )}
          </CardHeader>
          <CardBody className="space-y-4">
            <People company={company} unit={d} act={act} />
            {company.departments
              .filter((t) => t.parentId === d.id)
              .map((t) => (
                <div key={t.id} className="rounded-lg border border-border bg-surface-2/40 p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h3 className="text-[13px] font-semibold">{t.name}</h3>
                    {company.canEdit && (
                      <Button size="sm" variant="ghost" onClick={() => void act(() => api("PATCH /api/departments/:id", { params: { id: t.id }, body: { active: false } }))}>
                        Close
                      </Button>
                    )}
                  </div>
                  <People company={company} unit={t} act={act} />
                </div>
              ))}
          </CardBody>
        </Card>
      ))}
    </section>
  );
}

function People({ company, unit, act }: { company: CompanyDepartments; unit: Department; act: (work: () => Promise<unknown>) => Promise<void> }) {
  const inIt = new Set(unit.members.map((m) => m.email));
  const lead = unit.parentId ? "Team lead" : "Head";
  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <span className="text-muted">{lead}:</span>
        {company.canEdit ? (
          <Select
            aria-label={`${lead} of ${unit.name}`}
            className="h-8 w-56"
            value={unit.headEmail ?? ""}
            onChange={(e) => void act(() => api("PATCH /api/departments/:id", { params: { id: unit.id }, body: { headEmail: e.target.value || null } }))}
          >
            <option value="">Nobody yet</option>
            {company.people.map((p) => (
              <option key={p.email} value={p.email}>
                {p.name}
              </option>
            ))}
          </Select>
        ) : (
          <span>{unit.headName ?? "Nobody yet"}</span>
        )}
        {!unit.headEmail && !unit.parentId && company.leader && (
          <span className="text-xs text-muted">{company.leader.name} ({company.leader.title || "Managing Director"}) leads it until a head is named. They head every unit and need no unit of their own.</span>
        )}
      </div>
      <ul className="flex flex-wrap gap-1.5" aria-label={`People in ${unit.name}`}>
        {unit.members.map((m) => (
          <li key={m.email} title={m.fromRecord ? "Set on their HR job record" : m.title} className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2.5 py-1 text-xs">
            {m.name}
            {company.canEdit && !m.fromRecord && (
              <button type="button" aria-label={`Remove ${m.name} from ${unit.name}`} className="rounded p-0.5 text-muted hover:text-danger" onClick={() => void act(() => api("DELETE /api/departments/:id/members/:email", { params: { id: unit.id, email: m.email } }))}>
                <X className="h-3 w-3" aria-hidden />
              </button>
            )}
          </li>
        ))}
        {!unit.members.length && <li className="text-xs text-muted">Nobody yet.</li>}
      </ul>
      {company.canEdit && (
        <Select
          aria-label={`Add someone to ${unit.name}`}
          className="h-8 w-56"
          value=""
          onChange={(e) => e.target.value && void act(() => api("POST /api/departments/:id/members", { params: { id: unit.id }, body: { email: e.target.value } }))}
        >
          <option value="">Add someone…</option>
          {company.people
            .filter((p) => !inIt.has(p.email))
            .map((p) => (
              <option key={p.email} value={p.email}>
                {p.name}
                {p.title ? ` · ${p.title}` : ""}
              </option>
            ))}
        </Select>
      )}
    </div>
  );
}

function AddDialog({ company, adding, onClose, onSaved }: { company: CompanyDepartments; adding: Adding; onClose: () => void; onSaved: () => Promise<void> }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const what = adding.type === "team" ? `team in ${adding.parent!.name}` : adding.type === "service" ? "service unit" : "component unit";
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("POST /api/departments", { body: { entityId: company.id, type: adding.type, name, parentId: adding.parent?.id } });
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()} title={`New ${what}`}>
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <Field label="Name" htmlFor="dept-name">
          <Input id="dept-name" autoFocus required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Add"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function ConvertDialog({ company, candidate, onClose, onDone }: { company: CompanyDepartments; candidate: MergeCandidate; onClose: () => void; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [keep, setKeep] = useState<string[]>([]);
  const run = async () => {
    setBusy(true);
    setError("");
    try {
      const done = await api("POST /api/departments/convert/:unitId", { params: { unitId: candidate.id }, body: { keep } });
      toast(`${candidate.name} is now a component unit of ${company.name}. ${done.moved} records moved.`);
      await onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(v) => !v && !busy && onClose()} title={`Make ${candidate.name} a component unit of ${company.name}?`} description="Centra makes a backup first. The move itself cannot be undone from inside Centra.">
      <div className="space-y-3 text-sm">
        {candidate.moves.length ? (
          <>
            <p>These move to {company.name}:</p>
            <ul className="rounded-lg border border-border">
              {candidate.moves.map((m) => (
                <li key={m.label} className="flex justify-between border-b border-border px-3 py-1.5 last:border-0">
                  <span>{m.label}</span>
                  <span className="tabular-nums">{m.count}</span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p>It has no records to move.</p>
        )}
        {candidate.roles.length > 0 && (
          <fieldset>
            <legend className="mb-1">
              These people join {company.name} as Staff, seeing only their own items. Tick anyone who should keep their wider role.
            </legend>
            <ul className="max-h-48 overflow-y-auto rounded-lg border border-border">
              {candidate.roles.map((r) => (
                <li key={r.email} className="border-b border-border last:border-0">
                  <label className="flex items-center gap-2.5 px-3 py-1.5">
                    <input type="checkbox" className="h-4 w-4 accent-primary" checked={keep.includes(r.email)} onChange={(e) => setKeep((k) => (e.target.checked ? [...k, r.email] : k.filter((x) => x !== r.email)))} />
                    <span className="min-w-0 flex-1 truncate">{r.name}</span>
                    <span className="shrink-0 text-xs text-muted">
                      {r.onPart}
                      {r.onCompany ? ` (already ${r.onCompany} on ${company.name})` : ""}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <p className="mt-1 text-xs text-muted">A role already held on {company.name} is never lowered. An admin of the department who is ticked becomes a Manager.</p>
          </fieldset>
        )}
        <p>Documents already issued keep the name and logo they were issued with. New ones carry {company.name}'s.</p>
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => void run()} disabled={busy}>
            {busy ? "Moving…" : "Make it a component unit"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

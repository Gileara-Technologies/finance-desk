import type { OrgOffice, OrgPerson } from "@finance-desk/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Crown, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { PageBody, PageHeader, PageShell } from "@/components/layout";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { TableSkeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { toast } from "@/lib/toast";
import type { OrgView } from "@finance-desk/contracts";

export const Route = createFileRoute("/_app/hr/offices")({ component: OfficesPage });

const isoToday = () => new Date().toISOString().slice(0, 10);

/** Leadership offices and who holds them. Approvals name offices, not people. */
function OfficesPage() {
  const qc = useQueryClient();
  const { data: org, isLoading, error } = useQuery({ queryKey: ["org"], queryFn: () => api("GET /api/org") });
  return (
    <PageShell>
      <PageHeader icon={<Crown />} title="Offices" />
      <PageBody>
        {error && <p className="text-sm text-danger">{(error as Error).message}</p>}
        {isLoading && <TableSkeleton rows={6} />}
        {org && <OfficesTab org={org} onChanged={() => qc.invalidateQueries({ queryKey: ["org"] })} />}
      </PageBody>
    </PageShell>
  );
}

function initials(name?: string, email?: string) {
  const src = (name || email || "?").trim();
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[parts.length - 1]![0]}`.toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

function PersonChip({ person }: { person: { email: string; name?: string } | null | undefined }) {
  if (!person) return <span className="text-muted">Vacant</span>;
  const label = person.name || person.email;
  return (
    <span className="inline-flex items-center gap-2">
      <span
        aria-hidden
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-2 text-[11px] font-medium text-muted ring-1 ring-border"
      >
        {initials(person.name, person.email)}
      </span>
      <span>{label}</span>
    </span>
  );
}

function OfficesTab({ org, onChanged }: { org: OrgView; onChanged: () => Promise<void> }) {
  const [companyFilter, setCompanyFilter] = useState("");
  const [appointing, setAppointing] = useState<OrgOffice | null>(null);
  const [vacating, setVacating] = useState<OrgOffice | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<OrgOffice | null>(null);

  const entityName = (id: string) => org.entities.find((e) => e.id === id)?.name || id;
  const keeps = (unitId: string) => org.keeps.includes(unitId);
  const filtered = org.offices.filter((o) => !companyFilter || o.unitId === companyFilter);

  return (
    <>
      <Card>
        <CardHeader className="flex-wrap gap-3">
          <div>
            <h2 className="font-semibold">Offices and holders</h2>
          </div>
          <Select
            aria-label="Company"
            value={companyFilter}
            onChange={(e) => setCompanyFilter(e.target.value)}
            className="h-9 w-52"
          >
            <option value="">Every company</option>
            {org.entities.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
          {org.keeps.length > 0 && (
            <Button size="sm" onClick={() => setAdding(true)}>
              <Plus className="h-4 w-4" aria-hidden /> Add an office
            </Button>
          )}
        </CardHeader>
        <CardBody>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted">
                  <th className="py-2 pr-3 font-medium">Office</th>
                  <th className="py-2 pr-3 font-medium">Company</th>
                  <th className="py-2 pr-3 font-medium">Held by</th>
                  <th className="py-2 pr-3 font-medium">Since</th>
                  <th className="py-2 text-right font-medium" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((o) => (
                  <tr key={o.id} className="border-b border-border last:border-0">
                    <td className="py-2.5 pr-3">
                      <div className="font-medium">{o.title}</div>
                      {o.independent && (
                        <div className="text-xs text-muted">Independent: reports to the Board</div>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3">{entityName(o.unitId)}</td>
                    <td className="py-2.5 pr-3">
                      <PersonChip person={o.holder} />
                      {o.next && (
                        <div className="mt-0.5 text-xs text-muted">
                          {o.next.name || o.next.email} from {o.next.from}
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3 tabular-nums text-muted">
                      {o.holder ? o.holder.since : "-"}
                    </td>
                    <td className="whitespace-nowrap py-2.5 text-right">
                      {keeps(o.unitId) && (
                        <div className="inline-flex gap-1.5">
                          <Button variant="secondary" size="sm" onClick={() => setAppointing(o)}>
                            {o.holder ? "Change" : "Appoint"}
                          </Button>
                          {o.holder && (
                            <Button variant="ghost" size="sm" onClick={() => setVacating(o)}>
                              Leave empty
                            </Button>
                          )}
                          {!o.holder && o.kind.startsWith("custom:") && (
                            <Button variant="ghost" size="sm" onClick={() => setRemoving(o)}>
                              Remove
                            </Button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
                {!filtered.length && (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-muted">
                      No offices.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardBody>
      </Card>

      {appointing && (
        <AppointOfficeDialog
          office={appointing}
          entityName={entityName(appointing.unitId)}
          people={org.people}
          onClose={() => setAppointing(null)}
          onSaved={async () => {
            setAppointing(null);
            await onChanged();
          }}
        />
      )}

      {adding && (
        <AddOfficeDialog
          org={org}
          defaultUnit={companyFilter && keeps(companyFilter) ? companyFilter : org.keeps[0]!}
          onClose={() => setAdding(false)}
          onSaved={async () => {
            setAdding(false);
            await onChanged();
          }}
        />
      )}

      {removing && (
        <RemoveOfficeDialog
          office={removing}
          entityName={entityName(removing.unitId)}
          onClose={() => setRemoving(null)}
          onSaved={async () => {
            setRemoving(null);
            await onChanged();
          }}
        />
      )}

      {vacating && (
        <VacateOfficeDialog
          office={vacating}
          entityName={entityName(vacating.unitId)}
          onClose={() => setVacating(null)}
          onSaved={async () => {
            setVacating(null);
            await onChanged();
          }}
        />
      )}
    </>
  );
}

function AppointOfficeDialog({
  office,
  entityName,
  people,
  onClose,
  onSaved,
}: {
  office: OrgOffice;
  entityName: string;
  people: OrgPerson[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [email, setEmail] = useState(office.holder?.email || "");
  const [startsOn, setStartsOn] = useState(isoToday());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email) {
      setErr("Choose who holds the office");
      return;
    }
    setBusy(true);
    setErr("");
    try {
      const done = await api("PUT /api/org/offices/:id/holder", {
        params: { id: office.id },
        body: { email, startsOn },
      });
      toast(`${done.holder.name || done.holder.email} holds the office from ${done.startsOn}.`);
      await onSaved();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={`${office.title}, ${entityName}`}
      description="Approvals that name this office go to whoever holds it. The person is told."
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="Held by" htmlFor="office-holder-email">
          <Select id="office-holder-email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus>
            <option value="">Choose a person…</option>
            {people.map((p) => (
              <option key={p.email} value={p.email}>
                {p.name || p.email}
                {p.title ? ` · ${p.title}` : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="From" htmlFor="office-holder-date">
          <Input
            id="office-holder-date"
            type="date"
            required
            value={startsOn}
            onChange={(e) => setStartsOn(e.target.value)}
          />
        </Field>
        {err && <p className="text-sm text-danger">{err}</p>}
        <div className="cx-actions flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Appoint"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function VacateOfficeDialog({
  office,
  entityName,
  onClose,
  onSaved,
}: {
  office: OrgOffice;
  entityName: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const confirm = async () => {
    setBusy(true);
    setErr("");
    try {
      await api("POST /api/org/offices/:id/vacate", { params: { id: office.id } });
      toast(`${office.title} of ${entityName} is now empty.`);
      await onSaved();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={`Leave ${office.title} of ${entityName} empty from today?`}
      description="Approvals that name this office will wait until someone is appointed."
    >
      {err && <p className="mb-3 text-sm text-danger">{err}</p>}
      <div className="cx-actions flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button variant="danger" onClick={confirm} disabled={busy}>
          {busy ? "Working…" : "Leave it empty"}
        </Button>
      </div>
    </Dialog>
  );
}

/** A company adds an office of its own (a Company Secretary, an Auditor) and then appoints someone. */
function AddOfficeDialog({ org, defaultUnit, onClose, onSaved }: { org: OrgView; defaultUnit: string; onClose: () => void; onSaved: () => Promise<void> }) {
  const [unitId, setUnitId] = useState(defaultUnit);
  const [title, setTitle] = useState("");
  const [orgUnitId, setOrgUnitId] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const units = org.orgUnits.filter((u) => u.unitId === unitId && u.active);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const made = await api("POST /api/org/offices", { body: { unitId, title, orgUnitId: orgUnitId || undefined } });
      toast(`${made.title} added. Appoint someone to it.`);
      await onSaved();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()} title="Add an office" description="An office is a leadership seat that one person holds at a time, such as Company Secretary. Approval chains keep to the built-in offices.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Company" htmlFor="office-add-company">
          <Select id="office-add-company" value={unitId} onChange={(e) => { setUnitId(e.target.value); setOrgUnitId(""); }}>
            {org.keeps.map((id) => (
              <option key={id} value={id}>
                {org.entities.find((x) => x.id === id)?.name || id}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Title" htmlFor="office-add-title">
          <Input id="office-add-title" required minLength={3} maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Company Secretary" autoFocus />
        </Field>
        {units.length > 0 && (
          <Field label="Leads (optional)" htmlFor="office-add-unit">
            <Select id="office-add-unit" value={orgUnitId} onChange={(e) => setOrgUnitId(e.target.value)}>
              <option value="">Not tied to a unit</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {err && <p className="text-sm text-danger">{err}</p>}
        <div className="cx-actions flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || title.trim().length < 3}>
            {busy ? "Adding…" : "Add the office"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function RemoveOfficeDialog({ office, entityName, onClose, onSaved }: { office: OrgOffice; entityName: string; onClose: () => void; onSaved: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const confirm = async () => {
    setBusy(true);
    setErr("");
    try {
      await api("DELETE /api/org/offices/:id", { params: { id: office.id } });
      toast(`${office.title} removed from ${entityName}.`);
      await onSaved();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()} title={`Remove ${office.title} from ${entityName}?`} description="Its past holders are removed from the list too. The activity log keeps the record of who held it.">
      {err && <p className="mb-3 text-sm text-danger">{err}</p>}
      <div className="cx-actions flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button variant="danger" onClick={confirm} disabled={busy}>
          {busy ? "Removing…" : "Remove the office"}
        </Button>
      </div>
    </Dialog>
  );
}

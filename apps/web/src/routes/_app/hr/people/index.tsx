import { CATEGORY_LABEL, EmploymentCategory, type CompanyIntakeLink, type IntakeInvite } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Building2, Check, Copy, Link2, Pause, Play, RefreshCw, Search, Send, UserPlus, X } from "lucide-react";
import { useDeferredValue, useState, type FormEvent } from "react";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { day, today, useHrOptions, usePeople } from "@/lib/hr";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/hr/people/")({
  validateSearch: z.object({ q: z.string().optional(), unit: z.string().optional(), status: z.enum(["active", "left", "all"]).optional() }),
  component: People,
});

/** The staff register for the companies this person keeps HR records for. */
function People() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const qc = useQueryClient();
  const q = useDeferredValue(search.q ?? "");
  const options = useHrOptions().data;
  const { data, isLoading, error } = usePeople({ q: q || undefined, unit: search.unit, status: search.status });
  const intake = useQuery({ queryKey: ["hr", "intake"], queryFn: () => api("GET /api/hr/intake") });
  const companyLinks = useQuery({ queryKey: ["hr", "intake", "companies"], queryFn: () => api("GET /api/hr/intake/companies") });
  const [inviteOpen, setInviteOpen] = useState(false);
  const [reviewing, setReviewing] = useState<IntakeInvite | null>(null);
  const set = (patch: Partial<typeof search>) => navigate({ search: (s) => ({ ...s, ...patch }), replace: true });
  const pendingInvites = (intake.data?.invites ?? []).filter((i) => i.status === "pending" || i.status === "submitted");

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">People</h1>
        {data?.canAdd && (
          <div className="cx-actions cx-panel flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={() => setInviteOpen(true)}>
              <Link2 className="h-4 w-4" /> Send intake form
            </Button>
            <Link to="/hr/people/new" className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-white hover:bg-primary-hover">
              <UserPlus className="h-4 w-4" /> Add an employee
            </Link>
          </div>
        )}
      </div>

      {companyLinks.data?.canManage && companyLinks.data.companies.length > 0 && (
        <CompanyIntakeLinksPanel
          companies={companyLinks.data.companies}
          onChanged={() => void qc.invalidateQueries({ queryKey: ["hr", "intake", "companies"] })}
        />
      )}

      {pendingInvites.length > 0 && (
        <Card className="mt-5 p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Self-service intake ({pendingInvites.length})</h2>
            <p className="text-xs text-muted">Staff invited to fill in their own onboarding &amp; vault details</p>
          </div>
          <div className="mt-3 divide-y divide-border">
            {pendingInvites.map((inv) => (
              <div key={inv.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <span className="font-medium">{inv.firstName} {inv.lastName}</span>{" "}
                  <span className="text-muted">({inv.email})</span>
                  <p className="text-xs text-muted">
                    {inv.entityName} · {inv.jobTitle || "Role TBD"} · Starts {day(inv.joinedOn)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={inv.status === "submitted" ? "ok" : "warn"}>
                    {inv.status === "submitted" ? "Ready for review" : "Waiting for staff"}
                  </Badge>
                  {inv.status === "submitted" && (
                    <Button type="button" size="sm" onClick={() => setReviewing(inv)}>
                      Review &amp; approve
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="cx-fields mt-6 flex flex-wrap gap-3">
        <div className="cx-wide relative min-w-64 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <Input aria-label="Search people" placeholder="Search by name, staff ID, job or department" className="pl-9" value={search.q ?? ""} onChange={(e) => set({ q: e.target.value || undefined })} />
        </div>
        <Select aria-label="Company or unit" className="w-auto" value={search.unit ?? ""} onChange={(e) => set({ unit: e.target.value || undefined })}>
          <option value="">All companies</option>
          {options?.units
            .filter((u) => u.canAdd)
            .map((u) => (
              <option key={u.id} value={u.id}>
                {u.path.join(" › ")}
              </option>
            ))}
        </Select>
        <Select aria-label="Status" className="w-auto" value={search.status ?? "active"} onChange={(e) => set({ status: e.target.value === "active" ? undefined : (e.target.value as "left" | "all") })}>
          <option value="active">Working here</option>
          <option value="left">Left</option>
          <option value="all">Everyone</option>
        </Select>
      </div>

      <Card className="mt-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
              <th className="px-4 py-3 font-medium">Name</th>
              <th className="px-4 py-3 font-medium">Staff ID</th>
              <th className="px-4 py-3 font-medium">Job</th>
              <th className="px-4 py-3 font-medium">Company</th>
              <th className="px-4 py-3 font-medium">Category</th>
              <th className="px-4 py-3 font-medium">Joined</th>
            </tr>
          </thead>
          <tbody>
            {data?.people.map((p) => (
              <tr key={p.id} className="border-b border-border last:border-0 hover:bg-surface-2">
                <td className="px-4 py-3">
                  <Link to="/hr/people/$id" params={{ id: p.id }} className="font-medium hover:underline">
                    {p.name}
                  </Link>
                  {p.email && <span className="block text-xs text-muted">{p.email}</span>}
                </td>
                <td className="whitespace-nowrap px-4 py-3 font-mono text-xs">{p.id}</td>
                <td className="px-4 py-3">
                  {p.jobTitle}
                  {p.departmentName && <span className="block text-xs text-muted">{p.departmentName}</span>}
                </td>
                <td className="px-4 py-3">{p.entityName}</td>
                <td className="px-4 py-3">
                  <Badge className="whitespace-nowrap" tone={p.status === "left" ? "danger" : "neutral"}>{p.status === "left" ? "Left" : CATEGORY_LABEL[p.category]}</Badge>
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-muted">{day(p.joinedOn)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {isLoading && <p className="px-4 py-6 text-center text-sm text-muted">Loading…</p>}
        {error && <p className="px-4 py-6 text-center text-sm text-danger">{error.message}</p>}
        {data && !data.people.length && (
          <p className="px-4 py-8 text-center text-sm text-muted">{data.canAdd ? (q ? "Nobody matches that search." : "No employees yet. Add the first one.") : "Keeping staff records needs the HR officer or HR admin role."}</p>
        )}
      </Card>
      {data && data.people.length > 0 && <p className="mt-2 text-xs text-muted">{data.people.length} {data.people.length === 1 ? "person" : "people"}</p>}
      {inviteOpen && options && (
        <SendIntakeDialog
          options={options}
          onClose={() => setInviteOpen(false)}
          onCreated={() => void qc.invalidateQueries({ queryKey: ["hr", "intake"] })}
        />
      )}
      {reviewing && options && (
        <ApproveIntakeDialog
          invite={reviewing}
          options={options}
          onClose={() => setReviewing(null)}
          onApproved={(empId) => {
            setReviewing(null);
            void qc.invalidateQueries({ queryKey: ["hr", "intake"] });
            void qc.invalidateQueries({ queryKey: ["hr", "intake", "companies"] });
            void qc.invalidateQueries({ queryKey: ["hr", "people"] });
            navigate({ to: "/hr/people/$id", params: { id: empId } });
          }}
        />
      )}
    </div>
  );
}

function SendIntakeDialog({ options, onClose, onCreated }: { options: NonNullable<ReturnType<typeof useHrOptions>["data"]>; onClose: () => void; onCreated: () => void }) {
  const units = options.units.filter((u) => u.canAdd);
  const [entityId, setEntityId] = useState(units[0]?.id ?? "");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [category, setCategory] = useState<EmploymentCategory>("probation");
  const [joinedOn, setJoinedOn] = useState(today());
  const [sendEmail, setSendEmail] = useState(true);
  const [createdLink, setCreatedLink] = useState("");
  const [copied, setCopied] = useState(false);

  const create = useMutation({
    mutationFn: () => api("POST /api/hr/intake", { body: { entityId, email, firstName, lastName, jobTitle, category, joinedOn, sendEmail } }),
    onSuccess: (res) => {
      setCreatedLink(res.link);
      onCreated();
      toast(res.emailed ? "Intake link sent by email." : "Intake link created.");
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!create.isPending) create.mutate();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Send self-service intake form" description="The new starter fills in their own personal, ID, bank, and emergency details without HR typing them.">
      {createdLink ? (
        <div className="grid gap-4">
          <p className="text-sm text-muted">Share this 7-day link with {firstName}:</p>
          <div className="flex items-center gap-2 rounded-md border border-border bg-surface-2 p-2.5">
            <code className="min-w-0 flex-1 truncate text-xs">{createdLink}</code>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                void navigator.clipboard.writeText(createdLink);
                setCopied(true);
              }}
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <div className="flex justify-end">
            <Button type="button" onClick={onClose}>Done</Button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="First name *" htmlFor="si-first">
              <Input id="si-first" required value={firstName} onChange={(e) => setFirstName(e.target.value)} />
            </Field>
            <Field label="Last name *" htmlFor="si-last">
              <Input id="si-last" required value={lastName} onChange={(e) => setLastName(e.target.value)} />
            </Field>
            <Field label="Email *" htmlFor="si-email">
              <Input id="si-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label="Company *" htmlFor="si-unit">
              <Select id="si-unit" value={entityId} onChange={(e) => setEntityId(e.target.value)}>
                {units.map((u) => <option key={u.id} value={u.id}>{u.path.join(" › ")}</option>)}
              </Select>
            </Field>
            <Field label="Job title" htmlFor="si-job">
              <Input id="si-job" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />
            </Field>
            <Field label="Start date *" htmlFor="si-joined">
              <Input id="si-joined" type="date" required value={joinedOn} onChange={(e) => setJoinedOn(e.target.value)} />
            </Field>
            <Field label="Category" htmlFor="si-cat" className="sm:col-span-2">
              <Select id="si-cat" value={category} onChange={(e) => setCategory(e.target.value as EmploymentCategory)}>
                {EmploymentCategory.options.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
              </Select>
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} /> Email the link to them automatically
          </label>
          {create.error && <p className="text-sm text-danger">{create.error.message}</p>}
          <div className="cx-actions flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={create.isPending}>
              <Send className="h-4 w-4" /> {create.isPending ? "Creating…" : "Create & send link"}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function ApproveIntakeDialog({ invite, options, onClose, onApproved }: { invite: IntakeInvite; options: NonNullable<ReturnType<typeof useHrOptions>["data"]>; onClose: () => void; onApproved: (employeeId: string) => void }) {
  const [entityId, setEntityId] = useState(invite.entityId);
  const [jobTitle, setJobTitle] = useState(invite.jobTitle || "");
  const [category, setCategory] = useState<EmploymentCategory>(invite.category);
  const [joinedOn, setJoinedOn] = useState(invite.joinedOn);
  const [departmentCode, setDepartmentCode] = useState("");
  const [workLocation, setWorkLocation] = useState("");
  const p = invite.payload || {};

  const approve = useMutation({
    mutationFn: () =>
      api("POST /api/hr/intake/:id/approve", {
        params: { id: invite.id },
        body: { entityId, jobTitle, category, joinedOn, departmentCode, workLocation },
      }),
    onSuccess: (res) => {
      toast(`Created ${res.employee.id} (${res.employee.name}).`);
      onApproved(res.employee.id);
    },
  });

  const cancel = useMutation({
    mutationFn: () => api("POST /api/hr/intake/:id/cancel", { params: { id: invite.id } }),
    onSuccess: () => {
      toast("Intake submission cancelled.");
      onClose();
    },
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Review & approve staff intake" description={`${p.firstName || invite.firstName} ${p.lastName || invite.lastName} (${invite.email})`}>
      <div className="grid gap-4">
        <div className="grid gap-2 rounded-lg border border-border bg-surface-2 p-3 text-xs sm:grid-cols-2">
          <div><span className="text-muted">Phone:</span> {p.workPhone || "—"}</div>
          <div><span className="text-muted">Date of birth:</span> {p.dateOfBirth || "—"}</div>
          <div><span className="text-muted">ID:</span> {p.idNumber ? `${p.idType || "ID"}: ${p.idNumber}` : "—"}</div>
          <div><span className="text-muted">SSNIT / TIN:</span> {[p.ssnit, p.tin].filter(Boolean).join(" / ") || "—"}</div>
          <div className="sm:col-span-2"><span className="text-muted">Bank / MoMo:</span> {[p.bankName, p.bankAccountNumber, p.momoNumber].filter(Boolean).join(" · ") || "—"}</div>
          <div className="sm:col-span-2"><span className="text-muted">Emergency:</span> {[p.emergencyName, p.emergencyRelation, p.emergencyPhone].filter(Boolean).join(" · ") || "—"}</div>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!approve.isPending) approve.mutate();
          }}
          className="grid gap-3 sm:grid-cols-2"
        >
          <Field label="Company *" htmlFor="ap-unit">
            <Select id="ap-unit" value={entityId} onChange={(e) => setEntityId(e.target.value)}>
              {options.units.filter((u) => u.canAdd).map((u) => <option key={u.id} value={u.id}>{u.path.join(" › ")}</option>)}
            </Select>
          </Field>
          <Field label="Department" htmlFor="ap-dept">
            <Select id="ap-dept" value={departmentCode} onChange={(e) => setDepartmentCode(e.target.value)}>
              <option value="">None</option>
              {options.departments.map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
            </Select>
          </Field>
          <Field label="Job title *" htmlFor="ap-job">
            <Input id="ap-job" required value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />
          </Field>
          <Field label="Category" htmlFor="ap-cat">
            <Select id="ap-cat" value={category} onChange={(e) => setCategory(e.target.value as EmploymentCategory)}>
              {EmploymentCategory.options.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
            </Select>
          </Field>
          <Field label="Start date *" htmlFor="ap-join">
            <Input id="ap-join" type="date" required value={joinedOn} onChange={(e) => setJoinedOn(e.target.value)} />
          </Field>
          <Field label="Work location" htmlFor="ap-loc">
            <Input id="ap-loc" value={workLocation} onChange={(e) => setWorkLocation(e.target.value)} />
          </Field>
          {approve.error && <p className="text-sm text-danger sm:col-span-2">{approve.error.message}</p>}
          <div className="flex justify-between gap-2 pt-2 sm:col-span-2">
            <Button type="button" variant="danger" onClick={() => cancel.mutate()} disabled={cancel.isPending}>
              <X className="h-4 w-4" /> Decline
            </Button>
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
              <Button type="submit" disabled={approve.isPending}>
                {approve.isPending ? "Creating…" : "Approve & create record"}
              </Button>
            </div>
          </div>
        </form>
      </div>
    </Dialog>
  );
}

function CompanyIntakeLinksPanel({ companies, onChanged }: { companies: CompanyIntakeLink[]; onChanged: () => void }) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [revealedLinks, setRevealedLinks] = useState<Record<string, string>>({});

  const createOrRotate = useMutation({
    mutationFn: ({ entityId, rotate }: { entityId: string; rotate: boolean }) =>
      api("POST /api/hr/intake/companies", { body: { entityId, rotate } }),
    onMutate: ({ entityId }) => setBusyId(entityId),
    onSuccess: (res, vars) => {
      if (res.link) {
        setRevealedLinks((prev) => ({ ...prev, [vars.entityId]: res.link }));
      }
      onChanged();
      toast(vars.rotate ? `Regenerated onboarding link for ${res.record.entityName}. Copy it now — it is only shown once.` : `Created onboarding link for ${res.record.entityName}. Copy it now — it is only shown once.`);
    },
    onError: (err) => toast(err.message),
    onSettled: () => setBusyId(null),
  });

  const toggle = useMutation({
    mutationFn: ({ entityId, active }: { entityId: string; active: boolean }) =>
      api("POST /api/hr/intake/companies/toggle", { body: { entityId, active } }),
    onMutate: ({ entityId }) => setBusyId(entityId),
    onSuccess: (rec) => {
      onChanged();
      toast(rec.active ? `Enabled onboarding link for ${rec.entityName}.` : `Paused onboarding link for ${rec.entityName}.`);
    },
    onError: (err) => toast(err.message),
    onSettled: () => setBusyId(null),
  });

  const copyLink = (entityId: string, entityName: string, link: string) => {
    if (!link) return;
    void navigator.clipboard.writeText(link);
    setCopiedId(entityId);
    toast(`Copied ${entityName} onboarding link.`);
    setTimeout(() => setCopiedId((cur) => (cur === entityId ? null : cur)), 2000);
  };

  return (
    <Card className="mt-5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Building2 className="h-4 w-4 text-accent" />
          <h2 className="text-sm font-semibold">Company Onboarding Links (Parent &amp; Subsidiaries)</h2>
        </div>
        <p className="text-xs text-muted">Share one reusable onboarding link per legal company; submissions land in HR&apos;s approval queue.</p>
      </div>
      <div className="mt-3 divide-y divide-border">
        {companies.map((c) => {
          const busy = busyId === c.entityId;
          const availableLink = revealedLinks[c.entityId] || c.link;
          const hasLink = Boolean(c.updatedAt || availableLink);
          const statusLabel = !hasLink ? "Not created" : c.active ? "Active" : "Paused";
          const statusTone = !hasLink ? "neutral" : c.active ? "ok" : "warn";
          return (
            <div key={c.entityId} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{c.entityName}</span>
                  <Badge tone="neutral">{c.isParent ? "Parent" : "Subsidiary"}</Badge>
                  <Badge tone={statusTone}>{statusLabel}</Badge>
                  {c.pendingCount > 0 && (
                    <Badge tone="ok">{c.pendingCount} pending review</Badge>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-muted">
                  {c.legalName}
                  {c.submissionCount > 0 ? ` · ${c.submissionCount} ${c.submissionCount === 1 ? "submission" : "submissions"} total` : ""}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {!hasLink ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy}
                    onClick={() => createOrRotate.mutate({ entityId: c.entityId, rotate: false })}
                  >
                    <Link2 className="h-3.5 w-3.5" /> Create Link
                  </Button>
                ) : (
                  <>
                    {availableLink && (
                      <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => copyLink(c.entityId, c.entityName, availableLink)}>
                        {copiedId === c.entityId ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedId === c.entityId ? "Copied" : "Copy Link"}
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => toggle.mutate({ entityId: c.entityId, active: !c.active })}
                    >
                      {c.active ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      {c.active ? "Pause" : "Enable"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => createOrRotate.mutate({ entityId: c.entityId, rotate: true })}
                    >
                      <RefreshCw className="h-3.5 w-3.5" /> Regenerate
                    </Button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

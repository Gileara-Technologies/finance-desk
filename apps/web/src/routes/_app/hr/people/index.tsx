import {
  CATEGORY_LABEL,
  EmploymentCategory,
  NewEmployee,
  type CompanyIntakeLink,
  type EmployeeSummary,
  type IntakeInvite,
} from "@finance-desk/contracts";
import { qrMatrix } from "@finance-desk/core/qr";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  Building2,
  Check,
  Copy,
  Download,
  Link2,
  Lock,
  Pause,
  Play,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  Send,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { useDeferredValue, useMemo, useState, type FormEvent } from "react";
import { z } from "zod";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import {
  EmptyState,
  FilterBar,
  FlatSection,
  MetricTile,
  PageBody,
  PageHeader,
  PageShell,
  StatStrip,
} from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton, StatStripSkeleton } from "@/components/ui/skeleton";
import { StepModal, type StepModalStep } from "@/components/ui/step-modal";
import { api } from "@/lib/api";
import { day, hrKeys, today, useHrOptions, usePeople } from "@/lib/hr";
import { diskName, saveBlob } from "@/lib/platform";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/hr/people/")({
  validateSearch: z.object({ q: z.string().optional(), unit: z.string().optional(), status: z.enum(["active", "left", "all"]).optional() }),
  component: People,
});

type QrTarget = {
  title: string;
  subtitle?: string;
  url: string;
  fileStem: string;
};

/** The staff register for the companies this person keeps HR records for. */
function People() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const qc = useQueryClient();
  const q = useDeferredValue(search.q ?? "");
  const currentUnit = useCurrentUnit();
  const options = useHrOptions().data;
  const { data, isLoading, error } = usePeople({ q: q || undefined, unit: search.unit || currentUnit?.id, status: search.status });
  const intake = useQuery({ queryKey: ["hr", "intake", currentUnit?.id], queryFn: () => api("GET /api/hr/intake", { unit: currentUnit?.id }) });
  const companyLinks = useQuery({ queryKey: ["hr", "intake", "companies", currentUnit?.id], queryFn: () => api("GET /api/hr/intake/companies", { unit: currentUnit?.id }) });
  const [addOpen, setAddOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [reviewing, setReviewing] = useState<IntakeInvite | null>(null);
  const [revealedInviteLinks, setRevealedInviteLinks] = useState<Record<string, string>>({});
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null);
  const [qrTarget, setQrTarget] = useState<QrTarget | null>(null);
  const set = (patch: Partial<typeof search>) => navigate({ search: (s) => ({ ...s, ...patch }), replace: true });
  const pendingInvites = (intake.data?.invites ?? []).filter((i) => i.status === "pending" || i.status === "submitted");
  const submittedInvites = pendingInvites.filter((i) => i.status === "submitted").length;

  const copyInviteLink = (inv: IntakeInvite, link: string) => {
    void navigator.clipboard.writeText(link);
    setCopiedInviteId(inv.id);
    toast(`Copied intake link for ${inv.firstName} ${inv.lastName}.`);
    setTimeout(() => setCopiedInviteId((cur) => (cur === inv.id ? null : cur)), 2000);
  };

  const columns: DataGridColumn<EmployeeSummary>[] = useMemo(
    () => [
      {
        key: "name",
        header: "Name",
        sortable: true,
        sortValue: (p) => p.name,
        render: (p) => (
          <div>
            <Link to="/hr/people/$id" params={{ id: p.id }} className="font-medium text-text hover:underline">
              {p.name}
            </Link>
            {p.email && <span className="block text-xs text-muted">{p.email}</span>}
          </div>
        ),
      },
      {
        key: "id",
        header: "Staff ID",
        sortable: true,
        sortValue: (p) => p.id,
        className: "whitespace-nowrap font-mono text-xs",
        render: (p) => p.id,
      },
      {
        key: "job",
        header: "Job",
        sortable: true,
        sortValue: (p) => p.jobTitle,
        render: (p) => (
          <div>
            <span>{p.jobTitle}</span>
            {p.departmentName && <span className="block text-xs text-muted">{p.departmentName}</span>}
          </div>
        ),
      },
      {
        key: "company",
        header: "Company",
        sortable: true,
        sortValue: (p) => p.entityName,
        render: (p) => p.entityName,
      },
      {
        key: "category",
        header: "Category",
        sortable: true,
        sortValue: (p) => (p.status === "left" ? "Left" : CATEGORY_LABEL[p.category]),
        render: (p) => (
          <Badge className="whitespace-nowrap" tone={p.status === "left" ? "danger" : "neutral"}>
            {p.status === "left" ? "Left" : CATEGORY_LABEL[p.category]}
          </Badge>
        ),
      },
      {
        key: "joined",
        header: "Joined",
        sortable: true,
        sortValue: (p) => p.joinedOn,
        className: "whitespace-nowrap text-muted tabular-nums",
        render: (p) => day(p.joinedOn),
      },
    ],
    [],
  );

  return (
    <PageShell>
      <PageHeader
        icon={<Users />}
        title="People"
        actions={
          data?.canAdd ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant="secondary" onClick={() => setInviteOpen(true)}>
                <Link2 className="h-3.5 w-3.5" /> Send intake
              </Button>
              <Button type="button" size="sm" variant="primary" onClick={() => setAddOpen(true)}>
                <UserPlus className="h-3.5 w-3.5" /> Add employee
              </Button>
            </div>
          ) : undefined
        }
      />

      <PageBody flush>
        {isLoading ? (
          <StatStripSkeleton cols={3} />
        ) : (
          <StatStrip cols={3}>
            <MetricTile
              label={search.status === "left" ? "Former staff" : search.status === "all" ? "Total staff" : "Active staff"}
              value={data?.people.length ?? 0}
              tone="accent"
            />
            <MetricTile
              label="Self-service intake"
              value={pendingInvites.length}
              hint={submittedInvites ? `${submittedInvites} ready for review` : "Pending submissions"}
              tone={submittedInvites > 0 ? "warn" : "default"}
            />
            <MetricTile
              label="Company intake links"
              value={companyLinks.data?.companies.filter((c) => c.active).length ?? 0}
              hint={companyLinks.data?.companies.length ? `of ${companyLinks.data.companies.length} companies active` : "Reusable onboarding links"}
              tone="default"
            />
          </StatStrip>
        )}

        <FilterBar>
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <Input
              aria-label="Search people"
              placeholder="Search by name, staff ID, job or department"
              className="pl-9"
              value={search.q ?? ""}
              onChange={(e) => set({ q: e.target.value || undefined })}
            />
          </div>
          <Select aria-label="Unit" className="w-auto" value={search.unit ?? ""} onChange={(e) => set({ unit: e.target.value || undefined })}>
            <option value="">All companies</option>
            {options?.units
              .filter((u) => u.canAdd)
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.path.join(" › ")}
                </option>
              ))}
          </Select>
          <Select
            aria-label="Status"
            className="w-auto"
            value={search.status ?? "active"}
            onChange={(e) => set({ status: e.target.value === "active" ? undefined : (e.target.value as "left" | "all") })}
          >
            <option value="active">Working here</option>
            <option value="left">Left</option>
            <option value="all">Everyone</option>
          </Select>
        </FilterBar>

        {isLoading ? (
          <div className="space-y-2.5" role="status" aria-label="Loading people">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : error ? (
          <p className="text-sm text-danger">{error.message}</p>
        ) : (
          <DataGrid
            id="hr-people"
            flush
            columns={columns}
            rows={data?.people ?? []}
            rowKey={(p) => p.id}
            onRowOpen={(p) => void navigate({ to: "/hr/people/$id", params: { id: p.id } })}
            empty={
              <EmptyState
                compact
                icon={<Users className="h-6 w-6" />}
                title={data?.canAdd ? (q ? "Nobody matches that search." : "No employees yet. Add the first one.") : "HR officer or admin role required"}
                description={!data?.canAdd ? "Keeping staff records needs the HR officer or HR admin role." : undefined}
                action={
                  data?.canAdd && !q ? (
                    <Button type="button" size="sm" variant="primary" onClick={() => setAddOpen(true)}>
                      <UserPlus className="h-3.5 w-3.5" /> Add employee
                    </Button>
                  ) : undefined
                }
              />
            }
          />
        )}

        {pendingInvites.length > 0 && (
          <FlatSection
            title="Self-service intake"
            badge={<Badge tone={submittedInvites > 0 ? "ok" : "warn"}>{pendingInvites.length}</Badge>}
            action={<span className="text-xs text-muted">Staff invited to fill in their own onboarding &amp; vault details</span>}
          >
            <div className="divide-y divide-border">
              {pendingInvites.map((inv) => {
                const inviteLink =
                  revealedInviteLinks[inv.id] ||
                  (typeof (inv as Record<string, unknown>).link === "string" ? ((inv as Record<string, unknown>).link as string) : "");
                const fullName = `${inv.firstName} ${inv.lastName}`.trim();
                return (
                  <div key={inv.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                    <div className="min-w-0">
                      <span className="font-medium">{inv.firstName} {inv.lastName}</span>{" "}
                      <span className="text-muted">({inv.email})</span>
                      <p className="text-xs text-muted">
                        {inv.entityName} · {inv.jobTitle || "Role TBD"} · Starts {day(inv.joinedOn)}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={inv.status === "submitted" ? "ok" : "warn"}>
                        {inv.status === "submitted" ? "Ready for review" : "Waiting for staff"}
                      </Badge>
                      {inv.status === "pending" && inviteLink && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => copyInviteLink(inv, inviteLink)}
                          >
                            {copiedInviteId === inv.id ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                            {copiedInviteId === inv.id ? "Copied" : "Copy link"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              setQrTarget({
                                title: fullName || inv.email,
                                subtitle: `Scan to complete staff onboarding · ${inv.entityName}`,
                                url: inviteLink,
                                fileStem: fullName || inv.email,
                              })
                            }
                          >
                            <QrCode className="h-3.5 w-3.5" /> QR Code
                          </Button>
                        </>
                      )}
                      {inv.status === "submitted" && (
                        <Button type="button" size="sm" onClick={() => setReviewing(inv)}>
                          Review &amp; approve
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </FlatSection>
        )}

        {companyLinks.data?.canManage && companyLinks.data.companies.length > 0 && (
          <CompanyIntakeLinksPanel
            companies={companyLinks.data.companies}
            onChanged={() => void qc.invalidateQueries({ queryKey: ["hr", "intake", "companies"] })}
            onShowQr={setQrTarget}
          />
        )}

        {options && (
          <AddEmployeeStepModal
            open={addOpen}
            onOpenChange={setAddOpen}
            options={options}
            defaultEntityId={search.unit || currentUnit?.id}
            onCreated={(saved) => {
              qc.setQueryData(hrKeys.person(saved.id), saved);
              void qc.invalidateQueries({ queryKey: ["hr", "people"] });
              setAddOpen(false);
              toast(`Added ${saved.name} (${saved.id}).`);
              void navigate({ to: "/hr/people/$id", params: { id: saved.id } });
            }}
          />
        )}

        {inviteOpen && options && (
          <SendIntakeDialog
            options={options}
            onClose={() => setInviteOpen(false)}
            onCreated={(inviteId, link) => {
              if (inviteId && link) {
                setRevealedInviteLinks((prev) => ({ ...prev, [inviteId]: link }));
              }
              void qc.invalidateQueries({ queryKey: ["hr", "intake"] });
            }}
            onShowQr={(target) => {
              setInviteOpen(false);
              setQrTarget(target);
            }}
          />
        )}
        {qrTarget && <OnboardingQrDialog target={qrTarget} onClose={() => setQrTarget(null)} />}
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
              void navigate({ to: "/hr/people/$id", params: { id: empId } });
            }}
          />
        )}
      </PageBody>
    </PageShell>
  );
}

function AddEmployeeStepModal({
  open,
  onOpenChange,
  options,
  defaultEntityId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  options: NonNullable<ReturnType<typeof useHrOptions>["data"]>;
  defaultEntityId?: string;
  onCreated: (saved: Awaited<ReturnType<typeof api<"POST /api/hr/people">>>) => void;
}) {
  const addable = options.units.filter((u) => u.canAdd);
  const initialEntity = addable.find((u) => u.id === defaultEntityId)?.id ?? addable[0]?.id ?? "";

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [otherNames, setOtherNames] = useState("");
  const [preferredName, setPreferredName] = useState("");
  const [email, setEmail] = useState("");
  const [workPhone, setWorkPhone] = useState("");
  const [entityId, setEntityId] = useState(initialEntity);
  const [positionId, setPositionId] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [departmentCode, setDepartmentCode] = useState("");
  const [orgUnitId, setOrgUnitId] = useState("");
  const [joinedOn, setJoinedOn] = useState(today());
  const [category, setCategory] = useState<EmploymentCategory>("probation");
  const [workLocation, setWorkLocation] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);

  const reset = () => {
    setFirstName("");
    setLastName("");
    setOtherNames("");
    setPreferredName("");
    setEmail("");
    setWorkPhone("");
    setEntityId(initialEntity);
    setPositionId("");
    setJobTitle("");
    setDepartmentCode("");
    setOrgUnitId("");
    setJoinedOn(today());
    setCategory("probation");
    setWorkLocation("");
    setSubmitError(null);
  };

  const handleOpenChange = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };

  const save = useMutation({
    mutationFn: (body: NewEmployee) => api("POST /api/hr/people", { body }),
    onSuccess: (saved) => {
      reset();
      onCreated(saved);
    },
    onError: (err) => setSubmitError(err.message),
  });

  const companies = addable.filter((u) => u.path.length <= 2);
  const selectedUnit = addable.find((u) => u.id === entityId);
  const selectedCompany =
    selectedUnit && selectedUnit.path.length >= 3
      ? companies.find((c) => c.path.length === 2 && c.path[1] === selectedUnit.path[1]) ?? selectedUnit
      : selectedUnit ?? null;
  const childComponents =
    selectedCompany && selectedCompany.path.length === 2
      ? addable.filter((u) => u.path.length >= 3 && u.path[1] === selectedCompany.path[1])
      : [];
  const selectedComponentId = selectedUnit && selectedUnit.path.length >= 3 ? selectedUnit.id : "";
  const matchIds = new Set([entityId, selectedCompany?.id].filter(Boolean) as string[]);
  const orgUnits = options.orgUnits.filter((o) => matchIds.has(o.entityId));
  const positions = options.positions.filter((p) => matchIds.has(p.entityId));

  const deptName = options.departments.find((d) => d.code === departmentCode)?.name;
  const orgUnitName = orgUnits.find((o) => o.id === orgUnitId)?.name;

  const steps: StepModalStep[] = [
    {
      id: "identity",
      title: "Identity and contact",
      subtitle: "Enter the employee's legal name and work contact details.",
      validate: () => {
        if (!firstName.trim()) return "Enter their first name.";
        if (!lastName.trim()) return "Enter their last name.";
        if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
          return "That email does not look right.";
        }
        return null;
      },
      content: (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="First name *" htmlFor="wiz-first">
            <Input id="wiz-first" autoFocus value={firstName} onChange={(e) => setFirstName(e.target.value)} />
          </Field>
          <Field label="Last name *" htmlFor="wiz-last">
            <Input id="wiz-last" value={lastName} onChange={(e) => setLastName(e.target.value)} />
          </Field>
          <Field label="Other names" htmlFor="wiz-other">
            <Input id="wiz-other" value={otherNames} onChange={(e) => setOtherNames(e.target.value)} />
          </Field>
          <Field label="Known as" htmlFor="wiz-pref" hint="If not their first name">
            <Input id="wiz-pref" value={preferredName} onChange={(e) => setPreferredName(e.target.value)} />
          </Field>
          <Field label="Work email" htmlFor="wiz-email" hint="Links the record to their Centra sign-in">
            <Input id="wiz-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="Work phone" htmlFor="wiz-phone">
            <Input id="wiz-phone" value={workPhone} onChange={(e) => setWorkPhone(e.target.value)} />
          </Field>
        </div>
      ),
    },
    {
      id: "role",
      title: "Role & Reporting",
      subtitle: "Choose the employing company, position, job title, and department.",
      validate: () => {
        if (!entityId) return "Choose the employing company or unit.";
        if (!jobTitle.trim()) return "Enter their job title.";
        return null;
      },
      content: (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Employing company *" htmlFor="wiz-company" className={childComponents.length > 0 ? "" : "sm:col-span-2"}>
            <Select id="wiz-company" value={selectedCompany?.id ?? entityId} onChange={(e) => setEntityId(e.target.value)}>
              <option value="">Choose…</option>
              {(companies.length ? companies : addable).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.path.join(" › ")}
                </option>
              ))}
            </Select>
          </Field>
          {childComponents.length > 0 && (
            <Field label="Component" htmlFor="wiz-comp">
              <Select id="wiz-comp" value={selectedComponentId} onChange={(e) => setEntityId(e.target.value || selectedCompany!.id)}>
                <option value="">Subsidiary level ({selectedCompany!.name})</option>
                {childComponents.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field
            label="Position"
            htmlFor="wiz-pos"
            className="sm:col-span-2"
            hint={positions.length ? "Choosing a position fills in the job title" : "No positions in this company yet."}
          >
            <Select
              id="wiz-pos"
              disabled={!positions.length}
              value={positionId}
              onChange={(e) => {
                setPositionId(e.target.value);
                const p = positions.find((x) => x.id === e.target.value);
                if (p) setJobTitle(p.title);
              }}
            >
              <option value="">None</option>
              {positions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                  {p.grade ? ` (${p.grade})` : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Job title *" htmlFor="wiz-title" className="sm:col-span-2">
            <Input id="wiz-title" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />
          </Field>
          <Field label="Department" htmlFor="wiz-dept">
            <Select id="wiz-dept" value={departmentCode} onChange={(e) => setDepartmentCode(e.target.value)}>
              <option value="">None</option>
              {options.departments.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Org unit" htmlFor="wiz-org" hint={orgUnits.length ? undefined : "No org units yet"}>
            <Select id="wiz-org" disabled={!orgUnits.length} value={orgUnitId} onChange={(e) => setOrgUnitId(e.target.value)}>
              <option value="">None</option>
              {orgUnits.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      ),
    },
    {
      id: "start",
      title: "Pay & Start",
      subtitle: "Set the start date, employment category, and work location.",
      validate: () => {
        if (!joinedOn) return "Enter the start date.";
        return null;
      },
      content: (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Joined on *" htmlFor="wiz-joined">
              <Input id="wiz-joined" type="date" value={joinedOn} onChange={(e) => setJoinedOn(e.target.value)} />
            </Field>
            <Field label="Employment category *" htmlFor="wiz-cat">
              <Select id="wiz-cat" value={category} onChange={(e) => setCategory(e.target.value as EmploymentCategory)}>
                {(Object.keys(CATEGORY_LABEL) as EmploymentCategory[]).map((k) => (
                  <option key={k} value={k}>
                    {CATEGORY_LABEL[k]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Work location" htmlFor="wiz-loc" className="sm:col-span-2" hint="For example: Accra head office">
              <Input id="wiz-loc" value={workLocation} onChange={(e) => setWorkLocation(e.target.value)} />
            </Field>
          </div>
          <div className="flex items-start gap-2.5 rounded-lg border border-border bg-surface-2/40 px-3.5 py-2.5 text-xs text-muted">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
            <span>
              Sensitive pay, bank, identification, and date of birth are stored in the restricted HR vault once the staff ID is issued.
            </span>
          </div>
        </div>
      ),
    },
    {
      id: "review",
      title: "Review and save",
      subtitle: "Verify details before Centra issues the next staff ID.",
      content: (
        <div className="space-y-4">
          <dl className="grid gap-x-6 gap-y-3 rounded-lg border border-border bg-surface-2/35 p-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-[11px] font-medium text-muted">Full name</dt>
              <dd className="mt-0.5 font-medium text-text">
                {[firstName, otherNames, lastName].filter(Boolean).join(" ")}
                {preferredName ? ` (${preferredName})` : ""}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium text-muted">Contact</dt>
              <dd className="mt-0.5 text-text">{[email, workPhone].filter(Boolean).join(" · ") || "–"}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium text-muted">Unit</dt>
              <dd className="mt-0.5 text-text">{selectedUnit ? selectedUnit.path.join(" › ") : "–"}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium text-muted">Job title</dt>
              <dd className="mt-0.5 text-text">{jobTitle}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium text-muted">Department &amp; Org unit</dt>
              <dd className="mt-0.5 text-text">{[deptName, orgUnitName].filter(Boolean).join(" · ") || "None"}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium text-muted">Start &amp; Category</dt>
              <dd className="mt-0.5 text-text">
                {day(joinedOn)} · {CATEGORY_LABEL[category]}
              </dd>
            </div>
            {workLocation && (
              <div className="sm:col-span-2">
                <dt className="text-[11px] font-medium text-muted">Work location</dt>
                <dd className="mt-0.5 text-text">{workLocation}</dd>
              </div>
            )}
          </dl>
          {submitError && <p role="alert" className="text-sm text-danger">{submitError}</p>}
        </div>
      ),
    },
  ];

  const handleFinish = async () => {
    setSubmitError(null);
    const parsed = NewEmployee.safeParse({
      firstName,
      lastName,
      otherNames,
      preferredName,
      email,
      workPhone,
      joinedOn,
      formerIds: [],
      entityId,
      orgUnitId,
      departmentCode,
      positionId,
      jobTitle,
      category,
      workLocation,
    });
    if (!parsed.success) {
      setSubmitError(parsed.error.issues[0]?.message || "Please check all required fields.");
      return;
    }
    await save.mutateAsync(parsed.data);
  };

  return (
    <StepModal
      open={open}
      onOpenChange={handleOpenChange}
      size="lg"
      title="Add employee"
      description="Centra issues the next staff ID automatically."
      steps={steps}
      onFinish={handleFinish}
      finishLabel="Add employee"
      loading={save.isPending}
    />
  );
}

function SendIntakeDialog({
  options,
  onClose,
  onCreated,
  onShowQr,
}: {
  options: NonNullable<ReturnType<typeof useHrOptions>["data"]>;
  onClose: () => void;
  onCreated: (inviteId: string, link: string) => void;
  onShowQr: (target: QrTarget) => void;
}) {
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
      onCreated(res.invite.id, res.link);
      toast(res.emailed ? "Intake link sent by email." : "Intake link created.");
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!create.isPending) create.mutate();
  };

  const selectedUnitName = units.find((u) => u.id === entityId)?.path.slice(-1)[0] ?? "";

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="md"
      title="Send self-service intake form"
      description="The new starter fills in their own personal, ID, bank, and emergency details without HR typing them."
      footer={
        createdLink ? (
          <>
            <span />
            <Button type="button" onClick={onClose}>
              Done
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" form="send-intake-form" loading={create.isPending}>
              <Send className="h-3.5 w-3.5" /> Create &amp; send link
            </Button>
          </>
        )
      }
    >
      {createdLink ? (
        <div className="grid gap-4">
          <p className="text-sm text-muted">Share this 7-day link with {firstName}:</p>
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-surface-2 p-2.5">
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
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                const fullName = `${firstName} ${lastName}`.trim();
                onShowQr({
                  title: fullName || email,
                  subtitle: selectedUnitName ? `Scan to complete staff onboarding · ${selectedUnitName}` : "Scan to complete staff onboarding",
                  url: createdLink,
                  fileStem: fullName || email,
                });
              }}
            >
              <QrCode className="h-3.5 w-3.5" /> QR Code
            </Button>
          </div>
        </div>
      ) : (
        <form id="send-intake-form" onSubmit={submit} className="grid gap-4">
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
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.path.join(" › ")}
                  </option>
                ))}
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
                {EmploymentCategory.options.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABEL[c]}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} /> Email the link to them automatically
          </label>
          {create.error && <p className="text-sm text-danger">{create.error.message}</p>}
        </form>
      )}
    </Dialog>
  );
}

function ApproveIntakeDialog({
  invite,
  options,
  onClose,
  onApproved,
}: {
  invite: IntakeInvite;
  options: NonNullable<ReturnType<typeof useHrOptions>["data"]>;
  onClose: () => void;
  onApproved: (employeeId: string) => void;
}) {
  const [entityId, setEntityId] = useState(invite.entityId);
  const [jobTitle, setJobTitle] = useState(invite.jobTitle || "");
  const [category, setCategory] = useState<EmploymentCategory>(invite.category);
  const [joinedOn, setJoinedOn] = useState(invite.joinedOn);
  const [departmentCode, setDepartmentCode] = useState("");
  const [workLocation, setWorkLocation] = useState("");
  const p = invite.payload || {};
  const [orgUnitId, setOrgUnitId] = useState(p.orgUnitId || "");

  const addableUnits = options.units.filter((u) => u.canAdd);
  const companies = addableUnits.filter((u) => u.path.length <= 2);
  const selectedUnit = addableUnits.find((u) => u.id === entityId);
  const selectedCompany =
    selectedUnit && selectedUnit.path.length >= 3
      ? companies.find((c) => c.path.length === 2 && c.path[1] === selectedUnit.path[1]) ?? selectedUnit
      : selectedUnit ?? null;
  const childComponents =
    selectedCompany && selectedCompany.path.length === 2
      ? addableUnits.filter((u) => u.path.length >= 3 && u.path[1] === selectedCompany.path[1])
      : [];
  const selectedComponentId = selectedUnit && selectedUnit.path.length >= 3 ? selectedUnit.id : "";

  const approve = useMutation({
    mutationFn: () =>
      api("POST /api/hr/intake/:id/approve", {
        params: { id: invite.id },
        body: { entityId, orgUnitId, jobTitle, category, joinedOn, departmentCode, workLocation },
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
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title="Review & approve staff intake"
      description={`${p.firstName || invite.firstName} ${p.lastName || invite.lastName} (${invite.email})`}
      footer={
        <>
          <Button type="button" variant="danger" onClick={() => cancel.mutate()} loading={cancel.isPending}>
            <X className="h-3.5 w-3.5" /> Decline
          </Button>
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Close
            </Button>
            <Button type="submit" form="approve-intake-form" loading={approve.isPending}>
              Approve &amp; create record
            </Button>
          </div>
        </>
      }
    >
      <div className="grid gap-4">
        <div className="grid gap-2 rounded-lg border border-border bg-surface-2/40 p-3 text-xs sm:grid-cols-2">
          <div><span className="text-muted">Phone:</span> {p.workPhone || "–"}</div>
          <div><span className="text-muted">Date of birth:</span> {p.dateOfBirth || "–"}</div>
          <div><span className="text-muted">ID:</span> {p.idNumber ? `${p.idType || "ID"}: ${p.idNumber}` : "–"}</div>
          <div><span className="text-muted">SSNIT / TIN:</span> {[p.ssnit, p.tin].filter(Boolean).join(" / ") || "–"}</div>
          <div className="sm:col-span-2"><span className="text-muted">Bank / MoMo:</span> {[p.bankName, p.bankAccountNumber, p.momoNumber].filter(Boolean).join(" · ") || "–"}</div>
          <div className="sm:col-span-2"><span className="text-muted">Emergency:</span> {[p.emergencyName, p.emergencyRelation, p.emergencyPhone].filter(Boolean).join(" · ") || "–"}</div>
        </div>
        <form
          id="approve-intake-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!approve.isPending) approve.mutate();
          }}
          className="grid gap-3 sm:grid-cols-2"
        >
          <Field label="Company *" htmlFor="ap-unit">
            <Select id="ap-unit" value={selectedCompany?.id ?? entityId} onChange={(e) => setEntityId(e.target.value)}>
              {(companies.length ? companies : addableUnits).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.path.join(" › ")}
                </option>
              ))}
            </Select>
          </Field>
          {childComponents.length > 0 && (
            <Field label="Component" htmlFor="ap-comp">
              <Select id="ap-comp" value={selectedComponentId} onChange={(e) => setEntityId(e.target.value || selectedCompany!.id)}>
                <option value="">Subsidiary level ({selectedCompany!.name})</option>
                {childComponents.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Service or component unit" htmlFor="ap-unit-pick" hint={p.orgUnitId ? "The new hire chose this one. Change it if it is wrong." : undefined}>
            <Select id="ap-unit-pick" value={orgUnitId} onChange={(e) => setOrgUnitId(e.target.value)}>
              <option value="">None</option>
              {options.orgUnits
                .filter((o) => o.entityId === (selectedCompany?.id ?? entityId) || o.entityId === entityId)
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="Department" htmlFor="ap-dept">
            <Select id="ap-dept" value={departmentCode} onChange={(e) => setDepartmentCode(e.target.value)}>
              <option value="">None</option>
              {options.departments.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Job title *" htmlFor="ap-job">
            <Input id="ap-job" required value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />
          </Field>
          <Field label="Category" htmlFor="ap-cat">
            <Select id="ap-cat" value={category} onChange={(e) => setCategory(e.target.value as EmploymentCategory)}>
              {EmploymentCategory.options.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABEL[c]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Start date *" htmlFor="ap-join">
            <Input id="ap-join" type="date" required value={joinedOn} onChange={(e) => setJoinedOn(e.target.value)} />
          </Field>
          <Field label="Work location" htmlFor="ap-loc">
            <Input id="ap-loc" value={workLocation} onChange={(e) => setWorkLocation(e.target.value)} />
          </Field>
          {approve.error && <p className="text-sm text-danger sm:col-span-2">{approve.error.message}</p>}
        </form>
      </div>
    </Dialog>
  );
}

function CompanyIntakeLinksPanel({
  companies,
  onChanged,
  onShowQr,
}: {
  companies: CompanyIntakeLink[];
  onChanged: () => void;
  onShowQr: (target: QrTarget) => void;
}) {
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
      toast(
        vars.rotate
          ? `Regenerated onboarding link for ${res.record.entityName}. Copy it now. it is only shown once.`
          : `Created onboarding link for ${res.record.entityName}. Copy it now. it is only shown once.`,
      );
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
    <FlatSection
      title="Company onboarding links"
      icon={<Building2 />}
      badge={<Badge>{companies.length}</Badge>}
      action={<span className="text-xs text-muted">One reusable link per legal company; submissions land in HR&apos;s approval queue.</span>}
    >
      <div className="divide-y divide-border">
        {companies.map((c) => {
          const busy = busyId === c.entityId;
          const availableLink = revealedLinks[c.entityId] || c.link;
          const hasLink = Boolean(c.updatedAt || availableLink);
          const statusLabel = !hasLink ? "Not created" : c.active ? "Active" : "Paused";
          const statusTone = !hasLink ? "neutral" : c.active ? "ok" : "warn";
          return (
            <div key={c.entityId} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm md:px-6">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{c.entityName}</span>
                  <Badge tone="neutral">{c.isParent ? "Parent" : "Subsidiary"}</Badge>
                  <Badge tone={statusTone}>{statusLabel}</Badge>
                  {c.pendingCount > 0 && <Badge tone="ok">{c.pendingCount} pending review</Badge>}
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
                      <>
                        <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => copyLink(c.entityId, c.entityName, availableLink)}>
                          {copiedId === c.entityId ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                          {copiedId === c.entityId ? "Copied" : "Copy Link"}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={busy}
                          onClick={() =>
                            onShowQr({
                              title: c.entityName,
                              subtitle: "Scan to complete staff onboarding",
                              url: availableLink,
                              fileStem: c.entityName,
                            })
                          }
                        >
                          <QrCode className="h-3.5 w-3.5" /> QR Code
                        </Button>
                      </>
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
    </FlatSection>
  );
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function OnboardingQrDialog({ target, onClose }: { target: QrTarget; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const subtitle = target.subtitle || "Scan to complete staff onboarding";

  const { matrix, quiet, viewSize, path } = useMemo(() => {
    const m = qrMatrix(target.url);
    const q = 4;
    let d = "";
    m.forEach((row, r) => {
      row.forEach((dark, c) => {
        if (dark) d += `M${c + q} ${r + q}h1v1h-1z`;
      });
    });
    return { matrix: m, quiet: q, viewSize: m.length + q * 2, path: d };
  }, [target.url]);

  const copyUrl = () => {
    void navigator.clipboard.writeText(target.url);
    setCopied(true);
    toast(`Copied onboarding link for ${target.title}.`);
    setTimeout(() => setCopied(false), 2000);
  };

  const downloadPng = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const width = 760;
      const height = 920;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas rendering is not available.");

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);

      ctx.textAlign = "center";
      ctx.fillStyle = "#111827";
      ctx.font = "600 30px system-ui, -apple-system, Segoe UI, Roboto, sans-serif";
      ctx.fillText(target.title, width / 2, 76, width - 96);

      ctx.fillStyle = "#4b5563";
      ctx.font = "400 18px system-ui, -apple-system, Segoe UI, Roboto, sans-serif";
      ctx.fillText(subtitle, width / 2, 112, width - 96);

      const modulePx = Math.max(4, Math.floor(580 / viewSize));
      const qrPx = viewSize * modulePx;
      const originX = Math.floor((width - qrPx) / 2);
      const originY = 152;

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(originX, originY, qrPx, qrPx);
      ctx.fillStyle = "#000000";
      matrix.forEach((row, r) => {
        row.forEach((dark, c) => {
          if (dark) {
            ctx.fillRect(originX + (c + quiet) * modulePx, originY + (r + quiet) * modulePx, modulePx, modulePx);
          }
        });
      });

      ctx.fillStyle = "#6b7280";
      ctx.font = "400 14px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      ctx.fillText(target.url, width / 2, originY + qrPx + 52, width - 96);

      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("Could not create PNG image.");
      const where = await saveBlob(blob, `${diskName(target.fileStem)}-onboarding-qr.png`, ["Centra", "HR"]);
      toast(`Saved QR code PNG to ${where}.`);
    } catch (err) {
      toast((err as Error).message || "Could not download QR code.");
    } finally {
      setDownloading(false);
    }
  };

  const printQr = () => {
    const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" width="320" height="320" shape-rendering="crispEdges"><rect width="${viewSize}" height="${viewSize}" fill="#ffffff"/><path d="${path}" fill="#000000"/></svg>`;
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    iframe.setAttribute("aria-hidden", "true");
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument;
    const win = iframe.contentWindow;
    if (!doc || !win) {
      iframe.remove();
      window.print();
      return;
    }

    doc.open();
    doc.write(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(target.title)}: Staff Onboarding QR</title>
    <style>
      @page { margin: 20mm; }
      body {
        margin: 0;
        min-height: 100vh;
        display: flex;
        align-items: center;
        justify-content: center;
        font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
        color: #111827;
        background: #ffffff;
      }
      .card {
        text-align: center;
        padding: 32px 36px;
        border: 1px solid #e5e7eb;
        border-radius: 16px;
        max-width: 480px;
      }
      h1 { margin: 0 0 8px; font-size: 24px; font-weight: 600; }
      .sub { margin: 0 0 24px; font-size: 14px; color: #4b5563; }
      .qr { display: inline-block; padding: 12px; background: #ffffff; border-radius: 12px; }
      .url { margin: 20px 0 0; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; color: #6b7280; word-break: break-all; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${escapeHtml(target.title)}</h1>
      <p class="sub">${escapeHtml(subtitle)}</p>
      <div class="qr">${svgMarkup}</div>
      <p class="url">${escapeHtml(target.url)}</p>
    </div>
  </body>
</html>`);
    doc.close();

    const cleanup = () => setTimeout(() => iframe.remove(), 500);
    win.addEventListener("afterprint", cleanup, { once: true });
    win.focus();
    win.print();
    setTimeout(() => {
      if (iframe.isConnected) iframe.remove();
    }, 60_000);
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="md"
      title={target.title}
      description={subtitle}
      footer={
        <>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={() => void downloadPng()} disabled={downloading}>
              <Download className="h-3.5 w-3.5" /> {downloading ? "Saving…" : "Download PNG"}
            </Button>
            <Button type="button" variant="secondary" onClick={printQr}>
              <Printer className="h-3.5 w-3.5" /> Print
            </Button>
          </div>
          <Button type="button" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <div className="flex justify-center">
          <div className="rounded-xl border border-border bg-white p-4">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox={`0 0 ${viewSize} ${viewSize}`}
              width={240}
              height={240}
              shapeRendering="crispEdges"
              role="img"
              aria-label={`QR code for ${target.title}`}
              className="block h-60 w-60 max-w-full"
            >
              <rect width={viewSize} height={viewSize} fill="#ffffff" />
              <path d={path} fill="#000000" />
            </svg>
          </div>
        </div>

        <div className="flex items-center gap-2 rounded-md border border-border bg-surface-2 p-2.5">
          <code className="min-w-0 flex-1 truncate text-xs">{target.url}</code>
          <Button type="button" size="sm" variant="secondary" onClick={copyUrl}>
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

import {
  CONTRACT_DOC_KIND_LABEL,
  CONTRACT_TYPE_LABEL,
  ContractDocKind,
  ContractType,
  RecommendRenewal,
  TERMINATION_REASON_LABEL,
  type ContractDocList,
  type ContractDocRow,
  type TerminationReason,
} from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { FilePlus2, FileText, Search, Upload } from "lucide-react";
import { useMemo, useState } from "react";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { StatusBadge, TermsFields, termsOut, type Terms } from "@/components/hr/ContractDocParts";
import { EmptyState, FilterBar, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { StepModal, type StepModalStep } from "@/components/ui/step-modal";
import { api, upload } from "@/lib/api";
import { day, hrKeys, today, useContractDocs, useContractTemplates, usePeople } from "@/lib/hr";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/hr/documents/")({ component: Documents });

const STRUCTURED_KINDS: ReadonlySet<ContractDocKind> = new Set(["new", "renewal", "amendment", "termination"]);

/** Contract documents: those waiting for your signature, your team's contracts ending, and what HR keeps. */
function Documents() {
  const { data, isLoading, error } = useContractDocs();
  const navigate = useNavigate();
  const [show, setShow] = useState<"open" | "all">("open");
  const [search, setSearch] = useState("");
  const [draftOpen, setDraftOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);

  const kept = useMemo(() => {
    const base = (data?.kept ?? []).filter((d) => show === "all" || (d.status !== "signed" && d.status !== "cancelled"));
    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (d) =>
        d.title.toLowerCase().includes(q) ||
        d.reference.toLowerCase().includes(q) ||
        d.employeeName.toLowerCase().includes(q) ||
        d.entityName.toLowerCase().includes(q),
    );
  }, [data?.kept, show, search]);

  const keptColumns: DataGridColumn<ContractDocRow>[] = useMemo(
    () => [
      {
        key: "title",
        header: "Document",
        sortable: true,
        sortValue: (d) => d.title,
        render: (d) => (
          <div className="min-w-0">
            <Link to="/hr/documents/$id" params={{ id: d.id }} className="inline-flex items-center gap-1.5 font-medium text-text hover:text-accent hover:underline">
              <FileText className="h-3.5 w-3.5 shrink-0 text-muted" />
              <span className="truncate">{d.title}</span>
            </Link>
            <p className="font-mono text-[11px] text-muted">{d.reference}</p>
          </div>
        ),
      },
      {
        key: "employee",
        header: "Employee",
        sortable: true,
        sortValue: (d) => d.employeeName,
        render: (d) => <span className="text-text">{d.employeeName}</span>,
      },
      {
        key: "kind",
        header: "Type",
        sortable: true,
        sortValue: (d) => CONTRACT_DOC_KIND_LABEL[d.kind],
        render: (d) => <span className="text-muted">{CONTRACT_DOC_KIND_LABEL[d.kind]}</span>,
      },
      {
        key: "entity",
        header: "Entity",
        sortable: true,
        sortValue: (d) => d.entityName,
        render: (d) => <span className="text-muted">{d.entityName}</span>,
      },
      {
        key: "waiting",
        header: "Next step",
        render: (d) => <span className="text-muted">{d.waiting}</span>,
      },
      {
        key: "status",
        header: "Status",
        align: "right",
        sortable: true,
        sortValue: (d) => d.status,
        render: (d) => <StatusBadge status={d.status} />,
      },
    ],
    [],
  );

  return (
    <PageShell>
      <PageHeader
        title="Contracts & signable documents"
        subtitle="Role-based contracts, NDAs, policies, and signed agreements — sent with live signing links or uploaded with their signing date."
        actions={
          data?.can.draft ? (
            <>
              <Link
                to="/hr/contract-templates"
                className="inline-flex h-8 items-center rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-text transition-colors hover:bg-surface-2"
              >
                Templates
              </Link>
              <Button size="sm" variant="secondary" onClick={() => setUploadOpen(true)}>
                <Upload className="h-4 w-4" /> Upload signed
              </Button>
              <Button size="sm" onClick={() => setDraftOpen(true)}>
                <FilePlus2 className="h-4 w-4" /> Issue contract
              </Button>
            </>
          ) : undefined
        }
      />
      <PageBody flush>
        {isLoading && <EmptyState compact title="Loading contract documents…" description="Checking items waiting for signature and HR records." />}
        {error && (
          <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            {error.message}
          </div>
        )}
        {data && (
          <>
            <StatStrip cols={3}>
              <MetricTile label="Waiting for signature" value={data.toSign.length} tone={data.toSign.length ? "warn" : "ok"} />
              <MetricTile label="Renewals to review" value={data.toRecommend.length} tone={data.toRecommend.length ? "warn" : "default"} />
              <MetricTile label="Kept by HR" value={data.kept.length} hint={`${kept.length} shown`} tone="default" />
            </StatStrip>

            <FlatSection title="Waiting for your signature" badge={<Badge tone={data.toSign.length ? "warn" : "neutral"}>{data.toSign.length}</Badge>}>
              <Rows rows={data.toSign} empty="Nothing for you to sign." />
            </FlatSection>

            {data.toRecommend.length > 0 && <Recommend rows={data.toRecommend} />}

            {data.can.draft && (
              <FlatSection title="Kept by HR" badge={<Badge>{kept.length}</Badge>}>
                <FilterBar
                  actions={
                    <div className="flex items-center gap-1">
                      {(["open", "all"] as const).map((s) => (
                        <Button key={s} size="sm" variant={show === s ? "secondary" : "ghost"} onClick={() => setShow(s)}>
                          {s === "open" ? "Under way" : "All"}
                        </Button>
                      ))}
                    </div>
                  }
                >
                  <div className="relative min-w-[220px] flex-1 max-w-sm">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search by title, reference, employee, or company…"
                      className="pl-8"
                      aria-label="Search contract documents"
                    />
                  </div>
                </FilterBar>
                <DataGrid
                  id="hr-contract-docs"
                  flush
                  columns={keptColumns}
                  rows={kept}
                  rowKey={(d) => d.id}
                  onRowOpen={(d) => void navigate({ to: "/hr/documents/$id", params: { id: d.id } })}
                  empty={
                    <EmptyState
                      compact
                      title={search.trim() ? "No matching contract documents" : show === "open" ? "No document is under way." : "No contract documents yet."}
                      description="Issue a contract or NDA above, attach any supporting PDF, and send a live signing link — or upload an already-signed copy."
                    />
                  }
                />
              </FlatSection>
            )}
          </>
        )}
        {draftOpen && <IssueDocDialog onClose={() => setDraftOpen(false)} />}
        {uploadOpen && <UploadSignedDialog onClose={() => setUploadOpen(false)} />}
      </PageBody>
    </PageShell>
  );
}

function IssueDocDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const people = usePeople({ status: "active" }).data?.people ?? [];
  const templates = useContractTemplates().data?.templates ?? [];

  const [employeeId, setEmployeeId] = useState("");
  const [kind, setKind] = useState<ContractDocKind>("new");
  const [templateId, setTemplateId] = useState("");
  const [roleType, setRoleType] = useState("");
  const [title, setTitle] = useState("");
  const [terms, setTerms] = useState<Terms>({ contractType: "permanent", startsOn: today() });

  const matchingTemplates = useMemo(() => templates.filter((t) => t.active && t.kind === kind), [templates, kind]);
  const selectedEmployee = useMemo(() => people.find((p) => p.id === employeeId) ?? null, [people, employeeId]);
  const selectedTemplate = useMemo(() => matchingTemplates.find((t) => t.id === templateId) ?? null, [matchingTemplates, templateId]);
  const hasStructuredTerms = STRUCTURED_KINDS.has(kind);

  const create = useMutation({
    mutationFn: () =>
      api("POST /api/hr/people/:id/contract-docs", {
        params: { id: employeeId },
        body: {
          kind,
          templateId: templateId || null,
          roleType,
          title,
          terms: hasStructuredTerms ? termsOut(terms) : {},
        },
      }),
    onSuccess: (doc) => {
      qc.invalidateQueries({ queryKey: hrKeys.contractDocs });
      toast(`Created ${doc.reference}. You can now attach files or send the live signing link.`);
      onClose();
      void navigate({ to: "/hr/documents/$id", params: { id: doc.id } });
    },
  });

  const handleKindChange = (nextKind: ContractDocKind) => {
    setKind(nextKind);
    setTemplateId("");
    setTerms(nextKind === "new" ? { contractType: "permanent", startsOn: today() } : {});
  };

  const reviewRows = useMemo(() => {
    const out: { label: string; value: string }[] = [
      {
        label: "Employee",
        value: selectedEmployee ? `${selectedEmployee.name} (${selectedEmployee.jobTitle || selectedEmployee.entityName})` : "—",
      },
      { label: "Document type", value: CONTRACT_DOC_KIND_LABEL[kind] },
      {
        label: "Template",
        value: selectedTemplate ? `${selectedTemplate.title} — ${selectedTemplate.entityName}` : "Best match by role & company",
      },
    ];
    if (roleType.trim()) out.push({ label: "Role type", value: roleType.trim() });
    if (title.trim()) out.push({ label: "Custom title", value: title.trim() });

    if (hasStructuredTerms) {
      if (terms.contractType) out.push({ label: "Contract type", value: CONTRACT_TYPE_LABEL[terms.contractType as ContractType] });
      if (terms.startsOn) out.push({ label: "Start date", value: day(String(terms.startsOn)) });
      if (terms.endsOn) out.push({ label: "End date", value: day(String(terms.endsOn)) });
      if (terms.probationMonths) out.push({ label: "Probation", value: `${terms.probationMonths} month(s)` });
      if (terms.effectiveFrom) out.push({ label: "Takes effect", value: day(String(terms.effectiveFrom)) });
      if (terms.jobTitle) out.push({ label: "Job title", value: String(terms.jobTitle) });
      if (terms.workLocation) out.push({ label: "Place of work", value: String(terms.workLocation) });
      if (terms.hours) out.push({ label: "Working hours", value: String(terms.hours) });
      if (terms.grade) out.push({ label: "Grade", value: String(terms.grade) });
      if (terms.basic) out.push({ label: "Basic pay / month", value: `GHS ${terms.basic}` });
      if (terms.reason) out.push({ label: "Termination reason", value: TERMINATION_REASON_LABEL[terms.reason as TerminationReason] });
      if (terms.lastDay) out.push({ label: "Last working day", value: day(String(terms.lastDay)) });
      if (terms.noticeDays) out.push({ label: "Notice", value: `${terms.noticeDays} day(s)` });
    }
    return out;
  }, [selectedEmployee, kind, selectedTemplate, roleType, title, hasStructuredTerms, terms]);

  const steps: StepModalStep[] = [
    {
      id: "employee-template",
      title: "Employee & Template",
      subtitle: "Pick the employee, document type, and optional template override.",
      canNext: Boolean(employeeId),
      validate: () => (!employeeId ? "Choose an employee before continuing." : null),
      content: (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Employee" htmlFor="iss-emp" className="sm:col-span-2">
            <Select id="iss-emp" required value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">Choose an employee…</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {p.jobTitle || p.entityName} ({p.id})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Document type" htmlFor="iss-kind">
            <Select id="iss-kind" value={kind} onChange={(e) => handleKindChange(e.target.value as ContractDocKind)}>
              {ContractDocKind.options.map((k) => (
                <option key={k} value={k}>
                  {CONTRACT_DOC_KIND_LABEL[k]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Template (optional)" htmlFor="iss-tpl">
            <Select id="iss-tpl" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
              <option value="">Best match by role &amp; company</option>
              {matchingTemplates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                  {t.roleType ? ` (${t.roleType})` : ""} — {t.entityName}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Role type (optional)" htmlFor="iss-role">
            <Input id="iss-role" value={roleType} onChange={(e) => setRoleType(e.target.value)} placeholder="e.g. Finance Officer, Intern" />
          </Field>
          <Field label="Custom title (optional)" htmlFor="iss-title">
            <Input id="iss-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Uses template title if blank" />
          </Field>
        </div>
      ),
    },
    {
      id: "terms-compensation",
      title: "Terms & Compensation",
      subtitle: hasStructuredTerms
        ? "Fill in any structured terms and compensation to merge into the template. Blank fields fall back to the employee's record."
        : "This document type does not require structured contract terms.",
      content: hasStructuredTerms ? (
        <TermsFields kind={kind} terms={terms} onChange={setTerms} prefix="iss" />
      ) : (
        <div className="rounded-lg border border-border bg-surface-2/40 px-4 py-4 text-sm text-muted">
          <p className="font-medium text-text">{CONTRACT_DOC_KIND_LABEL[kind]}</p>
          <p className="mt-1 text-xs leading-relaxed">
            No structured contract dates or compensation fields are required for this document type. Continue to review the summary and create the draft.
          </p>
        </div>
      ),
    },
    {
      id: "review-issue",
      title: "Review & Issue",
      subtitle: "Confirm the details below. Next, you can edit the wording, attach any PDF, and send a live signing link.",
      content: (
        <div className="space-y-4">
          <dl className="divide-y divide-border rounded-lg border border-border bg-surface-2/25">
            {reviewRows.map((row) => (
              <div key={row.label} className="grid grid-cols-3 gap-3 px-4 py-2.5 text-xs">
                <dt className="text-muted">{row.label}</dt>
                <dd className="col-span-2 font-medium text-text">{row.value}</dd>
              </div>
            ))}
          </dl>
          {create.error && (
            <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
              {create.error.message}
            </div>
          )}
        </div>
      ),
    },
  ];

  return (
    <StepModal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Issue contract or signable document"
      description="Create a draft from a template, review merged terms, and prepare it for approval or signing."
      size="lg"
      steps={steps}
      finishLabel="Create draft"
      loading={create.isPending}
      onFinish={async () => {
        await create.mutateAsync();
      }}
    />
  );
}

function UploadSignedDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const people = usePeople({ status: "active" }).data?.people ?? [];
  const [employeeId, setEmployeeId] = useState("");
  const [kind, setKind] = useState<ContractDocKind>("new");
  const [title, setTitle] = useState("");
  const [roleType, setRoleType] = useState("");
  const [signedOn, setSignedOn] = useState(today());
  const [contractType, setContractType] = useState<string>("permanent");
  const [startsOn, setStartsOn] = useState(today());
  const [endsOn, setEndsOn] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const save = useMutation({
    mutationFn: () =>
      upload("POST /api/hr/people/:id/contract-docs/upload-signed", file!, {
        params: { id: employeeId },
        query: {
          kind,
          title: title || CONTRACT_DOC_KIND_LABEL[kind],
          roleType,
          signedOn,
          contractType: kind === "new" ? contractType : "",
          startsOn: kind === "new" ? startsOn : "",
          endsOn: kind === "new" ? endsOn : "",
          name: file!.name,
        },
      }),
    onSuccess: (doc) => {
      qc.invalidateQueries({ queryKey: hrKeys.contractDocs });
      toast(`Accepted and filed signed document ${doc.reference} (signed ${signedOn}).`);
      onClose();
    },
  });
  return (
    <Dialog
      open
      size="md"
      onOpenChange={(o) => !o && onClose()}
      title="Upload already-signed contract or NDA"
      description="Record a contract, NDA, or agreement that was already signed, with its date of signing."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="hr-upload-signed-form" loading={save.isPending} disabled={!employeeId || !file || !signedOn}>
            Accept &amp; store signed document
          </Button>
        </>
      }
    >
      <form
        id="hr-upload-signed-form"
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label="Employee" htmlFor="up-emp" className="sm:col-span-2">
          <Select id="up-emp" required value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
            <option value="">Choose an employee…</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} — {p.jobTitle || p.entityName} ({p.id})
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Document type" htmlFor="up-kind">
          <Select id="up-kind" value={kind} onChange={(e) => setKind(e.target.value as ContractDocKind)}>
            {ContractDocKind.options.map((k) => (
              <option key={k} value={k}>
                {CONTRACT_DOC_KIND_LABEL[k]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Date of signing *" htmlFor="up-date">
          <Input id="up-date" type="date" required value={signedOn} onChange={(e) => setSignedOn(e.target.value)} />
        </Field>
        <Field label="Document title" htmlFor="up-title">
          <Input id="up-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Employment Contract or NDA" />
        </Field>
        <Field label="Role type (optional)" htmlFor="up-role">
          <Input id="up-role" value={roleType} onChange={(e) => setRoleType(e.target.value)} placeholder="e.g. Finance Officer" />
        </Field>
        {kind === "new" && (
          <>
            <Field label="Contract type" htmlFor="up-ctype">
              <Select id="up-ctype" value={contractType} onChange={(e) => setContractType(e.target.value)}>
                {ContractType.options.map((ct) => (
                  <option key={ct} value={ct}>
                    {CONTRACT_TYPE_LABEL[ct]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Contract start date" htmlFor="up-start">
              <Input id="up-start" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
            </Field>
            <Field label="End date (if fixed-term)" htmlFor="up-end" className="sm:col-span-2">
              <Input id="up-end" type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
            </Field>
          </>
        )}
        <Field label="Signed file (PDF or image) *" htmlFor="up-file" className="sm:col-span-2">
          <Input id="up-file" type="file" required accept=".pdf,image/png,image/jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
      </form>
    </Dialog>
  );
}

function Rows({ rows, empty }: { rows: ContractDocRow[]; empty: string }) {
  if (!rows.length) {
    return (
      <div className="py-4">
        <EmptyState compact title={empty} />
      </div>
    );
  }
  return (
    <ul className="divide-y divide-border">
      {rows.map((d) => (
        <li key={d.id}>
          <Link to="/hr/documents/$id" params={{ id: d.id }} className="flex flex-wrap items-center justify-between gap-3 py-3 transition-colors hover:bg-surface-2/50">
            <div className="min-w-0 text-sm">
              <p className="flex flex-wrap items-center gap-2">
                <FileText className="h-4 w-4 shrink-0 text-muted" />
                <span className="font-medium text-text">{d.title}</span>
                <span className="font-mono text-xs text-muted">{d.reference}</span>
              </p>
              <p className="mt-0.5 text-muted">
                {d.employeeName} · {CONTRACT_DOC_KIND_LABEL[d.kind]} · {d.entityName} · {d.waiting}
              </p>
            </div>
            <StatusBadge status={d.status} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

type Ending = ContractDocList["toRecommend"][number];

function Recommend({ rows }: { rows: Ending[] }) {
  const [open, setOpen] = useState<Ending | null>(null);
  return (
    <FlatSection title="Contracts ending in your team" badge={<Badge tone="warn">{rows.length}</Badge>}>
      <p className="pt-2 pb-1 text-xs text-muted">Tell HR whether you recommend renewing each one. HR decides and prepares the renewal.</p>
      <ul className="divide-y divide-border">
        {rows.map((r) => (
          <li key={r.contractId} className="flex flex-wrap items-center justify-between gap-3 py-3 transition-colors hover:bg-surface-2/40">
            <p className="text-sm">
              <span className="font-medium text-text">{r.employeeName}</span> <span className="text-muted">· ends {day(r.endsOn)}</span>
              {r.recommendation && <Badge className="ml-2">{r.recommendation === "renew" ? "You recommend renewing" : "You recommend not renewing"}</Badge>}
            </p>
            <Button size="sm" variant="secondary" onClick={() => setOpen(r)}>
              {r.recommendation ? "Change" : "Recommend"}
            </Button>
          </li>
        ))}
      </ul>
      {open && <RecommendDialog row={open} onClose={() => setOpen(null)} />}
    </FlatSection>
  );
}

function RecommendDialog({ row, onClose }: { row: Ending; onClose: () => void }) {
  const [choice, setChoice] = useState<"renew" | "end">(row.recommendation ?? "renew");
  const [note, setNote] = useState(row.note);
  const [problem, setProblem] = useState("");
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => api("POST /api/hr/contracts/:id/recommend", { params: { id: row.contractId }, body: { recommendation: choice, note } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: hrKeys.contractDocs });
      onClose();
    },
  });
  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(o) => !o && onClose()}
      title={`Renewal for ${row.employeeName}`}
      description={`Their contract ends ${day(row.endsOn)}.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="hr-recommend-form" loading={save.isPending}>
            Send to HR
          </Button>
        </>
      }
    >
      <form
        id="hr-recommend-form"
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const checked = RecommendRenewal.safeParse({ recommendation: choice, note });
          if (!checked.success) return setProblem(checked.error.issues[0].message);
          setProblem("");
          save.mutate();
        }}
      >
        <div className="flex gap-4 text-sm">
          {(["renew", "end"] as const).map((c) => (
            <label key={c} className="flex items-center gap-2">
              <input type="radio" name="rec" checked={choice === c} onChange={() => setChoice(c)} />
              {c === "renew" ? "Renew it" : "Don't renew it"}
            </label>
          ))}
        </div>
        <Field label="Why" htmlFor="rec-note" hint={choice === "end" ? "Needed when you don't recommend renewing" : "Optional"} error={problem || undefined}>
          <Input id="rec-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
      </form>
    </Dialog>
  );
}

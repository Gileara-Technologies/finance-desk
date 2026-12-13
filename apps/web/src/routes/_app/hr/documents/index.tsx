import { CONTRACT_DOC_KIND_LABEL, CONTRACT_TYPE_LABEL, ContractDocKind, ContractType, RecommendRenewal, type ContractDocList, type ContractDocRow } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { FilePlus2, FileText, Upload } from "lucide-react";
import { useState } from "react";
import { StatusBadge } from "@/components/hr/ContractDocParts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, upload } from "@/lib/api";
import { day, hrKeys, today, useContractDocs, useContractTemplates, usePeople } from "@/lib/hr";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/hr/documents/")({ component: Documents });

/** Contract documents: those waiting for your signature, your team's contracts ending, and what HR keeps. */
function Documents() {
  const { data, isLoading, error } = useContractDocs();
  const [show, setShow] = useState<"open" | "all">("open");
  const [draftOpen, setDraftOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const kept = (data?.kept ?? []).filter((d) => show === "all" || (d.status !== "signed" && d.status !== "cancelled"));
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Contracts &amp; signable documents</h1>
          <p className="mt-1 text-sm text-muted">Role-based contracts, NDAs, policies, and signed agreements — sent with live signing links or uploaded with their signing date.</p>
        </div>
        {data?.can.draft && (
          <div className="cx-actions flex flex-wrap items-center gap-2">
            <Link to="/hr/contract-templates" className="inline-flex h-9 items-center rounded-md border border-border-strong px-3 text-sm font-medium hover:bg-surface-2">
              Templates
            </Link>
            <Button size="sm" variant="secondary" onClick={() => setUploadOpen(true)}>
              <Upload className="h-4 w-4" /> Upload signed
            </Button>
            <Button size="sm" onClick={() => setDraftOpen(true)}>
              <FilePlus2 className="h-4 w-4" /> Issue contract / NDA
            </Button>
          </div>
        )}
      </div>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Waiting for your signature</CardTitle>
              <Badge tone={data.toSign.length ? "warn" : "neutral"}>{data.toSign.length}</Badge>
            </CardHeader>
            <Rows rows={data.toSign} empty="Nothing for you to sign." />
          </Card>

          {data.toRecommend.length > 0 && <Recommend rows={data.toRecommend} />}

          {data.can.draft && (
            <Card className="mt-6">
              <CardHeader>
                <CardTitle>Kept by HR</CardTitle>
                <div className="flex gap-1">
                  {(["open", "all"] as const).map((s) => (
                    <Button key={s} size="sm" variant={show === s ? "secondary" : "ghost"} onClick={() => setShow(s)}>
                      {s === "open" ? "Under way" : "All"}
                    </Button>
                  ))}
                </div>
              </CardHeader>
              <p className="px-5 pb-3 text-xs text-muted">Issue a contract or NDA above, attach any supporting PDF, and send a live signing link — or upload an already-signed copy with its date of signing.</p>
              <Rows rows={kept} empty={show === "open" ? "No document is under way." : "No contract documents yet."} />
            </Card>
          )}
        </>
      )}
      {draftOpen && <IssueDocDialog onClose={() => setDraftOpen(false)} />}
      {uploadOpen && <UploadSignedDialog onClose={() => setUploadOpen(false)} />}
    </div>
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
  const [contractType, setContractType] = useState<string>("permanent");
  const [startsOn, setStartsOn] = useState(today());
  const matchingTemplates = templates.filter((t) => t.active && t.kind === kind);
  const create = useMutation({
    mutationFn: () =>
      api("POST /api/hr/people/:id/contract-docs", {
        params: { id: employeeId },
        body: {
          kind,
          templateId: templateId || null,
          roleType,
          title,
          terms: kind === "new" ? { contractType: contractType as ContractType, startsOn } : {},
        },
      }),
    onSuccess: (doc) => {
      qc.invalidateQueries({ queryKey: hrKeys.contractDocs });
      toast(`Created ${doc.reference}. You can now attach files or send the live signing link.`);
      onClose();
      void navigate({ to: "/hr/documents/$id", params: { id: doc.id } });
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Issue contract or signable document" description="Pick an employee and document type. Next, attach any PDF (like an NDA) and send their live signing link.">
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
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
          <Select
            id="iss-kind"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as ContractDocKind);
              setTemplateId("");
            }}
          >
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
        {kind === "new" && (
          <>
            <Field label="Contract type" htmlFor="iss-ctype">
              <Select id="iss-ctype" value={contractType} onChange={(e) => setContractType(e.target.value)}>
                {ContractType.options.map((ct) => (
                  <option key={ct} value={ct}>
                    {CONTRACT_TYPE_LABEL[ct]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Start date" htmlFor="iss-start">
              <Input id="iss-start" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
            </Field>
          </>
        )}
        {create.error && <p className="text-sm text-danger sm:col-span-2">{create.error.message}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={create.isPending || !employeeId}>
            {create.isPending ? "Creating…" : "Create draft"}
          </Button>
        </div>
      </form>
    </Dialog>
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
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Upload already-signed contract or NDA" description="Record a contract, NDA, or agreement that was already signed, with its date of signing.">
      <form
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
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending || !employeeId || !file || !signedOn}>
            {save.isPending ? "Uploading…" : "Accept & store signed document"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Rows({ rows, empty }: { rows: ContractDocRow[]; empty: string }) {
  if (!rows.length) return <p className="px-5 pb-4 text-sm text-muted">{empty}</p>;
  return (
    <ul>
      {rows.map((d) => (
        <li key={d.id} className="border-b border-border last:border-0">
          <Link to="/hr/documents/$id" params={{ id: d.id }} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 hover:bg-surface-2">
            <div className="min-w-0 text-sm">
              <p className="flex flex-wrap items-center gap-2">
                <FileText className="h-4 w-4 text-muted" />
                <span className="font-medium">{d.title}</span>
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
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Contracts ending in your team</CardTitle>
      </CardHeader>
      <p className="px-5 pb-3 text-xs text-muted">Tell HR whether you recommend renewing each one. HR decides and prepares the renewal.</p>
      <ul>
        {rows.map((r) => (
          <li key={r.contractId} className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3 last:border-0">
            <p className="text-sm">
              <span className="font-medium">{r.employeeName}</span> <span className="text-muted">· ends {day(r.endsOn)}</span>
              {r.recommendation && <Badge className="ml-2">{r.recommendation === "renew" ? "You recommend renewing" : "You recommend not renewing"}</Badge>}
            </p>
            <Button size="sm" variant="secondary" onClick={() => setOpen(r)}>
              {r.recommendation ? "Change" : "Recommend"}
            </Button>
          </li>
        ))}
      </ul>
      {open && <RecommendDialog row={open} onClose={() => setOpen(null)} />}
    </Card>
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
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Renewal for ${row.employeeName}`} description={`Their contract ends ${day(row.endsOn)}.`}>
      <form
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
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Send to HR
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

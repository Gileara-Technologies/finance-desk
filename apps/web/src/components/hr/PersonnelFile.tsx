import {
  CONTRACT_TYPE_LABEL,
  ConfirmProbation,
  ContractEdit,
  ContractType,
  DEFAULT_TIER,
  DOCUMENT_CATEGORY_LABEL,
  DocumentCategory,
  NewContract,
  RENEWAL_LABEL,
  RenewalDecision,
  TIER_HELP,
  TIER_LABEL,
  needsEndDate,
  type Contract,
  type DocumentTier,
  type EmployeeDocument,
  type PersonnelFile as File_,
} from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Download, FilePen, FilePlus2, FileSignature, Lock, Trash2 } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { DraftDialog } from "@/components/hr/ContractDocParts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, pathFor, saveFile, upload } from "@/lib/api";
import { day, fileSize, hrKeys, today, usePersonnelFile } from "@/lib/hr";

const STATUS: Record<Contract["status"], { label: string; tone: "ok" | "neutral" | "warn" }> = {
  upcoming: { label: "Starts later", tone: "neutral" },
  active: { label: "In force", tone: "ok" },
  ended: { label: "Ended", tone: "neutral" },
};
const STATE: Record<EmployeeDocument["state"], { label: string; tone: "ok" | "warn" | "danger" | "neutral" }> = {
  pending: { label: "Waiting for HR to check", tone: "warn" },
  verified: { label: "Verified", tone: "ok" },
  expiring: { label: "Expiring soon", tone: "warn" },
  expired: { label: "Expired", tone: "danger" },
};

function useRefresh(employeeId: string) {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: hrKeys.file(employeeId) });
    qc.invalidateQueries({ queryKey: hrKeys.due });
  };
}

/** Contracts and documents in one employee's file, as far as the person looking may see them. */
export function PersonnelFile({ employeeId, name }: { employeeId: string; name: string }) {
  const { data, error } = usePersonnelFile(employeeId);
  if (error) return <p className="mt-6 text-sm text-danger">{error.message}</p>;
  if (!data) return null;
  return (
    <>
      {(data.can.keep || data.contracts.length > 0) && <Contracts file={data} employeeId={employeeId} name={name} />}
      <Documents file={data} employeeId={employeeId} name={name} />
    </>
  );
}

function Contracts({ file, employeeId, name }: { file: File_; employeeId: string; name: string }) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Contract | null>(null);
  const [renewing, setRenewing] = useState<Contract | null>(null);
  const [confirming, setConfirming] = useState<Contract | null>(null);
  const [drafting, setDrafting] = useState(false);
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Contracts</CardTitle>
        {file.can.keep && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setDrafting(true)}>
              <FilePen className="h-4 w-4" /> Draft a document
            </Button>
            <Button variant="secondary" onClick={() => setAdding(true)} title="Record a contract signed outside Centra">
              <FileSignature className="h-4 w-4" /> Record a contract
            </Button>
          </div>
        )}
      </CardHeader>
      {file.can.keep && <p className="px-5 pb-3 text-xs text-muted">Draft a document to prepare a new contract, renewal, amendment or termination, take it through approval and have it signed in Centra. Record a contract only for one already signed elsewhere.</p>}
      {file.contracts.length === 0 && <p className="px-5 pb-4 text-sm text-muted">No contract on file yet.</p>}
      <ul>
        {file.contracts.map((c) => (
          <li key={c.id} className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-5 py-4 last:border-0">
            <div className="min-w-0 text-sm">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{CONTRACT_TYPE_LABEL[c.type]}</span>
                {c.reference && <span className="font-mono text-xs text-muted">{c.reference}</span>}
                <Badge tone={STATUS[c.status].tone}>{STATUS[c.status].label}</Badge>
                {c.status !== "ended" && c.daysLeft !== null && c.daysLeft <= 60 && <Badge tone="warn">Ends in {c.daysLeft} days</Badge>}
              </p>
              <p className="mt-1 text-muted">
                {day(c.startsOn)} – {c.endsOn ? day(c.endsOn) : "no end date"}
                {c.endsOn && ` · Renewal: ${RENEWAL_LABEL[c.renewal].toLowerCase()}`}
                {c.renewalNote && ` (${c.renewalNote})`}
              </p>
              {c.probationEndsOn && (
                <p className="mt-1 text-muted">
                  Probation of {c.probationMonths} month{c.probationMonths === 1 ? "" : "s"} to {day(c.probationEndsOn)}
                  {c.probationConfirmedOn ? ` · confirmed ${day(c.probationConfirmedOn)}` : " · not confirmed yet"}
                </p>
              )}
              {c.recommendation && (
                <p className="mt-1 text-muted">
                  Line manager recommends {c.recommendation === "renew" ? "renewing it" : "not renewing it"}
                  {c.recommendationNote && `: “${c.recommendationNote}”`}
                </p>
              )}
              {c.notes && <p className="mt-1 italic text-muted">{c.notes}</p>}
            </div>
            {file.can.keep && c.status !== "ended" && (
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => setEditing(c)}>
                  Change or extend
                </Button>
                {c.endsOn && (
                  <Button variant="secondary" onClick={() => setRenewing(c)}>
                    Renewal
                  </Button>
                )}
                {c.probationEndsOn && !c.probationConfirmedOn && <Button onClick={() => setConfirming(c)}>Confirm probation</Button>}
              </div>
            )}
          </li>
        ))}
      </ul>
      {file.can.keep && drafting && <DraftDialog open employeeId={employeeId} name={name} contracts={file.contracts} onClose={() => setDrafting(false)} />}
      {file.can.keep && <AddContract open={adding} onOpenChange={setAdding} employeeId={employeeId} name={name} />}
      {editing && <EditContract contract={editing} onClose={() => setEditing(null)} />}
      {renewing && <Renewal contract={renewing} onClose={() => setRenewing(null)} />}
      {confirming && <Confirm contract={confirming} onClose={() => setConfirming(null)} />}
    </Card>
  );
}

function Buttons({ busy, label, onCancel }: { busy: boolean; label: string; onCancel: () => void }) {
  return (
    <div className="flex justify-end gap-2 sm:col-span-2">
      <Button variant="secondary" onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" disabled={busy}>
        {label}
      </Button>
    </div>
  );
}

function AddContract({ open, onOpenChange, employeeId, name }: { open: boolean; onOpenChange: (o: boolean) => void; employeeId: string; name: string }) {
  const form = useForm({ resolver: zodResolver(NewContract), defaultValues: { type: "fixed_term" as ContractType, reference: "", startsOn: today(), endsOn: "", probationMonths: 0, notes: "" } });
  const refresh = useRefresh(employeeId);
  const save = useMutation({
    mutationFn: (body: NewContract) => api("POST /api/hr/people/:id/contracts", { params: { id: employeeId }, body }),
    onSuccess: () => {
      refresh();
      form.reset();
      onOpenChange(false);
    },
  });
  const e = form.formState.errors;
  const type = form.watch("type");
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Add a contract" description={`${name}. A renewal is a new contract that starts after the last one ends.`}>
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        <Field label="Type" htmlFor="c-type">
          <Select id="c-type" {...form.register("type")}>
            {ContractType.options.map((t) => (
              <option key={t} value={t}>
                {CONTRACT_TYPE_LABEL[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Reference" htmlFor="c-ref" hint="The contract's number, if it has one">
          <Input id="c-ref" {...form.register("reference")} />
        </Field>
        <Field label="Starts on" htmlFor="c-start" error={e.startsOn?.message}>
          <Input id="c-start" type="date" aria-invalid={!!e.startsOn} {...form.register("startsOn")} />
        </Field>
        <Field label={needsEndDate(type) ? "Ends on" : "Ends on (if it has ended)"} htmlFor="c-end" error={e.endsOn?.message}>
          <Input id="c-end" type="date" aria-invalid={!!e.endsOn} {...form.register("endsOn")} />
        </Field>
        <Field label="Probation (months)" htmlFor="c-prob" error={e.probationMonths?.message} hint="0 if there is none">
          <Input id="c-prob" type="number" min={0} max={12} aria-invalid={!!e.probationMonths} {...form.register("probationMonths")} />
        </Field>
        <Field label="Notes" htmlFor="c-notes" className="sm:col-span-2">
          <Input id="c-notes" {...form.register("notes")} />
        </Field>
        <p className="text-xs text-muted sm:col-span-2">Add the signed copy to the documents below once the contract is saved.</p>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <Buttons busy={save.isPending} label="Add the contract" onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}

function EditContract({ contract, onClose }: { contract: Contract; onClose: () => void }) {
  const form = useForm({ resolver: zodResolver(ContractEdit), defaultValues: { reference: contract.reference, endsOn: contract.endsOn ?? "", probationMonths: contract.probationMonths, notes: contract.notes } });
  const refresh = useRefresh(contract.employeeId);
  const save = useMutation({
    mutationFn: (body: ContractEdit) => api("PUT /api/hr/contracts/:id", { params: { id: contract.id }, body }),
    onSuccess: () => {
      refresh();
      onClose();
    },
  });
  const e = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Change or extend the contract" description={`${CONTRACT_TYPE_LABEL[contract.type]} from ${day(contract.startsOn)}. A new end date asks the renewal question again.`}>
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        <Field label="Reference" htmlFor="e-ref">
          <Input id="e-ref" {...form.register("reference")} />
        </Field>
        <Field label="Ends on" htmlFor="e-end" error={e.endsOn?.message}>
          <Input id="e-end" type="date" {...form.register("endsOn")} />
        </Field>
        <Field label="Probation (months)" htmlFor="e-prob" error={e.probationMonths?.message}>
          <Input id="e-prob" type="number" min={0} max={12} {...form.register("probationMonths")} />
        </Field>
        <Field label="Notes" htmlFor="e-notes" className="sm:col-span-2">
          <Input id="e-notes" {...form.register("notes")} />
        </Field>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <Buttons busy={save.isPending} label="Save" onCancel={onClose} />
      </form>
    </Dialog>
  );
}

function Renewal({ contract, onClose }: { contract: Contract; onClose: () => void }) {
  const form = useForm({ resolver: zodResolver(RenewalDecision), defaultValues: { renewal: contract.renewal, note: contract.renewalNote } });
  const refresh = useRefresh(contract.employeeId);
  const save = useMutation({
    mutationFn: (body: RenewalDecision) => api("POST /api/hr/contracts/:id/renewal", { params: { id: contract.id }, body }),
    onSuccess: () => {
      refresh();
      onClose();
    },
  });
  const e = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Renewal" description={`The contract ends ${day(contract.endsOn)}. Until this is decided, HR is reminded 60, 30 and 7 days before.`}>
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4">
        <Field label="Decision" htmlFor="r-dec">
          <Select id="r-dec" {...form.register("renewal")}>
            {(["undecided", "renew", "end"] as const).map((r) => (
              <option key={r} value={r}>
                {RENEWAL_LABEL[r]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Note" htmlFor="r-note" error={e.note?.message} hint="Needed if it is not renewed">
          <Input id="r-note" aria-invalid={!!e.note} {...form.register("note")} />
        </Field>
        {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
        <Buttons busy={save.isPending} label="Save" onCancel={onClose} />
      </form>
    </Dialog>
  );
}

function Confirm({ contract, onClose }: { contract: Contract; onClose: () => void }) {
  const form = useForm({ resolver: zodResolver(ConfirmProbation), defaultValues: { confirmedOn: today() } });
  const refresh = useRefresh(contract.employeeId);
  const save = useMutation({
    mutationFn: (body: ConfirmProbation) => api("POST /api/hr/contracts/:id/confirm-probation", { params: { id: contract.id }, body }),
    onSuccess: () => {
      refresh();
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Confirm probation" description={`Probation runs to ${day(contract.probationEndsOn)}.`}>
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4">
        <Field label="Confirmed on" htmlFor="p-on" error={form.formState.errors.confirmedOn?.message}>
          <Input id="p-on" type="date" {...form.register("confirmedOn")} />
        </Field>
        {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
        <Buttons busy={save.isPending} label="Confirm" onCancel={onClose} />
      </form>
    </Dialog>
  );
}

function Documents({ file, employeeId, name }: { file: File_; employeeId: string; name: string }) {
  const [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState<EmployeeDocument | null>(null);
  const refresh = useRefresh(employeeId);
  const open = useMutation({ mutationFn: ({ doc, reason }: { doc: EmployeeDocument; reason?: string }) => saveFile(pathFor("/api/hr/documents/:id/file", { id: doc.id }), { reason }, doc.fileName), onSuccess: () => setAsking(null) });
  const act = useMutation({
    mutationFn: ({ id, what }: { id: string; what: "verify" | "remove" }) => (what === "verify" ? api("POST /api/hr/documents/:id/verify", { params: { id } }) : api("POST /api/hr/documents/:id/remove", { params: { id } })),
    onSuccess: refresh,
  });
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Documents</CardTitle>
        {file.can.upload && file.storage && (
          <Button variant="secondary" onClick={() => setAdding(true)}>
            <FilePlus2 className="h-4 w-4" /> Add a document
          </Button>
        )}
      </CardHeader>
      {!file.storage && <p className="px-5 pb-4 text-sm text-muted">File storage is not set up on this server yet.</p>}
      {file.documents.length === 0 && <p className="px-5 pb-4 text-sm text-muted">No documents on file.</p>}
      {(open.error || act.error) && !asking && <p className="px-5 pb-2 text-sm text-danger">{(open.error || act.error)?.message}</p>}
      <ul>
        {file.documents.map((d) => (
          <li key={d.id} className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-5 py-3 last:border-0">
            <div className="min-w-0 text-sm">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{d.title}</span>
                <Badge tone={STATE[d.state].tone}>{STATE[d.state].label}</Badge>
                <Badge title={TIER_HELP[d.tier]}>
                  {d.tier === "restricted" && <Lock className="mr-1 h-3 w-3" />}
                  {TIER_LABEL[d.tier]}
                </Badge>
              </p>
              <p className="mt-1 text-xs text-muted">
                {DOCUMENT_CATEGORY_LABEL[d.category]}
                {d.expiresOn && ` · ${d.state === "expired" ? "expired" : "expires"} ${day(d.expiresOn)}`} · {d.fileName}, {fileSize(d.size)} · added {day(d.uploadedAt)} by {d.uploadedBy}
                {d.verifiedBy && d.verifiedBy !== d.uploadedBy && ` · checked by ${d.verifiedBy}`}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => (d.can.reason ? setAsking(d) : open.mutate({ doc: d }))} disabled={open.isPending}>
                <Download className="h-4 w-4" /> Open
              </Button>
              {d.can.verify && (
                <Button onClick={() => act.mutate({ id: d.id, what: "verify" })} disabled={act.isPending}>
                  <Check className="h-4 w-4" /> Verified
                </Button>
              )}
              {d.can.remove && (
                <Button variant="secondary" aria-label={`Remove ${d.title}`} onClick={() => confirm(`Remove “${d.title}” from the file? It is hidden, not destroyed.`) && act.mutate({ id: d.id, what: "remove" })} disabled={act.isPending}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {file.hidden > 0 && (
        <p className="border-t border-border px-5 py-3 text-xs text-muted">
          {file.hidden} more document{file.hidden === 1 ? " is" : "s are"} kept at a tier you can't open.
        </p>
      )}
      {file.can.upload && <AddDocument file={file} open={adding} onOpenChange={setAdding} employeeId={employeeId} name={name} />}
      {asking && <AskReason doc={asking} busy={open.isPending} error={open.error?.message} onClose={() => setAsking(null)} onOpen={(reason) => open.mutate({ doc: asking, reason })} />}
    </Card>
  );
}

function AskReason({ doc, busy, error, onClose, onOpen }: { doc: EmployeeDocument; busy: boolean; error?: string; onClose: () => void; onOpen: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Open a restricted document" description={`${doc.title}. Say why you are opening it: the reason is logged for the quarterly access audit.`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onOpen(reason);
        }}
        className="grid gap-4"
      >
        <Field label="Reason" htmlFor="why">
          <Input id="why" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {error && <p className="text-sm text-danger">{error}</p>}
        <Buttons busy={busy || reason.trim().length < 5} label="Open" onCancel={onClose} />
      </form>
    </Dialog>
  );
}

function AddDocument({ file, open, onOpenChange, employeeId, name }: { file: File_; open: boolean; onOpenChange: (o: boolean) => void; employeeId: string; name: string }) {
  const [picked, setPicked] = useState<globalThis.File | null>(null);
  const [category, setCategory] = useState<DocumentCategory>("other");
  const [tier, setTier] = useState<DocumentTier>(file.can.tiers.includes(DEFAULT_TIER.other) ? DEFAULT_TIER.other : file.can.tiers[0]);
  const [title, setTitle] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [contractId, setContractId] = useState("");
  const refresh = useRefresh(employeeId);
  const reset = () => {
    setPicked(null);
    setTitle("");
    setExpiresOn("");
    setContractId("");
  };
  const save = useMutation({
    mutationFn: () => upload("POST /api/hr/people/:id/documents", picked!, { params: { id: employeeId }, query: { name: picked!.name, category, title, tier, expiresOn, contractId } }),
    onSuccess: () => {
      refresh();
      reset();
      onOpenChange(false);
    },
  });
  const choose = (c: DocumentCategory) => {
    setCategory(c);
    if (file.can.tiers.includes(DEFAULT_TIER[c])) setTier(DEFAULT_TIER[c]);
    if (!title || Object.values(DOCUMENT_CATEGORY_LABEL).includes(title)) setTitle(c === "other" ? "" : DOCUMENT_CATEGORY_LABEL[c]);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Add a document" description={file.can.keep ? `To ${name}'s file. You check it as you add it.` : "To your file. HR checks it before it counts as verified."}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="grid gap-4 sm:grid-cols-2"
      >
        <Field label="File" htmlFor="f-file" hint="PDF, image, Word or Excel, up to 10 MB" className="sm:col-span-2">
          <Input id="f-file" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx" onChange={(e) => setPicked(e.target.files?.[0] ?? null)} />
        </Field>
        <Field label="What it is" htmlFor="f-cat">
          <Select id="f-cat" value={category} onChange={(e) => choose(e.target.value as DocumentCategory)}>
            {DocumentCategory.options.map((c) => (
              <option key={c} value={c}>
                {DOCUMENT_CATEGORY_LABEL[c]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Title" htmlFor="f-title">
          <Input id="f-title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Who may open it" htmlFor="f-tier" hint={TIER_HELP[tier]}>
          <Select id="f-tier" value={tier} onChange={(e) => setTier(e.target.value as DocumentTier)}>
            {file.can.tiers.map((t) => (
              <option key={t} value={t}>
                {TIER_LABEL[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Expires on" htmlFor="f-exp" hint="For IDs, permits and certificates that lapse">
          <Input id="f-exp" type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
        </Field>
        {category === "contract" && file.contracts.length > 0 && (
          <Field label="For the contract" htmlFor="f-con" className="sm:col-span-2">
            <Select id="f-con" value={contractId} onChange={(e) => setContractId(e.target.value)}>
              <option value="">Not linked</option>
              {file.contracts.map((c) => (
                <option key={c.id} value={c.id}>
                  {CONTRACT_TYPE_LABEL[c.type]} from {day(c.startsOn)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <Buttons busy={save.isPending || !picked || !title.trim()} label="Add it" onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}

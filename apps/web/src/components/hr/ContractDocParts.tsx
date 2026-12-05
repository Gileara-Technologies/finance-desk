import {
  CONTRACT_DOC_KIND_LABEL,
  CONTRACT_DOC_STATUS_LABEL,
  CONTRACT_TYPE_LABEL,
  ContractDocKind,
  ContractType,
  TERMINATION_REASON_LABEL,
  TerminationReason,
  needsEndDate,
  type Contract,
  type ContractDocStatus,
  type ContractTermsInput,
} from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { day, hrKeys, useContractTemplates } from "@/lib/hr";

export const STATUS_TONE: Record<ContractDocStatus, "ok" | "warn" | "neutral" | "danger"> = { draft: "neutral", approval: "warn", signing: "warn", signed: "ok", cancelled: "neutral" };

export function StatusBadge({ status }: { status: ContractDocStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{CONTRACT_DOC_STATUS_LABEL[status]}</Badge>;
}

/** A document's wording: paragraphs, with "## " lines as headings. */
export function DocBody({ body }: { body: string }) {
  const paras = body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return (
    <div className="space-y-3 text-sm leading-relaxed">
      {paras.map((p, i) =>
        p.startsWith("## ") ? (
          <h3 key={i} className="pt-2 font-semibold text-primary">
            {p.slice(3)}
          </h3>
        ) : (
          <p key={i} className="whitespace-pre-line">
            {p.split(/(\{\{\s*[a-z_]+\s*\}\})/g).map((part, j) => (/^\{\{/.test(part) ? <mark key={j} className="rounded bg-warn-bg px-1 text-warn">{part}</mark> : part))}
          </p>
        ),
      )}
    </div>
  );
}

export type Terms = Partial<Record<keyof ContractTermsInput, string | number | null>>;
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** The structured part of a document, by kind: what changes on the record once it is signed. */
export function TermsFields({ kind, terms, onChange, prefix = "t" }: { kind: ContractDocKind; terms: Terms; onChange: (t: Terms) => void; prefix?: string }) {
  const set = (k: keyof ContractTermsInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => onChange({ ...terms, [k]: e.target.value });
  const id = (k: string) => `${prefix}-${k}`;
  const type = (terms.contractType as ContractType | undefined) || null;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {(kind === "new" || kind === "renewal") && (
        <>
          <Field label="Contract type" htmlFor={id("type")}>
            <Select id={id("type")} value={str(terms.contractType)} onChange={set("contractType")}>
              <option value="">Choose…</option>
              {ContractType.options.map((t) => (
                <option key={t} value={t}>
                  {CONTRACT_TYPE_LABEL[t]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Probation (months)" htmlFor={id("prob")} hint="0 if there is none">
            <Input id={id("prob")} type="number" min={0} max={12} value={str(terms.probationMonths ?? 0)} onChange={set("probationMonths")} />
          </Field>
          <Field label="Starts on" htmlFor={id("start")}>
            <Input id={id("start")} type="date" value={str(terms.startsOn)} onChange={set("startsOn")} />
          </Field>
          <Field label={type && !needsEndDate(type) ? "Ends on (none for permanent)" : "Ends on"} htmlFor={id("end")}>
            <Input id={id("end")} type="date" value={str(terms.endsOn)} onChange={set("endsOn")} />
          </Field>
        </>
      )}
      {kind === "amendment" && (
        <Field label="Takes effect on" htmlFor={id("eff")}>
          <Input id={id("eff")} type="date" value={str(terms.effectiveFrom)} onChange={set("effectiveFrom")} />
        </Field>
      )}
      {kind !== "termination" && (
        <>
          <Field label="Job title" htmlFor={id("job")} hint={kind === "amendment" ? "Leave empty if it stays the same" : undefined}>
            <Input id={id("job")} value={str(terms.jobTitle)} onChange={set("jobTitle")} />
          </Field>
          <Field label="Place of work" htmlFor={id("loc")}>
            <Input id={id("loc")} value={str(terms.workLocation)} onChange={set("workLocation")} />
          </Field>
          <Field label="Working hours" htmlFor={id("hours")} hint="e.g. 8am to 5pm, Monday to Friday">
            <Input id={id("hours")} value={str(terms.hours)} onChange={set("hours")} />
          </Field>
          <Field label="Grade" htmlFor={id("grade")}>
            <Input id={id("grade")} value={str(terms.grade)} onChange={set("grade")} />
          </Field>
          <Field label="Basic pay a month (GHS)" htmlFor={id("basic")} hint="Set only by the Company MD or someone with vault access" className="sm:col-span-2">
            <Input id={id("basic")} inputMode="decimal" placeholder="e.g. 3500.00" value={str(terms.basic)} onChange={set("basic")} />
          </Field>
        </>
      )}
      {kind === "termination" && (
        <>
          <Field label="Why employment ends" htmlFor={id("reason")} hint="Dismissal and redundancy are approved by HR, Legal and the MD first" className="sm:col-span-2">
            <Select id={id("reason")} value={str(terms.reason)} onChange={set("reason")}>
              <option value="">Choose…</option>
              {TerminationReason.options.map((r) => (
                <option key={r} value={r}>
                  {TERMINATION_REASON_LABEL[r]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Last working day" htmlFor={id("last")}>
            <Input id={id("last")} type="date" value={str(terms.lastDay)} onChange={set("lastDay")} />
          </Field>
          <Field label="Notice (days)" htmlFor={id("notice")}>
            <Input id={id("notice")} type="number" min={0} max={365} value={str(terms.noticeDays ?? 0)} onChange={set("noticeDays")} />
          </Field>
        </>
      )}
    </div>
  );
}

/** Terms as the server takes them: empty text left out, so the server fills its defaults. */
export function termsOut(t: Terms): ContractTermsInput {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(t)) if (v !== "" && v !== null && v !== undefined) out[k] = v;
  return out as ContractTermsInput;
}

/** Draft a contract document for one person, from a template. */
export function DraftDialog({ employeeId, name, contracts, open, onClose }: { employeeId: string; name: string; contracts: Contract[]; open: boolean; onClose: () => void }) {
  const [kind, setKind] = useState<ContractDocKind>(contracts.length ? "renewal" : "new");
  const [previous, setPrevious] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [terms, setTerms] = useState<Terms>({});
  const templates = useContractTemplates(open).data;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const draft = useMutation({
    mutationFn: () => api("POST /api/hr/people/:id/contract-docs", { params: { id: employeeId }, body: { kind, templateId: templateId || null, previousContractId: previous || null, terms: termsOut(terms) } }),
    onSuccess: (d) => {
      qc.invalidateQueries({ queryKey: hrKeys.contractDocs });
      onClose();
      navigate({ to: "/hr/documents/$id", params: { id: d.id } });
    },
  });
  const choices = (templates?.templates ?? []).filter((t) => t.kind === kind && t.active);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title="Draft a contract document" description={`${name}. Centra fills in what it knows from the record; you can change the wording before it goes for approval.`}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          draft.mutate();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Kind of document" htmlFor="d-kind">
            <Select
              id="d-kind"
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as ContractDocKind);
                setTemplateId("");
                setTerms({});
              }}
            >
              {ContractDocKind.options.map((k) => (
                <option key={k} value={k}>
                  {CONTRACT_DOC_KIND_LABEL[k]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Template" htmlFor="d-tpl" hint="The company's own is used before the group's">
            <Select id="d-tpl" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
              <option value="">The usual one</option>
              {choices.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title} · {t.entityName}
                </option>
              ))}
            </Select>
          </Field>
          {kind !== "new" && (
            <Field label="The contract it follows" htmlFor="d-prev" className="sm:col-span-2">
              <Select id="d-prev" value={previous} onChange={(e) => setPrevious(e.target.value)}>
                <option value="">The current one</option>
                {contracts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {CONTRACT_TYPE_LABEL[c.type]} {c.reference} · {day(c.startsOn)} – {c.endsOn ? day(c.endsOn) : "no end date"}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </div>
        <TermsFields kind={kind} terms={terms} onChange={setTerms} prefix="d" />
        {draft.error && <p className="text-sm text-danger">{draft.error.message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={draft.isPending}>
            Draft it
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

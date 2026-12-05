import { CONTRACT_DOC_KIND_LABEL, CONTRACT_TYPE_LABEL, ContractDocKind, ContractType, type ContractTemplate, type ContractTemplates } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Plus } from "lucide-react";
import { useState } from "react";
import { DocBody } from "@/components/hr/ContractDocParts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { api } from "@/lib/api";
import { hrKeys, useContractTemplates } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/contract-templates")({ component: Templates });

/** The wording contract documents start from, for the group and each company. */
function Templates() {
  const { data, isLoading, error } = useContractTemplates();
  const [editing, setEditing] = useState<ContractTemplate | "new" | null>(null);
  const [reading, setReading] = useState<ContractTemplate | null>(null);
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <Link to="/hr/documents" className="inline-flex items-center gap-1 text-sm text-accent hover:underline">
        <ArrowLeft className="h-4 w-4" /> Contract documents
      </Link>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Contract templates</h1>
          <p className="mt-1 text-sm text-muted">A company's own template is used before the group's. HR admins keep them; the starters are plain wording to rewrite.</p>
        </div>
        <div className="cx-actions">
          {data?.can.add && (
            <Button onClick={() => setEditing("new")}>
              <Plus className="h-4 w-4" /> Add a template
            </Button>
          )}
        </div>
      </div>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data &&
        ContractDocKind.options.map((k) => {
          const rows = data.templates.filter((t) => t.kind === k);
          return (
            <Card key={k} className="mt-6">
              <CardHeader>
                <CardTitle>{CONTRACT_DOC_KIND_LABEL[k]}</CardTitle>
              </CardHeader>
              {!rows.length && <p className="px-5 pb-4 text-sm text-muted">None yet.</p>}
              <ul>
                {rows.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3 last:border-0">
                    <div className="text-sm">
                      <p className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{t.title}</span>
                        {!t.active && <Badge>Not in use</Badge>}
                        {t.contractType && <Badge>{CONTRACT_TYPE_LABEL[t.contractType]}</Badge>}
                      </p>
                      <p className="mt-0.5 text-muted">
                        {t.entityName} · signed by {data.offices.find((o) => o.kind === t.signatoryOffice)?.title ?? t.signatoryOffice}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" variant="ghost" onClick={() => setReading(t)}>
                        Read
                      </Button>
                      {t.can.edit && (
                        <Button size="sm" variant="secondary" onClick={() => setEditing(t)}>
                          Change
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          );
        })}
      {data && editing && <TemplateDialog data={data} template={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {reading && (
        <Dialog open onOpenChange={(o) => !o && setReading(null)} title={reading.title} description={`${CONTRACT_DOC_KIND_LABEL[reading.kind]} · ${reading.entityName}`}>
          <DocBody body={reading.body} />
        </Dialog>
      )}
    </div>
  );
}

function TemplateDialog({ data, template, onClose }: { data: ContractTemplates; template: ContractTemplate | null; onClose: () => void }) {
  const [v, setV] = useState({
    entityId: template?.entityId ?? (data.can.group ? "" : (data.units[0]?.id ?? "")),
    kind: template?.kind ?? ("new" as ContractDocKind),
    contractType: template?.contractType ?? "",
    title: template?.title ?? "",
    body: template?.body ?? "",
    signatoryOffice: template?.signatoryOffice ?? "company_md",
    active: template?.active ?? true,
  });
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => {
      const body = { ...v, entityId: v.entityId || null, contractType: (v.contractType || null) as ContractType | null };
      return template ? api("PUT /api/hr/contract-templates/:id", { params: { id: template.id }, body }) : api("POST /api/hr/contract-templates", { body });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: hrKeys.contractTemplates });
      onClose();
    },
  });
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={template ? "Change the template" : "Add a template"}>
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label="For" htmlFor="t-for">
          <Select id="t-for" value={v.entityId} onChange={set("entityId")} disabled={Boolean(template)}>
            {data.can.group && <option value="">The whole group</option>}
            {data.units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Kind" htmlFor="t-kind">
          <Select id="t-kind" value={v.kind} onChange={set("kind")}>
            {ContractDocKind.options.map((k) => (
              <option key={k} value={k}>
                {CONTRACT_DOC_KIND_LABEL[k]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Title" htmlFor="t-title">
          <Input id="t-title" value={v.title} onChange={set("title")} />
        </Field>
        <Field label="Only for one contract type" htmlFor="t-type">
          <Select id="t-type" value={v.contractType} onChange={set("contractType")}>
            <option value="">Any type</option>
            {ContractType.options.map((t) => (
              <option key={t} value={t}>
                {CONTRACT_TYPE_LABEL[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Signed for the company by" htmlFor="t-office">
          <Select id="t-office" value={v.signatoryOffice} onChange={set("signatoryOffice")}>
            {data.offices.map((o) => (
              <option key={o.kind} value={o.kind}>
                {o.title}
              </option>
            ))}
          </Select>
        </Field>
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> In use
        </label>
        <Field label="Wording" htmlFor="t-body" hint="A blank line starts a new paragraph; a line starting “## ” is a heading." className="sm:col-span-2">
          <Textarea id="t-body" className="min-h-72 font-mono text-xs" value={v.body} onChange={set("body")} />
        </Field>
        <details className="text-xs text-muted sm:col-span-2">
          <summary className="cursor-pointer">Fields Centra fills in</summary>
          <ul className="mt-2 grid gap-1 sm:grid-cols-2">
            {data.fields.map((f) => (
              <li key={f.key}>
                <code className="text-text">{`{{${f.key}}}`}</code> {f.label}
              </li>
            ))}
          </ul>
        </details>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

import {
  CONTRACT_DOC_KIND_LABEL,
  CONTRACT_TYPE_LABEL,
  ContractDocKind,
  ContractType,
  type ContractTemplate,
  type ContractTemplates,
  type FillableField,
} from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { DocBody } from "@/components/hr/ContractDocParts";
import { EmptyState, FilterBar, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  const [search, setSearch] = useState("");
  const [kindFilter, setKindFilter] = useState<string>("all");

  const stats = useMemo(() => {
    const all = data?.templates ?? [];
    const active = all.filter((t) => t.active).length;
    const withFillable = all.filter((t) => (t.fillableFields?.length ?? 0) > 0).length;
    return { total: all.length, active, inactive: all.length - active, withFillable };
  }, [data?.templates]);

  const visibleKinds = useMemo(
    () => (kindFilter === "all" ? ContractDocKind.options : ContractDocKind.options.filter((k) => k === kindFilter)),
    [kindFilter],
  );

  const q = search.trim().toLowerCase();

  return (
    <PageShell>
      <PageHeader
        title="Contract templates"
        subtitle="A company's own template is used before the group's. HR admins keep them; the starters are plain wording to rewrite."
        actions={
          <>
            <Link
              to="/hr/documents"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-text transition-colors hover:bg-surface-2"
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" /> Contract documents
            </Link>
            {data?.can.add && (
              <Button size="sm" onClick={() => setEditing("new")}>
                <Plus className="h-4 w-4" /> Add template
              </Button>
            )}
          </>
        }
      />
      <PageBody flush>
        {isLoading && <EmptyState compact title="Loading contract templates…" description="Fetching group and company templates." />}
        {error && (
          <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            {error.message}
          </div>
        )}
        {data && (
          <>
            <StatStrip cols={4}>
              <MetricTile label="Templates" value={stats.total} />
              <MetricTile label="In use" value={stats.active} tone={stats.active ? "ok" : "default"} />
              <MetricTile label="Not in use" value={stats.inactive} tone={stats.inactive ? "warn" : "default"} />
              <MetricTile label="With fillable fields" value={stats.withFillable} tone="accent" />
            </StatStrip>

            <FilterBar>
              <div className="relative min-w-[220px] flex-1 max-w-sm">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search templates by title, role, or company…"
                  className="pl-8"
                  aria-label="Search templates"
                />
              </div>
              <Select
                value={kindFilter}
                onChange={(e) => setKindFilter(e.target.value)}
                className="w-48"
                aria-label="Filter by document kind"
              >
                <option value="all">All document kinds</option>
                {ContractDocKind.options.map((k) => (
                  <option key={k} value={k}>
                    {CONTRACT_DOC_KIND_LABEL[k]}
                  </option>
                ))}
              </Select>
            </FilterBar>

            <div className="flex flex-col gap-6">
              {visibleKinds.map((k) => {
                const rows = data.templates.filter((t) => {
                  if (t.kind !== k) return false;
                  if (!q) return true;
                  return (
                    t.title.toLowerCase().includes(q) ||
                    t.entityName.toLowerCase().includes(q) ||
                    (t.roleType ?? "").toLowerCase().includes(q)
                  );
                });
                return (
                  <FlatSection key={k} title={CONTRACT_DOC_KIND_LABEL[k]} badge={<Badge>{rows.length}</Badge>}>
                    {!rows.length ? (
                      <div className="py-4">
                        <EmptyState compact title={q ? "No matching templates." : "None yet."} />
                      </div>
                    ) : (
                      <ul className="divide-y divide-border">
                        {rows.map((t) => (
                          <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-3 transition-colors hover:bg-surface-2/40">
                            <div className="min-w-0 text-sm">
                              <p className="flex flex-wrap items-center gap-2">
                                <span className="font-medium text-text">{t.title}</span>
                                {!t.active && <Badge>Not in use</Badge>}
                                {t.roleType && <Badge tone="ok">{t.roleType}</Badge>}
                                {t.contractType && <Badge>{CONTRACT_TYPE_LABEL[t.contractType]}</Badge>}
                                {(t.fillableFields?.length ?? 0) > 0 && <Badge>{t.fillableFields!.length} fillable</Badge>}
                              </p>
                              <p className="mt-0.5 text-muted">
                                {t.entityName} · signed by {data.offices.find((o) => o.kind === t.signatoryOffice)?.title ?? t.signatoryOffice}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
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
                    )}
                  </FlatSection>
                );
              })}
            </div>
          </>
        )}
        {data && editing && <TemplateDialog data={data} template={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
        {reading && (
          <Dialog
            open
            size="lg"
            onOpenChange={(o) => !o && setReading(null)}
            title={reading.title}
            description={`${CONTRACT_DOC_KIND_LABEL[reading.kind]} · ${reading.entityName}`}
            footer={
              <>
                <span className="text-xs text-muted">Template preview</span>
                <div className="flex items-center gap-2">
                  {reading.can.edit && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        const t = reading;
                        setReading(null);
                        setEditing(t);
                      }}
                    >
                      Change template
                    </Button>
                  )}
                  <Button size="sm" variant="primary" onClick={() => setReading(null)}>
                    Close
                  </Button>
                </div>
              </>
            }
          >
            <article className="rounded-lg border border-border bg-surface-2/25 p-6">
              <DocBody body={reading.body} />
            </article>
          </Dialog>
        )}
      </PageBody>
    </PageShell>
  );
}

function TemplateDialog({ data, template, onClose }: { data: ContractTemplates; template: ContractTemplate | null; onClose: () => void }) {
  const [v, setV] = useState({
    entityId: template?.entityId ?? (data.can.group ? "" : (data.units[0]?.id ?? "")),
    kind: template?.kind ?? ("new" as ContractDocKind),
    contractType: template?.contractType ?? "",
    roleType: template?.roleType ?? "",
    title: template?.title ?? "",
    body: template?.body ?? "",
    signatoryOffice: template?.signatoryOffice ?? "company_md",
    active: template?.active ?? true,
  });
  const [fillable, setFillable] = useState<FillableField[]>(template?.fillableFields ?? []);
  const [newFieldLabel, setNewFieldLabel] = useState("");
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => {
      const body = { ...v, entityId: v.entityId || null, contractType: (v.contractType || null) as ContractType | null, fillableFields: fillable };
      return template ? api("PUT /api/hr/contract-templates/:id", { params: { id: template.id }, body }) : api("POST /api/hr/contract-templates", { body });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: hrKeys.contractTemplates });
      onClose();
    },
  });
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  const addFillable = () => {
    const label = newFieldLabel.trim();
    if (!label) return;
    const key = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || `field_${fillable.length + 1}`;
    if (fillable.some((f) => f.key === key)) return;
    setFillable([...fillable, { key, label, required: true }]);
    setNewFieldLabel("");
  };
  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={template ? "Change the template" : "Add a template"}
      description="Configure who this template applies to, its wording, and any fields the employee fills before signing."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="hr-template-form" loading={save.isPending}>
            Save template
          </Button>
        </>
      }
    >
      <form
        id="hr-template-form"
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
        <Field label="Role type (optional)" htmlFor="t-role" hint="e.g. Software Engineer, Finance Officer, Manager, Intern">
          <Input id="t-role" value={v.roleType} onChange={set("roleType")} placeholder="Any role" />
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
          <Textarea id="t-body" className="min-h-64 font-mono text-xs" value={v.body} onChange={set("body")} />
        </Field>
        <div className="space-y-2 rounded-md border border-border p-3 sm:col-span-2">
          <p className="text-sm font-medium">Fields the employee fills in before signing</p>
          <p className="text-xs text-muted">Add fields like National ID / Ghana Card, Residential Address, or Start Date Confirmation.</p>
          <div className="flex gap-2">
            <Input
              value={newFieldLabel}
              onChange={(e) => setNewFieldLabel(e.target.value)}
              placeholder="e.g. Residential Address"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addFillable();
                }
              }}
            />
            <Button variant="secondary" size="sm" onClick={addFillable}>
              Add field
            </Button>
          </div>
          {fillable.length > 0 && (
            <ul className="space-y-1 pt-1 text-xs">
              {fillable.map((f, idx) => (
                <li key={f.key} className="flex items-center justify-between gap-2 rounded bg-surface-2 px-2.5 py-1.5">
                  <span>
                    <strong>{f.label}</strong> {f.required ? "(required)" : "(optional)"}
                  </span>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={f.required}
                        onChange={(e) => setFillable(fillable.map((x, i) => (i === idx ? { ...x, required: e.target.checked } : x)))}
                      />
                      Required
                    </label>
                    <button type="button" className="text-danger hover:underline" onClick={() => setFillable(fillable.filter((_, i) => i !== idx))}>
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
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
      </form>
    </Dialog>
  );
}

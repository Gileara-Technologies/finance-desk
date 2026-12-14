import { CHECKLIST_KIND_LABEL, TemplateInput, type ChecklistKind, type ChecklistSettings, type ChecklistTemplate } from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Pencil, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { EmptyState, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { dueDaysText, useChecklistSettings } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/checklists")({ component: Settings });

/** The onboarding and exit steps. HR officers see them; HR admins change them, for the group or their company. */
function Settings() {
  const { data, isLoading, error } = useChecklistSettings();
  const onboardingCount = data?.templates.filter((t) => t.kind === "onboarding").length ?? 0;
  const exitCount = data?.templates.filter((t) => t.kind === "exit").length ?? 0;

  return (
    <PageShell>
      <PageHeader
        title="Checklist settings"
        subtitle="A checklist copies these steps when it starts: the group's, then the person's company's own. Changes apply to checklists started from now on."
        actions={
          <Link
            to="/hr/lifecycle"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-text transition-colors hover:bg-surface-2"
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" /> Onboarding and exits
          </Link>
        }
      />
      <PageBody flush>
        {isLoading && <EmptyState compact title="Loading checklist steps…" description="Fetching group and company onboarding and exit steps." />}
        {error && (
          <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            {error.message}
          </div>
        )}
        {data && (
          <>
            <StatStrip cols={3}>
              <MetricTile label="Onboarding steps" value={onboardingCount} tone="accent" />
              <MetricTile label="Exit steps" value={exitCount} />
              <MetricTile label="Total steps" value={data.templates.length} />
            </StatStrip>

            <div className="flex flex-col gap-6">
              {(["onboarding", "exit"] as ChecklistKind[]).map((k) => (
                <Steps key={k} kind={k} data={data} />
              ))}
            </div>
          </>
        )}
      </PageBody>
    </PageShell>
  );
}

function Steps({ kind, data }: { kind: ChecklistKind; data: ChecklistSettings }) {
  const [editing, setEditing] = useState<ChecklistTemplate | "new" | null>(null);
  const [removing, setRemoving] = useState<ChecklistTemplate | null>(null);
  const qc = useQueryClient();
  const remove = useMutation({
    mutationFn: (id: string) => api("POST /api/hr/checklists/templates/:id/remove", { params: { id } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr", "life"] });
      setRemoving(null);
    },
  });
  const rows = useMemo(() => data.templates.filter((t) => t.kind === kind), [data.templates, kind]);
  const canAdd = data.groupAdmin || data.adminUnits.length > 0;
  const anchor = kind === "exit" ? "leaving date" : "start date";

  const columns: DataGridColumn<ChecklistTemplate>[] = useMemo(
    () => [
      {
        key: "step",
        header: "Step",
        sortable: true,
        sortValue: (t) => t.title,
        render: (t) => (
          <div className="min-w-0">
            <p className="font-medium text-text">{t.title}</p>
            {t.detail && <p className="text-xs text-muted">{t.detail}</p>}
          </div>
        ),
      },
      {
        key: "owner",
        header: "Who",
        sortable: true,
        sortValue: (t) => t.ownerLabel,
        render: (t) => <span>{t.ownerLabel}</span>,
      },
      {
        key: "due",
        header: "Due",
        sortable: true,
        sortValue: (t) => t.dueDays,
        render: (t) => <span className="whitespace-nowrap tabular-nums">{dueDaysText(t.dueDays, anchor)}</span>,
      },
      {
        key: "entity",
        header: "For",
        sortable: true,
        sortValue: (t) => t.entityName,
        render: (t) => <span className="text-muted">{t.entityName}</span>,
      },
      {
        key: "actions",
        header: "",
        align: "right",
        hideable: false,
        width: 96,
        render: (t) =>
          t.can.edit ? (
            <div className="inline-flex items-center justify-end gap-1">
              <Button variant="ghost" size="icon" aria-label={`Change ${t.title}`} onClick={() => setEditing(t)}>
                <Pencil className="h-4 w-4" />
              </Button>
              <Button variant="ghost" size="icon" aria-label={`Remove ${t.title}`} onClick={() => setRemoving(t)}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ) : null,
      },
    ],
    [anchor],
  );

  return (
    <FlatSection
      title={CHECKLIST_KIND_LABEL[kind]}
      badge={<Badge>{rows.length}</Badge>}
      action={
        canAdd ? (
          <Button variant="secondary" size="sm" onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" /> Add step
          </Button>
        ) : undefined
      }
    >
      {remove.error && <p className="py-2 text-sm text-danger">{remove.error.message}</p>}
      <DataGrid
        id={`hr-checklist-${kind}`}
        flush
        columns={columns}
        rows={rows}
        rowKey={(t) => t.id}
        empty={<EmptyState compact title={`No ${kind} steps yet.`} />}
      />
      {editing && <StepDialog kind={kind} data={data} step={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {removing && (
        <Dialog
          open
          size="sm"
          onOpenChange={(o) => !o && setRemoving(null)}
          title={`Remove "${removing.title}"?`}
          description="Checklists already started keep this step. Future checklists will not include it."
          footer={
            <>
              <Button variant="ghost" onClick={() => setRemoving(null)} disabled={remove.isPending}>
                Cancel
              </Button>
              <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate(removing.id)}>
                Remove step
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">
            Owner: <span className="text-text">{removing.ownerLabel}</span> · Scope: <span className="text-text">{removing.entityName}</span>
          </p>
          {remove.error && <p className="mt-3 text-sm text-danger">{remove.error.message}</p>}
        </Dialog>
      )}
    </FlatSection>
  );
}

function StepDialog({ kind, data, step, onClose }: { kind: ChecklistKind; data: ChecklistSettings; step: ChecklistTemplate | null; onClose: () => void }) {
  const qc = useQueryClient();
  const form = useForm({
    resolver: zodResolver(TemplateInput),
    defaultValues: step
      ? { kind, entityId: step.entityId ?? "", title: step.title, detail: step.detail, owner: step.owner, dueDays: step.dueDays, sort: step.sort }
      : { kind, entityId: data.groupAdmin ? "" : (data.adminUnits[0]?.id ?? ""), title: "", detail: "", owner: "hr", dueDays: 0, sort: 0 },
  });
  const save = useMutation({
    mutationFn: (body: TemplateInput) => (step ? api("PUT /api/hr/checklists/templates/:id", { params: { id: step.id }, body }) : api("POST /api/hr/checklists/templates", { body })),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr", "life"] });
      onClose();
    },
  });
  const e = form.formState.errors;
  const anchor = kind === "exit" ? "the leaving date" : "the start date";
  return (
    <Dialog
      open
      size="md"
      onOpenChange={(o) => !o && onClose()}
      title={step ? "Change a step" : `Add a ${kind} step`}
      description="Applies to checklists started from now on."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="hr-checklist-step-form" loading={save.isPending}>
            {step ? "Save step" : "Add step"}
          </Button>
        </>
      }
    >
      <form id="hr-checklist-step-form" onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        <Field label="Step" htmlFor="t-title" className="sm:col-span-2" error={e.title?.message}>
          <Input id="t-title" {...form.register("title")} />
        </Field>
        <Field label="More detail (optional)" htmlFor="t-detail" className="sm:col-span-2">
          <Input id="t-detail" {...form.register("detail")} />
        </Field>
        <Field label="Who does it" htmlFor="t-owner" error={e.owner?.message}>
          <Select id="t-owner" {...form.register("owner")}>
            {data.owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Due, in days from" htmlFor="t-days" error={e.dueDays?.message} hint={`From ${anchor}; a minus is before, e.g. -3`}>
          <Input id="t-days" type="number" step="1" {...form.register("dueDays")} />
        </Field>
        <Field label="For" htmlFor="t-entity" className="sm:col-span-2">
          <Select id="t-entity" {...form.register("entityId")}>
            {data.groupAdmin && <option value="">The whole group</option>}
            {data.adminUnits.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} only
              </option>
            ))}
          </Select>
        </Field>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
      </form>
    </Dialog>
  );
}

import { CHECKLIST_KIND_LABEL, TemplateInput, type ChecklistKind, type ChecklistSettings, type ChecklistTemplate } from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { dueDaysText, useChecklistSettings } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/checklists")({ component: Settings });

/** The onboarding and exit steps. HR officers see them; HR admins change them, for the group or their company. */
function Settings() {
  const { data, isLoading, error } = useChecklistSettings();
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold">Checklist settings</h1>
      <p className="mt-1 text-sm text-muted">
        A checklist copies these steps when it starts: the group's, then the person's company's own. Changes apply to checklists started from now on. Where a step's owner has nobody, such as a vacant office, HR officers do it.
      </p>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (["onboarding", "exit"] as ChecklistKind[]).map((k) => <Steps key={k} kind={k} data={data} />)}
    </div>
  );
}

function Steps({ kind, data }: { kind: ChecklistKind; data: ChecklistSettings }) {
  const [editing, setEditing] = useState<ChecklistTemplate | "new" | null>(null);
  const qc = useQueryClient();
  const remove = useMutation({ mutationFn: (id: string) => api("POST /api/hr/checklists/templates/:id/remove", { params: { id } }), onSuccess: () => qc.invalidateQueries({ queryKey: ["hr", "life"] }) });
  const rows = data.templates.filter((t) => t.kind === kind);
  const canAdd = data.groupAdmin || data.adminUnits.length > 0;
  const anchor = kind === "exit" ? "leaving date" : "start date";
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>{CHECKLIST_KIND_LABEL[kind]}</CardTitle>
        {canAdd && (
          <Button variant="secondary" size="sm" onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" /> Add a step
          </Button>
        )}
      </CardHeader>
      {remove.error && <p className="px-5 pb-2 text-sm text-danger">{remove.error.message}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="px-5 py-2 font-medium">Step</th>
              <th className="px-3 py-2 font-medium">Who</th>
              <th className="px-3 py-2 font-medium">Due</th>
              <th className="px-3 py-2 font-medium">For</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} className="border-t border-border align-top">
                <td className="px-5 py-2">
                  {t.title}
                  {t.detail && <p className="text-xs text-muted">{t.detail}</p>}
                </td>
                <td className="px-3 py-2">{t.ownerLabel}</td>
                <td className="whitespace-nowrap px-3 py-2">{dueDaysText(t.dueDays, anchor)}</td>
                <td className="px-3 py-2 text-muted">{t.entityName}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right">
                  {t.can.edit && (
                    <>
                      <Button variant="ghost" size="icon" aria-label={`Change ${t.title}`} onClick={() => setEditing(t)}>
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" aria-label={`Remove ${t.title}`} disabled={remove.isPending} onClick={() => confirm(`Remove "${t.title}"? Checklists already started keep it.`) && remove.mutate(t.id)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && <StepDialog kind={kind} data={data} step={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </Card>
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
    <Dialog open onOpenChange={(o) => !o && onClose()} title={step ? "Change a step" : `Add a ${kind} step`}>
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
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
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {step ? "Save" : "Add the step"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

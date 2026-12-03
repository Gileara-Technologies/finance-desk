import { AskDetailChange, type EmployeeRecord } from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Pencil } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { ChangeDiff } from "@/components/hr/ChangeDiff";
import { EmployeeView } from "@/components/hr/EmployeeView";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { day, hrKeys, useMyChanges, useMyRecord } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/me")({ component: Me });

function Me() {
  const { data, isLoading, error } = useMyRecord();
  if (isLoading) return <p className="p-8 text-muted">Loading…</p>;
  if (error) return <p className="p-8 text-danger">{error.message}</p>;
  if (!data?.record)
    return (
      <div className="mx-auto max-w-xl px-4 py-12 text-center">
        <h1 className="text-xl font-semibold">No staff record yet</h1>
        <p className="mt-2 text-muted">HR has not added your staff record. When they do, your job, manager and history show here.</p>
      </div>
    );
  return (
    <>
      <MyChanges record={data.record} />
      <EmployeeView record={data.record} />
    </>
  );
}

/** Your requests to HR to change your details: the one waiting, or the last decision, and a way to ask. */
function MyChanges({ record }: { record: EmployeeRecord }) {
  const [asking, setAsking] = useState(false);
  const qc = useQueryClient();
  const changes = useMyChanges().data?.changes ?? [];
  const waiting = changes.find((c) => c.status === "pending");
  const last = changes.find((c) => c.status === "approved" || c.status === "declined");
  const withdraw = useMutation({
    mutationFn: (id: string) => api("POST /api/hr/me/changes/:id/withdraw", { params: { id } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: hrKeys.myChanges }),
  });
  return (
    <div className="mx-auto max-w-5xl px-4 pt-8 md:px-8">
      <div className="rounded-lg border border-border bg-surface p-4">
        {waiting ? (
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-sm font-medium">
                Waiting for HR <Badge tone="warn" className="ml-1">Since {day(waiting.createdAt)}</Badge>
              </p>
              <div className="mt-2">
                <ChangeDiff change={waiting} />
              </div>
            </div>
            <Button variant="secondary" size="sm" onClick={() => withdraw.mutate(waiting.id)} disabled={withdraw.isPending}>
              Withdraw
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-sm text-muted">
              {last
                ? last.status === "approved"
                  ? `HR approved your last change on ${day(last.decidedAt)}.`
                  : `HR declined your last change on ${day(last.decidedAt)}: ${last.decisionNote}`
                : "Something wrong or out of date? Ask HR to change it. They check it before your record changes."}
            </p>
            <Button size="sm" onClick={() => setAsking(true)}>
              <Pencil className="h-4 w-4" /> Ask HR to change my details
            </Button>
          </div>
        )}
      </div>
      <AskDialog record={record} open={asking} onOpenChange={setAsking} />
    </div>
  );
}

function AskDialog({ record, open, onOpenChange }: { record: EmployeeRecord; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const form = useForm({
    resolver: zodResolver(AskDetailChange),
    values: { firstName: record.firstName, lastName: record.lastName, otherNames: record.otherNames, preferredName: record.preferredName, workPhone: record.workPhone, note: "" },
  });
  const ask = useMutation({
    mutationFn: (body: AskDetailChange) => api("POST /api/hr/me/changes", { body }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: hrKeys.myChanges });
      onOpenChange(false);
    },
  });
  const e = form.formState.errors;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Ask HR to change my details" description="Change what is wrong. HR checks it, then your record changes. Your old details are kept.">
      <form onSubmit={form.handleSubmit((v) => ask.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        <Field label="First name" htmlFor="a-first" error={e.firstName?.message}>
          <Input id="a-first" aria-invalid={!!e.firstName} {...form.register("firstName")} />
        </Field>
        <Field label="Last name" htmlFor="a-last" error={e.lastName?.message}>
          <Input id="a-last" aria-invalid={!!e.lastName} {...form.register("lastName")} />
        </Field>
        <Field label="Other names" htmlFor="a-other">
          <Input id="a-other" {...form.register("otherNames")} />
        </Field>
        <Field label="Known as" htmlFor="a-pref">
          <Input id="a-pref" {...form.register("preferredName")} />
        </Field>
        <Field label="Work phone" htmlFor="a-phone">
          <Input id="a-phone" {...form.register("workPhone")} />
        </Field>
        <Field label="Note for HR" htmlFor="a-note" hint="For example: Married in November; the certificate is with HR" className="sm:col-span-2">
          <Input id="a-note" {...form.register("note")} />
        </Field>
        <p className="text-xs text-muted sm:col-span-2">Your home address, bank and emergency contacts are under Your profile, in private details.</p>
        {ask.error && <p className="text-sm text-danger sm:col-span-2">{ask.error.message}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={ask.isPending}>
            Send to HR
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

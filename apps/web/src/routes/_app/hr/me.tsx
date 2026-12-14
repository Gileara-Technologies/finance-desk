import { AskDetailChange, type EmployeeRecord } from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { IdCard as IdCardIcon, Pencil } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { VirtualIdCard } from "@/components/VirtualIdCard";
import { ChangeDiff } from "@/components/hr/ChangeDiff";
import { EmployeeView } from "@/components/hr/EmployeeView";
import { EmptyState, FlatSection, PageBody, PageHeader, PageShell } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { day, hrKeys, useMyChanges, useMyRecord } from "@/lib/hr";
import { useMyIdCard } from "@/lib/hr-id-cards";

export const Route = createFileRoute("/_app/hr/me")({ component: Me });

function Me() {
  const { data, isLoading, error } = useMyRecord();
  return (
    <PageShell>
      <PageHeader
        icon={<IdCardIcon />}
        title="My record"
        subtitle="Your staff record, virtual ID card, and detail change requests."
        badge={data?.record ? <span className="font-mono text-xs text-muted">{data.record.id}</span> : undefined}
      />
      <PageBody flush>
        {isLoading && (
          <div className="space-y-4" role="status" aria-label="Loading your record">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-56 w-full max-w-xl" />
            <Skeleton className="h-40 w-full" />
          </div>
        )}
        {error && <p className="text-sm text-danger">{error.message}</p>}
        {!isLoading && !error && !data?.record && (
          <EmptyState
            icon={<IdCardIcon className="h-6 w-6" />}
            title="No staff record yet"
            description="HR has not added your staff record. When they do, your job, manager and history show here."
          />
        )}
        {data?.record && (
          <>
            <MyChanges record={data.record} />
            <MyVirtualIdCardSection />
            <EmployeeView record={data.record} />
          </>
        )}
      </PageBody>
    </PageShell>
  );
}

/** The signed-in staff member's own Virtual ID Card (front + back flip toggle). */
function MyVirtualIdCardSection() {
  const { data, isLoading, error } = useMyIdCard();
  if (isLoading || error || !data?.item) return null;
  const item = data.item;
  return (
    <FlatSection
      title="My Virtual ID Card"
      icon={<IdCardIcon />}
      badge={
        item.card?.status === "revoked" ? (
          <Badge tone="danger">Revoked</Badge>
        ) : (
          <Badge tone="ok">Active</Badge>
        )
      }
      padded
    >
      <VirtualIdCard item={item} layout="flip" />
    </FlatSection>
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
    <>
      <div className="rounded-lg border border-border bg-surface-2/40 px-4 py-3.5">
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
            <Button size="sm" variant="secondary" onClick={() => setAsking(true)}>
              <Pencil className="h-3.5 w-3.5" /> Request detail change
            </Button>
          </div>
        )}
      </div>
      <AskDialog record={record} open={asking} onOpenChange={setAsking} />
    </>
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
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title="Ask HR to change my details"
      description="Change what is wrong. HR checks it, then your record changes. Your old details are kept."
      footer={
        <>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="ask-detail-change-form" loading={ask.isPending}>
            Send to HR
          </Button>
        </>
      }
    >
      <form id="ask-detail-change-form" onSubmit={form.handleSubmit((v) => ask.mutate(v))} className="grid gap-4 sm:grid-cols-2">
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
      </form>
    </Dialog>
  );
}

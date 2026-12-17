import { CATEGORY_LABEL, EmployeeDetails, EmploymentChange, type EmployeeRecord, type ManagerRef } from "@finance-desk/contracts";
import { Link } from "@tanstack/react-router";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil, Repeat } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { day, hrKeys, today, useHrOptions } from "@/lib/hr";
import { useMe } from "@/lib/session";
import { JobFields } from "./JobFields";
import { PersonLeave } from "./PersonLeave";
import { PersonLifecycle } from "./PersonLifecycle";
import { PersonPay } from "./PersonPay";
import { PersonCosting } from "./PersonCosting";
import { PersonReviews } from "./PersonReviews";
import { PersonTraining } from "./PersonTraining";
import { PersonnelFile } from "./PersonnelFile";

/** A manager's name, with whoever stands in for them today. */
export function ManagerName({ m }: { m: ManagerRef }) {
  return (
    <>
      {m.employeeId ? (
        <Link to="/hr/people/$id" params={{ id: m.employeeId }} className="hover:underline">
          {m.name}
        </Link>
      ) : (
        m.name
      )}
      {m.acting && (
        <span className="text-muted">
          {" "}
          · {m.acting.name} stands in until {day(m.acting.lastDay)}
        </span>
      )}
    </>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[10rem_1fr] gap-3 py-2 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd>{value || <span className="text-muted">Not given</span>}</dd>
    </div>
  );
}

/** An employee's record: details, the job today and every earlier job. HR may change it. */
export function EmployeeView({ record }: { record: EmployeeRecord }) {
  const [editing, setEditing] = useState(false);
  const [changing, setChanging] = useState(false);
  const me = useMe().data;
  const isAdmin = (me?.units ?? []).some((u) => u.role === "admin");
  const cur = record.current;
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-sm text-muted">{record.id}</p>
          <h1 className="text-2xl font-semibold">{record.name}</h1>
          <p className="mt-1 text-muted">
            {cur ? `${cur.jobTitle} · ${cur.entityName}` : "No job recorded"}
            {record.status === "left" && <Badge tone="danger" className="ml-2">Left</Badge>}
          </p>
        </div>
        {record.can.edit && (
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setEditing(true)}>
              <Pencil className="h-4 w-4" /> Change details
            </Button>
            <Button onClick={() => setChanging(true)}>
              <Repeat className="h-4 w-4" /> Record a job change
            </Button>
          </div>
        )}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardBody>
            <dl>
              <Row label="Names" value={[record.firstName, record.otherNames, record.lastName].filter(Boolean).join(" ")} />
              <Row label="Known as" value={record.preferredName} />
              <Row label="Work email" value={record.email || record.workEmail} />
              <Row label="Work phone" value={record.workPhone} />
              <Row label="Joined" value={day(record.joinedOn)} />
              {record.formerIds.length > 0 && <Row label="Former staff IDs" value={record.formerIds.join(", ")} />}
            </dl>
            {isAdmin && (
              <p className="mt-2 border-t border-border pt-2 text-xs text-muted">
                <Link to="/people" className="text-accent hover:underline">
                  Manage Centra roles &amp; module access
                </Link>
              </p>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Job today</CardTitle>
            <div className="flex items-center gap-2">
              {cur && <Badge>{CATEGORY_LABEL[cur.category]}</Badge>}
              {record.can.edit && cur && (
                <Button size="sm" variant="secondary" onClick={() => setChanging(true)}>
                  Change job or unit
                </Button>
              )}
            </div>
          </CardHeader>
          <CardBody>
            {cur ? (
              <dl>
                <Row label="Job title" value={cur.jobTitle} />
                <Row label="Position" value={cur.positionTitle} />
                <Row label="Employed by" value={cur.entityName} />
                <Row label="Service or component unit" value={cur.orgUnitName ?? "None. Leaders such as the MD head every unit."} />
                <Row label="Function" value={cur.departmentName} />
                <Row label="Work location" value={cur.workLocation} />
                <Row label="Line manager" value={record.lineManager ? <ManagerName m={record.lineManager} /> : ""} />
                {record.functionalManagers.length > 0 && (
                  <Row
                    label="Functional managers"
                    value={record.functionalManagers.map((m) => (
                      <span key={`${m.employeeId}-${m.functionName}`} className="block">
                        <ManagerName m={m} />
                        {m.functionName ? <span className="text-muted"> · {m.functionName}</span> : null}
                      </span>
                    ))}
                  />
                )}
                <Row label="Since" value={day(cur.effectiveFrom)} />
              </dl>
            ) : (
              <p className="text-sm text-muted">No job recorded.</p>
            )}
            {!record.lineManager && (
              <p className="mt-3 text-xs text-muted">
                No line manager yet.{" "}
                {record.can.edit ? (
                  <Link to="/hr/lines" className="text-accent hover:underline">
                    Set one in Reporting lines
                  </Link>
                ) : (
                  "HR sets it."
                )}
              </p>
            )}
          </CardBody>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Job history</CardTitle>
          <span className="text-xs text-muted">Newest first. Entries are never overwritten.</span>
        </CardHeader>
        <ol>
          {record.history.map((h) => (
            <li key={h.id} className="grid gap-1 border-b border-border px-5 py-3 last:border-0 sm:grid-cols-[8rem_1fr]">
              <span className="text-sm font-medium">{day(h.effectiveFrom)}</span>
              <span>
                <span className="block text-sm">
                  {h.jobTitle} · {h.entityName}
                  {h.departmentName ? ` · ${h.departmentName}` : ""}
                </span>
                <span className="text-xs text-muted">
                  {h.reason} · {CATEGORY_LABEL[h.category]} · recorded by {h.recordedBy}
                </span>
              </span>
            </li>
          ))}
        </ol>
      </Card>

      {record.current && <PersonLeave employeeId={record.id} name={record.name} />}
      <PersonnelFile employeeId={record.id} name={record.name} />
      {record.current && <PersonLifecycle employeeId={record.id} name={record.name} />}
      <PersonReviews employeeId={record.id} name={record.name} />
      <PersonCosting employeeId={record.id} name={record.name} />
      <PersonTraining employeeId={record.id} />
      <PersonPay employeeId={record.id} name={record.name} />

      {record.can.edit && <EditDetails record={record} open={editing} onOpenChange={setEditing} />}
      {record.can.edit && <ChangeJob record={record} open={changing} onOpenChange={setChanging} />}
    </div>
  );
}

function useSave(record: EmployeeRecord, close: () => void) {
  const qc = useQueryClient();
  return (saved: EmployeeRecord) => {
    qc.setQueryData(hrKeys.person(record.id), saved);
    qc.invalidateQueries({ queryKey: ["hr", "people"] });
    qc.invalidateQueries({ queryKey: hrKeys.me });
    close();
  };
}

function EditDetails({ record, open, onOpenChange }: { record: EmployeeRecord; open: boolean; onOpenChange: (o: boolean) => void }) {
  const form = useForm({ resolver: zodResolver(EmployeeDetails), values: { firstName: record.firstName, lastName: record.lastName, otherNames: record.otherNames, preferredName: record.preferredName, workPhone: record.workPhone } });
  const done = useSave(record, () => onOpenChange(false));
  const save = useMutation({ mutationFn: (body: EmployeeDetails) => api("PUT /api/hr/people/:id", { params: { id: record.id }, body }), onSuccess: done });
  const e = form.formState.errors;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Change details" description={`${record.name} · ${record.id}`}>
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        <Field label="First name" htmlFor="d-first" error={e.firstName?.message}>
          <Input id="d-first" aria-invalid={!!e.firstName} {...form.register("firstName")} />
        </Field>
        <Field label="Last name" htmlFor="d-last" error={e.lastName?.message}>
          <Input id="d-last" aria-invalid={!!e.lastName} {...form.register("lastName")} />
        </Field>
        <Field label="Other names" htmlFor="d-other">
          <Input id="d-other" {...form.register("otherNames")} />
        </Field>
        <Field label="Known as" htmlFor="d-pref" hint="The name used in Centra, if not their first name">
          <Input id="d-pref" {...form.register("preferredName")} />
        </Field>
        <Field label="Work phone" htmlFor="d-phone">
          <Input id="d-phone" {...form.register("workPhone")} />
        </Field>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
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

function ChangeJob({ record, open, onOpenChange }: { record: EmployeeRecord; open: boolean; onOpenChange: (o: boolean) => void }) {
  const options = useHrOptions().data;
  const cur = record.current;
  const form = useForm({
    resolver: zodResolver(EmploymentChange),
    defaultValues: { effectiveFrom: today(), reason: "", entityId: cur?.entityId ?? "", orgUnitId: cur?.orgUnitId ?? "", departmentCode: cur?.departmentCode ?? "", positionId: cur?.positionId ?? "", jobTitle: cur?.jobTitle ?? "", category: cur?.category ?? "permanent", workLocation: cur?.workLocation ?? "" },
  });
  const done = useSave(record, () => {
    onOpenChange(false);
    form.reset();
  });
  const save = useMutation({ mutationFn: (body: EmploymentChange) => api("POST /api/hr/people/:id/employment", { params: { id: record.id }, body }), onSuccess: done });
  const e = form.formState.errors;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Record a job change" description="A promotion, transfer, new department or new category, from the date it takes effect. The earlier job stays in the history.">
      {options && (
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Takes effect on" htmlFor="effectiveFrom" error={e.effectiveFrom?.message}>
              <Input id="effectiveFrom" type="date" aria-invalid={!!e.effectiveFrom} {...form.register("effectiveFrom")} />
            </Field>
            <Field label="Reason" htmlFor="reason" error={e.reason?.message} hint="For example: Promoted, Transferred to Fortitier">
              <Input id="reason" aria-invalid={!!e.reason} {...form.register("reason")} />
            </Field>
          </div>
          <JobFields options={options} register={form.register} watch={form.watch} setValue={form.setValue} errors={e} />
          {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
          <div className="cx-actions flex justify-end gap-2">
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              Record the change
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

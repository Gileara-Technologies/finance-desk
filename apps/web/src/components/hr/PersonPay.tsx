import { PAY_KIND_LABEL, PayKind, ProposePay, RecordPay, type Compensation, type PersonPay as Data } from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Lock, Plus, Trash2, TrendingUp, Wallet } from "lucide-react";
import { useState } from "react";
import { useFieldArray, useForm, type Control, type UseFormRegister } from "react-hook-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";
import { cedis, day, today, usePersonPay } from "@/lib/hr";

const STATUS = { pending: ["Waiting", "warn"], approved: ["Approved", "ok"], declined: ["Declined", "danger"], withdrawn: ["Withdrawn", "neutral"] } as const;

/**
 * Pay on an employee's record. The person sees their own; anyone else needs vault access or to be
 * the Company MD, and opens it with a reason that is logged.
 */
export function PersonPay({ employeeId, name }: { employeeId: string; name: string }) {
  const [reason, setReason] = useState("");
  const [asking, setAsking] = useState(false);
  const { data, error } = usePersonPay(employeeId, reason);
  const status = error instanceof ApiError ? error.status : 0;
  if (status === 403 || status === 404) return null;
  if (status === 400 && !reason) {
    return (
      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Pay</CardTitle>
          <Button variant="secondary" size="sm" onClick={() => setAsking(true)}>
            <Lock className="h-4 w-4" /> Open pay
          </Button>
        </CardHeader>
        <CardBody>
          <p className="text-sm text-muted">Pay is restricted. Opening it asks for a reason, and the opening is recorded in the access log.</p>
        </CardBody>
        {asking && <AskReason name={name} onClose={() => setAsking(false)} onOpen={(r) => (setReason(r), setAsking(false))} />}
      </Card>
    );
  }
  if (error) return <p className="mt-6 text-sm text-danger">{error.message}</p>;
  if (!data) return null;
  return <PayCard data={data} employeeId={employeeId} name={name} />;
}

function PayCard({ data, employeeId, name }: { data: Data; employeeId: string; name: string }) {
  const [form, setForm] = useState<"record" | "propose" | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const cur = data.current;
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Pay</CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          {data.logged && <Badge title="This opening is recorded in the access log">Logged</Badge>}
          {data.can.record && (
            <Button variant="secondary" size="sm" onClick={() => setForm("record")}>
              <Wallet className="h-4 w-4" /> {cur ? "Record a correction" : "Record starting pay"}
            </Button>
          )}
          {data.can.propose && cur && (
            <Button size="sm" onClick={() => setForm("propose")}>
              <TrendingUp className="h-4 w-4" /> Propose a pay change
            </Button>
          )}
        </div>
      </CardHeader>
      <CardBody>
        {!cur ? (
          <p className="text-sm text-muted">No pay is recorded yet.</p>
        ) : (
          <div className="grid gap-6 sm:grid-cols-2">
            <div>
              <p className="text-sm text-muted">Gross a month, from {day(cur.effectiveFrom)}</p>
              <p className="mt-1 text-3xl font-semibold">{cedis(cur.gross)}</p>
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                {cur.grade && (
                  <>
                    <dt className="text-muted">Grade</dt>
                    <dd className="text-right">{cur.grade}</dd>
                  </>
                )}
                <dt className="text-muted">Basic</dt>
                <dd className="text-right font-mono">{cedis(cur.basic)}</dd>
                {cur.allowances.map((a) => (
                  <Allowance key={a.name} name={a.name} amount={a.amount} />
                ))}
              </dl>
            </div>
            {data.band && (
              <div className="rounded-lg border border-border p-4 text-sm">
                <p className="text-muted">
                  Band for {data.band.grade} · {data.band.entityName}
                </p>
                <BandBar min={data.band.min} mid={data.band.mid} max={data.band.max} basic={cur.basic} />
              </div>
            )}
          </div>
        )}
        {data.history.length > 1 && (
          <>
            <button type="button" className="mt-4 text-sm text-accent hover:underline" onClick={() => setShowHistory(!showHistory)}>
              {showHistory ? "Hide" : "Show"} the pay history ({data.history.length} entries)
            </button>
            {showHistory && <History rows={data.history} />}
          </>
        )}
      </CardBody>
      {data.changes.length > 0 && (
        <ul className="border-t border-border">
          {data.changes.map((c) => (
            <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-3 text-sm last:border-0">
              <div>
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{PAY_KIND_LABEL[c.kind]}</span>
                  <span>
                    {c.before ? `${cedis(c.before.gross)} → ` : ""}
                    {cedis(c.gross)}
                  </span>
                  <Badge tone={STATUS[c.status][1]}>{STATUS[c.status][0]}</Badge>
                  {c.outsideBand && <Badge tone="warn">Outside the band</Badge>}
                </p>
                <p className="mt-1 text-muted">
                  From {day(c.effectiveFrom)} · “{c.reason}” · proposed by {c.requestedBy}
                  {c.payrollMonth && ` · in the ${c.payrollMonth} payroll`}
                </p>
              </div>
              {c.status === "pending" && (
                <Link to="/hr/approvals" className="text-sm text-accent hover:underline">
                  See the approval
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
      {form && <PayForm mode={form} current={cur} employeeId={employeeId} name={name} onClose={() => setForm(null)} />}
    </Card>
  );
}

function Allowance({ name, amount }: { name: string; amount: string }) {
  return (
    <>
      <dt className="text-muted">{name}</dt>
      <dd className="text-right font-mono">{cedis(amount)}</dd>
    </>
  );
}

/** Where basic pay sits in the band: minimum, midpoint, maximum. */
export function BandBar({ min, mid, max, basic }: { min: string; mid: string; max: string; basic?: string }) {
  const lo = Number(min);
  const hi = Number(max);
  const at = (v: number) => `${Math.min(100, Math.max(0, hi > lo ? ((v - lo) / (hi - lo)) * 100 : 50))}%`;
  const outside = basic !== undefined && (Number(basic) < lo || Number(basic) > hi);
  return (
    <div className="mt-3">
      <div className="relative h-2 rounded-full bg-surface-2">
        <span className="absolute top-0 h-2 w-px bg-muted" style={{ left: at(Number(mid)) }} />
        {basic !== undefined && <span className={`absolute -top-1 h-4 w-1.5 -translate-x-1/2 rounded ${outside ? "bg-danger" : "bg-primary"}`} style={{ left: at(Number(basic)) }} title={`Basic ${cedis(basic)}`} />}
      </div>
      <div className="mt-2 flex justify-between text-xs text-muted">
        <span>{cedis(min)}</span>
        <span>mid {cedis(mid)}</span>
        <span>{cedis(max)}</span>
      </div>
      {outside && <p className="mt-2 text-xs text-danger">Basic pay is outside the band.</p>}
    </div>
  );
}

function History({ rows }: { rows: Compensation[] }) {
  return (
    <table className="mt-2 w-full text-sm">
      <thead>
        <tr className="text-left text-xs text-muted">
          <th className="py-1.5 pr-3 font-normal">From</th>
          <th className="py-1.5 pr-3 font-normal">Grade</th>
          <th className="py-1.5 pr-3 text-right font-normal">Gross</th>
          <th className="py-1.5 font-normal">Reason</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} className="border-t border-border">
            <td className="py-1.5 pr-3">{day(r.effectiveFrom)}</td>
            <td className="py-1.5 pr-3">{r.grade}</td>
            <td className="py-1.5 pr-3 text-right font-mono">{cedis(r.gross)}</td>
            <td className="py-1.5 text-muted">
              {r.reason} · {r.recordedBy}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function AskReason({ name, onClose, onOpen }: { name: string; onClose: () => void; onOpen: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Open pay" description={`${name}'s pay is restricted. Say why you are opening it; your name, the time and the reason go in the access log.`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onOpen(reason.trim());
        }}
        className="grid gap-4"
      >
        <Field label="Reason" htmlFor="pay-reason" hint="For example: Checking a pay change before approving it">
          <Input id="pay-reason" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </Field>
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!reason.trim()}>
            Open pay
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

type PayValues = ProposePay;

function PayForm({ mode, current, employeeId, name, onClose }: { mode: "record" | "propose"; current: Compensation | null; employeeId: string; name: string; onClose: () => void }) {
  const proposing = mode === "propose";
  const form = useForm<PayValues>({
    resolver: zodResolver(proposing ? ProposePay : RecordPay.extend({ kind: PayKind.optional() })) as never,
    defaultValues: {
      kind: "increase",
      effectiveFrom: today(),
      grade: current?.grade ?? "",
      basic: current?.basic ?? "",
      allowances: current?.allowances.map((a) => ({ name: a.name, amount: a.amount })) ?? [],
      reason: proposing ? "" : current ? "" : "Starting pay",
    },
  });
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: async (v: PayValues) => {
      if (proposing) await api("POST /api/hr/people/:id/pay-changes", { params: { id: employeeId }, body: v });
      else await api("POST /api/hr/people/:id/pay", { params: { id: employeeId }, body: { effectiveFrom: v.effectiveFrom, grade: v.grade, basic: v.basic, allowances: v.allowances, reason: v.reason } });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr", "pay"] });
      qc.invalidateQueries({ queryKey: ["hr", "approvals"] });
      onClose();
    },
  });
  const e = form.formState.errors;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={proposing ? "Propose a pay change" : current ? "Record a correction" : "Record starting pay"}
      description={proposing ? `${name}. The change goes through the salary change chain: Head of HR and Head of Finance, then the COO and the CEO. It applies only once approved.` : `${name}. This is saved straight away as a new entry; earlier pay stays in the history.`}
    >
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        {proposing && (
          <Field label="Kind of change" htmlFor="p-kind">
            <Select id="p-kind" {...form.register("kind")}>
              {PayKind.options.map((k) => (
                <option key={k} value={k}>
                  {PAY_KIND_LABEL[k]}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Takes effect on" htmlFor="p-from" error={e.effectiveFrom?.message}>
          <Input id="p-from" type="date" {...form.register("effectiveFrom")} />
        </Field>
        <Field label="Grade" htmlFor="p-grade" error={e.grade?.message} hint="Matches a salary band, if set up">
          <Input id="p-grade" {...form.register("grade")} />
        </Field>
        <Field label="Basic a month (GHS)" htmlFor="p-basic" error={e.basic?.message}>
          <Input id="p-basic" inputMode="decimal" {...form.register("basic")} />
        </Field>
        <Allowances control={form.control as never} register={form.register as never} errors={e.allowances as never} />
        <div className="sm:col-span-2">
          <Field label="Reason" htmlFor="p-reason" error={e.reason?.message}>
            <Input id="p-reason" {...form.register("reason")} />
          </Field>
        </div>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {proposing ? "Send for approval" : "Save"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Allowances a month, as name and amount pairs, in any form with an `allowances` list. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function Allowances({ control, register, errors }: { control: Control<any>; register: UseFormRegister<any>; errors?: { name?: { message?: string }; amount?: { message?: string } }[] }) {
  const { fields, append, remove } = useFieldArray({ control, name: "allowances" });
  return (
    <div className="sm:col-span-2">
      <p className="mb-2 text-sm font-medium">Allowances a month</p>
      {fields.length === 0 && <p className="mb-2 text-sm text-muted">None.</p>}
      <div className="grid gap-2">
        {fields.map((f, i) => (
          <div key={f.id} className="flex items-start gap-2">
            <div className="flex-1">
              <Input aria-label="Allowance" placeholder="Transport" {...register(`allowances.${i}.name`)} />
              {errors?.[i]?.name && <p className="mt-1 text-xs text-danger">{errors[i].name?.message}</p>}
            </div>
            <div className="w-36">
              <Input aria-label="Amount" inputMode="decimal" placeholder="500.00" {...register(`allowances.${i}.amount`)} />
              {errors?.[i]?.amount && <p className="mt-1 text-xs text-danger">{errors[i].amount?.message}</p>}
            </div>
            <Button variant="ghost" size="icon" aria-label="Remove the allowance" onClick={() => remove(i)}>
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        ))}
      </div>
      <Button variant="secondary" size="sm" className="mt-2" onClick={() => append({ name: "", amount: "" })}>
        <Plus className="h-4 w-4" /> Add an allowance
      </Button>
    </div>
  );
}

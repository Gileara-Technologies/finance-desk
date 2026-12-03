import { BandInput, type PayrollPreview, type PaySettings, type SalaryBand } from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Download, FileCheck2, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cedis, day, downloadText, usePaySettings, usePayroll } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/pay")({ component: PayPage });

const thisMonth = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 7);
};

/** Salary bands and the PAYE table for HR; payroll worked out from HR for people with vault access. */
function PayPage() {
  const { data, error, isLoading } = usePaySettings();
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold">Pay and payroll</h1>
      <p className="mt-1 text-sm text-muted">Salary bands by grade, the PAYE table in use, and the monthly payroll worked out from HR records for Finance to import.</p>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          {data.vault && <Payroll companies={data.companies} />}
          <Bands data={data} />
          <Paye paye={data.paye} />
        </>
      )}
    </div>
  );
}

function Payroll({ companies }: { companies: PaySettings["companies"] }) {
  const [entity, setEntity] = useState("");
  const [month, setMonth] = useState(thisMonth());
  const [open, setOpen] = useState(false);
  const { data, error, isFetching } = usePayroll(open ? entity : "", month);
  const qc = useQueryClient();
  const prepare = useMutation({
    mutationFn: () => api("POST /api/hr/payroll", { body: { entityId: entity, month } }),
    onSuccess: (p) => qc.setQueryData(["hr", "pay", "payroll", entity, month], p),
  });
  const shown: PayrollPreview | undefined = prepare.data?.month === month && prepare.data.entityId === entity ? prepare.data : data;
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Payroll from HR</CardTitle>
        <Badge title="Every look at the payroll is recorded in the access log">Logged</Badge>
      </CardHeader>
      <CardBody>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setOpen(true);
          }}
        >
          <Field label="Company" htmlFor="pr-entity">
            <Select id="pr-entity" value={entity} onChange={(e) => (setEntity(e.target.value), setOpen(false))}>
              <option value="">Choose…</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Month" htmlFor="pr-month">
            <Input id="pr-month" type="month" value={month} onChange={(e) => (setMonth(e.target.value), setOpen(false))} />
          </Field>
          <Button type="submit" disabled={!entity || !month || isFetching}>
            {isFetching ? "Working it out…" : "Work it out"}
          </Button>
        </form>
        <p className="mt-2 text-xs text-muted">Uses each person's job and pay in effect at the end of the month, pro rata for joiners, leavers and unpaid leave. SSNIT is 5.5% and 13% of basic; PAYE is on gross less the employee's SSNIT.</p>
        {error && <p className="mt-4 text-sm text-danger">{error.message}</p>}
      </CardBody>
      {shown && <PayrollTable p={shown} busy={prepare.isPending} error={prepare.error?.message} onPrepare={() => confirm(`Record the ${shown.month} payroll for ${shown.entityName} as prepared for Finance? Approved pay changes in it are marked as paid from this month.`) && prepare.mutate()} />}
    </Card>
  );
}

function PayrollTable({ p, busy, error, onPrepare }: { p: PayrollPreview; busy: boolean; error?: string; onPrepare: () => void }) {
  const download = () => {
    void downloadText(p.csv, `payroll-${p.entityId}-${p.month}.csv`);
  };
  return (
    <div className="border-t border-border">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="text-sm">
          <p className="font-medium">
            {p.entityName}, {p.month}: {p.totals.employees} {p.totals.employees === 1 ? "person" : "people"}, net {cedis(p.totals.net)}
          </p>
          <p className="text-muted">{p.prepared ? `Prepared for Finance by ${p.prepared.by} on ${day(p.prepared.at)}` : "Not yet prepared for Finance"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={download} disabled={!p.lines.length}>
            <Download className="h-4 w-4" /> Download the file for Finance
          </Button>
          <Button size="sm" onClick={onPrepare} disabled={busy || !p.lines.length}>
            <FileCheck2 className="h-4 w-4" /> {p.prepared ? "Prepare again" : "Record as prepared"}
          </Button>
        </div>
      </div>
      {error && <p className="px-5 pb-3 text-sm text-danger">{error}</p>}
      {p.warnings.length > 0 && (
        <ul className="mx-5 mb-4 grid gap-1 rounded-lg border border-warn/40 bg-warn/5 p-3 text-sm">
          {p.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-sm">
          <thead>
            <tr className="border-y border-border text-left text-xs text-muted">
              <th className="px-5 py-2 font-normal">Employee</th>
              <th className="px-2 py-2 text-right font-normal">Days</th>
              <th className="px-2 py-2 text-right font-normal">Basic</th>
              <th className="px-2 py-2 text-right font-normal">Allowances</th>
              <th className="px-2 py-2 text-right font-normal">Gross</th>
              <th className="px-2 py-2 text-right font-normal">SSNIT 5.5%</th>
              <th className="px-2 py-2 text-right font-normal">SSNIT 13%</th>
              <th className="px-2 py-2 text-right font-normal">PAYE</th>
              <th className="px-5 py-2 text-right font-normal">Net</th>
            </tr>
          </thead>
          <tbody>
            {p.lines.map((l) => (
              <tr key={l.employeeId} className="border-b border-border align-top">
                <td className="px-5 py-2">
                  <Link to="/hr/people/$id" params={{ id: l.employeeId }} className="font-medium hover:underline">
                    {l.employee}
                  </Link>
                  <span className="block text-xs text-muted">
                    {l.staffId}
                    {l.notes.length > 0 && ` · ${l.notes.join("; ")}`}
                  </span>
                </td>
                <td className="px-2 py-2 text-right">{l.paidDays === l.workingDays ? l.workingDays : `${l.paidDays}/${l.workingDays}`}</td>
                {[l.basic, l.allowances, l.gross, l.ssnitEmployee, l.ssnitEmployer, l.paye].map((v, i) => (
                  <td key={i} className="px-2 py-2 text-right font-mono">
                    {Number(v).toLocaleString("en-GB", { minimumFractionDigits: 2 })}
                  </td>
                ))}
                <td className="px-5 py-2 text-right font-mono font-medium">{Number(l.net).toLocaleString("en-GB", { minimumFractionDigits: 2 })}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="text-sm font-medium">
              <td className="px-5 py-2">Totals</td>
              <td />
              <td />
              <td />
              {[p.totals.gross, p.totals.ssnitEmployee, p.totals.ssnitEmployer, p.totals.paye].map((v, i) => (
                <td key={i} className="px-2 py-2 text-right font-mono">
                  {Number(v).toLocaleString("en-GB", { minimumFractionDigits: 2 })}
                </td>
              ))}
              <td className="px-5 py-2 text-right font-mono">{Number(p.totals.net).toLocaleString("en-GB", { minimumFractionDigits: 2 })}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {!p.lines.length && <p className="px-5 py-4 text-sm text-muted">Nobody in this company has pay recorded for this month.</p>}
    </div>
  );
}

function Bands({ data }: { data: PaySettings }) {
  const [editing, setEditing] = useState<SalaryBand | "new" | null>(null);
  const qc = useQueryClient();
  const remove = useMutation({ mutationFn: (id: string) => api("POST /api/hr/pay/bands/:id/remove", { params: { id } }), onSuccess: () => qc.invalidateQueries({ queryKey: ["hr", "pay"] }) });
  const canAdd = data.groupAdmin || data.adminUnits.length > 0;
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Salary bands</CardTitle>
        {canAdd && (
          <Button variant="secondary" size="sm" onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" /> Add a band
          </Button>
        )}
      </CardHeader>
      {remove.error && <p className="px-5 pb-2 text-sm text-danger">{remove.error.message}</p>}
      {data.bands.length === 0 ? (
        <CardBody>
          <p className="text-sm text-muted">No bands yet. A pay change outside its grade's band is marked for the people approving it.</p>
        </CardBody>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-y border-border text-left text-xs text-muted">
              <th className="px-5 py-2 font-normal">Grade</th>
              <th className="px-2 py-2 font-normal">For</th>
              <th className="px-2 py-2 text-right font-normal">Minimum</th>
              <th className="px-2 py-2 text-right font-normal">Midpoint</th>
              <th className="px-2 py-2 text-right font-normal">Maximum</th>
              <th className="px-5 py-2" />
            </tr>
          </thead>
          <tbody>
            {data.bands.map((b) => (
              <tr key={b.id} className="border-b border-border last:border-0">
                <td className="px-5 py-2 font-medium">{b.grade}</td>
                <td className="px-2 py-2 text-muted">{b.entityName}</td>
                <td className="px-2 py-2 text-right font-mono">{cedis(b.min)}</td>
                <td className="px-2 py-2 text-right font-mono">{cedis(b.mid)}</td>
                <td className="px-2 py-2 text-right font-mono">{cedis(b.max)}</td>
                <td className="px-5 py-2 text-right">
                  {b.can.edit && (
                    <>
                      <Button variant="ghost" size="icon" aria-label={`Change band ${b.grade}`} onClick={() => setEditing(b)}>
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" aria-label={`Remove band ${b.grade}`} onClick={() => confirm(`Remove the ${b.grade} band?`) && remove.mutate(b.id)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && <BandDialog band={editing === "new" ? null : editing} data={data} onClose={() => setEditing(null)} />}
    </Card>
  );
}

function BandDialog({ band, data, onClose }: { band: SalaryBand | null; data: PaySettings; onClose: () => void }) {
  const form = useForm({
    resolver: zodResolver(BandInput),
    defaultValues: { entityId: band ? (band.entityId ?? "") : data.groupAdmin ? "" : (data.adminUnits[0]?.id ?? ""), grade: band?.grade ?? "", min: band?.min ?? "", mid: band?.mid ?? "", max: band?.max ?? "" },
  });
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (body: BandInput) => (band ? api("PUT /api/hr/pay/bands/:id", { params: { id: band.id }, body }) : api("POST /api/hr/pay/bands", { body })),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr", "pay"] });
      onClose();
    },
  });
  const e = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={band ? `Change band ${band.grade}` : "Add a salary band"} description="Basic pay a month, in cedis. A company's own band wins over a group band for the same grade.">
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        <Field label="For" htmlFor="b-entity">
          <Select id="b-entity" {...form.register("entityId")}>
            {data.groupAdmin && <option value="">Whole group</option>}
            {data.adminUnits.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Grade" htmlFor="b-grade" error={e.grade?.message}>
          <Input id="b-grade" {...form.register("grade")} />
        </Field>
        <Field label="Minimum" htmlFor="b-min" error={e.min?.message}>
          <Input id="b-min" inputMode="decimal" {...form.register("min")} />
        </Field>
        <Field label="Midpoint" htmlFor="b-mid" error={e.mid?.message}>
          <Input id="b-mid" inputMode="decimal" {...form.register("mid")} />
        </Field>
        <Field label="Maximum" htmlFor="b-max" error={e.max?.message}>
          <Input id="b-max" inputMode="decimal" {...form.register("max")} />
        </Field>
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

function Paye({ paye }: { paye: PaySettings["paye"] }) {
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>PAYE table</CardTitle>
        <span className="text-sm text-muted">From {day(paye.effectiveFrom)}</span>
      </CardHeader>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-y border-border text-left text-xs text-muted">
            <th className="px-5 py-2 font-normal">Monthly taxable pay</th>
            <th className="px-5 py-2 text-right font-normal">Rate</th>
          </tr>
        </thead>
        <tbody>
          {paye.bands.map((b) => (
            <tr key={b.from} className="border-b border-border last:border-0">
              <td className="px-5 py-2">{b.to ? `${cedis(b.from)} to ${cedis(b.to)}` : `Over ${cedis(b.from)}`}</td>
              <td className="px-5 py-2 text-right">{b.rate}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      {paye.note && <p className="px-5 py-3 text-xs text-muted">{paye.note}</p>}
    </Card>
  );
}

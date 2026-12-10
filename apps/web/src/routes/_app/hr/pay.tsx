import { BandInput, type PaySettings, type SalaryBand } from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cedis, usePaySettings } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/pay")({ component: PayPage });

/** Salary bands for HR. Payroll, the PAYE table and payslips come later (docs/HR-0.17-PLAN.md): the
 * group pays plain compensation for now, kept on each person's record. */
function PayPage() {
  const { data, error, isLoading } = usePaySettings();
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold">Pay</h1>
      <p className="mt-1 text-sm text-muted">Salary bands by grade. Each person's pay and approved pay changes are on their record.</p>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          <Bands data={data} />
        </>
      )}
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
        <div className="overflow-x-auto">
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
        </div>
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

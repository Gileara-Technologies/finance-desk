import { SetCosting, type CostArrangement, type PersonCosting as Data } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { day, today } from "@/lib/hr";

/**
 * Which cost centres a person's time is charged to. One cost centre at 100%, or a split across several
 * that totals 100%. A cost centre of another company is a loan.
 */
export function PersonCosting({ employeeId, name }: { employeeId: string; name: string }) {
  const [editing, setEditing] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const { data, error } = useQuery({ queryKey: ["costing", employeeId], queryFn: () => api("GET /api/hr/people/:id/costing", { params: { id: employeeId } }) });
  if (error) return null;
  if (!data) return null;
  const cur = data.current;
  const past = data.history.filter((a) => a !== cur);
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Cost centres</CardTitle>
        {data.can.edit && (
          <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
            {cur ? "Change the split" : "Set cost centres"}
          </Button>
        )}
      </CardHeader>
      <CardBody>
        {cur ? (
          <div className="space-y-3">
            <Shares arrangement={cur} />
            <p className="text-xs text-muted">
              From {day(cur.effectiveFrom)}
              {cur.note ? ` · ${cur.note}` : ""}
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted">{data.can.edit ? "No cost centre set yet. Their time is not charged anywhere." : "No cost centre set yet."}</p>
        )}
        {past.length > 0 && (
          <div className="mt-4 border-t border-border pt-3">
            <button type="button" className="text-xs text-accent hover:underline" aria-expanded={showHistory} onClick={() => setShowHistory((v) => !v)}>
              {showHistory ? "Hide earlier arrangements" : `Show ${past.length} earlier ${past.length === 1 ? "arrangement" : "arrangements"}`}
            </button>
            {showHistory && (
              <ol className="mt-3 space-y-3">
                {past.map((a) => (
                  <li key={`${a.effectiveFrom}-${a.recordedAt}`} className="text-sm">
                    <p className="text-xs text-muted">From {day(a.effectiveFrom)}{a.note ? ` · ${a.note}` : ""} · recorded by {a.recordedBy}</p>
                    <Shares arrangement={a} />
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
      </CardBody>
      {editing && <EditSplit data={data} employeeId={employeeId} name={name} onClose={() => setEditing(false)} />}
    </Card>
  );
}

function Shares({ arrangement }: { arrangement: CostArrangement }) {
  return (
    <ul className="divide-y divide-border">
      {arrangement.shares.map((s) => (
        <li key={s.projectId} className="flex items-center justify-between gap-3 py-1.5 text-sm">
          <span className="min-w-0">
            <span className="font-medium">{s.code}</span> <span className="text-muted">{s.name}</span>
            <span className="block text-xs text-muted">{s.entityName}</span>
          </span>
          <span className="flex shrink-0 items-center gap-2">
            {s.loan && <Badge>Loan</Badge>}
            <span className="tabular-nums font-semibold">{s.percent}%</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function EditSplit({ data, employeeId, name, onClose }: { data: Data; employeeId: string; name: string; onClose: () => void }) {
  const qc = useQueryClient();
  const start = data.current?.shares.map((s) => ({ projectId: s.projectId, percent: String(s.percent) })) ?? [{ projectId: "", percent: "100" }];
  const [rows, setRows] = useState(start);
  const [effectiveFrom, setEffectiveFrom] = useState(today());
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");
  const total = rows.reduce((n, r) => n + (Number(r.percent) || 0), 0);
  const save = useMutation({
    mutationFn: (body: SetCosting) => api("PUT /api/hr/people/:id/costing", { params: { id: employeeId }, body }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["costing", employeeId] });
      onClose();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = SetCosting.safeParse({ effectiveFrom, note, splits: rows.map((r) => ({ projectId: r.projectId, percent: Number(r.percent) })) });
    if (!parsed.success) return setProblem(parsed.error.issues[0]?.message ?? "Check the split");
    setProblem("");
    save.mutate(parsed.data);
  };
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows((all) => all.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const usedElsewhere = (i: number) => new Set(rows.filter((_, j) => j !== i).map((r) => r.projectId));
  return (
    <Dialog open onOpenChange={(v) => !v && !save.isPending && onClose()} title={`Cost centres for ${name}`} description="Charge their time to one cost centre, or split it. To lend them to another company, include a cost centre of that company. The shares must total 100%.">
      <form onSubmit={submit} className="grid gap-4">
        <div className="space-y-2">
          {rows.map((r, i) => (
            <div key={i} className="grid grid-cols-[1fr_5.5rem_auto] items-end gap-2">
              <Field label={i === 0 ? "Cost centre" : ""} htmlFor={`cc-${i}`}>
                <Select id={`cc-${i}`} value={r.projectId} onChange={(e) => set(i, { projectId: e.target.value })} aria-label={`Cost centre ${i + 1}`}>
                  <option value="">Choose…</option>
                  {data.choices
                    .filter((c) => !usedElsewhere(i).has(c.projectId))
                    .map((c) => (
                      <option key={c.projectId} value={c.projectId}>
                        {c.code} · {c.name} · {c.entityName}
                        {c.loan ? " (loan)" : ""}
                      </option>
                    ))}
                </Select>
              </Field>
              <Field label={i === 0 ? "Share %" : ""} htmlFor={`pc-${i}`}>
                <Input id={`pc-${i}`} type="number" min={1} max={100} step={1} value={r.percent} onChange={(e) => set(i, { percent: e.target.value })} aria-label={`Share of cost centre ${i + 1}`} />
              </Field>
              <Button type="button" variant="ghost" size="sm" aria-label={`Remove cost centre ${i + 1}`} disabled={rows.length === 1} onClick={() => setRows((all) => all.filter((_, j) => j !== i))}>
                <Trash2 className="h-4 w-4" aria-hidden />
              </Button>
            </div>
          ))}
          <div className="flex items-center justify-between gap-3">
            <Button type="button" variant="ghost" size="sm" disabled={rows.length >= 6} onClick={() => setRows((all) => [...all, { projectId: "", percent: "" }])}>
              <Plus className="h-4 w-4" aria-hidden /> Add a cost centre
            </Button>
            <span className={`text-sm tabular-nums ${total === 100 ? "text-muted" : "font-semibold text-danger"}`} role="status">
              Total {total}%{total === 100 ? "" : total > 100 ? `, ${total - 100}% over` : `, ${100 - total}% left`}
            </span>
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Takes effect on" htmlFor="cc-from">
            <Input id="cc-from" type="date" required value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
          </Field>
          <Field label="Note (optional)" htmlFor="cc-note" hint="For example: On loan to Fortitier until March">
            <Input id="cc-note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
        {(problem || save.error) && <p className="text-sm text-danger">{problem || (save.error as Error).message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending || total !== 100}>
            {save.isPending ? "Saving…" : "Save the split"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

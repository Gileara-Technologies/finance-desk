import { BUDGET_MOVE_LABEL, BudgetMoveInput, type BudgetLine, type BudgetMoveKind } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { EmptyState, FlatSection } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cedis, day } from "@/lib/hr";
import { toast } from "@/lib/toast";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const WHAT: Record<BudgetMoveKind, { needs: ("from" | "to")[]; help: string }> = {
  top_up: { needs: ["to"], help: "Add money to a line." },
  reallocate: { needs: ["from", "to"], help: "Move money from one line to another of the same kind." },
  cut: { needs: ["from"], help: "Take money off a line. It cannot go below what is committed or spent." },
  carry_over: { needs: ["from", "to"], help: "Bring in what a line left unspent last year." },
};

/** Changes made to a budget after it was set, with the reason for each. Finance can top up, move, cut and carry over. */
export function BudgetChanges({ unitId, year, lines, canEdit }: { unitId: string; year: number; lines: BudgetLine[]; canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const { data, error, isLoading } = useQuery({
    queryKey: ["budget-moves", unitId, year],
    queryFn: () => api("GET /api/budget/moves", { query: { year: String(year) }, unit: unitId }),
  });
  return (
    <FlatSection
      title={`Changes during ${year}`}
      badge={<Badge tone="neutral">{data?.moves.length ?? 0}</Badge>}
      action={
        canEdit && lines.length > 0 ? (
          <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
            <Plus className="h-3.5 w-3.5" aria-hidden /> Adjust the budget
          </Button>
        ) : undefined
      }
    >
      {error && <p className="px-5 py-3 text-sm text-danger md:px-6">{(error as Error).message}</p>}
      {isLoading && <p className="px-5 py-6 text-sm text-muted md:px-6">Loading…</p>}
      {data && data.moves.length === 0 && <EmptyState compact title="No changes yet" description="Top-ups, reallocations, cuts and carry-overs appear here with the reason for each." />}
      {data && data.moves.length > 0 && (
        <ul className="divide-y divide-border px-5 md:px-6">
          {data.moves.map((m) => (
            <li key={m.id} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1 py-3 text-sm">
              <div className="min-w-0">
                <p className="font-medium">
                  {BUDGET_MOVE_LABEL[m.kind]}
                  <span className="ml-2 font-normal text-muted">
                    {m.fromLine && m.toLine ? `${m.fromLine} to ${m.toLine}` : m.fromLine || m.toLine}
                    {m.kind === "carry_over" ? ` (from ${year - 1})` : ""}
                  </span>
                </p>
                <p className="text-muted">{m.reason}</p>
                <p className="text-xs text-muted">
                  {m.recordedBy} · {day(m.recordedAt.slice(0, 10))} · counts from {MONTHS[m.month - 1]}
                </p>
              </div>
              <span className={`shrink-0 tabular-nums font-semibold ${m.kind === "cut" ? "text-danger" : ""}`}>
                {m.kind === "cut" ? "−" : ""}
                {cedis(m.amount)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {open && data && <AdjustDialog unitId={unitId} year={year} lines={lines} carryable={data.carryable} onClose={() => setOpen(false)} />}
    </FlatSection>
  );
}

function AdjustDialog({ unitId, year, lines, carryable, onClose }: { unitId: string; year: number; lines: BudgetLine[]; carryable: { line: string; left: string }[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [kind, setKind] = useState<BudgetMoveKind>("top_up");
  const [fromLine, setFrom] = useState("");
  const [toLine, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [month, setMonth] = useState(new Date().getFullYear() === year ? new Date().getMonth() + 1 : 1);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState("");
  const needs = WHAT[kind].needs;
  const save = useMutation({
    mutationFn: (body: BudgetMoveInput) => api("POST /api/budget/moves", { body, unit: unitId }),
    onSuccess: async () => {
      toast(`${BUDGET_MOVE_LABEL[kind]} recorded.`);
      await Promise.all([qc.invalidateQueries({ queryKey: ["budget", unitId, year] }), qc.invalidateQueries({ queryKey: ["budget-moves", unitId, year] })]);
      onClose();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = BudgetMoveInput.safeParse({ year, kind, fromLine: needs.includes("from") ? fromLine : "", toLine: needs.includes("to") ? toLine : "", amount, month, reason });
    if (!parsed.success) return setProblem(parsed.error.issues[0]?.message ?? "Check the form");
    if (needs.includes("from") && !fromLine) return setProblem(kind === "carry_over" ? "Choose last year's line" : "Choose the line to take from");
    if (needs.includes("to") && !toLine) return setProblem("Choose the line to add to");
    setProblem("");
    save.mutate(parsed.data);
  };
  const fromOptions = kind === "carry_over" ? carryable.map((c) => ({ name: c.line, hint: ` (${cedis(c.left)} left from ${year - 1})` })) : lines.map((l) => ({ name: l.name, hint: "" }));
  const toOptions = kind === "carry_over" ? lines.filter((l) => l.kind === "spend") : lines;
  return (
    <Dialog open onOpenChange={(v) => !v && !save.isPending && onClose()} title="Adjust the budget" description={`${WHAT[kind].help} The lines change at once, and the change and its reason are kept below.`}>
      <form onSubmit={submit} className="grid gap-4">
        <Field label="What are you doing?" htmlFor="bm-kind">
          <Select id="bm-kind" value={kind} onChange={(e) => { setKind(e.target.value as BudgetMoveKind); setFrom(""); setTo(""); }}>
            {(Object.keys(BUDGET_MOVE_LABEL) as BudgetMoveKind[]).map((k) => (
              <option key={k} value={k}>
                {BUDGET_MOVE_LABEL[k]}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          {needs.includes("from") && (
            <Field label={kind === "carry_over" ? `Last year's line (${year - 1})` : "Take from"} htmlFor="bm-from" hint={kind === "carry_over" && !carryable.length ? `Nothing was left unspent in ${year - 1}.` : undefined}>
              <Select id="bm-from" value={fromLine} onChange={(e) => setFrom(e.target.value)}>
                <option value="">Choose…</option>
                {fromOptions.map((o) => (
                  <option key={o.name} value={o.name}>
                    {o.name}
                    {o.hint}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {needs.includes("to") && (
            <Field label={kind === "carry_over" ? `Line in ${year}` : "Add to"} htmlFor="bm-to">
              <Select id="bm-to" value={toLine} onChange={(e) => setTo(e.target.value)}>
                <option value="">Choose…</option>
                {toOptions.filter((l) => l.name !== fromLine || kind === "carry_over").map((l) => (
                  <option key={l.name} value={l.name}>
                    {l.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Amount (GHS)" htmlFor="bm-amount">
            <Input id="bm-amount" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field label="Counts from" htmlFor="bm-month" hint="The month the line starts to count the change">
            <Select id="bm-month" value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {MONTHS.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Why" htmlFor="bm-reason" hint="Kept with the change, for whoever reads the budget later">
          <Input id="bm-reason" required minLength={5} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {(problem || save.error) && <p className="text-sm text-danger">{problem || (save.error as Error).message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? "Saving…" : `Record the ${BUDGET_MOVE_LABEL[kind].toLowerCase()}`}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

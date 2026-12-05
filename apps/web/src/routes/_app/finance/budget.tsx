import type { BudgetControl, BudgetLine, BudgetLineKind, BudgetProject, SaveBudgetLineInput } from "@finance-desk/contracts";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Download, Plus } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { atLeast } from "@/lib/access";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { exportCsv, type Cell } from "@/lib/export";
import { cedis } from "@/lib/hr";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/finance/budget")({ component: BudgetPage });

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const CATEGORY_LABEL: Record<string, string> = {
  department: "Department",
  component: "Service component",
  project: "Project",
};

const n = (v: string | number | undefined) => Number(v || 0);
const fmt = (v: string | number | undefined) => Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Annual budget phased by month, with register actuals and cost centres / projects. */
function BudgetPage() {
  const unit = useCurrentUnit();
  const qc = useQueryClient();
  const now = new Date().getFullYear();
  const [year, setYear] = useState(now);
  const canEdit = atLeast(unit, "finance");

  // Budget query
  const {
    data: budget,
    isLoading: budgetLoading,
    error: budgetError,
  } = useQuery({
    queryKey: ["budget", unit?.id, year],
    queryFn: () => api("GET /api/budget", { query: { year: String(year) }, unit: unit!.id }),
    enabled: Boolean(unit),
    placeholderData: keepPreviousData,
  });

  // Cost centres & projects query
  const {
    data: projectsData,
    isLoading: projectsLoading,
    error: projectsError,
  } = useQuery({
    queryKey: ["projects", unit?.id],
    queryFn: () => api("GET /api/projects", { unit: unit!.id }),
    enabled: Boolean(unit),
  });

  const lines = budget?.lines ?? [];
  const spendLines = useMemo(() => lines.filter((l) => l.kind === "spend"), [lines]);
  const usedSpend = useMemo(() => spendLines.reduce((s, l) => s + n(l.committed) + n(l.spent), 0), [spendLines]);
  const overLinesCount = useMemo(() => spendLines.filter((l) => n(l.leftToDate) < 0).length, [spendLines]);

  // Save budget lines / control
  const saveBudget = useMutation({
    mutationFn: ({ nextLines, control }: { nextLines: SaveBudgetLineInput[]; control: BudgetControl; message: string }) =>
      api("PUT /api/budget", { body: { year, control, lines: nextLines }, unit: unit!.id }),
    onSuccess: (_res, vars) => {
      toast(vars.message);
      void qc.invalidateQueries({ queryKey: ["budget", unit?.id, year] });
    },
    onError: (e) => toast((e as Error).message, "warn"),
  });

  const toInput = (l: BudgetLine): SaveBudgetLineInput => ({ name: l.name, kind: l.kind, amount: l.amount, months: l.months });

  const handleControlChange = (nextControl: BudgetControl) => {
    if (!lines.length) {
      toast("A budget needs at least one line before changing the control.", "warn");
      return;
    }
    saveBudget.mutate({
      nextLines: lines.map(toInput),
      control: nextControl,
      message: nextControl === "block" ? "Requests that would go over a line's budget to date are now stopped." : "Requests that would go over are now flagged, not stopped.",
    });
  };

  const handleRemoveLine = (index: number) => {
    if (lines.length <= 1) {
      toast("A budget needs at least one line. Add the new line first, then remove this one.", "warn");
      return;
    }
    const target = lines[index]!;
    const remaining = lines.filter((_, i) => i !== index).map(toInput);
    saveBudget.mutate({
      nextLines: remaining,
      control: budget?.control ?? "warn",
      message: `${target.name} removed.`,
    });
  };

  // Line dialog state
  const [lineDialog, setLineDialog] = useState<{ open: boolean; index: number }>({ open: false, index: -1 });
  const openAddLine = () => setLineDialog({ open: true, index: -1 });
  const openEditLine = (index: number) => setLineDialog({ open: true, index });

  // Seed standard cost centres
  const seedStandard = useMutation({
    mutationFn: () => api("POST /api/projects/standard", { unit: unit!.id }),
    onSuccess: (done) => {
      toast(
        done.made
          ? `Added ${done.made} cost centres: Finance, HR, Legal and administration, Procurement, IT, and one per service component.`
          : "The standard cost centres are already there.",
      );
      void qc.invalidateQueries({ queryKey: ["projects", unit?.id] });
    },
    onError: (e) => toast((e as Error).message, "warn"),
  });

  // Project / cost centre dialog state
  const [projectDialog, setProjectDialog] = useState<{ open: boolean; project: BudgetProject | null }>({ open: false, project: null });
  const openAddProject = () => setProjectDialog({ open: true, project: null });
  const openEditProject = (project: BudgetProject) => setProjectDialog({ open: true, project });

  // Order cost centres: departments & service components first, each followed by its projects; loose projects last.
  const orderedProjects = useMemo(() => {
    const all = projectsData?.projects ?? [];
    const tops = all.filter((p) => p.category !== "project" || !p.parentId);
    const out: { project: BudgetProject; depth: number }[] = [];
    for (const t of tops.filter((p) => p.category !== "project")) {
      out.push({ project: t, depth: 0 });
      for (const c of all.filter((p) => p.parentId === t.id)) out.push({ project: c, depth: 1 });
    }
    for (const t of tops.filter((p) => p.category === "project")) out.push({ project: t, depth: 0 });
    return out;
  }, [projectsData?.projects]);

  const handleExport = async () => {
    if (!budget) return;
    const headers = [
      "Line",
      "Kind",
      "Year (GHS)",
      ...MONTHS.map((m) => `${m} (GHS)`),
      "To date (GHS)",
      "Requested (GHS)",
      "Committed (GHS)",
      "Spent (GHS)",
      "Left for the year (GHS)",
    ];
    const rows: Cell[][] = budget.lines.map((l) => [
      l.name,
      l.kind === "income" ? "Income" : "Spend",
      n(l.amount),
      ...l.months.map(n),
      n(l.toDate),
      n(l.requested),
      n(l.committed),
      n(l.spent),
      n(l.left),
    ]);
    try {
      toast(await exportCsv(`Budget-for-${budget.year}`, headers, rows, { unit }));
    } catch (e) {
      toast((e as Error).message, "warn");
    }
  };

  if (!unit) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <h1 className="text-2xl font-semibold">No unit selected</h1>
        <p className="mt-2 text-sm text-muted">Choose a unit to view its budget.</p>
      </div>
    );
  }

  const years = Array.from({ length: 5 }, (_, i) => now + 1 - i);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Budget · {budget?.unitName ?? unit.name}</p>
          <h1 className="text-2xl font-semibold">Budget</h1>
          {budget?.assumption && <p className="mt-1 max-w-3xl text-sm text-muted">{budget.assumption}</p>}
        </div>
        <div className="cx-actions">
          {budget && (
            <Button variant="secondary" size="sm" onClick={() => void handleExport()}>
              <Download className="h-4 w-4" aria-hidden /> Export CSV
            </Button>
          )}
        </div>
      </div>

      {budgetError && <p className="mt-6 text-sm text-danger">{(budgetError as Error).message}</p>}
      {budgetLoading && !budget && <p className="mt-6 text-sm text-muted">Loading…</p>}

      {budget && (
        <section aria-label="Budget summary" className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Kpi label="Income budget" value={cedis(budget.budget.income)} detail={`Invoiced so far ${cedis(budget.actual.income)}`} />
          <Kpi label="Spend budget" value={cedis(budget.budget.spend)} detail={`Committed and spent ${cedis(usedSpend)}`} />
          <Kpi
            label="Spend left for the year"
            value={cedis(n(budget.budget.spend) - usedSpend)}
            detail={overLinesCount ? `${overLinesCount} line(s) over budget to date` : "No line is over budget to date"}
            tone={overLinesCount > 0 ? "warn" : undefined}
          />
          <Kpi label="Spend not on a line" value={cedis(budget.unlinkedSpend)} detail="Requests that name no budget line" />
        </section>
      )}

      {/* Annual budget lines */}
      <Card className="mt-6">
        <CardHeader className="flex-wrap gap-3">
          <div className="cx-fields flex flex-wrap items-end gap-3">
            <div className="cx-field">
              <label htmlFor="budget-year" className="mb-1 block text-xs font-medium text-muted">
                Year
              </label>
              <Select id="budget-year" value={year} onChange={(e) => setYear(Number(e.target.value))} className="h-9 w-28">
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </Select>
            </div>
            <div className="cx-field cx-wide">
              <label htmlFor="budget-control" className="mb-1 block text-xs font-medium text-muted">
                When a request would go over
              </label>
              <Select
                id="budget-control"
                value={budget?.control ?? "warn"}
                disabled={!canEdit || saveBudget.isPending}
                onChange={(e) => handleControlChange(e.target.value as BudgetControl)}
                className="h-9 w-60"
              >
                <option value="warn">Warn, but let it through</option>
                <option value="block">Stop it</option>
              </Select>
            </div>
          </div>
          {canEdit && (
            <Button size="sm" className="max-sm:h-10 max-sm:w-full" onClick={openAddLine}>
              <Plus className="h-4 w-4" aria-hidden /> Add line
            </Button>
          )}
        </CardHeader>
        <CardBody>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted">
                  <th className="py-2 pr-3 font-medium">Line</th>
                  <th className="py-2 pr-3 text-right font-medium">Year</th>
                  <th className="py-2 pr-3 text-right font-medium">To date</th>
                  <th className="py-2 pr-3 text-right font-medium">Requested</th>
                  <th className="py-2 pr-3 text-right font-medium">Committed</th>
                  <th className="py-2 pr-3 text-right font-medium">Spent</th>
                  <th className="py-2 pr-3 text-right font-medium">Left to date</th>
                  {canEdit && <th className="py-2 text-right font-medium" />}
                </tr>
              </thead>
              <tbody>
                {lines.map((line, index) => {
                  const isSpend = line.kind === "spend";
                  const over = isSpend && n(line.leftToDate) < 0;
                  return (
                    <tr key={line.name} className="border-b border-border last:border-0">
                      <td className="py-2.5 pr-3">
                        <span className="font-medium">{line.name}</span>{" "}
                        <Badge tone={line.kind === "income" ? "ok" : "neutral"} className="ml-1">
                          {line.kind === "income" ? "Income" : "Spend"}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{fmt(line.amount)}</td>
                      <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{fmt(line.toDate)}</td>
                      <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{isSpend ? fmt(line.requested) : ""}</td>
                      <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{isSpend ? fmt(line.committed) : ""}</td>
                      <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{isSpend ? fmt(line.spent) : ""}</td>
                      <td className={cn("whitespace-nowrap py-2.5 pr-3 text-right tabular-nums", over && "font-medium text-danger")}>
                        {isSpend ? fmt(line.leftToDate) : ""}
                      </td>
                      {canEdit && (
                        <td className="whitespace-nowrap py-2.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <Button variant="ghost" size="sm" onClick={() => openEditLine(index)}>
                              Edit
                            </Button>
                            <Button variant="ghost" size="sm" disabled={saveBudget.isPending} onClick={() => handleRemoveLine(index)}>
                              Remove
                            </Button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
                {!lines.length && (
                  <tr>
                    <td colSpan={canEdit ? 8 : 7} className="py-4 text-sm text-muted">
                      {canEdit ? "No budget for this year yet. Add the income and spend lines." : "No budget for this year yet."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardBody>
      </Card>

      {/* Cost centres and projects */}
      <Card className="mt-6">
        <CardHeader className="flex-wrap gap-3">
          <div>
            <h2 className="font-semibold">Cost centres</h2>
            <p className="mt-0.5 max-w-2xl text-xs text-muted">
              Company → department or service component → project. Every expenditure request is charged to one; invoices are tagged from the invoice page. Over a cost centre&apos;s budget, the Company MD must approve.
            </p>
          </div>
          {canEdit && (
            <div className="cx-actions flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" disabled={seedStandard.isPending} onClick={() => seedStandard.mutate()}>
                {seedStandard.isPending ? "Setting up…" : "Set up the standard cost centres"}
              </Button>
              <Button size="sm" onClick={openAddProject}>
                <Plus className="h-4 w-4" aria-hidden /> Add
              </Button>
            </div>
          )}
        </CardHeader>
        <CardBody>
          {projectsError && <p className="text-sm text-danger">{(projectsError as Error).message}</p>}
          {projectsLoading && !projectsData && <p className="text-sm text-muted">Loading…</p>}
          {projectsData && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted">
                    <th className="py-2 pr-3 font-medium">Code</th>
                    <th className="py-2 pr-3 font-medium">Name</th>
                    <th className="py-2 pr-3 text-right font-medium">Budget</th>
                    <th className="py-2 pr-3 text-right font-medium">Income</th>
                    <th className="py-2 pr-3 text-right font-medium">Spent</th>
                    <th className="py-2 pr-3 text-right font-medium">Committed</th>
                    <th className="py-2 pr-3 text-right font-medium">Left</th>
                    <th className="py-2 pr-3 text-right font-medium">Margin</th>
                    {canEdit && <th className="py-2 text-right font-medium" />}
                  </tr>
                </thead>
                <tbody>
                  {orderedProjects.map(({ project: p, depth }) => {
                    const hasBudget = n(p.budget) > 0;
                    const over = hasBudget && n(p.left) < 0;
                    const label = CATEGORY_LABEL[p.category] || (p.kind === "project" ? "Project" : "Cost centre");
                    return (
                      <tr key={p.id} className={cn("border-b border-border last:border-0", !p.active && "text-muted")}>
                        <td className="whitespace-nowrap py-2.5 pr-3 font-mono text-xs">{p.code}</td>
                        <td className="py-2.5 pr-3">
                          <div className={cn(depth > 0 && "pl-5")}>
                            <span>{p.name}</span>{" "}
                            <Badge tone="neutral" className="ml-1">
                              {label}
                            </Badge>
                            {!p.active && (
                              <Badge tone="neutral" className="ml-1">
                                Closed
                              </Badge>
                            )}
                          </div>
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{fmt(p.budget)}</td>
                        <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{p.kind === "project" ? fmt(p.income) : ""}</td>
                        <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{fmt(p.spent)}</td>
                        <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{fmt(p.committed)}</td>
                        <td className={cn("whitespace-nowrap py-2.5 pr-3 text-right tabular-nums", over && "font-medium text-danger")}>
                          {hasBudget ? fmt(p.left) : ""}
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{p.kind === "project" ? fmt(p.margin) : ""}</td>
                        {canEdit && (
                          <td className="whitespace-nowrap py-2.5 text-right">
                            <Button variant="ghost" size="sm" onClick={() => openEditProject(p)}>
                              Edit
                            </Button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  {!orderedProjects.length && (
                    <tr>
                      <td colSpan={canEdit ? 9 : 8} className="py-4 text-sm text-muted">
                        No projects or cost centres yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      {/* Spend lines by month */}
      {spendLines.length > 0 && (
        <Card className="mt-6">
          <CardHeader>
            <div>
              <h2 className="font-semibold">By month</h2>
              <p className="mt-0.5 text-xs text-muted">Spend lines: what was planned each month, and what was paid.</p>
            </div>
          </CardHeader>
          <CardBody>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border text-left text-muted">
                    <th className="py-2 pr-3 font-medium">Line</th>
                    {MONTHS.map((m) => (
                      <th key={m} className="py-2 pr-2 text-right font-medium last:pr-0">
                        {m}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {spendLines.map((line) => (
                    <MonthGroup key={line.name} line={line} />
                  ))}
                </tbody>
              </table>
            </div>
          </CardBody>
        </Card>
      )}

      {lineDialog.open && (
        <BudgetLineDialog
          open={lineDialog.open}
          onOpenChange={(open) => setLineDialog((s) => ({ ...s, open }))}
          initial={lineDialog.index >= 0 ? lines[lineDialog.index]! : null}
          saving={saveBudget.isPending}
          onSave={(nextLine) => {
            const list = lineDialog.index >= 0 ? lines.map((l, i) => (i === lineDialog.index ? nextLine : toInput(l))) : [...lines.map(toInput), nextLine];
            saveBudget.mutate(
              {
                nextLines: list,
                control: budget?.control ?? "warn",
                message: lineDialog.index >= 0 ? `${nextLine.name} changed.` : `${nextLine.name} added.`,
              },
              { onSuccess: () => setLineDialog({ open: false, index: -1 }) },
            );
          }}
        />
      )}

      {projectDialog.open && (
        <ProjectDialog
          open={projectDialog.open}
          onOpenChange={(open) => setProjectDialog((s) => ({ ...s, open }))}
          unitId={unit.id}
          initial={projectDialog.project}
          parents={(projectsData?.projects ?? []).filter((x) => x.category !== "project" && (!projectDialog.project || x.id !== projectDialog.project.id))}
          onSaved={(code) => {
            toast(`${code} saved.`);
            setProjectDialog({ open: false, project: null });
            void qc.invalidateQueries({ queryKey: ["projects", unit.id] });
          }}
        />
      )}
    </div>
  );
}

function MonthGroup({ line }: { line: BudgetLine }) {
  return (
    <>
      <tr className="border-t border-border">
        <td className="py-2 pr-3 font-medium">{line.name}: plan</td>
        {line.months.map((m, i) => (
          <td key={i} className="whitespace-nowrap py-2 pr-2 text-right tabular-nums last:pr-0">
            {fmt(m)}
          </td>
        ))}
      </tr>
      <tr className="text-muted">
        <td className="pb-2.5 pr-3">paid</td>
        {line.spentByMonth.map((m, i) => {
          const val = n(m);
          const over = val > n(line.months[i]);
          return (
            <td key={i} className={cn("whitespace-nowrap pb-2.5 pr-2 text-right tabular-nums last:pr-0", over && "font-medium text-danger")}>
              {val ? fmt(m) : "-"}
            </td>
          );
        })}
      </tr>
    </>
  );
}

function Kpi({ label, value, detail, tone }: { label: string; value: string; detail: string; tone?: "warn" }) {
  return (
    <div className={cn("rounded-lg border bg-surface p-4", tone === "warn" ? "border-warn/60" : "border-border")}>
      <span className="text-xs font-medium uppercase tracking-wide text-muted">{label}</span>
      <strong className="mt-1 block text-2xl font-semibold tabular-nums">{value}</strong>
      <span className={cn("text-sm", tone === "warn" ? "text-warn" : "text-muted")}>{detail}</span>
    </div>
  );
}

/** Add or edit a budget line, either with an annual amount spread evenly or 12 monthly figures. */
function BudgetLineDialog({
  open,
  onOpenChange,
  initial,
  saving,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: BudgetLine | null;
  saving: boolean;
  onSave: (line: SaveBudgetLineInput) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [kind, setKind] = useState<BudgetLineKind>(initial?.kind ?? "spend");
  const [amount, setAmount] = useState(initial?.amount ?? "");
  const [even, setEven] = useState(!initial);
  const [months, setMonths] = useState<string[]>(() => (initial ? [...initial.months] : Array(12).fill("")));
  const [error, setError] = useState("");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError("");
    const cleanedName = name.trim();
    if (!cleanedName) {
      setError("Enter a line name.");
      return;
    }
    const cleanedMonths = months.map((m) => m.replaceAll(",", "").trim());
    const filled = cleanedMonths.some((m) => m !== "");
    const cleanedAmount = amount.replaceAll(",", "").trim();
    const next: SaveBudgetLineInput = { name: cleanedName, kind, amount: cleanedAmount };
    if (!even && filled) {
      next.months = cleanedMonths.map((m) => m || "0");
    } else if (!cleanedAmount) {
      setError("Enter the amount for the year, or the amounts by month.");
      return;
    }
    onSave(next);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={initial ? `Change ${initial.name}` : "Add a budget line"}>
      <form onSubmit={submit} className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Line name" htmlFor="bl-name">
            <Input id="bl-name" required maxLength={80} placeholder="Printing and stationery" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Kind" htmlFor="bl-kind">
            <Select id="bl-kind" value={kind} onChange={(e) => setKind(e.target.value as BudgetLineKind)}>
              <option value="spend">Spend</option>
              <option value="income">Income</option>
            </Select>
          </Field>
        </div>

        <Field
          label="Amount for the year (GHS)"
          htmlFor="bl-amount"
          hint="Leave the months empty to spread this evenly. Or fill in the months and leave this empty."
        >
          <Input id="bl-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>

        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={even} onChange={(e) => setEven(e.target.checked)} className="h-4 w-4 rounded border-border-strong" />
          Spread the year&apos;s amount evenly over the months
        </label>

        {!even && (
          <div>
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">By month (GHS)</p>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {MONTHS.map((m, i) => (
                <Field key={m} label={m} htmlFor={`bl-m${i}`}>
                  <Input
                    id={`bl-m${i}`}
                    inputMode="decimal"
                    value={months[i] ?? ""}
                    onChange={(e) => setMonths((prev) => prev.map((v, idx) => (idx === i ? e.target.value : v)))}
                  />
                </Field>
              ))}
            </div>
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}

        <div className="cx-actions flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save line"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Add or edit a cost centre or project. */
function ProjectDialog({
  open,
  onOpenChange,
  unitId,
  initial,
  parents,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  unitId: string;
  initial: BudgetProject | null;
  parents: BudgetProject[];
  onSaved: (code: string) => void;
}) {
  const [code, setCode] = useState(initial?.code ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [category, setCategory] = useState<"department" | "component" | "project">(
    initial?.category === "department" || initial?.category === "component" || initial?.category === "project" ? initial.category : "project",
  );
  const [parentId, setParentId] = useState(initial?.parentId ?? "");
  const [budget, setBudget] = useState(initial?.budget ?? "0");
  const [startsOn, setStartsOn] = useState(initial?.startsOn ?? "");
  const [endsOn, setEndsOn] = useState(initial?.endsOn ?? "");
  const [active, setActive] = useState(initial ? initial.active : true);

  const save = useMutation({
    mutationFn: () => {
      const body = {
        code: code.trim(),
        name: name.trim(),
        category,
        parentId: category === "project" ? parentId || null : null,
        budget: budget.replaceAll(",", "").trim() || "0",
        startsOn: startsOn || null,
        endsOn: endsOn || null,
        ...(initial ? { active } : {}),
      };
      return initial
        ? api("PUT /api/projects/:id", { params: { id: initial.id }, body, unit: unitId })
        : api("POST /api/projects", { body, unit: unitId });
    },
    onSuccess: (saved) => onSaved(saved.code),
    onError: (e) => toast((e as Error).message, "warn"),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!save.isPending) save.mutate();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={initial ? `Edit ${initial.code}` : "Add a project or cost centre"}>
      <form onSubmit={submit} className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Code" htmlFor="pr-code">
            <Input id="pr-code" required maxLength={20} placeholder="PRJ-OSU" value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
          <Field label="Name" htmlFor="pr-name">
            <Input id="pr-name" required maxLength={100} placeholder="Osu office fit-out" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
        </div>

        <Field label="Kind" htmlFor="pr-category">
          <Select id="pr-category" value={category} onChange={(e) => setCategory(e.target.value as "department" | "component" | "project")}>
            <option value="department">Department (HR, Finance, Legal, Procurement, IT…)</option>
            <option value="component">Service component (Marketing, Technologies…)</option>
            <option value="project">Project (under a department or component)</option>
          </Select>
        </Field>

        {category === "project" && (
          <Field label="Project sits under" htmlFor="pr-parent">
            <Select id="pr-parent" value={parentId} onChange={(e) => setParentId(e.target.value)}>
              <option value="">Nothing (a project on its own)</option>
              {parents.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.code} {x.name}
                </option>
              ))}
            </Select>
          </Field>
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Budget (GHS)" htmlFor="pr-budget">
            <Input id="pr-budget" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} />
          </Field>
          <Field label="Starts" htmlFor="pr-starts">
            <Input id="pr-starts" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
          </Field>
          <Field label="Ends" htmlFor="pr-ends">
            <Input id="pr-ends" type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
          </Field>
        </div>

        {initial && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4 rounded border-border-strong" />
            Still open (closed ones stop being offered)
          </label>
        )}

        <div className="cx-actions flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? "Saving…" : initial ? "Save" : "Add"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

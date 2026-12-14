import type { BudgetControl, BudgetLine, BudgetLineKind, BudgetProject, SaveBudgetLineInput } from "@finance-desk/contracts";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Download, PieChart, Plus } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { EmptyState, FilterBar, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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

type IndexedLine = BudgetLine & { _index: number };
type OrderedProject = { project: BudgetProject; depth: number };

/** Annual budget phased by month, with register actuals and cost centres / projects. */
function BudgetPage() {
  const unit = useCurrentUnit();
  const qc = useQueryClient();
  const now = new Date().getFullYear();
  const [year, setYear] = useState(now);
  const canEdit = atLeast(unit, "finance");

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
  const indexedLines = useMemo<IndexedLine[]>(() => lines.map((l, _index) => ({ ...l, _index })), [lines]);
  const spendLines = useMemo(() => lines.filter((l) => l.kind === "spend"), [lines]);
  const usedSpend = useMemo(() => spendLines.reduce((s, l) => s + n(l.committed) + n(l.spent), 0), [spendLines]);
  const overLinesCount = useMemo(() => spendLines.filter((l) => n(l.leftToDate) < 0).length, [spendLines]);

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

  const [lineDialog, setLineDialog] = useState<{ open: boolean; index: number }>({ open: false, index: -1 });
  const openAddLine = () => setLineDialog({ open: true, index: -1 });
  const openEditLine = (index: number) => setLineDialog({ open: true, index });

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

  const [projectDialog, setProjectDialog] = useState<{ open: boolean; project: BudgetProject | null }>({ open: false, project: null });
  const openAddProject = () => setProjectDialog({ open: true, project: null });
  const openEditProject = (project: BudgetProject) => setProjectDialog({ open: true, project });

  const orderedProjects = useMemo<OrderedProject[]>(() => {
    const all = projectsData?.projects ?? [];
    const tops = all.filter((p) => p.category !== "project" || !p.parentId);
    const out: OrderedProject[] = [];
    for (const t of tops.filter((p) => p.category !== "project")) {
      out.push({ project: t, depth: 0 });
      for (const c of all.filter((p) => p.parentId === t.id)) out.push({ project: c, depth: 1 });
    }
    for (const t of tops.filter((p) => p.category === "project")) out.push({ project: t, depth: 0 });
    return out;
  }, [projectsData?.projects]);

  const budgetColumns = useMemo<DataGridColumn<IndexedLine>[]>(
    () => [
      {
        key: "name",
        header: "Line",
        minWidth: 220,
        sortable: true,
        sortValue: (l) => l.name.toLowerCase(),
        render: (l) => (
          <div className="flex items-center gap-1.5">
            <span className="font-medium text-text">{l.name}</span>
            <Badge tone={l.kind === "income" ? "ok" : "neutral"}>{l.kind === "income" ? "Income" : "Spend"}</Badge>
          </div>
        ),
      },
      { key: "amount", header: "Year", align: "right", minWidth: 105, sortable: true, sortValue: (l) => n(l.amount), render: (l) => <span className="whitespace-nowrap tabular-nums">{fmt(l.amount)}</span> },
      { key: "toDate", header: "To date", align: "right", minWidth: 105, render: (l) => <span className="whitespace-nowrap tabular-nums">{fmt(l.toDate)}</span> },
      { key: "requested", header: "Requested", align: "right", minWidth: 105, render: (l) => <span className="whitespace-nowrap tabular-nums text-muted">{l.kind === "spend" ? fmt(l.requested) : ""}</span> },
      { key: "committed", header: "Committed", align: "right", minWidth: 105, render: (l) => <span className="whitespace-nowrap tabular-nums text-muted">{l.kind === "spend" ? fmt(l.committed) : ""}</span> },
      { key: "spent", header: "Spent", align: "right", minWidth: 105, sortable: true, sortValue: (l) => n(l.spent), render: (l) => <span className="whitespace-nowrap tabular-nums">{l.kind === "spend" ? fmt(l.spent) : ""}</span> },
      {
        key: "leftToDate",
        header: "Left to date",
        align: "right",
        minWidth: 110,
        sortable: true,
        sortValue: (l) => n(l.leftToDate),
        render: (l) => {
          const isSpend = l.kind === "spend";
          const over = isSpend && n(l.leftToDate) < 0;
          return <span className={cn("whitespace-nowrap tabular-nums", over && "font-semibold text-danger")}>{isSpend ? fmt(l.leftToDate) : ""}</span>;
        },
      },
      ...(canEdit
        ? [
            {
              key: "actions",
              header: "",
              align: "right" as const,
              width: 140,
              hideable: false,
              render: (l: IndexedLine) => (
                <div className="inline-flex items-center gap-1">
                  <Button variant="ghost" size="sm" onClick={() => openEditLine(l._index)}>
                    Edit
                  </Button>
                  <Button variant="ghost" size="sm" disabled={saveBudget.isPending} onClick={() => handleRemoveLine(l._index)}>
                    Remove
                  </Button>
                </div>
              ),
            },
          ]
        : []),
    ],
    [canEdit, saveBudget.isPending, lines],
  );

  const projectColumns = useMemo<DataGridColumn<OrderedProject>[]>(
    () => [
      {
        key: "code",
        header: "Code",
        minWidth: 110,
        render: ({ project: p }) => <span className="whitespace-nowrap font-mono text-xs">{p.code}</span>,
      },
      {
        key: "name",
        header: "Name",
        minWidth: 230,
        render: ({ project: p, depth }) => {
          const label = CATEGORY_LABEL[p.category] || (p.kind === "project" ? "Project" : "Cost centre");
          return (
            <div className={cn("flex flex-wrap items-center gap-1.5", depth > 0 && "pl-5", !p.active && "text-muted")}>
              <span className="font-medium">{p.name}</span>
              <Badge tone="neutral">{label}</Badge>
              {!p.active && <Badge tone="neutral">Closed</Badge>}
            </div>
          );
        },
      },
      { key: "budget", header: "Budget", align: "right", minWidth: 100, render: ({ project: p }) => <span className="whitespace-nowrap tabular-nums">{fmt(p.budget)}</span> },
      { key: "income", header: "Income", align: "right", minWidth: 100, render: ({ project: p }) => <span className="whitespace-nowrap tabular-nums text-muted">{p.kind === "project" ? fmt(p.income) : ""}</span> },
      { key: "spent", header: "Spent", align: "right", minWidth: 100, render: ({ project: p }) => <span className="whitespace-nowrap tabular-nums">{fmt(p.spent)}</span> },
      { key: "committed", header: "Committed", align: "right", minWidth: 100, render: ({ project: p }) => <span className="whitespace-nowrap tabular-nums text-muted">{fmt(p.committed)}</span> },
      {
        key: "left",
        header: "Left",
        align: "right",
        minWidth: 100,
        render: ({ project: p }) => {
          const hasBudget = n(p.budget) > 0;
          const over = hasBudget && n(p.left) < 0;
          return <span className={cn("whitespace-nowrap tabular-nums", over && "font-semibold text-danger")}>{hasBudget ? fmt(p.left) : ""}</span>;
        },
      },
      { key: "margin", header: "Margin", align: "right", minWidth: 100, render: ({ project: p }) => <span className="whitespace-nowrap tabular-nums">{p.kind === "project" ? fmt(p.margin) : ""}</span> },
      ...(canEdit
        ? [
            {
              key: "actions",
              header: "",
              align: "right" as const,
              width: 80,
              hideable: false,
              render: ({ project: p }: OrderedProject) => (
                <Button variant="ghost" size="sm" onClick={() => openEditProject(p)}>
                  Edit
                </Button>
              ),
            },
          ]
        : []),
    ],
    [canEdit],
  );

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
      <PageShell>
        <PageBody maxWidth="3xl" className="py-12">
          <EmptyState icon={<PieChart />} title="No unit selected" description="Choose a unit to view its budget." />
        </PageBody>
      </PageShell>
    );
  }

  const years = Array.from({ length: 5 }, (_, i) => now + 1 - i);

  return (
    <PageShell>
      <PageHeader
        icon={<PieChart />}
        title="Budget"
        badge={<Badge tone="neutral">{budget?.unitName ?? unit.name}</Badge>}
        subtitle={budget?.assumption || "Annual income and spend budgets, cost centres, and monthly tracking."}
        actions={
          <>
            {budget && (
              <Button variant="secondary" size="sm" onClick={() => void handleExport()}>
                <Download className="h-3.5 w-3.5" aria-hidden /> Export CSV
              </Button>
            )}
            {canEdit && (
              <Button size="sm" onClick={openAddLine}>
                <Plus className="h-3.5 w-3.5" aria-hidden /> Add line
              </Button>
            )}
          </>
        }
      />

      <PageBody flush>
        {budget && (
          <StatStrip aria-label="Budget summary" cols={4}>
            <MetricTile label="Income budget" value={cedis(budget.budget.income)} hint={`Invoiced so far ${cedis(budget.actual.income)}`} tone="accent" />
            <MetricTile label="Spend budget" value={cedis(budget.budget.spend)} hint={`Committed and spent ${cedis(usedSpend)}`} />
            <MetricTile
              label="Spend left for the year"
              value={cedis(n(budget.budget.spend) - usedSpend)}
              hint={overLinesCount ? `${overLinesCount} line(s) over budget to date` : "No line is over budget to date"}
              tone={overLinesCount > 0 ? "warn" : "ok"}
            />
            <MetricTile label="Spend not on a line" value={cedis(budget.unlinkedSpend)} hint="Requests that name no budget line" />
          </StatStrip>
        )}

        <FilterBar>
          <div className="flex items-center gap-2">
            <label htmlFor="budget-year" className="text-xs font-medium text-muted">
              Year
            </label>
            <Select id="budget-year" value={year} onChange={(e) => setYear(Number(e.target.value))} className="h-8 w-24 text-xs">
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="budget-control" className="text-xs font-medium text-muted">
              Over-budget rule
            </label>
            <Select
              id="budget-control"
              value={budget?.control ?? "warn"}
              disabled={!canEdit || saveBudget.isPending}
              onChange={(e) => handleControlChange(e.target.value as BudgetControl)}
              className="h-8 w-56 text-xs"
            >
              <option value="warn">Warn, but let it through</option>
              <option value="block">Stop it</option>
            </Select>
          </div>
        </FilterBar>

        {budgetError && <p className="px-5 py-3 text-sm text-danger md:px-6">{(budgetError as Error).message}</p>}
        {budgetLoading && !budget && <p className="px-5 py-6 text-sm text-muted md:px-6">Loading…</p>}

        {/* Annual budget lines */}
        <FlatSection title={`Budget lines (${year})`} badge={<Badge tone="neutral">{lines.length}</Badge>}>
          <DataGrid
            id="budget-lines"
            flush
            columns={budgetColumns}
            rows={indexedLines}
            rowKey={(l) => `${l.kind}:${l.name}:${l._index}`}
            empty={
              <EmptyState
                compact
                title={`No budget for ${year} yet`}
                description={canEdit ? "Add income and spend lines to track commitments and actuals." : "Finance has not published a budget for this year yet."}
                action={
                  canEdit ? (
                    <Button size="sm" onClick={openAddLine}>
                      <Plus className="h-3.5 w-3.5" aria-hidden /> Add line
                    </Button>
                  ) : undefined
                }
              />
            }
          />
        </FlatSection>

        {/* Cost centres and projects */}
        <FlatSection
          title="Cost centres & projects"
          badge={<Badge tone="neutral">{orderedProjects.length}</Badge>}
          action={
            canEdit ? (
              <>
                <Button variant="secondary" size="sm" disabled={seedStandard.isPending} onClick={() => seedStandard.mutate()}>
                  {seedStandard.isPending ? "Setting up…" : "Seed standard"}
                </Button>
                <Button size="sm" onClick={openAddProject}>
                  <Plus className="h-3.5 w-3.5" aria-hidden /> Add cost centre
                </Button>
              </>
            ) : undefined
          }
        >
          {projectsError && <p className="px-5 py-3 text-sm text-danger md:px-6">{(projectsError as Error).message}</p>}
          {projectsLoading && !projectsData ? (
            <p className="px-5 py-6 text-sm text-muted md:px-6">Loading cost centres…</p>
          ) : (
            <DataGrid
              id="budget-cost-centres"
              flush
              columns={projectColumns}
              rows={orderedProjects}
              rowKey={(o) => o.project.id}
              empty={<EmptyState compact title="No cost centres yet" description="Every expenditure request is charged to a cost centre or project." />}
            />
          )}
        </FlatSection>

        {/* Spend lines by month */}
        {spendLines.length > 0 && (
          <FlatSection title="By month" badge={<Badge tone="neutral">Plan vs paid</Badge>}>
            <div className="overflow-x-auto bg-surface">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border bg-surface-2/40 text-left text-muted">
                    <th className="px-5 py-2 font-medium md:px-6">Line</th>
                    {MONTHS.map((m) => (
                      <th key={m} className="px-2.5 py-2 text-right font-medium last:pr-5 md:last:pr-6">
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
          </FlatSection>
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
      </PageBody>
    </PageShell>
  );
}

function MonthGroup({ line }: { line: BudgetLine }) {
  return (
    <>
      <tr className="border-t border-border">
        <td className="px-5 py-2 font-medium md:px-6">{line.name}: plan</td>
        {line.months.map((m, i) => (
          <td key={i} className="whitespace-nowrap px-2.5 py-2 text-right tabular-nums last:pr-5 md:last:pr-6">
            {fmt(m)}
          </td>
        ))}
      </tr>
      <tr className="text-muted">
        <td className="px-5 pb-2.5 md:px-6">paid</td>
        {line.spentByMonth.map((m, i) => {
          const val = n(m);
          const over = val > n(line.months[i]);
          return (
            <td key={i} className={cn("whitespace-nowrap px-2.5 pb-2.5 text-right tabular-nums last:pr-5 md:last:pr-6", over && "font-medium text-danger")}>
              {val ? fmt(m) : "-"}
            </td>
          );
        })}
      </tr>
    </>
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
    <Dialog
      open={open}
      size={even ? "md" : "lg"}
      onOpenChange={(next) => !saving && onOpenChange(next)}
      title={initial ? `Edit ${initial.name}` : "Add a budget line"}
      description="Enter an annual figure to spread evenly across 12 months, or phase each month individually."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="budget-line-form" loading={saving}>
            Save line
          </Button>
        </>
      }
    >
      <form id="budget-line-form" onSubmit={submit} className="grid gap-4">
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
    <Dialog
      open={open}
      onOpenChange={(next) => !save.isPending && onOpenChange(next)}
      title={initial ? `Edit ${initial.code}` : "Add a cost centre or project"}
      description="Expenditure requests and invoices can be tagged to this cost centre."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="budget-project-form" loading={save.isPending}>
            {initial ? "Save changes" : "Add"}
          </Button>
        </>
      }
    >
      <form id="budget-project-form" onSubmit={submit} className="grid gap-4">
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

        <Field label="Budget (GHS)" htmlFor="pr-budget">
          <Input id="pr-budget" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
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
      </form>
    </Dialog>
  );
}

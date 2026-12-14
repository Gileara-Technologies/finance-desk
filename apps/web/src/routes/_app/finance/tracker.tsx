import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { EmptyState, FilterBar, PageBody, PageHeader, PageShell } from "@/components/layout";
import { SavedViews } from "@/components/SavedViews";
import { rememberSignature, SignatureField, type SignatureValue } from "@/components/SignatureField";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { TableSkeleton } from "@/components/ui/skeleton";
import type { ExpenseAction, TrackerItem } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Download, ListChecks } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { api, rememberUnit } from "@/lib/api";
import { cn } from "@/lib/cn";
import { exportCsv } from "@/lib/export";
import { cedis } from "@/lib/hr";
import { pageLink } from "@/lib/platform";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/finance/tracker")({ component: Tracker });

type Tab = "needs" | "mine" | "all";
const TABS: [Tab, string, (i: TrackerItem) => boolean][] = [
  ["needs", "Needs my action", (i) => i.actionable],
  ["mine", "Raised by me", (i) => i.mine],
  ["all", "Everything", () => true],
];

// Steps that can be taken together from here: endorse, review and verify. Authorising needs an
// approved amount and paying needs payment details, so those open the request.
const BULK: Record<string, [ExpenseAction, string]> = { endorsement: ["endorse", "Endorse"], ops: ["review", "Review"], verification: ["verify", "Verify"] };
const bulkable = (i: TrackerItem) => i.type === "expense" && i.actionable && Boolean(BULK[i.status]);
const itemKey = (i: TrackerItem) => `${i.type}:${i.id}`;

const TYPE_OPTIONS: ComboboxOption[] = [
  { value: "", label: "All requests" },
  { value: "expense", label: "Expenditure" },
  { value: "request", label: "Invoice requests" },
];

type Filters = { tab: Tab; q: string; type: string; unit: string; closed: boolean; from: string; to: string };
const BLANK: Filters = { tab: "needs", q: "", type: "", unit: "", closed: false, from: "", to: "" };

/** Every expenditure and invoice request the person can see, across their units, and what needs them. */
function Tracker() {
  const me = useMe().data;
  const current = useCurrentUnit();
  const { data, isLoading, error } = useQuery({ queryKey: ["tracker"], queryFn: () => api("GET /api/tracker"), refetchInterval: 60_000 });
  const [f, setF] = useState<Filters>(BLANK);
  const [chosenTab, setChosenTab] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [approving, setApproving] = useState(false);

  // Until the person picks a tab, start where there is something: what needs them, else what they raised.
  const counts = data?.counts;
  const tab: Tab = chosenTab ? f.tab : counts && !counts.needsMe ? (counts.mine ? "mine" : "all") : f.tab;
  const set = (patch: Partial<Filters>) => setF((old) => ({ ...old, ...patch }));
  const pickTab = (t: Tab) => {
    setChosenTab(true);
    set({ tab: t });
  };
  const applyView = useCallback((v: Partial<Filters>) => {
    setF((old) => ({ ...old, ...v }));
    if (v.tab) setChosenTab(true);
  }, []);

  const items = data?.items ?? [];
  const hasActiveFilters = Boolean(f.q || f.type || f.unit || f.from || f.to || f.closed);
  const clearFilters = () => set({ q: "", type: "", unit: "", closed: false, from: "", to: "" });
  const test = TABS.find(([id]) => id === tab)![2];
  const showClosed = f.closed || tab === "needs";
  const rows = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    return items.filter(
      (i) =>
        test(i) &&
        (showClosed || i.open) &&
        (!f.type || i.type === f.type) &&
        (!f.unit || i.unitId === f.unit) &&
        (!f.from || i.createdAt.slice(0, 10) >= f.from) &&
        (!f.to || i.createdAt.slice(0, 10) <= f.to) &&
        (!q || `${i.number || ""} ${i.title} ${i.requestedByName} ${i.requestedBy}`.toLowerCase().includes(q)),
    );
  }, [items, test, showClosed, f]);

  // Ticks only count for rows still on screen and still approvable together.
  const chosen = useMemo(() => rows.filter((r) => picked.has(itemKey(r)) && bulkable(r)), [rows, picked]);
  const selectedKeys = useMemo(() => new Set(chosen.map(itemKey)), [chosen]);

  const open = useCallback((item: TrackerItem) => {
    rememberUnit(item.unitId);
    location.href = pageLink(item.link);
  }, []);

  const unitOptions = useMemo<ComboboxOption[]>(
    () => [
      { value: "", label: "All units" },
      ...(me?.units ?? []).map((u) => ({ value: u.id, label: u.name, hint: u.prefix })),
    ],
    [me?.units],
  );

  const columns = useMemo<DataGridColumn<TrackerItem>[]>(
    () => [
      {
        key: "request",
        header: "Request",
        minWidth: 240,
        hideable: false,
        className: "max-w-[400px]",
        render: (i) => (
          <div className="min-w-0">
            <p className="flex min-w-0 items-center gap-1.5">
              <Badge tone={i.type === "expense" ? "warn" : "ok"} className="shrink-0">
                {i.type === "expense" ? "Expenditure" : "Invoice"}
              </Badge>
              <strong className="shrink-0 whitespace-nowrap font-mono text-[12.5px]">{i.number || "Draft"}</strong>
              <span className="min-w-0 truncate text-[13px] text-text" title={i.title}>
                {i.title}
              </span>
            </p>
            <p className="mt-0.5 truncate text-[11.5px] text-muted">Raised by {i.mine ? "you" : i.requestedByName || i.requestedBy}</p>
          </div>
        ),
      },
      {
        key: "unit",
        header: "Unit",
        minWidth: 120,
        sortable: true,
        sortValue: (i) => i.unitName,
        className: "max-w-[180px] truncate",
        render: (i) => (
          <span title={i.unitName} className="block truncate text-[13px]">
            {i.unitName}
          </span>
        ),
      },
      {
        key: "stage",
        header: "Stage",
        minWidth: 150,
        className: "whitespace-nowrap",
        render: (i) => <StageBar item={i} />,
      },
      {
        key: "amount",
        header: "Amount",
        align: "right",
        minWidth: 105,
        sortable: true,
        sortValue: (i) => Number(i.amount || 0),
        className: "whitespace-nowrap",
        render: (i) => <span className="text-[13px] tabular-nums">{cedis(i.amount)}</span>,
      },
      {
        key: "waiting",
        header: "Waiting",
        align: "right",
        minWidth: 85,
        sortable: true,
        sortValue: (i) => (i.open ? i.daysWaiting : -1),
        className: "whitespace-nowrap",
        render: (i) => <span className="text-[12.5px]">{waiting(i)}</span>,
      },
    ],
    [],
  );

  const exportRows = async () => {
    if (!rows.length) return toast("There is nothing to export in this view yet.", "warn");
    const said = await exportCsv(
      "Tracker",
      ["Kind", "Number", "Title", "Unit", "Raised by", "Stage", "Next step", "Yours to act on", "Amount (GHS)", "Days waiting"],
      rows.map((i) => [i.type === "expense" ? "Expenditure" : "Invoice request", i.number || "Draft", i.title, i.unitName, i.requestedByName || i.requestedBy, i.statusLabel, i.nextStep, i.actionable, i.amount, i.open ? i.daysWaiting : ""]),
      { unit: current, groupWide: true },
    ).catch((e: Error) => `Could not export: ${e.message}`);
    toast(said);
  };

  const kinds = [...new Set(chosen.map((i) => BULK[i.status]![1]))];
  return (
    <PageShell>
      <PageHeader
        icon={<ListChecks />}
        title="Tracker"
        actions={
          <Button variant="secondary" size="sm" onClick={exportRows} title="Export the requests in this view to Excel (CSV)">
            <Download className="h-3.5 w-3.5" /> Export
          </Button>
        }
        tabs={
          data ? (
            <SectionTabs
              label="Requests by tab"
              items={TABS.map(([id, label, t]) => ({ id, label: <>{label}<span className="ml-1.5 rounded-full bg-surface-2 px-1.5 text-[11px] tabular-nums">{items.filter((i) => t(i) && (i.open || f.closed)).length}</span></> }))}
              value={tab}
              onChange={pickTab}
            />
          ) : undefined
        }
      />

      <PageBody flush>
        {isLoading && (
          <div className="space-y-4 px-5 py-4 md:px-6">
            <TableSkeleton rows={6} />
          </div>
        )}
        {error && <p className="px-5 py-3 text-sm text-danger md:px-6">{error.message}</p>}
        {data && (
          <>
            <FilterBar
              className="items-center"
              actions={
                <>
                  <SavedViews list="tracker" values={{ ...f, tab }} apply={applyView} />
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="h-8 px-1 text-xs font-medium text-accent transition-colors hover:underline"
                    >
                      Clear all
                    </button>
                  )}
                </>
              }
            >
              <Input type="search" aria-label="Search requests" placeholder="Search reference, name or payee" value={f.q} onChange={(e) => set({ q: e.target.value })} className="h-8 w-56 text-xs" />
              <Combobox
                aria-label="Kind of request"
                options={TYPE_OPTIONS}
                value={f.type}
                onChange={(type) => set({ type })}
                placeholder="All requests"
                searchPlaceholder="Filter type…"
                className="w-36"
              />
              <Combobox
                aria-label="Unit"
                options={unitOptions}
                value={f.unit}
                onChange={(unit) => set({ unit })}
                placeholder="All units"
                searchPlaceholder="Search units…"
                className="w-40"
              />
              <DatePicker id="tr-from" aria-label="Raised from" placeholder="From date" value={f.from} onChange={(from) => set({ from })} clearable className="w-36" />
              <DatePicker id="tr-to" aria-label="Raised up to" placeholder="To date" value={f.to} onChange={(to) => set({ to })} clearable className="w-36" />
              <label className="flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap text-xs text-muted">
                <input type="checkbox" checked={f.closed} onChange={(e) => set({ closed: e.target.checked })} /> Show closed
              </label>
            </FilterBar>

            <DataGrid
              flush
              id="finance-tracker"
              columns={columns}
              rows={rows}
              rowKey={itemKey}
              onRowOpen={open}
              rowClassName={(i) => (i.actionable ? "bg-warn-bg/40" : "")}
              selectable={bulkable}
              selectedKeys={selectedKeys}
              onSelectedChange={setPicked}
              toolbarLeft={
                <span className="text-xs text-muted tabular-nums">
                  {rows.length} request{rows.length === 1 ? "" : "s"}
                </span>
              }
              bulkActions={
                <Button size="sm" onClick={() => setApproving(true)}>
                  {kinds.length === 1 ? `${kinds[0]} ${chosen.length} request${chosen.length === 1 ? "" : "s"}` : `Approve ${chosen.length} requests`}
                </Button>
              }
              empty={
                <EmptyState
                  compact
                  title={tab === "needs" ? "Nothing needs you right now" : "No requests match"}
                  description={tab === "needs" ? "When a request reaches your step, it appears here and in your notifications." : "Try adjusting your search or filters."}
                />
              }
            />
          </>
        )}
        {approving && (
          <ApproveTogether
            items={chosen}
            onClose={(done) => {
              setApproving(false);
              if (done) setPicked(new Set());
            }}
          />
        )}
      </PageBody>
    </PageShell>
  );
}

/** The request's stages as a bar, with where it is now. */
function StageBar({ item }: { item: TrackerItem }) {
  const last = item.stages.length - 1;
  const lit = item.open || ["paid", "reconciled", "issued"].includes(item.status);
  const bad = ["rejected", "cancelled", "declined"].includes(item.status);
  return (
    <div className="min-w-[116px]">
      <div className="flex gap-0.5" aria-hidden>
        {item.stages.map((name, n) => (
          <span key={name} title={name} className={cn("h-1.5 flex-1 rounded-full bg-surface-2", lit && n < item.stage && "bg-success", lit && n === item.stage && (item.open ? "bg-accent" : "bg-success"))} />
        ))}
      </div>
      <p className={cn("mt-1 text-xs", bad ? "text-danger" : "text-muted")}>{item.open ? `${item.statusLabel} · step ${Math.min(item.stage + 1, last + 1)} of ${last + 1}` : item.statusLabel}</p>
    </div>
  );
}

function waiting(i: TrackerItem) {
  if (!i.open) return <span className="text-muted">Closed</span>;
  const text = i.daysWaiting === 0 ? "Today" : i.daysWaiting === 1 ? "1 day" : `${i.daysWaiting} days`;
  return i.daysWaiting > 3 ? <Badge tone="warn">{text}</Badge> : <span className="text-muted">{text}</span>;
}

/** Endorse, review or verify the ticked requests together, with one comment and one signature. */
function ApproveTogether({ items, onClose }: { items: TrackerItem[]; onClose: (done: boolean) => void }) {
  const qc = useQueryClient();
  const [decision, setDecision] = useState("Ok");
  const [sig, setSig] = useState<SignatureValue>({ dataUrl: "", keep: false });
  const onSig = useCallback((v: SignatureValue) => setSig(v), []);
  const total = items.reduce((t, i) => t + Number(i.amount || 0), 0);
  const go = useMutation({
    mutationFn: async () => {
      if (!sig.dataUrl) throw new Error("Sign in the box first.");
      if (!decision.trim()) throw new Error("Write a comment, e.g. Ok.");
      const done: TrackerItem[] = [];
      const failed: string[] = [];
      for (const i of items) {
        try {
          await api("POST /api/expenses/:id/act", { params: { id: i.id }, body: { action: BULK[i.status]![0], decision: decision.trim(), signature: sig.dataUrl }, unit: i.unitId });
          done.push(i);
        } catch (e) {
          failed.push(`${i.number}: ${(e as Error).message}`);
        }
      }
      if (done.length) await rememberSignature(qc, sig.dataUrl, sig.keep);
      return { done, failed };
    },
    onSuccess: ({ done, failed }) => {
      qc.invalidateQueries({ queryKey: ["tracker"] });
      qc.invalidateQueries({ queryKey: ["notifications"] });
      toast(failed.length ? `Approved ${done.length}. Not approved: ${failed.join("; ")}` : `Approved ${done.length} request${done.length === 1 ? "" : "s"}, signed.`, failed.length ? "warn" : "info");
      onClose(true);
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose(false)}
      size="md"
      title={`Approve ${items.length} request${items.length === 1 ? "" : "s"}?`}
      description={`Together they come to ${cedis(total)}. Each is signed and recorded as if you approved it on its own page.`}
      footer={
        <>
          <span className="text-xs text-muted tabular-nums">
            {items.length} item{items.length === 1 ? "" : "s"} · {cedis(total)}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" type="button" onClick={() => onClose(false)}>
              Cancel
            </Button>
            <Button size="sm" type="submit" form="approve-together-form" loading={go.isPending}>
              Approve and sign
            </Button>
          </div>
        </>
      }
    >
      <form
        id="approve-together-form"
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          go.mutate();
        }}
      >
        <ul className="divide-y divide-border rounded-md border border-border bg-surface-2/30 text-sm">
          {items.map((i) => (
            <li key={i.id} className="flex items-baseline justify-between gap-3 px-3 py-2">
              <span className="min-w-0 truncate">
                <span className="font-medium text-accent">{BULK[i.status]![1]}</span>{" "}
                <span className="font-mono text-xs">{i.number}</span> · {i.title}
              </span>
              <span className="shrink-0 whitespace-nowrap font-medium tabular-nums">{cedis(i.amount)}</span>
            </li>
          ))}
        </ul>
        <Field label="Comment for each" htmlFor="bulk-decision">
          <Input id="bulk-decision" maxLength={300} value={decision} onChange={(e) => setDecision(e.target.value)} />
        </Field>
        <SignatureField onChange={onSig} />
        {go.error && <p className="text-sm text-danger">{go.error.message}</p>}
      </form>
    </Dialog>
  );
}

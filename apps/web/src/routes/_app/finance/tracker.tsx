import type { ExpenseAction, TrackerItem } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { SavedViews } from "@/components/SavedViews";
import { rememberSignature, SignatureField, type SignatureValue } from "@/components/SignatureField";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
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
  const chosen = rows.filter((r) => picked.has(r.id) && bulkable(r));
  const toggle = (id: string, on: boolean) =>
    setPicked((old) => {
      const next = new Set(old);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const open = (item: TrackerItem) => {
    rememberUnit(item.unitId);
    location.href = pageLink(item.link);
  };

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
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Requests</p>
          <h1 className="text-2xl font-semibold">Tracker</h1>
          <p className="mt-1 text-sm text-muted">Every expenditure and invoice request you can see, across your units: where each one is, how long it has waited, and what needs you.</p>
        </div>
        <Button variant="secondary" onClick={exportRows} title="Export the requests in this view to Excel (CSV)">
          <Download className="h-4 w-4" /> Export
        </Button>
      </div>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Needs my action" value={data.counts.needsMe} detail={data.counts.needsMe ? "Waiting for you to act" : "Nothing waiting on you"} onClick={() => pickTab("needs")} />
            <Stat label="Raised by me" value={data.counts.mine} detail="Open requests you started" onClick={() => pickTab("mine")} />
            <Stat label="Open" value={data.counts.open} detail="Still moving, in every unit you see" onClick={() => pickTab("all")} />
            <Stat label="Waiting over 3 days" value={data.counts.stuck} detail="Open and untouched since" />
          </div>

          <Card className="mt-6">
            <div className="grid gap-3 border-b border-border px-5 py-4">
              <div role="tablist" className="flex flex-wrap gap-1">
                {TABS.map(([id, label, t]) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={id === tab}
                    onClick={() => pickTab(id)}
                    className={cn("inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm", id === tab ? "bg-surface-2 font-medium text-text" : "text-muted hover:text-text")}
                  >
                    {label}
                    <span className="rounded-full bg-surface-2 px-2 text-xs">{items.filter((i) => t(i) && (i.open || f.closed)).length}</span>
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <Input type="search" aria-label="Search requests" placeholder="Search reference, name or payee" value={f.q} onChange={(e) => set({ q: e.target.value })} className="w-64" />
                <Select aria-label="Kind of request" value={f.type} onChange={(e) => set({ type: e.target.value })} className="w-44">
                  <option value="">All requests</option>
                  <option value="expense">Expenditure</option>
                  <option value="request">Invoice requests</option>
                </Select>
                <Select aria-label="Unit" value={f.unit} onChange={(e) => set({ unit: e.target.value })} className="w-56">
                  <option value="">All units</option>
                  {(me?.units ?? []).map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </Select>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={f.closed} onChange={(e) => set({ closed: e.target.checked })} /> Show closed
                </label>
                <label className="flex items-center gap-2 text-sm text-muted">
                  From <Input type="date" aria-label="Raised from" value={f.from} onChange={(e) => set({ from: e.target.value })} className="w-40" />
                </label>
                <label className="flex items-center gap-2 text-sm text-muted">
                  To <Input type="date" aria-label="Raised up to" value={f.to} onChange={(e) => set({ to: e.target.value })} className="w-40" />
                </label>
              </div>
              <SavedViews list="tracker" values={{ ...f, tab }} apply={applyView} />
            </div>

            {chosen.length > 0 && (
              <div className="flex flex-wrap items-center gap-3 border-b border-border bg-surface-2 px-5 py-2 text-sm">
                <span>{chosen.length} selected</span>
                <Button size="sm" variant="secondary" onClick={() => setPicked(new Set())}>
                  Clear
                </Button>
                <Button size="sm" onClick={() => setApproving(true)}>
                  {kinds.length === 1 ? `${kinds[0]} ${chosen.length} request${chosen.length === 1 ? "" : "s"}` : `Approve ${chosen.length} requests`}
                </Button>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted">
                  <tr className="border-b border-border">
                    <th className="px-5 py-2 font-medium">Request</th>
                    <th className="px-3 py-2 font-medium">Unit</th>
                    <th className="px-3 py-2 font-medium">Stage</th>
                    <th className="px-3 py-2 font-medium">Next step</th>
                    <th className="px-3 py-2 text-right font-medium">Amount</th>
                    <th className="px-5 py-2 text-right font-medium">Waiting</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((i) => (
                    <tr
                      key={`${i.type}:${i.id}`}
                      tabIndex={0}
                      onClick={() => open(i)}
                      onKeyDown={(e) => e.key === "Enter" && open(i)}
                      className={cn("cursor-pointer border-b border-border align-top last:border-0 hover:bg-surface-2", i.actionable && "bg-warn-bg/40")}
                    >
                      <td className="px-5 py-3">
                        <div className="flex items-start gap-3">
                          {bulkable(i) && (
                            <input
                              type="checkbox"
                              className="mt-1"
                              aria-label={`Select ${i.number || "this request"} to approve with others`}
                              checked={picked.has(i.id)}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => toggle(i.id, e.target.checked)}
                            />
                          )}
                          <div>
                            <p className="flex flex-wrap items-center gap-2">
                              <Badge tone={i.type === "expense" ? "warn" : "ok"}>{i.type === "expense" ? "Expenditure" : "Invoice"}</Badge>
                              <strong className="whitespace-nowrap">{i.number || "Draft"}</strong>
                            </p>
                            <p className="mt-1">{i.title}</p>
                            <p className="mt-0.5 text-xs text-muted">Raised by {i.mine ? "you" : i.requestedByName || i.requestedBy}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3">{i.unitName}</td>
                      <td className="px-3 py-3">
                        <StageBar item={i} />
                      </td>
                      <td className="px-3 py-3">{i.actionable ? <span className="font-medium text-accent">Your step: {i.nextStep}</span> : <span className="text-muted">{i.nextStep}</span>}</td>
                      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{cedis(i.amount)}</td>
                      <td className="whitespace-nowrap px-5 py-3 text-right">{waiting(i)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length === 0 && <p className="px-5 py-6 text-sm text-muted">{tab === "needs" ? "Nothing needs you right now. When a request reaches your step, it appears here and in your notifications." : "No requests match."}</p>}
          </Card>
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
    </div>
  );
}

function Stat({ label, value, detail, onClick }: { label: string; value: number; detail: string; onClick?: () => void }) {
  const body = (
    <>
      <span className="text-xs text-muted">{label}</span>
      <strong className="mt-1 block text-2xl font-semibold">{value}</strong>
      <span className="text-xs text-muted">{detail}</span>
    </>
  );
  return onClick ? (
    <button type="button" onClick={onClick} className="rounded-lg border border-border bg-surface p-4 text-left hover:border-border-strong">
      {body}
    </button>
  ) : (
    <div className="rounded-lg border border-border bg-surface p-4">{body}</div>
  );
}

/** The request's stages as a bar, with where it is now. */
function StageBar({ item }: { item: TrackerItem }) {
  const last = item.stages.length - 1;
  const lit = item.open || ["paid", "reconciled", "issued"].includes(item.status);
  const bad = ["rejected", "cancelled", "declined"].includes(item.status);
  return (
    <div className="min-w-40">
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
    <Dialog open onOpenChange={(o) => !o && onClose(false)} title={`Approve ${items.length} request${items.length === 1 ? "" : "s"}?`} description={`Together they come to ${cedis(total)}. Each is signed and recorded as if you approved it on its own page.`}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          go.mutate();
        }}
      >
        <ul className="list-disc pl-5 text-sm">
          {items.map((i) => (
            <li key={i.id}>
              {BULK[i.status]![1]} {i.number} · {i.title} · {cedis(i.amount)}
            </li>
          ))}
        </ul>
        <Field label="Comment for each" htmlFor="bulk-decision">
          <Input id="bulk-decision" maxLength={300} value={decision} onChange={(e) => setDecision(e.target.value)} />
        </Field>
        <SignatureField onChange={onSig} />
        {go.error && <p className="text-sm text-danger">{go.error.message}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => onClose(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={go.isPending}>
            Approve and sign
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

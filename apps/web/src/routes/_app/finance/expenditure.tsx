import type { ExpenseAction, ExpenseRequest, ExpenseSummary, ExpenseTemplate, Me, Unit } from "@finance-desk/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Download, Plus, Receipt, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EmptyState, PageBody, PageShell } from "@/components/layout";
import { SavedViews } from "@/components/SavedViews";
import { rememberSignature, SignatureField, type SignatureValue } from "@/components/SignatureField";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { StepModal, type StepModalStep } from "@/components/ui/step-modal";
import { atLeast } from "@/lib/access";
import { api, rememberUnit } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useListKeyboardNav } from "@/lib/keyboard";
import {
  accraToday,
  APPROVALS,
  call,
  cedisPer,
  colleagueLabel,
  fetchBytes,
  ghanaDate,
  ITEM_ROWS,
  lineTotal,
  MAX_ITEMS,
  MISSING_MAP,
  money,
  OPEN_STEPS,
  refOf,
  routeOf,
  savePdf,
  sendFile,
  shrinkImage,
  STATUS_LABEL,
  statusMatches,
  STEP_LEAD,
  STEP_NAME,
  toNumber,
  TYPE_CHOICES,
  type Attachment,
  type BudgetLine,
  type Colleague,
  type Comment,
  type Line,
  type Project,
  type Rates,
  type Settings,
  type StandIn,
  type Supplier,
  type WhtRate,
} from "@/lib/expenses";
import { exportCsv } from "@/lib/export";
import { saveBlob } from "@/lib/platform";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";

type Search = { open?: string; new?: string };
export const Route = createFileRoute("/_app/finance/expenditure")({
  component: Expenditure,
  validateSearch: (s: Record<string, unknown>): Search => ({ open: typeof s.open === "string" && s.open ? s.open : undefined, new: s.new ? "1" : undefined }),
});

type Banner = { text: string; kind: "error" | "ok" | "warn" } | null;
type Filters = { q: string; status: string; from: string; to: string };
const BLANK: Filters = { q: "", status: "", from: "", to: "" };
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What the page reads besides the requests: the unit's register, people, budget and settings. */
function useUnitData(unit: Unit | null, me: Me | undefined) {
  const id = unit?.id ?? "";
  const on = Boolean(id);
  const opts = { enabled: on, staleTime: 5 * 60_000, retry: false } as const;
  const suppliers = useQuery({ queryKey: ["expenses", id, "suppliers"], queryFn: () => call<{ suppliers: Supplier[]; whtRates: WhtRate[] }>("GET", "/api/suppliers", undefined, id).catch(() => ({ suppliers: [], whtRates: [] })), ...opts });
  const colleagues = useQuery({ queryKey: ["expenses", id, "colleagues"], queryFn: () => call<{ people: Colleague[] }>("GET", "/api/colleagues", undefined, id).then((d) => d.people || []).catch(() => []), ...opts });
  const budget = useQuery({ queryKey: ["expenses", id, "budget"], queryFn: () => call<{ lines: BudgetLine[] }>("GET", "/api/budget", undefined, id).then((d) => (d.lines || []).filter((l) => l.kind === "spend")).catch(() => []), ...opts });
  const projects = useQuery({ queryKey: ["expenses", id, "projects"], queryFn: () => call<{ projects: Project[] }>("GET", "/api/projects", undefined, id).then((d) => (d.projects || []).filter((p) => p.active)).catch(() => []), ...opts });
  const settings = useQuery({ queryKey: ["expenses", id, "settings"], queryFn: () => call<Settings>("GET", "/api/settings", undefined, id).catch(() => ({}) as Settings), ...opts });
  const rates = useQuery({ queryKey: ["rates"], queryFn: () => call<Rates>("GET", "/api/rates").catch(() => ({}) as Rates), staleTime: 30 * 60_000, retry: false });
  // Whom I stand in for today, so their sign-offs show a button for me too.
  const email = String(me?.email ?? "").toLowerCase();
  const covering = useQuery({
    queryKey: ["expenses", "stand-ins", email],
    enabled: Boolean(email),
    retry: false,
    queryFn: async () => {
      const today = accraToday();
      const list = (await call<{ standIns: StandIn[] }>("GET", "/api/stand-ins").catch(() => ({ standIns: [] as StandIn[] }))).standIns || [];
      return list.filter((s) => s.state === "active" && s.standIn.toLowerCase() === email && s.startsOn <= today).map((s) => s.person.toLowerCase());
    },
  });
  return {
    suppliers: suppliers.data?.suppliers ?? [],
    whtRates: suppliers.data?.whtRates ?? [],
    colleagues: colleagues.data ?? [],
    budgetLines: budget.data ?? [],
    projects: projects.data ?? [],
    settings: settings.data,
    rates: rates.data,
    covering: covering.data ?? [],
  };
}
type UnitData = ReturnType<typeof useUnitData>;

/** Expenditure requests for the unit the person is working in: the list, a new request, and the request on the form. */
function Expenditure() {
  const me = useMe().data;
  const unit = useCurrentUnit();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const unitId = unit?.id ?? "";
  const canWrite = atLeast(unit, "staff");
  const data = useUnitData(unit, me);

  const list = useQuery({ queryKey: ["expenses", unitId, "list"], enabled: Boolean(unitId), queryFn: () => api("GET /api/expenses", { unit: unitId }), refetchInterval: 60_000 });
  const requests = useMemo(() => list.data?.requests ?? [], [list.data]);
  const refreshList = useCallback(() => qc.invalidateQueries({ queryKey: ["expenses", unitId, "list"] }), [qc, unitId]);

  const [current, setCurrent] = useState<ExpenseRequest | null>(null);
  const [shown, setShown] = useState(0);
  const [banner, setBanner] = useState<Banner>(null);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState<Filters>(BLANK);
  const [wizard, setWizard] = useState<ExpenseRequest | null>(null);
  const [picking, setPicking] = useState(false);
  const [gone, setGone] = useState<{ record: ExpenseRequest; timer: number } | null>(null);
  const saver = useRef<(() => Promise<void>) | null>(null);
  const started = useRef(false);
  const lastUnit = useRef(unitId);

  /** Show a request on the form, as the server has it now. */
  const show = useCallback((r: ExpenseRequest) => {
    setCurrent(r);
    setShown((n) => n + 1);
  }, []);

  const say = useCallback((text: string, kind: NonNullable<Banner>["kind"] = "error") => {
    setBanner({ text, kind });
    if (kind === "ok") setTimeout(() => setBanner((b) => (b?.text === text ? null : b)), 6000);
  }, []);

  /** One thing at a time; a refusal shows in the banner. */
  const guarded = useCallback(
    async (fn: () => Promise<void>) => {
      if (busy) return;
      setBusy(true);
      try {
        await fn();
      } catch (e) {
        say(errText(e));
      } finally {
        setBusy(false);
      }
    },
    [busy, say],
  );

  const saveIfDirty = useCallback(async () => {
    if (saver.current) await saver.current();
  }, []);

  const openRequest = useCallback(
    (id: string) =>
      guarded(async () => {
        if (current && current.id !== id) await saveIfDirty();
        setBanner(null);
        show(await api("GET /api/expenses/:id", { params: { id }, unit: unitId }));
        window.scrollTo({ top: 0 });
      }),
    [current, guarded, saveIfDirty, show, unitId],
  );

  /** A new request, one step at a time. The draft is made first so the requester's details carry over. */
  const startWizard = useCallback(
    () =>
      guarded(async () => {
        await saveIfDirty();
        setBanner(null);
        setWizard(await api("POST /api/expenses", { unit: unitId }));
      }),
    [guarded, saveIfDirty, unitId],
  );

  /** "New request" first asks which part of the organisation it is for, when there is a choice. */
  const writable = (me?.units ?? []).filter((u) => atLeast(u, "staff"));
  const newRequest = () => {
    if (writable.length > 1) setPicking(true);
    else startWizard();
  };
  const pickPart = async (id: string) => {
    setPicking(false);
    if (id === unitId) return startWizard();
    // Another unit: switch to it, and start the request there once the page has loaded it.
    rememberUnit(id);
    await navigate({ to: "/finance/expenditure", search: { new: "1" } });
    location.reload();
  };

  useEffect(() => {
    if (!unitId) return;
    if (lastUnit.current && lastUnit.current !== unitId) {
      saver.current = null;
      setCurrent(null);
      setWizard(null);
      setBanner(null);
      started.current = false;
    }
    lastUnit.current = unitId;
  }, [unitId]);

  // First load: a ?open= link opens that request, ?new=1 starts one, else the latest opens.
  useEffect(() => {
    if (started.current || !unitId || !list.data || !me) return;
    started.current = true;
    if (search.open) {
      navigate({ to: "/finance/expenditure", search: {}, replace: true });
      openRequest(search.open);
    } else if (search.new) {
      navigate({ to: "/finance/expenditure", search: {}, replace: true });
      if (canWrite) startWizard();
    } else if (requests.length && window.matchMedia("(min-width: 1024px)").matches) openRequest(requests[0]!.id); // a phone opens on the list
  }, [unitId, list.data, me, search.open, search.new, requests, navigate, openRequest, startWizard, canWrite]);

  const rows = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    return requests.filter(
      (r) => (!q || [r.number, r.payee, r.purpose, r.status].join(" ").toLowerCase().includes(q)) && statusMatches(f.status, r.status) && (!f.from || String(r.dateSubmitted || "") >= f.from) && (!f.to || String(r.dateSubmitted || "") <= f.to) && r.id !== gone?.record.id,
    );
  }, [requests, f, gone]);
  const { rowProps: expenseRowProps } = useListKeyboardNav({
    items: rows,
    onOpen: (r) => void openRequest(r.id),
    enabled: Boolean(list.data),
  });
  const applyView = useCallback((v: Partial<Filters>) => setF((old) => ({ ...old, ...v })), []);

  const exportRows = async () => {
    const fresh = (await api("GET /api/expenses", { unit: unitId }).catch(() => null))?.requests ?? requests;
    const said = await exportCsv(
      "Expenditure",
      ["Number", "Status", "Payee", "Purpose", "Requested by", "Date submitted", "Amount requested (GHS)"],
      fresh.map((r) => [r.number || "Draft", r.status.charAt(0).toUpperCase() + r.status.slice(1), r.payee, r.purpose, r.requestedBy, r.dateSubmitted || "", r.total]),
      { unit },
    ).catch((e: Error) => `Could not export: ${e.message}`);
    toast(said);
  };

  // Deleting a draft: gone from the screen at once, deleted for real after a few seconds unless undone.
  const deleteDraft = (record: ExpenseRequest) => {
    saver.current = null;
    setCurrent(null);
    setBanner(null);
    const timer = window.setTimeout(async () => {
      setGone(null);
      await api("DELETE /api/expenses/:id", { params: { id: record.id }, unit: unitId }).catch((e: Error) => toast(e.message, "warn"));
      refreshList();
    }, 6000);
    setGone({ record, timer });
  };
  const undoDelete = () => {
    if (!gone) return;
    clearTimeout(gone.timer);
    const id = gone.record.id;
    setGone(null);
    openRequest(id);
  };

  if (!unit) {
    return (
      <PageShell>
        <PageBody maxWidth="3xl" className="py-12">
          <EmptyState icon={<Receipt />} title="No units assigned" description="Your account has no role on any unit yet. Ask an admin to add you." />
        </PageBody>
      </PageShell>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
      {/* Left rail: expenditure request list & filters */}
      <aside aria-label="Requests" className={cn("min-h-0 flex-col overflow-y-auto border-border bg-surface lg:flex lg:w-84 lg:flex-none lg:shrink-0 lg:overflow-hidden lg:border-r", current ? "hidden" : "flex", !current && !gone && "flex-1")}>
        <div className="grid gap-3 border-b border-border p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h1 className="text-lg font-bold tracking-tight text-text">Expenditure</h1>
              <p className="truncate text-xs text-muted">{unit.path?.length ? unit.path.join(" · ") : unit.name}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button size="sm" variant="secondary" onClick={exportRows} title="Export the requests to Excel (CSV)">
                <Download className="h-3.5 w-3.5" />
              </Button>
              <Button size="sm" onClick={newRequest} disabled={!canWrite || busy}>
                <Plus className="h-3.5 w-3.5" /> New
              </Button>
            </div>
          </div>

          <Input type="search" aria-label="Find a request" placeholder="Search ref, payee, purpose…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} className="h-9 text-sm" />
          <div className="grid grid-cols-3 gap-1.5">
            <Select aria-label="Status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} className="h-8 text-xs">
              <option value="">All statuses</option>
              <option value="draft">Draft</option>
              <option value="returned">Returned</option>
              <option value="open">In approval</option>
              <option value="paid">Paid</option>
              <option value="closed">Closed</option>
            </Select>
            <Input type="date" aria-label="From date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} className="h-8 text-xs" />
            <Input type="date" aria-label="To date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} className="h-8 text-xs" />
          </div>
          <SavedViews list="expenditure" values={f} apply={applyView} />
        </div>

        <div role="list" className="divide-y divide-border lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
          {list.isLoading && <p className="p-4 text-sm text-muted">Loading…</p>}
          {list.error && <p className="p-4 text-sm text-danger">{list.error.message}</p>}
          {list.data && !rows.length && (
            <div className="p-3">
              <EmptyState compact title={requests.length ? "No request matches" : "No requests yet"} description={requests.length ? "Try adjusting your search or filters." : "Create a new expenditure request to get started."} />
            </div>
          )}
          {rows.map((r, idx) => (
            <ListItem key={r.id} r={r} current={current?.id === r.id} onOpen={() => openRequest(r.id)} kbProps={expenseRowProps(idx)} />
          ))}
        </div>
      </aside>

      {/* Right pane: expenditure sheet */}
      <main className={cn("min-h-0 flex-col overflow-hidden bg-bg lg:flex lg:flex-1", current ? "flex flex-1" : gone ? "flex shrink-0" : "hidden")}>
        {gone && (
          <div className="shrink-0 px-4 pt-4 md:px-6 lg:px-8">
            <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 rounded-lg border border-border bg-surface px-4 py-2.5 text-sm shadow-xs" role="status">
              <span>Deleted the draft{gone.record.payee ? ` for ${gone.record.payee}` : ""}.</span>
              <Button size="sm" variant="secondary" onClick={undoDelete}>
                Undo
              </Button>
            </div>
          </div>
        )}
        {current ? (
          <RequestView
            key={`${current.id}:${shown}`}
            record={current}
            me={me}
            unit={unit}
            data={data}
            requests={requests}
            banner={banner}
            say={say}
            clearBanner={() => setBanner(null)}
            busy={busy}
            guarded={guarded}
            saver={saver}
            onSaved={(r) => {
              setCurrent(r);
              refreshList();
            }}
            onShow={(r) => {
              show(r);
              refreshList();
            }}
            onDelete={deleteDraft}
            onBack={() =>
              void guarded(async () => {
                await saveIfDirty();
                setCurrent(null);
              })
            }
          />
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6 lg:p-8">
            <div className="mx-auto mt-10 max-w-md space-y-3">
              {banner && <BannerLine banner={banner} />}
              <EmptyState
                icon={<Receipt />}
                title="No request open"
                description="Pick a request from the list or start a new one. Centra prints it on the official expenditure form with this unit's brand."
                action={
                  <Button size="sm" onClick={newRequest} disabled={!canWrite || busy}>
                    <Plus className="h-3.5 w-3.5" /> New request
                  </Button>
                }
              />
            </div>
          </div>
        )}
      </main>

      {picking && (
        <Dialog
          open
          size="sm"
          onOpenChange={(o) => !o && setPicking(false)}
          title="Which part of the organisation is it for?"
          description="The request is raised, numbered and paid in that unit."
          footer={
            <div className="flex w-full justify-end">
              <Button variant="secondary" onClick={() => setPicking(false)}>
                Cancel
              </Button>
            </div>
          }
        >
          <div className="grid gap-2">
            {writable.map((u) => (
              <Button key={u.id} variant={u.id === unitId ? "primary" : "secondary"} onClick={() => pickPart(u.id)} className="justify-start">
                {u.path?.length ? u.path.join(" · ") : u.name}
              </Button>
            ))}
          </div>
        </Dialog>
      )}

      {wizard && me && (
        <NewRequestWizard
          record={wizard}
          me={me}
          unit={unit}
          data={data}
          requests={requests}
          onDone={async (saved, how) => {
            setWizard(null);
            if (saved) {
              show(saved);
              if (how === "finish") say("Here is your request on the form. Change anything, add receipts under Files, then submit it.", "ok");
            } else {
              // Closed without finishing: the empty draft goes, so the list stays clean.
              await api("DELETE /api/expenses/:id", { params: { id: wizard.id }, unit: unitId }).catch(() => undefined);
            }
            refreshList();
          }}
        />
      )}
    </div>
  );
}

function ListItem({ r, current, onOpen, kbProps }: { r: ExpenseSummary; current: boolean; onOpen: () => void; kbProps?: Record<string, unknown> }) {
  return (
    <button
      type="button"
      {...kbProps}
      role="listitem"
      aria-current={current}
      onClick={onOpen}
      className={cn(
        "grid w-full gap-1 border-l-3 border-l-transparent px-4 py-3 text-left transition-colors hover:bg-surface-2",
        current && "border-l-accent bg-surface-2",
      )}
    >
      <span className="flex items-center justify-between gap-2">
        <strong>{refOf(r)}</strong>
        <span className="tabular-nums">{r.total ? `GHS ${money(Number(r.total))}` : ""}</span>
      </span>
      <span className="truncate text-xs text-muted">{[ghanaDate(r.dateSubmitted), r.payee, r.purpose].filter(Boolean).join(" · ") || "Empty draft"}</span>
      <span>
        <StatusBadge status={r.status} />
      </span>
    </button>
  );
}

function StatusBadge({ status }: { status: string }) {
  const tone = ["paid", "reconciled"].includes(status) ? "ok" : ["rejected", "cancelled"].includes(status) ? "danger" : status === "draft" ? "neutral" : "warn";
  return <Badge tone={tone}>{STATUS_LABEL[status] || status}</Badge>;
}

function BannerLine({ banner }: { banner: NonNullable<Banner> }) {
  return (
    <p role="alert" className={cn("mt-3 rounded-md px-3 py-2 text-sm", banner.kind === "ok" ? "bg-success-bg text-success" : banner.kind === "warn" ? "bg-warn-bg text-warn" : "bg-danger-bg text-danger")}>
      {banner.text}
    </p>
  );
}

// ---- The request on the form --------------------------------------------------------------

type Approval = { name: string; decision: string; date: string };
type Form = {
  types: string[];
  typeOther: string;
  dateSubmitted: string;
  department: string;
  project: string;
  requester: string;
  lineManager: string;
  lineManagerEmail: string;
  supplierId: string;
  payee: string;
  dateRequired: string;
  reason: string;
  paymentRoute: string;
  budgetLine: string;
  documents: string;
  missingEvidence: string;
  items: Line[];
  approvals: Record<string, Approval>;
};
const TEXT_FIELDS = ["typeOther", "dateSubmitted", "department", "project", "requester", "lineManager", "lineManagerEmail", "supplierId", "payee", "dateRequired", "reason", "paymentRoute", "budgetLine", "documents", "missingEvidence"] as const;

function formOf(r: ExpenseRequest): Form {
  const raw = r as Record<string, unknown>;
  const items = (r.items || []).map((i) => ({ description: i.description || "", qty: i.qty || "", unit: i.unit || "" }));
  while (items.length < ITEM_ROWS) items.push({ description: "", qty: "", unit: "" });
  const approvals = Object.fromEntries(APPROVALS.map(([key]) => {
    const b = ((raw.approvals as Record<string, Partial<Approval>> | undefined) || {})[key] || {};
    return [key, { name: b.name || "", decision: b.decision || "", date: b.date || "" }];
  }));
  const form = { types: [...(r.types || [])], items, approvals } as Form;
  for (const k of TEXT_FIELDS) form[k] = String(raw[k] ?? "");
  return form;
}

/** What a save sends: the fields, lines without thousands separators, and the stamp it was opened at. */
function bodyOf(form: Form, record: ExpenseRequest) {
  return {
    ...Object.fromEntries(TEXT_FIELDS.map((k) => [k, form[k]])),
    types: form.types,
    expectedUpdatedAt: record.updatedAt || undefined,
    items: form.items.map((i) => ({ description: i.description, qty: i.qty.replace(/,/g, "").trim(), unit: i.unit.replace(/,/g, "").trim() })),
    approvals: form.approvals,
  };
}

type ViewProps = {
  record: ExpenseRequest;
  me: Me | undefined;
  unit: Unit;
  data: UnitData;
  requests: ExpenseSummary[];
  banner: Banner;
  say: (text: string, kind?: NonNullable<Banner>["kind"]) => void;
  clearBanner: () => void;
  busy: boolean;
  guarded: (fn: () => Promise<void>) => Promise<void>;
  saver: React.MutableRefObject<(() => Promise<void>) | null>;
  onSaved: (r: ExpenseRequest) => void;
  onShow: (r: ExpenseRequest) => void;
  onDelete: (r: ExpenseRequest) => void;
  onBack: () => void;
};

function RequestView({ record, me, unit, data, requests, banner, say, clearBanner, busy, guarded, saver, onSaved, onShow, onDelete, onBack }: ViewProps) {
  const qc = useQueryClient();
  const unitId = unit.id;
  const canWrite = atLeast(unit, "staff");
  const editable = record.status === "draft" || record.status === "returned";
  const [form, setForm] = useState<Form>(() => formOf(record));
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState("Saved");
  const [missing, setMissing] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<"copy" | "template" | null>(null);
  const edits = useRef(0);
  const latest = useRef({ form, record });
  latest.current = { form, record };
  const saving = useRef(false);

  const change = (patch: Partial<Form>) => {
    setForm((old) => ({ ...old, ...patch }));
    edits.current += 1;
    setDirty(true);
    setSaveState("Unsaved changes");
    setMissing((m) => {
      const next = new Set(m);
      for (const k of Object.keys(patch)) next.delete(k);
      return next;
    });
  };

  /** Save now; the page shows the saved request. */
  const save = useCallback(async () => {
    const r = await api("PUT /api/expenses/:id", { params: { id: latest.current.record.id }, body: bodyOf(latest.current.form, latest.current.record), unit: unitId });
    onShow(r);
    return r;
  }, [onShow, unitId]);

  // Other actions save unsaved edits first.
  useEffect(() => {
    saver.current = dirty && canWrite && editable ? async () => void (await save()) : null;
    return () => {
      saver.current = null;
    };
  }, [dirty, canWrite, editable, save, saver]);

  // Drafts and returned requests save themselves a few seconds after the last change.
  useEffect(() => {
    if (!dirty || !editable || !canWrite) return;
    const timer = setTimeout(async function autosave() {
      if (saving.current || busy) return;
      if (document.querySelector("[role=dialog]")) return void setTimeout(autosave, 2500);
      const at = edits.current;
      saving.current = true;
      setSaveState("Saving…");
      try {
        const r = await api("PUT /api/expenses/:id", { params: { id: latest.current.record.id }, body: bodyOf(latest.current.form, latest.current.record), unit: unitId });
        // Keep what is on screen (the person may still be typing); take the saved version's stamp.
        onSaved(r);
        if (edits.current === at) {
          setDirty(false);
          setSaveState("Saved");
        } else setSaveState("Unsaved changes");
      } catch (e) {
        setSaveState("Not saved");
        say(errText(e));
      } finally {
        saving.current = false;
      }
    }, 2500);
    return () => clearTimeout(timer);
  }, [form, dirty, editable, canWrite, busy, onSaved, say, unitId]);

  // Leaving with unsaved edits asks first; Ctrl+S saves.
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => {
      if (dirty && editable) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (canWrite && editable)
          guarded(async () => {
            clearBanner();
            await save();
          });
      }
    };
    addEventListener("beforeunload", leave);
    document.addEventListener("keydown", key);
    return () => {
      removeEventListener("beforeunload", leave);
      document.removeEventListener("keydown", key);
    };
  }, [dirty, editable, canWrite, guarded, clearBanner, save]);

  // Who else has it open.
  const presence = usePresence(record.id, editable, unitId);

  const submit = () =>
    guarded(async () => {
      clearBanner();
      const saved = await save();
      let sent: ExpenseRequest;
      try {
        sent =
          saved.status === "returned"
            ? await api("POST /api/expenses/:id/act", { params: { id: saved.id }, body: { action: "submit", opsRequired: false }, unit: unitId })
            : await api("POST /api/expenses/:id/submit", { params: { id: saved.id }, body: {}, unit: unitId });
      } catch (e) {
        const lower = errText(e).toLowerCase();
        setMissing(new Set(MISSING_MAP.filter(([word]) => lower.includes(word)).map(([, field]) => field)));
        throw e;
      }
      onShow(sent);
      say(`${refOf(sent)} submitted. Save the PDF to print or send it for approval.`, "ok");
    });

  const pdf = () =>
    guarded(async () => {
      clearBanner();
      const r = dirty && canWrite && editable ? await save() : record;
      say(await savePdf(r, unit, data.settings), "ok");
    });

  const duplicate = () =>
    guarded(async () => {
      if (dirty && canWrite && editable) await save();
      const copy = await api("POST /api/expenses/:id/duplicate", { params: { id: record.id }, unit: unitId });
      onShow(copy);
      say("Copied into a new draft. Check the dates and amounts.", "ok");
    });

  const pickSupplier = (id: string) => {
    const x = data.suppliers.find((s) => s.id === id);
    const patch: Partial<Form> = { supplierId: id };
    if (x) {
      patch.payee = x.name;
      const route = routeOf(x);
      if (route && !form.paymentRoute) patch.paymentRoute = route;
    }
    change(patch);
  };
  const pickManager = (email: string) => {
    const p = data.colleagues.find((x) => x.email === email);
    change({ lineManagerEmail: email, lineManager: p ? `${p.name || p.email}${p.title ? `, ${p.title}` : ""}` : "" });
  };

  const setLine = (i: number, patch: Partial<Line>) => change({ items: form.items.map((l, n) => (n === i ? { ...l, ...patch } : l)) });
  const grand = form.items.reduce<{ sum: number; bad: boolean; any: boolean }>(
    (t, l) => {
      if (Number.isNaN(toNumber(l.qty)) || Number.isNaN(toNumber(l.unit))) return { ...t, bad: true };
      const v = lineTotal(l);
      return v === null ? t : { sum: t.sum + v, bad: t.bad, any: true };
    },
    { sum: 0, bad: false, any: false },
  );
  const copyLines = (lines: Line[]) => {
    const keep = form.items.filter((l) => l.description.trim() || l.qty.trim() || l.unit.trim());
    const all = [...keep, ...lines].slice(0, MAX_ITEMS);
    while (all.length < ITEM_ROWS) all.push({ description: "", qty: "", unit: "" });
    change({ items: all });
    say(`Copied ${Math.min(lines.length, MAX_ITEMS - keep.length)} line${lines.length === 1 ? "" : "s"}. Check the amounts.`, "ok");
  };

  const locked = !editable || !canWrite;
  const ring = (name: string) => (missing.has(name) ? "border-danger ring-1 ring-danger" : "");
  const me_ = String(me?.email ?? "").toLowerCase();
  const managers = data.colleagues.filter((p) => String(p.email).toLowerCase() !== me_);
  const raw = record as Record<string, unknown>;
  const cc = raw.costCentre as { message: string; over?: boolean } | undefined;
  const check = record.budgetCheck as { found?: boolean; message: string; over?: boolean; control?: string } | null | undefined;
  const history = ((record.steps as { step?: string; status?: string; on?: string }[] | undefined) || (raw.history as { step?: string; status?: string; on?: string }[] | undefined) || [])
    .map((h) => `${h.step || STATUS_LABEL[h.status || ""] || h.status}${h.on ? ` ${ghanaDate(h.on)}` : ""}`)
    .join(" → ");
  const count = form.items.length;

  const stages = [
    ["draft", "Draft"],
    ["endorsement", "Endorsement"],
    ["ops", "Ops review"],
    ["verification", "Verification"],
    ["authorisation", "Authorisation"],
    ["paid", "Paid"],
  ] as const;
  const stageIdx = stages.findIndex(([k]) => k === record.status);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6 xl:p-8">
      <div className="mx-auto grid max-w-4xl gap-5">
        {/* Action toolbar (scrolls naturally with the sheet) */}
        <div className="rounded-xl border border-border bg-surface px-5 py-3.5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Button type="button" size="sm" variant="ghost" className="-ml-2 shrink-0 lg:hidden" onClick={onBack} aria-label="Back to list">
              <ArrowLeft className="h-4 w-4" aria-hidden />
            </Button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="font-mono text-base text-text">{refOf(record)}</strong>
                <StatusBadge status={record.status} />
                <span aria-live="polite" className={cn("text-xs", dirty ? "text-warn" : "text-muted")}>
                  {saveState ? `· ${saveState}` : ""}
                </span>
              </div>
              {presence && <p className="mt-0.5 text-xs text-warn">{presence}</p>}
            </div>
          </div>
          <div className="cx-actions flex flex-wrap items-center gap-2">
            {editable && canWrite && (
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  guarded(async () => {
                    clearBanner();
                    await save();
                  })
                }
              >
                Save
              </Button>
            )}
            {editable && canWrite && (
              <Button size="sm" onClick={submit} disabled={busy}>
                {record.status === "returned" ? "Submit again" : "Submit request"}
              </Button>
            )}
            <Button size="sm" variant="secondary" onClick={pdf} disabled={busy}>
              Save PDF
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setDialog("template")} disabled={busy}>
              Template
            </Button>
            <Button size="sm" variant="secondary" onClick={duplicate} disabled={busy || !canWrite}>
              Duplicate
            </Button>
            {record.status === "draft" && canWrite && (
              <Button size="sm" variant="danger" onClick={() => onDelete(record)} disabled={busy}>
                Delete
              </Button>
            )}
          </div>
          </div>
        </div>

        {/* Expenditure sheet body */}
        <div className="mx-auto grid max-w-4xl gap-5">
      {banner && <BannerLine banner={banner} />}

      {/* Horizontal approval progress */}
      {!["rejected", "cancelled"].includes(record.status) && (
        <ol className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-border bg-surface px-4 py-3" aria-label="Approval stages">
          {stages.map(([key, label], idx) => {
            const done = record.status === "reconciled" || (stageIdx >= 0 && idx < stageIdx) || (record.status === "paid" && key === "paid");
            const active = record.status === key;
            return (
              <li key={key} className="flex items-center gap-2 text-xs">
                <span
                  className={cn(
                    "grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] font-bold",
                    done ? "bg-success-bg text-success" : active ? "bg-accent text-white" : "bg-surface-2 text-muted",
                  )}
                >
                  {done ? "✓" : idx + 1}
                </span>
                <span className={cn("whitespace-nowrap", active ? "font-semibold text-text" : "text-muted")}>{label}</span>
              </li>
            );
          })}
        </ol>
      )}

      {/* Main Expenditure Document Card */}
      <Card className="p-5 shadow-sm md:p-8">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">{data.settings?.serviceOf ? `${unit.name}, a service of ${data.settings.serviceOf}` : data.settings?.legalName || unit.name}</p>
            <h2 className="mt-1 text-xl font-bold tracking-tight text-text">Internal Expenditure Request &amp; Approval</h2>
          </div>
          <div className="grid justify-items-end gap-1">
            <strong className="font-mono text-lg text-text">{refOf(record)}</strong>
            <StatusBadge status={record.status} />
          </div>
        </header>

        <fieldset disabled={locked} className="mt-6 grid gap-6">
          <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border bg-surface-2/60 p-3.5 text-sm", ring("types"))}>
            <span className="text-xs font-semibold uppercase tracking-wider text-muted">Transaction type</span>
            {TYPE_CHOICES.map(([value, title]) => (
              <label key={value} className="flex items-center gap-1.5">
                <input type="checkbox" checked={form.types.includes(value)} onChange={(e) => change({ types: TYPE_CHOICES.map(([v]) => v).filter((v) => (v === value ? e.target.checked : form.types.includes(v))) })} />
                {value === "other" ? "Other:" : title}
              </label>
            ))}
            <Input aria-label="Other transaction type" maxLength={60} value={form.typeOther} onChange={(e) => change({ typeOther: e.target.value })} className={cn("h-8 w-full sm:w-48", ring("typeOther"))} />
          </div>

          <div className="grid gap-4 rounded-lg border border-border bg-surface-2/40 p-4 xl:grid-cols-2 [&>*]:min-w-0">
            <Field label="Request reference" htmlFor="x-ref">
              <Input id="x-ref" readOnly tabIndex={-1} value={refOf(record)} />
            </Field>
            <Field label="Date submitted" htmlFor="x-date-submitted">
              <Input id="x-date-submitted" type="date" value={form.dateSubmitted} onChange={(e) => change({ dateSubmitted: e.target.value })} />
            </Field>
            <Field label="Department / component *" htmlFor="x-department">
              <Input id="x-department" value={form.department} onChange={(e) => change({ department: e.target.value })} className={ring("department")} />
            </Field>
            <Field label="Cost centre or project *" htmlFor="x-project" hint={cc?.message}>
              <Input id="x-project" list="x-project-list" maxLength={200} placeholder="Choose from the list, e.g. GIL-MKT" value={form.project} onChange={(e) => change({ project: e.target.value })} className={cn(cc?.over && "border-warn")} />
              <datalist id="x-project-list">
                {data.projects.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name}
                  </option>
                ))}
              </datalist>
            </Field>
            <Field label="Requesting officer / position *" htmlFor="x-requester">
              <Input id="x-requester" placeholder="Name, position" value={form.requester} onChange={(e) => change({ requester: e.target.value })} className={ring("requester")} />
            </Field>
            <Field label="Your line manager *" htmlFor="x-manager" hint="They approve it first, and decide whether the Company MD must also see it.">
              <Select id="x-manager" value={form.lineManagerEmail} onChange={(e) => pickManager(e.target.value)}>
                <option value="">Choose your line manager</option>
                {form.lineManagerEmail && !managers.some((p) => p.email === form.lineManagerEmail) && <option value={form.lineManagerEmail}>{form.lineManager || form.lineManagerEmail}</option>}
                {managers.map((p) => (
                  <option key={p.email} value={p.email}>
                    {colleagueLabel(p)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Supplier from the register"
              htmlFor="x-supplier"
              hint="Pick a registered supplier to bring in their TIN, bank or MoMo details and withholding tax rate. Finance then deducts the right withholding tax, issues the certificate, and the payment shows on that supplier's account."
            >
              <Select id="x-supplier" value={form.supplierId} onChange={(e) => pickSupplier(e.target.value)}>
                <option value="">One-off payee (not in the register)</option>
                {data.suppliers.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.tin ? `${x.name} (${x.tin})` : x.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Payee / intended recipient *" htmlFor="x-payee">
              <Input id="x-payee" value={form.payee} onChange={(e) => change({ payee: e.target.value })} className={ring("payee")} />
            </Field>
            <Field label="Date funds required *" htmlFor="x-date-required">
              <Input id="x-date-required" type="date" value={form.dateRequired} onChange={(e) => change({ dateRequired: e.target.value })} className={ring("dateRequired")} />
            </Field>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Expenditure details</h3>
            <div className="cx-actions flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" disabled={count >= MAX_ITEMS} onClick={() => change({ items: [...form.items, { description: "", qty: "", unit: "" }] })}>
                Add a line
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setDialog("copy")}>
                Copy lines
              </Button>
            </div>
          </div>
          <div className={cn("overflow-x-auto rounded-lg border border-border", ring("items"))}>
            <table className="w-full min-w-[520px] text-sm">
              <thead className="bg-surface-2 text-left text-xs uppercase tracking-wider text-muted">
                <tr className="border-b border-border">
                  <th className="px-3 py-2.5 font-semibold">Description / purpose</th>
                  <th className="w-24 px-3 py-2.5 text-right font-semibold">Qty</th>
                  <th className="w-32 px-3 py-2.5 text-right font-semibold">Unit (GHS)</th>
                  <th className="w-32 px-3 py-2.5 text-right font-semibold">Total (GHS)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {form.items.map((l, i) => {
                  const total = lineTotal(l);
                  const badQ = Number.isNaN(toNumber(l.qty));
                  const badU = Number.isNaN(toNumber(l.unit));
                  return (
                    <tr key={i}>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1">
                          <Input aria-label={`Line ${i + 1} description`} value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} className="h-9" />
                          {i >= ITEM_ROWS && (
                            <button type="button" aria-label={`Remove line ${i + 1}`} className="rounded p-1 text-muted hover:text-danger" onClick={() => change({ items: form.items.filter((_, n) => n !== i) })}>
                              <X className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <Input inputMode="decimal" aria-label={`Line ${i + 1} quantity`} value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} className={cn("h-9 text-right", badQ && "border-danger")} />
                      </td>
                      <td className="px-3 py-2">
                        <Input inputMode="decimal" aria-label={`Line ${i + 1} unit price in GHS`} value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })} className={cn("h-9 text-right", badU && "border-danger")} />
                      </td>
                      <td className="px-3 py-2 text-right font-medium tabular-nums">{badQ || badU ? "?" : total === null ? "—" : money(total)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="border-t-2 border-border bg-surface-2">
                <tr>
                  <th colSpan={3} className="px-3 py-2.5 text-left font-semibold">
                    Total requested
                  </th>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right text-base font-bold tabular-nums">GHS {grand.bad ? "check the numbers" : grand.any ? money(grand.sum) : "0.00"}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="text-xs text-muted">
            {count > ITEM_ROWS
              ? `${count} lines. The printed form shows the first ${ITEM_ROWS - 1} and a total for the rest, with every line on a schedule page.`
              : `Add more lines if you need them (up to ${MAX_ITEMS}). Past ${ITEM_ROWS}, the printed form adds a schedule page.`}
          </p>

          <h3 className="border-t border-border pt-5 text-xs font-semibold uppercase tracking-wider text-muted">Business purpose and evidence</h3>
          <Field label="Reason for request, how it supports approved work and any urgency *" htmlFor="x-reason">
            <textarea id="x-reason" rows={3} value={form.reason} onChange={(e) => change({ reason: e.target.value })} className={cn(AREA, ring("reason"))} />
          </Field>
          <div className="grid gap-4 xl:grid-cols-2 [&>*]:min-w-0">
            <Field label="Payment route / account details" htmlFor="x-route">
              <textarea id="x-route" rows={2} placeholder="e.g. MoMo number (name), or bank and account" value={form.paymentRoute} onChange={(e) => change({ paymentRoute: e.target.value })} className={AREA} />
            </Field>
            <Field
              label="Budget line / funding source"
              htmlFor="x-budget"
              hint={check ? (check.found ? `${check.message}${check.over && check.control === "block" ? " It cannot be submitted or authorised until the budget allows it." : ""}` : `${check.message} It will not count against a budget line.`) : undefined}
            >
              <Input id="x-budget" list="x-budget-lines" maxLength={200} placeholder="Choose a line from this year's budget" value={form.budgetLine} onChange={(e) => change({ budgetLine: e.target.value })} className={cn(check?.over && "border-warn")} />
              <datalist id="x-budget-lines">
                {data.budgetLines.map((l) => (
                  <option key={l.name} value={l.name}>{`${l.name} (GHS ${money(Number(l.left))} left this year)`}</option>
                ))}
              </datalist>
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <span className="font-medium">Supporting documents</span>
            {[
              ["attached", "Attached"],
              ["pending", "Pending"],
              ["not_available", "Not available (explain below)"],
              ["", "Not stated"],
            ].map(([value, title]) => (
              <label key={value} className="flex items-center gap-1.5">
                <input type="radio" name="x-documents" checked={form.documents === value} onChange={() => change({ documents: value! })} /> {title}
              </label>
            ))}
          </div>
          <Field label="Missing evidence, explanation or other information" htmlFor="x-missing">
            <textarea id="x-missing" rows={2} value={form.missingEvidence} onChange={(e) => change({ missingEvidence: e.target.value })} className={cn(AREA, ring("missingEvidence"))} />
          </Field>
          <p className="text-xs text-muted">The expenditure must be authorised before the Company incurs an obligation or releases funds.</p>
        </fieldset>
      </Card>

      <StepPanel record={record} me={me} unit={unit} data={data} busy={busy} guarded={guarded} onShow={onShow} qc={qc} />
      <AdvancePanel record={record} unit={unit} onShow={onShow} guarded={guarded} />
      <FilesPanel record={record} unit={unit} beforeUpload={async () => void (dirty && canWrite && editable && (await save()))} onChange={async () => onShow(await api("GET /api/expenses/:id", { params: { id: record.id }, unit: unitId }))} />
      <CommentsPanel record={record} unit={unit} />

      <details className="rounded-lg border border-border bg-surface p-4" open={!editable}>
        <summary className="cursor-pointer">
          <span className="font-medium">Steps already taken</span>
          <small className="ml-2 text-muted">Endorsement, review, finance and payment are recorded above. This block is the printout of those steps.</small>
        </summary>
        <fieldset disabled={locked} className="mt-4 grid gap-4 xl:grid-cols-2 [&>*]:min-w-0">
          {APPROVALS.map(([key, title, role]) => (
            <div key={key} className="grid gap-2">
              <h4 className="font-medium" title={role}>
                {title}
              </h4>
              {(
                [
                  ["name", "Name / position", "text"],
                  ["decision", "Decision / remarks", "text"],
                  ["date", "Date", "date"],
                ] as const
              ).map(([field, label, type]) => (
                <Field key={field} label={label} htmlFor={`x-${key}-${field}`}>
                  <Input id={`x-${key}-${field}`} type={type} value={form.approvals[key]?.[field] ?? ""} onChange={(e) => change({ approvals: { ...form.approvals, [key]: { ...form.approvals[key]!, [field]: e.target.value } } })} />
                </Field>
              ))}
            </div>
          ))}
        </fieldset>
        <Signatures record={record} />
      </details>
      {history && <p className="text-xs text-muted">History: {history}</p>}
        </div>
      </div>

      {dialog === "copy" && (
        <CopyLinesDialog
          requests={requests.filter((r) => r.id !== record.id)}
          unitId={unitId}
          onClose={(lines) => {
            setDialog(null);
            if (lines) copyLines(lines);
          }}
        />
      )}
      {dialog === "template" && (
        <TemplateDialog
          suggested={form.payee}
          request={bodyOf(form, record)}
          unitId={unitId}
          onClose={(done) => {
            setDialog(null);
            if (done) say(done.replaced ? `Updated the template ${done.name}.` : `Saved the template ${done.name}. Choose it when you start a new request.`, "ok");
          }}
        />
      )}
    </div>
  );
}

const AREA = "w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm text-text focus:border-accent focus:outline-none disabled:opacity-70";

/** Who else has this request open, refreshed every 20 seconds while the page is visible. */
function usePresence(id: string, editing: boolean, unitId: string) {
  const [text, setText] = useState("");
  useEffect(() => {
    let alive = true;
    const beat = async () => {
      if (document.hidden) return;
      try {
        const r = await call<{ others: { name: string; editing: boolean }[] }>("POST", "/api/presence", { kind: "expense", id, editing }, unitId);
        if (!alive) return;
        setText(r.others.length ? r.others.map((o) => `${o.name} ${o.editing ? "is editing this now" : "also has this open"}`).join(" · ") + (editing && r.others.some((o) => o.editing) ? ". Agree who changes it, so one of you does not overwrite the other." : "") : "");
      } catch {
        /* never get in the way */
      }
    };
    beat();
    const timer = setInterval(beat, 20_000);
    return () => {
      alive = false;
      clearInterval(timer);
      call("POST", "/api/presence", { kind: "expense", id, leaving: true }, unitId).catch(() => undefined);
    };
  }, [id, editing, unitId]);
  return text;
}

// ---- The step panel -----------------------------------------------------------------------

const SIGNED = new Set<ExpenseAction>(["endorse", "review", "verify", "authorise", "signOff"]);
const GO: Record<string, ExpenseAction> = { endorsement: "endorse", ops: "review", verification: "verify", authorisation: "authorise", payment: "pay" };
type Tier = { label: string; over: number | string; approvers: string[]; approverNames?: string[] };
type Given = { tier: string; decision: string; by: string; onBehalfOf?: string; on: string };

function StepPanel({ record, me, unit, data, busy, guarded, onShow, qc }: { record: ExpenseRequest; me: Me | undefined; unit: Unit; data: UnitData; busy: boolean; guarded: (fn: () => Promise<void>) => Promise<void>; onShow: (r: ExpenseRequest) => void; qc: ReturnType<typeof useQueryClient> }) {
  const status = record.status;
  const raw = record as Record<string, unknown>;
  const email = String(me?.email ?? "").toLowerCase();
  const own = String(record.requestedBy || "").toLowerCase() === email;
  const finance = atLeast(unit, "finance");
  const approver = atLeast(unit, "approver") && !own;
  const open = OPEN_STEPS.includes(status);
  const mine = status === "endorsement" || status === "ops" ? approver : ["verification", "authorisation", "payment"].includes(status) ? finance : false;
  const needed = (status === "authorisation" ? (record.signoffsNeeded as Tier[] | undefined) || [] : []) as Tier[];
  const given = ((record.signoffs as Given[] | undefined) || []) as Given[];
  const supplier = data.suppliers.find((x) => x.id === raw.supplierId);
  const usual = supplier ? data.whtRates.find((r) => r.code === supplier.whtCode) : undefined;
  const totals = raw.totals as { requested?: string } | undefined;

  const [decision, setDecision] = useState("");
  const [ops, setOps] = useState(false);
  const [amount, setAmount] = useState(status === "authorisation" ? totals?.requested || "" : "");
  const [pay, setPay] = useState({ recipient: record.payee || "", method: "", date: new Date().toISOString().slice(0, 10), amount: String(record.approvedAmount || ""), voucher: "", whtRate: usual ? String(usual.rate) : "0", inputVat: "" });
  const [paper, setPaper] = useState("");
  const [sig, setSig] = useState<SignatureValue>({ dataUrl: "", keep: false });
  const [sigKey, setSigKey] = useState(0);
  const onSig = useCallback((v: SignatureValue) => setSig(v), []);

  // The supplier's usual withholding arrives with the register; finance can change it.
  useEffect(() => {
    if (usual) setPay((p) => (p.whtRate === "0" ? { ...p, whtRate: String(usual.rate) } : p));
  }, [usual]);

  if (!open) return null;

  const take = (action: ExpenseAction, extra: Record<string, unknown> = {}) =>
    guarded(async () => {
      const signature = SIGNED.has(action) ? sig.dataUrl : "";
      if (SIGNED.has(action) && !signature) throw new Error("Sign in the box before you take this step.");
      const body: Record<string, unknown> = { action, decision, opsRequired: ops, signature, ...extra };
      if (action === "authorise") body.approvedAmount = amount;
      if (action === "pay") body.payment = pay;
      if (action === "addEvidence") body.evidence = { name: paper, note: "" };
      const saved = await api("POST /api/expenses/:id/act", { params: { id: record.id }, body: body as never, unit: unit.id });
      if (signature) {
        await rememberSignature(qc, signature, sig.keep);
        setSigKey((k) => k + 1);
      }
      setDecision("");
      qc.invalidateQueries({ queryKey: ["tracker"] });
      onShow(saved);
    });

  const gross = Number(String(pay.amount).replaceAll(",", "")) || 0;
  const rate = Number(pay.whtRate) || 0;
  const withheld = Math.round(gross * rate) / 100;
  const who = status === "endorsement" && record.lineManagerEmail ? ` Waiting for ${String(raw.lineManager || record.lineManagerEmail)}.` : status === "ops" && record.mdEmail ? ` Waiting for the Company MD (${record.mdEmail}).` : "";
  const cc = raw.costCentre as { over?: boolean } | undefined;
  const overNote = status === "endorsement" && cc?.over ? " It is over its cost centre's budget, so it will go to the Company MD." : "";
  const canSign = (t: Tier) => !own && t.approvers.some((a) => a.toLowerCase() === email || data.covering.includes(a.toLowerCase()));
  const signing = (mine && !needed.length) || needed.some(canSign);
  const evidence = ((record.evidence as { name: string }[] | undefined) || []).map((e) => e.name).join(", ");

  return (
    <Card className="grid gap-4 p-6">
      <div>
        <h2 className="text-lg font-semibold">{STATUS_LABEL[status] || status}</h2>
        <p className="mt-1 text-sm text-muted">{`${STEP_LEAD[status] || ""}${who}${overNote}`}</p>
      </div>
      {(needed.length > 0 || given.length > 0) && (
        <div className="grid gap-2 rounded-md border border-border p-3 text-sm">
          <p className="font-medium">{needed.length ? "Its amount needs these sign-offs before finance authorises it." : "Sign-offs given"}</p>
          {given.map((s, i) => (
            <p key={i} className="text-success">{`✓ ${s.tier}: ${s.decision} — ${s.by}${s.onBehalfOf ? ` for ${s.onBehalfOf}` : ""}, ${s.on}`}</p>
          ))}
          {needed.map((t) => (
            <div key={t.label} className="flex flex-wrap items-center justify-between gap-2">
              <span>{`${t.label} (over GHS ${Number(t.over).toLocaleString("en-GH")}): waiting for ${t.approvers.map((a, i) => t.approverNames?.[i] || a).join(" or ")}`}</span>
              {canSign(t) && (
                <Button size="sm" disabled={busy} onClick={() => take("signOff", { tier: t.label })}>
                  Sign off as {t.label}
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
      {(mine || signing) && (
        <Field label="Decision" htmlFor="x-decision">
          <Input id="x-decision" maxLength={500} value={decision} onChange={(e) => setDecision(e.target.value)} />
        </Field>
      )}
      {mine && status === "endorsement" && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={ops} onChange={(e) => setOps(e.target.checked)} /> Needs operational oversight: send it to the Company MD next
        </label>
      )}
      {mine && status === "authorisation" && !needed.length && (
        <Field label="Approved amount (GHS)" htmlFor="x-approved">
          <Input id="x-approved" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
      )}
      {mine && status === "payment" && (
        <div className="grid gap-4 xl:grid-cols-2 [&>*]:min-w-0">
          <Field label="Recipient" htmlFor="x-pay-recipient">
            <Input id="x-pay-recipient" value={pay.recipient} onChange={(e) => setPay({ ...pay, recipient: e.target.value })} />
          </Field>
          <Field label="Method" htmlFor="x-pay-method">
            <Input id="x-pay-method" placeholder="Bank or MoMo" value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })} />
          </Field>
          <Field label="Date paid" htmlFor="x-pay-date">
            <Input id="x-pay-date" type="date" value={pay.date} onChange={(e) => setPay({ ...pay, date: e.target.value })} />
          </Field>
          <Field label="Amount paid" htmlFor="x-pay-amount">
            <Input id="x-pay-amount" inputMode="decimal" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} />
          </Field>
          <Field label="Voucher reference" htmlFor="x-pay-voucher">
            <Input id="x-pay-voucher" value={pay.voucher} onChange={(e) => setPay({ ...pay, voucher: e.target.value })} />
          </Field>
          <Field label="Withholding tax" htmlFor="x-pay-wht">
            <Select id="x-pay-wht" value={pay.whtRate} onChange={(e) => setPay({ ...pay, whtRate: e.target.value })}>
              {!data.whtRates.some((r) => String(r.rate) === pay.whtRate) && <option value={pay.whtRate}>{pay.whtRate}%</option>}
              {data.whtRates.map((r) => (
                <option key={r.code} value={String(r.rate)}>
                  {r.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Input VAT on the supplier's invoice (GHS)" htmlFor="x-pay-vat">
            <Input id="x-pay-vat" inputMode="decimal" placeholder="Leave empty if none" value={pay.inputVat} onChange={(e) => setPay({ ...pay, inputVat: e.target.value })} />
          </Field>
          <p className="self-end text-xs text-muted">
            {rate ? `Withhold GHS ${money(withheld)} for the GRA and send the supplier GHS ${money(gross - withheld)}. A certificate is ready under Suppliers once paid.` : `Send the supplier GHS ${money(gross)}. Nothing is withheld.`}
          </p>
        </div>
      )}
      <Field label="Paper document (when there is no file to upload)" htmlFor="x-paper" hint={evidence || "No document on this request yet."}>
        <Input id="x-paper" placeholder="Signed receipt, kept in the finance file" value={paper} onChange={(e) => setPaper(e.target.value)} />
      </Field>
      {signing && <SignatureField key={sigKey} onChange={onSig} />}
      <div className="cx-actions flex flex-wrap gap-2">
        {mine && !needed.length && (
          <Button disabled={busy} onClick={() => take(GO[status]!)}>
            Take this step
          </Button>
        )}
        {atLeast(unit, "staff") && (
          <Button variant="secondary" disabled={busy} onClick={() => take("addEvidence")}>
            Record paper document
          </Button>
        )}
        {mine && status !== "payment" && (
          <Button variant="secondary" disabled={busy} onClick={() => take("sendBack")}>
            Send back
          </Button>
        )}
        {mine && status !== "payment" && (
          <Button variant="danger" disabled={busy} onClick={() => take("reject")}>
            Reject
          </Button>
        )}
      </div>
    </Card>
  );
}

/** The signatures on this request: who signed each step, when, and their signature. */
function Signatures({ record }: { record: ExpenseRequest }) {
  const signed = ((record.steps as { step: string; signature?: string; by: string; byName?: string; on: string; decision?: string }[] | undefined) || []).filter((st) => st.signature && STEP_NAME[st.step]);
  if (!signed.length) return null;
  return (
    <div className="mt-4">
      <h4 className="font-medium">Signatures</h4>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        {signed.map((st, i) => (
          <figure key={i} className="rounded-md border border-border p-3">
            <img src={st.signature} alt={`Signature of ${st.byName || st.by}`} className="h-16 max-w-full object-contain" />
            <figcaption className="mt-2 grid text-sm">
              <strong>{STEP_NAME[st.step]}</strong>
              <span className="text-muted">{`${st.byName || st.by} · ${ghanaDate(st.on)}`}</span>
              {st.decision && <span>{st.decision}</span>}
            </figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}

// ---- A paid staff advance -----------------------------------------------------------------

function AdvancePanel({ record, unit, onShow, guarded }: { record: ExpenseRequest; unit: Unit; onShow: (r: ExpenseRequest) => void; guarded: (fn: () => Promise<void>) => Promise<void> }) {
  const [retiring, setRetiring] = useState(false);
  const paid = record.status === "paid" || record.status === "reconciled";
  const outstanding = record.advanceOutstanding;
  if (outstanding === null || outstanding === undefined || !paid) return null;
  const left = Number(outstanding);
  const advanced = Number((record.payment as { amount?: string | number } | undefined)?.amount ?? 0);
  const retirements = (record.retirements as { date: string; spent: string | number; returned: string | number; note?: string; by: string }[] | undefined) || [];
  return (
    <Card className="grid gap-3 p-6">
      <h2 className="text-lg font-semibold">Staff advance</h2>
      <p className="text-sm">
        {left > 0
          ? `GHS ${money(left)} of the GHS ${money(advanced)} advanced is still to be accounted for. Upload the receipts under Files, then finance records the retirement.`
          : `Fully accounted for: GHS ${money(advanced)} advanced, all retired.`}
      </p>
      {retirements.length > 0 && (
        <ul className="grid gap-1 text-xs text-muted">
          {retirements.map((r, i) => (
            <li key={i}>{`${r.date}: spent GHS ${money(Number(r.spent))}, returned GHS ${money(Number(r.returned))}${r.note ? ` · ${r.note}` : ""} · ${r.by}`}</li>
          ))}
        </ul>
      )}
      {left > 0 && atLeast(unit, "finance") && (
        <div>
          <Button onClick={() => setRetiring(true)}>Record a retirement</Button>
        </div>
      )}
      {retiring && <RetireDialog record={record} left={left} unitId={unit.id} onClose={() => setRetiring(false)} onSaved={(r) => guarded(async () => onShow(r))} />}
    </Card>
  );
}

function RetireDialog({ record, left, unitId, onClose, onSaved }: { record: ExpenseRequest; left: number; unitId: string; onClose: () => void; onSaved: (r: ExpenseRequest) => void }) {
  const today = accraToday();
  const [v, setV] = useState({ spent: String(record.advanceOutstanding ?? ""), returned: "", date: today, note: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      title={`Retire ${record.number}`}
      description={`GHS ${money(left)} is still to be accounted for. Enter what the receipts show was spent, and any cash handed back.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="x-retire-form" loading={busy}>
            Record retirement
          </Button>
        </>
      }
    >
      <form
        id="x-retire-form"
        className="grid gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            const saved = await api("POST /api/expenses/:id/act", { params: { id: record.id }, body: { action: "retire", retirement: v }, unit: unitId });
            onClose();
            onSaved(saved);
          } catch (err) {
            setError(errText(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label="Spent, with receipts (GHS)" htmlFor="x-ret-spent">
          <Input id="x-ret-spent" inputMode="decimal" autoFocus value={v.spent} onChange={(e) => setV({ ...v, spent: e.target.value })} />
        </Field>
        <Field label="Cash returned (GHS)" htmlFor="x-ret-returned">
          <Input id="x-ret-returned" inputMode="decimal" value={v.returned} onChange={(e) => setV({ ...v, returned: e.target.value })} />
        </Field>
        <Field label="Date" htmlFor="x-ret-date">
          <Input id="x-ret-date" type="date" required max={today} value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} />
        </Field>
        <Field label="Note" htmlFor="x-ret-note">
          <Input id="x-ret-note" maxLength={300} placeholder="Fuel and per diem, receipts attached" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />
        </Field>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

// ---- Files and comments -------------------------------------------------------------------

const ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx,.csv,.txt";
const MAX_FILE = 10 * 1024 * 1024;

/** The files on the request. An uploaded file also counts as the request's evidence. */
function FilesPanel({ record, unit, beforeUpload, onChange }: { record: ExpenseRequest; unit: Unit; beforeUpload: () => Promise<void>; onChange: () => Promise<void> }) {
  const key = ["expenses", unit.id, "files", record.id];
  const qc = useQueryClient();
  const files = useQuery({ queryKey: key, queryFn: () => call<{ attachments: Attachment[]; storage: boolean; closed: boolean }>("GET", `/api/attachments?kind=expense&record=${encodeURIComponent(record.id)}`, undefined, unit.id), retry: false });
  const picker = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState("");
  const canWrite = atLeast(unit, "staff");
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: key });
    await onChange();
  };
  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    try {
      await beforeUpload();
      for (const file of Array.from(list)) {
        if (file.size > MAX_FILE) throw new Error(`${file.name} is over 10 MB. Scan at a lower resolution or split the file.`);
        setNote(`Uploading ${file.name}…`);
        await sendFile(`/api/attachments?kind=expense&record=${encodeURIComponent(record.id)}&name=${encodeURIComponent(file.name)}`, file, unit.id);
      }
      setNote("");
      await refresh();
    } catch (e) {
      setNote(errText(e));
    }
  };
  const download = async (a: Attachment) => {
    const bytes = await fetchBytes(`/api/attachments/${encodeURIComponent(a.id)}`, unit.id);
    if (!bytes) return toast(`Could not open ${a.name}.`, "warn");
    toast(`Saved ${await saveBlob(new Blob([bytes as BlobPart]), a.name, ["Expenditure"])}.`);
  };
  const remove = async (a: Attachment) => {
    if (!confirm(`Remove ${a.name} from this request?`)) return;
    try {
      await call("POST", `/api/attachments/${encodeURIComponent(a.id)}/remove`, {}, unit.id);
      await refresh();
    } catch (e) {
      toast(errText(e), "warn");
    }
  };
  const d = files.data;
  return (
    <Card className="grid gap-3 p-6" aria-label="Files on this request">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Files</h2>
          <p className="text-xs text-muted">Receipts, quotes, contracts and delivery notes. PDF, images, Word, Excel, CSV or text, up to 10 MB each.</p>
        </div>
        {canWrite && d?.storage && !d.closed && (
          <>
            <Button variant="secondary" size="sm" onClick={() => picker.current?.click()}>
              Add files
            </Button>
            <input ref={picker} type="file" multiple accept={ACCEPT} hidden onChange={(e) => upload(e.target.files).finally(() => (e.target.value = ""))} />
          </>
        )}
      </div>
      {files.error && <p className="text-sm text-danger">{files.error.message}</p>}
      {d && !d.storage && <p className="text-sm text-muted">File storage is not set up for this server yet.</p>}
      {d && d.attachments.length === 0 && <p className="text-sm text-muted">No files yet.</p>}
      <ul className="grid gap-1 text-sm">
        {d?.attachments.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" className="text-accent hover:underline" onClick={() => download(a)}>
              {a.name}
            </button>
            <span className="text-xs text-muted">
              {`${Math.max(1, Math.round(a.size / 1024))} KB · ${a.uploadedByName || a.uploadedBy} · ${ghanaDate(a.uploadedAt.slice(0, 10))}`}
              {canWrite && !d.closed && (
                <button type="button" className="ml-2 text-muted hover:text-danger" onClick={() => remove(a)}>
                  Remove
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {note && <p className="text-sm text-muted">{note}</p>}
    </Card>
  );
}

function CommentsPanel({ record, unit }: { record: ExpenseRequest; unit: Unit }) {
  const key = ["expenses", unit.id, "comments", record.id];
  const qc = useQueryClient();
  const me = String(useMe().data?.email ?? "").toLowerCase();
  const path = `/api/comments?kind=expense&record=${encodeURIComponent(record.id)}`;
  const list = useQuery({ queryKey: key, queryFn: () => call<{ comments: Comment[] }>("GET", path, undefined, unit.id), retry: false });
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const post = async () => {
    try {
      await call("POST", path, { body: text }, unit.id);
      setText("");
      setError("");
      qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      setError(errText(e));
    }
  };
  const remove = async (c: Comment) => {
    await call("POST", `/api/comments/${encodeURIComponent(c.id)}/remove`, {}, unit.id).catch((e: Error) => toast(e.message, "warn"));
    qc.invalidateQueries({ queryKey: key });
  };
  return (
    <Card className="grid gap-3 p-6" aria-label="Comments on this request">
      <h2 className="text-lg font-semibold">Comments</h2>
      {list.error && <p className="text-sm text-danger">{list.error.message}</p>}
      {list.data && !list.data.comments.length && <p className="text-sm text-muted">No comments yet. Write one to ask a question or leave a note; @name tells someone.</p>}
      <ul className="grid gap-2 text-sm">
        {list.data?.comments.map((c) => (
          <li key={c.id} className="rounded-md bg-surface-2 px-3 py-2">
            <p className="text-xs text-muted">
              {`${c.authorName || c.author} · ${c.createdAt.slice(0, 16).replace("T", " ")}`}
              {!c.removed && c.author.toLowerCase() === me && (
                <button type="button" className="ml-2 hover:text-danger" onClick={() => remove(c)}>
                  Remove
                </button>
              )}
            </p>
            <p className="whitespace-pre-wrap">{c.removed ? <em className="text-muted">Removed</em> : c.body}</p>
          </li>
        ))}
      </ul>
      <form
        className="grid gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          post();
        }}
      >
        <textarea aria-label="Write a comment" rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} className={AREA} />
        {error && <p className="text-sm text-danger">{error}</p>}
        <div>
          <Button type="submit" size="sm" disabled={!text.trim()}>
            Comment
          </Button>
        </div>
      </form>
    </Card>
  );
}

// ---- Dialogs ------------------------------------------------------------------------------

/** Choose one of the earlier requests and take its lines. */
function CopyLinesDialog({ requests, unitId, onClose }: { requests: ExpenseSummary[]; unitId: string; onClose: (lines: Line[] | null) => void }) {
  const earlier = requests.slice(0, 40);
  const [id, setId] = useState(earlier[0]?.id ?? "");
  const [error, setError] = useState(earlier.length ? "" : "There is no earlier request to copy from yet.");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const r = await api("GET /api/expenses/:id", { params: { id }, unit: unitId });
      const lines = (r.items || []).filter((i) => i.description || i.unit).map((i) => ({ description: i.description, qty: i.qty, unit: i.unit }));
      if (!lines.length) throw new Error("That request has no lines to copy.");
      onClose(lines);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose(null)}
      title="Copy lines from an earlier request"
      description="Its lines are added after the ones you have. Change the amounts if prices moved."
      footer={
        <>
          <Button variant="ghost" onClick={() => onClose(null)} disabled={busy}>
            Cancel
          </Button>
          <Button disabled={!earlier.length} loading={busy} onClick={() => void go()}>
            Copy lines
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        {earlier.length > 0 && (
          <Field label="Request" htmlFor="x-copy-from">
            <Select id="x-copy-from" value={id} onChange={(e) => setId(e.target.value)}>
              {earlier.map((r) => (
                <option key={r.id} value={r.id}>{`${r.number || "Draft"} · ${r.payee || "no payee"} · ${r.purpose || ""} · GHS ${money(Number(r.total || 0))}`}</option>
              ))}
            </Select>
          </Field>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** Save the open request's fields (not its number or approvals) as a template. */
function TemplateDialog({ suggested, request, unitId, onClose }: { suggested: string; request: Record<string, unknown>; unitId: string; onClose: (done: { name: string; replaced?: boolean } | null) => void }) {
  const [name, setName] = useState(suggested);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(o) => !o && !busy && onClose(null)}
      title="Save as a template"
      description="Next time, start a request from it with the payee, lines and reason already filled in."
      footer={
        <>
          <Button variant="ghost" onClick={() => onClose(null)} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="x-template-form" loading={busy}>
            Save template
          </Button>
        </>
      }
    >
      <form
        id="x-template-form"
        className="grid gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            onClose(await api("POST /api/me/templates", { body: { unitId, name, request }, unit: "" }));
          } catch (err) {
            setError(errText(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label="Template name" htmlFor="x-template-name">
          <Input id="x-template-name" required maxLength={60} placeholder="e.g. Office rent" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

// ---- A new request, one step at a time ----------------------------------------------------

type WizLine = { description: string; qty: string; unitPrice: string };
type WizData = {
  templateId: string;
  appliedTemplate: string;
  types: string[];
  typeOther: string;
  requester: string;
  department: string;
  lineManager: string;
  lineManagerEmail: string;
  project: string;
  supplierId: string;
  payee: string;
  billCurrency: string;
  billAmount: string;
  billRate: string;
  paymentRoute: string;
  dateRequired: string;
  lines: WizLine[];
  budgetLine: string;
  reason: string;
  documents: string;
  missingEvidence: string;
};
function NewRequestWizard({ record, me, unit, data, requests, onDone }: { record: ExpenseRequest; me: Me; unit: Unit; data: UnitData; requests: ExpenseSummary[]; onDone: (saved: ExpenseRequest | null, how: "finish" | "skip" | "close") => void }) {
  const raw = record as Record<string, unknown>;
  const s = (k: string) => String(raw[k] ?? "");
  const lm = me.lineManager as { email: string; name?: string } | null | undefined;
  const [d, setD] = useState<WizData>(() => ({
    templateId: "",
    appliedTemplate: "",
    types: [...(record.types || [])],
    typeOther: s("typeOther"),
    requester: s("requester") || (me.name ? `${me.name}${me.title ? `, ${me.title}` : ""}` : ""),
    department: s("department"),
    // No line manager yet: the requester's operational manager from the reporting lines.
    lineManager: s("lineManager") || (!record.lineManagerEmail && lm ? lm.name || lm.email : ""),
    lineManagerEmail: record.lineManagerEmail || (lm ? lm.email : ""),
    project: s("project"),
    supplierId: "",
    payee: record.payee || "",
    billCurrency: record.billCurrency || "GHS",
    billAmount: String(record.billAmount || ""),
    billRate: String(record.billRate || ""),
    paymentRoute: s("paymentRoute"),
    dateRequired: s("dateRequired"),
    lines: [],
    budgetLine: s("budgetLine"),
    reason: s("reason"),
    documents: s("documents") || "attached",
    missingEvidence: "",
  }));
  const set = (patch: Partial<WizData>) => setD((old) => ({ ...old, ...patch }));
  const templates = useQuery({ queryKey: ["expenses", unit.id, "templates"], queryFn: () => api("GET /api/me/templates", { query: { unit: unit.id }, unit: "" }).then((t) => t.templates).catch(() => [] as ExpenseTemplate[]) });
  const [submitError, setSubmitError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copying, setCopying] = useState(false);
  const qc = useQueryClient();

  const total = d.lines.reduce((t, l) => {
    const q = toNumber(l.qty);
    const u = toNumber(l.unitPrice);
    return t + (q && u && !Number.isNaN(q) && !Number.isNaN(u) ? Math.round(q * u * 100) / 100 : 0);
  }, 0);
  const useTemplate = (tpl: ExpenseTemplate) => {
    const t = tpl as Record<string, unknown>;
    const patch: Partial<WizData> = {};
    for (const k of ["typeOther", "requester", "department", "lineManager", "lineManagerEmail", "project", "supplierId", "payee", "paymentRoute", "budgetLine", "reason", "documents"] as const) if (t[k] !== undefined && t[k] !== "") patch[k] = String(t[k]);
    if (Array.isArray(tpl.types) && tpl.types.length) patch.types = [...tpl.types];
    if (Array.isArray(tpl.items) && tpl.items.length) patch.lines = tpl.items.map((i) => ({ description: i.description || "", qty: i.qty || "1", unitPrice: i.unit || "" }));
    patch.appliedTemplate = tpl.id;
    patch.templateId = tpl.id;
    set(patch);
  };
  const addLines = (lines: WizLine[]) =>
    setD((old) => {
      const blank = old.lines.length === 1 && !old.lines[0]!.description && !old.lines[0]!.unitPrice;
      return { ...old, lines: [...(blank ? [] : old.lines), ...lines].slice(0, MAX_ITEMS) };
    });
  const lines = d.lines.length ? d.lines : [{ description: "", qty: "1", unitPrice: "" }];
  const setLines = (next: WizLine[]) => set({ lines: next });
  const foreign = d.billCurrency !== "GHS";
  const managerOptions: [string, string][] = [
    ...data.colleagues.filter((p) => String(p.email).toLowerCase() !== me.email.toLowerCase()).map((p): [string, string] => [p.email, colleagueLabel(p)]),
    ...(lm && !data.colleagues.some((p) => String(p.email).toLowerCase() === lm.email.toLowerCase()) ? [[lm.email, lm.name || lm.email] as [string, string]] : []),
  ];
  const typeName = (t: string) => (t === "other" ? d.typeOther : TYPE_CHOICES.find(([v]) => v === t)?.[1] ?? t);
  const tpls = templates.data ?? [];

  const steps: StepModalStep[] = [
    {
      id: "details",
      title: "Unit, Payee & Purpose",
      subtitle: "Identify the request type, requester, payee, and business purpose.",
      content: (
        <div className="grid gap-5">
          {tpls.length > 0 && (
            <div className="rounded-lg border border-border bg-surface-2/40 p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted">Start from a saved template</span>
                {d.templateId && (
                  <button
                    type="button"
                    className="text-xs text-accent hover:underline"
                    onClick={async () => {
                      const id = d.templateId;
                      await api("DELETE /api/me/templates/:id", { params: { id }, unit: "" }).catch(() => undefined);
                      qc.setQueryData(["expenses", unit.id, "templates"], tpls.filter((t) => t.id !== id));
                      set({ templateId: "", appliedTemplate: "" });
                    }}
                  >
                    Remove selected template
                  </button>
                )}
              </div>
              <Select
                aria-label="Template"
                value={d.templateId}
                onChange={(e) => {
                  const id = e.target.value;
                  const tpl = tpls.find((t) => t.id === id);
                  if (tpl) useTemplate(tpl);
                  else set({ templateId: "", appliedTemplate: "" });
                }}
              >
                <option value="">Blank request</option>
                {tpls.map((t) => (
                  <option key={t.id} value={t.id}>
                    {[t.name, t.payee, t.items?.length ? `${t.items.length} line${t.items.length === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ")}
                  </option>
                ))}
              </Select>
            </div>
          )}

          <div className="grid gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted">Payment type *</span>
            <div className="flex flex-wrap gap-2">
              {TYPE_CHOICES.map(([value, title]) => (
                <label
                  key={value}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-xs transition-colors",
                    d.types.includes(value) ? "border-accent bg-accent/10 text-text font-medium" : "border-border bg-surface text-muted hover:bg-surface-2",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={d.types.includes(value)}
                    onChange={(e) => set({ types: TYPE_CHOICES.map(([v]) => v).filter((v) => (v === value ? e.target.checked : d.types.includes(v))) })}
                  />
                  {title}
                </label>
              ))}
            </div>
            {d.types.includes("other") && (
              <Field label="Specify 'Other'" htmlFor="w-other">
                <Input id="w-other" maxLength={60} value={d.typeOther} onChange={(e) => set({ typeOther: e.target.value })} />
              </Field>
            )}
          </div>

          <div className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
            <Field label="Requesting officer *" htmlFor="w-requester">
              <Input id="w-requester" placeholder="Name, position" value={d.requester} onChange={(e) => set({ requester: e.target.value })} />
            </Field>
            <Field label="Department / component *" htmlFor="w-department">
              <Input id="w-department" value={d.department} onChange={(e) => set({ department: e.target.value })} />
            </Field>
            <Field label="Line manager *" htmlFor="w-manager" hint={lm ? "Pre-filled from your reporting line." : undefined}>
              <Select
                id="w-manager"
                value={d.lineManagerEmail}
                onChange={(e) => {
                  const p = data.colleagues.find((x) => x.email === e.target.value);
                  set({ lineManagerEmail: e.target.value, lineManager: p ? `${p.name || p.email}${p.title ? `, ${p.title}` : ""}` : "" });
                }}
              >
                <option value="">Choose your line manager</option>
                {managerOptions.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Cost centre or project *" htmlFor="w-project">
              <Input id="w-project" list="w-project-list" maxLength={200} placeholder="e.g. GIL-MKT" value={d.project} onChange={(e) => set({ project: e.target.value })} />
              <datalist id="w-project-list">
                {data.projects.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name}
                  </option>
                ))}
              </datalist>
            </Field>
          </div>

          <div className="grid gap-3 border-t border-border pt-4">
            {data.suppliers.length > 0 && (
              <Field label="Supplier from register" htmlFor="w-supplier" hint="Carries TIN, payment route, and withholding rate.">
                <Select
                  id="w-supplier"
                  value={d.supplierId}
                  onChange={(e) => {
                    const x = data.suppliers.find((y) => y.id === e.target.value);
                    const route = x ? routeOf(x) : "";
                    set({ supplierId: e.target.value, ...(x ? { payee: x.name, ...(route && !d.paymentRoute ? { paymentRoute: route } : {}) } : {}) });
                  }}
                >
                  <option value="">One-off payee (not in register)</option>
                  {data.suppliers.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.tin ? `${x.name} (${x.tin})` : x.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Payee / recipient *" htmlFor="w-payee">
                <Input id="w-payee" value={d.payee} onChange={(e) => set({ payee: e.target.value })} />
              </Field>
              <Field label="Date funds needed *" htmlFor="w-date">
                <Input id="w-date" type="date" value={d.dateRequired} onChange={(e) => set({ dateRequired: e.target.value })} />
              </Field>
            </div>
            <Field label="Payment route / account details" htmlFor="w-route">
              <Input id="w-route" placeholder="e.g. MoMo number (name), or bank and account" value={d.paymentRoute} onChange={(e) => set({ paymentRoute: e.target.value })} />
            </Field>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Bill currency" htmlFor="w-currency">
                <Select id="w-currency" value={d.billCurrency} onChange={(e) => set({ billCurrency: e.target.value, billRate: e.target.value === "GHS" ? "" : cedisPer(data.rates, e.target.value) })}>
                  <option value="GHS">Cedis (GHS)</option>
                  <option value="USD">US dollars (USD)</option>
                  <option value="EUR">Euros (EUR)</option>
                  <option value="GBP">Pounds (GBP)</option>
                </Select>
              </Field>
              {foreign && (
                <Field label="Bill amount *" htmlFor="w-bill">
                  <Input id="w-bill" inputMode="decimal" placeholder="As on supplier bill" value={d.billAmount} onChange={(e) => set({ billAmount: e.target.value })} />
                </Field>
              )}
              {foreign && (
                <Field label="Cedis per 1 unit" htmlFor="w-rate">
                  <Input id="w-rate" inputMode="decimal" value={d.billRate} onChange={(e) => set({ billRate: e.target.value })} />
                </Field>
              )}
            </div>
          </div>

          <div className="grid gap-3 border-t border-border pt-4">
            <Field label="Business purpose & urgency *" htmlFor="w-reason">
              <textarea id="w-reason" rows={3} maxLength={2000} placeholder="Why is this needed and how does it support approved work?" value={d.reason} onChange={(e) => set({ reason: e.target.value })} className={AREA} />
            </Field>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
              <span className="font-medium text-muted">Supporting documents:</span>
              {[
                ["attached", "Attached (add files next)"],
                ["pending", "To follow"],
                ["not_available", "Not available"],
              ].map(([value, title]) => (
                <label key={value} className="flex items-center gap-1.5">
                  <input type="radio" name="wiz-docs" checked={d.documents === value} onChange={() => set({ documents: value! })} /> {title}
                </label>
              ))}
            </div>
            {d.documents === "not_available" && (
              <Field label="Why are documents not available? *" htmlFor="w-missing">
                <textarea id="w-missing" rows={2} value={d.missingEvidence} onChange={(e) => set({ missingEvidence: e.target.value })} className={AREA} />
              </Field>
            )}
          </div>

          <div className="flex justify-end">
            <button type="button" className="text-xs text-accent hover:underline" disabled={busy} onClick={() => onDone(record, "skip")}>
              Skip wizard and fill in the full form directly →
            </button>
          </div>
        </div>
      ),
      validate: () => {
        if (!d.types.length) return "Choose at least one payment type.";
        if (d.types.includes("other") && !d.typeOther.trim()) return "Specify what 'Other' means.";
        if (!d.requester.trim()) return "Enter the requesting officer.";
        if (!d.department.trim()) return "Enter the department or component.";
        if (!d.lineManagerEmail) return "Choose your line manager. They approve the request first.";
        if (!d.project.trim()) return "Choose the cost centre or project it is charged to.";
        if (foreign && !(Number(String(d.billAmount).replace(/,/g, "")) > 0)) return "Enter the bill's amount in its currency.";
        if (!d.payee.trim()) return "Enter who gets paid.";
        if (!d.dateRequired) return "Enter the date the funds are needed.";
        if (!d.reason.trim()) return "Say why the money is needed.";
        if (d.documents === "not_available" && !d.missingEvidence.trim()) return "Explain why the supporting documents are not available.";
        return null;
      },
    },
    {
      id: "lines",
      title: "Line Items & Budget",
      subtitle: `Add one line per cost (up to ${MAX_ITEMS} lines) and link to a budget line if applicable.`,
      content: (
        <div className="grid gap-4">
          {foreign && Number(d.billAmount) > 0 && Number(d.billRate) > 0 && (
            <p className="rounded-md bg-surface-2 px-3 py-2 text-xs text-text">{`The bill is ${d.billCurrency} ${d.billAmount} at ${d.billRate}: GHS ${(Number(String(d.billAmount).replace(/,/g, "")) * Number(d.billRate)).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}. Enter the lines in cedis so they add up to this.`}</p>
          )}
          <div className="grid gap-2">
            <div className="grid grid-cols-[1fr_5rem_8rem_2rem] gap-2 px-0.5 text-[11px] font-medium uppercase tracking-wide text-muted">
              <span>Description</span>
              <span className="text-right">Qty</span>
              <span className="text-right">Unit (GHS)</span>
              <span />
            </div>
            {lines.map((l, i) => (
              <div key={i} className="grid grid-cols-[1fr_5rem_8rem_auto] items-center gap-2">
                <Input aria-label={`Line ${i + 1} description`} placeholder="Description" value={l.description} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, description: e.target.value } : x)))} />
                <Input aria-label={`Line ${i + 1} quantity`} inputMode="decimal" placeholder="Qty" value={l.qty} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, qty: e.target.value } : x)))} className="text-right tabular-nums" />
                <Input aria-label={`Line ${i + 1} unit price in GHS`} inputMode="decimal" placeholder="0.00" value={l.unitPrice} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, unitPrice: e.target.value } : x)))} className="text-right tabular-nums" />
                <button type="button" aria-label={`Remove line ${i + 1}`} className="rounded p-1 text-muted hover:text-danger disabled:opacity-30" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, n) => n !== i))}>
                  <X className="h-4 w-4" />
                </button>
              </div>
            ))}
            <div className="mt-1 flex items-center justify-between border-t border-border pt-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="secondary" disabled={lines.length >= MAX_ITEMS} onClick={() => setLines([...lines, { description: "", qty: "1", unitPrice: "" }])}>
                  Add a line
                </Button>
                {requests.length > 0 && (
                  <Button size="sm" variant="secondary" onClick={() => setCopying(true)}>
                    Copy earlier lines
                  </Button>
                )}
              </div>
              <span className="font-semibold tabular-nums">Total: GHS {money(total)}</span>
            </div>
          </div>

          {me.receiptReading && (
            <div className="border-t border-border pt-3">
              <ReadReceipt d={d} set={set} addLines={addLines} rates={data.rates} record={record} unitId={unit.id} />
            </div>
          )}

          <div className="border-t border-border pt-3">
            <Field label="Budget line or funding source (optional)" htmlFor="w-budget">
              <Input id="w-budget" list="w-budget-lines" maxLength={200} placeholder={data.budgetLines.length ? "Choose a line from this year's budget" : "Optional funding source"} value={d.budgetLine} onChange={(e) => set({ budgetLine: e.target.value })} />
              <datalist id="w-budget-lines">
                {data.budgetLines.map((l) => (
                  <option key={l.name} value={l.name}>{`${l.name} (GHS ${money(Number(l.left))} left this year)`}</option>
                ))}
              </datalist>
            </Field>
          </div>
        </div>
      ),
      validate: () => {
        for (const [i, l] of lines.entries()) {
          if (!l.description && !l.unitPrice) continue;
          if (Number.isNaN(toNumber(l.qty)) || Number.isNaN(toNumber(l.unitPrice))) return `Check the numbers on line ${i + 1}.`;
        }
        const kept = lines.filter((l) => l.description.trim() || l.unitPrice);
        if (!kept.some((l) => l.description.trim() && (toNumber(l.unitPrice) ?? 0) > 0)) return "Add at least one line with a description and an amount.";
        set({ lines: kept });
        return null;
      },
    },
    {
      id: "review",
      title: "Review & Save Draft",
      subtitle: "Review your request before opening it on the official form where you can attach receipts and submit.",
      content: (
        <div className="grid gap-4 text-sm">
          <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-1.5 rounded-lg border border-border bg-surface-2/40 p-3.5 text-xs">
            {(
              [
                ["Unit", unit.name],
                ["Type", d.types.map(typeName).join(", ")],
                ["Requested by", d.requester],
                ["Department", d.department],
                ["Line manager", d.lineManager || d.lineManagerEmail],
                ["Cost centre", d.project],
                ["Payee", d.payee],
                ["Needed by", ghanaDate(d.dateRequired)],
                ["Budget line", d.budgetLine],
                ["Reason", d.reason],
              ] as [string, string][]
            )
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-muted">{k}</dt>
                  <dd className="whitespace-pre-wrap font-medium text-text">{v}</dd>
                </div>
              ))}
          </dl>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-xs">
              <thead className="border-b border-border bg-surface-2/50 text-left text-muted">
                <tr>
                  <th className="px-3 py-2 font-medium">Line</th>
                  <th className="px-3 py-2 text-right font-medium">Qty</th>
                  <th className="px-3 py-2 text-right font-medium">Unit (GHS)</th>
                  <th className="px-3 py-2 text-right font-medium">Total (GHS)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {d.lines.map((l, i) => {
                  const q = toNumber(l.qty) || 0;
                  const u = toNumber(l.unitPrice) || 0;
                  return (
                    <tr key={i}>
                      <td className="px-3 py-2">{l.description}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{String(l.qty)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(u)}</td>
                      <td className="px-3 py-2 text-right font-medium tabular-nums">{money(Math.round(q * u * 100) / 100)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="border-t border-border bg-surface-2/40 font-semibold">
                <tr>
                  <td colSpan={3} className="px-3 py-2">
                    Total requested
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">GHS {money(total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          {submitError && (
            <p role="alert" className="text-sm text-danger">
              {submitError}
            </p>
          )}
        </div>
      ),
    },
  ];

  const handleFinish = async () => {
    setSubmitError("");
    setBusy(true);
    try {
      const body = {
        expectedUpdatedAt: record.updatedAt || undefined,
        types: d.types,
        typeOther: d.typeOther.trim(),
        requester: d.requester.trim(),
        department: d.department.trim(),
        lineManager: d.lineManager.trim(),
        lineManagerEmail: d.lineManagerEmail,
        project: d.project.trim(),
        supplierId: d.supplierId,
        payee: d.payee.trim(),
        billCurrency: d.billCurrency,
        billAmount: d.billCurrency === "GHS" ? "" : String(d.billAmount).replace(/,/g, ""),
        billRate: d.billCurrency === "GHS" ? "" : String(d.billRate).replace(/,/g, ""),
        paymentRoute: d.paymentRoute.trim(),
        dateRequired: d.dateRequired,
        budgetLine: d.budgetLine.trim(),
        reason: d.reason.trim(),
        documents: d.documents,
        missingEvidence: d.documents === "not_available" ? d.missingEvidence.trim() : "",
        items: d.lines.map((l) => ({ description: l.description.trim(), qty: String(l.qty || "").trim(), unit: String(l.unitPrice || "").trim() })),
      };
      const saved = await api("PUT /api/expenses/:id", { params: { id: record.id }, body, unit: unit.id });
      onDone(saved, "finish");
    } catch (e) {
      setSubmitError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <StepModal
        open
        onOpenChange={(o) => !o && !busy && onDone(null, "close")}
        title="New expenditure request"
        description={`Raising in ${unit.name}.`}
        size="lg"
        steps={steps}
        onFinish={handleFinish}
        finishLabel="Save draft & open form"
        loading={busy}
      />
      {copying && (
        <CopyLinesDialog
          requests={requests.filter((r) => r.id !== record.id)}
          unitId={unit.id}
          onClose={(got) => {
            setCopying(false);
            if (got) addLines(got.map((l) => ({ description: l.description, qty: l.qty || "1", unitPrice: l.unit })));
          }}
        />
      )}
    </>
  );
}

/**
 * "Read a receipt": a photo of a receipt or supplier invoice, read by Workers AI on the server,
 * fills the payee and the lines for the person to check. The photo is attached to the request.
 */
function ReadReceipt({ d, set, addLines, rates, record, unitId }: { d: WizData; set: (p: Partial<WizData>) => void; addLines: (l: WizLine[]) => void; rates: Rates | undefined; record: ExpenseRequest; unitId: string }) {
  const picker = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState("Take or choose a photo; Centra fills in the supplier and lines for you to check.");
  const [busy, setBusy] = useState(false);
  const read = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      setNote("Reading the photo…");
      const small = await shrinkImage(file);
      const out = await call<{ found: boolean; reading: { supplier: string; currency: string; total: string; lines: { description: string; qty: string; unitPrice: string }[] } }>("POST", "/api/receipts/read", { image: small, contentType: "image/jpeg", unitId }, unitId);
      const r = out.reading;
      if (!out.found) return setNote("Nothing could be read from that photo. Try a sharper, flatter photo, or type the lines in.");
      // Lines in another currency are entered in cedis at today's Bank of Ghana rate.
      let rate = 1;
      const patch: Partial<WizData> = {};
      if (r.currency !== "GHS") {
        const per = rates?.rates?.[r.currency];
        rate = per ? Number((1 / per).toFixed(4)) : 0;
        Object.assign(patch, { billCurrency: r.currency, billAmount: r.total, billRate: rate ? String(rate) : "" });
      }
      if (r.supplier && !d.payee.trim()) patch.payee = r.supplier;
      set(patch);
      const got = r.lines.length ? r.lines : r.total ? [{ description: r.supplier ? `Bill from ${r.supplier}` : "Bill", qty: "1", unitPrice: r.total }] : [];
      addLines(got.map((l) => ({ description: l.description, qty: l.qty || "1", unitPrice: rate && rate !== 1 ? (Number(l.unitPrice) * rate).toFixed(2) : l.unitPrice })));
      setNote(`Read ${got.length} line${got.length === 1 ? "" : "s"}${r.supplier ? ` from ${r.supplier}` : ""}${r.total ? `, total ${r.currency} ${r.total}` : ""}${r.currency !== "GHS" && rate ? `, entered in cedis at ${rate}` : ""}. Check every line: a reading can be wrong.`);
      // Keep the photo with the request, as evidence.
      const bytes = Uint8Array.from(atob(small), (c) => c.charCodeAt(0));
      const name = `Receipt ${new Date().toISOString().slice(0, 16).replace("T", " ").replace(":", "-")}.jpg`;
      await sendFile(`/api/attachments?kind=expense&record=${encodeURIComponent(record.id)}&name=${encodeURIComponent(name)}`, new Blob([bytes], { type: "image/jpeg" }), unitId).catch(() => undefined);
    } catch (e) {
      setNote(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-1">
      <div>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => picker.current?.click()}>
          Read a receipt or bill from a photo
        </Button>
        <input
          ref={picker}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            read(file);
          }}
        />
      </div>
      <p className="text-xs text-muted">{note}</p>
    </div>
  );
}

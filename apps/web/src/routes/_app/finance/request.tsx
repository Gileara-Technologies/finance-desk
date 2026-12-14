import type { Unit } from "@finance-desk/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Check, Download, FileCheck2, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { EmptyState, FlatSection, PageBody, PageHeader, PageShell } from "@/components/layout";
import { SavedViews } from "@/components/SavedViews";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { StepModal, type StepModalStep } from "@/components/ui/step-modal";
import { atLeast, canSee } from "@/lib/access";
import { api, ApiError, pathFor } from "@/lib/api";
import { cn } from "@/lib/cn";
import { exportCsv, folderFor } from "@/lib/export";
import { day, fileSize } from "@/lib/hr";
import { address, desktop, requestInit, saveBlob } from "@/lib/platform";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";

type Search = { open?: string };
export const Route = createFileRoute("/_app/finance/request")({
  component: RequestPage,
  validateSearch: (s: Record<string, unknown>): Search => ({
    open: typeof s.open === "string" && s.open ? s.open : undefined,
  }),
});

type TicketStatus = "draft" | "waiting" | "returned" | "declined" | "accepted" | "invoiced" | "delivered" | "closed" | "proforma" | "issued";
type TicketLine = { description?: string; quantity?: string; unitPrice?: string };
type TicketStep = { step: string; by: string; on: string; note: string };
type Ticket = {
  id: string;
  number: string | null;
  status: TicketStatus;
  requestedBy: string;
  documentNumber: string | null;
  createdAt: string;
  updatedAt: string;
  clientName: string;
  clientId: string;
  clientEmail: string;
  description: string;
  neededBy: string;
  costCentre: string;
  notes: string;
  lines: TicketLine[];
  steps: TicketStep[];
  deliveredOn: string;
  invoiceId: string | null;
  invoiceNumber: string | null;
  invoiceStatus: string | null;
  invoiceGross: string | null;
  received: string;
  emailed: boolean;
  payment: "none" | "unpaid" | "part" | "paid";
  stage: number;
  stages: string[];
  legacy: boolean;
};
type TicketList = { requests: Ticket[]; stages: string[] };
type Attachment = { id: string; name: string; contentType: string; size: number; uploadedBy: string; uploadedByName: string; uploadedAt: string };
type AttachmentList = { attachments: Attachment[]; storage: boolean; closed: boolean };
type Comment = { id: string; author: string; authorName: string; body: string; mentions?: string[]; createdAt: string; removed: boolean };
type Person = { email: string; name: string };
type SavedClient = { id: string; name: string; email?: string };
type CostCentre = { id: string; code: string; name: string; active: boolean };
type Filters = { q: string; stage: string };

const STEP_SAID: Record<string, string> = {
  submitted: "Sent to finance",
  resubmitted: "Sent to finance again",
  accepted: "Accepted by finance",
  returned: "Sent back",
  declined: "Declined",
  invoiced: "Invoice drafted",
  delivered: "Work delivered",
  closed: "Closed",
  reopened: "Reopened",
};

const STATUS_SAID: Record<string, string> = {
  draft: "Draft",
  waiting: "With finance",
  returned: "Back with you",
  declined: "Declined",
  accepted: "Accepted",
  invoiced: "Invoiced",
  delivered: "Delivered",
  closed: "Closed",
  proforma: "Proforma (old)",
  issued: "Issued (old)",
};

const ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx,.csv,.txt";
const MAX_FILE = 10 * 1024 * 1024;

const gh = (v: string | number | null | undefined) => Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const accraToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
const linesTotal = (lines: TicketLine[]) =>
  lines.reduce((t, l) => t + (Number(String(l.quantity || "1").replace(/,/g, "")) || 0) * (Number(String(l.unitPrice || "0").replace(/,/g, "")) || 0), 0);

function statusTone(status: string): "neutral" | "ok" | "warn" | "danger" {
  if (status === "closed" || status === "delivered" || status === "issued") return "ok";
  if (status === "declined") return "danger";
  if (status === "returned" || status === "waiting" || status === "accepted") return "warn";
  return "neutral";
}

function initials(email: string, name = "") {
  const src = (name || email.split("@")[0] || "?").trim();
  const parts = src.split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] || "") + (parts[1]?.[0] || parts[0]?.[1] || "")).toUpperCase() || "?";
}

function ago(iso: string) {
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 60_000) return "just now";
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return day(iso);
}

function kindOf(contentType: string) {
  if (contentType.includes("pdf")) return "PDF";
  if (contentType.startsWith("image/")) return "Image";
  if (contentType.includes("spreadsheet") || contentType.includes("csv")) return "Sheet";
  if (contentType.includes("word")) return "Word";
  return "File";
}

/** Direct JSON call with X-Unit, matching lib/api's error handling for endpoints moving into contracts. */
async function callApi<T>(method: string, path: string, body?: unknown, unitId?: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(
      address(path),
      requestInit({
        method,
        headers: { "Content-Type": "application/json", ...(unitId ? { "X-Unit": unitId } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
  } catch {
    throw new ApiError("Can't reach the server. Check the connection and try again.", 0);
  }
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    const d = (data || {}) as Record<string, unknown>;
    throw new ApiError(String(d.error || `The server answered ${res.status}`), res.status, d);
  }
  return data as T;
}

/** Invoice tickets: staff ask finance for an invoice with supporting documents, and track it through payment and delivery. */
function RequestPage() {
  const me = useMe().data;
  const unit = useCurrentUnit();
  const unitId = unit?.id ?? "";
  const email = me?.email ?? "";
  const search = Route.useSearch();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const canRaise = atLeast(unit, "staff");
  const isFinance = atLeast(unit, "finance");

  const [q, setQ] = useState("");
  const [stage, setStage] = useState("");
  const [openId, setOpenId] = useState(search.open || "");
  const [wizardTicket, setWizardTicket] = useState<Ticket | null>(null);
  const [wizardIsNew, setWizardIsNew] = useState(false);
  const [busy, setBusy] = useState(false);

  const [noteDialog, setNoteDialog] = useState<{
    title: string;
    lead: string;
    label: string;
    action: "return" | "decline" | "close" | "reopen";
    required: boolean;
    danger?: boolean;
  } | null>(null);
  const [deliverDialog, setDeliverDialog] = useState(false);

  const list = useQuery({
    queryKey: ["invoice-requests", unitId],
    enabled: Boolean(unitId),
    queryFn: () => callApi<TicketList>("GET", "/api/invoice-requests", undefined, unitId),
    refetchInterval: 60_000,
  });

  const detail = useQuery({
    queryKey: ["invoice-request", unitId, openId],
    enabled: Boolean(unitId && openId),
    queryFn: () => callApi<Ticket>("GET", pathFor("/api/invoice-requests/:id", { id: openId }), undefined, unitId),
  });

  const clientsQ = useQuery({
    queryKey: ["clients", unitId],
    enabled: Boolean(unitId),
    queryFn: () => api("GET /api/clients", { unit: unitId }).catch(() => ({ clients: [] as SavedClient[] })),
    staleTime: 5 * 60_000,
  });

  const projectsQ = useQuery({
    queryKey: ["projects", unitId],
    enabled: Boolean(unitId),
    queryFn: () => api("GET /api/projects", { unit: unitId }).catch(() => ({ projects: [] as CostCentre[] })),
    staleTime: 5 * 60_000,
  });

  const clients = useMemo(() => (clientsQ.data?.clients ?? []) as SavedClient[], [clientsQ.data]);
  const centres = useMemo(() => ((projectsQ.data?.projects ?? []) as CostCentre[]).filter((p) => p.active), [projectsQ.data]);

  // Open ticket from ?open= query param on first load or navigation.
  useEffect(() => {
    if (search.open) {
      setOpenId(search.open);
      void navigate({ to: "/finance/request", search: {}, replace: true });
    }
  }, [search.open, navigate]);

  // Clear open ticket when unit changes.
  useEffect(() => {
    setOpenId((prev) => (search.open ? prev : ""));
  }, [unitId, search.open]);

  const requests = list.data?.requests ?? [];
  const stages = list.data?.stages ?? [];
  const current = detail.data ?? requests.find((r) => r.id === openId) ?? null;

  const isMine = useCallback((t: Ticket) => t.requestedBy.toLowerCase() === email.toLowerCase(), [email]);

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    return requests.filter((t) => {
      if (query && !`${t.number || ""} ${t.clientName} ${t.description}`.toLowerCase().includes(query)) return false;
      if (stage === "mine") return isMine(t);
      if (stage === "finance") return t.status === "waiting" || t.status === "accepted";
      if (stage === "invoiced") return t.status === "invoiced" || t.status === "delivered";
      if (stage === "unpaid") return t.invoiceStatus === "issued" && t.payment !== "paid";
      if (stage === "closed") return t.status === "closed" || t.status === "declined";
      return true;
    });
  }, [requests, q, stage, isMine]);

  const applyView = useCallback((v: Partial<Filters>) => {
    setQ(v.q ?? "");
    setStage(v.stage ?? "");
  }, []);

  const refreshAll = useCallback(
    async (saved?: Ticket) => {
      if (saved) {
        qc.setQueryData(["invoice-request", unitId, saved.id], saved);
        setOpenId(saved.id);
      }
      await qc.invalidateQueries({ queryKey: ["invoice-requests", unitId] });
      if (openId || saved?.id) {
        await qc.invalidateQueries({ queryKey: ["invoice-request", unitId, saved?.id || openId] });
      }
    },
    [qc, unitId, openId],
  );

  const startNewTicket = async () => {
    if (busy || !unitId) return;
    setBusy(true);
    try {
      const created = await callApi<Ticket>("POST", "/api/invoice-requests", {}, unitId);
      setWizardIsNew(true);
      setWizardTicket(created);
    } catch (err) {
      toast((err as Error).message, "warn");
    } finally {
      setBusy(false);
    }
  };

  const runSubmit = async (t: Ticket) => {
    if (busy || !unitId) return;
    setBusy(true);
    try {
      const saved = await callApi<Ticket>("POST", pathFor("/api/invoice-requests/:id/submit", { id: t.id }), {}, unitId);
      await refreshAll(saved);
      toast(`${saved.number} sent to finance.`);
    } catch (err) {
      toast((err as Error).message, "warn");
    } finally {
      setBusy(false);
    }
  };

  const runAct = async (t: Ticket, action: string, body: Record<string, unknown> = {}) => {
    if (busy || !unitId) return null;
    setBusy(true);
    try {
      const saved = await callApi<Ticket>("POST", pathFor("/api/invoice-requests/:id/act", { id: t.id }), { action, ...body }, unitId);
      await refreshAll(saved);
      return saved;
    } catch (err) {
      toast((err as Error).message, "warn");
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async () => {
    if (!requests.length) {
      toast("There are no invoice tickets to export yet.", "warn");
      return;
    }
    try {
      const msg = await exportCsv(
        "Invoice-tickets",
        ["Ticket", "Client", "Work", "Cost centre", "Raised by", "Raised on", "Where it is", "Invoice", "Invoice state", "Payment", "Delivered"],
        requests.map((t) => [
          t.number || "Draft",
          t.clientName,
          t.description,
          t.costCentre,
          t.requestedBy,
          String(t.createdAt).slice(0, 10),
          t.stage >= 0 ? stages[t.stage] || STATUS_SAID[t.status] || t.status : STATUS_SAID[t.status] || t.status,
          t.invoiceNumber || "",
          t.invoiceStatus || "",
          t.payment,
          t.deliveredOn,
        ]),
        { unit },
      );
      toast(msg);
    } catch (err) {
      toast((err as Error).message, "warn");
    }
  };

  const lastFinanceNote = useMemo(() => {
    if (!current || (current.status !== "returned" && current.status !== "declined")) return null;
    return [...(current.steps || [])].reverse().find((s) => s.note && (s.step === "returned" || s.step === "declined")) ?? null;
  }, [current]);

  return (
    <PageShell>
      <PageHeader
        icon={<FileCheck2 />}
        title="Invoice tickets"
        subtitle="Raise a ticket with what was agreed and attach the supporting documents. Finance drafts and issues the invoice, and the ticket follows it through payment and delivery."
        actions={
          <>
            <Button type="button" variant="secondary" size="sm" onClick={() => void handleExport()} disabled={!requests.length}>
              <Download className="h-3.5 w-3.5" aria-hidden /> Export
            </Button>
            {canRaise && (
              <Button type="button" size="sm" disabled={busy || !unitId} onClick={() => void startNewTicket()}>
                <Plus className="h-3.5 w-3.5" aria-hidden /> New invoice ticket
              </Button>
            )}
          </>
        }
      />

      <PageBody flush>
        {!unit && (
          <div className="p-6">
            <EmptyState icon={<FileCheck2 />} title="No unit selected" description="Choose a unit to see its invoice tickets." />
          </div>
        )}
        {list.error && <p className="border-b border-border px-5 py-3 text-sm text-danger md:px-6">{(list.error as Error).message}</p>}

        {unit && (
          <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {/* Left rail: search, filters, saved views, ticket list */}
          <aside className="flex w-full shrink-0 flex-col border-b border-border bg-surface lg:w-[320px] lg:border-b-0 lg:border-r">
            <div className="grid gap-2.5 border-b border-border bg-surface-2/40 p-4">
              <Input
                type="search"
                aria-label="Find a ticket"
                placeholder="Find by number, client or work"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                className="h-8 text-xs"
              />
              <Select aria-label="Where it is" value={stage} onChange={(e) => setStage(e.target.value)} className="h-8 text-xs">
                <option value="">Every ticket</option>
                <option value="mine">Raised by me</option>
                <option value="finance">With finance</option>
                <option value="invoiced">Invoiced, not closed</option>
                <option value="unpaid">Issued, not fully paid</option>
                <option value="closed">Closed or declined</option>
              </Select>
              <SavedViews list="tickets" values={{ q, stage }} apply={applyView} />
            </div>

            {list.isLoading ? (
              <p className="p-4 text-sm text-muted">Loading tickets…</p>
            ) : (
              <div role="list" className="divide-y divide-border overflow-y-auto lg:max-h-[calc(100vh-14rem)]">
                {filtered.map((t) => {
                  const active = current?.id === t.id;
                  const stageLabel = t.stage >= 0 ? stages[t.stage] : STATUS_SAID[t.status];
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="listitem"
                      aria-current={active ? "true" : undefined}
                      onClick={() => setOpenId(t.id)}
                      className={cn(
                        "grid w-full gap-1 border-l-2 border-l-transparent px-4 py-3 text-left transition-colors hover:bg-surface-2/60",
                        active && "border-l-accent bg-surface-2/80",
                      )}
                    >
                      <span className="flex items-baseline justify-between gap-2">
                        <strong className="truncate text-sm font-medium text-text">{t.clientName || "No client yet"}</strong>
                        <span className="shrink-0 font-mono text-[11px] text-muted">{t.number || "Draft"}</span>
                      </span>
                      <span className="line-clamp-2 text-xs text-muted">{t.description || "Nothing written yet"}</span>
                      <span className="mt-1">
                        <Badge tone={statusTone(t.status)}>{stageLabel || STATUS_SAID[t.status] || t.status}</Badge>
                      </span>
                    </button>
                  );
                })}
                {!filtered.length && (
                  <p className="p-4 text-sm text-muted">{requests.length ? "No ticket matches." : "No tickets yet."}</p>
                )}
              </div>
            )}
          </aside>

          {/* Right desk: flat hairline canvas */}
          <div className="flex min-w-0 flex-1 flex-col bg-surface">
            {!current ? (
              <div className="flex flex-1 items-center justify-center p-8">
                <EmptyState
                  icon={<FileCheck2 />}
                  title="Ask finance for an invoice"
                  description="Raise a ticket with what was agreed and attach the supporting documents: terms of reference, the proposal, or the contract. Finance drafts the invoice from it, issues it, and the ticket follows it through payment and delivery."
                  action={
                    canRaise ? (
                      <Button type="button" size="sm" disabled={busy} onClick={() => void startNewTicket()}>
                        <Plus className="h-3.5 w-3.5" aria-hidden /> New invoice ticket
                      </Button>
                    ) : undefined
                  }
                />
              </div>
            ) : (
              <>
                <section className="grid gap-4 border-b border-border px-5 py-4 md:px-6">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-text/65">
                        {[current.number || "Draft ticket", STATUS_SAID[current.status] || current.status].filter(Boolean).join(" · ")}
                      </p>
                      <h2 className="mt-0.5 text-lg font-semibold tracking-[-0.02em] text-text">{current.clientName || "No client yet"}</h2>
                      <p className="mt-0.5 text-xs text-muted">
                        Raised by {isMine(current) ? "you" : current.requestedBy} on {day(current.createdAt)}
                        {current.neededBy ? ` · needed by ${day(current.neededBy)}` : ""}
                      </p>
                    </div>

                    <div className="cx-actions flex flex-wrap gap-2">
                      {(current.status === "draft" || current.status === "returned") && (isMine(current) || isFinance) && (
                        <>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={busy}
                            onClick={() => {
                              setWizardIsNew(false);
                              setWizardTicket(current);
                            }}
                          >
                            Edit
                          </Button>
                          <Button type="button" size="sm" disabled={busy} onClick={() => void runSubmit(current)}>
                            Send to finance
                          </Button>
                        </>
                      )}
                      {isFinance && current.status === "waiting" && (
                        <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => void runAct(current, "accept")}>
                          Accept
                        </Button>
                      )}
                      {isFinance && (current.status === "waiting" || current.status === "accepted") && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            disabled={busy}
                            onClick={async () => {
                              const saved = await runAct(current, "draftInvoice");
                              if (saved) {
                                toast("The draft invoice is ready. Check it and issue it on the Invoices page.");
                                if (saved.invoiceId) {
                                  void navigate({ to: "/finance/invoices", search: { open: saved.invoiceId } as never });
                                }
                              }
                            }}
                          >
                            Draft the invoice
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              setNoteDialog({
                                title: "Send the ticket back",
                                lead: "Say what the requester should add or correct. They are told by email.",
                                label: "Send back",
                                action: "return",
                                required: true,
                              })
                            }
                          >
                            Send back
                          </Button>
                          <Button
                            type="button"
                            variant="danger"
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              setNoteDialog({
                                title: "Decline this ticket",
                                lead: "Say why no invoice will be raised.",
                                label: "Decline",
                                action: "decline",
                                required: true,
                                danger: true,
                              })
                            }
                          >
                            Decline
                          </Button>
                        </>
                      )}
                      {current.status === "invoiced" && current.invoiceStatus === "issued" && (isMine(current) || isFinance) && (
                        <Button type="button" size="sm" disabled={busy} onClick={() => setDeliverDialog(true)}>
                          Mark the work delivered
                        </Button>
                      )}
                      {isFinance && (current.status === "delivered" || (current.status === "invoiced" && current.invoiceStatus === "issued")) && (
                        <Button
                          type="button"
                          variant={current.status === "delivered" ? "primary" : "secondary"}
                          size="sm"
                          disabled={busy}
                          onClick={() =>
                            setNoteDialog({
                              title: "Close this ticket",
                              lead:
                                current.payment === "paid"
                                  ? "The invoice is paid."
                                  : "The invoice is not fully paid yet; close only if nothing more is expected.",
                              label: "Close",
                              action: "close",
                              required: false,
                            })
                          }
                        >
                          Close the ticket
                        </Button>
                      )}
                      {isFinance && (current.status === "closed" || current.status === "declined") && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={busy}
                          onClick={() =>
                            setNoteDialog({
                              title: "Reopen this ticket",
                              lead: "",
                              label: "Reopen",
                              action: "reopen",
                              required: false,
                            })
                          }
                        >
                          Reopen
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* 7-stage pipeline */}
                  <ol aria-label="Where this ticket is" className={cn("grid grid-cols-2 gap-1.5 sm:grid-cols-7", current.stage < 0 && "opacity-50")}>
                    {(current.stages?.length ? current.stages : stages).map((name, i) => {
                      const done = i < current.stage;
                      const now = i === current.stage;
                      const label = i === 4 ? (current.payment === "part" ? "Part paid" : "Paid") : name;
                      return (
                        <li
                          key={name}
                          className={cn(
                            "flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs",
                            now
                              ? "border-accent bg-surface-2 font-semibold text-text"
                              : done
                                ? "border-border bg-surface text-text"
                                : "border-border bg-surface text-muted",
                          )}
                        >
                          <span
                            className={cn(
                              "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px]",
                              now ? "bg-accent text-white" : done ? "bg-success text-white" : "bg-surface-2 text-muted",
                            )}
                          >
                            {done ? <Check className="h-3 w-3" aria-hidden /> : i + 1}
                          </span>
                          <span className="truncate">{label}</span>
                        </li>
                      );
                    })}
                  </ol>

                  {lastFinanceNote && (
                    <div className={cn("rounded-md border px-3.5 py-2.5 text-sm", current.status === "declined" ? "border-danger/40 bg-danger-bg text-danger" : "border-warn/40 bg-warn-bg text-warn")}>
                      <strong>{current.status === "returned" ? "Finance asks" : "Declined"}:</strong> {lastFinanceNote.note}
                    </div>
                  )}
                </section>

                {/* What the invoice is for + The invoice */}
                <div className="grid border-b border-border md:grid-cols-2 md:divide-x md:divide-border">
                  <FlatSection title="What the invoice is for" padded className="border-b md:border-b-0">
                    <div className="grid gap-4">
                      <p className="whitespace-pre-line text-sm">{current.description || "Nothing written yet."}</p>
                      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                        {(
                          [
                            ["Client email", current.clientEmail],
                            ["Cost centre", current.costCentre],
                            ["Needed by", day(current.neededBy)],
                            ["Notes", current.notes],
                          ] as const
                        )
                          .filter(([, v]) => Boolean(v))
                          .map(([k, v]) => (
                            <span key={k} className="contents">
                              <dt className="text-muted">{k}</dt>
                              <dd>{v}</dd>
                            </span>
                          ))}
                      </dl>
                      {current.lines.length > 0 && (
                        <div className="overflow-x-auto">
                          <table className="w-full text-sm">
                            <thead>
                              <tr className="border-b border-border text-left text-xs text-muted">
                                <th className="py-1.5 pr-3 font-medium">Line</th>
                                <th className="py-1.5 pr-3 text-right font-medium">Qty</th>
                                <th className="py-1.5 text-right font-medium">Price (GHS)</th>
                              </tr>
                            </thead>
                            <tbody>
                              {current.lines.map((l, idx) => (
                                <tr key={idx} className="border-b border-border">
                                  <td className="py-1.5 pr-3">{l.description}</td>
                                  <td className="py-1.5 pr-3 text-right tabular-nums">{l.quantity || "1"}</td>
                                  <td className="py-1.5 text-right tabular-nums">{l.unitPrice ? gh(l.unitPrice) : "To be priced"}</td>
                                </tr>
                              ))}
                              <tr className="font-semibold">
                                <td className="py-2 pr-3">Estimate before tax</td>
                                <td />
                                <td className="py-2 text-right tabular-nums">{gh(linesTotal(current.lines))}</td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </FlatSection>

                  <FlatSection title="The invoice" padded className="border-b-0">
                    <div className="grid gap-4">
                      {!current.invoiceId && !current.invoiceNumber ? (
                        <p className="text-sm text-muted">
                          {current.status === "waiting" || current.status === "accepted"
                            ? "Not drafted yet. Finance drafts it from this ticket."
                            : "No invoice yet."}
                        </p>
                      ) : (
                        <>
                          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                            {(
                              [
                                ["Invoice", current.invoiceNumber || "Draft (no number until issued)"],
                                [
                                  "State",
                                  current.invoiceStatus === "draft"
                                    ? "Draft, finance is checking it"
                                    : current.invoiceStatus === "void"
                                      ? "Void"
                                      : "Issued",
                                ],
                                ["Amount", current.invoiceGross ? `GHS ${gh(current.invoiceGross)}` : ""],
                                [
                                  "Sent to the client",
                                  current.invoiceStatus === "issued" ? (current.emailed ? "Yes, by email from Centra" : "Not from Centra yet") : "",
                                ],
                                [
                                  "Payment",
                                  current.payment === "paid"
                                    ? "Paid in full"
                                    : current.payment === "part"
                                      ? `Part paid: GHS ${gh(current.received)} of ${gh(current.invoiceGross)}`
                                      : current.invoiceStatus === "issued"
                                        ? "Not paid yet"
                                        : "",
                                ],
                                ["Work delivered", current.deliveredOn ? day(current.deliveredOn) : ""],
                              ] as const
                            )
                              .filter(([, v]) => Boolean(v))
                              .map(([k, v]) => (
                                <span key={k} className="contents">
                                  <dt className="text-muted">{k}</dt>
                                  <dd>{v}</dd>
                                </span>
                              ))}
                          </dl>
                          {current.invoiceId && canSee("invoices", me, unit) && (
                            <div>
                              <Link
                                to="/finance/invoices"
                                search={{ open: current.invoiceId } as never}
                                className="inline-flex h-8 items-center justify-center rounded-md border border-border-strong bg-surface px-3 text-sm font-medium text-text hover:bg-surface-2"
                              >
                                {current.invoiceStatus === "draft" ? "Open the draft to check and issue" : "Open the invoice"}
                              </Link>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </FlatSection>
                </div>

                {/* Supporting documents */}
                <FilesPanel recordId={current.id} unit={unit} email={email} finance={isFinance} />

                {/* Comments */}
                <CommentsPanel recordId={current.id} unitId={unit.id} email={email} />

                {/* History */}
                <FlatSection title="History" padded>
                  <ol className="grid gap-3">
                    {current.steps.map((s, idx) => (
                      <li key={idx} className="text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-surface-2 text-xs font-medium">
                            {initials(s.by)}
                          </span>
                          <strong>{STEP_SAID[s.step] || s.step}</strong>
                          <span className="text-xs text-muted">
                            {day(s.on)} · {s.by}
                          </span>
                        </div>
                        {s.note && <p className="mt-1 pl-9 text-xs text-muted">{s.note}</p>}
                      </li>
                    ))}
                    {!current.steps.length && (
                      <li className="text-sm text-muted">
                        {current.legacy ? "Raised before tickets; its history was not kept." : "Nothing yet. Send it to finance when it is ready."}
                      </li>
                    )}
                  </ol>
                </FlatSection>
              </>
            )}
          </div>
        </div>
      )}

      {/* Guided new / edit ticket wizard */}
      {unit && wizardTicket && (
        <TicketWizardDialog
          ticket={wizardTicket}
          isNew={wizardIsNew}
          unit={unit}
          email={email}
          finance={isFinance}
          clients={clients}
          centres={centres}
          onClose={async (saved, sent) => {
            setWizardTicket(null);
            if (saved && sent) {
              await refreshAll(saved);
              toast(`${saved.number} sent to finance.`);
            } else if (saved) {
              await refreshAll(saved);
            } else {
              await qc.invalidateQueries({ queryKey: ["invoice-requests", unitId] });
            }
          }}
        />
      )}

      {/* Note / reason dialog for return, decline, close, reopen */}
      {current && noteDialog && (
        <NoteActionDialog
          title={noteDialog.title}
          lead={noteDialog.lead}
          label={noteDialog.label}
          required={noteDialog.required}
          danger={noteDialog.danger}
          onClose={() => setNoteDialog(null)}
          onSubmit={async (decision) => {
            const saved = await runAct(current, noteDialog.action, { decision });
            if (saved) {
              toast(`${noteDialog.label}: done.`);
              setNoteDialog(null);
            }
          }}
        />
      )}

      {/* Mark work delivered dialog */}
      {current && deliverDialog && (
        <DeliveredDialog
          onClose={() => setDeliverDialog(false)}
          onSubmit={async (date, note) => {
            const saved = await runAct(current, "delivered", { date, note });
            if (saved) {
              toast("Marked delivered. Finance has been told.");
              setDeliverDialog(false);
            }
          }}
        />
      )}
      </PageBody>
    </PageShell>
  );
}

// ---- Dialogs ----

function NoteActionDialog({
  title,
  lead,
  label,
  required,
  danger,
  onClose,
  onSubmit,
}: {
  title: string;
  lead: string;
  label: string;
  required: boolean;
  danger?: boolean;
  onClose: () => void;
  onSubmit: (decision: string) => Promise<void>;
}) {
  const [decision, setDecision] = useState("");
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (required && !decision.trim()) return;
    setSaving(true);
    try {
      await onSubmit(decision.trim());
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(next) => !next && onClose()}
      title={title}
      description={lead || undefined}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="ticket-note-action-form" variant={danger ? "danger" : "primary"} loading={saving}>
            {label}
          </Button>
        </>
      }
    >
      <form id="ticket-note-action-form" className="grid gap-4" onSubmit={(e) => void handleSubmit(e)}>
        <Field label={required ? "Reason" : "Note (optional)"} htmlFor="ticket-decision">
          <Textarea
            id="ticket-decision"
            rows={3}
            maxLength={1000}
            required={required}
            autoFocus
            value={decision}
            onChange={(e) => setDecision(e.target.value)}
          />
        </Field>
      </form>
    </Dialog>
  );
}

function DeliveredDialog({
  onClose,
  onSubmit,
}: {
  onClose: () => void;
  onSubmit: (date: string, note: string) => Promise<void>;
}) {
  const [date, setDate] = useState(accraToday);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSubmit(date, note.trim());
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(next) => !next && onClose()}
      title="Mark the work delivered"
      description="Finance closes the ticket once the invoice is paid."
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="ticket-deliver-form" loading={saving}>
            Mark delivered
          </Button>
        </>
      }
    >
      <form id="ticket-deliver-form" className="grid gap-4" onSubmit={(e) => void handleSubmit(e)}>
        <Field label="Delivered on" htmlFor="deliver-date">
          <Input id="deliver-date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Note (optional)" htmlFor="deliver-note">
          <Input
            id="deliver-note"
            maxLength={500}
            placeholder="e.g. Handed over to the client's marketing lead"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
      </form>
    </Dialog>
  );
}

// ---- Guided ticket wizard (3-step StepModal) ----

type WizLine = { key: string; description: string; qty: string; unitPrice: string };

function TicketWizardDialog({
  ticket,
  isNew,
  unit,
  email,
  finance,
  clients,
  centres,
  onClose,
}: {
  ticket: Ticket;
  isNew: boolean;
  unit: Unit;
  email: string;
  finance: boolean;
  clients: SavedClient[];
  centres: CostCentre[];
  onClose: (saved: Ticket | null, sent: boolean) => void | Promise<void>;
}) {
  const [clientId, setClientId] = useState(ticket.clientId || "");
  const [clientName, setClientName] = useState(ticket.clientName || "");
  const [clientEmail, setClientEmail] = useState(ticket.clientEmail || "");
  const [description, setDescription] = useState(ticket.description || "");
  const [neededBy, setNeededBy] = useState(ticket.neededBy || "");
  const [costCentre, setCostCentre] = useState(ticket.costCentre || "");
  const [notes, setNotes] = useState(ticket.notes || "");
  const [lines, setLines] = useState<WizLine[]>(() =>
    (ticket.lines || []).map((l) => ({
      key: crypto.randomUUID(),
      description: l.description || "",
      qty: l.quantity || "1",
      unitPrice: l.unitPrice || "",
    })),
  );
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);

  const saveDraft = async (): Promise<Ticket> => {
    const fresh = await callApi<Ticket>("GET", pathFor("/api/invoice-requests/:id", { id: ticket.id }), undefined, unit.id);
    return callApi<Ticket>(
      "PUT",
      pathFor("/api/invoice-requests/:id", { id: ticket.id }),
      {
        expectedUpdatedAt: fresh.updatedAt,
        clientId,
        clientName: clientName.trim(),
        clientEmail: clientEmail.trim(),
        description: description.trim(),
        neededBy,
        costCentre: costCentre.trim(),
        notes: notes.trim(),
        lines: lines
          .filter((l) => l.description.trim() || l.unitPrice.trim())
          .map((l) => ({
            description: l.description.trim(),
            quantity: String(l.qty || "1").replace(/,/g, ""),
            unitPrice: String(l.unitPrice || "").replace(/,/g, ""),
          })),
      },
      unit.id,
    );
  };

  const handleSubmitTicket = async () => {
    setProblem("");
    setSaving(true);
    try {
      await saveDraft();
      const submitted = await callApi<Ticket>("POST", pathFor("/api/invoice-requests/:id/submit", { id: ticket.id }), {}, unit.id);
      await onClose(submitted, true);
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAsDraft = async () => {
    setProblem("");
    setSaving(true);
    try {
      const saved = await saveDraft();
      await onClose(saved, false);
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const estimate = linesTotal(lines.map((l) => ({ quantity: l.qty, unitPrice: l.unitPrice })));

  const steps: StepModalStep[] = [
    {
      id: "client",
      title: "Client & Project",
      subtitle: "Who is the invoice for, and which project or cost centre does it belong to?",
      validate: () => (!clientName.trim() ? "Enter the client's name." : null),
      content: (
        <div className="grid gap-4">
          <Field label="Client name" htmlFor="wiz-client-name">
            <Input
              id="wiz-client-name"
              maxLength={160}
              list="t-client-list"
              autoComplete="off"
              autoFocus
              value={clientName}
              onChange={(e) => {
                const v = e.target.value;
                setClientName(v);
                const c = clients.find((x) => x.name.toLowerCase() === v.trim().toLowerCase());
                setClientId(c ? c.id : "");
                if (c?.email && !clientEmail) setClientEmail(c.email);
              }}
            />
            <datalist id="t-client-list">
              {clients.map((c) => (
                <option key={c.id} value={c.name} />
              ))}
            </datalist>
          </Field>
          <Field label="Client's email (for sending the invoice)" htmlFor="wiz-client-email">
            <Input id="wiz-client-email" type="email" maxLength={160} value={clientEmail} onChange={(e) => setClientEmail(e.target.value)} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Cost centre or project" htmlFor="wiz-centre">
              <Input
                id="wiz-centre"
                list="t-centre-list"
                maxLength={100}
                placeholder="e.g. GIL-MKT"
                value={costCentre}
                onChange={(e) => setCostCentre(e.target.value)}
              />
              <datalist id="t-centre-list">
                {centres.map((c) => (
                  <option key={c.id} value={c.code}>
                    {c.name}
                  </option>
                ))}
              </datalist>
            </Field>
            <Field label="Needed by (optional)" htmlFor="wiz-needed">
              <Input id="wiz-needed" type="date" value={neededBy} onChange={(e) => setNeededBy(e.target.value)} />
            </Field>
          </div>
        </div>
      ),
    },
    {
      id: "work",
      title: "Work & Amount",
      subtitle: "Describe what was agreed. Amounts help finance, though they can price it from the supporting documents.",
      validate: () => (!description.trim() ? "Say what the invoice should cover." : null),
      content: (
        <div className="grid gap-4">
          <Field label="What was agreed or delivered" htmlFor="wiz-desc">
            <Textarea
              id="wiz-desc"
              rows={4}
              maxLength={2000}
              placeholder="e.g. Social media management for December, as in the signed proposal"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>

          <div className="grid gap-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium text-text">Amounts, if you know them</p>
              {lines.length > 0 && (
                <span className="text-xs font-medium tabular-nums text-muted">
                  Estimate: GHS {gh(estimate)}
                </span>
              )}
            </div>
            {lines.map((l, i) => (
              <div key={l.key} className="grid gap-2 sm:grid-cols-[1fr_4.5rem_6.5rem_2.25rem]">
                <Input
                  aria-label={`Line ${i + 1} description`}
                  placeholder="Description"
                  maxLength={300}
                  value={l.description}
                  onChange={(e) => setLines(lines.map((x) => (x.key === l.key ? { ...x, description: e.target.value } : x)))}
                />
                <Input
                  aria-label="Quantity"
                  placeholder="Qty"
                  inputMode="decimal"
                  value={l.qty}
                  onChange={(e) => setLines(lines.map((x) => (x.key === l.key ? { ...x, qty: e.target.value } : x)))}
                />
                <Input
                  aria-label="Unit price (GHS)"
                  placeholder="Price"
                  inputMode="decimal"
                  value={l.unitPrice}
                  onChange={(e) => setLines(lines.map((x) => (x.key === l.key ? { ...x, unitPrice: e.target.value } : x)))}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove line ${i + 1}`}
                  onClick={() => setLines(lines.filter((x) => x.key !== l.key))}
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </Button>
              </div>
            ))}
            {!lines.length && <p className="text-xs text-muted">No amounts yet: finance prices it from the documents.</p>}
            {lines.length < 40 && (
              <div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setLines([...lines, { key: crypto.randomUUID(), description: "", qty: "1", unitPrice: "" }])}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden /> Add a line
                </Button>
              </div>
            )}
          </div>
        </div>
      ),
    },
    {
      id: "notes",
      title: "Notes & Submit",
      subtitle: "Add notes, attach supporting documents (TOR, proposal, contract), and send to finance.",
      content: (
        <div className="grid gap-4">
          <Field label="Notes for finance (optional)" htmlFor="wiz-notes">
            <Textarea id="wiz-notes" rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>

          <FilesPanel recordId={ticket.id} unit={unit} email={email} finance={finance} embedded />

          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-lg border border-border bg-surface-2/40 p-3.5 text-sm">
            {(
              [
                ["Client", clientName],
                ["Client email", clientEmail],
                ["Cost centre", costCentre],
                ["Needed by", day(neededBy)],
                ["The work", description],
                ["Estimate", lines.length ? `GHS ${gh(estimate)} before tax` : "To be priced by finance"],
              ] as const
            )
              .filter(([, v]) => Boolean(v))
              .map(([k, v]) => (
                <span key={k} className="contents">
                  <dt className="text-muted">{k}</dt>
                  <dd className="whitespace-pre-line">{v}</dd>
                </span>
              ))}
          </dl>

          {problem && (
            <p role="alert" className="text-sm text-danger">
              {problem}
            </p>
          )}

          <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-muted">
            <span>Not ready to send yet?</span>
            <Button type="button" variant="secondary" size="sm" disabled={saving} onClick={() => void handleSaveAsDraft()}>
              Save as a draft
            </Button>
          </div>
        </div>
      ),
    },
  ];

  return (
    <StepModal
      open
      onOpenChange={(next) => !next && void onClose(null, false)}
      title={isNew ? "New invoice ticket" : `Edit ${ticket.number || "draft ticket"}`}
      description="Finance is notified as soon as you submit. You can follow progress here and on the Tracker."
      size="lg"
      steps={steps}
      onFinish={handleSubmitTicket}
      finishLabel="Send to finance"
      loading={saving}
    />
  );
}

// ---- Supporting documents (Files) panel ----

async function uploadRequestFile(unitId: string, recordId: string, file: File): Promise<void> {
  let res: Response;
  try {
    res = await fetch(
      address(pathFor("/api/attachments", {}, { kind: "request", record: recordId, name: file.name })),
      requestInit({
        method: "POST",
        headers: { "Content-Type": file.type || "application/octet-stream", "X-Unit": unitId },
        body: file,
      }),
    );
  } catch {
    throw new ApiError("Can't reach the server. Check the connection and try again.", 0);
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(data.error || "Centra could not do that.", res.status);
  }
}

async function downloadRequestFile(unit: Unit, file: Attachment): Promise<string> {
  let res: Response;
  try {
    res = await fetch(address(pathFor("/api/attachments/:id", { id: file.id })), requestInit({ headers: { "X-Unit": unit.id } }));
  } catch {
    throw new Error("Can't reach the server. Check the connection and try again.");
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || "Centra could not do that.");
  }
  const where = await saveBlob(await res.blob(), file.name, folderFor(unit, "Attachments"));
  return desktop ? `Saved and opened ${where}.` : `Downloaded ${file.name}.`;
}

async function shrinkPhoto(file: File): Promise<File> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("That image could not be read. Use a PNG or JPEG."));
      i.src = url;
    });
    for (const max of [2000, 1500, 1000, 700]) {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) break;
      ctx.imageSmoothingQuality = "high";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
      if (blob && blob.size <= MAX_FILE) {
        const stamp = new Date().toISOString().slice(0, 16).replace("T", " ").replace(":", "-");
        return new File([blob], `Document ${stamp}.jpg`, { type: "image/jpeg" });
      }
    }
    throw new Error("The image is still too large after shrinking. Use a smaller file.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function FilesPanel({
  recordId,
  unit,
  email,
  finance,
  embedded = false,
}: {
  recordId: string;
  unit: Unit;
  email: string;
  finance: boolean;
  embedded?: boolean;
}) {
  const [note, setNote] = useState("");
  const [dragging, setDragging] = useState(false);
  const [dropping, setDropping] = useState<Attachment | null>(null);
  const [removing, setRemoving] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);

  const { data, error, refetch } = useQuery({
    queryKey: ["request-files", unit.id, recordId],
    queryFn: () =>
      api("GET /api/attachments", { query: { kind: "request", record: recordId }, unit: unit.id }) as Promise<AttachmentList>,
  });

  const canAdd = Boolean(data?.storage && !data.closed && atLeast(unit, "staff"));

  const upload = async (files: File[]) => {
    let done = 0;
    for (const file of files) {
      if (file.size > MAX_FILE) {
        setNote(`${file.name} is over 10 MB. Scan it at a lower resolution or split it.`);
        continue;
      }
      setNote(`Uploading ${file.name}…`);
      try {
        await uploadRequestFile(unit.id, recordId, file);
        done += 1;
      } catch (err) {
        setNote(`${file.name}: ${(err as Error).message}`);
        await refetch();
        return;
      }
    }
    if (done) setNote(done === 1 ? "File added." : `${done} files added.`);
    await refetch();
  };

  const fileActions = canAdd ? (
    <div className="flex gap-2">
      <Button type="button" variant="secondary" size="sm" onClick={() => camera.current?.click()}>
        Take a photo
      </Button>
      <Button type="button" variant="secondary" size="sm" onClick={() => picker.current?.click()}>
        Add files
      </Button>
    </div>
  ) : undefined;

  const fileBody = (
    <>
      <input
        ref={picker}
        type="file"
        multiple
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          const files = [...(e.target.files || [])];
          e.target.value = "";
          void upload(files);
        }}
      />
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void shrinkPhoto(file).then((small) => upload([small])).catch((err: Error) => setNote(err.message));
        }}
      />
      <p className="text-xs text-muted">Terms of reference, proposals, contracts or delivery notes. PDF, images, Word, Excel, CSV or text, up to 10 MB each.</p>

      <ul className="mt-3 grid gap-2">
        {(data?.attachments ?? []).map((file) => {
          const mine = file.uploadedBy.toLowerCase() === email.toLowerCase();
          return (
            <li key={file.id} className="flex flex-wrap items-center gap-2 text-sm">
              <Badge>{kindOf(file.contentType || "")}</Badge>
              <button
                type="button"
                className="font-medium hover:underline"
                onClick={() => void downloadRequestFile(unit, file).then(setNote).catch((err: Error) => setNote(err.message))}
              >
                {file.name}
              </button>
              <span className="text-xs text-muted">
                {fileSize(file.size)} · added by {file.uploadedByName || file.uploadedBy} on {String(file.uploadedAt).slice(0, 10)}
              </span>
              {!data?.closed && (mine || finance) && (
                <Button type="button" variant="ghost" size="sm" onClick={() => setDropping(file)}>
                  Remove
                </Button>
              )}
            </li>
          );
        })}
        {data && !data.attachments.length && (
          <li className="text-sm text-muted">{canAdd ? "No files yet. Add one, or drop it here." : "No files on this ticket."}</li>
        )}
      </ul>

      <p role="status" className="mt-2 text-sm text-muted">
        {note ||
          (error
            ? (error as Error).message
            : !data
              ? ""
              : data.storage
                ? data.closed
                  ? "This ticket is closed, so its files cannot change."
                  : ""
                : "File storage is not set up on the server yet, so files cannot be added.")}
      </p>

      {dropping && (
        <Dialog
          open
          size="sm"
          onOpenChange={(next) => !next && setDropping(null)}
          title="Remove this file?"
          description={`${dropping.name} leaves this ticket's list. It is kept, with who removed it, in case it is needed later.`}
          footer={
            <>
              <Button type="button" variant="ghost" onClick={() => setDropping(null)} disabled={removing}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                loading={removing}
                onClick={() => {
                  setRemoving(true);
                  void api("POST /api/attachments/:id/remove", { params: { id: dropping.id }, unit: unit.id })
                    .then(() => {
                      setNote(`Removed ${dropping.name}.`);
                      setDropping(null);
                      return refetch();
                    })
                    .catch((err: Error) => setNote(err.message))
                    .finally(() => setRemoving(false));
                }}
              >
                Remove file
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">This removes the file from the active ticket view while retaining an audit trail.</p>
        </Dialog>
      )}
    </>
  );

  if (embedded) {
    return (
      <section
        aria-label="Supporting documents"
        className={cn("rounded-lg border border-border bg-surface-2/30 p-3.5", dragging && "border-accent bg-surface-2")}
        onDragOver={(e) => {
          if (!canAdd) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          setDragging(false);
          if (!canAdd) return;
          e.preventDefault();
          void upload([...e.dataTransfer.files]);
        }}
      >
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-text">Supporting documents</h3>
          {fileActions}
        </div>
        {fileBody}
      </section>
    );
  }

  return (
    <FlatSection
      aria-label="Supporting documents"
      title="Supporting documents"
      action={fileActions}
      padded
      className={cn(dragging && "bg-surface-2/60")}
      onDragOver={(e) => {
        if (!canAdd) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        setDragging(false);
        if (!canAdd) return;
        e.preventDefault();
        void upload([...e.dataTransfer.files]);
      }}
    >
      {fileBody}
    </FlatSection>
  );
}

// ---- Comments panel ----

function CommentsPanel({ recordId, unitId, email }: { recordId: string; unitId: string; email: string }) {
  const qc = useQueryClient();
  const box = useRef<HTMLTextAreaElement>(null);
  const mentions = useRef(new Map<string, string>());
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [posting, setPosting] = useState(false);
  const [choices, setChoices] = useState<Person[]>([]);
  const [pickAt, setPickAt] = useState(0);

  const people = useQuery({
    queryKey: ["comment-people", unitId],
    queryFn: () => callApi<{ people: Person[] }>("GET", "/api/comments/people", undefined, unitId).catch(() => ({ people: [] as Person[] })),
  });
  const comments = useQuery({
    queryKey: ["request-comments", unitId, recordId],
    queryFn: () =>
      api("GET /api/comments", { query: { kind: "request", record: recordId }, unit: unitId }) as Promise<{ comments: Comment[] }>,
  });

  const others = (people.data?.people ?? []).filter((p) => p.email.toLowerCase() !== email.toLowerCase());

  const post = async () => {
    const body = text.trim();
    if (!body) {
      setNote("Write the comment first.");
      return;
    }
    setPosting(true);
    try {
      const named = [...mentions.current.entries()].filter(([, label]) => body.includes(label)).map(([who]) => who);
      await api("POST /api/comments", { query: { kind: "request", record: recordId }, body: { body, mentions: named }, unit: unitId });
      setText("");
      mentions.current.clear();
      setNote(named.length ? "Posted. They have been told." : "Posted.");
      await qc.invalidateQueries({ queryKey: ["request-comments", unitId, recordId] });
    } catch (err) {
      setNote((err as Error).message);
    } finally {
      setPosting(false);
    }
  };

  return (
    <FlatSection aria-label="Comments on this ticket" title="Comments" padded>
      <ol className="grid gap-3">
        {(comments.data?.comments ?? []).map((c) => (
          <li key={c.id} className={cn("text-sm", c.removed && "text-muted")}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-surface-2 text-xs font-medium">
                {initials(c.author, c.authorName)}
              </span>
              <strong>{c.authorName || c.author}</strong>
              <span className="text-xs text-muted">{ago(c.createdAt)}</span>
              {!c.removed && c.author.toLowerCase() === email.toLowerCase() && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    void api("POST /api/comments/:id/remove", { params: { id: c.id }, unit: unitId })
                      .then(() => qc.invalidateQueries({ queryKey: ["request-comments", unitId, recordId] }))
                      .catch((err: Error) => setNote(err.message))
                  }
                >
                  Remove
                </Button>
              )}
            </div>
            <p className="mt-1 whitespace-pre-line">{c.removed ? "Comment removed by its author." : c.body}</p>
          </li>
        ))}
        {comments.data && !comments.data.comments.length && <li className="text-sm text-muted">No comments yet.</li>}
      </ol>

      <Textarea
        ref={box}
        className="mt-3"
        rows={3}
        maxLength={2000}
        placeholder="Write a comment. Type @ to mention someone and let them know."
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const m = /(^|\s)@([^\s@]{0,30})$/.exec(e.target.value.slice(0, e.target.selectionStart));
          setChoices(m ? others.filter((p) => `${p.name} ${p.email}`.toLowerCase().includes(m[2]!.toLowerCase())).slice(0, 6) : []);
          setPickAt(0);
        }}
        onKeyDown={(e) => {
          if (!choices.length) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setPickAt((n) => (n + (e.key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length);
          } else if ((e.key === "Enter" || e.key === "Tab") && choices[pickAt]) {
            e.preventDefault();
            const p = choices[pickAt]!;
            const label = `@${p.name || p.email.split("@")[0]}`;
            mentions.current.set(p.email, label);
            setText((old) => old.replace(/@([^\s@]{0,30})$/, `${label} `));
            setChoices([]);
          }
        }}
      />

      {choices.length > 0 && (
        <div className="mt-1 rounded-md border border-border bg-surface shadow-sm">
          {choices.map((p, i) => (
            <button
              key={p.email}
              type="button"
              className={cn("block w-full px-3 py-2 text-left text-sm", i === pickAt && "bg-surface-2")}
              onMouseDown={(e) => {
                e.preventDefault();
                const label = `@${p.name || p.email.split("@")[0]}`;
                mentions.current.set(p.email, label);
                setText((old) => old.replace(/@([^\s@]{0,30})$/, `${label} `));
                setChoices([]);
              }}
            >
              {p.name || p.email}
            </button>
          ))}
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Select
          aria-label="Mention someone"
          className="h-9 w-auto min-w-44"
          value=""
          onChange={(e) => {
            const p = others.find((x) => x.email === e.target.value);
            if (!p) return;
            const label = `@${p.name || p.email.split("@")[0]}`;
            mentions.current.set(p.email, label);
            setText((old) => `${old}${old && !old.endsWith(" ") ? " " : ""}${label} `);
          }}
        >
          <option value="">Mention someone…</option>
          {others.map((p) => (
            <option key={p.email} value={p.email}>
              {p.name ? `${p.name} (${p.email})` : p.email}
            </option>
          ))}
        </Select>
        <Button type="button" size="sm" disabled={posting} onClick={() => void post()}>
          {posting ? "Posting…" : "Post comment"}
        </Button>
      </div>
      {note && (
        <p role="status" className="mt-2 text-sm text-muted">
          {note}
        </p>
      )}
    </FlatSection>
  );
}

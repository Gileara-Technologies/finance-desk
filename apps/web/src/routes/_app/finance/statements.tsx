import type { ClientStatement, OverdueReminder } from "@finance-desk/contracts";
import { renderDocPdf } from "@finance-desk/core/docpdf";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Download, FileDown, Printer } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { atLeast } from "@/lib/access";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { exportCsv, folderFor, type Cell } from "@/lib/export";
import { address, desktop, requestInit, saveBlob } from "@/lib/platform";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/finance/statements")({ component: StatementsPage });

const amt = (v: string | number | undefined | null) =>
  v === "" || v === undefined || v === null
    ? ""
    : Number(v).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const longDay = (iso: string | null | undefined) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";

function accraToday(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
}

function ago(iso: string): string {
  const seconds = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (!Number.isFinite(seconds)) return "";
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

/** Reads `?name=` on initial load and removes it from the address bar. */
function clientFromUrl(): string {
  const raw = window.location.hash.includes("?") ? window.location.hash.slice(window.location.hash.indexOf("?")) : window.location.search;
  const name = new URLSearchParams(raw).get("name") || "";
  if (!name) return "";
  queueMicrotask(() => {
    const now = window.location.hash.includes("?") ? window.location.hash.slice(window.location.hash.indexOf("?")) : window.location.search;
    if (new URLSearchParams(now).get("name") !== name) return;
    const hash = window.location.hash.includes("?") ? window.location.hash.slice(0, window.location.hash.indexOf("?")) : window.location.hash;
    window.history.replaceState(null, "", `${window.location.pathname}${hash}`);
  });
  return name;
}

async function legacyJson<T>(method: string, path: string, unitId: string, body?: unknown): Promise<T> {
  const res = await fetch(
    address(path),
    requestInit({
      method,
      headers: { "Content-Type": "application/json", ...(unitId ? { "X-Unit": unitId } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(String(data.error || `The server answered ${res.status}`), res.status, data);
  return data as T;
}

async function unitImage(unitId: string, name: "logo" | "icon"): Promise<Uint8Array | undefined> {
  try {
    const res = await fetch(address(`/api/units/${encodeURIComponent(unitId)}/assets/${name}`), requestInit());
    if (!res.ok) return undefined;
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return undefined;
  }
}

interface RecurringSchedule {
  id: string;
  sourceInvoiceId: string;
  sourceNumber?: string;
  client?: string;
  everyLabel: string;
  autoIssue?: boolean;
  endsOn?: string | null;
  active: boolean;
  nextOn?: string | null;
  lastRunOn?: string | null;
  lastNumber?: string | null;
  lastError?: string | null;
  amount?: string;
}

interface CreditNoteRow {
  id: string;
  number: string;
  issuedOn: string;
  invoiceNumber: string;
  client: string;
  reason: string;
  taxable: string;
  nhil: string;
  getfund: string;
  vat: string;
  amount: string;
  refund: string;
  refundMethod?: string;
  refundReference?: string;
}

interface UnitSettings {
  legalName?: string;
  brandName?: string;
  tin?: string;
  address?: string;
  phone?: string;
  email?: string;
}

/** Client balances, per-client statements with PDF/print/CSV export, overdue reminders, recurring invoices, and credit notes. */
function StatementsPage() {
  const unit = useCurrentUnit();
  const unitId = unit?.id || "";
  const finance = atLeast(unit, "finance");
  const qc = useQueryClient();

  const today = accraToday();
  const thisYear = Number(today.slice(0, 4));
  const [search, setSearch] = useState("");
  const [selectedClient, setSelectedClient] = useState("");
  const [from, setFrom] = useState(`${today.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(today);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [reminding, setReminding] = useState<OverdueReminder | null>(null);
  const statementRef = useRef<HTMLDivElement>(null);
  const lastUnit = useRef(unitId);

  useEffect(() => {
    if (lastUnit.current && lastUnit.current !== unitId) {
      setSelectedClient("");
    } else if (!selectedClient) {
      const wanted = clientFromUrl();
      if (wanted) setSelectedClient(wanted);
    }
    lastUnit.current = unitId;
  }, [unitId, selectedClient]);

  const balancesQ = useQuery({
    queryKey: ["client-balances", unitId],
    queryFn: () => api("GET /api/clients/balances", { unit: unitId }),
    enabled: Boolean(unitId),
  });

  const statementQ = useQuery({
    queryKey: ["client-statement", unitId, selectedClient, from, to],
    queryFn: () => api("GET /api/clients/statement", { query: { client: selectedClient, from, to }, unit: unitId }),
    enabled: Boolean(unitId && selectedClient),
    placeholderData: keepPreviousData,
  });

  const remindersQ = useQuery({
    queryKey: ["reminders", unitId],
    queryFn: () => api("GET /api/reminders", { unit: unitId }),
    enabled: Boolean(unitId && finance),
  });

  const recurringQ = useQuery({
    queryKey: ["recurring", unitId],
    queryFn: () => api("GET /api/recurring", { unit: unitId }),
    enabled: Boolean(unitId),
  });

  const creditNotesQ = useQuery({
    queryKey: ["credit-notes-year", unitId, thisYear],
    queryFn: () => legacyJson<{ creditNotes: CreditNoteRow[] }>("GET", `/api/credit-notes?from=${thisYear}-01-01&to=${thisYear}-12-31`, unitId),
    enabled: Boolean(unitId),
  });

  const runRecurring = useMutation({
    mutationFn: (id: string) => legacyJson<{ numbers: string[]; note?: string }>("POST", `/api/recurring/${encodeURIComponent(id)}/run`, unitId),
    onSuccess: (done) => {
      toast(done.numbers.length ? `Issued ${done.numbers.join(", ")}.` : `Made a draft${done.note ? `: ${done.note}` : ". Open Invoices to check and issue it."}`);
      void qc.invalidateQueries({ queryKey: ["recurring", unitId] });
      void qc.invalidateQueries({ queryKey: ["client-balances", unitId] });
    },
    onError: (err: Error) => toast(err.message, "warn"),
  });

  const toggleRecurring = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean; sourceNumber?: string }) =>
      legacyJson("PUT", `/api/recurring/${encodeURIComponent(id)}`, unitId, { active }),
    onSuccess: (_data, vars) => {
      toast(vars.active ? `Started repeating ${vars.sourceNumber || "the invoice"} again.` : `Stopped repeating ${vars.sourceNumber || "the invoice"}.`);
      void qc.invalidateQueries({ queryKey: ["recurring", unitId] });
    },
    onError: (err: Error) => toast(err.message, "warn"),
  });

  const clients = balancesQ.data?.clients ?? [];
  const q = search.trim().toLowerCase();
  const filteredClients = clients.filter((c) => !q || c.name.toLowerCase().includes(q));
  const schedules = (recurringQ.data?.schedules ?? []) as RecurringSchedule[];
  const creditNotes = creditNotesQ.data?.creditNotes ?? [];
  const statement = statementQ.data;

  const openStatement = (name: string) => {
    setSelectedClient(name);
    setTimeout(() => statementRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };

  const savePdf = async (s: ClientStatement) => {
    if (!unit) return;
    setPdfBusy(true);
    try {
      const [settings, logo, icon] = await Promise.all([
        legacyJson<UnitSettings>("GET", "/api/settings", unitId).catch(() => ({} as UnitSettings)),
        unitImage(unitId, "logo"),
        unitImage(unitId, "icon"),
      ]);
      const bytes = await renderDocPdf({
        company: {
          legalName: settings.legalName || unit.legalName || unit.name,
          tin: settings.tin,
          address: settings.address,
          phone: String(settings.phone || "").split(/\n/)[0],
          email: settings.email,
        },
        icon: logo || icon,
        title: "Statement of account",
        subtitle: `${longDay(s.from)} to ${longDay(s.to)}`,
        facts: [
          ["Client", s.client],
          ["Statement date", longDay(s.to)],
          ["Opening balance", `GHS ${amt(s.opening)}`],
          ["Amount owed", `GHS ${amt(s.closing)}`],
        ],
        tables: [
          {
            headers: ["Date", "Details", "Invoice", "Invoiced (GHS)", "Paid (GHS)", "Balance (GHS)"],
            align: ["l", "l", "l", "r", "r", "r"],
            widths: [1.1, 2.4, 1.3, 1.2, 1.2, 1.2],
            rows: [
              [longDay(s.from), "Opening balance", "", "", "", amt(s.opening)],
              ...s.lines.map((l) => [
                longDay(l.date),
                l.kind === "invoice" ? "Invoice" : `Payment${l.detail ? `, ${l.detail}` : ""}`,
                l.reference,
                amt(l.debit),
                amt(l.credit),
                amt(l.balance),
              ]),
            ],
            footer: [["", "Totals for the period", "", amt(s.invoiced), amt(s.paid), amt(s.closing)]],
          },
          {
            title: "What is owed, by age",
            headers: ["Not yet due", "1-30 days late", "31-60 days", "61-90 days", "Over 90 days", "Total owed"],
            align: ["r", "r", "r", "r", "r", "r"],
            rows: [[amt(s.ageing.current), amt(s.ageing.d30), amt(s.ageing.d60), amt(s.ageing.d90), amt(s.ageing.older), amt(s.closing)]],
          },
          ...(s.open.length
            ? [
                {
                  title: "Open invoices",
                  headers: ["Invoice", "Issued", "Due", "Days late", "Owed (GHS)"],
                  align: ["l", "l", "l", "r", "r"] as ("l" | "r")[],
                  rows: s.open.map((o) => [o.number, longDay(o.issuedOn), longDay(o.dueDate), o.daysOverdue ? String(o.daysOverdue) : "-", amt(o.owed)]),
                },
              ]
            : []),
        ],
        notes: [
          "Please pay any amount owed to the bank or mobile money account shown on the invoices, quoting the invoice number. If this statement does not agree with your records, tell us and we will check it together.",
        ],
      });
      const blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
      const where = await saveBlob(blob, `Statement-${s.client}-${s.to}.pdf`, folderFor(unit, "Statements"));
      toast(desktop ? `Saved and opened ${where}.` : "Downloaded the statement.");
    } catch (err) {
      toast((err as Error).message, "warn");
    } finally {
      setPdfBusy(false);
    }
  };

  const runCsv = async (name: string, headers: string[], rows: Cell[][]) => {
    try {
      toast(await exportCsv(name, headers, rows, { unit }));
    } catch (err) {
      toast((err as Error).message, "warn");
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4 print:hidden">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Receivables</p>
          <h1 className="text-2xl font-semibold">Client statements</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            What each client was invoiced, what they paid and what they owe, from this unit's issued invoices. Save a statement as a PDF to send to the client.
          </p>
        </div>
        <div className="cx-actions">
          <Menu.Root>
            <Menu.Trigger className="inline-flex h-9 items-center gap-2 rounded-md border border-border-strong bg-surface px-3 text-sm hover:bg-surface-2">
              <Download className="h-4 w-4" aria-hidden /> Export
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Content align="end" sideOffset={6} className="z-50 min-w-56 rounded-lg border border-border bg-surface p-1 shadow-lg">
                <Menu.Item
                  onSelect={() =>
                    void runCsv(
                      "Client-balances",
                      ["Client", "Invoiced (GHS)", "Received (GHS)", "Owed (GHS)", "Overdue (GHS)", "Open invoices", "Oldest due date"],
                      clients.map((c) => [c.name, Number(c.invoiced), Number(c.received), Number(c.owed), Number(c.overdue), c.openInvoices, c.oldestDue || ""]),
                    )
                  }
                  className="cursor-pointer rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-surface-2"
                >
                  Client balances
                </Menu.Item>
                <Menu.Item
                  onSelect={() =>
                    void runCsv(
                      "Credit-notes",
                      ["Credit note", "Date", "Invoice", "Client", "Reason", "Before tax (GHS)", "NHIL (GHS)", "GETFund (GHS)", "VAT (GHS)", "Amount (GHS)", "Refunded (GHS)", "Refund method", "Refund reference"],
                      creditNotes.map((c) => [
                        c.number,
                        c.issuedOn,
                        c.invoiceNumber,
                        c.client,
                        c.reason,
                        Number(c.taxable),
                        Number(c.nhil),
                        Number(c.getfund),
                        Number(c.vat),
                        Number(c.amount),
                        Number(c.refund),
                        c.refundMethod || "",
                        c.refundReference || "",
                      ]),
                    )
                  }
                  className="cursor-pointer rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-surface-2"
                >
                  Credit notes this year
                </Menu.Item>
                <Menu.Item
                  onSelect={() => {
                    if (!statement) {
                      toast("Open a client's statement first.", "warn");
                      return;
                    }
                    void runCsv(
                      `Statement-${statement.client}`,
                      ["Date", "Kind", "Invoice", "Details", "Invoiced (GHS)", "Paid (GHS)", "Balance (GHS)"],
                      [
                        [statement.from, "Opening balance", "", "", "", "", Number(statement.opening)],
                        ...statement.lines.map((l) => [l.date, l.kind, l.reference, l.detail, l.debit ? Number(l.debit) : "", l.credit ? Number(l.credit) : "", Number(l.balance)]),
                      ],
                    );
                  }}
                  className="cursor-pointer rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-surface-2"
                >
                  This statement
                </Menu.Item>
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
        </div>
      </div>

      {/* Client balances */}
      <Card className="mt-6 print:hidden">
        <CardHeader className="flex-wrap gap-3">
          <Input
            type="search"
            aria-label="Find a client"
            placeholder="Find a client"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="max-w-xs"
          />
        </CardHeader>
        <CardBody>
          {balancesQ.error && <p className="text-sm text-danger">{(balancesQ.error as Error).message}</p>}
          {balancesQ.isLoading && <p className="text-sm text-muted">Loading…</p>}
          {!balancesQ.isLoading && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted">
                    <th className="py-2 pr-3 font-medium">Client</th>
                    <th className="py-2 pr-3 text-right font-medium">Invoiced</th>
                    <th className="py-2 pr-3 text-right font-medium">Received</th>
                    <th className="py-2 pr-3 text-right font-medium">Owed</th>
                    <th className="py-2 pr-3 text-right font-medium">Overdue</th>
                    <th className="py-2 font-medium" />
                  </tr>
                </thead>
                <tbody>
                  {filteredClients.map((c) => (
                    <tr
                      key={c.name}
                      className={cn("border-b border-border last:border-0", selectedClient === c.name && "bg-surface-2/60")}
                    >
                      <td className="py-2.5 pr-3 font-medium">{c.name}</td>
                      <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{amt(c.invoiced)}</td>
                      <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{amt(c.received)}</td>
                      <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{amt(c.owed)}</td>
                      <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">
                        {Number(c.overdue) > 0 ? <Badge tone="danger">{amt(c.overdue)}</Badge> : "-"}
                      </td>
                      <td className="whitespace-nowrap py-2.5 text-right">
                        <Button variant="secondary" size="sm" onClick={() => openStatement(c.name)}>
                          Statement
                        </Button>
                      </td>
                    </tr>
                  ))}
                  {!filteredClients.length && (
                    <tr>
                      <td colSpan={6} className="py-4 text-sm text-muted">
                        {q ? "No client matches that." : "No issued invoices on this unit yet."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      {/* Overdue invoices to chase (finance+) */}
      {finance && (
        <Card className="mt-6 print:hidden">
          <CardHeader className="block">
            <h2 className="font-semibold">Overdue invoices to chase</h2>
            <p className="mt-0.5 text-xs text-muted">
              Issued invoices past their due date with something still owed. Nothing is sent until you press Remind and then Send.
            </p>
          </CardHeader>
          <CardBody>
            {remindersQ.error && <p className="text-sm text-danger">{(remindersQ.error as Error).message}</p>}
            {remindersQ.isLoading && <p className="text-sm text-muted">Loading…</p>}
            {remindersQ.data && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted">
                      <th className="py-2 pr-3 font-medium">Invoice</th>
                      <th className="py-2 pr-3 font-medium">Client</th>
                      <th className="py-2 pr-3 text-right font-medium">Days late</th>
                      <th className="py-2 pr-3 text-right font-medium">Owed</th>
                      <th className="py-2 pr-3 font-medium">Last emailed</th>
                      <th className="py-2 font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {remindersQ.data.invoices.map((r) => (
                      <tr key={r.id} className="border-b border-border last:border-0">
                        <td className="whitespace-nowrap py-2.5 pr-3 font-mono text-xs">{r.number || "—"}</td>
                        <td className="py-2.5 pr-3">
                          {r.client}
                          {!r.email && <span className="text-muted"> (no email on the invoice)</span>}
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{r.daysLate}</td>
                        <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{amt(r.balance)}</td>
                        <td className="whitespace-nowrap py-2.5 pr-3 text-muted">
                          {r.lastSentAt ? `${ago(r.lastSentAt)}${r.lastOpenedAt ? ", opened" : ""}` : "Never"}
                        </td>
                        <td className="whitespace-nowrap py-2.5 text-right">
                          <Button variant="secondary" size="sm" onClick={() => setReminding(r)}>
                            Remind
                          </Button>
                        </td>
                      </tr>
                    ))}
                    {!remindersQ.data.invoices.length && (
                      <tr>
                        <td colSpan={6} className="py-4 text-sm text-muted">
                          Nothing is overdue.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </CardBody>
        </Card>
      )}

      {/* Recurring invoices */}
      {(schedules.length > 0 || finance) && (
        <Card className="mt-6 print:hidden">
          <CardHeader className="block">
            <h2 className="font-semibold">Recurring invoices</h2>
            <p className="mt-0.5 text-xs text-muted">
              Invoices that repeat: retainers and subscriptions. Set one up from an issued invoice with Repeat. Centra makes each new invoice early in the morning of its date and tells finance.
            </p>
          </CardHeader>
          <CardBody>
            {recurringQ.error && <p className="text-sm text-danger">{(recurringQ.error as Error).message}</p>}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted">
                    <th className="py-2 pr-3 font-medium">Pattern</th>
                    <th className="py-2 pr-3 font-medium">Client</th>
                    <th className="py-2 pr-3 font-medium">How often</th>
                    <th className="py-2 pr-3 font-medium">Next</th>
                    <th className="py-2 pr-3 font-medium">Last made</th>
                    <th className="py-2 pr-3 text-right font-medium">Amount</th>
                    <th className="py-2 font-medium" />
                  </tr>
                </thead>
                <tbody>
                  {schedules.map((r) => {
                    const how = `${r.everyLabel}${r.autoIssue ? ", issued" : ", as drafts"}${r.endsOn ? ` until ${longDay(r.endsOn)}` : ""}`;
                    const last = r.lastRunOn ? `${r.lastNumber || ""} on ${longDay(r.lastRunOn)}${r.lastError ? ` (${r.lastError})` : ""}` : "Not yet";
                    const canRestart = finance && !r.active && (!r.endsOn || r.endsOn >= new Date().toISOString().slice(0, 10));
                    return (
                      <tr key={r.id} className="border-b border-border last:border-0">
                        <td className="whitespace-nowrap py-2.5 pr-3 font-mono text-xs">{r.sourceNumber || "—"}</td>
                        <td className="py-2.5 pr-3">{r.client || ""}</td>
                        <td className="py-2.5 pr-3">{how}</td>
                        <td className="whitespace-nowrap py-2.5 pr-3">{r.active ? longDay(r.nextOn) : "Stopped"}</td>
                        <td className="py-2.5 pr-3 text-muted">{last}</td>
                        <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{amt(r.amount)}</td>
                        <td className="whitespace-nowrap py-2.5 text-right">
                          <div className="inline-flex gap-2">
                            {finance && r.active && (
                              <>
                                <Button variant="secondary" size="sm" disabled={runRecurring.isPending} onClick={() => runRecurring.mutate(r.id)}>
                                  Make it now
                                </Button>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={toggleRecurring.isPending}
                                  onClick={() => toggleRecurring.mutate({ id: r.id, active: false, sourceNumber: r.sourceNumber })}
                                >
                                  Stop
                                </Button>
                              </>
                            )}
                            {canRestart && (
                              <Button
                                variant="secondary"
                                size="sm"
                                disabled={toggleRecurring.isPending}
                                onClick={() => toggleRecurring.mutate({ id: r.id, active: true, sourceNumber: r.sourceNumber })}
                              >
                                Start again
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {!schedules.length && (
                    <tr>
                      <td colSpan={7} className="py-4 text-sm text-muted">
                        No invoices repeat yet. Open an issued invoice and press Repeat.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardBody>
        </Card>
      )}

      {/* Credit notes this year */}
      {creditNotes.length > 0 && (
        <Card className="mt-6 print:hidden">
          <CardHeader className="block">
            <h2 className="font-semibold">Credit notes this year</h2>
            <p className="mt-0.5 text-xs text-muted">
              Raised from an issued invoice with Credit note. Each takes its tax off the VAT return of the month it is dated in.
            </p>
          </CardHeader>
          <CardBody>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted">
                    <th className="py-2 pr-3 font-medium">Credit note</th>
                    <th className="py-2 pr-3 font-medium">Date</th>
                    <th className="py-2 pr-3 font-medium">Invoice</th>
                    <th className="py-2 pr-3 font-medium">Client</th>
                    <th className="py-2 pr-3 font-medium">Reason</th>
                    <th className="py-2 pr-3 text-right font-medium">Amount</th>
                    <th className="py-2 text-right font-medium">Refunded</th>
                  </tr>
                </thead>
                <tbody>
                  {creditNotes.map((c) => (
                    <tr key={c.id} className="border-b border-border last:border-0">
                      <td className="whitespace-nowrap py-2.5 pr-3 font-mono text-xs">{c.number}</td>
                      <td className="whitespace-nowrap py-2.5 pr-3">{longDay(c.issuedOn)}</td>
                      <td className="whitespace-nowrap py-2.5 pr-3 font-mono text-xs">{c.invoiceNumber}</td>
                      <td className="py-2.5 pr-3">{c.client}</td>
                      <td className="py-2.5 pr-3 text-muted">{c.reason}</td>
                      <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{amt(c.amount)}</td>
                      <td className="whitespace-nowrap py-2.5 text-right tabular-nums">{Number(c.refund) ? amt(c.refund) : "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardBody>
        </Card>
      )}

      {/* Selected client statement */}
      {selectedClient && (
        <div ref={statementRef} className="mt-6">
          <Card>
            <CardHeader className="flex-wrap gap-3">
              <div>
                <h2 className="text-lg font-semibold">{statement?.client || selectedClient}</h2>
                <p className="text-xs text-muted">{statement ? `${longDay(statement.from)} to ${longDay(statement.to)}` : "Loading statement…"}</p>
              </div>
              <div className="cx-actions flex flex-wrap items-end gap-2 print:hidden">
                <div className="cx-field">
                  <label htmlFor="statement-from">From</label>
                  <Input id="statement-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9 w-full sm:w-40" />
                </div>
                <div className="cx-field">
                  <label htmlFor="statement-to">To</label>
                  <Input id="statement-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9 w-full sm:w-40" />
                </div>
                <Button variant="secondary" size="sm" onClick={() => window.print()}>
                  <Printer className="h-4 w-4" aria-hidden /> Print
                </Button>
                <Button size="sm" disabled={!statement || pdfBusy} onClick={() => statement && void savePdf(statement)}>
                  <FileDown className="h-4 w-4" aria-hidden /> {pdfBusy ? "Preparing…" : "Save as PDF"}
                </Button>
              </div>
            </CardHeader>
            <CardBody>
              {statementQ.error && <p className="text-sm text-danger">{(statementQ.error as Error).message}</p>}
              {statement && (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {[
                      ["Opening balance", statement.opening, `On ${longDay(statement.from)}`],
                      ["Invoiced", statement.invoiced, "In this period"],
                      ["Paid", statement.paid, "In this period"],
                      ["Owed at the end", statement.closing, `On ${longDay(statement.to)}`],
                    ].map(([label, value, sub]) => (
                      <div key={label} className="rounded-lg border border-border bg-surface-2/40 p-3.5">
                        <span className="text-xs font-medium uppercase tracking-wide text-muted">{label}</span>
                        <strong className="mt-1 block text-xl font-semibold tabular-nums">GHS {amt(value)}</strong>
                        <span className="text-xs text-muted">{sub}</span>
                      </div>
                    ))}
                  </div>

                  <div className="mt-5 overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border text-left text-xs text-muted">
                          <th className="py-2 pr-3 font-medium">Date</th>
                          <th className="py-2 pr-3 font-medium">Details</th>
                          <th className="py-2 pr-3 font-medium">Invoice</th>
                          <th className="py-2 pr-3 text-right font-medium">Invoiced</th>
                          <th className="py-2 pr-3 text-right font-medium">Paid</th>
                          <th className="py-2 text-right font-medium">Balance</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr className="border-b border-border">
                          <td className="whitespace-nowrap py-2.5 pr-3">{longDay(statement.from)}</td>
                          <td className="py-2.5 pr-3 font-medium">Opening balance</td>
                          <td className="py-2.5 pr-3" />
                          <td className="py-2.5 pr-3 text-right tabular-nums" />
                          <td className="py-2.5 pr-3 text-right tabular-nums" />
                          <td className="whitespace-nowrap py-2.5 text-right tabular-nums">{amt(statement.opening)}</td>
                        </tr>
                        {statement.lines.map((l, i) => (
                          <tr key={`${l.date}-${l.reference}-${i}`} className="border-b border-border last:border-0">
                            <td className="whitespace-nowrap py-2.5 pr-3">{longDay(l.date)}</td>
                            <td className="py-2.5 pr-3">
                              {l.kind === "invoice" ? `Invoice${l.detail ? ` · ${l.detail}` : ""}` : `Payment · ${l.detail}`}
                            </td>
                            <td className="whitespace-nowrap py-2.5 pr-3 font-mono text-xs">{l.reference}</td>
                            <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{amt(l.debit)}</td>
                            <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{amt(l.credit)}</td>
                            <td className="whitespace-nowrap py-2.5 text-right tabular-nums">{amt(l.balance)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Ageing breakdown */}
                  <div className="mt-6">
                    <h3 className="mb-2 text-sm font-semibold">What is owed, by age</h3>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-border text-right text-xs text-muted">
                            <th className="py-2 pr-3 font-medium">Not yet due</th>
                            <th className="py-2 pr-3 font-medium">1–30 days late</th>
                            <th className="py-2 pr-3 font-medium">31–60 days</th>
                            <th className="py-2 pr-3 font-medium">61–90 days</th>
                            <th className="py-2 pr-3 font-medium">Over 90 days</th>
                            <th className="py-2 font-medium">Total owed</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{amt(statement.ageing.current)}</td>
                            <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{amt(statement.ageing.d30)}</td>
                            <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{amt(statement.ageing.d60)}</td>
                            <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{amt(statement.ageing.d90)}</td>
                            <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{amt(statement.ageing.older)}</td>
                            <td className="whitespace-nowrap py-2 text-right font-semibold tabular-nums">{amt(statement.closing)}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {statement.open.length > 0 && (
                    <div className="mt-6">
                      <h3 className="mb-2 text-sm font-semibold">Open invoices</h3>
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b border-border text-left text-xs text-muted">
                              <th className="py-2 pr-3 font-medium">Invoice</th>
                              <th className="py-2 pr-3 font-medium">Issued</th>
                              <th className="py-2 pr-3 font-medium">Due</th>
                              <th className="py-2 pr-3 text-right font-medium">Days late</th>
                              <th className="py-2 text-right font-medium">Owed (GHS)</th>
                            </tr>
                          </thead>
                          <tbody>
                            {statement.open.map((o) => (
                              <tr key={o.number} className="border-b border-border last:border-0">
                                <td className="whitespace-nowrap py-2 pr-3 font-mono text-xs">{o.number}</td>
                                <td className="whitespace-nowrap py-2 pr-3">{longDay(o.issuedOn)}</td>
                                <td className="whitespace-nowrap py-2 pr-3">{longDay(o.dueDate)}</td>
                                <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{o.daysOverdue ? String(o.daysOverdue) : "-"}</td>
                                <td className="whitespace-nowrap py-2 text-right tabular-nums">{amt(o.owed)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </>
              )}
            </CardBody>
          </Card>
        </div>
      )}

      {reminding && (
        <ReminderEmailDialog
          reminder={reminding}
          unitId={unitId}
          onClose={() => setReminding(null)}
          onSent={(sent) => {
            toast(`Reminder about ${sent.number || reminding.number || "the invoice"} sent to ${sent.to}.`);
            void qc.invalidateQueries({ queryKey: ["reminders", unitId] });
          }}
        />
      )}
    </div>
  );
}

function ReminderEmailDialog({
  reminder,
  unitId,
  onClose,
  onSent,
}: {
  reminder: OverdueReminder;
  unitId: string;
  onClose: () => void;
  onSent: (sent: { number?: string | null; to: string }) => void;
}) {
  const draftQ = useQuery({
    queryKey: ["invoice-email", unitId, reminder.id, "reminder"],
    queryFn: () => api("GET /api/invoices/:id/email", { params: { id: reminder.id }, query: { kind: "reminder" }, unit: unitId }),
  });

  const [to, setTo] = useState(reminder.email || "");
  const [cc, setCc] = useState("");
  const [note, setNote] = useState("");
  const [payLink, setPayLink] = useState(false);

  useEffect(() => {
    if (!draftQ.data) return;
    setTo(draftQ.data.draft.to || "");
    setPayLink(Boolean(draftQ.data.draft.canPayOnline));
  }, [draftQ.data]);

  const send = useMutation({
    mutationFn: () =>
      api("POST /api/invoices/:id/email", {
        params: { id: reminder.id },
        body: { kind: "reminder", to: to.trim(), cc: cc.trim(), note: note.trim(), payLink },
        unit: unitId,
      }),
    onSuccess: (sent) => {
      onSent(sent);
      onClose();
    },
  });

  const d = draftQ.data?.draft;

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Send reminder for ${reminder.number || "invoice"}`}
      description={d?.replyTo ? `Replies go to ${d.replyTo}.` : "Check the message before sending."}
    >
      {draftQ.isLoading && <p className="text-sm text-muted">Preparing message…</p>}
      {draftQ.error && <p className="text-sm text-danger">{(draftQ.error as Error).message}</p>}
      {d && (
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            send.mutate();
          }}
        >
          <Field label="Send to" htmlFor="rem-to">
            <Input id="rem-to" type="email" required placeholder="accounts@client.com" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
          <Field label="Copy to (optional, up to five, separated by commas)" htmlFor="rem-cc">
            <Input id="rem-cc" autoComplete="off" maxLength={500} placeholder="e.g. md@client.com, procurement@client.com" value={cc} onChange={(e) => setCc(e.target.value)} />
          </Field>
          <Field label="Your note" htmlFor="rem-note">
            <Textarea id="rem-note" rows={2} maxLength={1000} placeholder="Optional: a line of your own, added to the message" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          {d.canPayOnline && (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={payLink} onChange={(e) => setPayLink(e.target.checked)} />
              Include a Pay online button (mobile money, card or bank). A new link replaces any earlier one.
            </label>
          )}
          <div>
            <h3 className="mb-1 text-sm font-semibold">The message</h3>
            <pre className="whitespace-pre-wrap rounded-md bg-surface-2 p-3 text-xs">{d.text}</pre>
          </div>
          {draftQ.data && draftQ.data.emails.length > 0 && (
            <div>
              <h3 className="mb-1 text-sm font-semibold">Sent before</h3>
              <ul className="grid gap-1 text-xs text-muted">
                {draftQ.data.emails.slice(0, 5).map((e) => (
                  <li key={e.id}>
                    {longDay(e.sentAt)} · {e.kind} to {e.to} ({e.status}
                    {e.openedAt ? `, opened ${ago(e.openedAt)}` : ""})
                  </li>
                ))}
              </ul>
            </div>
          )}
          {send.error && <p className="text-sm text-danger">{(send.error as Error).message}</p>}
          <div className="cx-actions flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={send.isPending || !to.trim()}>
              {send.isPending ? "Sending…" : "Send"}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

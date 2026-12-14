import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { EmptyState, FilterBar, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import type { ClientStatement, OverdueReminder } from "@finance-desk/contracts";
import { renderDocPdf } from "@finance-desk/core/docpdf";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Download, FileDown, FileText, Printer, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { atLeast } from "@/lib/access";
import { api, ApiError } from "@/lib/api";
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

  const totals = useMemo(() => {
    return clients.reduce(
      (acc, c) => ({
        invoiced: acc.invoiced + Number(c.invoiced || 0),
        received: acc.received + Number(c.received || 0),
        owed: acc.owed + Number(c.owed || 0),
        overdue: acc.overdue + Number(c.overdue || 0),
      }),
      { invoiced: 0, received: 0, owed: 0, overdue: 0 },
    );
  }, [clients]);

  const clientColumns = useMemo<DataGridColumn<(typeof clients)[number]>[]>(
    () => [
      {
        key: "name",
        header: "Client",
        minWidth: 180,
        sortable: true,
        sortValue: (c) => c.name,
        render: (c) => <span className="font-medium text-text">{c.name}</span>,
      },
      {
        key: "invoiced",
        header: "Invoiced",
        align: "right",
        minWidth: 110,
        sortable: true,
        sortValue: (c) => Number(c.invoiced || 0),
        render: (c) => <span className="whitespace-nowrap tabular-nums">{amt(c.invoiced)}</span>,
      },
      {
        key: "received",
        header: "Received",
        align: "right",
        minWidth: 110,
        sortable: true,
        sortValue: (c) => Number(c.received || 0),
        render: (c) => <span className="whitespace-nowrap tabular-nums">{amt(c.received)}</span>,
      },
      {
        key: "owed",
        header: "Owed",
        align: "right",
        minWidth: 110,
        sortable: true,
        sortValue: (c) => Number(c.owed || 0),
        render: (c) => <span className="whitespace-nowrap font-medium tabular-nums">{amt(c.owed)}</span>,
      },
      {
        key: "overdue",
        header: "Overdue",
        align: "right",
        minWidth: 110,
        sortable: true,
        sortValue: (c) => Number(c.overdue || 0),
        render: (c) =>
          Number(c.overdue) > 0 ? <Badge tone="danger">{amt(c.overdue)}</Badge> : <span className="text-muted">-</span>,
      },
      {
        key: "action",
        header: "",
        align: "right",
        minWidth: 100,
        hideable: false,
        render: (c) => (
          <Button
            variant="secondary"
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              openStatement(c.name);
            }}
          >
            Statement
          </Button>
        ),
      },
    ],
    [],
  );

  const overdueColumns = useMemo<DataGridColumn<OverdueReminder>[]>(
    () => [
      {
        key: "number",
        header: "Invoice",
        minWidth: 120,
        sortable: true,
        sortValue: (r) => r.number || "",
        render: (r) => <span className="whitespace-nowrap font-mono text-xs">{r.number || "—"}</span>,
      },
      {
        key: "client",
        header: "Client",
        minWidth: 180,
        sortable: true,
        sortValue: (r) => r.client,
        render: (r) => (
          <span>
            {r.client}
            {!r.email && <span className="text-muted"> (no email on the invoice)</span>}
          </span>
        ),
      },
      {
        key: "daysLate",
        header: "Days late",
        align: "right",
        minWidth: 90,
        sortable: true,
        sortValue: (r) => r.daysLate,
        render: (r) => <span className="whitespace-nowrap tabular-nums">{r.daysLate}</span>,
      },
      {
        key: "balance",
        header: "Owed",
        align: "right",
        minWidth: 110,
        sortable: true,
        sortValue: (r) => Number(r.balance || 0),
        render: (r) => <span className="whitespace-nowrap font-medium tabular-nums">{amt(r.balance)}</span>,
      },
      {
        key: "lastSentAt",
        header: "Last emailed",
        minWidth: 130,
        render: (r) => (
          <span className="whitespace-nowrap text-muted">
            {r.lastSentAt ? `${ago(r.lastSentAt)}${r.lastOpenedAt ? ", opened" : ""}` : "Never"}
          </span>
        ),
      },
      {
        key: "action",
        header: "",
        align: "right",
        minWidth: 90,
        hideable: false,
        render: (r) => (
          <Button variant="secondary" size="sm" onClick={() => setReminding(r)}>
            Remind
          </Button>
        ),
      },
    ],
    [],
  );

  const recurringColumns = useMemo<DataGridColumn<RecurringSchedule>[]>(
    () => [
      {
        key: "sourceNumber",
        header: "Pattern",
        minWidth: 110,
        render: (r) => <span className="whitespace-nowrap font-mono text-xs">{r.sourceNumber || "—"}</span>,
      },
      {
        key: "client",
        header: "Client",
        minWidth: 150,
        render: (r) => <span>{r.client || ""}</span>,
      },
      {
        key: "how",
        header: "How often",
        minWidth: 170,
        render: (r) => (
          <span>{`${r.everyLabel}${r.autoIssue ? ", issued" : ", as drafts"}${r.endsOn ? ` until ${longDay(r.endsOn)}` : ""}`}</span>
        ),
      },
      {
        key: "nextOn",
        header: "Next",
        minWidth: 110,
        render: (r) => <span className="whitespace-nowrap">{r.active ? longDay(r.nextOn) : "Stopped"}</span>,
      },
      {
        key: "lastRunOn",
        header: "Last made",
        minWidth: 150,
        render: (r) => (
          <span className="text-muted">
            {r.lastRunOn ? `${r.lastNumber || ""} on ${longDay(r.lastRunOn)}${r.lastError ? ` (${r.lastError})` : ""}` : "Not yet"}
          </span>
        ),
      },
      {
        key: "amount",
        header: "Amount",
        align: "right",
        minWidth: 110,
        render: (r) => <span className="whitespace-nowrap tabular-nums">{amt(r.amount)}</span>,
      },
      {
        key: "actions",
        header: "",
        align: "right",
        minWidth: 170,
        hideable: false,
        render: (r) => {
          const canRestart = finance && !r.active && (!r.endsOn || r.endsOn >= new Date().toISOString().slice(0, 10));
          return (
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
          );
        },
      },
    ],
    [finance, runRecurring, toggleRecurring],
  );

  const creditColumns = useMemo<DataGridColumn<CreditNoteRow>[]>(
    () => [
      {
        key: "number",
        header: "Credit note",
        minWidth: 120,
        render: (c) => <span className="whitespace-nowrap font-mono text-xs">{c.number}</span>,
      },
      {
        key: "issuedOn",
        header: "Date",
        minWidth: 110,
        render: (c) => <span className="whitespace-nowrap">{longDay(c.issuedOn)}</span>,
      },
      {
        key: "invoiceNumber",
        header: "Invoice",
        minWidth: 120,
        render: (c) => <span className="whitespace-nowrap font-mono text-xs">{c.invoiceNumber}</span>,
      },
      {
        key: "client",
        header: "Client",
        minWidth: 160,
        render: (c) => <span>{c.client}</span>,
      },
      {
        key: "reason",
        header: "Reason",
        minWidth: 180,
        render: (c) => <span className="text-muted">{c.reason}</span>,
      },
      {
        key: "amount",
        header: "Amount",
        align: "right",
        minWidth: 110,
        render: (c) => <span className="whitespace-nowrap tabular-nums">{amt(c.amount)}</span>,
      },
      {
        key: "refund",
        header: "Refunded",
        align: "right",
        minWidth: 110,
        render: (c) => <span className="whitespace-nowrap tabular-nums">{Number(c.refund) ? amt(c.refund) : "-"}</span>,
      },
    ],
    [],
  );

  return (
    <PageShell>
      <PageHeader
        icon={<FileText />}
        title="Client statements"
        className="print:hidden"
        actions={
          <Menu.Root>
            <Menu.Trigger className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium hover:bg-surface-2">
              <Download className="h-3.5 w-3.5" aria-hidden /> Export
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
        }
      />

      <PageBody flush>
        <StatStrip cols={4} className="print:hidden">
          <MetricTile label="Invoiced" value={`GHS ${amt(totals.invoiced)}`} hint={`${clients.length} clients`} tone="accent" />
          <MetricTile label="Received" value={`GHS ${amt(totals.received)}`} hint="Collected to date" tone="ok" />
          <MetricTile label="Owed" value={`GHS ${amt(totals.owed)}`} hint="Open balance" tone={totals.owed > 0 ? "warn" : "default"} />
          <MetricTile label="Overdue" value={`GHS ${amt(totals.overdue)}`} hint="Past due date" tone={totals.overdue > 0 ? "danger" : "default"} />
        </StatStrip>

        <FilterBar className="print:hidden">
          <Input
            type="search"
            aria-label="Find a client"
            placeholder="Find a client"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-8 w-64 text-xs"
          />
        </FilterBar>

        {/* Client balances */}
        <div className="print:hidden">
          {balancesQ.error && <p className="border-b border-border px-5 py-3 text-sm text-danger md:px-6">{(balancesQ.error as Error).message}</p>}
          {balancesQ.isLoading ? (
            <p className="border-b border-border px-5 py-6 text-sm text-muted md:px-6">Loading client balances…</p>
          ) : (
            <DataGrid
              id="finance-statements-clients"
              flush
              columns={clientColumns}
              rows={filteredClients}
              rowKey={(c) => c.name}
              onRowOpen={(c) => openStatement(c.name)}
              rowClassName={(c) => (selectedClient === c.name ? "bg-surface-2/70" : "")}
              empty={
                <EmptyState
                  compact
                  title={q ? "No client matches that" : "No issued invoices on this unit yet"}
                  description={q ? "Try a different client name." : "Client balances will appear here once invoices are issued."}
                />
              }
            />
          )}
        </div>

        {/* Selected client statement */}
        {selectedClient && (
          <div ref={statementRef}>
            <FlatSection
              title={
                <span>
                  {statement?.client || selectedClient}
                  <span className="ml-2 font-normal text-muted">
                    · {statement ? `${longDay(statement.from)} to ${longDay(statement.to)}` : "Loading statement…"}
                  </span>
                </span>
              }
              action={
                <div className="cx-actions flex flex-wrap items-center gap-2 print:hidden">
                  <Input id="statement-from" aria-label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-36 text-xs" />
                  <Input id="statement-to" aria-label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-36 text-xs" />
                  <Button variant="secondary" size="sm" onClick={() => window.print()}>
                    <Printer className="h-3.5 w-3.5" aria-hidden /> Print
                  </Button>
                  <Button size="sm" disabled={!statement || pdfBusy} onClick={() => statement && void savePdf(statement)}>
                    <FileDown className="h-3.5 w-3.5" aria-hidden /> {pdfBusy ? "Preparing…" : "Save as PDF"}
                  </Button>
                  <Button variant="ghost" size="sm" aria-label="Close statement" onClick={() => setSelectedClient("")}>
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </Button>
                </div>
              }
            >
              {statementQ.error && <p className="px-5 py-3 text-sm text-danger md:px-6">{(statementQ.error as Error).message}</p>}
              {statement && (
                <>
                  <StatStrip cols={4}>
                    <MetricTile label="Opening balance" value={`GHS ${amt(statement.opening)}`} hint={`On ${longDay(statement.from)}`} />
                    <MetricTile label="Invoiced" value={`GHS ${amt(statement.invoiced)}`} hint="In this period" tone="accent" />
                    <MetricTile label="Paid" value={`GHS ${amt(statement.paid)}`} hint="In this period" tone="ok" />
                    <MetricTile label="Owed at the end" value={`GHS ${amt(statement.closing)}`} hint={`On ${longDay(statement.to)}`} tone={Number(statement.closing) > 0 ? "warn" : "default"} />
                  </StatStrip>

                  <div className="grid gap-6 px-5 py-5 md:px-6">
                    <div className="overflow-x-auto">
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
                    <div>
                      <h3 className="mb-2 text-xs font-semibold uppercase tracking-[0.05em] text-text/65">What is owed, by age</h3>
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
                      <div>
                        <h3 className="mb-2 text-xs font-semibold uppercase tracking-[0.05em] text-text/65">Open invoices</h3>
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
                  </div>
                </>
              )}
            </FlatSection>
          </div>
        )}

        {/* Overdue invoices to chase (finance+) */}
        {finance && (
          <FlatSection title="Overdue invoices to chase" className="print:hidden">
            {remindersQ.error && <p className="px-5 py-3 text-sm text-danger md:px-6">{(remindersQ.error as Error).message}</p>}
            {remindersQ.isLoading ? (
              <p className="px-5 py-4 text-sm text-muted md:px-6">Loading…</p>
            ) : (
              <DataGrid
                id="finance-statements-overdue"
                flush
                columns={overdueColumns}
                rows={remindersQ.data?.invoices ?? []}
                rowKey={(r) => r.id}
                empty={
                  <EmptyState
                    compact
                    title="Nothing is overdue"
                    description="Issued invoices past their due date with an open balance will appear here."
                  />
                }
              />
            )}
          </FlatSection>
        )}

        {/* Recurring invoices */}
        {(schedules.length > 0 || finance) && (
          <FlatSection title="Recurring invoices" className="print:hidden">
            {recurringQ.error && <p className="px-5 py-3 text-sm text-danger md:px-6">{(recurringQ.error as Error).message}</p>}
            <DataGrid
              id="finance-statements-recurring"
              flush
              columns={recurringColumns}
              rows={schedules}
              rowKey={(r) => r.id}
              empty={
                <EmptyState
                  compact
                  title="No invoices repeat yet"
                  description="Open an issued invoice and choose Repeat to schedule retainers or subscriptions."
                />
              }
            />
          </FlatSection>
        )}

        {/* Credit notes this year */}
        {creditNotes.length > 0 && (
          <FlatSection title="Credit notes this year" className="print:hidden">
            <DataGrid
              id="finance-statements-credits"
              flush
              columns={creditColumns}
              rows={creditNotes}
              rowKey={(c) => c.id}
            />
          </FlatSection>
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
      </PageBody>
    </PageShell>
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
      size="lg"
      onOpenChange={(open) => !open && onClose()}
      title={`Send reminder for ${reminder.number || "invoice"}`}
      description={d?.replyTo ? `Replies go to ${d.replyTo}.` : "Check the message before sending."}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={send.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="stmt-reminder-form" loading={send.isPending} disabled={!d || !to.trim()}>
            Send
          </Button>
        </>
      }
    >
      {draftQ.isLoading && <p className="text-sm text-muted">Preparing message…</p>}
      {draftQ.error && <p className="text-sm text-danger">{(draftQ.error as Error).message}</p>}
      {d && (
        <form
          id="stmt-reminder-form"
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
        </form>
      )}
    </Dialog>
  );
}

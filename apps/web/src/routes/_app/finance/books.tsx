import type {
  Adjustment,
  BookAccount,
  CashScenario,
  FixedAsset,
  Journal,
  PeriodMonth,
  ReportKind,
  BookStatementLine as StatementLine,
  WhatIfItem,
} from "@finance-desk/contracts";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { BookOpen, CheckCircle2, Download, FileSpreadsheet, Mail, Plus, Printer, RotateCcw, Trash2, X } from "lucide-react";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import {
  EmptyState,
  FilterBar,
  FlatSection,
  InspectorRail,
  InspectorSection,
  MetricTile,
  PageBody,
  PageHeader,
  PageShell,
  SplitCanvas,
  StatStrip,
} from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { StepModal, type StepModalStep } from "@/components/ui/step-modal";
import { atLeast } from "@/lib/access";
import { api, ApiError, pathFor } from "@/lib/api";
import { cn } from "@/lib/cn";
import { exportCsv, folderFor } from "@/lib/export";
import { address, desktop, requestInit, saveBlob } from "@/lib/platform";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/finance/books")({ component: BooksPage });

type Tab = "pl" | "bs" | "tb" | "coa" | "ledger" | "journals" | "assets" | "adjust" | "close" | "cash" | "duties" | "reports";
type Scope = "company" | "group";

const TABS: { id: Tab; label: string }[] = [
  { id: "pl", label: "Profit and loss" },
  { id: "bs", label: "Balance sheet" },
  { id: "tb", label: "Trial balance" },
  { id: "coa", label: "Chart of accounts" },
  { id: "ledger", label: "Ledger" },
  { id: "journals", label: "Journals" },
  { id: "assets", label: "Fixed assets" },
  { id: "adjust", label: "Accruals" },
  { id: "close", label: "Close months" },
  { id: "cash", label: "Cash & what-if" },
  { id: "duties", label: "Duties" },
  { id: "reports", label: "Email reports" },
];

const ASSET_CATEGORIES = ["Equipment", "Computers", "Vehicles", "Furniture and fittings", "Buildings", "Other"];

const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });

const amount = (v: string | number | null | undefined) => {
  const n = Number(v || 0);
  const text = Math.abs(n).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n < 0 ? `(${text})` : text;
};

const day = (iso: string | null | undefined) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";

const monthLabel = (ym: string) =>
  new Date(`${ym}-01T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });

const errMsg = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

/** Download a binary or CSV file from the server with X-Unit and save/open it. */
async function downloadServerFile(path: string, unit: ReturnType<typeof useCurrentUnit>, fallbackName: string, folderKind: string): Promise<string> {
  if (!unit) throw new ApiError("Choose a unit first.", 400);
  let res: Response;
  try {
    res = await fetch(address(path), requestInit({ headers: { "X-Unit": unit.id } }));
  } catch {
    throw new ApiError("Can't reach the server. Check the internet connection and try again.", 0);
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    throw new ApiError(String(data.error || `The server answered ${res.status}`), res.status, data);
  }
  const cd = res.headers.get("Content-Disposition") || "";
  const name = (/filename="([^"]+)"/.exec(cd) || [])[1] || fallbackName;
  const where = await saveBlob(await res.blob(), name, folderFor(unit, folderKind));
  return desktop ? `Saved and opened ${where}.` : `Downloaded ${name}.`;
}

function BooksPage() {
  const unit = useCurrentUnit();
  const qc = useQueryClient();
  const today = todayIso();
  const thisYear = Number(today.slice(0, 4));

  const [tab, setTab] = useState<Tab>("pl");
  const [scope, setScope] = useState<Scope>("company");
  const [from, setFrom] = useState(`${thisYear}-01-01`);
  const [to, setTo] = useState(today);
  const [accountCode, setAccountCode] = useState("1090");
  const [year, setYear] = useState(thisYear);

  // Dialogs
  const [journalOpen, setJournalOpen] = useState(false);
  const [reverseTarget, setReverseTarget] = useState<Journal | null>(null);
  const [assetOpen, setAssetOpen] = useState(false);
  const [depreciateOpen, setDepreciateOpen] = useState(false);
  const [disposeTarget, setDisposeTarget] = useState<FixedAsset | null>(null);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [stopTarget, setStopTarget] = useState<Adjustment | null>(null);
  const [periodTarget, setPeriodTarget] = useState<{ month: PeriodMonth; action: "close" | "reopen" } | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [busyDownload, setBusyDownload] = useState(false);

  const isFinance = atLeast(unit, "finance");
  const isAdmin = atLeast(unit, "admin");
  const scopeParam = scope === "group" ? "group" : undefined;

  const accountsQ = useQuery({
    queryKey: ["books", "accounts", unit?.id],
    queryFn: () => api("GET /api/books/accounts", { unit: unit?.id }),
    enabled: Boolean(unit && isFinance),
  });

  const plQ = useQuery({
    queryKey: ["books", "pl", unit?.id, from, to, scope],
    queryFn: () => api("GET /api/books/pl", { query: { from, to, scope: scopeParam }, unit: unit?.id }),
    enabled: Boolean(unit && isFinance && tab === "pl"),
    placeholderData: keepPreviousData,
  });

  const bsQ = useQuery({
    queryKey: ["books", "bs", unit?.id, to, scope],
    queryFn: () => api("GET /api/books/balance-sheet", { query: { at: to, scope: scopeParam }, unit: unit?.id }),
    enabled: Boolean(unit && isFinance && tab === "bs"),
    placeholderData: keepPreviousData,
  });

  const tbQ = useQuery({
    queryKey: ["books", "tb", unit?.id, to, scope],
    queryFn: () => api("GET /api/books/trial-balance", { query: { to, scope: scopeParam }, unit: unit?.id }),
    enabled: Boolean(unit && isFinance && tab === "tb"),
    placeholderData: keepPreviousData,
  });

  const ledgerQ = useQuery({
    queryKey: ["books", "ledger", unit?.id, accountCode, from, to, scope],
    queryFn: () => api("GET /api/books/ledger", { query: { code: accountCode, from, to, scope: scopeParam }, unit: unit?.id }),
    enabled: Boolean(unit && isFinance && tab === "ledger" && accountCode),
    placeholderData: keepPreviousData,
  });

  const journalsQ = useQuery({
    queryKey: ["books", "journals", unit?.id],
    queryFn: () => api("GET /api/books/journals", { unit: unit?.id }),
    enabled: Boolean(unit && isFinance && tab === "journals"),
  });

  const assetsQ = useQuery({
    queryKey: ["books", "assets", unit?.id],
    queryFn: () => api("GET /api/books/assets", { unit: unit?.id }),
    enabled: Boolean(unit && isFinance && tab === "assets"),
  });

  const adjustQ = useQuery({
    queryKey: ["books", "adjustments", unit?.id],
    queryFn: () => api("GET /api/books/adjustments", { unit: unit?.id }),
    enabled: Boolean(unit && isFinance && tab === "adjust"),
  });

  const periodsQ = useQuery({
    queryKey: ["books", "periods", unit?.id, year],
    queryFn: () => api("GET /api/books/periods", { query: { year: String(year) }, unit: unit?.id }),
    enabled: Boolean(unit && isFinance && tab === "close"),
    placeholderData: keepPreviousData,
  });

  const dutiesQ = useQuery({
    queryKey: ["books", "duties", unit?.id, from, to],
    queryFn: () => api("GET /api/duties", { query: { from, to }, unit: unit?.id }),
    enabled: Boolean(unit && isFinance && tab === "duties"),
    placeholderData: keepPreviousData,
  });

  const reportsQ = useQuery({
    queryKey: ["books", "reports", unit?.id],
    queryFn: () => api("GET /api/reports/subscriptions", { unit: unit?.id }),
    enabled: Boolean(unit && isFinance && tab === "reports"),
  });

  const invalidateBooks = () => qc.invalidateQueries({ queryKey: ["books"] });

  const openLedger = (code: string) => {
    setAccountCode(code);
    setTab("ledger");
  };

  const handleAuditPack = async () => {
    setBusyDownload(true);
    try {
      const msg = await downloadServerFile(
        pathFor("/api/books/audit-pack", {}, { from, to }),
        unit,
        `Audit-pack-${from}-to-${to}.zip`,
        "Books",
      );
      toast(msg);
    } catch (e) {
      toast(errMsg(e), "warn");
    } finally {
      setBusyDownload(false);
    }
  };

  const handleExportScreen = async () => {
    try {
      if (tab === "tb" && tbQ.data) {
        const d = tbQ.data;
        toast(
          await exportCsv(
            `Trial-balance-${d.to}`,
            ["Code", "Account", "Type", "Debit (GHS)", "Credit (GHS)"],
            d.rows.map((r) => [r.code, r.name, r.type, Number(r.debit), Number(r.credit)]),
            { unit, groupWide: scope === "group" },
          ),
        );
      } else if (tab === "coa" && accountsQ.data) {
        toast(
          await exportCsv(
            "Chart-of-accounts",
            ["Code", "Account", "Type"],
            accountsQ.data.accounts.map((a) => [a.code, a.name, a.type]),
            { unit },
          ),
        );
      } else if (tab === "ledger" && ledgerQ.data) {
        const d = ledgerQ.data;
        toast(
          await exportCsv(
            `Ledger-${d.account.code}-${d.to}`,
            ["Date", "Source", "Reference", "Details", "Debit (GHS)", "Credit (GHS)", "Balance (GHS)"],
            d.rows.map((r) => [r.date, r.kind, r.ref, r.memo, r.debit ? Number(r.debit) : "", r.credit ? Number(r.credit) : "", Number(r.balance)]),
            { unit, groupWide: scope === "group" },
          ),
        );
      } else if (tab === "journals" && journalsQ.data) {
        toast(
          await exportCsv(
            "Journals",
            ["Date", "Journal", "What for", "Account", "Debit (GHS)", "Credit (GHS)", "Note"],
            journalsQ.data.journals.flatMap((j) =>
              j.lines.map((l) => [j.date, j.number, j.memo, l.code, Number(l.debit) || "", Number(l.credit) || "", l.note || ""]),
            ),
            { unit },
          ),
        );
      } else if (tab === "pl" && plQ.data) {
        const d = plQ.data;
        const sections: [string, StatementLine[]][] = [
          ["Income", d.income],
          ["Expenses", d.expenses],
        ];
        toast(
          await exportCsv(
            `Profit-and-loss-${d.to}`,
            ["Section", "Line", "Account", "Amount (GHS)"],
            sections.flatMap(([s, lines]) =>
              lines.flatMap((l) =>
                l.accounts.length ? l.accounts.map((a) => [s, l.line, `${a.code} ${a.name}`, Number(a.amount)]) : [[s, l.line, "", Number(l.amount)]],
              ),
            ),
            { unit, groupWide: scope === "group" },
          ),
        );
      } else if (tab === "bs" && bsQ.data) {
        const d = bsQ.data;
        const sections: [string, StatementLine[]][] = [
          ["Assets", d.assets],
          ["Liabilities", d.liabilities],
          ["Equity", d.equity],
        ];
        toast(
          await exportCsv(
            `Balance-sheet-${d.at}`,
            ["Section", "Line", "Account", "Amount (GHS)"],
            sections.flatMap(([s, lines]) =>
              lines.flatMap((l) =>
                l.accounts.length ? l.accounts.map((a) => [s, l.line, `${a.code} ${a.name}`, Number(a.amount)]) : [[s, l.line, "", Number(l.amount)]],
              ),
            ),
            { unit, groupWide: scope === "group" },
          ),
        );
      }
    } catch (e) {
      toast(errMsg(e), "warn");
    }
  };

  type TbRow = NonNullable<typeof tbQ.data>["rows"][number];
  type LedgerRow = NonNullable<typeof ledgerQ.data>["rows"][number] & { _idx: number };

  const coaColumns = useMemo<DataGridColumn<BookAccount>[]>(
    () => [
      { key: "code", header: "Code", minWidth: 90, sortable: true, render: (a) => <span className="font-mono text-xs text-muted">{a.code}</span> },
      {
        key: "name",
        header: "Account",
        minWidth: 240,
        sortable: true,
        render: (a) => (
          <button type="button" onClick={() => openLedger(a.code)} className="text-left font-medium text-accent hover:underline">
            {a.name}
          </button>
        ),
      },
      {
        key: "type",
        header: "Type",
        minWidth: 120,
        sortable: true,
        render: (a) => <Badge tone="neutral">{a.type}</Badge>,
      },
      {
        key: "action",
        header: "",
        align: "right",
        minWidth: 100,
        hideable: false,
        render: (a) => (
          <Button variant="ghost" size="sm" onClick={() => openLedger(a.code)}>
            View ledger
          </Button>
        ),
      },
    ],
    [],
  );

  const tbColumns = useMemo<DataGridColumn<TbRow>[]>(
    () => [
      { key: "code", header: "Code", minWidth: 90, sortable: true, render: (r) => <span className="font-mono text-xs text-muted">{r.code}</span> },
      {
        key: "name",
        header: "Account",
        minWidth: 240,
        sortable: true,
        render: (r) => (
          <button type="button" onClick={() => openLedger(r.code)} className="text-left text-accent hover:underline">
            {r.name}
          </button>
        ),
      },
      { key: "type", header: "Type", minWidth: 100, sortable: true, render: (r) => <span className="text-xs capitalize text-muted">{r.type}</span> },
      {
        key: "debit",
        header: "Debit (GHS)",
        align: "right",
        minWidth: 125,
        sortable: true,
        sortValue: (r) => Number(r.debit || 0),
        render: (r) => (Number(r.debit) ? amount(r.debit) : ""),
      },
      {
        key: "credit",
        header: "Credit (GHS)",
        align: "right",
        minWidth: 125,
        sortable: true,
        sortValue: (r) => Number(r.credit || 0),
        render: (r) => (Number(r.credit) ? amount(r.credit) : ""),
      },
    ],
    [],
  );

  const ledgerColumns = useMemo<DataGridColumn<LedgerRow>[]>(
    () => [
      { key: "date", header: "Date", minWidth: 105, sortable: true, render: (r) => <span className="whitespace-nowrap">{day(r.date)}</span> },
      { key: "kind", header: "Source", minWidth: 130, sortable: true, render: (r) => <span className="whitespace-nowrap text-xs text-muted">{`${r.kind} ${r.ref}`.trim()}</span> },
      { key: "memo", header: "Details", minWidth: 220, sortable: true, render: (r) => <span>{r.memo}</span> },
      { key: "debit", header: "Debit", align: "right", minWidth: 105, sortable: true, sortValue: (r) => Number(r.debit || 0), render: (r) => (r.debit ? amount(r.debit) : "") },
      { key: "credit", header: "Credit", align: "right", minWidth: 105, sortable: true, sortValue: (r) => Number(r.credit || 0), render: (r) => (r.credit ? amount(r.credit) : "") },
      { key: "balance", header: "Balance", align: "right", minWidth: 115, sortable: true, sortValue: (r) => Number(r.balance || 0), render: (r) => <span className="font-medium">{amount(r.balance)}</span> },
    ],
    [],
  );

  const journalColumns = useMemo<DataGridColumn<Journal>[]>(
    () => [
      { key: "date", header: "Date", minWidth: 105, sortable: true, render: (j) => <span className="whitespace-nowrap">{day(j.date)}</span> },
      { key: "number", header: "Journal", minWidth: 105, sortable: true, render: (j) => <span className="whitespace-nowrap font-mono text-xs">{j.number}</span> },
      { key: "memo", header: "What for", minWidth: 190, sortable: true, render: (j) => <span className="font-medium">{j.memo}</span> },
      {
        key: "lines",
        header: "Lines",
        minWidth: 220,
        render: (j) => (
          <span className="text-xs text-muted">
            {j.lines.map((l) => `${l.code} ${Number(l.debit) ? "Dr" : "Cr"} ${amount(Number(l.debit) || Number(l.credit))}`).join(" · ")}
          </span>
        ),
      },
      {
        key: "amount",
        header: "Amount",
        align: "right",
        minWidth: 110,
        sortable: true,
        sortValue: (j) => j.lines.reduce((s, l) => s + Number(l.debit || 0), 0),
        render: (j) => amount(j.lines.reduce((s, l) => s + Number(l.debit || 0), 0)),
      },
      {
        key: "action",
        header: "",
        align: "right",
        minWidth: 105,
        hideable: false,
        render: (j) =>
          !j.reversedBy && !j.reverses ? (
            <Button variant="secondary" size="sm" onClick={() => setReverseTarget(j)}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Reverse
            </Button>
          ) : (
            <Badge tone="neutral">{j.reverses ? "Reversal" : "Reversed"}</Badge>
          ),
      },
    ],
    [],
  );

  const assetColumns = useMemo<DataGridColumn<FixedAsset>[]>(
    () => [
      {
        key: "name",
        header: "Asset",
        minWidth: 220,
        sortable: true,
        render: (a) => (
          <div className={cn(a.disposedOn && "text-muted")}>
            <div className="font-medium">{a.name}</div>
            <div className="text-xs text-muted">
              {[a.category, a.serial, a.location, a.disposedOn ? `Disposed ${a.disposedOn}` : ""].filter(Boolean).join(" · ")}
            </div>
          </div>
        ),
      },
      { key: "acquiredOn", header: "Acquired", minWidth: 105, sortable: true, render: (a) => <span className="whitespace-nowrap">{day(a.acquiredOn)}</span> },
      { key: "cost", header: "Cost", align: "right", minWidth: 105, sortable: true, sortValue: (a) => Number(a.cost), render: (a) => amount(a.cost) },
      { key: "monthly", header: "Per month", align: "right", minWidth: 100, sortable: true, sortValue: (a) => Number(a.monthly), render: (a) => amount(a.monthly) },
      { key: "depreciation", header: "Depreciation", align: "right", minWidth: 110, sortable: true, sortValue: (a) => Number(a.depreciation), render: (a) => amount(a.depreciation) },
      { key: "bookValue", header: "Book value", align: "right", minWidth: 105, sortable: true, sortValue: (a) => Number(a.bookValue), render: (a) => <span className="font-medium">{amount(a.bookValue)}</span> },
      {
        key: "action",
        header: "",
        align: "right",
        minWidth: 90,
        hideable: false,
        render: (a) =>
          !a.disposedOn ? (
            <Button variant="secondary" size="sm" onClick={() => setDisposeTarget(a)}>
              Dispose
            </Button>
          ) : null,
      },
    ],
    [],
  );

  const adjustColumns = useMemo<DataGridColumn<Adjustment>[]>(
    () => [
      {
        key: "memo",
        header: "What for",
        minWidth: 210,
        sortable: true,
        render: (a) => (
          <div className={cn((a.finished || a.stopped) && "text-muted")}>
            <div className="font-medium">{a.memo}</div>
            <div className="text-xs text-muted">{a.journals.map((j) => `${j.number} (${day(j.date)})`).join(" · ")}</div>
          </div>
        ),
      },
      {
        key: "kind",
        header: "Kind",
        minWidth: 165,
        sortable: true,
        render: (a) => <span>{a.kind === "accrual" ? "Accrual (reverses 1st)" : `Prepayment (${a.months} mo)`}</span>,
      },
      { key: "account", header: "Account", minWidth: 150, render: (a) => <span className="whitespace-nowrap text-xs">{`${a.account} ${a.accountName}`}</span> },
      { key: "date", header: "Dated", minWidth: 100, sortable: true, render: (a) => <span className="whitespace-nowrap">{day(a.date)}</span> },
      { key: "amount", header: "Amount", align: "right", minWidth: 95, sortable: true, sortValue: (a) => Number(a.amount), render: (a) => amount(a.amount) },
      { key: "released", header: "Released", align: "right", minWidth: 95, render: (a) => amount(a.released) },
      { key: "remaining", header: "Left", align: "right", minWidth: 90, render: (a) => (a.kind === "prepayment" ? amount(a.remaining) : "") },
      {
        key: "status",
        header: "",
        align: "right",
        minWidth: 120,
        hideable: false,
        render: (a) => (
          <div className="inline-flex items-center gap-1.5">
            {a.kind === "prepayment" && !a.stopped && !a.finished && (
              <Button variant="secondary" size="sm" onClick={() => setStopTarget(a)}>
                Stop
              </Button>
            )}
            {a.behind > 0 && <Badge tone="warn">{a.behind} waiting</Badge>}
            {a.stopped ? <Badge tone="neutral">Stopped</Badge> : a.finished ? <Badge tone="ok">Done</Badge> : null}
          </div>
        ),
      },
    ],
    [],
  );

  if (unit && !isFinance) {
    return (
      <PageShell>
        <PageHeader icon={<BookOpen />} title="Books" />
        <PageBody maxWidth="3xl" className="py-12">
          <EmptyState icon={<BookOpen />} title="Finance access required" description="This needs the finance role on this unit." />
        </PageBody>
      </PageShell>
    );
  }

  const showScope = ["pl", "bs", "tb", "ledger", "cash"].includes(tab);
  const showFrom = ["pl", "ledger", "close", "duties"].includes(tab);
  const showTo = ["pl", "bs", "tb", "ledger", "close", "duties"].includes(tab);
  const showCsvExport = ["pl", "bs", "tb", "coa", "ledger", "journals"].includes(tab);
  const showPrint = ["pl", "bs", "tb"].includes(tab);
  const showAccountingExport = ["journals", "tb", "close"].includes(tab);
  const showFilterBar = showScope || showFrom || showTo || tab === "ledger" || tab === "close" || showCsvExport || showPrint || showAccountingExport || tab === "journals" || tab === "assets" || tab === "adjust";

  const ledgerRows: LedgerRow[] = (ledgerQ.data?.rows ?? []).map((r, i) => ({ ...r, _idx: i }));

  return (
    <PageShell>
      <PageHeader
        icon={<BookOpen />}
        title="Books"
        badge={accountsQ.data?.company ? <Badge tone="neutral">{accountsQ.data.company}</Badge> : undefined}
        subtitle="Double-entry books posted from Centra's own records: invoices, receipts, credit notes, paid requests, tax payments, bank lines and journals."
        actions={
          <Button size="sm" onClick={() => setJournalOpen(true)}>
            <Plus className="h-3.5 w-3.5" aria-hidden /> New journal
          </Button>
        }
        tabs={<SectionTabs label="Books sections" items={TABS} value={tab} onChange={setTab} />}
      />

      <PageBody flush>
        {showFilterBar && (
          <FilterBar
            actions={
              <>
                {showPrint && (
                  <Button variant="secondary" size="sm" onClick={() => window.print()}>
                    <Printer className="h-3.5 w-3.5" aria-hidden /> PDF
                  </Button>
                )}
                {showCsvExport && (
                  <Button variant="secondary" size="sm" onClick={() => void handleExportScreen()}>
                    <Download className="h-3.5 w-3.5" aria-hidden /> CSV
                  </Button>
                )}
                {tab === "close" && (
                  <Button variant="secondary" size="sm" disabled={busyDownload} onClick={() => void handleAuditPack()}>
                    <Download className="h-3.5 w-3.5" aria-hidden /> {busyDownload ? "Preparing…" : "Audit pack"}
                  </Button>
                )}
                {showAccountingExport && (
                  <Button variant="secondary" size="sm" onClick={() => setExportOpen(true)}>
                    <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden /> Accounting export
                  </Button>
                )}
                {tab === "assets" && (
                  <>
                    <Button variant="secondary" size="sm" onClick={() => setDepreciateOpen(true)}>
                      Charge depreciation
                    </Button>
                    <Button size="sm" onClick={() => setAssetOpen(true)}>
                      <Plus className="h-3.5 w-3.5" aria-hidden /> Add asset
                    </Button>
                  </>
                )}
                {tab === "adjust" && (
                  <Button size="sm" onClick={() => setAdjustOpen(true)}>
                    <Plus className="h-3.5 w-3.5" aria-hidden /> New accrual / prepayment
                  </Button>
                )}
              </>
            }
          >
            {showScope && (
              <div className="flex items-center gap-2">
                <label htmlFor="books-field-1" className="text-xs font-medium text-muted">
                  Show
                </label>
                <Select id="books-field-1" value={scope} onChange={(e) => setScope(e.target.value as Scope)} className="h-8 w-44 text-xs">
                  <option value="company">This company</option>
                  <option value="group">The group, consolidated</option>
                </Select>
              </div>
            )}
            {showFrom && (
              <div className="flex items-center gap-2">
                <label htmlFor="books-field-2" className="text-xs font-medium text-muted">
                  From
                </label>
                <Input id="books-field-2" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-36 text-xs" />
              </div>
            )}
            {showTo && (
              <div className="flex items-center gap-2">
                <label htmlFor="books-field-3" className="text-xs font-medium text-muted">
                  {tab === "bs" || tab === "tb" ? "As at" : "To"}
                </label>
                <Input id="books-field-3" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-36 text-xs" />
              </div>
            )}
            {tab === "ledger" && (
              <div className="flex items-center gap-2">
                <label htmlFor="books-field-4" className="text-xs font-medium text-muted">
                  Account
                </label>
                <Select id="books-field-4" value={accountCode} onChange={(e) => setAccountCode(e.target.value)} className="h-8 w-60 text-xs">
                  {(accountsQ.data?.accounts ?? []).map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.code} {a.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            {tab === "close" && (
              <div className="flex items-center gap-2">
                <label htmlFor="books-field-5" className="text-xs font-medium text-muted">
                  Year
                </label>
                <Select id="books-field-5" value={year} onChange={(e) => setYear(Number(e.target.value))} className="h-8 w-24 text-xs">
                  {Array.from({ length: 5 }, (_, i) => thisYear - i).map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </FilterBar>
        )}

        {/* Main flush canvas */}
        {tab === "pl" && (
          <StatementPanel
            title="Profit and loss"
            loading={plQ.isLoading}
            error={plQ.error}
            subtitle={plQ.data ? `${plQ.data.company} · ${day(plQ.data.from)} to ${day(plQ.data.to)}` : undefined}
          >
            {plQ.data && (
              <StatementTable
                sections={[
                  { title: "Income", lines: plQ.data.income, total: plQ.data.totalIncome, totalLabel: "Total income" },
                  { title: "Expenses", lines: plQ.data.expenses, total: plQ.data.totalExpenses, totalLabel: "Total expenses" },
                ]}
                grandLabel={Number(plQ.data.profit) >= 0 ? "Profit for the period" : "Loss for the period"}
                grandValue={plQ.data.profit}
              />
            )}
          </StatementPanel>
        )}

        {tab === "bs" && (
          <StatementPanel
            title="Balance sheet"
            loading={bsQ.isLoading}
            error={bsQ.error}
            subtitle={bsQ.data ? `${bsQ.data.company} · as at ${day(bsQ.data.at)}` : undefined}
            badge={bsQ.data && !bsQ.data.balanced ? <Badge tone="danger">Does not balance — check trial balance</Badge> : undefined}
          >
            {bsQ.data && (
              <StatementTable
                sections={[
                  { title: "Assets", lines: bsQ.data.assets, total: bsQ.data.totalAssets, totalLabel: "Total assets" },
                  { title: "Liabilities", lines: bsQ.data.liabilities, total: bsQ.data.totalLiabilities, totalLabel: "Total liabilities" },
                  { title: "Equity", lines: bsQ.data.equity, total: bsQ.data.totalEquity, totalLabel: "Total equity" },
                ]}
                grandLabel="Liabilities and equity"
                grandValue={Number(bsQ.data.totalLiabilities) + Number(bsQ.data.totalEquity)}
              />
            )}
          </StatementPanel>
        )}

        {tab === "tb" && (
          <StatementPanel
            title="Trial balance"
            loading={tbQ.isLoading}
            error={tbQ.error}
            subtitle={tbQ.data ? `${tbQ.data.company} · as at ${day(tbQ.data.to)}` : undefined}
            badge={tbQ.data ? <Badge tone={tbQ.data.balanced ? "ok" : "danger"}>{tbQ.data.balanced ? "Debits equal credits" : "Does not balance"}</Badge> : undefined}
          >
            {tbQ.data && (
              <>
                <DataGrid
                  id="finance-books-tb"
                  flush
                  columns={tbColumns}
                  rows={tbQ.data.rows}
                  rowKey={(r) => r.code}
                  toolbarLeft={<span className="text-xs text-muted tabular-nums">{tbQ.data.rows.length} accounts</span>}
                />
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-2/50 px-5 py-2.5 text-sm font-semibold md:px-6">
                  <span>Total</span>
                  <div className="flex items-center gap-6 tabular-nums">
                    <span>Debits GHS {amount(tbQ.data.totals.debit)}</span>
                    <span>Credits GHS {amount(tbQ.data.totals.credit)}</span>
                  </div>
                </div>
              </>
            )}
          </StatementPanel>
        )}

        {tab === "coa" && (
          <StatementPanel
            title="Chart of accounts"
            loading={accountsQ.isLoading}
            error={accountsQ.error}
            subtitle={accountsQ.data ? `${accountsQ.data.company} · Click any account to inspect its general ledger.` : undefined}
          >
            {accountsQ.data && (
              <DataGrid
                id="finance-books-coa"
                flush
                columns={coaColumns}
                rows={accountsQ.data.accounts}
                rowKey={(a) => a.code}
                toolbarLeft={<span className="text-xs text-muted tabular-nums">{accountsQ.data.accounts.length} accounts</span>}
              />
            )}
          </StatementPanel>
        )}

        {tab === "ledger" && (
          <StatementPanel
            title="General ledger"
            loading={ledgerQ.isLoading}
            error={ledgerQ.error}
            subtitle={ledgerQ.data ? `${ledgerQ.data.company} · ${ledgerQ.data.account.code} ${ledgerQ.data.account.name}` : undefined}
          >
            {ledgerQ.data && (
              <>
                <StatStrip cols={3}>
                  <MetricTile label="Opening balance" value={`GHS ${amount(ledgerQ.data.opening)}`} hint={`As of ${day(ledgerQ.data.from)}`} />
                  <MetricTile label="Entries in period" value={String(ledgerRows.length)} hint={`${day(ledgerQ.data.from)} to ${day(ledgerQ.data.to)}`} />
                  <MetricTile label="Closing balance" value={`GHS ${amount(ledgerQ.data.closing)}`} hint={`As of ${day(ledgerQ.data.to)}`} tone="accent" />
                </StatStrip>
                <DataGrid
                  id="finance-books-ledger"
                  flush
                  columns={ledgerColumns}
                  rows={ledgerRows}
                  rowKey={(r) => String(r._idx)}
                  empty={<p className="text-center text-sm text-muted">No postings to this account in the selected date range.</p>}
                />
              </>
            )}
          </StatementPanel>
        )}

        {tab === "journals" && (
          <StatementPanel title="Manual journals" loading={journalsQ.isLoading} error={journalsQ.error}>
            {journalsQ.data && (
              <DataGrid
                id="finance-books-journals"
                flush
                columns={journalColumns}
                rows={journalsQ.data.journals}
                rowKey={(j) => j.id}
                toolbarLeft={<span className="text-xs text-muted tabular-nums">{journalsQ.data.journals.length} journals</span>}
                empty={
                  <EmptyState
                    icon={<BookOpen />}
                    title="No journals yet"
                    description="Most entries post themselves from the register; use journals for depreciation, accruals, or manual reclassifications."
                    action={
                      <Button size="sm" onClick={() => setJournalOpen(true)}>
                        <Plus className="h-3.5 w-3.5" aria-hidden /> New journal
                      </Button>
                    }
                  />
                }
              />
            )}
          </StatementPanel>
        )}

        {tab === "assets" && (
          <StatementPanel
            title="Fixed assets"
            loading={assetsQ.isLoading}
            error={assetsQ.error}
            subtitle={
              assetsQ.data
                ? `${assetsQ.data.company}. Straight-line depreciation from the month after acquisition. ${assetsQ.data.lastRun ? `Last charged for ${assetsQ.data.lastRun}.` : "Not charged yet."}`
                : undefined
            }
          >
            {assetsQ.data && (
              <>
                <StatStrip cols={3}>
                  <MetricTile label="Assets in use (cost)" value={`GHS ${amount(assetsQ.data.totals.cost)}`} tone="accent" />
                  <MetricTile label="Accumulated depreciation" value={`GHS ${amount(assetsQ.data.totals.depreciation)}`} />
                  <MetricTile label="Net book value" value={`GHS ${amount(assetsQ.data.totals.bookValue)}`} tone="ok" />
                </StatStrip>
                <DataGrid
                  id="finance-books-assets"
                  flush
                  columns={assetColumns}
                  rows={assetsQ.data.assets}
                  rowKey={(a) => a.id}
                  empty={
                    <EmptyState
                      icon={<BookOpen />}
                      title="No fixed assets yet"
                      description="Add vehicles, computers, furniture and equipment the company owns."
                      action={
                        <Button size="sm" onClick={() => setAssetOpen(true)}>
                          <Plus className="h-3.5 w-3.5" aria-hidden /> Add asset
                        </Button>
                      }
                    />
                  }
                />
              </>
            )}
          </StatementPanel>
        )}

        {tab === "adjust" && (
          <StatementPanel
            title="Accruals and prepayments"
            loading={adjustQ.isLoading}
            error={adjustQ.error}
            subtitle={
              adjustQ.data
                ? `${adjustQ.data.company}. Accruals book the cost now and reverse on the 1st of next month. Prepayments spread an advance payment over the months it covers.`
                : undefined
            }
          >
            {adjustQ.data && (
              <DataGrid
                id="finance-books-adjust"
                flush
                columns={adjustColumns}
                rows={adjustQ.data.adjustments}
                rowKey={(a) => a.id}
                empty={
                  <EmptyState
                    icon={<BookOpen />}
                    title="No accruals or prepayments yet"
                    description="Accrue a cost belonging to this month with no bill yet, or spread an advance payment (rent, insurance) over its coverage period."
                    action={
                      <Button size="sm" onClick={() => setAdjustOpen(true)}>
                        <Plus className="h-3.5 w-3.5" aria-hidden /> New accrual / prepayment
                      </Button>
                    }
                  />
                }
              />
            )}
          </StatementPanel>
        )}

        {tab === "close" && (
          <StatementPanel
            title="Close months"
            loading={periodsQ.isLoading}
            error={periodsQ.error}
            subtitle={
              periodsQ.data
                ? `${periodsQ.data.company}. Closing a month stops anything dated in it from being added, changed or reversed.${
                    periodsQ.data.authorisedNotPaid
                      ? ` ${periodsQ.data.authorisedNotPaid} authorised request${periodsQ.data.authorisedNotPaid === 1 ? " is" : "s are"} waiting to be paid.`
                      : ""
                  }`
                : undefined
            }
          >
            {periodsQ.data && (
              <div className="grid grid-cols-1 divide-y divide-border border-b border-border sm:grid-cols-2 sm:divide-y-0 md:grid-cols-3 lg:grid-cols-4">
                {periodsQ.data.months.map((m) => {
                  const nowMonth = new Date().toISOString().slice(0, 7);
                  const ended = m.month < nowMonth;
                  return (
                    <div
                      key={m.month}
                      className={cn(
                        "flex flex-col justify-between gap-2.5 border-border p-4 sm:border-b sm:border-r",
                        m.closed ? "bg-surface-2/35" : "bg-surface",
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <strong className="text-sm font-semibold">{monthLabel(m.month)}</strong>
                        <Badge tone={m.closed ? "ok" : ended ? "warn" : "neutral"}>{m.closed ? "Closed" : ended ? "Open" : "Not ended"}</Badge>
                      </div>
                      <div className="space-y-1 text-xs text-muted">
                        {m.unmatchedBankLines > 0 && (
                          <p className="text-warn">
                            {m.unmatchedBankLines} bank line{m.unmatchedBankLines === 1 ? "" : "s"} not matched
                          </p>
                        )}
                        {m.closed && m.closedBy && (
                          <p>
                            By {m.closedBy} on {String(m.closedAt || "").slice(0, 10)}
                          </p>
                        )}
                        {m.note && <p>{m.note}</p>}
                      </div>
                      {ended && (!m.closed || isAdmin) && (
                        <div className="pt-1">
                          <Button
                            variant={m.closed ? "secondary" : "primary"}
                            size="sm"
                            className="w-full"
                            onClick={() => setPeriodTarget({ month: m, action: m.closed ? "reopen" : "close" })}
                          >
                            {m.closed ? "Reopen" : "Close month"}
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </StatementPanel>
        )}

        {tab === "cash" && <CashTab unitId={unit?.id} scope={scope} />}

        {tab === "duties" && (
          <StatementPanel
            title="Segregation of duties"
            loading={dutiesQ.isLoading}
            error={dutiesQ.error}
            subtitle={dutiesQ.data ? `${dutiesQ.data.company} · ${day(dutiesQ.data.from)} to ${day(dutiesQ.data.to)}` : undefined}
          >
            {dutiesQ.data && (
              <>
                <StatStrip cols={4}>
                  <MetricTile label="Units checked" value={String(dutiesQ.data.summary.units)} />
                  <MetricTile
                    label="Overlapping roles"
                    value={String(dutiesQ.data.summary.peopleFlagged)}
                    tone={dutiesQ.data.summary.peopleFlagged > 0 ? "warn" : "ok"}
                  />
                  <MetricTile
                    label="One person on 2+ steps"
                    value={String(dutiesQ.data.summary.requestsWithOnePerson)}
                    tone={dutiesQ.data.summary.requestsWithOnePerson > 0 ? "warn" : "ok"}
                  />
                  <MetricTile
                    label="Raised & paid by same person"
                    value={String(dutiesQ.data.summary.raisedAndPaid)}
                    tone={dutiesQ.data.summary.raisedAndPaid > 0 ? "danger" : "ok"}
                  />
                </StatStrip>

                <FlatSection title="Requests where one person did multiple steps">
                  {dutiesQ.data.findings.length ? (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-sm">
                        <thead>
                          <tr className="border-b border-border bg-surface-2/60 text-left text-[11.5px] font-semibold uppercase tracking-[0.04em] text-muted">
                            <th className="py-2 pl-5 pr-3 md:pl-6">Request</th>
                            <th className="px-3 py-2">Unit</th>
                            <th className="px-3 py-2">Person</th>
                            <th className="px-3 py-2">Steps done</th>
                            <th className="px-3 py-2">Submitted</th>
                            <th className="py-2 pl-3 pr-5 text-right md:pr-6">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {dutiesQ.data.findings.map((f, i) => (
                            <tr key={`${f.id}-${f.person}-${i}`}>
                              <td className="whitespace-nowrap py-2 pl-5 pr-3 font-mono text-xs md:pl-6">
                                {f.number} {f.raisedAndPaid && <Badge tone="danger" className="ml-1">Raised &amp; paid</Badge>}
                              </td>
                              <td className="px-3 py-2">{f.unitName}</td>
                              <td className="px-3 py-2">{f.name}</td>
                              <td className="px-3 py-2 text-xs text-muted">{f.did.join(", ")}</td>
                              <td className="whitespace-nowrap px-3 py-2">{day(f.submittedOn)}</td>
                              <td className="whitespace-nowrap py-2 pl-3 pr-5 text-right tabular-nums md:pr-6">{f.amount ? amount(f.amount) : "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="px-5 py-4 text-sm text-muted md:px-6">
                      No expenditure request in this period had the same person on conflicting steps.
                    </p>
                  )}
                </FlatSection>

                {dutiesQ.data.units.map((u) => (
                  <FlatSection key={u.unitId} title={`Permissions — ${u.name}`}>
                    {u.notes.length > 0 && (
                      <ul className="border-b border-border bg-warn/5 px-5 py-2 text-xs text-warn md:px-6">
                        {u.notes.map((note, i) => (
                          <li key={i}>{note}</li>
                        ))}
                      </ul>
                    )}
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-border bg-surface-2/60 text-left font-semibold uppercase tracking-[0.04em] text-muted">
                            <th className="py-2 pl-5 pr-3 md:pl-6">Person</th>
                            <th className="px-3 py-2">Role</th>
                            <th className="px-2 py-2 text-center">Raise</th>
                            <th className="px-2 py-2 text-center">Endorse</th>
                            <th className="px-2 py-2 text-center">Verify</th>
                            <th className="px-2 py-2 text-center">Authorise</th>
                            <th className="px-2 py-2 text-center">Pay</th>
                            <th className="px-2 py-2 text-center">Sign-off</th>
                            <th className="py-2 pl-3 pr-5 md:pr-6">Notes</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {u.people.map((p) => (
                            <tr key={p.email}>
                              <td className="py-2 pl-5 pr-3 font-medium md:pl-6">{p.name}</td>
                              <td className="px-3 py-2 text-muted">{p.role || "—"}</td>
                              <td className="px-2 py-2 text-center">{p.raise ? "✓" : ""}</td>
                              <td className="px-2 py-2 text-center">{p.endorse ? "✓" : ""}</td>
                              <td className="px-2 py-2 text-center">{p.verify ? "✓" : ""}</td>
                              <td className="px-2 py-2 text-center">{p.authorise ? "✓" : ""}</td>
                              <td className="px-2 py-2 text-center">{p.pay ? "✓" : ""}</td>
                              <td className="px-2 py-2 text-center">{p.signOff ? "✓" : ""}</td>
                              <td className="py-2 pl-3 pr-5 text-warn md:pr-6">{p.flags.join("; ")}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </FlatSection>
                ))}
              </>
            )}
          </StatementPanel>
        )}

        {tab === "reports" && <ReportsTab unitId={unit?.id} query={reportsQ} />}

        {/* 3-Step New Journal StepModal */}
        <NewJournalStepModal
          open={journalOpen}
          onOpenChange={setJournalOpen}
          accounts={accountsQ.data?.accounts ?? []}
          unitId={unit?.id}
          onPosted={(num) => {
            invalidateBooks();
            toast(`Posted ${num}.`);
          }}
        />

        <ReverseJournalDialog
          journal={reverseTarget}
          onClose={() => setReverseTarget(null)}
          unitId={unit?.id}
          onReversed={(num) => {
            invalidateBooks();
            toast(`Posted reversal ${num}.`);
          }}
        />

        <AddAssetDialog
          open={assetOpen}
          onOpenChange={setAssetOpen}
          unitId={unit?.id}
          onAdded={(journal) => {
            invalidateBooks();
            toast(`Added. Capitalised with ${journal}.`);
          }}
        />

        <DepreciateDialog
          open={depreciateOpen}
          onOpenChange={setDepreciateOpen}
          unitId={unit?.id}
          onCharged={(res) => {
            invalidateBooks();
            toast(`Charged GHS ${amount(res.total)} on ${res.assets} asset${res.assets === 1 ? "" : "s"} for ${res.month} (${res.journal}).`);
          }}
        />

        <DisposeAssetDialog
          asset={disposeTarget}
          onClose={() => setDisposeTarget(null)}
          unitId={unit?.id}
          onDisposed={(res) => {
            invalidateBooks();
            const gl = Number(res.gain) ? ` Gain GHS ${amount(res.gain)}.` : Number(res.loss) ? ` Loss GHS ${amount(res.loss)}.` : "";
            toast(`Disposed of (${res.journal}).${gl}`);
          }}
        />

        <NewAdjustmentDialog
          open={adjustOpen}
          onOpenChange={setAdjustOpen}
          accounts={adjustQ.data?.accounts ?? (accountsQ.data?.accounts ?? []).filter((a) => a.type === "expense" && a.code !== "7900" && a.code !== "5800")}
          unitId={unit?.id}
          onCreated={(made) => {
            invalidateBooks();
            toast(
              made.kind === "accrual"
                ? `Accrued ${amount(made.amount)}; it reverses on ${day(made.journals[1]?.date)}.`
                : `Prepayment posted; ${Math.max(0, made.journals.length - 1)} of ${made.months} releases posted so far.`,
            );
          }}
        />

        <StopAdjustmentDialog
          adjustment={stopTarget}
          onClose={() => setStopTarget(null)}
          unitId={unit?.id}
          onStopped={(a) => {
            invalidateBooks();
            toast(`Stopped. ${amount(a.remaining)} released today.`);
          }}
        />

        <PeriodDialog
          target={periodTarget}
          onClose={() => setPeriodTarget(null)}
          unitId={unit?.id}
          onDone={(action, month) => {
            invalidateBooks();
            toast(`${action === "close" ? "Closed" : "Reopened"} ${monthLabel(month)}.`);
          }}
        />

        <ExportAccountingDialog open={exportOpen} onOpenChange={setExportOpen} unit={unit} defaultFrom={from} defaultTo={to} />
      </PageBody>
    </PageShell>
  );
}

// ---- Shared flat hairline layout helpers ----

function StatementPanel({
  title,
  loading,
  error,
  subtitle,
  badge,
  children,
}: {
  title: string;
  loading: boolean;
  error: unknown;
  subtitle?: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex min-h-0 flex-1 flex-col">
      {(subtitle || badge) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-5 py-2.5 md:px-6">
          <div className="min-w-0">
            <h2 className="sr-only">{title}</h2>
            {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
          </div>
          {badge}
        </div>
      )}
      {Boolean(error) && (
        <div className="border-b border-border bg-danger/5 px-5 py-2.5 text-sm text-danger md:px-6">{errMsg(error)}</div>
      )}
      {loading && !children && <div className="px-5 py-6 text-sm text-muted md:px-6">Loading…</div>}
      {children}
    </section>
  );
}

function StatementTable({
  sections,
  grandLabel,
  grandValue,
}: {
  sections: { title: string; lines: StatementLine[]; total: string; totalLabel: string }[];
  grandLabel: string;
  grandValue: string | number;
}) {
  return (
    <div className="overflow-x-auto border-b border-border">
      <table className="w-full border-collapse text-sm">
        <tbody>
          {sections.map((sec) => (
            <StatementSection key={sec.title} {...sec} />
          ))}
          <tr className="border-t-2 border-border bg-surface-2/40 text-sm font-semibold">
            <td className="py-3 pl-5 pr-4 md:pl-6">{grandLabel}</td>
            <td className="whitespace-nowrap py-3 pl-4 pr-5 text-right tabular-nums md:pr-6">GHS {amount(grandValue)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function StatementSection({ title, lines, total, totalLabel }: { title: string; lines: StatementLine[]; total: string; totalLabel: string }) {
  return (
    <>
      <tr className="border-b border-border bg-surface-2/60">
        <td colSpan={2} className="px-5 py-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-muted md:px-6">
          {title}
        </td>
      </tr>
      {lines.length === 0 && (
        <tr className="border-b border-border text-muted">
          <td className="py-2 pl-7 pr-4 text-xs md:pl-8">None</td>
          <td />
        </tr>
      )}
      {lines.map((l) => (
        <StatementLineRows key={l.line} line={l} />
      ))}
      <tr className="border-b border-border bg-surface-2/20 font-medium">
        <td className="py-2.5 pl-5 pr-4 md:pl-6">{totalLabel}</td>
        <td className="whitespace-nowrap py-2.5 pl-4 pr-5 text-right tabular-nums md:pr-6">{amount(total)}</td>
      </tr>
    </>
  );
}

function StatementLineRows({ line }: { line: StatementLine }) {
  return (
    <>
      <tr className="border-b border-border/60 transition-colors hover:bg-surface-2/40">
        <td className="py-2 pl-5 pr-4 md:pl-6">{line.line}</td>
        <td className="whitespace-nowrap py-2 pl-4 pr-5 text-right tabular-nums md:pr-6">{amount(line.amount)}</td>
      </tr>
      {line.accounts.length > 1 &&
        line.accounts.map((a) => (
          <tr key={a.code} className="border-b border-border/40 text-xs text-muted">
            <td className="py-1.5 pl-9 pr-4 md:pl-10">
              {a.code} {a.name}
            </td>
            <td className="whitespace-nowrap py-1.5 pl-4 pr-5 text-right tabular-nums md:pr-6">{amount(a.amount)}</td>
          </tr>
        ))}
    </>
  );
}

// ---- Cash & What-if tab ----

function CashTab({ unitId, scope }: { unitId?: string; scope: Scope }) {
  const qc = useQueryClient();
  const [items, setItems] = useState<WhatIfItem[]>([]);
  const [scenarioName, setScenarioName] = useState("");
  const [editingScenarioId, setEditingScenarioId] = useState<string | null>(null);
  const [whatIfResult, setWhatIfResult] = useState<Awaited<ReturnType<typeof api<"POST /api/cash/what-if">>> | null>(null);

  const cashQ = useQuery({
    queryKey: ["books", "cash", unitId, scope],
    queryFn: () => api("GET /api/cash", { query: { scope }, unit: unitId }),
    enabled: Boolean(unitId),
    placeholderData: keepPreviousData,
  });

  const scenariosQ = useQuery({
    queryKey: ["books", "scenarios", unitId],
    queryFn: () => api("GET /api/scenarios", { unit: unitId }),
    enabled: Boolean(unitId),
  });

  const runWhatIf = useMutation({
    mutationFn: (list: WhatIfItem[]) => api("POST /api/cash/what-if", { body: { scope, items: list }, unit: unitId }),
    onSuccess: (res) => setWhatIfResult(res),
    onError: (e) => toast(errMsg(e), "warn"),
  });

  const saveScenarioMut = useMutation({
    mutationFn: () =>
      editingScenarioId
        ? api("PUT /api/scenarios/:id", { params: { id: editingScenarioId }, body: { name: scenarioName, items }, unit: unitId })
        : api("POST /api/scenarios", { body: { name: scenarioName, items }, unit: unitId }),
    onSuccess: (saved) => {
      setEditingScenarioId(saved.id);
      qc.invalidateQueries({ queryKey: ["books", "scenarios"] });
      toast(`Saved scenario "${saved.name}".`);
    },
    onError: (e) => toast(errMsg(e), "warn"),
  });

  const deleteScenarioMut = useMutation({
    mutationFn: (id: string) => api("DELETE /api/scenarios/:id", { params: { id }, unit: unitId }),
    onSuccess: (_res, id) => {
      if (editingScenarioId === id) {
        setEditingScenarioId(null);
        setScenarioName("");
      }
      qc.invalidateQueries({ queryKey: ["books", "scenarios"] });
      toast("Deleted scenario.");
    },
    onError: (e) => toast(errMsg(e), "warn"),
  });

  const data = whatIfResult && whatIfResult.scope === scope ? whatIfResult : cashQ.data;
  const scenarioWeeks = data?.scenario?.weeks;

  const addItem = (type: WhatIfItem["type"]) => {
    if (type === "late") setItems((prev) => [...prev, { type: "late", client: "", days: 30 }]);
    else setItems((prev) => [...prev, { type, label: "", amount: "", start: todayIso(), repeat: "once", until: "" }]);
  };

  const updateItem = (idx: number, patch: Partial<WhatIfItem>) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };

  const removeItem = (idx: number) => {
    setItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const loadScenario = (s: CashScenario) => {
    setItems(s.items);
    setScenarioName(s.name);
    setEditingScenarioId(s.id);
    runWhatIf.mutate(s.items);
  };

  if (cashQ.error) return <div className="px-5 py-4 text-sm text-danger md:px-6">{errMsg(cashQ.error)}</div>;
  if (cashQ.isLoading && !data) return <div className="px-5 py-6 text-sm text-muted md:px-6">Loading…</div>;
  if (!data) return null;

  return (
    <>
      <StatStrip cols={3}>
        <MetricTile label="Cash in books today" value={`GHS ${amount(data.opening)}`} hint={`As of ${day(data.today)}`} tone="accent" />
        <MetricTile
          label="Lowest cash in 13 weeks"
          value={`GHS ${amount(data.scenario ? data.scenario.lowest.amount : data.lowest.amount)}`}
          hint={`Week of ${day(data.scenario ? data.scenario.lowest.week : data.lowest.week)}${data.scenario ? " (what-if)" : " (if approvals paid)"}`}
          tone={Number(data.scenario ? data.scenario.lowest.amount : data.lowest.amount) < 0 ? "danger" : "ok"}
        />
        <MetricTile
          label="Overdue receivables included"
          value={`GHS ${amount(data.overdueIncluded)}`}
          hint="Counted in week 1"
          tone={Number(data.overdueIncluded) > 0 ? "warn" : "default"}
        />
      </StatStrip>

      <SplitCanvas
        rail={
          <InspectorRail>
            <InspectorSection title="Saved scenarios">
              {scenariosQ.data?.scenarios.length ? (
                <ul className="divide-y divide-border/70">
                  {scenariosQ.data.scenarios.map((s) => (
                    <li key={s.id} className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                      <button type="button" onClick={() => loadScenario(s)} className="min-w-0 text-left text-xs font-medium text-accent hover:underline">
                        <span className="block truncate">{s.name}</span>
                        <span className="block text-[11px] font-normal text-muted">
                          {s.items.length} change{s.items.length === 1 ? "" : "s"}
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${s.name}`}
                        onClick={() => deleteScenarioMut.mutate(s.id)}
                        className="rounded p-1 text-muted hover:bg-surface-2 hover:text-danger"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted">No saved scenarios yet.</p>
              )}
            </InspectorSection>
          </InspectorRail>
        }
      >
        <FlatSection title="Cash today">
          <div className="divide-y divide-border">
            {data.position.map((p) => (
              <div key={p.companyId}>
                <div className="flex flex-wrap items-baseline justify-between gap-2 bg-surface-2/30 px-5 py-2 md:px-6">
                  <strong className="text-xs font-semibold">{p.company}</strong>
                  <span className="text-xs text-muted">
                    Statements: <strong className="tabular-nums text-text">GHS {amount(p.statements)}</strong> · Books:{" "}
                    <strong className="tabular-nums text-text">GHS {amount(p.book)}</strong>
                  </span>
                </div>
                {p.accounts.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-border text-left text-[11px] uppercase tracking-[0.04em] text-muted">
                          <th className="py-1.5 pl-5 pr-3 md:pl-6">Account</th>
                          <th className="px-3 py-1.5">Kind</th>
                          <th className="px-3 py-1.5">Last statement line</th>
                          <th className="py-1.5 pl-3 pr-5 text-right md:pr-6">Per statements</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {p.accounts.map((a) => (
                          <tr key={a.name}>
                            <td className="py-1.5 pl-5 pr-3 md:pl-6">{a.name}</td>
                            <td className="px-3 py-1.5 text-xs text-muted">{a.kind}</td>
                            <td className="px-3 py-1.5 text-xs text-muted">{a.lastOn ? day(a.lastOn) : "—"}</td>
                            <td className="py-1.5 pl-3 pr-5 text-right tabular-nums md:pr-6">{amount(a.balance)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="px-5 py-2.5 text-xs text-muted md:px-6">No active bank accounts recorded.</p>
                )}
              </div>
            ))}
          </div>
        </FlatSection>

        <FlatSection
          title="13-week cash forecast"
          badge={data.scenario ? <Badge tone="warn">Showing what-if scenario</Badge> : undefined}
        >
          <p className="border-b border-border/60 px-5 py-2 text-xs text-muted md:px-6">{data.assumptions}</p>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border bg-surface-2/60 text-left text-[11px] font-semibold uppercase tracking-[0.04em] text-muted">
                  <th className="py-2 pl-5 pr-3 md:pl-6">Week of</th>
                  <th className="px-3 py-2 text-right">Clients pay</th>
                  <th className="px-3 py-2 text-right">Authorised</th>
                  <th className="px-3 py-2 text-right">Taxes due</th>
                  <th className="px-3 py-2 text-right">In approval</th>
                  <th className="px-3 py-2 text-right">Week end</th>
                  <th className={cn("py-2 pl-3 text-right", !scenarioWeeks ? "pr-5 md:pr-6" : "pr-3")}>If approvals paid</th>
                  {scenarioWeeks && <th className="py-2 pl-3 pr-5 text-right text-accent md:pr-6">What-if</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.weeks.map((w, i) => {
                  const sw = scenarioWeeks?.[i];
                  return (
                    <tr key={w.start} className="hover:bg-surface-2/40">
                      <td className="whitespace-nowrap py-2 pl-5 pr-3 md:pl-6">{day(w.start)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{amount(w.inflow)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{amount(w.outflow)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{amount(w.tax)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted">{amount(w.pipeline)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{amount(w.closing)}</td>
                      <td
                        className={cn(
                          "whitespace-nowrap py-2 pl-3 text-right font-medium tabular-nums",
                          !scenarioWeeks ? "pr-5 md:pr-6" : "pr-3",
                          Number(w.closingIfApproved) < 0 && "text-danger",
                        )}
                      >
                        {amount(w.closingIfApproved)}
                      </td>
                      {sw && (
                        <td
                          className={cn(
                            "whitespace-nowrap py-2 pl-3 pr-5 text-right font-semibold tabular-nums md:pr-6",
                            Number(sw.closingIfApproved) < 0 ? "text-danger" : "text-accent",
                          )}
                        >
                          {amount(sw.closingIfApproved)}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </FlatSection>

        <FlatSection
          title="What-if scenario"
          padded
          action={
            <>
              <Button variant="secondary" size="sm" onClick={() => addItem("late")}>
                + Late payment
              </Button>
              <Button variant="secondary" size="sm" onClick={() => addItem("spend")}>
                + Extra spending
              </Button>
              <Button variant="secondary" size="sm" onClick={() => addItem("income")}>
                + Extra income
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            {items.length === 0 ? (
              <p className="text-sm text-muted">
                Add a change above to test how late client payments, extra spending or extra income affect the next 13 weeks.
              </p>
            ) : (
              <>
                {items.map((it, idx) => (
                  <div key={idx} className="flex flex-wrap items-end gap-2 rounded-md border border-border bg-surface-2/40 p-3">
                    <Badge tone="neutral">{it.type === "late" ? "Late payment" : it.type === "spend" ? "Extra spend" : "Extra income"}</Badge>
                    {it.type === "late" ? (
                      <>
                        <Select
                          aria-label="Client"
                          value={it.client || ""}
                          onChange={(e) => updateItem(idx, { client: e.target.value })}
                          className="h-8 w-full text-xs sm:w-48"
                        >
                          <option value="">All clients</option>
                          {data.clients.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </Select>
                        <Input
                          type="number"
                          aria-label="Days late"
                          value={it.days ?? 30}
                          onChange={(e) => updateItem(idx, { days: Number(e.target.value) })}
                          className="h-8 w-24 text-xs"
                          placeholder="Days"
                        />
                        <span className="self-center text-xs text-muted">days</span>
                      </>
                    ) : (
                      <>
                        <Input
                          value={it.label || ""}
                          onChange={(e) => updateItem(idx, { label: e.target.value })}
                          placeholder="Label"
                          className="h-8 w-full text-xs sm:w-40"
                        />
                        <Input
                          value={String(it.amount ?? "")}
                          onChange={(e) => updateItem(idx, { amount: e.target.value })}
                          placeholder="Amount (GHS)"
                          inputMode="decimal"
                          className="h-8 w-32 text-xs"
                        />
                        <Input
                          type="date"
                          value={it.start || todayIso()}
                          onChange={(e) => updateItem(idx, { start: e.target.value })}
                          className="h-8 w-36 text-xs"
                        />
                        <Select
                          value={it.repeat || "once"}
                          onChange={(e) => updateItem(idx, { repeat: e.target.value as WhatIfItem["repeat"] })}
                          className="h-8 w-full text-xs sm:w-28"
                        >
                          <option value="once">Once</option>
                          <option value="weekly">Weekly</option>
                          <option value="monthly">Monthly</option>
                        </Select>
                      </>
                    )}
                    <button
                      type="button"
                      aria-label="Remove change"
                      onClick={() => removeItem(idx)}
                      className="ml-auto rounded p-1.5 text-muted hover:bg-surface-2 hover:text-danger"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ))}
                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <Button size="sm" disabled={runWhatIf.isPending} onClick={() => runWhatIf.mutate(items)}>
                    {runWhatIf.isPending ? "Calculating…" : "Run what-if"}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setItems([]);
                      setWhatIfResult(null);
                      setEditingScenarioId(null);
                      setScenarioName("");
                    }}
                  >
                    Clear
                  </Button>
                  <div className="flex-1" />
                  <Input
                    value={scenarioName}
                    onChange={(e) => setScenarioName(e.target.value)}
                    placeholder="Scenario name to save…"
                    maxLength={60}
                    className="h-8 w-48 text-xs"
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!scenarioName.trim() || saveScenarioMut.isPending}
                    onClick={() => saveScenarioMut.mutate()}
                  >
                    {editingScenarioId ? "Update" : "Save"}
                  </Button>
                </div>
              </>
            )}
          </div>
        </FlatSection>
      </SplitCanvas>
    </>
  );
}

// ---- Scheduled email reports tab ----

function ReportsTab({
  unitId,
  query,
}: {
  unitId?: string;
  query: ReturnType<typeof useQuery<Awaited<ReturnType<typeof api<"GET /api/reports/subscriptions">>>>>;
}) {
  const qc = useQueryClient();
  const toggleMut = useMutation({
    mutationFn: ({ report, on }: { report: ReportKind; on: boolean }) =>
      api("PUT /api/reports/subscriptions", { body: { report, on }, unit: unitId }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["books", "reports"] }),
    onError: (e) => toast(errMsg(e), "warn"),
  });

  const sendMut = useMutation({
    mutationFn: (report: ReportKind) => api("POST /api/reports/send", { body: { report }, unit: unitId }),
    onSuccess: (res) => toast(`Sent ${res.report.replace("_", " ")} report to ${res.to}.`),
    onError: (e) => toast(errMsg(e), "warn"),
  });

  if (query.error) return <div className="px-5 py-4 text-sm text-danger md:px-6">{errMsg(query.error)}</div>;
  if (query.isLoading && !query.data) return <div className="px-5 py-6 text-sm text-muted md:px-6">Loading…</div>;
  const d = query.data;
  if (!d) return null;

  return (
    <FlatSection title={`Scheduled email reports · ${d.company}`}>
      <p className="border-b border-border/60 px-5 py-2 text-xs text-muted md:px-6">
        Delivered to your email as a summary and PDF attachment.
      </p>
      {!d.allowed && (
        <p className="border-b border-border bg-warn/5 px-5 py-2.5 text-xs text-warn md:px-6">
          Turning on email reports requires the finance role on {d.company}.
        </p>
      )}
      <ul className="divide-y divide-border">
        {d.reports.map((r) => (
          <li key={r.report} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 md:px-6">
            <div>
              <p className="text-sm font-medium">{r.label}</p>
              <p className="text-xs text-muted">
                Sent {r.when}
                {r.lastSentAt ? ` · Last sent ${r.lastSentAt.slice(0, 10)}` : ""}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {d.allowed && (
                <Button variant="secondary" size="sm" disabled={sendMut.isPending} onClick={() => sendMut.mutate(r.report)}>
                  <Mail className="h-3.5 w-3.5" aria-hidden /> Send now
                </Button>
              )}
              <Button
                variant={r.on ? "primary" : "secondary"}
                size="sm"
                disabled={(!r.on && !d.allowed) || toggleMut.isPending}
                onClick={() => toggleMut.mutate({ report: r.report, on: !r.on })}
              >
                {r.on ? "Subscribed" : "Subscribe"}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {d.elsewhere.length > 0 && (
        <div className="border-t border-border px-5 py-3 md:px-6">
          <p className="text-xs font-medium text-muted">Also subscribed on other companies:</p>
          <ul className="mt-1 space-y-0.5 text-xs text-muted">
            {d.elsewhere.map((e, i) => (
              <li key={i}>
                {e.company}: {e.label}
              </li>
            ))}
          </ul>
        </div>
      )}
    </FlatSection>
  );
}

// ---- 3-Step New Journal StepModal ----

function NewJournalStepModal({
  open,
  onOpenChange,
  accounts,
  unitId,
  onPosted,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  accounts: BookAccount[];
  unitId?: string;
  onPosted: (number: string) => void;
}) {
  const options = useMemo(() => accounts.filter((a) => a.code !== "2900"), [accounts]);
  const defaultCode = options[0]?.code || "1090";
  const accountMap = useMemo(() => new Map(options.map((a) => [a.code, a.name])), [options]);

  const [date, setDate] = useState(todayIso());
  const [memo, setMemo] = useState("");
  const [lines, setLines] = useState<{ code: string; debit: string; credit: string; note: string }[]>([
    { code: defaultCode, debit: "", credit: "", note: "" },
    { code: defaultCode, debit: "", credit: "", note: "" },
  ]);
  const [err, setErr] = useState("");

  const dr = lines.reduce((s, l) => s + (Number(l.debit.replaceAll(",", "")) || 0), 0);
  const cr = lines.reduce((s, l) => s + (Number(l.credit.replaceAll(",", "")) || 0), 0);
  const diff = dr - cr;
  const isBalanced = Math.abs(diff) <= 0.004 && dr > 0;

  const mut = useMutation({
    mutationFn: () => api("POST /api/books/journals", { body: { date, memo: memo.trim(), lines }, unit: unitId }),
    onSuccess: (made) => {
      setMemo("");
      setErr("");
      setLines([
        { code: defaultCode, debit: "", credit: "", note: "" },
        { code: defaultCode, debit: "", credit: "", note: "" },
      ]);
      onOpenChange(false);
      onPosted(made.number);
    },
    onError: (e) => setErr(errMsg(e)),
  });

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setErr("");
      setDate(todayIso());
      if (lines.every((l) => !l.debit && !l.credit && !l.note)) {
        setLines([
          { code: defaultCode, debit: "", credit: "", note: "" },
          { code: defaultCode, debit: "", credit: "", note: "" },
        ]);
      }
    }
    onOpenChange(next);
  };

  const steps: StepModalStep[] = [
    {
      id: "details",
      title: "Date & Description",
      subtitle: "Choose the posting date and explain what this manual journal records.",
      validate: () => {
        if (!date) return "Choose a posting date.";
        if (!memo.trim()) return "Enter a short description of what this journal is for.";
        return null;
      },
      content: (
        <div className="grid gap-4">
          <Field label="Posting date" htmlFor="jnl-date">
            <Input id="jnl-date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field
            label="What it is for"
            htmlFor="jnl-memo"
            hint="Shown on the journal register and general ledger (e.g. Depreciation for November)."
          >
            <Input
              id="jnl-memo"
              required
              maxLength={200}
              placeholder="Depreciation for November"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              autoFocus
            />
          </Field>
        </div>
      ),
    },
    {
      id: "lines",
      title: "Debit / Credit Lines",
      subtitle: "Add at least two balanced lines. Total debits must equal total credits.",
      validate: () => {
        const active = lines.filter((l) => (Number(l.debit.replaceAll(",", "")) || 0) > 0 || (Number(l.credit.replaceAll(",", "")) || 0) > 0);
        if (active.length < 2) return "Enter amounts on at least two lines (a debit and a credit).";
        if (dr <= 0 || cr <= 0) return "Total debits and credits must be greater than zero.";
        if (Math.abs(diff) > 0.004) return `Journal is out of balance by GHS ${amount(Math.abs(diff))}. Debits must equal credits.`;
        return null;
      },
      content: (
        <div className="space-y-3">
          <div className="hidden gap-2 text-xs font-medium text-muted sm:grid sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_auto]">
            <span>Account</span>
            <span>Debit</span>
            <span>Credit</span>
            <span>Note</span>
            <span />
          </div>
          {lines.map((l, idx) => (
            <div
              key={idx}
              className="grid grid-cols-2 gap-2 rounded-md border border-border p-2.5 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_auto] sm:items-center sm:border-0 sm:p-0"
            >
              <Select
                aria-label={`Line ${idx + 1} account`}
                value={l.code}
                onChange={(e) => setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, code: e.target.value } : x)))}
                className="col-span-2 h-9 sm:col-span-1"
              >
                {options.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.code} {a.name}
                  </option>
                ))}
              </Select>
              <Input
                aria-label={`Line ${idx + 1} debit`}
                inputMode="decimal"
                placeholder="Debit 0.00"
                value={l.debit}
                onChange={(e) => setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, debit: e.target.value } : x)))}
                className="h-9"
              />
              <Input
                aria-label={`Line ${idx + 1} credit`}
                inputMode="decimal"
                placeholder="Credit 0.00"
                value={l.credit}
                onChange={(e) => setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, credit: e.target.value } : x)))}
                className="h-9"
              />
              <Input
                aria-label={`Line ${idx + 1} note`}
                placeholder="Note"
                maxLength={120}
                value={l.note}
                onChange={(e) => setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, note: e.target.value } : x)))}
                className="h-9"
              />
              <button
                type="button"
                disabled={lines.length <= 2}
                aria-label="Remove line"
                onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                className="justify-self-end rounded p-1.5 text-muted hover:bg-surface-2 hover:text-danger disabled:opacity-30"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setLines((prev) => [...prev, { code: defaultCode, debit: "", credit: "", note: "" }])}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden /> Add line
            </Button>
            <p className={cn("text-xs tabular-nums", Math.abs(diff) > 0.004 ? "text-warn font-medium" : "text-muted")}>
              Debits {amount(dr)} · Credits {amount(cr)}
              {Math.abs(diff) > 0.004 ? ` · diff ${amount(diff)}` : dr > 0 ? " · balanced" : ""}
            </p>
          </div>
        </div>
      ),
    },
    {
      id: "review",
      title: "Balance Check & Post",
      subtitle: "Review the double-entry lines before posting to the general ledger.",
      canNext: isBalanced,
      content: (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-2/40 px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-text">{memo.trim()}</div>
              <div className="text-xs text-muted">Posting date: {day(date)}</div>
            </div>
            <Badge tone={isBalanced ? "ok" : "danger"}>
              {isBalanced ? (
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 className="h-3 w-3" aria-hidden /> Balanced
                </span>
              ) : (
                "Out of balance"
              )}
            </Badge>
          </div>

          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-border bg-surface-2/60 text-left font-semibold uppercase tracking-[0.04em] text-muted">
                  <th className="px-3 py-2">Account</th>
                  <th className="px-3 py-2">Note</th>
                  <th className="px-3 py-2 text-right">Debit (GHS)</th>
                  <th className="px-3 py-2 text-right">Credit (GHS)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {lines.map((l, idx) => {
                  const drVal = Number(l.debit.replaceAll(",", "")) || 0;
                  const crVal = Number(l.credit.replaceAll(",", "")) || 0;
                  return (
                    <tr key={idx}>
                      <td className="px-3 py-2 font-medium text-text">
                        <span className="font-mono text-muted">{l.code}</span> {accountMap.get(l.code) ?? ""}
                      </td>
                      <td className="px-3 py-2 text-muted">{l.note || "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{drVal > 0 ? amount(drVal) : ""}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{crVal > 0 ? amount(crVal) : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-border-strong bg-surface-2/40 font-semibold">
                  <td colSpan={2} className="px-3 py-2">
                    Total
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{amount(dr)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{amount(cr)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          {err && (
            <p role="alert" className="text-sm text-danger">
              {err}
            </p>
          )}
        </div>
      ),
    },
  ];

  return (
    <StepModal
      open={open}
      onOpenChange={handleOpenChange}
      size="lg"
      title="New manual journal"
      description="For depreciation, accruals, tax remittances, or reclassifications. Debits must equal credits."
      steps={steps}
      finishLabel="Post journal"
      loading={mut.isPending}
      onFinish={async () => {
        setErr("");
        await mut.mutateAsync().catch(() => {
          /* handled by onError */
        });
      }}
    />
  );
}

// ---- Discord Dialogs ----

function ReverseJournalDialog({
  journal,
  onClose,
  unitId,
  onReversed,
}: {
  journal: Journal | null;
  onClose: () => void;
  unitId?: string;
  onReversed: (number: string) => void;
}) {
  const [date, setDate] = useState(todayIso());
  const [err, setErr] = useState("");

  const mut = useMutation({
    mutationFn: () => api("POST /api/books/journals/:id/reverse", { params: { id: journal!.id }, body: { date }, unit: unitId }),
    onSuccess: (made) => {
      setErr("");
      onClose();
      onReversed(made.number);
    },
    onError: (e) => setErr(errMsg(e)),
  });

  return (
    <Dialog
      open={Boolean(journal)}
      onOpenChange={(v) => !v && onClose()}
      size="sm"
      title={journal ? `Reverse ${journal.number}?` : "Reverse journal"}
      description="A reversing journal is posted with every line swapped. The original stays in the books."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={mut.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="reverse-journal-form" loading={mut.isPending}>
            Reverse journal
          </Button>
        </>
      }
    >
      <form
        id="reverse-journal-form"
        onSubmit={(e) => {
          e.preventDefault();
          setErr("");
          mut.mutate();
        }}
        className="space-y-4"
      >
        <Field label="Date of the reversal" htmlFor="rev-date">
          <Input id="rev-date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        {err && <p className="text-sm text-danger">{err}</p>}
      </form>
    </Dialog>
  );
}

function AddAssetDialog({
  open,
  onOpenChange,
  unitId,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  unitId?: string;
  onAdded: (journal: string) => void;
}) {
  const today = todayIso();
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Equipment");
  const [acquiredOn, setAcquiredOn] = useState(today);
  const [cost, setCost] = useState("");
  const [residual, setResidual] = useState("0");
  const [lifeMonths, setLifeMonths] = useState("36");
  const [source, setSource] = useState<"expense" | "cash" | "opening">("expense");
  const [serial, setSerial] = useState("");
  const [location, setLocation] = useState("");
  const [err, setErr] = useState("");

  const mut = useMutation({
    mutationFn: () =>
      api("POST /api/books/assets", {
        body: { name, category, acquiredOn, cost, residual, lifeMonths: Number(lifeMonths), source, serial, location },
        unit: unitId,
      }),
    onSuccess: (made) => {
      setName("");
      setCost("");
      setSerial("");
      setLocation("");
      setErr("");
      onOpenChange(false);
      onAdded(made.journal);
    },
    onError: (e) => setErr(errMsg(e)),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title="Add a fixed asset"
      description="Adding it moves its cost into Property, plant and equipment with a journal. Depreciation starts the month after it was acquired."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={mut.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="add-asset-form" loading={mut.isPending}>
            Add asset
          </Button>
        </>
      }
    >
      <form
        id="add-asset-form"
        onSubmit={(e) => {
          e.preventDefault();
          setErr("");
          mut.mutate();
        }}
        className="space-y-3"
      >
        <Field label="Asset" htmlFor="asset-name">
          <Input id="asset-name" required maxLength={120} placeholder="Dell laptop for the finance office" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Kind" htmlFor="asset-cat">
            <Select id="asset-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
              {ASSET_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Acquired on" htmlFor="asset-acq">
            <Input id="asset-acq" type="date" required max={today} value={acquiredOn} onChange={(e) => setAcquiredOn(e.target.value)} />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Cost (GHS)" htmlFor="asset-cost">
            <Input id="asset-cost" required inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} />
          </Field>
          <Field label="Worth at end (GHS)" htmlFor="asset-res">
            <Input id="asset-res" inputMode="decimal" value={residual} onChange={(e) => setResidual(e.target.value)} />
          </Field>
          <Field label="Useful life (months)" htmlFor="asset-life" hint="Computers 36, vehicles 48–60">
            <Input id="asset-life" required inputMode="numeric" value={lifeMonths} onChange={(e) => setLifeMonths(e.target.value)} />
          </Field>
        </div>
        <Field label="Paid for" htmlFor="asset-src">
          <Select id="asset-src" value={source} onChange={(e) => setSource(e.target.value as "expense" | "cash" | "opening")}>
            <option value="expense">Through an expenditure request in Centra</option>
            <option value="cash">Outside Centra</option>
            <option value="opening">Before Centra (brought forward)</option>
          </Select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Serial or registration number" htmlFor="asset-ser">
            <Input id="asset-ser" maxLength={80} value={serial} onChange={(e) => setSerial(e.target.value)} />
          </Field>
          <Field label="Where it is" htmlFor="asset-loc">
            <Input id="asset-loc" maxLength={120} value={location} onChange={(e) => setLocation(e.target.value)} />
          </Field>
        </div>
        {err && <p className="text-sm text-danger">{err}</p>}
      </form>
    </Dialog>
  );
}

function DepreciateDialog({
  open,
  onOpenChange,
  unitId,
  onCharged,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  unitId?: string;
  onCharged: (res: { month: string; total: string; assets: number; journal: string }) => void;
}) {
  const now = new Date();
  const last = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const [month, setMonth] = useState(`${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, "0")}`);
  const [err, setErr] = useState("");

  const mut = useMutation({
    mutationFn: () => api("POST /api/books/assets/depreciate", { body: { month }, unit: unitId }),
    onSuccess: (res) => {
      setErr("");
      onOpenChange(false);
      onCharged(res);
    },
    onError: (e) => setErr(errMsg(e)),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      title="Charge depreciation"
      description="One journal for the month: Dr Depreciation, Cr Accumulated depreciation. A month is never charged twice."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={mut.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="depreciate-form" loading={mut.isPending}>
            Charge depreciation
          </Button>
        </>
      }
    >
      <form
        id="depreciate-form"
        onSubmit={(e) => {
          e.preventDefault();
          setErr("");
          mut.mutate();
        }}
        className="space-y-4"
      >
        <Field label="Month" htmlFor="dep-month">
          <Input id="dep-month" type="month" required value={month} onChange={(e) => setMonth(e.target.value)} />
        </Field>
        {err && <p className="text-sm text-danger">{err}</p>}
      </form>
    </Dialog>
  );
}

function DisposeAssetDialog({
  asset,
  onClose,
  unitId,
  onDisposed,
}: {
  asset: FixedAsset | null;
  onClose: () => void;
  unitId?: string;
  onDisposed: (res: { journal: string; gain: string; loss: string }) => void;
}) {
  const today = todayIso();
  const [date, setDate] = useState(today);
  const [proceeds, setProceeds] = useState("0");
  const [err, setErr] = useState("");

  const mut = useMutation({
    mutationFn: () => api("POST /api/books/assets/:id/dispose", { params: { id: asset!.id }, body: { date, proceeds }, unit: unitId }),
    onSuccess: (res) => {
      setErr("");
      setProceeds("0");
      onClose();
      onDisposed(res);
    },
    onError: (e) => setErr(errMsg(e)),
  });

  return (
    <Dialog
      open={Boolean(asset)}
      onOpenChange={(v) => !v && onClose()}
      size="sm"
      title={asset ? `Dispose of ${asset.name}` : "Dispose of asset"}
      description={asset ? `Its book value is GHS ${amount(asset.bookValue)}. Proceeds above that are a gain; below it, a loss.` : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={mut.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="dispose-asset-form" loading={mut.isPending}>
            Dispose
          </Button>
        </>
      }
    >
      <form
        id="dispose-asset-form"
        onSubmit={(e) => {
          e.preventDefault();
          setErr("");
          mut.mutate();
        }}
        className="space-y-4"
      >
        <Field label="Sold or scrapped on" htmlFor="disp-date">
          <Input id="disp-date" type="date" required max={today} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Amount received (GHS)" htmlFor="disp-proc">
          <Input id="disp-proc" inputMode="decimal" value={proceeds} onChange={(e) => setProceeds(e.target.value)} />
        </Field>
        {err && <p className="text-sm text-danger">{err}</p>}
      </form>
    </Dialog>
  );
}

function NewAdjustmentDialog({
  open,
  onOpenChange,
  accounts,
  unitId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  accounts: { code: string; name: string }[];
  unitId?: string;
  onCreated: (a: Adjustment) => void;
}) {
  const [kind, setKind] = useState<"accrual" | "prepayment">("accrual");
  const [memo, setMemo] = useState("");
  const [account, setAccount] = useState("5400");
  const [amt, setAmt] = useState("");
  const [date, setDate] = useState(todayIso());
  const [months, setMonths] = useState("12");
  const [err, setErr] = useState("");

  const mut = useMutation({
    mutationFn: () =>
      api("POST /api/books/adjustments", {
        body: { kind, memo, account, amount: amt, date, months: kind === "prepayment" ? Number(months) : undefined },
        unit: unitId,
      }),
    onSuccess: (made) => {
      setMemo("");
      setAmt("");
      setErr("");
      onOpenChange(false);
      onCreated(made);
    },
    onError: (e) => setErr(errMsg(e)),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title="New accrual or prepayment"
      description="An accrual is a cost of this month with no bill yet. A prepayment is a payment made in advance for several months; record it after the payment itself."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={mut.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="new-adjustment-form" loading={mut.isPending}>
            Post adjustment
          </Button>
        </>
      }
    >
      <form
        id="new-adjustment-form"
        onSubmit={(e) => {
          e.preventDefault();
          setErr("");
          mut.mutate();
        }}
        className="space-y-3"
      >
        <Field label="Kind" htmlFor="adj-kind">
          <Select id="adj-kind" value={kind} onChange={(e) => setKind(e.target.value as "accrual" | "prepayment")}>
            <option value="accrual">Accrual: book a cost now, reverse it next month</option>
            <option value="prepayment">Prepayment: spread a payment over the months it covers</option>
          </Select>
        </Field>
        <Field label="What for" htmlFor="adj-memo">
          <Input id="adj-memo" required maxLength={150} placeholder="e.g. November electricity, or office rent for 2027" value={memo} onChange={(e) => setMemo(e.target.value)} />
        </Field>
        <Field label="Expense account" htmlFor="adj-acct">
          <Select id="adj-acct" value={account} onChange={(e) => setAccount(e.target.value)}>
            {accounts.map((a) => (
              <option key={a.code} value={a.code}>
                {a.code} {a.name}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Amount (GHS)" htmlFor="adj-amt">
            <Input id="adj-amt" required inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} />
          </Field>
          <Field
            label="Date"
            htmlFor="adj-date"
            hint={kind === "accrual" ? "Last day of the month it belongs to (or today)." : "Day the advance payment was made."}
          >
            <Input id="adj-date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        {kind === "prepayment" && (
          <Field label="Months it covers" htmlFor="adj-months">
            <Input id="adj-months" type="number" min={2} max={36} required value={months} onChange={(e) => setMonths(e.target.value)} />
          </Field>
        )}
        {err && <p className="text-sm text-danger">{err}</p>}
      </form>
    </Dialog>
  );
}

function StopAdjustmentDialog({
  adjustment,
  onClose,
  unitId,
  onStopped,
}: {
  adjustment: Adjustment | null;
  onClose: () => void;
  unitId?: string;
  onStopped: (a: Adjustment) => void;
}) {
  const [err, setErr] = useState("");
  const mut = useMutation({
    mutationFn: () => api("POST /api/books/adjustments/:id/stop", { params: { id: adjustment!.id }, unit: unitId }),
    onSuccess: () => {
      const target = adjustment!;
      setErr("");
      onClose();
      onStopped(target);
    },
    onError: (e) => setErr(errMsg(e)),
  });

  return (
    <Dialog
      open={Boolean(adjustment)}
      onOpenChange={(v) => !v && onClose()}
      size="sm"
      title={adjustment ? `Stop "${adjustment.memo}"?` : "Stop prepayment"}
      description={
        adjustment
          ? `What is left (${amount(adjustment.remaining)}) is released to ${adjustment.accountName} today, and nothing more after. Use this when the contract ends early.`
          : undefined
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={mut.isPending}>
            Cancel
          </Button>
          <Button loading={mut.isPending} onClick={() => mut.mutate()}>
            Stop and release rest
          </Button>
        </>
      }
    >
      <div className="space-y-2">
        {err ? (
          <p className="text-sm text-danger">{err}</p>
        ) : (
          <p className="text-sm text-muted">This will post a single journal today for the remaining balance.</p>
        )}
      </div>
    </Dialog>
  );
}

function PeriodDialog({
  target,
  onClose,
  unitId,
  onDone,
}: {
  target: { month: PeriodMonth; action: "close" | "reopen" } | null;
  onClose: () => void;
  unitId?: string;
  onDone: (action: "close" | "reopen", month: string) => void;
}) {
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");

  const mut = useMutation({
    mutationFn: () =>
      api("POST /api/books/periods", {
        body: { month: target!.month.month, action: target!.action, note },
        unit: unitId,
      }),
    onSuccess: () => {
      const t = target!;
      setNote("");
      setErr("");
      onClose();
      onDone(t.action, t.month.month);
    },
    onError: (e) => setErr(errMsg(e)),
  });

  const isClose = target?.action === "close";
  const label = target ? monthLabel(target.month.month) : "";

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(v) => !v && onClose()}
      size="sm"
      title={target ? (isClose ? `Close ${label}?` : `Reopen ${label}?`) : "Period"}
      description={
        target
          ? isClose
            ? `Nothing dated in ${label} can be added, changed or reversed after this.${
                target.month.unmatchedBankLines
                  ? ` ${target.month.unmatchedBankLines} bank line${target.month.unmatchedBankLines === 1 ? " is" : "s are"} still not matched.`
                  : ""
              } An admin can reopen it if something must change.`
            : "Records dated in it can change again until it is closed. The reason is kept in the activity log."
          : undefined
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={mut.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="period-form" loading={mut.isPending}>
            {isClose ? "Close month" : "Reopen month"}
          </Button>
        </>
      }
    >
      <form
        id="period-form"
        onSubmit={(e) => {
          e.preventDefault();
          setErr("");
          mut.mutate();
        }}
        className="space-y-4"
      >
        <Field label={isClose ? "Note (optional)" : "Why it must reopen"} htmlFor="period-note">
          <Input
            id="period-note"
            required={!isClose}
            maxLength={200}
            placeholder={isClose ? "Bank reconciled, VAT filed" : "Reason for reopening"}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        {err && <p className="text-sm text-danger">{err}</p>}
      </form>
    </Dialog>
  );
}

function ExportAccountingDialog({
  open,
  onOpenChange,
  unit,
  defaultFrom,
  defaultTo,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  unit: ReturnType<typeof useCurrentUnit>;
  defaultFrom: string;
  defaultTo: string;
}) {
  const [format, setFormat] = useState("xero");
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(defaultTo);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const msg = await downloadServerFile(
        pathFor("/api/books/export", {}, { format, from, to }),
        unit,
        `Books-${format}.csv`,
        "Exports",
      );
      onOpenChange(false);
      toast(`${msg}${format === "xero" ? " The tax rate column says Tax Exempt; change it if your Xero uses another name." : ""}`);
    } catch (ex) {
      setErr(errMsg(ex));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title="Export to accounting software"
      description="Every entry in the dates chosen, as journals in that system's import format. Set up the same account codes there first (export the chart of accounts)."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="export-accounting-form" loading={busy}>
            Export
          </Button>
        </>
      }
    >
      <form id="export-accounting-form" onSubmit={(e) => void submit(e)} className="space-y-3">
        <Field label="For" htmlFor="exp-fmt">
          <Select id="exp-fmt" value={format} onChange={(e) => setFormat(e.target.value)}>
            <option value="xero">Xero (manual journals)</option>
            <option value="quickbooks">QuickBooks Online (journal entries)</option>
            <option value="sage">Sage 50 (audit trail import)</option>
            <option value="generic">Any other system (plain CSV)</option>
            <option value="chart">The chart of accounts</option>
          </Select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="From" htmlFor="exp-from">
            <Input id="exp-from" type="date" required value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="To" htmlFor="exp-to">
            <Input id="exp-to" type="date" required value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </div>
        {err && <p className="text-sm text-danger">{err}</p>}
      </form>
    </Dialog>
  );
}

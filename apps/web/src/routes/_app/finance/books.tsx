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
import { Download, FileSpreadsheet, Mail, Plus, Printer, RotateCcw, Trash2, X } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Toolbar } from "@/components/ui/toolbar";
import { atLeast } from "@/lib/access";
import { api, ApiError, pathFor } from "@/lib/api";
import { cn } from "@/lib/cn";
import { exportCsv, folderFor } from "@/lib/export";
import { address, desktop, requestInit, saveBlob } from "@/lib/platform";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/finance/books")({ component: BooksPage });

type Tab = "pl" | "bs" | "tb" | "ledger" | "journals" | "assets" | "adjust" | "close" | "cash" | "duties" | "reports";
type Scope = "company" | "group";

const TABS: { id: Tab; label: string }[] = [
  { id: "pl", label: "Profit and loss" },
  { id: "bs", label: "Balance sheet" },
  { id: "tb", label: "Trial balance" },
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

  if (unit && !isFinance) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8 md:px-8">
        <p className="text-xs font-medium uppercase tracking-wide text-muted">Books</p>
        <h1 className="text-2xl font-semibold">Books</h1>
        <p className="mt-2 text-sm text-muted">This needs the finance role on this unit.</p>
      </div>
    );
  }

  const showScope = ["pl", "bs", "tb", "ledger", "cash"].includes(tab);
  const showFrom = ["pl", "ledger", "close", "duties"].includes(tab);
  const showTo = ["pl", "bs", "tb", "ledger", "close", "duties"].includes(tab);
  const showCsvExport = ["pl", "bs", "tb", "ledger", "journals"].includes(tab);
  const showPrint = ["pl", "bs", "tb"].includes(tab);
  const showAccountingExport = ["journals", "tb", "close"].includes(tab);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">
        {accountsQ.data?.company ? `Books · ${accountsQ.data.company}` : "Books"}
      </p>
      <h1 className="text-2xl font-semibold">Books</h1>
      <p className="mt-1 max-w-3xl text-sm text-muted">
        Double-entry books posted from Centra&apos;s own records: invoices, payments received, credit notes, paid requests, tax payments, bank lines and journals. Close a month to freeze everything dated in it.
      </p>

      <div className="mt-5">
        <SectionTabs label="Books sections" items={TABS} value={tab} onChange={setTab} />
      </div>

      {/* Controls bar */}
      <Toolbar
        actions={
          <>        {showPrint && (
          <Button variant="secondary" size="sm" onClick={() => window.print()}>
            <Printer className="h-4 w-4" aria-hidden /> Save as PDF
          </Button>
        )}
        {showCsvExport && (
          <Button variant="secondary" size="sm" onClick={() => void handleExportScreen()}>
            <Download className="h-4 w-4" aria-hidden /> Export CSV
          </Button>
        )}
        {tab === "close" && (
          <Button variant="secondary" size="sm" disabled={busyDownload} onClick={() => void handleAuditPack()}>
            <Download className="h-4 w-4" aria-hidden /> {busyDownload ? "Preparing…" : "Audit pack"}
          </Button>
        )}
        {showAccountingExport && (
          <Button variant="secondary" size="sm" onClick={() => setExportOpen(true)}>
            <FileSpreadsheet className="h-4 w-4" aria-hidden /> Export to accounting software
          </Button>
        )}
        {tab === "journals" && (
          <Button size="sm" onClick={() => setJournalOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden /> New journal
          </Button>
        )}
        {tab === "assets" && (
          <>
            <Button variant="secondary" size="sm" onClick={() => setDepreciateOpen(true)}>
              Charge depreciation
            </Button>
            <Button size="sm" onClick={() => setAssetOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden /> Add asset
            </Button>
          </>
        )}
        {tab === "adjust" && (
          <Button size="sm" onClick={() => setAdjustOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden /> New accrual or prepayment
          </Button>
        )}
          </>
        }
      >
        {showScope && (
          <div className="cx-field">
            <label htmlFor="books-field-1">Show</label>
            <Select id="books-field-1" value={scope} onChange={(e) => setScope(e.target.value as Scope)} className="h-9 w-full sm:w-48">
              <option value="company">This company</option>
              <option value="group">The group, consolidated</option>
            </Select>
          </div>
        )}
        {showFrom && (
          <div className="cx-field">
            <label htmlFor="books-field-2">From</label>
            <Input id="books-field-2" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9 w-full sm:w-40" />
          </div>
        )}
        {showTo && (
          <div className="cx-field">
            <label htmlFor="books-field-3">{tab === "bs" || tab === "tb" ? "As at" : "To"}</label>
            <Input id="books-field-3" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9 w-full sm:w-40" />
          </div>
        )}
        {tab === "ledger" && (
          <div className="cx-field">
            <label htmlFor="books-field-4">Account</label>
            <Select id="books-field-4" value={accountCode} onChange={(e) => setAccountCode(e.target.value)} className="h-9 w-full sm:w-64">
              {(accountsQ.data?.accounts ?? []).map((a) => (
                <option key={a.code} value={a.code}>
                  {a.code} {a.name}
                </option>
              ))}
            </Select>
          </div>
        )}
        {tab === "close" && (
          <div className="cx-field">
            <label htmlFor="books-field-5">Year</label>
            <Select id="books-field-5" value={year} onChange={(e) => setYear(Number(e.target.value))} className="h-9 w-full sm:w-28">
              {Array.from({ length: 5 }, (_, i) => thisYear - i).map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </Select>
          </div>
        )}
      </Toolbar>

      {/* Main view */}
      <div className="mt-5">
        {tab === "pl" && (
          <StatementCard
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
          </StatementCard>
        )}

        {tab === "bs" && (
          <StatementCard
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
          </StatementCard>
        )}

        {tab === "tb" && (
          <StatementCard
            loading={tbQ.isLoading}
            error={tbQ.error}
            subtitle={tbQ.data ? `${tbQ.data.company} · as at ${day(tbQ.data.to)}` : undefined}
            badge={tbQ.data ? <Badge tone={tbQ.data.balanced ? "ok" : "danger"}>{tbQ.data.balanced ? "Debits equal credits" : "Does not balance"}</Badge> : undefined}
          >
            {tbQ.data && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted">
                      <th className="py-2 pr-3 font-medium">Code</th>
                      <th className="py-2 pr-3 font-medium">Account</th>
                      <th className="py-2 pr-3 text-right font-medium">Debit (GHS)</th>
                      <th className="py-2 text-right font-medium">Credit (GHS)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tbQ.data.rows.map((r) => (
                      <tr key={r.code} className="border-b border-border last:border-0">
                        <td className="py-2 pr-3 font-mono text-xs text-muted">{r.code}</td>
                        <td className="py-2 pr-3">
                          <button type="button" onClick={() => openLedger(r.code)} className="text-left text-accent hover:underline">
                            {r.name}
                          </button>
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">{Number(r.debit) ? amount(r.debit) : ""}</td>
                        <td className="py-2 text-right tabular-nums">{Number(r.credit) ? amount(r.credit) : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-border font-semibold">
                      <td className="py-2.5 pr-3" />
                      <td className="py-2.5 pr-3">Total</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{amount(tbQ.data.totals.debit)}</td>
                      <td className="py-2.5 text-right tabular-nums">{amount(tbQ.data.totals.credit)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </StatementCard>
        )}

        {tab === "ledger" && (
          <StatementCard
            loading={ledgerQ.isLoading}
            error={ledgerQ.error}
            subtitle={ledgerQ.data ? `${ledgerQ.data.company} · ${ledgerQ.data.account.code} ${ledgerQ.data.account.name}` : undefined}
          >
            {ledgerQ.data && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted">
                      <th className="py-2 pr-3 font-medium">Date</th>
                      <th className="py-2 pr-3 font-medium">Source</th>
                      <th className="py-2 pr-3 font-medium">Details</th>
                      <th className="py-2 pr-3 text-right font-medium">Debit</th>
                      <th className="py-2 pr-3 text-right font-medium">Credit</th>
                      <th className="py-2 text-right font-medium">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b border-border text-muted">
                      <td className="whitespace-nowrap py-2 pr-3">{day(ledgerQ.data.from)}</td>
                      <td className="py-2 pr-3" />
                      <td className="py-2 pr-3">Opening balance</td>
                      <td className="py-2 pr-3" />
                      <td className="py-2 pr-3" />
                      <td className="whitespace-nowrap py-2 text-right tabular-nums">{amount(ledgerQ.data.opening)}</td>
                    </tr>
                    {ledgerQ.data.rows.map((r, i) => (
                      <tr key={i} className="border-b border-border">
                        <td className="whitespace-nowrap py-2 pr-3">{day(r.date)}</td>
                        <td className="whitespace-nowrap py-2 pr-3 text-xs text-muted">{`${r.kind} ${r.ref}`.trim()}</td>
                        <td className="py-2 pr-3">{r.memo}</td>
                        <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{r.debit ? amount(r.debit) : ""}</td>
                        <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{r.credit ? amount(r.credit) : ""}</td>
                        <td className="whitespace-nowrap py-2 text-right tabular-nums">{amount(r.balance)}</td>
                      </tr>
                    ))}
                    <tr className="font-semibold">
                      <td className="whitespace-nowrap py-2.5 pr-3">{day(ledgerQ.data.to)}</td>
                      <td className="py-2.5 pr-3" />
                      <td className="py-2.5 pr-3">Closing balance</td>
                      <td className="py-2.5 pr-3" />
                      <td className="py-2.5 pr-3" />
                      <td className="whitespace-nowrap py-2.5 text-right tabular-nums">{amount(ledgerQ.data.closing)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </StatementCard>
        )}

        {tab === "journals" && (
          <StatementCard loading={journalsQ.isLoading} error={journalsQ.error}>
            {journalsQ.data && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted">
                      <th className="py-2 pr-3 font-medium">Date</th>
                      <th className="py-2 pr-3 font-medium">Journal</th>
                      <th className="py-2 pr-3 font-medium">What for</th>
                      <th className="py-2 pr-3 font-medium">Lines</th>
                      <th className="py-2 pr-3 text-right font-medium">Amount</th>
                      <th className="py-2 text-right font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {journalsQ.data.journals.map((j) => {
                      const total = j.lines.reduce((s, l) => s + Number(l.debit || 0), 0);
                      const summary = j.lines
                        .map((l) => `${l.code} ${Number(l.debit) ? "Dr" : "Cr"} ${amount(Number(l.debit) || Number(l.credit))}`)
                        .join(" · ");
                      return (
                        <tr key={j.id} className="border-b border-border last:border-0">
                          <td className="whitespace-nowrap py-2 pr-3">{day(j.date)}</td>
                          <td className="whitespace-nowrap py-2 pr-3 font-mono text-xs">{j.number}</td>
                          <td className="py-2 pr-3">{j.memo}</td>
                          <td className="py-2 pr-3 text-xs text-muted">{summary}</td>
                          <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{amount(total)}</td>
                          <td className="whitespace-nowrap py-2 text-right">
                            {!j.reversedBy && !j.reverses ? (
                              <Button variant="secondary" size="sm" onClick={() => setReverseTarget(j)}>
                                <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Reverse
                              </Button>
                            ) : (
                              <Badge tone="neutral">{j.reverses ? "Reversal" : "Reversed"}</Badge>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {!journalsQ.data.journals.length && (
                      <tr>
                        <td colSpan={6} className="py-6 text-sm text-muted">
                          No journals yet. Most entries post themselves from the register; journals are for what it cannot know, like depreciation or paying withholding to the GRA.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </StatementCard>
        )}

        {tab === "assets" && (
          <StatementCard
            loading={assetsQ.isLoading}
            error={assetsQ.error}
            subtitle={
              assetsQ.data
                ? `${assetsQ.data.company}. Straight-line depreciation from the month after each asset was acquired. ${assetsQ.data.lastRun ? `Last charged for ${assetsQ.data.lastRun}.` : "Not charged yet."}`
                : undefined
            }
          >
            {assetsQ.data && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted">
                      <th className="py-2 pr-3 font-medium">Asset</th>
                      <th className="py-2 pr-3 font-medium">Acquired</th>
                      <th className="py-2 pr-3 text-right font-medium">Cost</th>
                      <th className="py-2 pr-3 text-right font-medium">Per month</th>
                      <th className="py-2 pr-3 text-right font-medium">Depreciation</th>
                      <th className="py-2 pr-3 text-right font-medium">Book value</th>
                      <th className="py-2 text-right font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {assetsQ.data.assets.map((a) => (
                      <tr key={a.id} className={cn("border-b border-border last:border-0", a.disposedOn && "text-muted")}>
                        <td className="py-2 pr-3">
                          <div className="font-medium">{a.name}</div>
                          <div className="text-xs text-muted">
                            {[a.category, a.serial, a.location, a.disposedOn ? `Disposed ${a.disposedOn}` : ""].filter(Boolean).join(" · ")}
                          </div>
                        </td>
                        <td className="whitespace-nowrap py-2 pr-3">{day(a.acquiredOn)}</td>
                        <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{amount(a.cost)}</td>
                        <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{amount(a.monthly)}</td>
                        <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{amount(a.depreciation)}</td>
                        <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{amount(a.bookValue)}</td>
                        <td className="whitespace-nowrap py-2 text-right">
                          {!a.disposedOn && (
                            <Button variant="secondary" size="sm" onClick={() => setDisposeTarget(a)}>
                              Dispose
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {!assetsQ.data.assets.length && (
                      <tr>
                        <td colSpan={7} className="py-6 text-sm text-muted">
                          No fixed assets yet. Add vehicles, computers, furniture and equipment the company owns.
                        </td>
                      </tr>
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-border font-semibold">
                      <td className="py-2.5 pr-3">Assets in use</td>
                      <td className="py-2.5 pr-3" />
                      <td className="py-2.5 pr-3 text-right tabular-nums">{amount(assetsQ.data.totals.cost)}</td>
                      <td className="py-2.5 pr-3" />
                      <td className="py-2.5 pr-3 text-right tabular-nums">{amount(assetsQ.data.totals.depreciation)}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{amount(assetsQ.data.totals.bookValue)}</td>
                      <td className="py-2.5" />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </StatementCard>
        )}

        {tab === "adjust" && (
          <StatementCard
            loading={adjustQ.isLoading}
            error={adjustQ.error}
            subtitle={
              adjustQ.data
                ? `${adjustQ.data.company}. An accrual books the cost now (Dr expense, Cr accruals) and reverses on the 1st of next month. A prepayment spreads an advance payment over the months it covers.`
                : undefined
            }
          >
            {adjustQ.data && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted">
                      <th className="py-2 pr-3 font-medium">What for</th>
                      <th className="py-2 pr-3 font-medium">Kind</th>
                      <th className="py-2 pr-3 font-medium">Account</th>
                      <th className="py-2 pr-3 font-medium">Dated</th>
                      <th className="py-2 pr-3 text-right font-medium">Amount</th>
                      <th className="py-2 pr-3 text-right font-medium">Released</th>
                      <th className="py-2 pr-3 text-right font-medium">Left</th>
                      <th className="py-2 text-right font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {adjustQ.data.adjustments.map((a) => (
                      <tr key={a.id} className={cn("border-b border-border last:border-0", (a.finished || a.stopped) && "text-muted")}>
                        <td className="py-2 pr-3">
                          <div className="font-medium">{a.memo}</div>
                          <div className="text-xs text-muted">{a.journals.map((j) => `${j.number} (${day(j.date)})`).join(" · ")}</div>
                        </td>
                        <td className="py-2 pr-3">{a.kind === "accrual" ? "Accrual, reverses on the 1st" : `Prepayment over ${a.months} months`}</td>
                        <td className="whitespace-nowrap py-2 pr-3 text-xs">{`${a.account} ${a.accountName}`}</td>
                        <td className="whitespace-nowrap py-2 pr-3">{day(a.date)}</td>
                        <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{amount(a.amount)}</td>
                        <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{amount(a.released)}</td>
                        <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{a.kind === "prepayment" ? amount(a.remaining) : ""}</td>
                        <td className="whitespace-nowrap py-2 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {a.kind === "prepayment" && !a.stopped && !a.finished && (
                              <Button variant="secondary" size="sm" onClick={() => setStopTarget(a)}>
                                Stop
                              </Button>
                            )}
                            {a.behind > 0 && <Badge tone="warn">{a.behind} release{a.behind === 1 ? "" : "s"} waiting</Badge>}
                            {a.stopped ? <Badge tone="neutral">Stopped</Badge> : a.finished ? <Badge tone="ok">Done</Badge> : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                    {!adjustQ.data.adjustments.length && (
                      <tr>
                        <td colSpan={8} className="py-6 text-sm text-muted">
                          None yet. Accrue a cost that belongs to this month but has no bill yet, or spread a payment made in advance (rent, insurance) over the months it covers.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </StatementCard>
        )}

        {tab === "close" && (
          <StatementCard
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
              <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                {periodsQ.data.months.map((m) => {
                  const nowMonth = new Date().toISOString().slice(0, 7);
                  const ended = m.month < nowMonth;
                  return (
                    <div
                      key={m.month}
                      className={cn(
                        "flex flex-col justify-between gap-2 rounded-lg border p-4",
                        m.closed ? "border-success/40 bg-surface-2/40" : "border-border bg-surface",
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
          </StatementCard>
        )}

        {tab === "cash" && <CashTab unitId={unit?.id} scope={scope} />}

        {tab === "duties" && (
          <StatementCard
            loading={dutiesQ.isLoading}
            error={dutiesQ.error}
            subtitle={dutiesQ.data ? `${dutiesQ.data.company} · ${day(dutiesQ.data.from)} to ${day(dutiesQ.data.to)}` : undefined}
          >
            {dutiesQ.data && (
              <div className="space-y-6">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <KpiBox label="Units checked" value={String(dutiesQ.data.summary.units)} />
                  <KpiBox
                    label="People with overlapping roles"
                    value={String(dutiesQ.data.summary.peopleFlagged)}
                    tone={dutiesQ.data.summary.peopleFlagged > 0 ? "warn" : undefined}
                  />
                  <KpiBox
                    label="Requests with one person on 2+ steps"
                    value={String(dutiesQ.data.summary.requestsWithOnePerson)}
                    tone={dutiesQ.data.summary.requestsWithOnePerson > 0 ? "warn" : undefined}
                  />
                  <KpiBox
                    label="Raised and paid by same person"
                    value={String(dutiesQ.data.summary.raisedAndPaid)}
                    tone={dutiesQ.data.summary.raisedAndPaid > 0 ? "danger" : undefined}
                  />
                </div>

                <div>
                  <h3 className="mb-2 text-sm font-semibold">Requests where one person did multiple steps</h3>
                  {dutiesQ.data.findings.length ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-border text-left text-xs text-muted">
                            <th className="py-2 pr-3 font-medium">Request</th>
                            <th className="py-2 pr-3 font-medium">Unit</th>
                            <th className="py-2 pr-3 font-medium">Person</th>
                            <th className="py-2 pr-3 font-medium">Steps done</th>
                            <th className="py-2 pr-3 font-medium">Submitted</th>
                            <th className="py-2 text-right font-medium">Amount</th>
                          </tr>
                        </thead>
                        <tbody>
                          {dutiesQ.data.findings.map((f, i) => (
                            <tr key={`${f.id}-${f.person}-${i}`} className="border-b border-border last:border-0">
                              <td className="whitespace-nowrap py-2 pr-3 font-mono text-xs">
                                {f.number} {f.raisedAndPaid && <Badge tone="danger" className="ml-1">Raised &amp; paid</Badge>}
                              </td>
                              <td className="py-2 pr-3">{f.unitName}</td>
                              <td className="py-2 pr-3">{f.name}</td>
                              <td className="py-2 pr-3 text-xs text-muted">{f.did.join(", ")}</td>
                              <td className="whitespace-nowrap py-2 pr-3">{day(f.submittedOn)}</td>
                              <td className="whitespace-nowrap py-2 text-right tabular-nums">{f.amount ? amount(f.amount) : "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="text-sm text-muted">No expenditure request in this period had the same person on conflicting steps.</p>
                  )}
                </div>

                <div className="space-y-4">
                  <h3 className="text-sm font-semibold">Who can do what, unit by unit</h3>
                  {dutiesQ.data.units.map((u) => (
                    <div key={u.unitId} className="rounded-lg border border-border p-4">
                      <h4 className="font-medium">{u.name}</h4>
                      {u.notes.length > 0 && (
                        <ul className="mt-1 space-y-0.5 text-xs text-warn">
                          {u.notes.map((note, i) => (
                            <li key={i}>{note}</li>
                          ))}
                        </ul>
                      )}
                      <div className="mt-3 overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b border-border text-left text-muted">
                              <th className="py-1.5 pr-3 font-medium">Person</th>
                              <th className="py-1.5 pr-3 font-medium">Role</th>
                              <th className="py-1.5 pr-2 text-center font-medium">Raise</th>
                              <th className="py-1.5 pr-2 text-center font-medium">Endorse</th>
                              <th className="py-1.5 pr-2 text-center font-medium">Verify</th>
                              <th className="py-1.5 pr-2 text-center font-medium">Authorise</th>
                              <th className="py-1.5 pr-2 text-center font-medium">Pay</th>
                              <th className="py-1.5 pr-2 text-center font-medium">Sign-off</th>
                              <th className="py-1.5 font-medium">Notes</th>
                            </tr>
                          </thead>
                          <tbody>
                            {u.people.map((p) => (
                              <tr key={p.email} className="border-b border-border last:border-0">
                                <td className="py-1.5 pr-3 font-medium">{p.name}</td>
                                <td className="py-1.5 pr-3 text-muted">{p.role || "—"}</td>
                                <td className="py-1.5 pr-2 text-center">{p.raise ? "✓" : ""}</td>
                                <td className="py-1.5 pr-2 text-center">{p.endorse ? "✓" : ""}</td>
                                <td className="py-1.5 pr-2 text-center">{p.verify ? "✓" : ""}</td>
                                <td className="py-1.5 pr-2 text-center">{p.authorise ? "✓" : ""}</td>
                                <td className="py-1.5 pr-2 text-center">{p.pay ? "✓" : ""}</td>
                                <td className="py-1.5 pr-2 text-center">{p.signOff ? "✓" : ""}</td>
                                <td className="py-1.5 text-warn">{p.flags.join("; ")}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </StatementCard>
        )}

        {tab === "reports" && <ReportsTab unitId={unit?.id} query={reportsQ} />}
      </div>

      {/* Dialogs */}
      <NewJournalDialog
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
    </div>
  );
}

// ---- Shared layout helpers ----

function StatementCard({
  loading,
  error,
  subtitle,
  badge,
  children,
}: {
  loading: boolean;
  error: unknown;
  subtitle?: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card>
      {(subtitle || badge) && (
        <CardHeader className="flex-wrap gap-2">
          {subtitle && <p className="text-sm text-muted">{subtitle}</p>}
          {badge}
        </CardHeader>
      )}
      <CardBody>
        {Boolean(error) && <p className="text-sm text-danger">{errMsg(error)}</p>}
        {loading && !children && <p className="text-sm text-muted">Loading…</p>}
        {children}
      </CardBody>
    </Card>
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
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <tbody>
          {sections.map((sec) => (
            <StatementSection key={sec.title} {...sec} />
          ))}
          <tr className="border-t-2 border-border text-base font-semibold">
            <td className="py-3 pr-4">{grandLabel}</td>
            <td className="whitespace-nowrap py-3 text-right tabular-nums">GHS {amount(grandValue)}</td>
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
        <td colSpan={2} className="px-2 py-2 text-xs font-semibold uppercase tracking-wide text-muted">
          {title}
        </td>
      </tr>
      {lines.length === 0 && (
        <tr className="border-b border-border text-muted">
          <td className="py-2 pl-4 text-xs">None</td>
          <td />
        </tr>
      )}
      {lines.map((l) => (
        <StatementLineRows key={l.line} line={l} />
      ))}
      <tr className="border-b border-border font-medium">
        <td className="py-2.5 pr-4">{totalLabel}</td>
        <td className="whitespace-nowrap py-2.5 text-right tabular-nums">{amount(total)}</td>
      </tr>
    </>
  );
}

function StatementLineRows({ line }: { line: StatementLine }) {
  return (
    <>
      <tr className="border-b border-border/60">
        <td className="py-2 pr-4">{line.line}</td>
        <td className="whitespace-nowrap py-2 text-right tabular-nums">{amount(line.amount)}</td>
      </tr>
      {line.accounts.length > 1 &&
        line.accounts.map((a) => (
          <tr key={a.code} className="border-b border-border/40 text-xs text-muted">
            <td className="py-1.5 pl-6 pr-4">
              {a.code} {a.name}
            </td>
            <td className="whitespace-nowrap py-1.5 text-right tabular-nums">{amount(a.amount)}</td>
          </tr>
        ))}
    </>
  );
}

function KpiBox({ label, value, detail, tone }: { label: string; value: string; detail?: string; tone?: "warn" | "danger" }) {
  return (
    <div className={cn("rounded-lg border bg-surface p-4", tone === "danger" ? "border-danger/60" : tone === "warn" ? "border-warn/60" : "border-border")}>
      <span className="text-xs font-medium uppercase tracking-wide text-muted">{label}</span>
      <strong className="mt-1 block text-xl font-semibold tabular-nums">{value}</strong>
      {detail && <span className={cn("text-xs", tone === "danger" ? "text-danger" : tone === "warn" ? "text-warn" : "text-muted")}>{detail}</span>}
    </div>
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

  if (cashQ.error) return <p className="text-sm text-danger">{errMsg(cashQ.error)}</p>;
  if (cashQ.isLoading && !data) return <p className="text-sm text-muted">Loading…</p>;
  if (!data) return null;

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <KpiBox label="Cash in the books today" value={`GHS ${amount(data.opening)}`} detail={`As of ${day(data.today)}`} />
        <KpiBox
          label="Lowest cash in 13 weeks"
          value={`GHS ${amount(data.scenario ? data.scenario.lowest.amount : data.lowest.amount)}`}
          detail={`Week of ${day(data.scenario ? data.scenario.lowest.week : data.lowest.week)}${data.scenario ? " (what-if)" : " (if approvals paid)"}`}
          tone={Number(data.scenario ? data.scenario.lowest.amount : data.lowest.amount) < 0 ? "danger" : undefined}
        />
        <KpiBox
          label="Overdue receivables included"
          value={`GHS ${amount(data.overdueIncluded)}`}
          detail="Counted in week 1"
          tone={Number(data.overdueIncluded) > 0 ? "warn" : undefined}
        />
      </div>

      {/* Cash today by company/account */}
      <Card>
        <CardHeader>
          <h2 className="font-semibold">Cash today</h2>
        </CardHeader>
        <CardBody>
          <div className="space-y-4">
            {data.position.map((p) => (
              <div key={p.companyId}>
                <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
                  <strong className="text-sm">{p.company}</strong>
                  <span className="text-xs text-muted">
                    Statements: <strong className="tabular-nums text-text">GHS {amount(p.statements)}</strong> · Books:{" "}
                    <strong className="tabular-nums text-text">GHS {amount(p.book)}</strong>
                  </span>
                </div>
                {p.accounts.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border text-left text-xs text-muted">
                          <th className="py-1.5 pr-3 font-medium">Account</th>
                          <th className="py-1.5 pr-3 font-medium">Kind</th>
                          <th className="py-1.5 pr-3 font-medium">Last statement line</th>
                          <th className="py-1.5 text-right font-medium">Per statements</th>
                        </tr>
                      </thead>
                      <tbody>
                        {p.accounts.map((a) => (
                          <tr key={a.name} className="border-b border-border last:border-0">
                            <td className="py-1.5 pr-3">{a.name}</td>
                            <td className="py-1.5 pr-3 text-xs text-muted">{a.kind}</td>
                            <td className="py-1.5 pr-3 text-xs text-muted">{a.lastOn ? day(a.lastOn) : "—"}</td>
                            <td className="py-1.5 text-right tabular-nums">{amount(a.balance)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-xs text-muted">No active bank accounts recorded.</p>
                )}
              </div>
            ))}
          </div>
        </CardBody>
      </Card>

      {/* 13-week forecast */}
      <Card>
        <CardHeader className="flex-wrap gap-2">
          <h2 className="font-semibold">13-week cash forecast</h2>
          {data.scenario && <Badge tone="warn">Showing what-if scenario</Badge>}
        </CardHeader>
        <CardBody>
          <p className="mb-3 text-xs text-muted">{data.assumptions}</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted">
                  <th className="py-2 pr-3 font-medium">Week of</th>
                  <th className="py-2 pr-3 text-right font-medium">Clients pay</th>
                  <th className="py-2 pr-3 text-right font-medium">Authorised</th>
                  <th className="py-2 pr-3 text-right font-medium">Taxes due</th>
                  <th className="py-2 pr-3 text-right font-medium">In approval</th>
                  <th className="py-2 pr-3 text-right font-medium">Week end</th>
                  <th className="py-2 pr-3 text-right font-medium">If approvals paid</th>
                  {scenarioWeeks && <th className="py-2 text-right font-medium text-accent">What-if</th>}
                </tr>
              </thead>
              <tbody>
                {data.weeks.map((w, i) => {
                  const sw = scenarioWeeks?.[i];
                  return (
                    <tr key={w.start} className="border-b border-border last:border-0">
                      <td className="whitespace-nowrap py-2 pr-3">{day(w.start)}</td>
                      <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{amount(w.inflow)}</td>
                      <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{amount(w.outflow)}</td>
                      <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{amount(w.tax)}</td>
                      <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums text-muted">{amount(w.pipeline)}</td>
                      <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{amount(w.closing)}</td>
                      <td className={cn("whitespace-nowrap py-2 pr-3 text-right tabular-nums font-medium", Number(w.closingIfApproved) < 0 && "text-danger")}>
                        {amount(w.closingIfApproved)}
                      </td>
                      {sw && (
                        <td className={cn("whitespace-nowrap py-2 text-right tabular-nums font-semibold", Number(sw.closingIfApproved) < 0 ? "text-danger" : "text-accent")}>
                          {amount(sw.closingIfApproved)}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardBody>
      </Card>

      {/* What-if builder & saved scenarios */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex-wrap gap-2">
            <h2 className="font-semibold">What-if scenario</h2>
            <div className="flex flex-wrap gap-1.5">
              <Button variant="secondary" size="sm" onClick={() => addItem("late")}>
                + Late payment
              </Button>
              <Button variant="secondary" size="sm" onClick={() => addItem("spend")}>
                + Extra spending
              </Button>
              <Button variant="secondary" size="sm" onClick={() => addItem("income")}>
                + Extra income
              </Button>
            </div>
          </CardHeader>
          <CardBody className="space-y-3">
            {items.length === 0 ? (
              <p className="text-sm text-muted">Add a change above to test how late client payments, extra spending or extra income affect the next 13 weeks.</p>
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
                          className="h-9 w-full sm:w-48"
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
                          className="h-9 w-24"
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
                          className="h-9 w-full sm:w-40"
                        />
                        <Input
                          value={String(it.amount ?? "")}
                          onChange={(e) => updateItem(idx, { amount: e.target.value })}
                          placeholder="Amount (GHS)"
                          inputMode="decimal"
                          className="h-9 w-32"
                        />
                        <Input
                          type="date"
                          value={it.start || todayIso()}
                          onChange={(e) => updateItem(idx, { start: e.target.value })}
                          className="h-9 w-36"
                        />
                        <Select
                          value={it.repeat || "once"}
                          onChange={(e) => updateItem(idx, { repeat: e.target.value as WhatIfItem["repeat"] })}
                          className="h-9 w-full sm:w-28"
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
                <div className="cx-actions flex flex-wrap items-center gap-2 pt-2">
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
                    className="h-8 w-48"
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
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="font-semibold">Saved scenarios</h2>
          </CardHeader>
          <CardBody>
            {scenariosQ.data?.scenarios.length ? (
              <ul className="divide-y divide-border">
                {scenariosQ.data.scenarios.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                    <button type="button" onClick={() => loadScenario(s)} className="text-left text-sm font-medium text-accent hover:underline">
                      {s.name}
                      <span className="block text-xs font-normal text-muted">
                        {s.items.length} change{s.items.length === 1 ? "" : "s"}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${s.name}`}
                      onClick={() => deleteScenarioMut.mutate(s.id)}
                      className="rounded p-1 text-muted hover:bg-surface-2 hover:text-danger"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">No saved scenarios yet.</p>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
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

  if (query.error) return <p className="text-sm text-danger">{errMsg(query.error)}</p>;
  if (query.isLoading && !query.data) return <p className="text-sm text-muted">Loading…</p>;
  const d = query.data;
  if (!d) return null;

  return (
    <Card>
      <CardHeader>
        <div>
          <h2 className="font-semibold">Scheduled email reports · {d.company}</h2>
          <p className="mt-0.5 text-xs text-muted">Delivered to your email as a summary and PDF attachment.</p>
        </div>
      </CardHeader>
      <CardBody className="space-y-4">
        {!d.allowed && (
          <p className="text-sm text-warn">Turning on email reports requires the finance role on {d.company}.</p>
        )}
        <ul className="divide-y divide-border">
          {d.reports.map((r) => (
            <li key={r.report} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
              <div>
                <p className="text-sm font-medium">{r.label}</p>
                <p className="text-xs text-muted">
                  Sent {r.when}
                  {r.lastSentAt ? ` · Last sent ${r.lastSentAt.slice(0, 10)}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {d.allowed && (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={sendMut.isPending}
                    onClick={() => sendMut.mutate(r.report)}
                  >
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
          <div className="border-t border-border pt-3">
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
      </CardBody>
    </Card>
  );
}

// ---- Dialogs ----

function NewJournalDialog({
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
  const options = accounts.filter((a) => a.code !== "2900");
  const defaultCode = options[0]?.code || "1090";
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

  const mut = useMutation({
    mutationFn: () => api("POST /api/books/journals", { body: { date, memo, lines }, unit: unitId }),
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

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setErr("");
    mut.mutate();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="New journal"
      description="For what the register cannot post itself: depreciation, accruals, paying withholding to the GRA, or classifying a bank line. Debits must equal credits."
    >
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Date" htmlFor="jnl-date">
            <Input id="jnl-date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="What it is for" htmlFor="jnl-memo">
            <Input id="jnl-memo" required maxLength={200} placeholder="Depreciation for November" value={memo} onChange={(e) => setMemo(e.target.value)} />
          </Field>
        </div>

        <div className="space-y-2">
          <div className="hidden gap-2 text-xs font-medium text-muted sm:grid sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_auto]">
            <span>Account</span>
            <span>Debit</span>
            <span>Credit</span>
            <span>Note</span>
            <span />
          </div>
          {lines.map((l, idx) => (
            <div key={idx} className="grid grid-cols-2 gap-2 rounded-md border border-border p-2.5 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_auto] sm:items-center sm:border-0 sm:p-0">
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
          <Button variant="secondary" size="sm" onClick={() => setLines((prev) => [...prev, { code: defaultCode, debit: "", credit: "", note: "" }])}>
            Add a line
          </Button>
        </div>

        <p className={cn("text-xs tabular-nums", Math.abs(diff) > 0.004 ? "text-warn" : "text-muted")}>
          Debits {amount(dr)} · Credits {amount(cr)}
          {Math.abs(diff) > 0.004 ? ` · difference ${amount(diff)}` : " · balanced"}
        </p>

        {err && <p className="text-sm text-danger">{err}</p>}

        <div className="cx-actions flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={mut.isPending}>
            {mut.isPending ? "Posting…" : "Post journal"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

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
      title={journal ? `Reverse ${journal.number}?` : "Reverse journal"}
      description="A reversing journal is posted with every line swapped. The original stays in the books."
    >
      <form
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
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={mut.isPending}>
            {mut.isPending ? "Reversing…" : "Reverse"}
          </Button>
        </div>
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
      title="Add a fixed asset"
      description="Adding it moves its cost into Property, plant and equipment with a journal. Depreciation starts the month after it was acquired."
    >
      <form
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
        <div className="cx-actions flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={mut.isPending}>
            {mut.isPending ? "Adding…" : "Add asset"}
          </Button>
        </div>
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
      title="Charge depreciation"
      description="One journal for the month: Dr Depreciation, Cr Accumulated depreciation. A month is never charged twice."
    >
      <form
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
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={mut.isPending}>
            {mut.isPending ? "Charging…" : "Charge"}
          </Button>
        </div>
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
      title={asset ? `Dispose of ${asset.name}` : "Dispose of asset"}
      description={asset ? `Its book value is GHS ${amount(asset.bookValue)}. Proceeds above that are a gain; below it, a loss.` : undefined}
    >
      <form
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
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={mut.isPending}>
            {mut.isPending ? "Disposing…" : "Dispose"}
          </Button>
        </div>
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
      title="New accrual or prepayment"
      description="An accrual is a cost of this month with no bill yet. A prepayment is a payment made in advance for several months; record it after the payment itself."
    >
      <form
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
        <div className="cx-actions flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={mut.isPending}>
            {mut.isPending ? "Posting…" : "Post it"}
          </Button>
        </div>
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
      title={adjustment ? `Stop "${adjustment.memo}"?` : "Stop prepayment"}
      description={
        adjustment
          ? `What is left (${amount(adjustment.remaining)}) is released to ${adjustment.accountName} today, and nothing more after. Use this when the contract ends early.`
          : undefined
      }
    >
      <div className="space-y-4">
        {err && <p className="text-sm text-danger">{err}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={mut.isPending} onClick={() => mut.mutate()}>
            {mut.isPending ? "Stopping…" : "Stop and release the rest"}
          </Button>
        </div>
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
    >
      <form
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
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={mut.isPending}>
            {mut.isPending ? "Saving…" : isClose ? "Close month" : "Reopen"}
          </Button>
        </div>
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
      title="Export to accounting software"
      description="Every entry in the dates chosen, as journals in that system's import format. Set up the same account codes there first (export the chart of accounts)."
    >
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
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
        <div className="cx-actions flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Exporting…" : "Export"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

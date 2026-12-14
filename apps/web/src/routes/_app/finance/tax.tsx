import type { VatReturn, WhtReturn } from "@finance-desk/contracts";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Download, ExternalLink, Landmark, Printer } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import {
  EmptyState,
  FilterBar,
  FlatSection,
  InspectorRail,
  InspectorRow,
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
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { exportCsv, type Cell } from "@/lib/export";
import { cedis } from "@/lib/hr";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/finance/tax")({ component: TaxPage });

const RANK: Record<string, number> = { viewer: 1, staff: 2, approver: 3, finance: 4, admin: 5 };

function previousMonth(): string {
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`;
}

function accraToday(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
}

const fmt = (v: string | number | undefined) =>
  Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const niceDate = (iso: string) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "";
const monthName = (m: string) =>
  m ? new Date(`${m}-01T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" }) : "";

type VatSaleRow = VatReturn["sales"][number];
type VatCreditRow = VatReturn["credits"][number];
type VatPurchaseRow = VatReturn["purchases"][number];
type WhtRateRow = WhtReturn["byRate"][number];
type WhtScheduleRow = WhtReturn["schedule"][number];

/** VAT return worksheet, year-to-date VAT position, and WHT return by month for the unit's legal company. */
function TaxPage() {
  const unit = useCurrentUnit();
  const qc = useQueryClient();
  const rank = RANK[unit?.role ?? ""] ?? 0;
  const isFinance = rank >= 4;

  const [vatMonth, setVatMonth] = useState(previousMonth);
  const [whtMonth, setWhtMonth] = useState(previousMonth);
  const [vatPayOpen, setVatPayOpen] = useState(false);
  const [whtPayOpen, setWhtPayOpen] = useState(false);

  const vatQuery = useQuery({
    queryKey: ["tax-vat-return", unit?.id, vatMonth],
    queryFn: () => api("GET /api/tax/vat-return", { query: { month: vatMonth }, unit: unit!.id }),
    enabled: Boolean(unit && isFinance),
  });

  const vatPosQuery = useQuery({
    queryKey: ["tax-vat-position", unit?.id],
    queryFn: () => api("GET /api/vat", { unit: unit!.id }),
    enabled: Boolean(unit && isFinance),
  });

  const whtQuery = useQuery({
    queryKey: ["tax-wht-return", unit?.id, whtMonth],
    queryFn: () => api("GET /api/tax/wht-return", { query: { month: whtMonth }, unit: unit!.id }),
    enabled: Boolean(unit && isFinance),
  });

  const vatSalesCols = useMemo<DataGridColumn<VatSaleRow>[]>(
    () => [
      { key: "issuedOn", header: "Issued", minWidth: 96, sortable: true, render: (s) => <span className="whitespace-nowrap">{s.issuedOn}</span> },
      { key: "number", header: "Invoice", minWidth: 110, sortable: true, render: (s) => <span className="whitespace-nowrap font-medium">{s.number}</span> },
      { key: "client", header: "Client", minWidth: 140, sortable: true, render: (s) => <span>{s.client}</span> },
      {
        key: "clientTin",
        header: "Client TIN",
        minWidth: 100,
        render: (s) => (
          <span className={cn("whitespace-nowrap", !s.clientTin && s.vatCharged && "text-warn")}>
            {s.clientTin || (s.vatCharged ? "Missing" : "—")}
          </span>
        ),
      },
      { key: "taxable", header: "Taxable", align: "right", minWidth: 95, sortable: true, sortValue: (s) => Number(s.taxable), render: (s) => fmt(s.taxable) },
      { key: "nhil", header: "NHIL", align: "right", minWidth: 80, sortable: true, sortValue: (s) => Number(s.nhil), render: (s) => fmt(s.nhil) },
      { key: "getfund", header: "GETFund", align: "right", minWidth: 85, sortable: true, sortValue: (s) => Number(s.getfund), render: (s) => fmt(s.getfund) },
      { key: "vat", header: "VAT", align: "right", minWidth: 85, sortable: true, sortValue: (s) => Number(s.vat), render: (s) => fmt(s.vat) },
    ],
    [],
  );

  const vatCreditsCols = useMemo<DataGridColumn<VatCreditRow>[]>(
    () => [
      { key: "issuedOn", header: "Date", minWidth: 96, render: (c) => <span className="whitespace-nowrap">{c.issuedOn}</span> },
      { key: "number", header: "Credit note", minWidth: 110, render: (c) => <span className="whitespace-nowrap font-medium">{c.number}</span> },
      { key: "invoiceNumber", header: "On invoice", minWidth: 100, render: (c) => <span className="whitespace-nowrap">{c.invoiceNumber}</span> },
      { key: "client", header: "Client", minWidth: 130, render: (c) => <span>{c.client}</span> },
      { key: "taxable", header: "Taxable", align: "right", minWidth: 90, render: (c) => fmt(c.taxable) },
      { key: "nhil", header: "NHIL", align: "right", minWidth: 80, render: (c) => fmt(c.nhil) },
      { key: "getfund", header: "GETFund", align: "right", minWidth: 85, render: (c) => fmt(c.getfund) },
      { key: "vat", header: "VAT", align: "right", minWidth: 85, render: (c) => fmt(c.vat) },
    ],
    [],
  );

  const vatPurchasesCols = useMemo<DataGridColumn<VatPurchaseRow>[]>(
    () => [
      { key: "paidOn", header: "Paid", minWidth: 96, sortable: true, render: (p) => <span className="whitespace-nowrap">{p.paidOn}</span> },
      { key: "number", header: "Request", minWidth: 110, sortable: true, render: (p) => <span className="whitespace-nowrap font-medium">{p.number}</span> },
      { key: "supplier", header: "Supplier", minWidth: 160, sortable: true, render: (p) => <span>{p.supplier}</span> },
      {
        key: "supplierTin",
        header: "Supplier TIN",
        minWidth: 110,
        render: (p) => <span className={cn("whitespace-nowrap", !p.supplierTin && "text-warn")}>{p.supplierTin || "Missing"}</span>,
      },
      { key: "gross", header: "Amount paid", align: "right", minWidth: 110, sortable: true, sortValue: (p) => Number(p.gross), render: (p) => fmt(p.gross) },
      { key: "inputVat", header: "Input VAT", align: "right", minWidth: 105, sortable: true, sortValue: (p) => Number(p.inputVat), render: (p) => fmt(p.inputVat) },
    ],
    [],
  );

  const whtRateCols = useMemo<DataGridColumn<WhtRateRow>[]>(
    () => [
      { key: "label", header: "Type", minWidth: 180, sortable: true, render: (r) => <span className="font-medium">{r.label}</span> },
      { key: "payments", header: "Payments", align: "right", minWidth: 90, sortable: true, sortValue: (r) => r.payments, render: (r) => r.payments },
      { key: "gross", header: "Gross paid", align: "right", minWidth: 110, sortable: true, sortValue: (r) => Number(r.gross), render: (r) => fmt(r.gross) },
      { key: "withheld", header: "Withheld", align: "right", minWidth: 110, sortable: true, sortValue: (r) => Number(r.withheld), render: (r) => fmt(r.withheld) },
    ],
    [],
  );

  const whtScheduleCols = useMemo<DataGridColumn<WhtScheduleRow>[]>(
    () => [
      { key: "paidOn", header: "Paid", minWidth: 96, sortable: true, render: (s) => <span className="whitespace-nowrap">{s.paidOn}</span> },
      { key: "certificateNumber", header: "Certificate", minWidth: 115, sortable: true, render: (s) => <span className="whitespace-nowrap font-medium">{s.certificateNumber}</span> },
      { key: "supplier", header: "Supplier", minWidth: 140, sortable: true, render: (s) => <span>{s.supplier}</span> },
      {
        key: "supplierTin",
        header: "TIN",
        minWidth: 100,
        render: (s) => <span className={cn("whitespace-nowrap", !s.supplierTin && "text-warn")}>{s.supplierTin || "Missing"}</span>,
      },
      { key: "gross", header: "Gross", align: "right", minWidth: 95, sortable: true, sortValue: (s) => Number(s.gross), render: (s) => fmt(s.gross) },
      { key: "rate", header: "Rate", align: "right", minWidth: 70, sortable: true, sortValue: (s) => Number(s.rate), render: (s) => `${Number(s.rate)}%` },
      { key: "withheld", header: "Withheld", align: "right", minWidth: 95, sortable: true, sortValue: (s) => Number(s.withheld), render: (s) => fmt(s.withheld) },
    ],
    [],
  );

  if (unit && !isFinance) {
    return (
      <PageShell>
        <PageHeader icon={<Landmark />} title="Tax returns" />
        <PageBody maxWidth="3xl" className="py-12">
          <EmptyState icon={<Landmark />} title="Finance access required" description="This needs the finance role on this unit." />
        </PageBody>
      </PageShell>
    );
  }

  const vat = vatQuery.data;
  const vatPos = vatPosQuery.data;
  const wht = whtQuery.data;
  const canRecordVat = Boolean(vatPos?.enabled);

  const exportChoices: [string, string, string[], Cell[][]][] = [];
  if (wht) {
    exportChoices.push([
      "WHT return: schedule of payees",
      `WHT-schedule-${wht.month}`,
      ["Date paid", "Certificate", "Request", "Unit", "Supplier", "Supplier TIN", "Gross (GHS)", "Rate (%)", "Withheld (GHS)"],
      wht.schedule.map((s) => [s.paidOn, s.certificateNumber, s.number, s.unitName, s.supplier, s.supplierTin, Number(s.gross), Number(s.rate), Number(s.withheld)]),
    ]);
  }
  if (vat) {
    exportChoices.push(
      [
        "VAT worksheet: sales",
        `VAT-sales-${vat.month}`,
        ["Issued", "Invoice", "Unit", "Client", "Client TIN", "Taxable (GHS)", "NHIL (GHS)", "GETFund (GHS)", "VAT (GHS)", "Total (GHS)"],
        vat.sales.map((s) => [s.issuedOn, s.number, s.unitName, s.client, s.clientTin, Number(s.taxable), Number(s.nhil), Number(s.getfund), Number(s.vat), Number(s.gross)]),
      ],
      [
        "VAT worksheet: input VAT",
        `VAT-input-${vat.month}`,
        ["Paid", "Request", "Supplier", "Supplier TIN", "Amount paid (GHS)", "Input VAT (GHS)"],
        vat.purchases.map((p) => [p.paidOn, p.number, p.supplier, p.supplierTin, Number(p.gross), Number(p.inputVat)]),
      ],
    );
  }

  const runExport = async (name: string, headers: string[], rows: Cell[][]) => {
    try {
      toast(await exportCsv(name, headers, rows, { unit }));
    } catch (e) {
      toast((e as Error).message, "warn");
    }
  };

  const vatPayable = vat ? Number(vat.summary.payable) : 0;
  const vatMonthPaid = vat ? vat.remitted.reduce((s, r) => s + Number(r.amount), 0) : 0;
  const whtLeft = wht ? Number(wht.totals.left) : 0;
  const vatPayments = vatPos?.payments ?? [];

  return (
    <PageShell>
      <PageHeader
        icon={<Landmark />}
        title="Tax returns"
        badge={vat?.company ? <Badge tone="neutral">{vat.company}</Badge> : undefined}
        subtitle="Monthly VAT, NHIL, GETFund and withholding tax worksheets prepared for the GRA portal."
        actions={
          <>
            {exportChoices.length > 0 && (
              <Menu.Root>
                <Menu.Trigger className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium hover:bg-surface-2">
                  <Download className="h-3.5 w-3.5" aria-hidden /> Export CSV
                </Menu.Trigger>
                <Menu.Portal>
                  <Menu.Content align="end" sideOffset={6} className="z-50 min-w-56 rounded-lg border border-border bg-surface p-1 shadow-lg">
                    {exportChoices.map(([label, name, headers, rows]) => (
                      <Menu.Item
                        key={label}
                        onSelect={() => void runExport(name, headers, rows)}
                        className="cursor-pointer rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-surface-2"
                      >
                        {label}
                      </Menu.Item>
                    ))}
                  </Menu.Content>
                </Menu.Portal>
              </Menu.Root>
            )}
            <Button variant="secondary" size="sm" onClick={() => window.print()}>
              <Printer className="h-3.5 w-3.5" aria-hidden /> Print / PDF
            </Button>
          </>
        }
      />

      <PageBody flush>
        {/* Top flush VAT/NHIL/GETFund/WHT StatStrip */}
        <StatStrip aria-label="Tax summary" cols={4}>
          <MetricTile
            label="Output tax"
            value={vat ? cedis(vat.summary.output) : "—"}
            hint={vat ? `VAT ${fmt(vat.summary.vat)} · NHIL ${fmt(vat.summary.nhil)} · GETFund ${fmt(vat.summary.getfund)}` : "Loading VAT return…"}
            tone="accent"
          />
          <MetricTile
            label="Input VAT"
            value={vat ? cedis(vat.summary.input) : "—"}
            hint={vat ? `${vat.purchases.length} supplier payment${vat.purchases.length === 1 ? "" : "s"}` : "Supplier input tax"}
          />
          <MetricTile
            label={vatPayable >= 0 ? "VAT to pay GRA" : "VAT credit"}
            value={vat ? cedis(Math.abs(vatPayable)) : "—"}
            hint={vat ? `Due ${niceDate(vat.dueOn)} · Paid ${cedis(vatMonthPaid)}` : "Monthly net payable"}
            tone={vat ? (vatPayable > 0 ? "warn" : "ok") : "default"}
          />
          <MetricTile
            label="WHT withheld"
            value={wht ? cedis(wht.totals.withheld) : "—"}
            hint={
              wht
                ? whtLeft > 0
                  ? `${cedis(whtLeft)} left · Due ${niceDate(wht.dueOn)}`
                  : `Settled · ${wht.schedule.length} payee${wht.schedule.length === 1 ? "" : "s"}`
                : "Monthly withholding"
            }
            tone={wht ? (wht.overdue ? "danger" : whtLeft > 0 ? "warn" : "ok") : "default"}
          />
        </StatStrip>

        {/* Flush FilterBar for months & payment recording */}
        <FilterBar
          actions={
            <>
              {canRecordVat && vat && (
                <Button variant="secondary" size="sm" onClick={() => setVatPayOpen(true)}>
                  Record VAT payment
                </Button>
              )}
              {wht && whtLeft > 0 && (
                <Button size="sm" onClick={() => setWhtPayOpen(true)}>
                  Record WHT payment
                </Button>
              )}
            </>
          }
        >
          <div className="flex items-center gap-2">
            <label htmlFor="vat-month" className="text-xs font-medium text-muted">
              VAT month
            </label>
            <Input
              id="vat-month"
              type="month"
              value={vatMonth}
              onChange={(e) => setVatMonth(e.target.value)}
              className="h-8 w-36 text-xs"
            />
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="wht-month" className="text-xs font-medium text-muted">
              WHT month
            </label>
            <Input
              id="wht-month"
              type="month"
              value={whtMonth}
              onChange={(e) => setWhtMonth(e.target.value)}
              className="h-8 w-36 text-xs"
            />
          </div>
        </FilterBar>

        <SplitCanvas
          rail={
            <InspectorRail className="lg:w-[300px]">
              <InspectorSection
                title="GRA filing deadlines"
                action={
                  vatPos?.portal ? (
                    <a
                      href={vatPos.portal}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
                    >
                      Portal <ExternalLink className="h-3 w-3" aria-hidden />
                    </a>
                  ) : undefined
                }
              >
                <InspectorRow label="VAT period" value={vat ? monthName(vat.month) : monthName(vatMonth)} />
                <InspectorRow label="VAT due by" value={vat ? niceDate(vat.dueOn) : "—"} />
                <InspectorRow label="WHT period" value={wht ? monthName(wht.month) : monthName(whtMonth)} />
                <InspectorRow
                  label="WHT due by"
                  value={
                    wht ? (
                      <span className={cn(wht.overdue && "text-danger")}>{niceDate(wht.dueOn)}</span>
                    ) : (
                      "—"
                    )
                  }
                />
                {vat && vat.missingTin > 0 && (
                  <p className="mt-2 text-xs text-warn">
                    {vat.missingTin} VAT line{vat.missingTin === 1 ? " has" : "s have"} no TIN; add before filing.
                  </p>
                )}
                {wht && wht.missingTin > 0 && (
                  <p className="mt-1.5 text-xs text-warn">
                    {wht.missingTin} WHT payee{wht.missingTin === 1 ? " has" : "s have"} no TIN; update on Suppliers.
                  </p>
                )}
                {wht?.overdue && (
                  <p className="mt-1.5 text-xs font-medium text-danger">WHT return for {monthName(wht.month)} is overdue.</p>
                )}
              </InspectorSection>

              {vatPos?.enabled && (
                <InspectorSection
                  title={`VAT position (${vatPos.year})`}
                  action={
                    <Button variant="ghost" size="sm" onClick={() => setVatPayOpen(true)}>
                      Record
                    </Button>
                  }
                >
                  <InspectorRow label="Collected YTD" value={cedis(vatPos.collected ?? 0)} />
                  <InspectorRow label="Remitted to GRA" value={cedis(vatPos.remitted ?? 0)} />
                  <InspectorRow
                    label="Balance"
                    value={
                      <span className={cn(Number(vatPos.balance ?? 0) > 0 && "text-warn")}>
                        {cedis(vatPos.balance ?? 0)}
                      </span>
                    }
                  />
                </InspectorSection>
              )}

              <InspectorSection title="GRA payment history">
                {vatPayments.length === 0 && (wht?.remittances.length ?? 0) === 0 ? (
                  <p className="text-xs text-muted">No GRA remittances recorded yet.</p>
                ) : (
                  <div className="divide-y divide-border/70">
                    {vatPayments.map((p) => (
                      <div key={`vat-${p.id}`} className="flex items-start justify-between gap-2 py-2 first:pt-0 last:pb-0">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <Badge tone="neutral">VAT</Badge>
                            <span className="truncate text-xs font-medium text-text">{p.reference}</span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted">
                            {p.paid_on} · {p.recorded_by}
                          </div>
                        </div>
                        <span className="shrink-0 text-xs font-medium tabular-nums text-text">{cedis(p.amount)}</span>
                      </div>
                    ))}
                    {(wht?.remittances ?? []).map((r, i) => (
                      <div key={`wht-${r.reference}-${i}`} className="flex items-start justify-between gap-2 py-2 first:pt-0 last:pb-0">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <Badge tone="ok">WHT</Badge>
                            <span className="truncate text-xs font-medium text-text">{r.reference}</span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted">{monthName(wht!.month)}</div>
                        </div>
                        <span className="shrink-0 text-xs font-medium tabular-nums text-text">{cedis(r.amount)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </InspectorSection>
            </InspectorRail>
          }
        >
          {/* Left Primary Canvas — Tax Schedules */}
          {vatQuery.error && (
            <div className="border-b border-border bg-danger/5 px-5 py-2.5 text-sm text-danger md:px-6">
              {(vatQuery.error as Error).message}
            </div>
          )}

          <FlatSection
            title="Output tax — invoices issued"
            badge={vat ? <Badge tone="neutral">{monthName(vat.month)}</Badge> : undefined}
          >
            {vatQuery.isLoading ? (
              <div className="px-5 py-6 text-sm text-muted md:px-6">Loading VAT worksheet…</div>
            ) : vat ? (
              <>
                <DataGrid
                  id="finance-tax-vat-sales"
                  flush
                  columns={vatSalesCols}
                  rows={vat.sales}
                  rowKey={(s) => s.id}
                  toolbarLeft={
                    <span className="text-xs text-muted">
                      {vatLead(vat)}
                    </span>
                  }
                  empty={<p className="text-center text-sm text-muted">No invoices were issued this month.</p>}
                />
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-2/40 px-5 py-2 text-xs font-medium md:px-6">
                  <span>{vat.credits.length > 0 ? "Net of credit notes" : "Total output tax"}</span>
                  <div className="flex flex-wrap items-center gap-4 tabular-nums">
                    <span>Taxable {fmt(vat.summary.standardSales)}</span>
                    <span>NHIL {fmt(vat.summary.nhil)}</span>
                    <span>GETFund {fmt(vat.summary.getfund)}</span>
                    <span className="font-semibold text-text">VAT {fmt(vat.summary.vat)}</span>
                  </div>
                </div>
              </>
            ) : null}
          </FlatSection>

          {vat && vat.credits.length > 0 && (
            <FlatSection title="Less: credit notes dated this month" badge={<Badge tone="neutral">{vat.credits.length}</Badge>}>
              <DataGrid
                id="finance-tax-vat-credits"
                flush
                columns={vatCreditsCols}
                rows={vat.credits}
                rowKey={(c) => c.id}
              />
            </FlatSection>
          )}

          <FlatSection
            title="Input VAT — supplier payments"
            badge={vat ? <Badge tone="neutral">{vat.purchases.length}</Badge> : undefined}
          >
            {vat ? (
              <>
                <DataGrid
                  id="finance-tax-vat-input"
                  flush
                  columns={vatPurchasesCols}
                  rows={vat.purchases}
                  rowKey={(p) => p.id}
                  empty={
                    <p className="text-center text-sm text-muted">
                      No input VAT was recorded on payments this month. Finance enters it when paying a VAT-registered supplier.
                    </p>
                  }
                />
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-2/40 px-5 py-2 text-xs font-medium md:px-6">
                  <span>Total input VAT</span>
                  <span className="font-semibold tabular-nums text-text">GHS {fmt(vat.summary.input)}</span>
                </div>
                <p className="px-5 py-2.5 text-xs text-muted md:px-6">
                  Prepared from Centra&apos;s register: invoices by the date they were issued, input VAT as finance recorded it when paying suppliers. Keep suppliers&apos; VAT invoices with this worksheet.
                </p>
              </>
            ) : null}
          </FlatSection>

          {whtQuery.error && (
            <div className="border-b border-border bg-danger/5 px-5 py-2.5 text-sm text-danger md:px-6">
              {(whtQuery.error as Error).message}
            </div>
          )}

          <FlatSection
            title="Withholding tax — by rate"
            badge={wht ? <Badge tone={wht.overdue ? "danger" : "neutral"}>{monthName(wht.month)}</Badge> : undefined}
          >
            {whtQuery.isLoading ? (
              <div className="px-5 py-6 text-sm text-muted md:px-6">Loading withholding tax return…</div>
            ) : wht ? (
              <>
                <DataGrid
                  id="finance-tax-wht-rates"
                  flush
                  columns={whtRateCols}
                  rows={wht.byRate}
                  rowKey={(r) => String(r.rate)}
                  empty={<p className="text-center text-sm text-muted">Nothing was withheld this month.</p>}
                />
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-2/40 px-5 py-2 text-xs font-medium md:px-6">
                  <span>Total ({wht.schedule.length} payment{wht.schedule.length === 1 ? "" : "s"})</span>
                  <div className="flex items-center gap-4 tabular-nums">
                    <span>Gross {fmt(wht.totals.gross)}</span>
                    <span className="font-semibold text-text">Withheld {fmt(wht.totals.withheld)}</span>
                  </div>
                </div>
              </>
            ) : null}
          </FlatSection>

          <FlatSection
            title="Withholding tax — schedule of payees"
            badge={wht ? <Badge tone="neutral">{wht.schedule.length}</Badge> : undefined}
          >
            {wht ? (
              <DataGrid
                id="finance-tax-wht-schedule"
                flush
                columns={whtScheduleCols}
                rows={wht.schedule}
                rowKey={(s) => s.expenseId}
                empty={<p className="text-center text-sm text-muted">No payees with withholding this month.</p>}
              />
            ) : null}
          </FlatSection>
        </SplitCanvas>

        {vat && unit && (
          <RecordVatPaymentDialog
            open={vatPayOpen}
            onOpenChange={setVatPayOpen}
            month={vat.month}
            defaultAmount={Math.max(0, Number(vat.summary.payable)).toFixed(2)}
            unitId={unit.id}
            onSaved={() => {
              void qc.invalidateQueries({ queryKey: ["tax-vat-return"] });
              void qc.invalidateQueries({ queryKey: ["tax-vat-position"] });
              void qc.invalidateQueries({ queryKey: ["finance-home"] });
            }}
          />
        )}

        {wht && unit && (
          <RecordWhtPaymentDialog
            open={whtPayOpen}
            onOpenChange={setWhtPayOpen}
            month={wht.month}
            left={wht.totals.left}
            unitId={unit.id}
            onSaved={() => {
              void qc.invalidateQueries({ queryKey: ["tax-wht-return"] });
            }}
          />
        )}
      </PageBody>
    </PageShell>
  );
}

function vatLead(d: VatReturn): string {
  const missing = d.missingTin ? ` ${d.missingTin} line${d.missingTin === 1 ? " has" : "s have"} no TIN.` : "";
  const other = d.summary.otherSales !== "0.00" ? ` GHS ${fmt(d.summary.otherSales)} carried no VAT.` : "";
  return `${monthName(d.month)} · Due ${niceDate(d.dueOn)}.${missing}${other}`;
}

function RecordVatPaymentDialog({
  open,
  onOpenChange,
  month,
  defaultAmount,
  unitId,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  month: string;
  defaultAmount: string;
  unitId: string;
  onSaved: () => void;
}) {
  const [paidOn, setPaidOn] = useState(accraToday);
  const [amount, setAmount] = useState(defaultAmount);
  const [reference, setReference] = useState("");

  const mutation = useMutation({
    mutationFn: () =>
      api("POST /api/vat/payments", {
        body: { paidOn, amount: amount.replaceAll(",", "").trim(), reference: reference.trim() },
        unit: unitId,
      }),
    onSuccess: () => {
      toast("VAT payment recorded.");
      setReference("");
      onOpenChange(false);
      onSaved();
    },
    onError: (e) => toast((e as Error).message, "warn"),
  });

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setPaidOn(accraToday());
      setAmount(defaultAmount);
      setReference("");
    }
    onOpenChange(next);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!mutation.isPending) mutation.mutate();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
      size="sm"
      title={`Record VAT payment (${monthName(month)})`}
      description="After paying on the GRA portal, record it here so the worksheet shows it as paid."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="record-vat-pay-form" loading={mutation.isPending}>
            Record payment
          </Button>
        </>
      }
    >
      <form id="record-vat-pay-form" onSubmit={submit} className="grid gap-4">
        <Field label="Date paid" htmlFor="vat-paid-on">
          <Input id="vat-paid-on" type="date" required value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        </Field>
        <Field label="Amount (GHS)" htmlFor="vat-amount">
          <Input id="vat-amount" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Payment reference from the portal" htmlFor="vat-ref">
          <Input id="vat-ref" required maxLength={80} autoFocus value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
      </form>
    </Dialog>
  );
}

function RecordWhtPaymentDialog({
  open,
  onOpenChange,
  month,
  left,
  unitId,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  month: string;
  left: string;
  unitId: string;
  onSaved: () => void;
}) {
  const [paidOn, setPaidOn] = useState(accraToday);
  const [amount, setAmount] = useState(left);
  const [reference, setReference] = useState("");

  const mutation = useMutation({
    mutationFn: () =>
      api("POST /api/tax/wht-payments", {
        body: { month, paidOn, amount: amount.replaceAll(",", "").trim(), reference: reference.trim() },
        unit: unitId,
      }),
    onSuccess: () => {
      toast("Withholding payment recorded.");
      setReference("");
      onOpenChange(false);
      onSaved();
    },
    onError: (e) => toast((e as Error).message, "warn"),
  });

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setPaidOn(accraToday());
      setAmount(left);
      setReference("");
    }
    onOpenChange(next);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!mutation.isPending) mutation.mutate();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
      size="sm"
      title="Record withholding paid to GRA"
      description={`For ${monthName(month)}. GHS ${fmt(left)} is left to pay. Posted to the books as withholding paid out of cash.`}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="record-wht-pay-form" loading={mutation.isPending}>
            Record payment
          </Button>
        </>
      }
    >
      <form id="record-wht-pay-form" onSubmit={submit} className="grid gap-4">
        <Field label="Date paid" htmlFor="wht-paid-on">
          <Input id="wht-paid-on" type="date" required value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        </Field>
        <Field label="Amount (GHS)" htmlFor="wht-amount">
          <Input id="wht-amount" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="GRA payment reference" htmlFor="wht-ref">
          <Input id="wht-ref" required maxLength={80} autoFocus value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
      </form>
    </Dialog>
  );
}

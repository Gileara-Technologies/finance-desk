import type { VatPositionView, VatReturn, WhtReturn } from "@finance-desk/contracts";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Download, ExternalLink, Printer } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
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

const fmt = (v: string | number | undefined) => Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const niceDate = (iso: string) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "");
const monthName = (m: string) => (m ? new Date(`${m}-01T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" }) : "");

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

  if (unit && !isFinance) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
        <p className="text-xs font-medium uppercase tracking-wide text-muted">Tax</p>
        <h1 className="text-2xl font-semibold">Tax</h1>
        <p className="mt-2 text-sm text-muted">This needs the finance role on this unit.</p>
      </div>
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

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted">{vat ? `Tax · ${vat.company}` : "Tax"}</p>
          <h1 className="text-2xl font-semibold">Tax returns</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            The figures for the month&apos;s VAT return on the GRA portal: VAT, NHIL and GETFund on invoices issued that month, less input VAT recorded on supplier payments. Centra prepares the figures; filing happens on the portal.
          </p>
        </div>
        <div className="cx-actions cx-panel flex flex-wrap items-center gap-2 print:hidden">
          {exportChoices.length > 0 && (
            <Menu.Root>
              <Menu.Trigger className="inline-flex h-9 items-center gap-2 rounded-md border border-border-strong bg-surface px-3 text-sm hover:bg-surface-2">
                <Download className="h-4 w-4" aria-hidden /> Export CSV
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Content align="end" sideOffset={6} className="z-50 min-w-56 rounded-lg border border-border bg-surface p-1 shadow-lg">
                  {exportChoices.map(([label, name, headers, rows]) => (
                    <Menu.Item key={label} onSelect={() => void runExport(name, headers, rows)} className="cursor-pointer rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-surface-2">
                      {label}
                    </Menu.Item>
                  ))}
                </Menu.Content>
              </Menu.Portal>
            </Menu.Root>
          )}
          <Button variant="secondary" size="sm" onClick={() => window.print()}>
            <Printer className="h-4 w-4" aria-hidden /> Print / PDF
          </Button>
        </div>
      </div>

      {/* VAT return worksheet */}
      <Card className="mt-6">
        <CardHeader className="flex-wrap gap-3">
          <div className="min-w-0">
            <h2 className="font-semibold">VAT return worksheet</h2>
            {vat && <p className="mt-0.5 text-sm text-muted">{vatLead(vat)}</p>}
          </div>
          <div className="cx-actions flex flex-wrap items-center gap-2 print:hidden">
            <div className="cx-field cx-wide">
              <label htmlFor="vat-month">Month</label>
              <Input id="vat-month" type="month" value={vatMonth} onChange={(e) => setVatMonth(e.target.value)} className="h-9 w-40" />
            </div>
            {canRecordVat && vat && (
              <Button variant="secondary" size="sm" onClick={() => setVatPayOpen(true)}>
                Record payment to the GRA
              </Button>
            )}
          </div>
        </CardHeader>
        <CardBody className="grid gap-6">
          {vatQuery.error && <p className="text-sm text-danger">{(vatQuery.error as Error).message}</p>}
          {vatQuery.isLoading && <p className="text-sm text-muted">Loading…</p>}
          {vat && <VatReturnBody d={vat} />}
        </CardBody>
      </Card>

      {/* Year-to-date VAT position */}
      {vatPos?.enabled && (
        <VatPositionCard vatPos={vatPos} onRecord={() => setVatPayOpen(true)} />
      )}

      {/* Withholding tax return */}
      <Card className="mt-6">
        <CardHeader className="flex-wrap gap-3">
          <div className="min-w-0">
            <h2 className="font-semibold">Withholding tax return</h2>
            <p className={cn("mt-0.5 text-sm", wht?.overdue ? "text-danger" : "text-muted")}>
              {wht
                ? `${monthName(wht.month)}: file and pay by ${niceDate(wht.dueOn)}.${wht.overdue ? " This is now late." : ""}${wht.missingTin ? ` ${wht.missingTin} payee${wht.missingTin === 1 ? " has" : "s have"} no TIN; add them on Suppliers before filing.` : ""}`
                : "Tax withheld from supplier payments in the month, by rate, with the schedule of payees for the GRA portal. Due by the 15th of the next month."}
            </p>
          </div>
          <div className="cx-actions flex flex-wrap items-center gap-2 print:hidden">
            <div className="cx-field cx-wide">
              <label htmlFor="wht-month">Month</label>
              <Input id="wht-month" type="month" value={whtMonth} onChange={(e) => setWhtMonth(e.target.value)} className="h-9 w-40" />
            </div>
            {wht && Number(wht.totals.left) > 0 && (
              <Button variant="secondary" size="sm" onClick={() => setWhtPayOpen(true)}>
                Record payment to the GRA
              </Button>
            )}
          </div>
        </CardHeader>
        <CardBody className="grid gap-6">
          {whtQuery.error && <p className="text-sm text-danger">{(whtQuery.error as Error).message}</p>}
          {whtQuery.isLoading && <p className="text-sm text-muted">Loading…</p>}
          {wht && <WhtReturnBody d={wht} />}
        </CardBody>
      </Card>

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
    </div>
  );
}

function vatLead(d: VatReturn): string {
  const missing = d.missingTin ? ` ${d.missingTin} line${d.missingTin === 1 ? " has" : "s have"} no TIN; add them before filing.` : "";
  const other = d.summary.otherSales !== "0.00" ? ` GHS ${fmt(d.summary.otherSales)} of invoices carried no VAT.` : "";
  return `${monthName(d.month)}: file and pay by ${niceDate(d.dueOn)}.${missing}${other}`;
}

function Kpi({ label, value, detail, tone }: { label: string; value: string; detail: string; tone?: "warn" }) {
  return (
    <div className={cn("rounded-lg border bg-surface p-4", tone === "warn" ? "border-warn/60" : "border-border")}>
      <span className="text-xs font-medium uppercase tracking-wide text-muted">{label}</span>
      <strong className="mt-1 block text-xl font-semibold tabular-nums">{value}</strong>
      <span className={cn("text-xs", tone === "warn" ? "text-warn" : "text-muted")}>{detail}</span>
    </div>
  );
}

function VatReturnBody({ d }: { d: VatReturn }) {
  const paid = d.remitted.reduce((s, r) => s + Number(r.amount), 0);
  const payable = Number(d.summary.payable);

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Output tax" value={cedis(d.summary.output)} detail={`VAT ${fmt(d.summary.vat)} · NHIL ${fmt(d.summary.nhil)} · GETFund ${fmt(d.summary.getfund)}`} />
        <Kpi label="Input VAT" value={cedis(d.summary.input)} detail={`${d.purchases.length} supplier payment${d.purchases.length === 1 ? "" : "s"}`} />
        <Kpi label={payable >= 0 ? "To pay the GRA" : "Credit to carry forward"} value={cedis(Math.abs(payable))} detail={`Due ${niceDate(d.dueOn)}`} tone={payable > 0 ? "warn" : undefined} />
        <Kpi label="Paid for this month" value={cedis(paid)} detail={d.remitted.length ? d.remitted.map((r) => r.reference).join(", ") : "Nothing recorded yet"} />
      </div>

      <div>
        <h3 className="mb-2 text-sm font-semibold">Output tax: invoices issued</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted">
                <th className="py-2 pr-3 font-medium">Issued</th>
                <th className="py-2 pr-3 font-medium">Invoice</th>
                <th className="py-2 pr-3 font-medium">Client</th>
                <th className="py-2 pr-3 font-medium">Client TIN</th>
                <th className="py-2 pr-3 text-right font-medium">Taxable</th>
                <th className="py-2 pr-3 text-right font-medium">NHIL</th>
                <th className="py-2 pr-3 text-right font-medium">GETFund</th>
                <th className="py-2 text-right font-medium">VAT</th>
              </tr>
            </thead>
            <tbody>
              {d.sales.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-3 text-muted">
                    No invoices were issued this month.
                  </td>
                </tr>
              ) : (
                d.sales.map((s) => (
                  <tr key={s.id} className="border-b border-border last:border-0">
                    <td className="whitespace-nowrap py-2 pr-3">{s.issuedOn}</td>
                    <td className="whitespace-nowrap py-2 pr-3 font-medium">{s.number}</td>
                    <td className="py-2 pr-3">{s.client}</td>
                    <td className={cn("whitespace-nowrap py-2 pr-3", !s.clientTin && s.vatCharged && "text-warn")}>
                      {s.clientTin || (s.vatCharged ? "Missing" : "")}
                    </td>
                    <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{fmt(s.taxable)}</td>
                    <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{fmt(s.nhil)}</td>
                    <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{fmt(s.getfund)}</td>
                    <td className="whitespace-nowrap py-2 text-right tabular-nums">{fmt(s.vat)}</td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr className="border-t border-border-strong font-medium">
                <td colSpan={4} className="py-2 pr-3">
                  {d.credits.length > 0 ? "Net of credit notes" : "Total"}
                </td>
                <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{fmt(d.summary.standardSales)}</td>
                <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{fmt(d.summary.nhil)}</td>
                <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{fmt(d.summary.getfund)}</td>
                <td className="whitespace-nowrap py-2 text-right tabular-nums">{fmt(d.summary.vat)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {d.credits.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-semibold">Less: credit notes dated this month</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted">
                  <th className="py-2 pr-3 font-medium">Date</th>
                  <th className="py-2 pr-3 font-medium">Credit note</th>
                  <th className="py-2 pr-3 font-medium">On invoice</th>
                  <th className="py-2 pr-3 font-medium">Client</th>
                  <th className="py-2 pr-3 text-right font-medium">Taxable</th>
                  <th className="py-2 pr-3 text-right font-medium">NHIL</th>
                  <th className="py-2 pr-3 text-right font-medium">GETFund</th>
                  <th className="py-2 text-right font-medium">VAT</th>
                </tr>
              </thead>
              <tbody>
                {d.credits.map((c) => (
                  <tr key={c.id} className="border-b border-border last:border-0">
                    <td className="whitespace-nowrap py-2 pr-3">{c.issuedOn}</td>
                    <td className="whitespace-nowrap py-2 pr-3 font-medium">{c.number}</td>
                    <td className="whitespace-nowrap py-2 pr-3">{c.invoiceNumber}</td>
                    <td className="py-2 pr-3">{c.client}</td>
                    <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{fmt(c.taxable)}</td>
                    <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{fmt(c.nhil)}</td>
                    <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{fmt(c.getfund)}</td>
                    <td className="whitespace-nowrap py-2 text-right tabular-nums">{fmt(c.vat)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div>
        <h3 className="mb-2 text-sm font-semibold">Input VAT: supplier payments</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted">
                <th className="py-2 pr-3 font-medium">Paid</th>
                <th className="py-2 pr-3 font-medium">Request</th>
                <th className="py-2 pr-3 font-medium">Supplier</th>
                <th className="py-2 pr-3 font-medium">Supplier TIN</th>
                <th className="py-2 pr-3 text-right font-medium">Amount paid</th>
                <th className="py-2 text-right font-medium">Input VAT</th>
              </tr>
            </thead>
            <tbody>
              {d.purchases.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-3 text-muted">
                    No input VAT was recorded on payments this month. Finance enters it when paying a VAT-registered supplier.
                  </td>
                </tr>
              ) : (
                d.purchases.map((p) => (
                  <tr key={p.id} className="border-b border-border last:border-0">
                    <td className="whitespace-nowrap py-2 pr-3">{p.paidOn}</td>
                    <td className="whitespace-nowrap py-2 pr-3 font-medium">{p.number}</td>
                    <td className="py-2 pr-3">{p.supplier}</td>
                    <td className={cn("whitespace-nowrap py-2 pr-3", !p.supplierTin && "text-warn")}>{p.supplierTin || "Missing"}</td>
                    <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{fmt(p.gross)}</td>
                    <td className="whitespace-nowrap py-2 text-right tabular-nums">{fmt(p.inputVat)}</td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr className="border-t border-border-strong font-medium">
                <td colSpan={5} className="py-2 pr-3">
                  Total
                </td>
                <td className="whitespace-nowrap py-2 text-right tabular-nums">{fmt(d.summary.input)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <p className="text-xs text-muted">
        Prepared from Centra&apos;s register: invoices by the date they were issued, input VAT as finance recorded it when paying suppliers. Check what input tax may be claimed under the GRA&apos;s current rules, and keep the suppliers&apos; VAT invoices with this worksheet.
      </p>
    </>
  );
}

function VatPositionCard({ vatPos, onRecord }: { vatPos: VatPositionView; onRecord: () => void }) {
  const payments = vatPos.payments ?? [];
  return (
    <Card className="mt-6">
      <CardHeader className="flex-wrap gap-3">
        <div>
          <h2 className="font-semibold">VAT position ({vatPos.year})</h2>
          <p className="mt-0.5 text-sm text-muted">
            VAT, NHIL and GETFund collected on issued invoices this year for {vatPos.legalName}, less payments recorded to the GRA.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Button variant="secondary" size="sm" onClick={onRecord}>
            Record VAT payment
          </Button>
          {vatPos.portal && (
            <a href={vatPos.portal} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-sm hover:bg-surface-2">
              Open GRA portal <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </a>
          )}
        </div>
      </CardHeader>
      <CardBody className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Kpi label="Collected this year" value={cedis(vatPos.collected ?? 0)} detail="Output tax on issued invoices" />
          <Kpi label="Remitted to the GRA" value={cedis(vatPos.remitted ?? 0)} detail={`${payments.length} payment${payments.length === 1 ? "" : "s"} recorded`} />
          <Kpi label="Balance" value={cedis(vatPos.balance ?? 0)} detail="Collected less remitted" tone={Number(vatPos.balance ?? 0) > 0 ? "warn" : undefined} />
        </div>
        {payments.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted">
                  <th className="py-2 pr-3 font-medium">Paid on</th>
                  <th className="py-2 pr-3 font-medium">Portal reference</th>
                  <th className="py-2 pr-3 font-medium">Recorded by</th>
                  <th className="py-2 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id} className="border-b border-border last:border-0">
                    <td className="whitespace-nowrap py-2 pr-3">{p.paid_on}</td>
                    <td className="py-2 pr-3 font-medium">{p.reference}</td>
                    <td className="py-2 pr-3 text-muted">{p.recorded_by}</td>
                    <td className="whitespace-nowrap py-2 text-right tabular-nums">{cedis(p.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

function WhtReturnBody({ d }: { d: WhtReturn }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <Kpi label="Withheld" value={cedis(d.totals.withheld)} detail={`from ${d.schedule.length} payment${d.schedule.length === 1 ? "" : "s"}`} />
        <Kpi label="Paid to the GRA" value={cedis(d.totals.remitted)} detail={d.remittances.map((r) => r.reference).join(", ") || "nothing yet"} />
        <Kpi
          label="Left to pay"
          value={cedis(d.totals.left)}
          detail={Number(d.totals.left) > 0 ? `by ${niceDate(d.dueOn)}` : "settled"}
          tone={Number(d.totals.left) > 0 ? "warn" : undefined}
        />
      </div>

      <div>
        <h3 className="mb-2 text-sm font-semibold">By type</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted">
                <th className="py-2 pr-3 font-medium">Type</th>
                <th className="py-2 pr-3 text-right font-medium">Payments</th>
                <th className="py-2 pr-3 text-right font-medium">Gross paid</th>
                <th className="py-2 text-right font-medium">Withheld</th>
              </tr>
            </thead>
            <tbody>
              {d.byRate.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-3 text-muted">
                    Nothing was withheld this month.
                  </td>
                </tr>
              ) : (
                d.byRate.map((r) => (
                  <tr key={r.rate} className="border-b border-border last:border-0">
                    <td className="py-2 pr-3">{r.label}</td>
                    <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{r.payments}</td>
                    <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{fmt(r.gross)}</td>
                    <td className="whitespace-nowrap py-2 text-right tabular-nums">{fmt(r.withheld)}</td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr className="border-t border-border-strong font-medium">
                <td className="py-2 pr-3">Total</td>
                <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{d.schedule.length}</td>
                <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{fmt(d.totals.gross)}</td>
                <td className="whitespace-nowrap py-2 text-right tabular-nums">{fmt(d.totals.withheld)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <div>
        <h3 className="mb-2 text-sm font-semibold">Schedule of payees</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted">
                <th className="py-2 pr-3 font-medium">Paid</th>
                <th className="py-2 pr-3 font-medium">Certificate</th>
                <th className="py-2 pr-3 font-medium">Supplier</th>
                <th className="py-2 pr-3 font-medium">TIN</th>
                <th className="py-2 pr-3 text-right font-medium">Gross</th>
                <th className="py-2 pr-3 text-right font-medium">Rate</th>
                <th className="py-2 text-right font-medium">Withheld</th>
              </tr>
            </thead>
            <tbody>
              {d.schedule.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-3 text-muted">
                    No payees with withholding this month.
                  </td>
                </tr>
              ) : (
                d.schedule.map((s) => (
                  <tr key={s.expenseId} className="border-b border-border last:border-0">
                    <td className="whitespace-nowrap py-2 pr-3">{s.paidOn}</td>
                    <td className="whitespace-nowrap py-2 pr-3 font-medium">{s.certificateNumber}</td>
                    <td className="py-2 pr-3">{s.supplier}</td>
                    <td className={cn("whitespace-nowrap py-2 pr-3", !s.supplierTin && "text-warn")}>{s.supplierTin || "Missing"}</td>
                    <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{fmt(s.gross)}</td>
                    <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{Number(s.rate)}%</td>
                    <td className="whitespace-nowrap py-2 text-right tabular-nums">{fmt(s.withheld)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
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
      title={`Record the VAT payment for ${monthName(month)}`}
      description="After paying on the GRA portal, record it here so the worksheet shows it as paid."
    >
      <form onSubmit={submit} className="grid gap-4">
        <Field label="Date paid" htmlFor="vat-paid-on">
          <Input id="vat-paid-on" type="date" required value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        </Field>
        <Field label="Amount (GHS)" htmlFor="vat-amount">
          <Input id="vat-amount" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Payment reference from the portal" htmlFor="vat-ref">
          <Input id="vat-ref" required maxLength={80} autoFocus value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
        <DialogActions pending={mutation.isPending} label="Record payment" onCancel={() => onOpenChange(false)} />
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
      title="Record withholding paid to the GRA"
      description={`For ${monthName(month)}. GHS ${fmt(left)} is left to pay. It is posted to the books as withholding paid out of cash.`}
    >
      <form onSubmit={submit} className="grid gap-4">
        <Field label="Date paid" htmlFor="wht-paid-on">
          <Input id="wht-paid-on" type="date" required value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        </Field>
        <Field label="Amount (GHS)" htmlFor="wht-amount">
          <Input id="wht-amount" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="GRA payment reference" htmlFor="wht-ref">
          <Input id="wht-ref" required maxLength={80} autoFocus value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
        <DialogActions pending={mutation.isPending} label="Record payment" onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}

function DialogActions({ pending, label, onCancel }: { pending: boolean; label: string; onCancel: () => void; extra?: ReactNode }) {
  return (
    <div className="cx-actions mt-2 flex justify-end gap-2">
      <Button variant="secondary" onClick={onCancel} disabled={pending}>
        Cancel
      </Button>
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : label}
      </Button>
    </div>
  );
}

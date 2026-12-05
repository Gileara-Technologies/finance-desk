import type { BatchMethod, PaymentBatch, Supplier, WhtCertificate, WhtRateOption } from "@finance-desk/contracts";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Download, Plus, Printer } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { exportCsv, folderFor, type Cell } from "@/lib/export";
import { address, desktop, requestInit, saveBlob } from "@/lib/platform";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/finance/payables")({ component: PayablesPage });

const RANK: Record<string, number> = { viewer: 1, staff: 2, approver: 3, finance: 4, admin: 5 };

const fmt = (v: string | number | undefined) => Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const niceDate = (iso: string) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "");

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function accraToday(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
}

function payBy(s: Supplier): string {
  const ways: string[] = [];
  if (s.bankAccountNumber) ways.push(`${s.bankName || "Bank"} ${s.bankAccountNumber}`);
  if (s.momoNumber) ways.push(`${s.momoNetwork || "MoMo"} ${s.momoNumber}`);
  return ways.join(" · ") || "-";
}

/** Suppliers directory, payment batches, staff advances, and withholding tax register. */
function PayablesPage() {
  const unit = useCurrentUnit();
  const qc = useQueryClient();
  const rank = RANK[unit?.role ?? ""] ?? 0;
  const isFinance = rank >= 4;

  const [search, setSearch] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [whtMonth, setWhtMonth] = useState(currentMonth);

  // Dialog states
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null | "new">(null);
  const [ticked, setTicked] = useState<Set<string>>(() => new Set());
  const [makeBatchOpen, setMakeBatchOpen] = useState(false);
  const [payingBatch, setPayingBatch] = useState<PaymentBatch | null>(null);
  const [cancellingBatch, setCancellingBatch] = useState<PaymentBatch | null>(null);
  const [certificate, setCertificate] = useState<WhtCertificate | null>(null);
  const [certLoadingId, setCertLoadingId] = useState<string | null>(null);

  const suppliersQuery = useQuery({
    queryKey: ["payables-suppliers", unit?.id, showInactive],
    queryFn: () => api("GET /api/suppliers", { query: showInactive ? { all: "1" } : {}, unit: unit!.id }),
    enabled: Boolean(unit),
  });

  const batchesQuery = useQuery({
    queryKey: ["payables-batches", unit?.id],
    queryFn: () => api("GET /api/batches", { unit: unit!.id }),
    enabled: Boolean(unit && isFinance),
  });

  const advancesQuery = useQuery({
    queryKey: ["payables-advances", unit?.id],
    queryFn: () => api("GET /api/advances", { unit: unit!.id }),
    enabled: Boolean(unit && isFinance),
  });

  const whtQuery = useQuery({
    queryKey: ["payables-withholding", unit?.id, whtMonth],
    queryFn: () => api("GET /api/withholding", { query: { month: whtMonth }, unit: unit!.id }),
    enabled: Boolean(unit && isFinance),
  });

  const suppliersData = suppliersQuery.data;
  const batchesData = batchesQuery.data;
  const advancesData = advancesQuery.data;
  const whtData = whtQuery.data;

  const filteredSuppliers = useMemo(() => {
    const list = suppliersData?.suppliers ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter((s) => s.name.toLowerCase().includes(q) || s.tin.toLowerCase().includes(q));
  }, [suppliersData?.suppliers, search]);

  // Keep ticked IDs scoped to currently ready items
  const readyIds = useMemo(() => new Set((batchesData?.ready ?? []).map((r) => r.id)), [batchesData?.ready]);
  const validTicked = useMemo(() => [...ticked].filter((id) => readyIds.has(id)), [ticked, readyIds]);

  const toggleTick = (id: string) => {
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const downloadBatchFile = async (b: PaymentBatch) => {
    if (!unit) return;
    let res: Response;
    try {
      res = await fetch(address(`/api/batches/${encodeURIComponent(b.id)}/file`), requestInit({ headers: { "X-Unit": unit.id } }));
    } catch {
      toast("Can't reach the server. Check the internet connection and try again.", "warn");
      return;
    }
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      toast(d.error || "The file could not be made.", "warn");
      return;
    }
    const blob = await res.blob();
    const where = await saveBlob(blob, `${b.number}.csv`, folderFor(unit, "Exports"));
    toast(desktop ? `Saved and opened ${where}.` : `Downloaded ${b.number}.csv.`);
  };

  const openCertificate = async (expenseId: string) => {
    if (!unit) return;
    setCertLoadingId(expenseId);
    try {
      const cert = await api("GET /api/withholding/:id/certificate", { params: { id: expenseId }, unit: unit.id });
      setCertificate(cert);
    } catch (e) {
      toast((e as Error).message, "warn");
    } finally {
      setCertLoadingId(null);
    }
  };

  const exportChoices: [string, string, string[], Cell[][]][] = [];
  if (suppliersData) {
    const rates = suppliersData.whtRates;
    exportChoices.push([
      "Suppliers",
      "Suppliers",
      ["Name", "TIN", "Phone", "Email", "Bank", "Account name", "Account number", "MoMo network", "MoMo number", "Withholding", "VAT registered", "Active"],
      suppliersData.suppliers.map((s) => [
        s.name,
        s.tin,
        s.phone,
        s.email,
        s.bankName,
        s.bankAccountName,
        s.bankAccountNumber,
        s.momoNetwork,
        s.momoNumber,
        rates.find((r) => r.code === s.whtCode)?.label || "",
        s.vatRegistered,
        s.active,
      ]),
    ]);
  }
  if (isFinance && whtData) {
    exportChoices.push([
      "Withholding for the month",
      `Withholding-${whtData.month}`,
      ["Date paid", "Request", "Supplier", "Supplier TIN", "Gross (GHS)", "Rate (%)", "Withheld (GHS)", "Paid to supplier (GHS)"],
      whtData.rows.map((r) => [r.paidOn, r.number, r.supplierName, r.supplierTin, Number(r.gross), Number(r.whtRate), Number(r.withheld), Number(r.net)]),
    ]);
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
          <p className="text-xs font-medium uppercase tracking-wide text-muted">{suppliersData ? `Payables · ${suppliersData.company}` : "Payables"}</p>
          <h1 className="text-2xl font-semibold">Suppliers &amp; payables</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            Suppliers are kept on the legal company and shared by every unit beneath it. Pick one on an expenditure request and its details and withholding type come with it.
          </p>
        </div>
        <div className="cx-actions">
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
        </div>
      </div>

      {/* Suppliers directory */}
      <Card className="mt-6">
        <CardHeader className="flex-wrap gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Input
              type="search"
              placeholder="Find a supplier by name or TIN"
              aria-label="Find a supplier"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-9 w-64"
            />
            <label className="flex items-center gap-2 text-sm text-muted">
              <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} className="h-4 w-4 rounded border-border-strong" />
              Show inactive
            </label>
          </div>
          {isFinance && (
            <Button size="sm" onClick={() => setEditingSupplier("new")}>
              <Plus className="h-4 w-4" aria-hidden /> Add supplier
            </Button>
          )}
        </CardHeader>
        <CardBody>
          {suppliersQuery.error && <p className="text-sm text-danger">{(suppliersQuery.error as Error).message}</p>}
          {suppliersQuery.isLoading && <p className="text-sm text-muted">Loading…</p>}
          {suppliersData && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted">
                    <th className="py-2 pr-3 font-medium">Supplier</th>
                    <th className="py-2 pr-3 font-medium">TIN</th>
                    <th className="py-2 pr-3 font-medium">Pay by</th>
                    <th className="py-2 pr-3 font-medium">Withholding</th>
                    <th className="py-2 text-right font-medium" />
                  </tr>
                </thead>
                <tbody>
                  {filteredSuppliers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-3 text-muted">
                        {search.trim() ? "No supplier matches that." : isFinance ? "No suppliers yet. Add the ones you pay often." : "No suppliers yet. Finance adds them."}
                      </td>
                    </tr>
                  ) : (
                    filteredSuppliers.map((s) => {
                      const extra = [s.phone, s.email, s.vatRegistered ? "VAT registered" : "", s.active ? "" : "Inactive"].filter(Boolean).join(" · ");
                      const rateLabel = suppliersData.whtRates.find((r) => r.code === s.whtCode)?.label || "-";
                      return (
                        <tr key={s.id} className="border-b border-border last:border-0">
                          <td className="py-2 pr-3">
                            <div className="font-medium">{s.name}</div>
                            {extra && <div className="text-xs text-muted">{extra}</div>}
                          </td>
                          <td className={cn("whitespace-nowrap py-2 pr-3", !s.tin && "text-warn")}>{s.tin || "Missing"}</td>
                          <td className="py-2 pr-3">{payBy(s)}</td>
                          <td className="py-2 pr-3">{rateLabel}</td>
                          <td className="whitespace-nowrap py-2 text-right">
                            {isFinance && (
                              <Button variant="secondary" size="sm" onClick={() => setEditingSupplier(s)}>
                                Edit
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      {/* Payment batches (finance+) */}
      {isFinance && (
        <Card className="mt-6">
          <CardHeader className="flex-wrap gap-3">
            <div className="min-w-0">
              <h2 className="font-semibold">Payment batches</h2>
              <p className="mt-0.5 text-sm text-muted">
                Pay several authorised requests in one bank or mobile money upload. Tick them, make the batch, download the file for the bank&apos;s portal, and mark it paid when the bank confirms. Centra never sends money itself.
              </p>
            </div>
            <Button
              size="sm"
              onClick={() => {
                if (!validTicked.length) {
                  toast("Tick the requests to pay together first.", "warn");
                  return;
                }
                setMakeBatchOpen(true);
              }}
            >
              Make a batch{validTicked.length ? ` (${validTicked.length})` : ""}
            </Button>
          </CardHeader>
          <CardBody className="grid gap-6">
            {batchesQuery.error && <p className="text-sm text-danger">{(batchesQuery.error as Error).message}</p>}
            {batchesQuery.isLoading && <p className="text-sm text-muted">Loading…</p>}
            {batchesData && (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-xs text-muted">
                        <th className="w-8 py-2 pr-2" />
                        <th className="py-2 pr-3 font-medium">Request</th>
                        <th className="py-2 pr-3 font-medium">Payee</th>
                        <th className="py-2 pr-3 font-medium">Needed</th>
                        <th className="py-2 pr-3 font-medium">Bank</th>
                        <th className="py-2 pr-3 font-medium">MoMo</th>
                        <th className="py-2 pr-3 text-right font-medium">WHT</th>
                        <th className="py-2 text-right font-medium">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {batchesData.ready.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-3 text-muted">
                            Nothing is waiting for payment.
                          </td>
                        </tr>
                      ) : (
                        batchesData.ready.map((r) => (
                          <tr key={r.id} className="border-b border-border last:border-0">
                            <td className="py-2 pr-2">
                              <input
                                type="checkbox"
                                checked={ticked.has(r.id)}
                                onChange={() => toggleTick(r.id)}
                                aria-label={`Pay ${r.number}`}
                                className="h-4 w-4 rounded border-border-strong"
                              />
                            </td>
                            <td className="whitespace-nowrap py-2 pr-3 font-medium">
                              {r.number}
                              {r.unitName ? ` · ${r.unitName}` : ""}
                            </td>
                            <td className="py-2 pr-3">
                              {r.payee}
                              {r.evidenceMissing && <span className="ml-1 text-xs text-warn">(awaiting evidence)</span>}
                            </td>
                            <td className="whitespace-nowrap py-2 pr-3">{r.dateRequired || "-"}</td>
                            <td className="py-2 pr-3 text-xs">{r.bank || "-"}</td>
                            <td className="py-2 pr-3 text-xs">{r.momo || "-"}</td>
                            <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{Number(r.whtRate) ? `${r.whtRate}%` : "-"}</td>
                            <td className="whitespace-nowrap py-2 text-right tabular-nums">{fmt(r.amount)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div>
                  <h3 className="mb-2 text-sm font-semibold">Batches</h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border text-left text-xs text-muted">
                          <th className="py-2 pr-3 font-medium">Batch</th>
                          <th className="py-2 pr-3 font-medium">Way</th>
                          <th className="py-2 pr-3 font-medium">Pay on</th>
                          <th className="py-2 pr-3 text-right font-medium">Payments</th>
                          <th className="py-2 pr-3 text-right font-medium">To send</th>
                          <th className="py-2 pr-3 font-medium">State</th>
                          <th className="py-2 text-right font-medium" />
                        </tr>
                      </thead>
                      <tbody>
                        {batchesData.batches.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="py-3 text-muted">
                              No batches yet.
                            </td>
                          </tr>
                        ) : (
                          batchesData.batches.map((b) => {
                            const failed = b.items.filter((i) => i.result && i.result !== "paid").length;
                            const state =
                              b.status === "prepared"
                                ? "Waiting for the bank"
                                : b.status === "paid"
                                  ? failed
                                    ? `Paid, ${failed} not`
                                    : "Paid"
                                  : "Cancelled";
                            return (
                              <tr key={b.id} className="border-b border-border last:border-0">
                                <td className="whitespace-nowrap py-2 pr-3 font-medium">{b.number}</td>
                                <td className="whitespace-nowrap py-2 pr-3">{b.methodLabel}</td>
                                <td className="whitespace-nowrap py-2 pr-3">{b.payOn}</td>
                                <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{b.count}</td>
                                <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{fmt(b.total)}</td>
                                <td className={cn("whitespace-nowrap py-2 pr-3", failed > 0 && "text-warn")}>{state}</td>
                                <td className="whitespace-nowrap py-2 text-right">
                                  <div className="inline-flex items-center gap-2">
                                    <Button variant="secondary" size="sm" onClick={() => void downloadBatchFile(b)}>
                                      File
                                    </Button>
                                    {b.status === "prepared" && (
                                      <>
                                        <Button size="sm" onClick={() => setPayingBatch(b)}>
                                          Mark paid
                                        </Button>
                                        <Button variant="secondary" size="sm" onClick={() => setCancellingBatch(b)}>
                                          Cancel
                                        </Button>
                                      </>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </CardBody>
        </Card>
      )}

      {/* Staff advances (finance+) */}
      {isFinance && (
        <Card className="mt-6">
          <CardHeader>
            <div>
              <h2 className="font-semibold">Staff advances</h2>
              <p className="mt-0.5 text-sm text-muted">
                {advancesData
                  ? advancesData.open
                    ? `GHS ${fmt(advancesData.outstanding)} on ${advancesData.open} advance${advancesData.open === 1 ? "" : "s"} is still to be accounted for. Retire each one from its expenditure request.`
                    : "Every advance paid has been accounted for."
                  : "Advances paid to staff, until they are accounted for with receipts or cash returned."}
              </p>
            </div>
          </CardHeader>
          <CardBody>
            {advancesQuery.error && <p className="text-sm text-danger">{(advancesQuery.error as Error).message}</p>}
            {advancesQuery.isLoading && <p className="text-sm text-muted">Loading…</p>}
            {advancesData && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted">
                      <th className="py-2 pr-3 font-medium">Request</th>
                      <th className="py-2 pr-3 font-medium">Advanced to</th>
                      <th className="py-2 pr-3 font-medium">Paid</th>
                      <th className="py-2 pr-3 text-right font-medium">Amount</th>
                      <th className="py-2 pr-3 text-right font-medium">Accounted for</th>
                      <th className="py-2 pr-3 text-right font-medium">Outstanding</th>
                      <th className="py-2 text-right font-medium">Days</th>
                    </tr>
                  </thead>
                  <tbody>
                    {advancesData.advances.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-3 text-muted">
                          No staff advances have been paid.
                        </td>
                      </tr>
                    ) : (
                      advancesData.advances.map((a) => {
                        const out = Number(a.outstanding);
                        const overdue = out > 0 && a.days > 30;
                        return (
                          <tr key={a.id} className="border-b border-border last:border-0">
                            <td className="whitespace-nowrap py-2 pr-3">
                              <Link to="/finance/expenditure" className="font-medium text-accent hover:underline">
                                {a.number}
                              </Link>
                            </td>
                            <td className="py-2 pr-3">{a.holder}</td>
                            <td className="whitespace-nowrap py-2 pr-3">{a.paidOn}</td>
                            <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{fmt(a.amount)}</td>
                            <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{fmt(a.retired)}</td>
                            <td className={cn("whitespace-nowrap py-2 pr-3 text-right tabular-nums", overdue && "font-medium text-danger")}>{fmt(a.outstanding)}</td>
                            <td className="whitespace-nowrap py-2 text-right tabular-nums">{out > 0 ? a.days : "-"}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </CardBody>
        </Card>
      )}

      {/* Withholding tax register (finance+) */}
      {isFinance && (
        <Card className="mt-6">
          <CardHeader className="flex-wrap gap-3">
            <div className="min-w-0">
              <h2 className="font-semibold">Withholding tax</h2>
              <p className="mt-0.5 text-sm text-muted">
                {whtData
                  ? whtData.rows.length
                    ? `GHS ${fmt(whtData.totals.withheld)} withheld from ${whtData.rows.length} payment${whtData.rows.length === 1 ? "" : "s"}. Pay it to the GRA and file the return by ${niceDate(whtData.dueOn)}.${whtData.missingTin ? ` ${whtData.missingTin} supplier${whtData.missingTin === 1 ? " has" : "s have"} no TIN yet.` : ""}`
                    : "Nothing was withheld from payments in this month."
                  : "Tax withheld from supplier payments, by the month it was paid."}
              </p>
            </div>
            <div className="cx-field max-sm:w-full">
              <label htmlFor="payables-wht-month">Month</label>
              <Input id="payables-wht-month" type="month" value={whtMonth} onChange={(e) => setWhtMonth(e.target.value)} className="h-9 w-40 max-sm:w-full" />
            </div>
          </CardHeader>
          <CardBody>
            {whtQuery.error && <p className="text-sm text-danger">{(whtQuery.error as Error).message}</p>}
            {whtQuery.isLoading && <p className="text-sm text-muted">Loading…</p>}
            {whtData && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted">
                      <th className="py-2 pr-3 font-medium">Paid</th>
                      <th className="py-2 pr-3 font-medium">Request</th>
                      <th className="py-2 pr-3 font-medium">Supplier</th>
                      <th className="py-2 pr-3 font-medium">TIN</th>
                      <th className="py-2 pr-3 text-right font-medium">Gross</th>
                      <th className="py-2 pr-3 text-right font-medium">Rate</th>
                      <th className="py-2 pr-3 text-right font-medium">Withheld</th>
                      <th className="py-2 text-right font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {whtData.rows.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-3 text-muted">
                          Nothing was withheld from payments in this month.
                        </td>
                      </tr>
                    ) : (
                      whtData.rows.map((r) => (
                        <tr key={r.id} className="border-b border-border last:border-0">
                          <td className="whitespace-nowrap py-2 pr-3">{r.paidOn}</td>
                          <td className="whitespace-nowrap py-2 pr-3 font-medium">{r.number}</td>
                          <td className="py-2 pr-3">{r.supplierName}</td>
                          <td className={cn("whitespace-nowrap py-2 pr-3", !r.supplierTin && "text-warn")}>{r.supplierTin || "Missing"}</td>
                          <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{fmt(r.gross)}</td>
                          <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{Number(r.whtRate)}%</td>
                          <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{fmt(r.withheld)}</td>
                          <td className="whitespace-nowrap py-2 text-right">
                            <Button variant="secondary" size="sm" disabled={certLoadingId === r.id} onClick={() => void openCertificate(r.id)}>
                              {certLoadingId === r.id ? "Loading…" : "Certificate"}
                            </Button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  {whtData.rows.length > 0 && (
                    <tfoot>
                      <tr className="border-t border-border-strong font-medium">
                        <td colSpan={4} className="py-2 pr-3">
                          Total
                        </td>
                        <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{fmt(whtData.totals.gross)}</td>
                        <td className="py-2 pr-3" />
                        <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{fmt(whtData.totals.withheld)}</td>
                        <td />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}
          </CardBody>
        </Card>
      )}

      {/* Dialogs */}
      {unit && suppliersData && (
        <SupplierDialog
          supplier={editingSupplier}
          whtRates={suppliersData.whtRates}
          unitId={unit.id}
          onClose={() => setEditingSupplier(null)}
          onSaved={() => {
            void qc.invalidateQueries({ queryKey: ["payables-suppliers"] });
            void qc.invalidateQueries({ queryKey: ["payables-batches"] });
          }}
        />
      )}

      {unit && batchesData && (
        <MakeBatchDialog
          open={makeBatchOpen}
          onOpenChange={setMakeBatchOpen}
          expenseIds={validTicked}
          totalBeforeWht={batchesData.ready.filter((r) => validTicked.includes(r.id)).reduce((s, r) => s + Number(r.amount), 0)}
          unitId={unit.id}
          onCreated={(made) => {
            setTicked(new Set());
            toast(`${made.number} is ready: ${made.count} payment${made.count === 1 ? "" : "s"}, GHS ${fmt(made.total)} to send. Download the file for the bank.`);
            void qc.invalidateQueries({ queryKey: ["payables-batches"] });
          }}
        />
      )}

      {unit && (
        <MarkBatchPaidDialog
          batch={payingBatch}
          unitId={unit.id}
          onClose={() => setPayingBatch(null)}
          onPaid={() => {
            void qc.invalidateQueries({ queryKey: ["payables-batches"] });
            void qc.invalidateQueries({ queryKey: ["payables-withholding"] });
            void qc.invalidateQueries({ queryKey: ["payables-advances"] });
          }}
        />
      )}

      {unit && (
        <CancelBatchDialog
          batch={cancellingBatch}
          unitId={unit.id}
          onClose={() => setCancellingBatch(null)}
          onCancelled={() => {
            void qc.invalidateQueries({ queryKey: ["payables-batches"] });
          }}
        />
      )}

      <WhtCertificateDialog certificate={certificate} company={whtData?.company || suppliersData?.company || ""} onClose={() => setCertificate(null)} />
    </div>
  );
}

function SupplierDialog({
  supplier,
  whtRates,
  unitId,
  onClose,
  onSaved,
}: {
  supplier: Supplier | null | "new";
  whtRates: WhtRateOption[];
  unitId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const open = supplier !== null;
  const existing = supplier && supplier !== "new" ? supplier : null;

  const [name, setName] = useState("");
  const [tin, setTin] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [addressText, setAddressText] = useState("");
  const [whtCode, setWhtCode] = useState("services");
  const [vatRegistered, setVatRegistered] = useState(false);
  const [bankName, setBankName] = useState("");
  const [bankBranch, setBankBranch] = useState("");
  const [bankAccountName, setBankAccountName] = useState("");
  const [bankAccountNumber, setBankAccountNumber] = useState("");
  const [momoNetwork, setMomoNetwork] = useState("");
  const [momoNumber, setMomoNumber] = useState("");
  const [momoName, setMomoName] = useState("");
  const [note, setNote] = useState("");
  const [active, setActive] = useState(true);
  const [seededKey, setSeededKey] = useState<string>("");

  const key = supplier === null ? "" : supplier === "new" ? "new" : supplier.id;
  if (key && key !== seededKey) {
    setSeededKey(key);
    const s = existing;
    setName(s?.name ?? "");
    setTin(s?.tin ?? "");
    setPhone(s?.phone ?? "");
    setEmail(s?.email ?? "");
    setAddressText(s?.address ?? "");
    setWhtCode(s?.whtCode ?? "services");
    setVatRegistered(Boolean(s?.vatRegistered));
    setBankName(s?.bankName ?? "");
    setBankBranch(s?.bankBranch ?? "");
    setBankAccountName(s?.bankAccountName ?? "");
    setBankAccountNumber(s?.bankAccountNumber ?? "");
    setMomoNetwork(s?.momoNetwork ?? "");
    setMomoNumber(s?.momoNumber ?? "");
    setMomoName(s?.momoName ?? "");
    setNote(s?.note ?? "");
    setActive(s ? s.active : true);
  }

  const mutation = useMutation({
    mutationFn: () => {
      const payload = {
        name: name.trim(),
        tin: tin.trim(),
        phone: phone.trim(),
        email: email.trim(),
        address: addressText.trim(),
        whtCode,
        vatRegistered,
        bankName: bankName.trim(),
        bankBranch: bankBranch.trim(),
        bankAccountName: bankAccountName.trim(),
        bankAccountNumber: bankAccountNumber.trim(),
        momoNetwork,
        momoNumber: momoNumber.trim(),
        momoName: momoName.trim(),
        note: note.trim(),
        ...(existing ? { active } : {}),
      };
      return existing
        ? api("PUT /api/suppliers/:id", { params: { id: existing.id }, body: payload, unit: unitId })
        : api("POST /api/suppliers", { body: payload, unit: unitId });
    },
    onSuccess: (saved) => {
      toast(existing ? `Saved ${saved.name}.` : `Added ${saved.name}.`);
      setSeededKey("");
      onClose();
      onSaved();
    },
    onError: (e) => toast((e as Error).message, "warn"),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!mutation.isPending) mutation.mutate();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setSeededKey("");
          onClose();
        }
      }}
      title={existing ? `Edit ${existing.name}` : "Add a supplier"}
    >
      <form onSubmit={submit} className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" htmlFor="sup-name">
            <Input id="sup-name" required maxLength={120} autoFocus value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="TIN" htmlFor="sup-tin" hint="Needed on withholding certificates and returns.">
            <Input id="sup-tin" maxLength={20} placeholder="As on their invoices" value={tin} onChange={(e) => setTin(e.target.value)} />
          </Field>
          <Field label="Phone" htmlFor="sup-phone">
            <Input id="sup-phone" maxLength={40} value={phone} onChange={(e) => setPhone(e.target.value)} />
          </Field>
          <Field label="Email" htmlFor="sup-email">
            <Input id="sup-email" type="email" maxLength={120} value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
        </div>

        <Field label="Address" htmlFor="sup-address">
          <Input id="sup-address" maxLength={300} value={addressText} onChange={(e) => setAddressText(e.target.value)} />
        </Field>

        <Field label="Withholding when paying" htmlFor="sup-wht">
          <Select id="sup-wht" value={whtCode} onChange={(e) => setWhtCode(e.target.value)}>
            {whtRates.map((r) => (
              <option key={r.code} value={r.code}>
                {r.label}
              </option>
            ))}
          </Select>
        </Field>

        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={vatRegistered} onChange={(e) => setVatRegistered(e.target.checked)} className="h-4 w-4 rounded border-border-strong" />
          Registered for VAT (their invoices carry input VAT)
        </label>

        <h3 className="border-t border-border pt-3 text-sm font-semibold">Bank</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Bank" htmlFor="sup-bank">
            <Input id="sup-bank" maxLength={80} value={bankName} onChange={(e) => setBankName(e.target.value)} />
          </Field>
          <Field label="Branch" htmlFor="sup-branch">
            <Input id="sup-branch" maxLength={80} value={bankBranch} onChange={(e) => setBankBranch(e.target.value)} />
          </Field>
          <Field label="Account name" htmlFor="sup-acc-name">
            <Input id="sup-acc-name" maxLength={120} value={bankAccountName} onChange={(e) => setBankAccountName(e.target.value)} />
          </Field>
          <Field label="Account number" htmlFor="sup-acc-num">
            <Input id="sup-acc-num" maxLength={40} inputMode="numeric" value={bankAccountNumber} onChange={(e) => setBankAccountNumber(e.target.value)} />
          </Field>
        </div>

        <h3 className="border-t border-border pt-3 text-sm font-semibold">Mobile money</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Network" htmlFor="sup-momo-net">
            <Select id="sup-momo-net" value={momoNetwork} onChange={(e) => setMomoNetwork(e.target.value)}>
              <option value="">None</option>
              <option value="MTN">MTN</option>
              <option value="Telecel">Telecel</option>
              <option value="AirtelTigo">AirtelTigo</option>
            </Select>
          </Field>
          <Field label="Number" htmlFor="sup-momo-num">
            <Input id="sup-momo-num" maxLength={20} inputMode="tel" value={momoNumber} onChange={(e) => setMomoNumber(e.target.value)} />
          </Field>
          <Field label="Registered name" htmlFor="sup-momo-name">
            <Input id="sup-momo-name" maxLength={120} value={momoName} onChange={(e) => setMomoName(e.target.value)} />
          </Field>
        </div>

        <Field label="Note" htmlFor="sup-note">
          <Textarea id="sup-note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>

        {existing && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4 rounded border-border-strong" />
            Active (inactive suppliers are hidden when raising requests)
          </label>
        )}

        <div className="cx-actions mt-2 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={mutation.isPending}>
            {mutation.isPending ? "Saving…" : existing ? "Save" : "Add supplier"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function MakeBatchDialog({
  open,
  onOpenChange,
  expenseIds,
  totalBeforeWht,
  unitId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  expenseIds: string[];
  totalBeforeWht: number;
  unitId: string;
  onCreated: (batch: PaymentBatch) => void;
}) {
  const [method, setMethod] = useState<BatchMethod>("bank");
  const [payOn, setPayOn] = useState(accraToday);
  const [note, setNote] = useState("");

  const mutation = useMutation({
    mutationFn: () =>
      api("POST /api/batches", {
        body: { method, payOn, note: note.trim(), expenseIds },
        unit: unitId,
      }),
    onSuccess: (made) => {
      onOpenChange(false);
      setNote("");
      onCreated(made);
    },
    onError: (e) => toast((e as Error).message, "warn"),
  });

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setPayOn(accraToday());
      setNote("");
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
      title="Make a payment batch"
      description={`${expenseIds.length} request${expenseIds.length === 1 ? "" : "s"}, GHS ${fmt(totalBeforeWht)} before withholding. Withholding comes from each supplier's details.`}
    >
      <form onSubmit={submit} className="grid gap-4">
        <Field label="Pay by" htmlFor="batch-method">
          <Select id="batch-method" value={method} onChange={(e) => setMethod(e.target.value as BatchMethod)}>
            <option value="bank">Bank transfer (bulk upload)</option>
            <option value="momo">Mobile money (bulk disbursement)</option>
          </Select>
        </Field>
        <Field label="Payment date" htmlFor="batch-payon">
          <Input id="batch-payon" type="date" required value={payOn} onChange={(e) => setPayOn(e.target.value)} />
        </Field>
        <Field label="Note (optional)" htmlFor="batch-note">
          <Input id="batch-note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div className="cx-actions mt-2 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={mutation.isPending}>
            {mutation.isPending ? "Creating…" : "Make the batch"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function MarkBatchPaidDialog({
  batch,
  unitId,
  onClose,
  onPaid,
}: {
  batch: PaymentBatch | null;
  unitId: string;
  onClose: () => void;
  onPaid: () => void;
}) {
  const mutation = useMutation({
    mutationFn: () => api("POST /api/batches/:id/paid", { params: { id: batch!.id }, unit: unitId }),
    onSuccess: (ok) => {
      const msg = `${batch!.number}: ${ok.paid} paid.${ok.failed.length ? ` Not paid: ${ok.failed.map((f) => `${f.number} (${f.reason})`).join("; ")}. Pay those on their own.` : ""}`;
      toast(msg, ok.failed.length ? "warn" : undefined);
      onClose();
      onPaid();
    },
    onError: (e) => toast((e as Error).message, "warn"),
  });

  return (
    <Dialog
      open={Boolean(batch)}
      onOpenChange={(next) => !next && onClose()}
      title={batch ? `Mark ${batch.number} paid?` : ""}
      description={
        batch
          ? `Only once the bank or MoMo portal confirms the payments went out. Each request is marked paid on ${batch.payOn} with ${batch.number} as its voucher, with its withholding recorded.`
          : ""
      }
    >
      <div className="cx-actions flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
          Cancel
        </Button>
        <Button onClick={() => mutation.mutate()} disabled={mutation.isPending}>
          {mutation.isPending ? "Marking paid…" : "Mark paid"}
        </Button>
      </div>
    </Dialog>
  );
}

function CancelBatchDialog({
  batch,
  unitId,
  onClose,
  onCancelled,
}: {
  batch: PaymentBatch | null;
  unitId: string;
  onClose: () => void;
  onCancelled: () => void;
}) {
  const mutation = useMutation({
    mutationFn: () => api("POST /api/batches/:id/cancel", { params: { id: batch!.id }, unit: unitId }),
    onSuccess: () => {
      toast(`Cancelled ${batch!.number}.`);
      onClose();
      onCancelled();
    },
    onError: (e) => toast((e as Error).message, "warn"),
  });

  return (
    <Dialog
      open={Boolean(batch)}
      onOpenChange={(next) => !next && onClose()}
      title={batch ? `Cancel ${batch.number}?` : ""}
      description="Its requests go back to waiting for payment and can go into another batch. Cancel only if the file was not sent to the bank."
    >
      <div className="cx-actions flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
          Keep batch
        </Button>
        <Button variant="danger" onClick={() => mutation.mutate()} disabled={mutation.isPending}>
          {mutation.isPending ? "Cancelling…" : "Cancel the batch"}
        </Button>
      </div>
    </Dialog>
  );
}

function WhtCertificateDialog({ certificate, company, onClose }: { certificate: WhtCertificate | null; company: string; onClose: () => void }) {
  return (
    <Dialog
      open={Boolean(certificate)}
      onOpenChange={(next) => !next && onClose()}
      title="Withholding tax credit certificate"
      description="Tax deducted at source from a payment to the supplier named below, under the Income Tax Act, 2015 (Act 896)."
    >
      {certificate && (
        <div className="grid gap-4 text-sm">
          {company && <p className="text-xs font-medium uppercase tracking-wide text-muted">{company}</p>}
          <dl className="grid gap-2 rounded-lg border border-border bg-surface-2/40 p-4 sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted">Certificate</dt>
              <dd className="font-medium">{certificate.certificateNumber}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Date of payment</dt>
              <dd className="font-medium">{certificate.paidOn}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Supplier</dt>
              <dd className="font-medium">{certificate.supplierName}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Supplier TIN</dt>
              <dd className="font-medium">{certificate.supplierTin || "Not given"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Supplier address</dt>
              <dd>{certificate.supplierAddress || "-"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Our reference</dt>
              <dd>{[certificate.number, certificate.voucher].filter(Boolean).join(" · ") || "-"}</dd>
            </div>
          </dl>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted">
                  <th className="py-2 pr-3 font-medium">Description</th>
                  <th className="py-2 pr-3 text-right font-medium">Gross (GHS)</th>
                  <th className="py-2 pr-3 text-right font-medium">Rate</th>
                  <th className="py-2 pr-3 text-right font-medium">Withheld (GHS)</th>
                  <th className="py-2 text-right font-medium">Paid (GHS)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="py-2 pr-3">{certificate.description}</td>
                  <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{fmt(certificate.gross)}</td>
                  <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{Number(certificate.whtRate)}%</td>
                  <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums font-medium">{fmt(certificate.withheld)}</td>
                  <td className="whitespace-nowrap py-2 text-right tabular-nums">{fmt(certificate.net)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <p className="text-xs text-muted">
            The tax withheld is paid to the Ghana Revenue Authority on the supplier&apos;s behalf. The supplier may claim it as a credit against their income tax.
          </p>

          <div className="grid grid-cols-2 gap-6 pt-4 text-xs text-muted">
            <div className="border-t border-border-strong pt-1">Authorised signatory</div>
            <div className="border-t border-border-strong pt-1">Date</div>
          </div>

          <div className="cx-actions mt-2 flex justify-end gap-2 print:hidden">
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
            <Button onClick={() => window.print()}>
              <Printer className="h-4 w-4" aria-hidden /> Print / Save PDF
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

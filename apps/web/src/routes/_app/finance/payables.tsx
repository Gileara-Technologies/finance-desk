import type { BatchMethod, PaymentBatch, StaffAdvance, Supplier, WhtCertificate, WhtRateOption } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Download, Layers, Plus, Printer, Truck } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { ActionMenu, EmptyState, FilterBar, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { StepModal, type StepModalStep } from "@/components/ui/step-modal";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { exportCsv, folderFor, type Cell } from "@/lib/export";
import { cedis } from "@/lib/hr";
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

type PayablesTab = "suppliers" | "batches" | "advances" | "withholding";
type ReadyToPay = Awaited<ReturnType<typeof api<"GET /api/batches">>>["ready"][number];
type WhtRow = Awaited<ReturnType<typeof api<"GET /api/withholding">>>["rows"][number];

/** Suppliers directory, payment batches, staff advances, and withholding tax register. */
function PayablesPage() {
  const unit = useCurrentUnit();
  const qc = useQueryClient();
  const rank = RANK[unit?.role ?? ""] ?? 0;
  const isFinance = rank >= 4;

  const [tab, setTab] = useState<PayablesTab>("suppliers");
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

  const readyRows = batchesData?.ready ?? [];
  const readyIds = useMemo(() => new Set(readyRows.map((r) => r.id)), [readyRows]);
  const validTicked = useMemo(() => [...ticked].filter((id) => readyIds.has(id)), [ticked, readyIds]);
  const selectedReadyRows = useMemo(() => readyRows.filter((r) => validTicked.includes(r.id)), [readyRows, validTicked]);

  const readyTotal = useMemo(() => readyRows.reduce((s, r) => s + Number(r.amount || 0), 0), [readyRows]);
  const missingTinCount = useMemo(() => (suppliersData?.suppliers ?? []).filter((s) => s.active && !s.tin).length, [suppliersData?.suppliers]);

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

  const runExport = async (name: string, headers: string[], rows: Cell[][]) => {
    try {
      toast(await exportCsv(name, headers, rows, { unit }));
    } catch (e) {
      toast((e as Error).message, "warn");
    }
  };

  const exportMenuItems = useMemo(() => {
    const items: { label: string; onSelect: () => void }[] = [];
    if (suppliersData) {
      const rates = suppliersData.whtRates;
      items.push({
        label: "Suppliers CSV",
        onSelect: () =>
          void runExport(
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
          ),
      });
    }
    if (isFinance && whtData) {
      items.push({
        label: `Withholding CSV (${whtData.month})`,
        onSelect: () =>
          void runExport(
            `Withholding-${whtData.month}`,
            ["Date paid", "Request", "Supplier", "Supplier TIN", "Gross (GHS)", "Rate (%)", "Withheld (GHS)", "Paid to supplier (GHS)"],
            whtData.rows.map((r) => [r.paidOn, r.number, r.supplierName, r.supplierTin, Number(r.gross), Number(r.whtRate), Number(r.withheld), Number(r.net)]),
          ),
      });
    }
    return items;
  }, [suppliersData, isFinance, whtData]);

  const supplierColumns = useMemo<DataGridColumn<Supplier>[]>(
    () => [
      {
        key: "name",
        header: "Supplier",
        minWidth: 220,
        sortable: true,
        sortValue: (s) => s.name.toLowerCase(),
        render: (s) => {
          const extra = [s.phone, s.email, s.vatRegistered ? "VAT registered" : "", s.active ? "" : "Inactive"].filter(Boolean).join(" · ");
          return (
            <div className="min-w-0">
              <div className="truncate font-medium text-text">{s.name}</div>
              {extra && <div className="truncate text-xs text-muted">{extra}</div>}
            </div>
          );
        },
      },
      {
        key: "tin",
        header: "TIN",
        minWidth: 130,
        sortable: true,
        sortValue: (s) => s.tin,
        render: (s) => <span className={cn("whitespace-nowrap font-mono text-xs", !s.tin && "text-warn")}>{s.tin || "Missing"}</span>,
      },
      {
        key: "payBy",
        header: "Pay by",
        minWidth: 180,
        render: (s) => <span className="text-xs text-text">{payBy(s)}</span>,
      },
      {
        key: "wht",
        header: "Withholding",
        minWidth: 150,
        render: (s) => <span className="text-xs text-muted">{suppliersData?.whtRates.find((r) => r.code === s.whtCode)?.label || "-"}</span>,
      },
      ...(isFinance
        ? [
            {
              key: "actions",
              header: "",
              align: "right" as const,
              width: 90,
              hideable: false,
              render: (s: Supplier) => (
                <Button variant="ghost" size="sm" onClick={() => setEditingSupplier(s)}>
                  Edit
                </Button>
              ),
            },
          ]
        : []),
    ],
    [suppliersData?.whtRates, isFinance],
  );

  const readyColumns = useMemo<DataGridColumn<ReadyToPay>[]>(
    () => [
      {
        key: "number",
        header: "Request",
        minWidth: 160,
        sortable: true,
        sortValue: (r) => r.number,
        render: (r) => (
          <span className="whitespace-nowrap font-medium">
            {r.number}
            {r.unitName ? <span className="font-normal text-muted"> · {r.unitName}</span> : null}
          </span>
        ),
      },
      {
        key: "payee",
        header: "Payee",
        minWidth: 180,
        sortable: true,
        sortValue: (r) => r.payee.toLowerCase(),
        render: (r) => (
          <span>
            {r.payee}
            {r.evidenceMissing && <span className="ml-1.5 text-xs text-warn">(awaiting evidence)</span>}
          </span>
        ),
      },
      {
        key: "needed",
        header: "Needed",
        minWidth: 105,
        sortable: true,
        sortValue: (r) => r.dateRequired || "",
        render: (r) => <span className="whitespace-nowrap text-xs text-muted">{r.dateRequired || "-"}</span>,
      },
      {
        key: "bank",
        header: "Bank",
        minWidth: 140,
        render: (r) => <span className="text-xs text-muted">{r.bank || "-"}</span>,
      },
      {
        key: "momo",
        header: "MoMo",
        minWidth: 130,
        render: (r) => <span className="text-xs text-muted">{r.momo || "-"}</span>,
      },
      {
        key: "wht",
        header: "WHT",
        align: "right",
        minWidth: 70,
        render: (r) => <span className="whitespace-nowrap tabular-nums text-muted">{Number(r.whtRate) ? `${r.whtRate}%` : "-"}</span>,
      },
      {
        key: "amount",
        header: "Amount",
        align: "right",
        minWidth: 110,
        sortable: true,
        sortValue: (r) => Number(r.amount || 0),
        render: (r) => <span className="whitespace-nowrap font-medium tabular-nums">{fmt(r.amount)}</span>,
      },
    ],
    [],
  );

  const batchColumns = useMemo<DataGridColumn<PaymentBatch>[]>(
    () => [
      {
        key: "number",
        header: "Batch",
        minWidth: 120,
        sortable: true,
        sortValue: (b) => b.number,
        render: (b) => <span className="whitespace-nowrap font-mono font-medium">{b.number}</span>,
      },
      {
        key: "way",
        header: "Way",
        minWidth: 140,
        render: (b) => <span className="whitespace-nowrap">{b.methodLabel}</span>,
      },
      {
        key: "payOn",
        header: "Pay on",
        minWidth: 110,
        sortable: true,
        sortValue: (b) => b.payOn,
        render: (b) => <span className="whitespace-nowrap tabular-nums">{b.payOn}</span>,
      },
      {
        key: "count",
        header: "Payments",
        align: "right",
        minWidth: 90,
        render: (b) => <span className="whitespace-nowrap tabular-nums">{b.count}</span>,
      },
      {
        key: "total",
        header: "To send",
        align: "right",
        minWidth: 120,
        sortable: true,
        sortValue: (b) => Number(b.total || 0),
        render: (b) => <span className="whitespace-nowrap font-medium tabular-nums">{fmt(b.total)}</span>,
      },
      {
        key: "state",
        header: "State",
        minWidth: 140,
        render: (b) => {
          const failed = b.items.filter((i) => i.result && i.result !== "paid").length;
          const tone = b.status === "paid" ? (failed ? "warn" : "ok") : b.status === "prepared" ? "warn" : "neutral";
          const label = b.status === "prepared" ? "Waiting for bank" : b.status === "paid" ? (failed ? `Paid, ${failed} not` : "Paid") : "Cancelled";
          return <Badge tone={tone}>{label}</Badge>;
        },
      },
      {
        key: "actions",
        header: "",
        align: "right",
        minWidth: 210,
        hideable: false,
        render: (b) => (
          <div className="inline-flex items-center gap-1.5">
            <Button variant="secondary" size="sm" onClick={() => void downloadBatchFile(b)}>
              File
            </Button>
            {b.status === "prepared" && (
              <>
                <Button size="sm" onClick={() => setPayingBatch(b)}>
                  Mark paid
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setCancellingBatch(b)}>
                  Cancel
                </Button>
              </>
            )}
          </div>
        ),
      },
    ],
    [],
  );

  const advanceColumns = useMemo<DataGridColumn<StaffAdvance>[]>(
    () => [
      {
        key: "number",
        header: "Request",
        minWidth: 130,
        sortable: true,
        sortValue: (a) => a.number,
        render: (a) => (
          <Link to="/finance/expenditure" className="whitespace-nowrap font-mono font-medium text-accent hover:underline">
            {a.number}
          </Link>
        ),
      },
      {
        key: "holder",
        header: "Advanced to",
        minWidth: 180,
        sortable: true,
        sortValue: (a) => a.holder.toLowerCase(),
        render: (a) => <span>{a.holder}</span>,
      },
      {
        key: "paidOn",
        header: "Paid",
        minWidth: 110,
        sortable: true,
        sortValue: (a) => a.paidOn,
        render: (a) => <span className="whitespace-nowrap tabular-nums">{a.paidOn}</span>,
      },
      {
        key: "amount",
        header: "Amount",
        align: "right",
        minWidth: 110,
        sortable: true,
        sortValue: (a) => Number(a.amount || 0),
        render: (a) => <span className="whitespace-nowrap tabular-nums">{fmt(a.amount)}</span>,
      },
      {
        key: "retired",
        header: "Accounted for",
        align: "right",
        minWidth: 115,
        render: (a) => <span className="whitespace-nowrap tabular-nums">{fmt(a.retired)}</span>,
      },
      {
        key: "outstanding",
        header: "Outstanding",
        align: "right",
        minWidth: 115,
        sortable: true,
        sortValue: (a) => Number(a.outstanding || 0),
        render: (a) => {
          const overdue = Number(a.outstanding) > 0 && a.days > 30;
          return <span className={cn("whitespace-nowrap tabular-nums", overdue && "font-semibold text-danger")}>{fmt(a.outstanding)}</span>;
        },
      },
      {
        key: "days",
        header: "Days",
        align: "right",
        minWidth: 70,
        sortable: true,
        sortValue: (a) => (Number(a.outstanding) > 0 ? a.days : -1),
        render: (a) => <span className="whitespace-nowrap tabular-nums text-muted">{Number(a.outstanding) > 0 ? a.days : "-"}</span>,
      },
    ],
    [],
  );

  const whtColumns = useMemo<DataGridColumn<WhtRow>[]>(
    () => [
      {
        key: "paidOn",
        header: "Paid",
        minWidth: 105,
        sortable: true,
        sortValue: (r) => r.paidOn,
        render: (r) => <span className="whitespace-nowrap tabular-nums">{r.paidOn}</span>,
      },
      {
        key: "number",
        header: "Request",
        minWidth: 120,
        sortable: true,
        sortValue: (r) => r.number,
        render: (r) => <span className="whitespace-nowrap font-mono font-medium">{r.number}</span>,
      },
      {
        key: "supplier",
        header: "Supplier",
        minWidth: 180,
        sortable: true,
        sortValue: (r) => r.supplierName.toLowerCase(),
        render: (r) => <span>{r.supplierName}</span>,
      },
      {
        key: "tin",
        header: "TIN",
        minWidth: 120,
        render: (r) => <span className={cn("whitespace-nowrap font-mono text-xs", !r.supplierTin && "text-warn")}>{r.supplierTin || "Missing"}</span>,
      },
      {
        key: "gross",
        header: "Gross",
        align: "right",
        minWidth: 105,
        sortable: true,
        sortValue: (r) => Number(r.gross || 0),
        render: (r) => <span className="whitespace-nowrap tabular-nums">{fmt(r.gross)}</span>,
      },
      {
        key: "rate",
        header: "Rate",
        align: "right",
        minWidth: 70,
        render: (r) => <span className="whitespace-nowrap tabular-nums text-muted">{Number(r.whtRate)}%</span>,
      },
      {
        key: "withheld",
        header: "Withheld",
        align: "right",
        minWidth: 105,
        sortable: true,
        sortValue: (r) => Number(r.withheld || 0),
        render: (r) => <span className="whitespace-nowrap font-medium tabular-nums">{fmt(r.withheld)}</span>,
      },
      {
        key: "cert",
        header: "",
        align: "right",
        width: 115,
        hideable: false,
        render: (r) => (
          <Button variant="secondary" size="sm" disabled={certLoadingId === r.id} onClick={() => void openCertificate(r.id)}>
            {certLoadingId === r.id ? "Loading…" : "Certificate"}
          </Button>
        ),
      },
    ],
    [certLoadingId],
  );

  const tabItems = useMemo(
    () =>
      isFinance
        ? [
            { id: "suppliers", label: "Suppliers", badge: suppliersData?.suppliers.length },
            { id: "batches", label: "Payment batches", badge: readyRows.length || undefined },
            { id: "advances", label: "Staff advances", badge: advancesData?.open || undefined },
            { id: "withholding", label: "Withholding tax", badge: whtData?.rows.length || undefined },
          ]
        : [{ id: "suppliers", label: "Suppliers", badge: suppliersData?.suppliers.length }],
    [isFinance, suppliersData?.suppliers.length, readyRows.length, advancesData?.open, whtData?.rows.length],
  );

  return (
    <PageShell>
      <PageHeader
        icon={<Truck />}
        title="Suppliers & payables"
        badge={suppliersData?.company ? <Badge tone="neutral">{suppliersData.company}</Badge> : undefined}
        actions={
          <>
            {exportMenuItems.length > 0 && <ActionMenu label="Export" icon={<Download className="h-3.5 w-3.5" />} size="sm" items={exportMenuItems} />}
            {isFinance && (
              <Button size="sm" onClick={() => setEditingSupplier("new")}>
                <Plus className="h-3.5 w-3.5" aria-hidden /> Add supplier
              </Button>
            )}
          </>
        }
        tabs={<SectionTabs label="Payables views" items={tabItems} value={tab} onChange={(v) => setTab(v as PayablesTab)} />}
      />

      <PageBody flush>
        <StatStrip cols={isFinance ? 4 : 2} aria-label="Payables summary">
          <MetricTile
            label="Suppliers"
            value={String(suppliersData?.suppliers.length ?? "—")}
            hint={missingTinCount ? `${missingTinCount} active missing TIN` : "All active suppliers have TINs"}
            tone={missingTinCount > 0 ? "warn" : "accent"}
          />
          {isFinance ? (
            <>
              <MetricTile
                label="Ready for payment"
                value={cedis(readyTotal)}
                hint={`${readyRows.length} authorised request${readyRows.length === 1 ? "" : "s"}`}
                tone={readyRows.length > 0 ? "accent" : "default"}
              />
              <MetricTile
                label="Open staff advances"
                value={advancesData ? cedis(advancesData.outstanding) : "—"}
                hint={advancesData ? `${advancesData.open} open advance${advancesData.open === 1 ? "" : "s"}` : "Loading…"}
                tone={advancesData && advancesData.open > 0 ? "warn" : "ok"}
              />
              <MetricTile
                label={`WHT (${whtMonth})`}
                value={whtData ? cedis(whtData.totals.withheld) : "—"}
                hint={whtData ? `Due ${niceDate(whtData.dueOn)}` : "Loading…"}
              />
            </>
          ) : (
            <MetricTile label="Missing TIN" value={String(missingTinCount)} hint="Required on withholding certificates" tone={missingTinCount > 0 ? "warn" : "ok"} />
          )}
        </StatStrip>

        {tab === "suppliers" && (
          <>
            <FilterBar>
              <Input
                type="search"
                placeholder="Find a supplier by name or TIN"
                aria-label="Find a supplier"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-8 w-64 text-xs"
              />
              <label className="flex items-center gap-2 text-xs text-muted">
                <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} className="h-3.5 w-3.5 rounded border-border-strong" />
                Show inactive
              </label>
            </FilterBar>
            {suppliersQuery.error && <p className="px-5 py-3 text-sm text-danger md:px-6">{(suppliersQuery.error as Error).message}</p>}
            {suppliersQuery.isLoading ? (
              <p className="px-5 py-6 text-sm text-muted md:px-6">Loading suppliers…</p>
            ) : (
              <DataGrid
                id="payables-suppliers"
                flush
                columns={supplierColumns}
                rows={filteredSuppliers}
                rowKey={(s) => s.id}
                empty={
                  <EmptyState
                    compact
                    icon={<Truck />}
                    title={search.trim() ? "No matching suppliers" : "No suppliers yet"}
                    description={search.trim() ? "Try another name or TIN." : isFinance ? "Add suppliers you pay often to prefill TIN, payment route, and WHT." : "Finance adds suppliers to the company register."}
                    action={
                      isFinance && !search.trim() ? (
                        <Button size="sm" onClick={() => setEditingSupplier("new")}>
                          <Plus className="h-3.5 w-3.5" aria-hidden /> Add supplier
                        </Button>
                      ) : undefined
                    }
                  />
                }
              />
            )}
          </>
        )}

        {tab === "batches" && isFinance && (
          <>
            <FilterBar
              actions={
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
                  <Layers className="h-3.5 w-3.5" aria-hidden /> Make a batch{validTicked.length ? ` (${validTicked.length})` : ""}
                </Button>
              }
            >
              <span className="text-xs text-muted">
                Tick authorised requests to pay in one bank or mobile money upload. Centra never sends money itself.
              </span>
            </FilterBar>
            {batchesQuery.error && <p className="px-5 py-3 text-sm text-danger md:px-6">{(batchesQuery.error as Error).message}</p>}
            {batchesQuery.isLoading ? (
              <p className="px-5 py-6 text-sm text-muted md:px-6">Loading payment batches…</p>
            ) : (
              batchesData && (
                <>
                  <FlatSection title="Ready for payment" badge={<Badge tone="neutral">{readyRows.length}</Badge>}>
                    <DataGrid
                      id="payables-ready"
                      flush
                      columns={readyColumns}
                      rows={readyRows}
                      rowKey={(r) => r.id}
                      selectable={() => true}
                      selectedKeys={new Set(validTicked)}
                      onSelectedChange={(next) => setTicked(next)}
                      bulkActions={
                        <Button size="sm" onClick={() => setMakeBatchOpen(true)}>
                          Make a batch ({validTicked.length})
                        </Button>
                      }
                      empty={<EmptyState compact title="Nothing waiting for payment" description="Authorised expenditure requests appear here when ready to batch." />}
                    />
                  </FlatSection>
                  <FlatSection title="Payment batches" badge={<Badge tone="neutral">{batchesData.batches.length}</Badge>}>
                    <DataGrid
                      id="payables-batches"
                      flush
                      columns={batchColumns}
                      rows={batchesData.batches}
                      rowKey={(b) => b.id}
                      empty={<EmptyState compact title="No batches yet" description="Select ready requests above to prepare your first payment batch." />}
                    />
                  </FlatSection>
                </>
              )
            )}
          </>
        )}

        {tab === "advances" && isFinance && (
          <>
            <FilterBar>
              <span className="text-xs text-muted">
                {advancesData
                  ? advancesData.open
                    ? `GHS ${fmt(advancesData.outstanding)} on ${advancesData.open} advance${advancesData.open === 1 ? "" : "s"} still to be accounted for. Retire each one from its expenditure request.`
                    : "Every advance paid has been accounted for."
                  : "Advances paid to staff until accounted for with receipts or cash returned."}
              </span>
            </FilterBar>
            {advancesQuery.error && <p className="px-5 py-3 text-sm text-danger md:px-6">{(advancesQuery.error as Error).message}</p>}
            {advancesQuery.isLoading ? (
              <p className="px-5 py-6 text-sm text-muted md:px-6">Loading staff advances…</p>
            ) : (
              advancesData && (
                <DataGrid
                  id="payables-advances"
                  flush
                  columns={advanceColumns}
                  rows={advancesData.advances}
                  rowKey={(a) => a.id}
                  empty={<EmptyState compact title="No staff advances" description="Paid staff advances appear here until retired." />}
                />
              )
            )}
          </>
        )}

        {tab === "withholding" && isFinance && (
          <>
            <FilterBar>
              <div className="flex items-center gap-2">
                <label htmlFor="payables-wht-month" className="text-xs font-medium text-muted">
                  Month
                </label>
                <Input id="payables-wht-month" type="month" value={whtMonth} onChange={(e) => setWhtMonth(e.target.value)} className="h-8 w-40 text-xs" />
              </div>
              {whtData && (
                <span className="text-xs text-muted">
                  {whtData.rows.length
                    ? `GHS ${fmt(whtData.totals.withheld)} withheld from ${whtData.rows.length} payment${whtData.rows.length === 1 ? "" : "s"} · File & pay GRA by ${niceDate(whtData.dueOn)}.${whtData.missingTin ? ` ${whtData.missingTin} missing TIN.` : ""}`
                    : "Nothing withheld in this month."}
                </span>
              )}
            </FilterBar>
            {whtQuery.error && <p className="px-5 py-3 text-sm text-danger md:px-6">{(whtQuery.error as Error).message}</p>}
            {whtQuery.isLoading ? (
              <p className="px-5 py-6 text-sm text-muted md:px-6">Loading withholding tax…</p>
            ) : (
              whtData && (
                <DataGrid
                  id="payables-wht"
                  flush
                  columns={whtColumns}
                  rows={whtData.rows}
                  rowKey={(r) => r.id}
                  empty={<EmptyState compact title="No withholding tax this month" description="Withholding deducted from supplier payments will appear here with GRA certificates." />}
                />
              )
            )}
          </>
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
          <MakeBatchStepModal
            open={makeBatchOpen}
            onOpenChange={setMakeBatchOpen}
            selectedRows={selectedReadyRows}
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
      </PageBody>
    </PageShell>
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

  const close = () => {
    setSeededKey("");
    onClose();
  };

  return (
    <Dialog
      open={open}
      size="lg"
      onOpenChange={(next) => {
        if (!next && !mutation.isPending) close();
      }}
      title={existing ? `Edit ${existing.name}` : "Add a supplier"}
      description="Shared across all units under this legal company."
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="supplier-form" loading={mutation.isPending}>
            {existing ? "Save changes" : "Add supplier"}
          </Button>
        </>
      }
    >
      <form id="supplier-form" onSubmit={submit} className="grid gap-4">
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

        <h3 className="border-t border-border pt-3 text-xs font-semibold uppercase tracking-wide text-muted">Bank</h3>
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

        <h3 className="border-t border-border pt-3 text-xs font-semibold uppercase tracking-wide text-muted">Mobile money</h3>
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
      </form>
    </Dialog>
  );
}

function MakeBatchStepModal({
  open,
  onOpenChange,
  selectedRows,
  unitId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedRows: ReadyToPay[];
  unitId: string;
  onCreated: (batch: PaymentBatch) => void;
}) {
  const [method, setMethod] = useState<BatchMethod>("bank");
  const [payOn, setPayOn] = useState(accraToday);
  const [note, setNote] = useState("");
  const [submitError, setSubmitError] = useState("");

  const expenseIds = useMemo(() => selectedRows.map((r) => r.id), [selectedRows]);
  const totalBeforeWht = useMemo(() => selectedRows.reduce((s, r) => s + Number(r.amount || 0), 0), [selectedRows]);

  const mutation = useMutation({
    mutationFn: () =>
      api("POST /api/batches", {
        body: { method, payOn, note: note.trim(), expenseIds },
        unit: unitId,
      }),
    onSuccess: (made) => {
      onOpenChange(false);
      setNote("");
      setSubmitError("");
      onCreated(made);
    },
    onError: (e) => setSubmitError((e as Error).message),
  });

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setPayOn(accraToday());
      setNote("");
      setSubmitError("");
    }
    onOpenChange(next);
  };

  const steps: StepModalStep[] = [
    {
      id: "method",
      title: "Method & Requests",
      subtitle: "Confirm the selected expenditure requests and choose bank transfer or mobile money.",
      content: (
        <div className="grid gap-4">
          <Field label="Payment method" htmlFor="batch-method">
            <Select id="batch-method" value={method} onChange={(e) => setMethod(e.target.value as BatchMethod)}>
              <option value="bank">Bank transfer (bulk upload)</option>
              <option value="momo">Mobile money (bulk disbursement)</option>
            </Select>
          </Field>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-xs">
              <thead className="border-b border-border bg-surface-2/50 text-left text-muted">
                <tr>
                  <th className="px-3 py-2 font-medium">Request</th>
                  <th className="px-3 py-2 font-medium">Payee</th>
                  <th className="px-3 py-2 text-right font-medium">WHT</th>
                  <th className="px-3 py-2 text-right font-medium">Gross (GHS)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {selectedRows.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap px-3 py-2 font-mono font-medium">{r.number}</td>
                    <td className="px-3 py-2">{r.payee}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted">{Number(r.whtRate) ? `${r.whtRate}%` : "-"}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums">{fmt(r.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ),
      validate: () => (expenseIds.length === 0 ? "Select at least one request to include in the batch." : null),
    },
    {
      id: "schedule",
      title: "Date & Reference",
      subtitle: "Set the payment date and an optional note for the batch.",
      content: (
        <div className="grid gap-4">
          <Field label="Payment date *" htmlFor="batch-payon">
            <Input id="batch-payon" type="date" required value={payOn} onChange={(e) => setPayOn(e.target.value)} />
          </Field>
          <Field label="Note (optional)" htmlFor="batch-note">
            <Input id="batch-note" maxLength={200} placeholder="e.g. Friday supplier run" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
      ),
      validate: () => (!payOn ? "Choose a payment date." : null),
    },
    {
      id: "review",
      title: "Review & Create",
      subtitle: "Withholding is calculated from each supplier's details when the batch is created.",
      content: (
        <div className="grid gap-4">
          <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2 rounded-lg border border-border bg-surface-2/40 p-4 text-xs">
            <dt className="text-muted">Payment method</dt>
            <dd className="font-medium text-text">{method === "bank" ? "Bank transfer (bulk upload)" : "Mobile money (bulk disbursement)"}</dd>
            <dt className="text-muted">Payment date</dt>
            <dd className="font-medium tabular-nums text-text">{payOn}</dd>
            <dt className="text-muted">Requests included</dt>
            <dd className="font-medium tabular-nums text-text">{expenseIds.length}</dd>
            <dt className="text-muted">Gross total</dt>
            <dd className="font-semibold tabular-nums text-text">GHS {fmt(totalBeforeWht)}</dd>
            {note.trim() && (
              <>
                <dt className="text-muted">Note</dt>
                <dd className="text-text">{note.trim()}</dd>
              </>
            )}
          </dl>
          {submitError && (
            <p role="alert" className="text-sm text-danger">
              {submitError}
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
      title="Make a payment batch"
      description={`${expenseIds.length} request${expenseIds.length === 1 ? "" : "s"} · GHS ${fmt(totalBeforeWht)} before withholding.`}
      size="lg"
      steps={steps}
      onFinish={async () => {
        setSubmitError("");
        await mutation.mutateAsync().catch(() => undefined);
      }}
      finishLabel="Create payment batch"
      loading={mutation.isPending}
    />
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
      size="sm"
      onOpenChange={(next) => !next && !mutation.isPending && onClose()}
      title={batch ? `Mark ${batch.number} paid?` : ""}
      description={
        batch
          ? `Only once the bank or MoMo portal confirms the payments went out. Each request is marked paid on ${batch.payOn} with ${batch.number} as its voucher, with its withholding recorded.`
          : ""
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button onClick={() => mutation.mutate()} loading={mutation.isPending}>
            Mark paid
          </Button>
        </>
      }
    >
      <p className="text-sm text-muted">
        This will mark {batch?.count ?? 0} payment{batch?.count === 1 ? "" : "s"} totalling <strong className="text-text tabular-nums">GHS {fmt(batch?.total)}</strong> as paid.
      </p>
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
      size="sm"
      onOpenChange={(next) => !next && !mutation.isPending && onClose()}
      title={batch ? `Cancel ${batch.number}?` : ""}
      description="Its requests go back to waiting for payment and can go into another batch. Cancel only if the file was not sent to the bank."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={mutation.isPending}>
            Keep batch
          </Button>
          <Button variant="danger" onClick={() => mutation.mutate()} loading={mutation.isPending}>
            Cancel batch
          </Button>
        </>
      }
    >
      <p className="text-sm text-muted">Requests in {batch?.number} will return to the Ready for payment queue.</p>
    </Dialog>
  );
}

function WhtCertificateDialog({ certificate, company, onClose }: { certificate: WhtCertificate | null; company: string; onClose: () => void }) {
  return (
    <Dialog
      open={Boolean(certificate)}
      size="lg"
      onOpenChange={(next) => !next && onClose()}
      title="Withholding tax credit certificate"
      description="Tax deducted at source from a payment to the supplier named below, under the Income Tax Act, 2015 (Act 896)."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button onClick={() => window.print()}>
            <Printer className="h-3.5 w-3.5" aria-hidden /> Print / Save PDF
          </Button>
        </>
      }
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
                  <td className="whitespace-nowrap py-2 pr-3 text-right font-medium tabular-nums">{fmt(certificate.withheld)}</td>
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
        </div>
      )}
    </Dialog>
  );
}

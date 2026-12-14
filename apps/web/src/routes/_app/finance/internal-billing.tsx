import { RECHARGE_STATUS_LABEL, type InternalRecharge, type RechargePreviewGroup, type RechargeStatus } from "@finance-desk/contracts";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, ArrowRight, CheckCircle2, Download, Eye, FileSpreadsheet, ReceiptText, Send, Settings2 } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { EmptyState, FilterBar, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { atLeast } from "@/lib/access";
import { api } from "@/lib/api";
import { exportCsv } from "@/lib/export";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/finance/internal-billing")({ component: InternalBillingPage });

function currentMonthIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function formatMonth(m: string): string {
  return new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

function formatGhs(pesewas: number): string {
  const amount = pesewas / 100;
  return `GHS ${amount.toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function rechargeTone(status: RechargeStatus): "neutral" | "warn" | "ok" {
  if (status === "settled") return "ok";
  if (status === "issued") return "warn";
  return "neutral";
}

function InternalBillingPage() {
  const unit = useCurrentUnit();
  const me = useMe().data;
  const qc = useQueryClient();
  const [month, setMonth] = useState(currentMonthIso);
  const [hoursInput, setHoursInput] = useState("160");
  const [inspecting, setInspecting] = useState<InternalRecharge | null>(null);

  const isFinance = Boolean(
    atLeast(unit, "finance") || me?.units.some((u) => u.role === "finance" || u.role === "admin"),
  );

  const settingsQuery = useQuery({
    queryKey: ["timesheets", "settings", unit?.id],
    queryFn: () => api("GET /api/timesheets/settings", { query: { entityId: unit?.id }, unit: unit?.id }),
    enabled: Boolean(unit) && isFinance,
  });

  useEffect(() => {
    if (settingsQuery.data?.standardMonthlyHours) {
      setHoursInput(String(settingsQuery.data.standardMonthlyHours));
    }
  }, [settingsQuery.data?.standardMonthlyHours]);

  const previewQuery = useQuery({
    queryKey: ["timesheets", "recharges", "preview", month, unit?.id],
    queryFn: () => api("GET /api/timesheets/recharges/preview", { query: { month }, unit: unit?.id }),
    enabled: isFinance,
    placeholderData: keepPreviousData,
  });

  const listQuery = useQuery({
    queryKey: ["timesheets", "recharges", "list", month, unit?.id],
    queryFn: () => api("GET /api/timesheets/recharges", { query: { month }, unit: unit?.id }),
    enabled: isFinance,
    placeholderData: keepPreviousData,
  });

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: ["timesheets", "recharges"] });
    void qc.invalidateQueries({ queryKey: ["timesheets", "settings"] });
  };

  const saveSettingsMut = useMutation({
    mutationFn: () =>
      api("PUT /api/timesheets/settings", {
        body: { entityId: unit?.id, standardMonthlyHours: Number(hoursInput) },
        unit: unit?.id,
      }),
    onSuccess: (res) => {
      toast(`Standard monthly hours for ${res.entityName} updated to ${res.standardMonthlyHours}h.`);
      invalidateAll();
    },
    onError: (e: Error) => toast(e.message, "warn"),
  });

  const generateMut = useMutation({
    mutationFn: (group: RechargePreviewGroup) =>
      api("POST /api/timesheets/recharges/generate", {
        body: {
          month,
          lendingEntityId: group.lendingEntityId,
          borrowingEntityId: group.borrowingEntityId,
          notes: "",
        },
        unit: unit?.id,
      }),
    onSuccess: (created) => {
      toast(`Generated internal recharge ${created.reference} (${formatGhs(created.totalPesewas)}).`);
      invalidateAll();
    },
    onError: (e: Error) => toast(e.message, "warn"),
  });

  const statusMut = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "issued" | "settled" }) =>
      api("POST /api/timesheets/recharges/:id/status", {
        params: { id },
        body: { status },
        unit: unit?.id,
      }),
    onSuccess: (updated) => {
      toast(`${updated.reference} marked as ${RECHARGE_STATUS_LABEL[updated.status].toLowerCase()}.`);
      if (inspecting?.id === updated.id) setInspecting(updated);
      invalidateAll();
    },
    onError: (e: Error) => toast(e.message, "warn"),
  });

  const onSaveSettings = (e: FormEvent) => {
    e.preventDefault();
    saveSettingsMut.mutate();
  };

  const rechargeColumns = useMemo<DataGridColumn<InternalRecharge>[]>(
    () => [
      {
        key: "reference",
        header: "Reference",
        minWidth: 140,
        sortable: true,
        sortValue: (r) => r.reference,
        render: (r) => <span className="whitespace-nowrap font-mono font-medium">{r.reference}</span>,
      },
      {
        key: "pair",
        header: "Lending → Borrowing",
        minWidth: 240,
        render: (r) => (
          <span>
            <span>{r.lendingEntityName}</span>
            <span className="mx-1.5 text-muted">→</span>
            <span className="font-medium">{r.borrowingEntityName}</span>
          </span>
        ),
      },
      {
        key: "hours",
        header: "Hours",
        align: "right",
        minWidth: 95,
        sortable: true,
        sortValue: (r) => r.totalHours,
        render: (r) => <span className="whitespace-nowrap font-mono tabular-nums">{r.totalHours.toFixed(2)}h</span>,
      },
      {
        key: "total",
        header: "Total (GHS)",
        align: "right",
        minWidth: 125,
        sortable: true,
        sortValue: (r) => r.totalPesewas,
        render: (r) => <span className="whitespace-nowrap font-mono font-medium tabular-nums">{formatGhs(r.totalPesewas)}</span>,
      },
      {
        key: "status",
        header: "Status",
        minWidth: 110,
        render: (r) => <Badge tone={rechargeTone(r.status)}>{RECHARGE_STATUS_LABEL[r.status]}</Badge>,
      },
      {
        key: "actions",
        header: "",
        align: "right",
        minWidth: 210,
        hideable: false,
        render: (r) => (
          <div className="inline-flex items-center gap-1.5">
            <Button size="sm" variant="ghost" onClick={() => setInspecting(r)}>
              <Eye className="h-3.5 w-3.5" /> Details
            </Button>
            {r.status === "draft" && (
              <Button size="sm" variant="secondary" disabled={statusMut.isPending} onClick={() => statusMut.mutate({ id: r.id, status: "issued" })}>
                <Send className="h-3.5 w-3.5" /> Issue
              </Button>
            )}
            {r.status === "issued" && (
              <Button size="sm" disabled={statusMut.isPending} onClick={() => statusMut.mutate({ id: r.id, status: "settled" })}>
                <CheckCircle2 className="h-3.5 w-3.5" /> Mark settled
              </Button>
            )}
          </div>
        ),
      },
    ],
    [statusMut],
  );

  const exportAllCsv = async () => {
    const recharges = listQuery.data?.recharges ?? [];
    if (recharges.length === 0) {
      toast("No internal recharges to export for this month.", "warn");
      return;
    }
    try {
      const rows = recharges.flatMap((r) =>
        r.lineItems.length > 0
          ? r.lineItems.map((li) => [
              r.reference,
              r.month,
              r.lendingEntityName,
              r.borrowingEntityName,
              RECHARGE_STATUS_LABEL[r.status],
              li.employeeName,
              li.costCenter,
              li.hours,
              `${li.salarySharePct}%`,
              Number((li.amountPesewas / 100).toFixed(2)),
            ])
          : [[r.reference, r.month, r.lendingEntityName, r.borrowingEntityName, RECHARGE_STATUS_LABEL[r.status], "", "", r.totalHours, "", Number((r.totalPesewas / 100).toFixed(2))]],
      );
      const msg = await exportCsv(
        `Internal-Recharges-${month}`,
        ["Reference", "Month", "Lending Company", "Borrowing Company", "Status", "Staff", "Cost Center", "Hours", "Salary Share %", "Amount (GHS)"],
        rows,
        { unit },
      );
      toast(msg);
    } catch (e) {
      toast((e as Error).message, "warn");
    }
  };

  if (unit && !isFinance) {
    return (
      <PageShell>
        <PageHeader icon={<ReceiptText />} title="Internal Billing & Cost Center Recharges" />
        <PageBody maxWidth="3xl" className="py-12">
          <EmptyState icon={<ReceiptText />} title="Finance access required" description="This page requires Finance or Admin access." />
        </PageBody>
      </PageShell>
    );
  }

  const groups = previewQuery.data?.groups ?? [];
  const recharges = listQuery.data?.recharges ?? [];
  const totalUnbilledPesewas = groups.reduce((acc, g) => acc + g.totalPesewas, 0);
  const totalBilledPesewas = recharges.reduce((acc, r) => acc + r.totalPesewas, 0);
  const stdHours = settingsQuery.data?.standardMonthlyHours ?? Number(hoursInput || 160);

  return (
    <PageShell>
      <PageHeader
        icon={<ReceiptText />}
        title="Internal billing"
        subtitle="Recharge approved cross-subsidiary staff hours between group companies using proportional salary shares. Raw salaries are never exposed."
        actions={
          <Button variant="secondary" size="sm" onClick={() => void exportAllCsv()} disabled={recharges.length === 0}>
            <Download className="h-3.5 w-3.5" aria-hidden /> Export CSV
          </Button>
        }
      />

      <PageBody flush>
        <StatStrip cols={3} aria-label="Internal billing summary">
          <MetricTile
            label={`Unbilled cross-subsidiary (${formatMonth(month)})`}
            value={formatGhs(totalUnbilledPesewas)}
            hint={`${groups.length} company pair${groups.length === 1 ? "" : "s"} ready to recharge`}
            tone={totalUnbilledPesewas > 0 ? "warn" : "default"}
          />
          <MetricTile
            label={`Generated recharges (${formatMonth(month)})`}
            value={formatGhs(totalBilledPesewas)}
            hint={`${recharges.length} recharge${recharges.length === 1 ? "" : "s"} recorded`}
            tone="accent"
          />
          <MetricTile
            label="Standard monthly basis"
            value={`${stdHours}h`}
            hint={settingsQuery.data?.entityName || unit?.name || "Current entity"}
          />
        </StatStrip>

        <FilterBar
          actions={
            <form onSubmit={onSaveSettings} className="flex flex-wrap items-center gap-2">
              <label htmlFor="ib-std-hours" className="flex items-center gap-1.5 text-xs font-medium text-muted">
                <Settings2 className="h-3.5 w-3.5" aria-hidden /> Standard hrs/mo
              </label>
              <Input
                id="ib-std-hours"
                type="number"
                step="1"
                min="1"
                max="744"
                value={hoursInput}
                onChange={(e) => setHoursInput(e.target.value)}
                className="h-8 w-20 text-xs tabular-nums"
              />
              <Button type="submit" size="sm" variant="secondary" loading={saveSettingsMut.isPending}>
                Save
              </Button>
            </form>
          }
        >
          <div className="flex items-center gap-2">
            <label htmlFor="ib-month" className="text-xs font-medium text-muted">
              Month
            </label>
            <Input id="ib-month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="h-8 w-40 text-xs" />
          </div>
        </FilterBar>

        {/* Unbilled Cross-Subsidiary Hours Preview */}
        <FlatSection title={`Unbilled cross-subsidiary hours · ${formatMonth(month)}`} badge={<Badge tone="neutral">{groups.length}</Badge>}>
          {previewQuery.error && <p className="px-5 py-3 text-sm text-danger md:px-6">{previewQuery.error.message}</p>}
          {previewQuery.isLoading && !previewQuery.data ? (
            <p className="px-5 py-6 text-sm text-muted md:px-6">Calculating unbilled cross-subsidiary hours…</p>
          ) : groups.length === 0 ? (
            <div className="px-5 py-6 md:px-6">
              <EmptyState compact title="No unbilled cross-subsidiary hours" description={`No unbilled approved cross-subsidiary hours found for ${formatMonth(month)}.`} />
            </div>
          ) : (
            <div className="divide-y divide-border bg-surface">
              {groups.map((group) => (
                <div key={`${group.lendingEntityId}-${group.borrowingEntityId}`} className="px-5 py-4 md:px-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-text">
                        <span>{group.lendingEntityName}</span>
                        <ArrowRight className="h-3.5 w-3.5 text-muted" aria-hidden />
                        <span>{group.borrowingEntityName}</span>
                      </div>
                      <p className="mt-0.5 text-xs text-muted">
                        {group.totalHours.toFixed(2)}h · {group.totalSalarySharePct.toFixed(2)}% of {group.standardMonthlyHours}h/mo basis · {group.entryCount} entr{group.entryCount === 1 ? "y" : "ies"}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-base font-semibold tabular-nums text-text">{formatGhs(group.totalPesewas)}</span>
                      <Button size="sm" loading={generateMut.isPending} onClick={() => generateMut.mutate(group)}>
                        <ReceiptText className="h-3.5 w-3.5" aria-hidden /> Generate recharge
                      </Button>
                    </div>
                  </div>

                  {group.missingSalaryCount > 0 && (
                    <div className="mt-3 flex items-start gap-2 border-l-2 border-warn bg-warn-bg/40 px-3 py-2 text-xs text-warn">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                      <span>
                        {group.missingSalaryCount} employee{group.missingSalaryCount === 1 ? " has" : "s have"} no active basic salary recorded in HR Pay yet; their line amount is GHS 0.00 until HR records compensation.
                      </span>
                    </div>
                  )}

                  <div className="mt-4 grid gap-4 lg:grid-cols-2">
                    <div className="overflow-x-auto border-t border-border pt-2">
                      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">Cost center breakdown</p>
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border text-left text-muted">
                            <th className="py-1.5 pr-3 font-medium">Cost center</th>
                            <th className="py-1.5 pr-3 text-right font-medium">Hours</th>
                            <th className="py-1.5 pr-3 text-right font-medium">% Share</th>
                            <th className="py-1.5 text-right font-medium">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/60">
                          {group.costCenters.map((cc) => (
                            <tr key={cc.costCenter}>
                              <td className="py-1.5 pr-3 font-medium">{cc.costCenter}</td>
                              <td className="py-1.5 pr-3 text-right font-mono tabular-nums">{cc.hours.toFixed(2)}h</td>
                              <td className="py-1.5 pr-3 text-right font-mono tabular-nums">{cc.salarySharePct.toFixed(2)}%</td>
                              <td className="py-1.5 text-right font-mono font-medium tabular-nums">{formatGhs(cc.amountPesewas)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="border-t border-border pt-2">
                      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">Staff allocation</p>
                      <div className="divide-y divide-border/60 text-xs">
                        {group.lineItems.map((li) => (
                          <div key={`${li.employeeId}-${li.costCenter}`} className="flex items-center justify-between gap-2 py-1.5">
                            <div className="min-w-0 truncate">
                              <span className="font-medium">{li.employeeName}</span>
                              <span className="ml-1.5 text-muted">({li.costCenter})</span>
                              {li.hasSalary === false && (
                                <Badge tone="warn" className="ml-2">
                                  No salary set
                                </Badge>
                              )}
                            </div>
                            <div className="whitespace-nowrap font-mono tabular-nums text-muted">
                              {li.hours.toFixed(2)}h · {li.salarySharePct.toFixed(2)}% · <span className="font-medium text-text">{formatGhs(li.amountPesewas)}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </FlatSection>

        {/* Internal Recharges Register */}
        <FlatSection
          icon={<FileSpreadsheet />}
          title={`Internal recharges · ${formatMonth(month)}`}
          badge={<Badge tone="neutral">{recharges.length}</Badge>}
        >
          {listQuery.error && <p className="px-5 py-3 text-sm text-danger md:px-6">{listQuery.error.message}</p>}
          {listQuery.isLoading && !listQuery.data ? (
            <p className="px-5 py-6 text-sm text-muted md:px-6">Loading internal recharges…</p>
          ) : (
            <DataGrid
              id="internal-recharges"
              flush
              columns={rechargeColumns}
              rows={recharges}
              rowKey={(r) => r.id}
              onRowOpen={(r) => setInspecting(r)}
              empty={<EmptyState compact title="No internal recharges yet" description={`No internal recharges generated for ${formatMonth(month)} yet.`} />}
            />
          )}
        </FlatSection>

        {/* Recharge Detail Dialog */}
        {inspecting && (
          <Dialog
            open
            size="lg"
            onOpenChange={(open) => !open && setInspecting(null)}
            title={`${inspecting.reference} · ${formatMonth(inspecting.month)}`}
            description={`${inspecting.lendingEntityName} → ${inspecting.borrowingEntityName} (${inspecting.standardMonthlyHours}h/mo basis)`}
            footer={
              <>
                <Button size="sm" variant="ghost" onClick={() => setInspecting(null)}>
                  Close
                </Button>
                <div className="flex items-center gap-2">
                  {inspecting.status === "draft" && (
                    <Button size="sm" variant="secondary" loading={statusMut.isPending} onClick={() => statusMut.mutate({ id: inspecting.id, status: "issued" })}>
                      <Send className="h-3.5 w-3.5" /> Issue
                    </Button>
                  )}
                  {inspecting.status === "issued" && (
                    <Button size="sm" loading={statusMut.isPending} onClick={() => statusMut.mutate({ id: inspecting.id, status: "settled" })}>
                      <CheckCircle2 className="h-3.5 w-3.5" /> Mark settled
                    </Button>
                  )}
                </div>
              </>
            }
          >
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-2/50 px-4 py-3 text-sm">
                <div>
                  <p className="text-xs text-muted">Status</p>
                  <Badge tone={rechargeTone(inspecting.status)} className="mt-0.5">
                    {RECHARGE_STATUS_LABEL[inspecting.status]}
                  </Badge>
                </div>
                <div className="text-right">
                  <p className="text-xs text-muted">Total recharge ({inspecting.totalHours.toFixed(2)}h)</p>
                  <p className="text-base font-semibold tabular-nums">{formatGhs(inspecting.totalPesewas)}</p>
                </div>
              </div>

              <div className="overflow-x-auto rounded-md border border-border">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border bg-surface-2/50 text-left text-muted">
                      <th className="px-3 py-2 font-medium">Staff</th>
                      <th className="px-3 py-2 font-medium">Cost center</th>
                      <th className="px-3 py-2 text-right font-medium">Hours</th>
                      <th className="px-3 py-2 text-right font-medium">% Salary share</th>
                      <th className="px-3 py-2 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {inspecting.lineItems.map((li) => (
                      <tr key={`${li.employeeId}-${li.costCenter}`}>
                        <td className="px-3 py-2 font-medium">{li.employeeName}</td>
                        <td className="px-3 py-2 text-muted">{li.costCenter}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{li.hours.toFixed(2)}h</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{li.salarySharePct.toFixed(2)}%</td>
                        <td className="px-3 py-2 text-right font-mono font-medium tabular-nums">{formatGhs(li.amountPesewas)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </Dialog>
        )}
      </PageBody>
    </PageShell>
  );
}

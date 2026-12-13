import { RECHARGE_STATUS_LABEL, type InternalRecharge, type RechargePreviewGroup, type RechargeStatus } from "@finance-desk/contracts";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, ArrowRight, CheckCircle2, Download, Eye, FileSpreadsheet, ReceiptText, Send, Settings2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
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
      <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
        <p className="text-xs font-medium uppercase tracking-wide text-muted">Finance · Internal Billing</p>
        <h1 className="text-2xl font-semibold">Internal Billing & Cost Center Recharges</h1>
        <p className="mt-2 text-sm text-muted">This page requires Finance or Admin access.</p>
      </div>
    );
  }

  const groups = previewQuery.data?.groups ?? [];
  const recharges = listQuery.data?.recharges ?? [];
  const totalUnbilledPesewas = groups.reduce((acc, g) => acc + g.totalPesewas, 0);
  const totalBilledPesewas = recharges.reduce((acc, r) => acc + r.totalPesewas, 0);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Finance · Internal Billing</p>
          <h1 className="text-2xl font-semibold">Internal Billing & Cost Center Recharges</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            Recharge approved cross-subsidiary staff hours between group companies using each employee&apos;s proportional share of monthly salary. Raw salary figures are never exposed on recharges.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Input type="month" aria-label="Billing month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="w-44" />
          <Button variant="secondary" onClick={exportAllCsv} disabled={recharges.length === 0}>
            <Download className="h-4 w-4" /> Export CSV
          </Button>
        </div>
      </div>

      {/* Top KPI + Standard Monthly Hours Setting */}
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        <Card>
          <CardBody>
            <p className="text-xs font-medium uppercase tracking-wide text-muted">Unbilled cross-subsidiary ({formatMonth(month)})</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{formatGhs(totalUnbilledPesewas)}</p>
            <p className="mt-0.5 text-xs text-muted">
              {groups.length} company pair{groups.length === 1 ? "" : "s"} ready to recharge
            </p>
          </CardBody>
        </Card>

        <Card>
          <CardBody>
            <p className="text-xs font-medium uppercase tracking-wide text-muted">Generated recharges ({formatMonth(month)})</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{formatGhs(totalBilledPesewas)}</p>
            <p className="mt-0.5 text-xs text-muted">
              {recharges.length} recharge{recharges.length === 1 ? "" : "s"} recorded
            </p>
          </CardBody>
        </Card>

        <Card>
          <CardBody>
            <form onSubmit={onSaveSettings} className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted">
                  <Settings2 className="h-3.5 w-3.5" /> Standard monthly hours
                </span>
                <span className="truncate text-xs text-muted">{settingsQuery.data?.entityName || unit?.name}</span>
              </div>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  step="1"
                  min="1"
                  max="744"
                  aria-label="Standard monthly hours"
                  value={hoursInput}
                  onChange={(e) => setHoursInput(e.target.value)}
                  className="h-9"
                />
                <Button type="submit" size="sm" variant="secondary" disabled={saveSettingsMut.isPending}>
                  {saveSettingsMut.isPending ? "Saving..." : "Save"}
                </Button>
              </div>
            </form>
          </CardBody>
        </Card>
      </div>

      {/* Unbilled Cross-Subsidiary Hours Preview */}
      <section className="mt-8">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">Unbilled Cross-Subsidiary Hours</h2>
            <p className="text-sm text-muted">Approved cross-subsidiary timesheets in {formatMonth(month)} grouped by lending and borrowing company.</p>
          </div>
        </div>

        {previewQuery.error && <p className="mb-3 text-sm text-danger">{previewQuery.error.message}</p>}

        {previewQuery.isLoading && !previewQuery.data ? (
          <Card>
            <CardBody>
              <p className="text-sm text-muted">Calculating unbilled cross-subsidiary hours...</p>
            </CardBody>
          </Card>
        ) : groups.length === 0 ? (
          <Card>
            <CardBody>
              <p className="text-sm text-muted">No unbilled approved cross-subsidiary hours found for {formatMonth(month)}.</p>
            </CardBody>
          </Card>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {groups.map((group) => (
              <Card key={`${group.lendingEntityId}-${group.borrowingEntityId}`}>
                <CardHeader>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-base font-semibold">
                      <span>{group.lendingEntityName}</span>
                      <ArrowRight className="h-4 w-4 text-muted" />
                      <span>{group.borrowingEntityName}</span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted">
                      {group.totalHours.toFixed(2)}h · {group.totalSalarySharePct.toFixed(2)}% of {group.standardMonthlyHours}h/mo basis · {group.entryCount} entr{group.entryCount === 1 ? "y" : "ies"}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-lg font-semibold tabular-nums">{formatGhs(group.totalPesewas)}</p>
                  </div>
                </CardHeader>

                <CardBody className="space-y-4">
                  {group.missingSalaryCount > 0 && (
                    <div className="flex items-start gap-2 rounded-lg border border-warn/40 bg-warn-bg px-3 py-2 text-xs text-warn">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>
                        {group.missingSalaryCount} employee{group.missingSalaryCount === 1 ? " has" : "s have"} no active basic salary recorded in HR Pay yet; their line amount is GHS 0.00 until HR records compensation.
                      </span>
                    </div>
                  )}

                  {/* Cost center breakdown */}
                  <div>
                    <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted">Cost center breakdown</p>
                    <div className="overflow-x-auto rounded-md border border-border">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border bg-surface-2 text-left text-muted">
                            <th className="px-3 py-2 font-medium">Cost center</th>
                            <th className="px-3 py-2 text-right font-medium">Hours</th>
                            <th className="px-3 py-2 text-right font-medium">% Salary share</th>
                            <th className="px-3 py-2 text-right font-medium">Amount</th>
                          </tr>
                        </thead>
                        <tbody>
                          {group.costCenters.map((cc) => (
                            <tr key={cc.costCenter} className="border-t border-border">
                              <td className="px-3 py-2 font-medium">{cc.costCenter}</td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums">{cc.hours.toFixed(2)}h</td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums">{cc.salarySharePct.toFixed(2)}%</td>
                              <td className="px-3 py-2 text-right font-mono font-medium tabular-nums">{formatGhs(cc.amountPesewas)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Staff line items (privacy-safe: no raw salary) */}
                  <div>
                    <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted">Staff allocation</p>
                    <div className="space-y-1.5">
                      {group.lineItems.map((li) => (
                        <div key={`${li.employeeId}-${li.costCenter}`} className="flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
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

                  <div className="flex justify-end pt-1">
                    <Button disabled={generateMut.isPending} onClick={() => generateMut.mutate(group)}>
                      <ReceiptText className="h-4 w-4" />
                      {generateMut.isPending ? "Generating..." : "Generate Internal Recharge"}
                    </Button>
                  </div>
                </CardBody>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* Internal Recharges Table */}
      <section className="mt-8">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileSpreadsheet className="h-4 w-4 text-muted" />
              Internal Recharges · {formatMonth(month)}
            </CardTitle>
            <span className="text-sm text-muted">
              {recharges.length} record{recharges.length === 1 ? "" : "s"}
            </span>
          </CardHeader>
          <CardBody className="p-0">
            {listQuery.error && <p className="px-5 py-4 text-sm text-danger">{listQuery.error.message}</p>}
            {listQuery.isLoading && !listQuery.data ? (
              <p className="px-5 py-6 text-sm text-muted">Loading internal recharges...</p>
            ) : recharges.length === 0 ? (
              <p className="px-5 py-6 text-sm text-muted">No internal recharges generated for {formatMonth(month)} yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted">
                      <th className="px-5 py-3 font-medium">Reference</th>
                      <th className="px-4 py-3 font-medium">Lending → Borrowing</th>
                      <th className="px-4 py-3 text-right font-medium">Hours</th>
                      <th className="px-4 py-3 text-right font-medium">Total (GHS)</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-5 py-3 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recharges.map((r) => (
                      <tr key={r.id} className="border-t border-border">
                        <td className="whitespace-nowrap px-5 py-3 font-mono font-medium">{r.reference}</td>
                        <td className="px-4 py-3">
                          <span>{r.lendingEntityName}</span>
                          <span className="mx-1.5 text-muted">→</span>
                          <span className="font-medium">{r.borrowingEntityName}</span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-mono tabular-nums">{r.totalHours.toFixed(2)}h</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-medium tabular-nums">{formatGhs(r.totalPesewas)}</td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <Badge tone={rechargeTone(r.status)}>{RECHARGE_STATUS_LABEL[r.status]}</Badge>
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button size="sm" variant="ghost" onClick={() => setInspecting(r)}>
                              <Eye className="h-3.5 w-3.5" /> Details
                            </Button>
                            {r.status === "draft" && (
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={statusMut.isPending}
                                onClick={() => statusMut.mutate({ id: r.id, status: "issued" })}
                              >
                                <Send className="h-3.5 w-3.5" /> Issue
                              </Button>
                            )}
                            {r.status === "issued" && (
                              <Button
                                size="sm"
                                disabled={statusMut.isPending}
                                onClick={() => statusMut.mutate({ id: r.id, status: "settled" })}
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" /> Mark Settled
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardBody>
        </Card>
      </section>

      {/* Recharge Detail Dialog */}
      {inspecting && (
        <Dialog
          open
          onOpenChange={(open) => !open && setInspecting(null)}
          title={`${inspecting.reference} · ${formatMonth(inspecting.month)}`}
          description={`${inspecting.lendingEntityName} → ${inspecting.borrowingEntityName} (${inspecting.standardMonthlyHours}h/mo basis)`}
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-2 px-4 py-3 text-sm">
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
                  <tr className="border-b border-border bg-surface-2 text-left text-muted">
                    <th className="px-3 py-2 font-medium">Staff</th>
                    <th className="px-3 py-2 font-medium">Cost center</th>
                    <th className="px-3 py-2 text-right font-medium">Hours</th>
                    <th className="px-3 py-2 text-right font-medium">% Salary share</th>
                    <th className="px-3 py-2 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {inspecting.lineItems.map((li) => (
                    <tr key={`${li.employeeId}-${li.costCenter}`} className="border-t border-border">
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

            <div className="flex justify-end gap-2 pt-2">
              {inspecting.status === "draft" && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={statusMut.isPending}
                  onClick={() => statusMut.mutate({ id: inspecting.id, status: "issued" })}
                >
                  <Send className="h-3.5 w-3.5" /> Issue
                </Button>
              )}
              {inspecting.status === "issued" && (
                <Button
                  size="sm"
                  disabled={statusMut.isPending}
                  onClick={() => statusMut.mutate({ id: inspecting.id, status: "settled" })}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Mark Settled
                </Button>
              )}
              <Button size="sm" variant="secondary" onClick={() => setInspecting(null)}>
                Close
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}

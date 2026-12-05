import type { PayrollMonth, PayrollObligation, PayrollPaymentKind } from "@finance-desk/contracts";
import { renderDocPdf } from "@finance-desk/core/docpdf";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, Download, FileText, RotateCcw, Upload } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { atLeast } from "@/lib/access";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { exportCsv, folderFor } from "@/lib/export";
import { cedis, day } from "@/lib/hr";
import { desktop, saveBlob } from "@/lib/platform";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/finance/payroll")({ component: PayrollPage });

const gh = (v: string | number | null | undefined) => Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const todayAccra = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const defaultMonth = () => {
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`;
};

/** Monthly payroll CSV import, PAYE & SSNIT returns, statutory payments and reversals. */
function PayrollPage() {
  const unit = useCurrentUnit();
  const qc = useQueryClient();
  const [month, setMonth] = useState(defaultMonth);
  const [importOpen, setImportOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [reverseOpen, setReverseOpen] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);

  const isFinance = atLeast(unit, "finance");

  const { data, isLoading, error } = useQuery({
    queryKey: ["payroll", unit?.id, month],
    queryFn: () => api("GET /api/payroll", { query: { month }, unit: unit?.id }),
    enabled: Boolean(unit) && isFinance,
    placeholderData: keepPreviousData,
  });

  if (unit && !isFinance) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
        <p className="text-xs font-medium uppercase tracking-wide text-muted">Payroll</p>
        <h1 className="text-2xl font-semibold">Payroll</h1>
        <p className="mt-2 text-sm text-muted">This needs the finance role on this unit.</p>
      </div>
    );
  }

  const run = data?.run ?? null;
  const obligations = data?.obligations ?? [];
  const payments = data?.payments ?? [];
  const payeRows = data?.paye ?? [];
  const ssnitRows = data?.ssnit ?? [];
  const history = data?.history ?? [];
  const openObligations = obligations.filter((o) => Number(o.left) > 0);

  const savePdf = async () => {
    if (!data || !run) return;
    setPdfBusy(true);
    try {
      const t = run.totals;
      const bytes = await renderDocPdf({
        company: { legalName: data.company },
        title: "PAYE and SSNIT returns",
        subtitle: `${data.company} · ${monthName(data.month)}`,
        facts: [
          ["Month", monthName(data.month)],
          ["Employees", String(t.employees)],
          ["Gross pay", cedis(t.gross)],
          ["PAYE", cedis(t.paye)],
          ["SSNIT Tier 1", cedis(t.tier1)],
          ["Tier 2", cedis(t.tier2)],
        ],
        tables: [
          {
            title: "PAYE (due the 15th)",
            headers: ["Employee", "TIN", "Gross", "SSNIT 5.5%", "PAYE"],
            align: ["l", "l", "r", "r", "r"],
            widths: [3, 1.6, 1.2, 1.2, 1.2],
            rows: payeRows.map((p) => [p.employee, p.tin || "-", gh(p.gross), gh(p.ssnit), gh(p.paye)]),
            footer: [["Total", "", gh(t.gross), gh(t.ssnitEmployee), gh(t.paye)]],
          },
          {
            title: "SSNIT (due the 14th)",
            headers: ["Employee", "SSNIT no.", "Basic", "Tier 1", "Tier 2"],
            align: ["l", "l", "r", "r", "r"],
            widths: [3, 1.6, 1.2, 1.2, 1.2],
            rows: ssnitRows.map((s) => [s.employee, s.ssnitNo || "-", gh(s.basic), gh(s.tier1), gh(s.tier2)]),
            footer: [["Total", "", gh(t.basic), gh(t.tier1), gh(t.tier2)]],
          },
        ],
        notes: ["From the payroll system's figures, as imported into Centra. File on the GRA and SSNIT portals; Centra does not file."],
        signatures: ["Prepared by", "Approved by"],
      });
      const fileName = `Payroll-returns-${data.month}.pdf`;
      const where = await saveBlob(new Blob([bytes as BlobPart], { type: "application/pdf" }), fileName, folderFor(unit, "Payroll"));
      toast(desktop ? `Saved and opened ${where}.` : "Downloaded the returns.");
    } catch (e) {
      toast((e as Error).message, "warn");
    } finally {
      setPdfBusy(false);
    }
  };

  const exportSchedule = async (which: "paye" | "ssnit") => {
    if (!data) return;
    try {
      const msg =
        which === "paye"
          ? await exportCsv(
              `PAYE-${data.month}`,
              ["Employee", "Staff ID", "TIN", "Basic (GHS)", "Allowances (GHS)", "Gross (GHS)", "SSNIT 5.5% (GHS)", "PAYE (GHS)"],
              payeRows.map((p) => [p.employee, p.staffId, p.tin, Number(p.basic), Number(p.allowances), Number(p.gross), Number(p.ssnit), Number(p.paye)]),
              { unit },
            )
          : await exportCsv(
              `SSNIT-${data.month}`,
              ["Employee", "SSNIT number", "Basic (GHS)", "Employee 5.5% (GHS)", "Employer 13% (GHS)", "Tier 1 (GHS)", "Tier 2 (GHS)"],
              ssnitRows.map((s) => [s.employee, s.ssnitNo, Number(s.basic), Number(s.employee55), Number(s.employer13), Number(s.tier1), Number(s.tier2)]),
              { unit },
            );
      toast(msg);
    } catch (e) {
      toast((e as Error).message, "warn");
    }
  };

  const refresh = () => void qc.invalidateQueries({ queryKey: ["payroll", unit?.id, month] });

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">{data ? `Payroll · ${data.company}` : "Payroll"}</p>
      <h1 className="text-2xl font-semibold">Payroll</h1>
      <p className="mt-1 max-w-3xl text-sm text-muted">
        Import each month's payroll from the payroll system as a CSV. Centra checks it adds up, posts it to the books, and prepares the PAYE return (due the 15th) and the SSNIT contributions (due the 14th). It does not work out pay.
      </p>

      <div className="cx-actions cx-panel mt-5 flex flex-wrap items-center gap-2">
        <div className="cx-field cx-wide">
          <label htmlFor="payroll-month">Month</label>
          <Input id="payroll-month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="h-9 w-44" />
        </div>

        {data && !run && (
          <Button size="sm" onClick={() => setImportOpen(true)}>
            <Upload className="h-4 w-4" aria-hidden /> Import the payroll
          </Button>
        )}

        {run && (
          <>
            <Button
              size="sm"
              onClick={() => {
                if (!openObligations.length) {
                  toast("Everything for this month is paid.");
                  return;
                }
                setPayOpen(true);
              }}
            >
              Record a payment
            </Button>
            <Button variant="secondary" size="sm" disabled={pdfBusy} onClick={() => void savePdf()}>
              <FileText className="h-4 w-4" aria-hidden /> {pdfBusy ? "Building PDF…" : "Save returns as PDF"}
            </Button>
            <Menu.Root>
              <Menu.Trigger className="inline-flex h-8 max-sm:h-10 max-sm:w-full max-sm:justify-center items-center gap-2 rounded-md border border-border-strong bg-surface px-3 text-sm font-medium hover:bg-surface-2">
                <Download className="h-4 w-4" aria-hidden /> Export CSV
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Content align="end" sideOffset={6} className="z-50 min-w-48 rounded-lg border border-border bg-surface p-1 shadow-lg">
                  <Menu.Item onSelect={() => void exportSchedule("paye")} className="cursor-pointer rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-surface-2">
                    PAYE schedule
                  </Menu.Item>
                  <Menu.Item onSelect={() => void exportSchedule("ssnit")} className="cursor-pointer rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-surface-2">
                    SSNIT schedule
                  </Menu.Item>
                </Menu.Content>
              </Menu.Portal>
            </Menu.Root>
            {payments.length === 0 && (
              <Button variant="secondary" size="sm" onClick={() => setReverseOpen(true)}>
                <RotateCcw className="h-4 w-4" aria-hidden /> Reverse this payroll
              </Button>
            )}
          </>
        )}
      </div>

      {data && (
        <p className="mt-3 text-sm text-muted">
          {run
            ? `${monthName(data.month)}: imported by ${run.importedBy} on ${day(run.importedAt)}, posted to the books on the month's last day.`
            : `Nothing is imported for ${monthName(data.month)}. Export the month's payroll summary from the payroll system as a CSV with one row per employee: name, staff ID, TIN, SSNIT number, basic, allowances, gross, SSNIT (5.5% and 13%), PAYE, other deductions and net.`}
        </p>
      )}

      {error && <p className="mt-6 text-sm text-danger">{(error as Error).message}</p>}
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}

      {data && run && (
        <>
          <section aria-label="Payroll totals" className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi label="Gross pay" value={cedis(run.totals.gross)} detail={`${run.totals.employees} employee${run.totals.employees === 1 ? "" : "s"}`} />
            <Kpi label="PAYE" value={cedis(run.totals.paye)} detail="to the GRA by the 15th" />
            <Kpi label="SSNIT" value={cedis(Number(run.totals.tier1) + Number(run.totals.tier2))} detail={`Tier 1 ${gh(run.totals.tier1)} · Tier 2 ${gh(run.totals.tier2)}`} />
            <Kpi label="Net pay" value={cedis(run.totals.net)} detail="to the staff" />
          </section>

          {run.warnings.length > 0 && (
            <div className="mt-6 rounded-lg border border-warn/60 bg-warn-bg/40 p-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-warn">
                <AlertTriangle className="h-4 w-4" aria-hidden /> Things to check ({run.warnings.length})
              </div>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-text">
                {run.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          <Card className="mt-6">
            <CardHeader>
              <h2 className="font-semibold">What is owed</h2>
            </CardHeader>
            <CardBody className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted">
                      <th className="px-4 py-2.5 font-medium">Pay to</th>
                      <th className="px-4 py-2.5 font-medium">Due</th>
                      <th className="px-4 py-2.5 text-right font-medium">Owed</th>
                      <th className="px-4 py-2.5 text-right font-medium">Paid</th>
                      <th className="px-4 py-2.5 text-right font-medium">Left</th>
                    </tr>
                  </thead>
                  <tbody>
                    {obligations.map((o) => (
                      <tr key={o.kind} className={cn("border-b border-border last:border-0", o.late && "bg-warn-bg/40")}>
                        <td className="px-4 py-2.5 font-medium">{o.label}</td>
                        <td className="whitespace-nowrap px-4 py-2.5">
                          {day(o.dueOn)}{" "}
                          {o.late && (
                            <Badge tone="warn" className="ml-1">
                              Late
                            </Badge>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{gh(o.owed)}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{gh(o.paid)}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right font-medium tabular-nums">{gh(o.left)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {payments.length > 0 && (
                <div className="border-t border-border px-4 py-3">
                  <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Recorded payments</p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border text-left text-xs text-muted">
                          <th className="py-1.5 pr-3 font-medium">Date</th>
                          <th className="py-1.5 pr-3 font-medium">For</th>
                          <th className="py-1.5 pr-3 font-medium">Reference</th>
                          <th className="py-1.5 pr-3 text-right font-medium">Amount</th>
                          <th className="py-1.5 font-medium">Recorded by</th>
                        </tr>
                      </thead>
                      <tbody>
                        {payments.map((p) => (
                          <tr key={p.id} className="border-b border-border last:border-0">
                            <td className="whitespace-nowrap py-1.5 pr-3">{day(p.paidOn)}</td>
                            <td className="py-1.5 pr-3">{p.label}</td>
                            <td className="py-1.5 pr-3">{p.reference}</td>
                            <td className="whitespace-nowrap py-1.5 pr-3 text-right tabular-nums">{gh(p.amount)}</td>
                            <td className="py-1.5 text-muted">{p.recordedBy}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </CardBody>
          </Card>

          <Card className="mt-6">
            <CardHeader>
              <h2 className="font-semibold">PAYE return</h2>
              <span className="text-xs text-muted">Due the 15th</span>
            </CardHeader>
            <CardBody className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted">
                      <th className="px-4 py-2.5 font-medium">Employee</th>
                      <th className="px-4 py-2.5 font-medium">Staff ID</th>
                      <th className="px-4 py-2.5 font-medium">TIN</th>
                      <th className="px-4 py-2.5 text-right font-medium">Basic</th>
                      <th className="px-4 py-2.5 text-right font-medium">Allowances</th>
                      <th className="px-4 py-2.5 text-right font-medium">Gross</th>
                      <th className="px-4 py-2.5 text-right font-medium">SSNIT 5.5%</th>
                      <th className="px-4 py-2.5 text-right font-medium">PAYE</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payeRows.map((p, i) => (
                      <tr key={`${p.employee}-${i}`} className="border-b border-border last:border-0">
                        <td className="px-4 py-2.5">{p.employee}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-muted">{p.staffId}</td>
                        <td className="whitespace-nowrap px-4 py-2.5">{p.tin || <span className="text-warn">Missing</span>}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{gh(p.basic)}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{gh(p.allowances)}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{gh(p.gross)}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{gh(p.ssnit)}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right font-medium tabular-nums">{gh(p.paye)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardBody>
          </Card>

          <Card className="mt-6">
            <CardHeader>
              <h2 className="font-semibold">SSNIT contributions</h2>
              <span className="text-xs text-muted">Due the 14th</span>
            </CardHeader>
            <CardBody className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted">
                      <th className="px-4 py-2.5 font-medium">Employee</th>
                      <th className="px-4 py-2.5 font-medium">SSNIT number</th>
                      <th className="px-4 py-2.5 text-right font-medium">Basic</th>
                      <th className="px-4 py-2.5 text-right font-medium">Employee 5.5%</th>
                      <th className="px-4 py-2.5 text-right font-medium">Employer 13%</th>
                      <th className="px-4 py-2.5 text-right font-medium">Tier 1 (13.5%)</th>
                      <th className="px-4 py-2.5 text-right font-medium">Tier 2 (5%)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ssnitRows.map((s, i) => (
                      <tr key={`${s.employee}-${i}`} className="border-b border-border last:border-0">
                        <td className="px-4 py-2.5">{s.employee}</td>
                        <td className="whitespace-nowrap px-4 py-2.5">{s.ssnitNo || <span className="text-warn">Missing</span>}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{gh(s.basic)}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{gh(s.employee55)}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{gh(s.employer13)}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{gh(s.tier1)}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{gh(s.tier2)}</td>
                      </tr>
                    ))}
                    {!ssnitRows.length && (
                      <tr>
                        <td colSpan={7} className="px-4 py-6 text-center text-muted">
                          No SSNIT contributions in this payroll.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </CardBody>
          </Card>
        </>
      )}

      {data && (
        <Card className="mt-6">
          <CardHeader>
            <h2 className="font-semibold">Months imported</h2>
          </CardHeader>
          <CardBody className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted">
                    <th className="px-4 py-2.5 font-medium">Month</th>
                    <th className="px-4 py-2.5 text-right font-medium">Employees</th>
                    <th className="px-4 py-2.5 text-right font-medium">Gross</th>
                    <th className="px-4 py-2.5 font-medium">Imported</th>
                    <th className="px-4 py-2.5 font-medium">State</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((h) => (
                    <tr key={h.id} className="border-b border-border last:border-0">
                      <td className="whitespace-nowrap px-4 py-2.5">
                        <button type="button" onClick={() => setMonth(h.month)} className="text-accent hover:underline">
                          {monthName(h.month)}
                        </button>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{h.employees}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{gh(h.gross)}</td>
                      <td className="px-4 py-2.5 text-muted">
                        {day(h.importedAt)} by {h.importedBy}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5">
                        <Badge tone={h.reversed ? "neutral" : "ok"}>{h.reversed ? "Reversed" : "In the books"}</Badge>
                      </td>
                    </tr>
                  ))}
                  {!history.length && (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-muted">
                        No payrolls imported yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardBody>
        </Card>
      )}

      {importOpen && (
        <ImportPayrollDialog
          month={month}
          unitId={unit?.id}
          onClose={() => setImportOpen(false)}
          onImported={() => {
            setImportOpen(false);
            refresh();
          }}
        />
      )}

      {payOpen && data && openObligations.length > 0 && (
        <PaymentDialog
          month={data.month}
          obligations={openObligations}
          unitId={unit?.id}
          onClose={() => setPayOpen(false)}
          onSaved={(updated) => {
            setPayOpen(false);
            qc.setQueryData<PayrollMonth>(["payroll", unit?.id, month], updated);
          }}
        />
      )}

      {reverseOpen && data && run && (
        <ReverseDialog
          month={data.month}
          runId={run.id}
          unitId={unit?.id}
          onClose={() => setReverseOpen(false)}
          onReversed={(updated) => {
            setReverseOpen(false);
            qc.setQueryData<PayrollMonth>(["payroll", unit?.id, month], updated);
          }}
        />
      )}
    </div>
  );
}

function Kpi({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="rounded-lg border border-border bg-surface p-4">
      <span className="text-xs font-medium uppercase tracking-wide text-muted">{label}</span>
      <strong className="mt-1 block text-2xl font-semibold tabular-nums">{value}</strong>
      <span className="text-sm text-muted">{detail}</span>
    </div>
  );
}

function ImportPayrollDialog({ month, unitId, onClose, onImported }: { month: string; unitId: string | undefined; onClose: () => void; onImported: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [csv, setCsv] = useState("");
  const [payOn, setPayOn] = useState(todayAccra);
  const [formError, setFormError] = useState("");

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name);
    setCsv(await file.text());
    setFormError("");
  };

  const mutation = useMutation({
    mutationFn: () => api("POST /api/payroll", { body: { month, payOn, csv }, unit: unitId }),
    onSuccess: (done) => {
      toast(
        `Imported ${done.totals.employees} employees and posted ${done.journal}.${done.warnings.length ? ` ${done.warnings.length} thing${done.warnings.length === 1 ? "" : "s"} to check are listed.` : ""}`,
      );
      onImported();
    },
    onError: (e: Error) => setFormError(e.message),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setFormError("");
    if (!csv.trim()) {
      setFormError("Choose a CSV file or paste the payroll rows first.");
      return;
    }
    mutation.mutate();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Import the payroll for ${monthName(month)}`}
      description="Centra checks every row adds up before anything is posted."
    >
      <form onSubmit={submit} className="grid gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              void handleFile(f);
            }}
          />
          <Button variant="secondary" size="sm" onClick={() => fileRef.current?.click()}>
            <Upload className="h-4 w-4" aria-hidden /> Choose CSV file
          </Button>
          {fileName && <span className="text-sm text-muted">{fileName}</span>}
        </div>

        <Field label="CSV content" htmlFor="pr-csv" hint="Upload a .csv file above or paste the header and employee rows directly.">
          <Textarea
            id="pr-csv"
            value={csv}
            onChange={(e) => setCsv(e.target.value)}
            rows={7}
            placeholder="Employee,Staff ID,TIN,SSNIT No,Basic,Allowances,Gross,SSNIT 5.5%,SSNIT 13%,PAYE,Other,Net"
            className="font-mono text-xs"
          />
        </Field>

        <Field label="Date salaries are paid" htmlFor="pr-payon">
          <Input id="pr-payon" type="date" value={payOn} onChange={(e) => setPayOn(e.target.value)} required />
        </Field>

        {formError && (
          <p role="alert" className="text-sm text-danger">
            {formError}
          </p>
        )}

        <div className="cx-actions mt-2 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={mutation.isPending}>
            {mutation.isPending ? "Importing…" : "Import and post"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function PaymentDialog({
  month,
  obligations,
  unitId,
  onClose,
  onSaved,
}: {
  month: string;
  obligations: PayrollObligation[];
  unitId: string | undefined;
  onClose: () => void;
  onSaved: (updated: PayrollMonth) => void;
}) {
  const [kind, setKind] = useState<PayrollPaymentKind>(obligations[0]!.kind);
  const [amount, setAmount] = useState(obligations[0]!.left);
  const [paidOn, setPaidOn] = useState(todayAccra);
  const [reference, setReference] = useState("");
  const [formError, setFormError] = useState("");

  const handleKindChange = (next: PayrollPaymentKind) => {
    setKind(next);
    const ob = obligations.find((o) => o.kind === next);
    if (ob) setAmount(ob.left);
  };

  const mutation = useMutation({
    mutationFn: () => api("POST /api/payroll/payments", { body: { month, kind, amount, paidOn, reference: reference.trim() }, unit: unitId }),
    onSuccess: (updated) => {
      toast("Payment recorded.");
      onSaved(updated);
    },
    onError: (e: Error) => setFormError(e.message),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setFormError("");
    mutation.mutate();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Record a payment"
      description="Posted to the books as paid out of cash and bank. Match it to the bank statement on the Bank page."
    >
      <form onSubmit={submit} className="grid gap-4">
        <Field label="What was paid" htmlFor="pp-kind">
          <Select id="pp-kind" value={kind} onChange={(e) => handleKindChange(e.target.value as PayrollPaymentKind)}>
            {obligations.map((o) => (
              <option key={o.kind} value={o.kind}>
                {o.label}: {cedis(o.left)} left
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Amount (GHS)" htmlFor="pp-amount">
          <Input id="pp-amount" value={amount} onChange={(e) => setAmount(e.target.value)} required inputMode="decimal" />
        </Field>
        <Field label="Date paid" htmlFor="pp-date">
          <Input id="pp-date" type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} required />
        </Field>
        <Field label="Reference (GRA, SSNIT or bank)" htmlFor="pp-ref">
          <Input id="pp-ref" value={reference} onChange={(e) => setReference(e.target.value)} required maxLength={80} autoFocus />
        </Field>
        {formError && (
          <p role="alert" className="text-sm text-danger">
            {formError}
          </p>
        )}
        <div className="cx-actions mt-2 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={mutation.isPending}>
            {mutation.isPending ? "Recording…" : "Record payment"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function ReverseDialog({
  month,
  runId,
  unitId,
  onClose,
  onReversed,
}: {
  month: string;
  runId: string;
  unitId: string | undefined;
  onClose: () => void;
  onReversed: (updated: PayrollMonth) => void;
}) {
  const [formError, setFormError] = useState("");

  const mutation = useMutation({
    mutationFn: () => api("POST /api/payroll/:id/reverse", { params: { id: runId }, unit: unitId }),
    onSuccess: (updated) => {
      toast(`Reversed the payroll for ${monthName(month)}.`);
      onReversed(updated);
    },
    onError: (e: Error) => setFormError(e.message),
  });

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Reverse the payroll for ${monthName(month)}?`}
      description="Its journal is reversed, so a corrected file can be imported. Use this only before anything is paid."
    >
      <div className="grid gap-4">
        {formError && (
          <p role="alert" className="text-sm text-danger">
            {formError}
          </p>
        )}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" disabled={mutation.isPending} onClick={() => mutation.mutate()}>
            {mutation.isPending ? "Reversing…" : "Reverse it"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

import type { PayrollMonth, PayrollObligation, PayrollPaymentKind } from "@finance-desk/contracts";
import { renderDocPdf } from "@finance-desk/core/docpdf";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, Download, FileText, MoreHorizontal, RotateCcw, Upload, Users } from "lucide-react";
import { useMemo, useRef, useState, type FormEvent } from "react";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { PayRunPanel } from "@/components/finance/PayRunPanel";
import { ActionMenu, EmptyState, FilterBar, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip, type ActionMenuItem } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { StepModal, type StepModalStep } from "@/components/ui/step-modal";
import { atLeast } from "@/lib/access";
import { api } from "@/lib/api";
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

type PayeRow = NonNullable<PayrollMonth["paye"]>[number];
type SsnitRow = NonNullable<PayrollMonth["ssnit"]>[number];
type PaymentRow = NonNullable<PayrollMonth["payments"]>[number];
type HistoryRow = NonNullable<PayrollMonth["history"]>[number];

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
  const postDraft = useMutation({
    mutationFn: () => api("POST /api/payroll/post", { body: { month }, unit: unit?.id }),
    onSuccess: (r) => {
      toast(`Posted ${monthName(r.month)} to the books (${r.journal}).`);
      void qc.invalidateQueries({ queryKey: ["payroll", unit?.id] });
    },
    onError: (e: Error) => toast(e.message, "warn"),
  });

  const { data, isLoading, error } = useQuery({
    queryKey: ["payroll", unit?.id, month],
    queryFn: () => api("GET /api/payroll", { query: { month }, unit: unit?.id }),
    enabled: Boolean(unit) && isFinance,
    placeholderData: keepPreviousData,
  });

  const run = data?.run ?? null;
  const obligations = data?.obligations ?? [];
  const payments = data?.payments ?? [];
  const payeRows = data?.paye ?? [];
  const ssnitRows = data?.ssnit ?? [];
  const history = data?.history ?? [];
  const openObligations = obligations.filter((o) => Number(o.left) > 0);

  const obligationColumns = useMemo<DataGridColumn<PayrollObligation>[]>(
    () => [
      { key: "label", header: "Pay to", minWidth: 180, render: (o) => <span className="font-medium">{o.label}</span> },
      {
        key: "dueOn",
        header: "Due",
        minWidth: 150,
        render: (o) => (
          <span className="whitespace-nowrap">
            {day(o.dueOn)}{" "}
            {o.late && (
              <Badge tone="warn" className="ml-1">
                Late
              </Badge>
            )}
          </span>
        ),
      },
      { key: "owed", header: "Owed", align: "right", minWidth: 110, render: (o) => <span className="whitespace-nowrap tabular-nums">{gh(o.owed)}</span> },
      { key: "paid", header: "Paid", align: "right", minWidth: 110, render: (o) => <span className="whitespace-nowrap tabular-nums">{gh(o.paid)}</span> },
      { key: "left", header: "Left", align: "right", minWidth: 110, render: (o) => <span className="whitespace-nowrap font-medium tabular-nums">{gh(o.left)}</span> },
    ],
    [],
  );

  const paymentColumns = useMemo<DataGridColumn<PaymentRow>[]>(
    () => [
      { key: "paidOn", header: "Date", minWidth: 110, render: (p) => <span className="whitespace-nowrap tabular-nums">{day(p.paidOn)}</span> },
      { key: "label", header: "For", minWidth: 160, render: (p) => <span>{p.label}</span> },
      { key: "reference", header: "Reference", minWidth: 150, render: (p) => <span className="font-mono text-xs">{p.reference}</span> },
      { key: "amount", header: "Amount", align: "right", minWidth: 110, render: (p) => <span className="whitespace-nowrap font-medium tabular-nums">{gh(p.amount)}</span> },
      { key: "recordedBy", header: "Recorded by", minWidth: 140, render: (p) => <span className="text-muted">{p.recordedBy}</span> },
    ],
    [],
  );

  const payeColumns = useMemo<DataGridColumn<PayeRow>[]>(
    () => [
      { key: "employee", header: "Employee", minWidth: 180, sortable: true, sortValue: (p) => p.employee.toLowerCase(), render: (p) => <span className="font-medium">{p.employee}</span> },
      { key: "staffId", header: "Staff ID", minWidth: 100, render: (p) => <span className="whitespace-nowrap text-muted">{p.staffId}</span> },
      { key: "tin", header: "TIN", minWidth: 120, render: (p) => <span className="whitespace-nowrap font-mono text-xs">{p.tin || <span className="text-warn">Missing</span>}</span> },
      { key: "basic", header: "Basic", align: "right", minWidth: 95, sortable: true, sortValue: (p) => Number(p.basic || 0), render: (p) => <span className="whitespace-nowrap tabular-nums">{gh(p.basic)}</span> },
      { key: "allowances", header: "Allowances", align: "right", minWidth: 100, render: (p) => <span className="whitespace-nowrap tabular-nums">{gh(p.allowances)}</span> },
      { key: "gross", header: "Gross", align: "right", minWidth: 100, sortable: true, sortValue: (p) => Number(p.gross || 0), render: (p) => <span className="whitespace-nowrap tabular-nums">{gh(p.gross)}</span> },
      { key: "ssnit", header: "SSNIT 5.5%", align: "right", minWidth: 100, render: (p) => <span className="whitespace-nowrap tabular-nums">{gh(p.ssnit)}</span> },
      { key: "paye", header: "PAYE", align: "right", minWidth: 100, sortable: true, sortValue: (p) => Number(p.paye || 0), render: (p) => <span className="whitespace-nowrap font-medium tabular-nums">{gh(p.paye)}</span> },
    ],
    [],
  );

  const ssnitColumns = useMemo<DataGridColumn<SsnitRow>[]>(
    () => [
      { key: "employee", header: "Employee", minWidth: 180, sortable: true, sortValue: (s) => s.employee.toLowerCase(), render: (s) => <span className="font-medium">{s.employee}</span> },
      { key: "ssnitNo", header: "SSNIT number", minWidth: 130, render: (s) => <span className="whitespace-nowrap font-mono text-xs">{s.ssnitNo || <span className="text-warn">Missing</span>}</span> },
      { key: "basic", header: "Basic", align: "right", minWidth: 100, render: (s) => <span className="whitespace-nowrap tabular-nums">{gh(s.basic)}</span> },
      { key: "employee55", header: "Employee 5.5%", align: "right", minWidth: 115, render: (s) => <span className="whitespace-nowrap tabular-nums">{gh(s.employee55)}</span> },
      { key: "employer13", header: "Employer 13%", align: "right", minWidth: 115, render: (s) => <span className="whitespace-nowrap tabular-nums">{gh(s.employer13)}</span> },
      { key: "tier1", header: "Tier 1 (13.5%)", align: "right", minWidth: 115, render: (s) => <span className="whitespace-nowrap tabular-nums">{gh(s.tier1)}</span> },
      { key: "tier2", header: "Tier 2 (5%)", align: "right", minWidth: 105, render: (s) => <span className="whitespace-nowrap font-medium tabular-nums">{gh(s.tier2)}</span> },
    ],
    [],
  );

  const historyColumns = useMemo<DataGridColumn<HistoryRow>[]>(
    () => [
      {
        key: "month",
        header: "Month",
        minWidth: 150,
        sortable: true,
        sortValue: (h) => h.month,
        render: (h) => (
          <button type="button" onClick={() => setMonth(h.month)} className="whitespace-nowrap font-medium text-accent hover:underline">
            {monthName(h.month)}
          </button>
        ),
      },
      { key: "employees", header: "Employees", align: "right", minWidth: 95, render: (h) => <span className="whitespace-nowrap tabular-nums">{h.employees}</span> },
      { key: "gross", header: "Gross", align: "right", minWidth: 120, render: (h) => <span className="whitespace-nowrap font-medium tabular-nums">{gh(h.gross)}</span> },
      { key: "imported", header: "Imported", minWidth: 200, render: (h) => <span className="text-muted">{day(h.importedAt)} by {h.importedBy}</span> },
      { key: "state", header: "State", minWidth: 120, render: (h) => <Badge tone={h.reversed ? "neutral" : "ok"}>{h.reversed ? "Reversed" : "In the books"}</Badge> },
    ],
    [],
  );

  if (unit && !isFinance) {
    return (
      <PageShell>
        <PageHeader icon={<Users />} title="Payroll" />
        <PageBody maxWidth="3xl" className="py-12">
          <EmptyState icon={<Users />} title="Finance access required" description="This needs the finance role on this unit." />
        </PageBody>
      </PageShell>
    );
  }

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

  const moreItems: ActionMenuItem[] = run
    ? [
        { label: pdfBusy ? "Building PDF…" : "Save returns as PDF", icon: <FileText />, onSelect: () => void savePdf() },
        { label: "Export PAYE schedule (CSV)", icon: <Download />, onSelect: () => void exportSchedule("paye") },
        { label: "Export SSNIT schedule (CSV)", icon: <Download />, onSelect: () => void exportSchedule("ssnit") },
        ...(payments.length === 0 ? [{ label: "Reverse this payroll", icon: <RotateCcw />, danger: true, onSelect: () => setReverseOpen(true) }] : []),
      ]
    : [];

  const refresh = () => void qc.invalidateQueries({ queryKey: ["payroll", unit?.id, month] });

  return (
    <PageShell>
      <PageHeader
        icon={<Users />}
        title="Payroll"
        badge={data?.company ? <Badge tone="neutral">{data.company}</Badge> : undefined}
        actions={
          <>
            {data && !run && (
              <>
                <Button size="sm" loading={postDraft.isPending} onClick={() => postDraft.mutate()}>
                  Post HR&apos;s payroll
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setImportOpen(true)}>
                  <Upload className="h-3.5 w-3.5" aria-hidden /> Import a file
                </Button>
              </>
            )}
            {run && (
              <>
                <ActionMenu label="More" icon={<MoreHorizontal className="h-3.5 w-3.5" />} size="sm" items={moreItems} />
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
                  Record payment
                </Button>
              </>
            )}
          </>
        }
      />

      <PageBody flush>
        <FilterBar>
          <div className="flex items-center gap-2">
            <label htmlFor="payroll-month" className="text-xs font-medium text-muted">
              Month
            </label>
            <Input id="payroll-month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="h-8 w-40 text-xs" />
          </div>
          {data && (
            <p className="text-xs text-muted">
              {run
                ? `${monthName(data.month)}: imported by ${run.importedBy} on ${day(run.importedAt)}, posted on the month's last day.`
                : `Nothing imported for ${monthName(data.month)} yet.`}
            </p>
          )}
        </FilterBar>

        {error && <p className="px-5 py-3 text-sm text-danger md:px-6">{(error as Error).message}</p>}
        {isLoading && <p className="px-5 py-6 text-sm text-muted md:px-6">Loading…</p>}

        {data && !run && !isLoading && (
          <div className="border-b border-border px-5 py-10 md:px-6">
            <EmptyState
              icon={<Upload />}
              title={`Nothing posted for ${monthName(data.month)}`}
              description="When HR has prepared the month in Centra, post it to the books here with one click. If your payroll comes from an outside system instead, import its CSV file."
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Button size="sm" loading={postDraft.isPending} onClick={() => postDraft.mutate()}>
                    Post HR&apos;s payroll
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setImportOpen(true)}>
                    <Upload className="h-3.5 w-3.5" aria-hidden /> Import a file
                  </Button>
                </div>
              }
            />
          </div>
        )}

        {data && run && (
          <>
            <StatStrip aria-label="Payroll totals" cols={4}>
              <MetricTile label="Gross pay" value={cedis(run.totals.gross)} hint={`${run.totals.employees} employee${run.totals.employees === 1 ? "" : "s"}`} tone="accent" />
              <MetricTile label="PAYE" value={cedis(run.totals.paye)} hint="to the GRA by the 15th" />
              <MetricTile label="SSNIT" value={cedis(Number(run.totals.tier1) + Number(run.totals.tier2))} hint={`Tier 1 ${gh(run.totals.tier1)} · Tier 2 ${gh(run.totals.tier2)}`} />
              <MetricTile label="Net pay" value={cedis(run.totals.net)} hint="to the staff" tone="ok" />
            </StatStrip>

            {run.warnings.length > 0 && (
              <div className="border-b border-border bg-warn-bg/35 px-5 py-3 md:px-6">
                <div className="flex items-center gap-2 text-xs font-semibold text-warn">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden /> Things to check ({run.warnings.length})
                </div>
                <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-xs text-text">
                  {run.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            <FlatSection title="What is owed" badge={<Badge tone="neutral">{obligations.length}</Badge>}>
              <DataGrid
                id="payroll-obligations"
                flush
                columns={obligationColumns}
                rows={obligations}
                rowKey={(o) => o.kind}
                rowClassName={(o) => (o.late ? "bg-warn-bg/35" : "")}
              />
            </FlatSection>

            <PayRunPanel unitId={unit?.id} month={month} can={{ finance: true }} />

            {payments.length > 0 && (
              <FlatSection title="Recorded payments" badge={<Badge tone="neutral">{payments.length}</Badge>}>
                <DataGrid id="payroll-payments" flush columns={paymentColumns} rows={payments} rowKey={(p) => p.id} />
              </FlatSection>
            )}

            <FlatSection title="PAYE return" badge={<Badge tone="neutral">Due the 15th</Badge>}>
              <DataGrid
                id="payroll-paye"
                flush
                columns={payeColumns}
                rows={payeRows}
                rowKey={(p) => `${p.staffId || p.employee}-${p.tin}-${p.gross}`}
              />
            </FlatSection>

            <FlatSection title="SSNIT contributions" badge={<Badge tone="neutral">Due the 14th</Badge>}>
              <DataGrid
                id="payroll-ssnit"
                flush
                columns={ssnitColumns}
                rows={ssnitRows}
                rowKey={(s) => `${s.ssnitNo || s.employee}-${s.basic}`}
                empty={<EmptyState compact title="No SSNIT contributions" description="No SSNIT contributions in this payroll run." />}
              />
            </FlatSection>
          </>
        )}

        {data && (
          <FlatSection title="Months imported" badge={<Badge tone="neutral">{history.length}</Badge>}>
            <DataGrid
              id="payroll-history"
              flush
              columns={historyColumns}
              rows={history}
              rowKey={(h) => h.id}
              empty={<EmptyState compact title="No payrolls imported yet" description="Imported monthly payroll runs will appear here." />}
            />
          </FlatSection>
        )}

        <ImportPayrollStepModal
          open={importOpen}
          onOpenChange={setImportOpen}
          month={month}
          unitId={unit?.id}
          onImported={() => {
            setImportOpen(false);
            refresh();
          }}
        />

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
      </PageBody>
    </PageShell>
  );
}

function ImportPayrollStepModal({
  open,
  onOpenChange,
  month,
  unitId,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  month: string;
  unitId: string | undefined;
  onImported: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [csv, setCsv] = useState("");
  const [payOn, setPayOn] = useState(todayAccra);
  const [submitError, setSubmitError] = useState("");

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name);
    setCsv(await file.text());
    setSubmitError("");
  };

  const previewLines = useMemo(() => {
    const lines = csv
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    return { totalRows: Math.max(0, lines.length - 1), header: lines[0] ?? "", sample: lines.slice(1, 6) };
  }, [csv]);

  const mutation = useMutation({
    mutationFn: () => api("POST /api/payroll", { body: { month, payOn, csv }, unit: unitId }),
    onSuccess: (done) => {
      toast(
        `Imported ${done.totals.employees} employees and posted ${done.journal}.${done.warnings.length ? ` ${done.warnings.length} thing${done.warnings.length === 1 ? "" : "s"} to check are listed.` : ""}`,
      );
      setCsv("");
      setFileName("");
      setSubmitError("");
      onImported();
    },
    onError: (e: Error) => setSubmitError(e.message),
  });

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setPayOn(todayAccra());
      setSubmitError("");
    }
    onOpenChange(next);
  };

  const steps: StepModalStep[] = [
    {
      id: "csv",
      title: "Upload or Paste CSV",
      subtitle: "Choose the exported payroll CSV file or paste the header and employee rows directly.",
      content: (
        <div className="grid gap-4">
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
              <Upload className="h-3.5 w-3.5" aria-hidden /> Choose CSV file
            </Button>
            {fileName && <span className="text-xs font-medium text-text">{fileName}</span>}
          </div>

          <Field label="CSV content" htmlFor="pr-csv" hint="Columns: Employee, Staff ID, TIN, SSNIT No, Basic, Allowances, Gross, SSNIT 5.5%, SSNIT 13%, PAYE, Other, Net">
            <Textarea
              id="pr-csv"
              value={csv}
              onChange={(e) => setCsv(e.target.value)}
              rows={8}
              placeholder="Employee,Staff ID,TIN,SSNIT No,Basic,Allowances,Gross,SSNIT 5.5%,SSNIT 13%,PAYE,Other,Net"
              className="font-mono text-xs"
            />
          </Field>
        </div>
      ),
      validate: () => (!csv.trim() ? "Choose a CSV file or paste the payroll rows first." : null),
    },
    {
      id: "date",
      title: "Pay Date & Preview",
      subtitle: "Confirm the salary payment date and check the detected rows.",
      content: (
        <div className="grid gap-4">
          <Field label="Date salaries are paid *" htmlFor="pr-payon">
            <Input id="pr-payon" type="date" value={payOn} onChange={(e) => setPayOn(e.target.value)} required />
          </Field>
          <div className="rounded-lg border border-border bg-surface-2/40 p-3.5 text-xs">
            <p className="font-medium text-text">
              Detected {previewLines.totalRows} employee row{previewLines.totalRows === 1 ? "" : "s"}
              {fileName ? ` from ${fileName}` : ""}
            </p>
            {previewLines.sample.length > 0 && (
              <pre className="mt-2 overflow-x-auto whitespace-pre text-[11px] text-muted">{[previewLines.header, ...previewLines.sample].join("\n")}</pre>
            )}
          </div>
        </div>
      ),
      validate: () => (!payOn ? "Choose the date salaries are paid." : null),
    },
    {
      id: "confirm",
      title: "Confirm & Post",
      subtitle: "Centra verifies every row adds up before posting the monthly payroll journal.",
      content: (
        <div className="grid gap-4">
          <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2 rounded-lg border border-border bg-surface-2/40 p-4 text-xs">
            <dt className="text-muted">Payroll month</dt>
            <dd className="font-medium text-text">{monthName(month)}</dd>
            <dt className="text-muted">Salary pay date</dt>
            <dd className="font-medium tabular-nums text-text">{payOn}</dd>
            <dt className="text-muted">Rows detected</dt>
            <dd className="font-medium tabular-nums text-text">{previewLines.totalRows}</dd>
            {fileName && (
              <>
                <dt className="text-muted">Source file</dt>
                <dd className="font-medium text-text">{fileName}</dd>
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
      title={`Import payroll · ${monthName(month)}`}
      description="Centra checks every row adds up before anything is posted."
      size="lg"
      steps={steps}
      onFinish={async () => {
        setSubmitError("");
        await mutation.mutateAsync().catch(() => undefined);
      }}
      finishLabel="Import and post"
      loading={mutation.isPending}
    />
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
      onOpenChange={(o) => !o && !mutation.isPending && onClose()}
      title="Record a payment"
      description="Posted to the books as paid out of cash and bank. Match it to the bank statement on the Bank page."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="payroll-payment-form" loading={mutation.isPending}>
            Record payment
          </Button>
        </>
      }
    >
      <form id="payroll-payment-form" onSubmit={submit} className="grid gap-4">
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
      size="sm"
      onOpenChange={(o) => !o && !mutation.isPending && onClose()}
      title={`Reverse ${monthName(month)} payroll?`}
      description="Its journal is reversed, so a corrected file can be imported. Use this only before anything is paid."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button variant="danger" loading={mutation.isPending} onClick={() => mutation.mutate()}>
            Reverse payroll
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <p className="text-sm text-muted">This posts a reversing journal entry for {monthName(month)}.</p>
        {formError && (
          <p role="alert" className="text-sm text-danger">
            {formError}
          </p>
        )}
      </div>
    </Dialog>
  );
}

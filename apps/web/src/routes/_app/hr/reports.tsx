import { REPORTS, type ReportKey } from "@finance-desk/contracts";
import { createFileRoute } from "@tanstack/react-router";
import { Download, Lock } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { downloadText, useReport } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/reports")({ component: Reports });

// Payroll is not part of 0.17 (docs/HR-0.17-PLAN.md): the payroll cost report stays on the server, off the screen.
const SHOWN = REPORTS.filter((r) => r.key !== "payroll_cost");

/** HR reports for the companies this person keeps records for, each downloadable as CSV. */
function Reports() {
  const [key, setKey] = useState<ReportKey | null>(null);
  const year = new Date().getFullYear();
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const meta = REPORTS.find((r) => r.key === key);
  const { data, error, isFetching } = useReport(key ?? "headcount", meta?.range ? from : "", meta?.range ? to : "", Boolean(key));
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold">HR reports</h1>
      <p className="mt-1 text-sm text-muted">For the companies you keep HR records for. Reports marked with a lock need a vault grant, and running them is logged.</p>
      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {SHOWN.map((r) => (
          <button key={r.key} type="button" onClick={() => setKey(r.key)} className={`rounded-lg border p-4 text-left text-sm hover:border-accent ${key === r.key ? "border-accent bg-surface-2" : "border-border bg-surface"}`}>
            <p className="flex items-center gap-1.5 font-medium">
              {r.title}
              {r.vault && <Lock className="h-3.5 w-3.5 text-muted" />}
            </p>
            <p className="mt-1 text-muted">{r.about}</p>
          </button>
        ))}
      </div>
      {meta && (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle>{meta.title}</CardTitle>
            <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap [&>*:last-child:nth-child(odd)]:col-span-2 sm:[&>*]:col-span-auto">
              {meta.range && (
                <>
                  <Field label="From" htmlFor="r-from">
                    <Input id="r-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
                  </Field>
                  <Field label="To" htmlFor="r-to">
                    <Input id="r-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
                  </Field>
                </>
              )}
              <Button variant="secondary" size="sm" disabled={!data?.rows.length} onClick={() => data && downloadText(data.csv, `hr-${data.key}${data.from ? `-${data.from}-to-${data.to}` : ""}.csv`)}>
                <Download className="h-4 w-4" /> Download CSV
              </Button>
            </div>
          </CardHeader>
          {isFetching && <p className="px-5 pb-4 text-sm text-muted">Working it out…</p>}
          {error && <p className="px-5 pb-4 text-sm text-danger">{error.message}</p>}
          {data && !isFetching && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-y border-border text-left text-xs text-muted">
                    {data.columns.map((c) => (
                      <th key={c} className="px-3 py-2 font-normal first:pl-5 last:pr-5">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.slice(0, 500).map((r, i) => (
                    <tr key={i} className="border-b border-border last:border-0">
                      {r.map((v, j) => (
                        <td key={j} className={`px-3 py-1.5 first:pl-5 last:pr-5 ${typeof v === "number" ? "text-right" : ""}`}>
                          {v}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.rows.length === 0 && <p className="px-5 py-4 text-sm text-muted">Nothing to show.</p>}
              {data.rows.length > 500 && <p className="px-5 py-3 text-xs text-muted">Showing 500 of {data.rows.length} rows. The CSV has them all.</p>}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

import { CONTRACT_DOC_KIND_LABEL, RecommendRenewal, type ContractDocList, type ContractDocRow } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { FileText } from "lucide-react";
import { useState } from "react";
import { StatusBadge } from "@/components/hr/ContractDocParts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { day, hrKeys, useContractDocs } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/documents/")({ component: Documents });

/** Contract documents: those waiting for your signature, your team's contracts ending, and what HR keeps. */
function Documents() {
  const { data, isLoading, error } = useContractDocs();
  const [show, setShow] = useState<"open" | "all">("open");
  const kept = (data?.kept ?? []).filter((d) => show === "all" || (d.status !== "signed" && d.status !== "cancelled"));
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Contract documents</h1>
          <p className="mt-1 text-sm text-muted">Contracts, renewals, amendments and terminations, drafted, approved and signed in Centra.</p>
        </div>
        {data?.can.draft && (
          <Link to="/hr/contract-templates" className="text-sm text-accent hover:underline">
            Contract templates
          </Link>
        )}
      </div>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Waiting for your signature</CardTitle>
              <Badge tone={data.toSign.length ? "warn" : "neutral"}>{data.toSign.length}</Badge>
            </CardHeader>
            <Rows rows={data.toSign} empty="Nothing for you to sign." />
          </Card>

          {data.toRecommend.length > 0 && <Recommend rows={data.toRecommend} />}

          {data.can.draft && (
            <Card className="mt-6">
              <CardHeader>
                <CardTitle>Kept by HR</CardTitle>
                <div className="flex gap-1">
                  {(["open", "all"] as const).map((s) => (
                    <Button key={s} size="sm" variant={show === s ? "secondary" : "ghost"} onClick={() => setShow(s)}>
                      {s === "open" ? "Under way" : "All"}
                    </Button>
                  ))}
                </div>
              </CardHeader>
              <p className="px-5 pb-3 text-xs text-muted">To draft one, open the person's record and use Draft a document under Contracts.</p>
              <Rows rows={kept} empty={show === "open" ? "No document is under way." : "No contract documents yet."} />
            </Card>
          )}
        </>
      )}
    </div>
  );
}

function Rows({ rows, empty }: { rows: ContractDocRow[]; empty: string }) {
  if (!rows.length) return <p className="px-5 pb-4 text-sm text-muted">{empty}</p>;
  return (
    <ul>
      {rows.map((d) => (
        <li key={d.id} className="border-b border-border last:border-0">
          <Link to="/hr/documents/$id" params={{ id: d.id }} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 hover:bg-surface-2">
            <div className="min-w-0 text-sm">
              <p className="flex flex-wrap items-center gap-2">
                <FileText className="h-4 w-4 text-muted" />
                <span className="font-medium">{d.title}</span>
                <span className="font-mono text-xs text-muted">{d.reference}</span>
              </p>
              <p className="mt-0.5 text-muted">
                {d.employeeName} · {CONTRACT_DOC_KIND_LABEL[d.kind]} · {d.entityName} · {d.waiting}
              </p>
            </div>
            <StatusBadge status={d.status} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

type Ending = ContractDocList["toRecommend"][number];

function Recommend({ rows }: { rows: Ending[] }) {
  const [open, setOpen] = useState<Ending | null>(null);
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Contracts ending in your team</CardTitle>
      </CardHeader>
      <p className="px-5 pb-3 text-xs text-muted">Tell HR whether you recommend renewing each one. HR decides and prepares the renewal.</p>
      <ul>
        {rows.map((r) => (
          <li key={r.contractId} className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3 last:border-0">
            <p className="text-sm">
              <span className="font-medium">{r.employeeName}</span> <span className="text-muted">· ends {day(r.endsOn)}</span>
              {r.recommendation && <Badge className="ml-2">{r.recommendation === "renew" ? "You recommend renewing" : "You recommend not renewing"}</Badge>}
            </p>
            <Button size="sm" variant="secondary" onClick={() => setOpen(r)}>
              {r.recommendation ? "Change" : "Recommend"}
            </Button>
          </li>
        ))}
      </ul>
      {open && <RecommendDialog row={open} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function RecommendDialog({ row, onClose }: { row: Ending; onClose: () => void }) {
  const [choice, setChoice] = useState<"renew" | "end">(row.recommendation ?? "renew");
  const [note, setNote] = useState(row.note);
  const [problem, setProblem] = useState("");
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => api("POST /api/hr/contracts/:id/recommend", { params: { id: row.contractId }, body: { recommendation: choice, note } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: hrKeys.contractDocs });
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Renewal for ${row.employeeName}`} description={`Their contract ends ${day(row.endsOn)}.`}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const checked = RecommendRenewal.safeParse({ recommendation: choice, note });
          if (!checked.success) return setProblem(checked.error.issues[0].message);
          setProblem("");
          save.mutate();
        }}
      >
        <div className="flex gap-4 text-sm">
          {(["renew", "end"] as const).map((c) => (
            <label key={c} className="flex items-center gap-2">
              <input type="radio" name="rec" checked={choice === c} onChange={() => setChoice(c)} />
              {c === "renew" ? "Renew it" : "Don't renew it"}
            </label>
          ))}
        </div>
        <Field label="Why" htmlFor="rec-note" hint={choice === "end" ? "Needed when you don't recommend renewing" : "Optional"} error={problem || undefined}>
          <Input id="rec-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Send to HR
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

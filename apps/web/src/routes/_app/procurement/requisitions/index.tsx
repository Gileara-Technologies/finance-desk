import { PROC_METHOD_LABEL, REQUISITION_STATUS_LABEL } from "@finance-desk/contracts";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { STATUS_TONE, cedis, day, useRequisitions } from "@/lib/procurement";

export const Route = createFileRoute("/_app/procurement/requisitions/")({ component: Requisitions });

/** The person's own requisitions, those they decide, and for the Procurement team every one in its companies. */
function Requisitions() {
  const { data, isLoading, error } = useRequisitions();
  const [filter, setFilter] = useState<"open" | "all">("open");
  const list = (data?.requisitions ?? []).filter((r) => filter === "all" || ["draft", "pending", "approved", "sourcing"].includes(r.status));
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Requisitions</h1>
          <p className="mt-1 text-sm text-muted">{data?.team ? "Every requisition in the companies where you are on the Procurement team, and your own." : "Your requisitions, and those you decide on."}</p>
        </div>
        <Link to="/procurement/requisitions/new">
          <Button>
            <Plus className="h-4 w-4" /> Raise a requisition
          </Button>
        </Link>
      </div>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle>{filter === "open" ? "Open" : "All"}</CardTitle>
            <div className="flex gap-1 text-sm">
              <Button size="sm" variant={filter === "open" ? "primary" : "ghost"} onClick={() => setFilter("open")}>
                Open
              </Button>
              <Button size="sm" variant={filter === "all" ? "primary" : "ghost"} onClick={() => setFilter("all")}>
                All
              </Button>
            </div>
          </CardHeader>
          {list.length === 0 && <p className="px-5 pb-4 text-sm text-muted">No requisitions here.</p>}
          <ul>
            {list.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-3 text-sm last:border-0">
                <div>
                  <p className="flex flex-wrap items-center gap-2">
                    {r.number && <span className="font-mono text-xs text-muted">{r.number}</span>}
                    <Link to="/procurement/requisitions/$id" params={{ id: r.id }} className="font-medium hover:underline">
                      {r.title}
                    </Link>
                    <Badge tone={STATUS_TONE[r.status]}>{REQUISITION_STATUS_LABEL[r.status]}</Badge>
                    {r.splitWarning && <Badge tone="danger">Possible splitting</Badge>}
                  </p>
                  <p className="mt-1 text-muted">
                    {r.entityName} · {PROC_METHOD_LABEL[r.method]} · by {r.requestedByName} on {day(r.createdAt)}
                  </p>
                </div>
                <span className="font-medium">{cedis(r.estimate)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

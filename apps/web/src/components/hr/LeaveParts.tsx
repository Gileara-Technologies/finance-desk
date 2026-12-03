import type { LeaveBalance, LeaveRequest, LeaveStep } from "@finance-desk/contracts";
import { Check, Circle, X } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { day, daysText } from "@/lib/hr";

const STATUS: Record<LeaveRequest["status"], { label: string; tone: "ok" | "warn" | "danger" | "neutral" }> = {
  pending: { label: "Waiting", tone: "warn" },
  approved: { label: "Approved", tone: "ok" },
  declined: { label: "Declined", tone: "danger" },
  withdrawn: { label: "Withdrawn", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

export function LeaveStatus({ status }: { status: LeaveRequest["status"] }) {
  return <Badge tone={STATUS[status].tone}>{STATUS[status].label}</Badge>;
}

/** "Mon 1 Mar – Fri 5 Mar 2027 (from midday)" */
export function leaveDates(r: Pick<LeaveRequest, "startsOn" | "endsOn" | "startHalf" | "endHalf">) {
  const halves = [r.startHalf && "from midday", r.endHalf && "to midday"].filter(Boolean).join(", ");
  const range = r.startsOn === r.endsOn ? day(r.startsOn) : `${day(r.startsOn)} – ${day(r.endsOn)}`;
  return halves ? `${range} (${halves})` : range;
}

/** The leave chain on a request: each step, who acts, and what they decided. */
export function LeaveSteps({ request }: { request: LeaveRequest }) {
  return <ChainSteps steps={request.steps} step={request.step} />;
}

/** An approval chain: each step, who acts, and what they decided. */
export function ChainSteps({ steps, step }: { steps: LeaveStep[]; step: number | null }) {
  return (
    <ol className="mt-2 grid gap-1">
      {steps
        .filter((s) => s.kind !== "initiate")
        .map((s, i) => {
          const index = steps.indexOf(s);
          const declined = s.decisions.find((d) => d.decision === "decline");
          const waiting = step === index;
          return (
            <li key={i} className="flex items-start gap-2 text-xs">
              {declined ? <X className="mt-0.5 h-3.5 w-3.5 text-danger" /> : s.done ? <Check className="mt-0.5 h-3.5 w-3.5 text-success" /> : <Circle className={`mt-0.5 h-3.5 w-3.5 ${waiting ? "text-warn" : "text-muted"}`} />}
              <span className={waiting ? "font-medium" : "text-muted"}>
                {s.label}:{" "}
                {s.decisions.length
                  ? s.decisions.map((d) => `${d.name}${d.note ? ` (“${d.note}”)` : ""}`).join(", ")
                  : s.groups.map((g) => `${g.names.join(" or ") || "nobody yet"}${g.insteadOf ? ` for ${g.insteadOf}` : ""}`).join(" and ")}
                {waiting && " · waiting"}
              </span>
            </li>
          );
        })}
    </ol>
  );
}

export function RequestRow({ request, who, actions }: { request: LeaveRequest; who?: ReactNode; actions?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-5 py-4 last:border-0">
      <div className="min-w-0 text-sm">
        {who && <p className="mb-1">{who}</p>}
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{request.typeName}</span>
          <span>{daysText(request.days)}</span>
          <LeaveStatus status={request.status} />
          {!request.paid && <Badge>Unpaid</Badge>}
          {request.needsDocument && request.status !== "withdrawn" && <Badge title="Add it to the personnel file">Document needed</Badge>}
        </p>
        <p className="mt-1 text-muted">{leaveDates(request)}</p>
        {(request.note || request.covering) && (
          <p className="mt-1 text-xs text-muted">
            {request.note && `“${request.note}”`}
            {request.note && request.covering && " · "}
            {request.covering && `Covering: ${request.covering}`}
          </p>
        )}
        <LeaveSteps request={request} />
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </li>
  );
}

export function BalanceTiles({ balances }: { balances: LeaveBalance[] }) {
  if (!balances.length) return <p className="text-sm text-muted">No leave with a balance is set up.</p>;
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {balances.map((b) => (
        <div key={b.typeId} className="rounded-lg border border-border p-4">
          <p className="text-sm text-muted">
            {b.typeName}, {b.year}
          </p>
          <p className="mt-1 text-3xl font-semibold">{b.available}</p>
          <p className="text-sm text-muted">days available</p>
          <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
            <dt className="text-muted">Entitlement{b.accrual === "monthly" ? " so far" : ""}</dt>
            <dd className="text-right">{b.entitlement}</dd>
            {b.carriedIn !== 0 && (
              <>
                <dt className="text-muted">Carried over</dt>
                <dd className="text-right">{b.carriedIn}</dd>
              </>
            )}
            {b.adjustments !== 0 && (
              <>
                <dt className="text-muted">Adjustments</dt>
                <dd className="text-right">{b.adjustments > 0 ? `+${b.adjustments}` : b.adjustments}</dd>
              </>
            )}
            <dt className="text-muted">Taken</dt>
            <dd className="text-right">{b.taken}</dd>
            {b.pending > 0 && (
              <>
                <dt className="text-muted">Waiting for approval</dt>
                <dd className="text-right">{b.pending}</dd>
              </>
            )}
          </dl>
          {b.carryOverMax > 0 && <p className="mt-2 text-xs text-muted">Up to {b.carryOverMax} unused days carry into next year.</p>}
        </div>
      ))}
    </div>
  );
}

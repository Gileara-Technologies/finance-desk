import type { ActivityItem, AiRunSummary } from "@finance-desk/contracts";
import { CheckCircle2, ShieldAlert, ShieldCheck, Sparkles, Wrench, XCircle } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { TableSkeleton } from "@/components/ui/skeleton";
import { useAiRuns } from "@/lib/ai";
import { cn } from "@/lib/cn";

export type ActivityFilterMode = "all" | "ai";

/** True when an activity entry was performed through Centra AI. */
export function isAiActivity(item: Pick<ActivityItem, "action" | "summary">): boolean {
  return item.action.startsWith("ai.") || /\bvia Centra AI\b/i.test(item.summary);
}

/** Compact inline badge indicating an action was performed with Centra AI. */
export function AiActivityBadge({ className }: { className?: string }) {
  return (
    <span
      title="Performed under the user's name with Centra AI"
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--cx-module)]/25 bg-[var(--cx-module)]/10 px-1.5 py-0.5 text-[11px] font-medium leading-none text-[var(--cx-module)]",
        className,
      )}
    >
      <Sparkles className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
      <span>Done with AI</span>
    </span>
  );
}

/** Calm segmented filter ("All" | "Done with AI") for activity feeds and audit logs. */
export function AiActivityFilter({
  value,
  onChange,
  aiCount,
  className,
}: {
  value: ActivityFilterMode;
  onChange: (next: ActivityFilterMode) => void;
  aiCount?: number;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label="Filter activity"
      className={cn(
        "inline-flex items-center rounded-lg border border-border bg-surface-2/60 p-0.5 text-xs",
        className,
      )}
    >
      <button
        type="button"
        onClick={() => onChange("all")}
        aria-pressed={value === "all"}
        className={cn(
          "rounded-md px-2.5 py-1 text-[11px] font-medium transition",
          value === "all"
            ? "bg-surface text-text shadow-xs"
            : "text-muted hover:text-text",
        )}
      >
        All
      </button>
      <button
        type="button"
        onClick={() => onChange("ai")}
        aria-pressed={value === "ai"}
        className={cn(
          "inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition",
          value === "ai"
            ? "bg-surface text-[var(--cx-module)] shadow-xs"
            : "text-muted hover:text-text",
        )}
      >
        <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>Done with AI</span>
        {typeof aiCount === "number" && aiCount > 0 && (
          <span className="ml-0.5 tabular-nums text-[10px] text-muted">({aiCount})</span>
        )}
      </button>
    </div>
  );
}

function formatRunTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

function outcomeTone(outcome: string): "ok" | "warn" | "danger" | "neutral" {
  const lower = outcome.toLowerCase();
  if (lower.includes("ok") || lower.includes("reply") || lower.includes("proposal")) return "ok";
  if (lower.includes("refus") || lower.includes("limit") || lower.includes("off")) return "warn";
  if (lower.includes("error") || lower.includes("fail")) return "danger";
  return "neutral";
}

function proposalTone(state: string): "ok" | "warn" | "danger" | "neutral" {
  if (state === "done" || state === "confirmed") return "ok";
  if (state === "pending") return "warn";
  if (state === "declined" || state === "expired") return "neutral";
  return "danger";
}

function RunRow({ run, showPerson }: { run: AiRunSummary; showPerson: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const refusedCount = run.tools.filter((t) => !t.allowed).length;

  return (
    <li className="border-b border-border/80 last:border-b-0">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left text-xs transition hover:bg-surface-2/50"
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <Badge tone={outcomeTone(run.outcome)}>{run.outcome}</Badge>
          {showPerson && (
            <span className="truncate font-medium text-text">{run.personName || run.person}</span>
          )}
          {run.unitName && <span className="text-muted">· {run.unitName}</span>}
          <span className="inline-flex items-center gap-1 tabular-nums text-muted">
            <Wrench className="h-3 w-3 shrink-0" aria-hidden="true" />
            {run.tools.length} tool{run.tools.length === 1 ? "" : "s"}
          </span>
          {refusedCount > 0 && (
            <span className="inline-flex items-center gap-1 font-medium text-warn">
              <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
              {refusedCount} refused
            </span>
          )}
          {run.proposals.map((p) => (
            <Badge key={p.id} tone={proposalTone(p.state)}>
              {p.kind.replace(/_/g, " ")} · {p.state}
            </Badge>
          ))}
        </div>
        <time
          dateTime={run.at}
          title={new Date(run.at).toLocaleString("en-GB")}
          className="shrink-0 whitespace-nowrap text-[11px] tabular-nums text-muted"
        >
          {formatRunTime(run.at)}
        </time>
      </button>

      {expanded && (
        <div className="border-t border-border/60 bg-surface-2/35 px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
            <span>
              Run ID: <span className="font-mono text-text">{run.id.slice(0, 8)}</span>
            </span>
            <span>
              Model: <span className="font-mono text-text">{run.model || "Workers AI"}</span>
            </span>
            {run.person && (
              <span>
                Actor: <span className="text-text">{run.person}</span>
              </span>
            )}
          </div>

          {run.tools.length > 0 ? (
            <div className="mt-2.5 space-y-1.5">
              <p className="text-[11px] font-semibold text-muted">Tool calls (arguments redacted)</p>
              <ul className="space-y-1">
                {run.tools.map((t, idx) => (
                  <li
                    key={`${t.tool}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-surface px-2.5 py-1.5"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {t.allowed && t.ok ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5 shrink-0 text-warn" aria-hidden="true" />
                      )}
                      <span className="font-mono text-[11px] font-medium text-text">{t.tool}</span>
                      <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-muted">
                        {t.tier}
                      </span>
                      {!t.allowed && (
                        <span className="text-[11px] font-medium text-warn">
                          Refused{t.reason ? `: ${t.reason}` : ""}
                        </span>
                      )}
                      {t.allowed && !t.ok && t.reason && (
                        <span className="text-[11px] text-danger">{t.reason}</span>
                      )}
                    </div>
                    {typeof t.rows === "number" && (
                      <span className="shrink-0 text-[11px] tabular-nums text-muted">
                        {t.rows} row{t.rows === 1 ? "" : "s"}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="mt-2 text-[11px] text-muted">No workspace tools were called in this run.</p>
          )}
        </div>
      )}
    </li>
  );
}

/** Metadata-only AI Runs viewer: Admins see company runs and staff see their own runs. */
export function AiRunsContent({
  isAdmin,
  unitId,
  enabled = true,
}: {
  isAdmin: boolean;
  unitId?: string;
  enabled?: boolean;
}) {
  const [scope, setScope] = useState<"mine" | "company">(isAdmin ? "company" : "mine");
  const effectiveScope: "mine" | "company" = isAdmin ? scope : "mine";
  const { data, isLoading, error, refetch, isFetching } = useAiRuns(effectiveScope, unitId, enabled);
  const runs = data?.runs ?? [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-xs text-muted">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
          <span>Metadata only — prompts and replies are never stored on the server.</span>
        </div>

        <div className="flex items-center gap-2">
          {isAdmin && (
            <div
              role="group"
              aria-label="AI runs scope"
              className="inline-flex items-center rounded-lg border border-border bg-surface-2/60 p-0.5"
            >
              <button
                type="button"
                onClick={() => setScope("company")}
                aria-pressed={effectiveScope === "company"}
                className={cn(
                  "rounded-md px-2.5 py-1 text-[11px] font-medium transition",
                  effectiveScope === "company"
                    ? "bg-surface text-text shadow-xs"
                    : "text-muted hover:text-text",
                )}
              >
                Company runs
              </button>
              <button
                type="button"
                onClick={() => setScope("mine")}
                aria-pressed={effectiveScope === "mine"}
                className={cn(
                  "rounded-md px-2.5 py-1 text-[11px] font-medium transition",
                  effectiveScope === "mine"
                    ? "bg-surface text-text shadow-xs"
                    : "text-muted hover:text-text",
                )}
              >
                My runs
              </button>
            </div>
          )}
          <Button variant="secondary" size="sm" onClick={() => void refetch()} disabled={isFetching}>
            Refresh
          </Button>
        </div>
      </div>

      {isLoading ? (
        <TableSkeleton rows={4} />
      ) : error ? (
        <div className="rounded-xl border border-danger/30 bg-danger-bg px-4 py-3 text-xs text-danger">
          {error instanceof Error ? error.message : "Could not load AI runs."}
        </div>
      ) : runs.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface py-8">
          <EmptyState
            compact
            title="No AI runs recorded yet"
            description={
              effectiveScope === "company"
                ? "Company AI tool lookups and proposals will appear here once staff use Centra AI."
                : "Your Centra AI tool lookups and proposals will appear here."
            }
          />
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-surface">
          <ul>
            {runs.map((run) => (
              <RunRow key={run.id} run={run} showPerson={effectiveScope === "company"} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Discord-style modal drawer for inspecting AI runs from inside the Centra AI panel. */
export function AiRunsDialog({
  open,
  onOpenChange,
  isAdmin,
  unitId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isAdmin: boolean;
  unitId?: string;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Centra AI run log"
      description={
        isAdmin
          ? "Audit tool calls, refusals, and proposal states across your company or your own account."
          : "Review your own Centra AI tool calls and proposal outcomes."
      }
      size="lg"
      footer={
        <Button variant="secondary" onClick={() => onOpenChange(false)}>
          Close
        </Button>
      }
    >
      <AiRunsContent isAdmin={isAdmin} unitId={unitId} enabled={open} />
    </Dialog>
  );
}

// The activity log: who did what, when, on which record. It is written after an action has
// succeeded and never undoes it if writing fails. Summaries name the record, never an amount,
// a client's TIN or an account number.
import type { Env } from "./env";
import { nowIso } from "./http";
import type { Role, Tree } from "./units";

export type ActivityKind = "invoice" | "expense" | "request" | "people" | "unit" | "budget" | "settings" | "supplier" | "bank" | "ledger" | "period" | "tax" | "purchase" | "org" | "hr" | "inventory" | "projects";

export interface ActivityInput {
  unitId: string | null;
  kind: ActivityKind;
  recordId?: string | null;
  action: string;
  summary: string;
  actor: string;
}

export async function logActivity(env: Env, input: ActivityInput): Promise<void> {
  try {
    await env.DB.prepare("INSERT INTO activity (id, entity_id, kind, record_id, action, summary, actor, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), input.unitId, input.kind, input.recordId ?? null, input.action, input.summary.slice(0, 300), input.actor, nowIso())
      .run();
  } catch (error) {
    console.error("activity log failed", error);
  }
}

interface ActivityRow {
  id: string;
  entity_id: string | null;
  kind: string;
  record_id: string | null;
  action: string;
  summary: string;
  actor: string;
  at: string;
  name: string | null;
}

/** Admin and record-keeping events: who was added where, settings changed, HR changes. Home hides these; the audit view keeps them. */
const SYSTEM_KINDS = ["org", "people", "settings", "hr", "navigate", "invalid"];

/** Recent activity on the units the person can see (optionally one unit and the units beneath it, or one record). */
export async function listActivity(env: Env, tree: Tree, access: Map<string, Role>, opts: { unitId?: string; recordId?: string; limit?: number; business?: boolean }) {
  const limit = Math.min(Math.max(Number(opts.limit) || 30, 1), 100);
  let ids = [...access.keys()];
  if (opts.unitId) {
    const within = new Set(tree.subtree(opts.unitId).map((u) => u.id));
    ids = ids.filter((id) => within.has(id));
  }
  if (!ids.length) return { activity: [] };
  const marks = ids.map(() => "?").join(",");
  const byRecord = (opts.recordId ? " AND a.record_id = ?" : "") + (opts.business ? ` AND a.kind NOT IN (${SYSTEM_KINDS.map((k) => `'${k}'`).join(",")})` : "");
  const { results } = await env.DB.prepare(
    `SELECT a.id, a.entity_id, a.kind, a.record_id, a.action, a.summary, a.actor, a.at, u.name
       FROM activity a LEFT JOIN users u ON lower(u.email) = lower(a.actor)
      WHERE a.entity_id IN (${marks})${byRecord}
      ORDER BY a.at DESC LIMIT ?`,
  )
    .bind(...ids, ...(opts.recordId ? [opts.recordId] : []), limit)
    .all<ActivityRow>();
  return {
    activity: results.map((r) => ({
      id: r.id,
      unitId: r.entity_id,
      unitName: r.entity_id && tree.byId.has(r.entity_id) ? tree.get(r.entity_id).name : "",
      kind: r.kind,
      recordId: r.record_id,
      action: r.action,
      summary: r.summary,
      actor: r.actor,
      actorName: r.name || "",
      at: r.at,
    })),
  };
}

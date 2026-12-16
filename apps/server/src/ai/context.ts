// Who the agent is acting as, built once per request from the signed-in session. This is the only
// source of identity, company and roles: the model never passes an email, a company or a role.
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import type { Env } from "../env";
import { nowIso } from "../http";
import { moduleAccessFor, modulesOf } from "../modules";
import { companyUnits } from "../payables";
import { DEFAULT_MODEL } from "../reader";
import { atLeast, type Role, type Tree } from "../units";

export function modelFor(env: Env): string {
  return env.AI_AGENT_MODEL || env.RECEIPT_MODEL || DEFAULT_MODEL;
}

export function resolveUnitId(tree: Tree, access: Map<string, Role>, requested?: string | null, headerUnit?: string | null): string {
  const candidates = [requested, headerUnit, ...access.keys(), ...tree.byId.keys()];
  for (const id of candidates) {
    if (id && tree.byId.has(id)) return id;
  }
  throw new InvoiceError("No active company or unit is available", 404);
}

export function holdingIdFor(tree: Tree, unitId: string): string {
  const chain = tree.chain(unitId);
  return chain[0]?.id ?? unitId;
}

export function isAnyAdmin(access: Map<string, Role>, tree: Tree, targetUnitId?: string): boolean {
  if (targetUnitId && tree.byId.has(targetUnitId)) {
    const legalId = tree.legalUnit(targetUnitId).id;
    const holdingId = holdingIdFor(tree, targetUnitId);
    if (
      atLeast(access.get(targetUnitId), "admin") ||
      atLeast(access.get(legalId), "admin") ||
      atLeast(access.get(holdingId), "admin")
    ) {
      return true;
    }
  }
  for (const role of access.values()) {
    if (atLeast(role, "admin")) return true;
  }
  return false;
}

export type AiLevel = "off" | "read" | "draft" | "act";
export const AI_LEVELS: AiLevel[] = ["off", "read", "draft", "act"];
/** Rollout stage a level allows: off = 0 (disabled), read = stage 1 tools, draft = stage 2, act = stage 3. */
export const LEVEL_STAGE: Record<AiLevel, number> = { off: 0, read: 1, draft: 2, act: 3 };
/** Today's behaviour (reads, drafts and submit-your-own) until an Admin says otherwise. */
export const DEFAULT_AI_LEVEL: AiLevel = "draft";

export interface AiConfig {
  enabled: boolean;
  level: AiLevel;
}

/** The company's own setting wins, then the holding's, then the default. Set by that company's Admin. */
export async function aiConfigFor(env: Env, tree: Tree, unitId: string): Promise<AiConfig> {
  const legalId = tree.legalUnit(unitId).id;
  const holdingId = holdingIdFor(tree, unitId);
  const ids = legalId === holdingId ? [legalId] : [legalId, holdingId];
  const marks = ids.map(() => "?").join(",");
  const { results } = await env.DB.prepare(`SELECT entity_id, data FROM settings WHERE entity_id IN (${marks})`)
    .bind(...ids)
    .all<{ entity_id: string; data: string }>();

  const byId = new Map<string, Record<string, unknown>>();
  for (const row of results) {
    try {
      const parsed = JSON.parse(row.data);
      if (parsed && typeof parsed === "object") byId.set(row.entity_id, parsed as Record<string, unknown>);
    } catch {
      // Ignore malformed settings JSON.
    }
  }
  const pick = <T>(key: string, ok: (v: unknown) => v is T): T | undefined => {
    for (const id of ids) {
      const v = byId.get(id)?.[key];
      if (ok(v)) return v;
    }
    return undefined;
  };
  return {
    enabled: pick("ai_assistant_enabled", (v): v is boolean => typeof v === "boolean") ?? true,
    level: pick("ai_level", (v): v is AiLevel => typeof v === "string" && (AI_LEVELS as string[]).includes(v)) ?? DEFAULT_AI_LEVEL,
  };
}

export async function isAiEnabled(env: Env, tree: Tree, unitId: string): Promise<boolean> {
  return (await aiConfigFor(env, tree, unitId)).enabled;
}

export async function setAiSettings(env: Env, entityId: string, change: { enabled?: boolean; level?: AiLevel }): Promise<void> {
  const row = await env.DB.prepare("SELECT data FROM settings WHERE entity_id = ?")
    .bind(entityId)
    .first<{ data: string }>();
  let data: Record<string, unknown> = {};
  if (row?.data) {
    try {
      const parsed = JSON.parse(row.data);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        data = parsed as Record<string, unknown>;
      }
    } catch {
      data = {};
    }
  }
  if (change.enabled !== undefined) data.ai_assistant_enabled = change.enabled;
  if (change.level !== undefined) data.ai_level = change.level;
  await env.DB.prepare(
    `INSERT INTO settings (entity_id, data, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (entity_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
  )
    .bind(entityId, JSON.stringify(data), nowIso())
    .run();
}

export function escapeSqlLike(q: string): string {
  return q.replace(/[!%_]/g, (c) => `!${c}`);
}

export interface AgentRuntimeContext {
  env: Env;
  tree: Tree;
  email: string;
  emailNorm: string;
  userName: string;
  userTitle: string;
  access: Map<string, Role>;
  unitId: string;
  legalId: string;
  unitIds: string[];
  activeUnitName: string;
  activeUnitKind: string;
  currentPath: string;
  today: string;
  hasFinanceAccess: boolean;
  financeRole: Role;
  hrRole: string | null;
  procRole: string | null;
  invRole: string | null;
  pmRole: string | null;
  mods: Awaited<ReturnType<typeof modulesOf>>;
}

export async function buildAgentContext(
  env: Env,
  tree: Tree,
  email: string,
  access: Map<string, Role>,
  unitId: string,
  currentPath: string,
): Promise<AgentRuntimeContext> {
  const emailNorm = normaliseEmail(email);
  const unit = tree.get(unitId);
  const { legalId, unitIds } = companyUnits(tree, unitId);
  const resolvedFinanceRole = access.get(unitId) ?? access.get(legalId);
  const hasFinanceAccess = Boolean(resolvedFinanceRole);
  const financeRole: Role = resolvedFinanceRole ?? "viewer";

  const [userRow, hrAccess, procAccess, invAccess, pmAccess, mods] = await Promise.all([
    env.DB.prepare("SELECT name, title FROM users WHERE email_norm = ? LIMIT 1")
      .bind(emailNorm)
      .first<{ name: string; title: string }>(),
    moduleAccessFor(env, tree, email, "hr"),
    moduleAccessFor(env, tree, email, "procurement"),
    moduleAccessFor(env, tree, email, "inventory"),
    moduleAccessFor(env, tree, email, "projects"),
    modulesOf(env, tree, legalId),
  ]);

  const hrRole = hrAccess.get(unitId) ?? hrAccess.get(legalId) ?? null;
  const procRole = procAccess.get(unitId) ?? procAccess.get(legalId) ?? null;
  const invRole = invAccess.get(unitId) ?? invAccess.get(legalId) ?? null;
  const pmRole = pmAccess.get(unitId) ?? pmAccess.get(legalId) ?? null;

  return {
    env,
    tree,
    email,
    emailNorm,
    userName: userRow?.name || email.split("@")[0] || "Staff",
    userTitle: userRow?.title || "",
    access,
    unitId,
    legalId,
    unitIds,
    activeUnitName: unit.name,
    activeUnitKind: unit.kind,
    currentPath: currentPath || "/",
    today: isoToday(),
    hasFinanceAccess,
    financeRole,
    hrRole,
    procRole,
    invRole,
    pmRole,
    mods,
  };
}

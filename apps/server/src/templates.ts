// Expenditure request templates: a person saves a request they make again and again (rent,
// internet, fuel) and starts the next one from it. Templates are their own, for one unit, and hold
// only the request's fields: never a number, status, approvals or signatures.
import { InvoiceError, MAX_ITEMS, normaliseEmail } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { requireRole, type Role, type Tree } from "./units";

const KEPT = ["types", "typeOther", "department", "project", "requester", "lineManager", "payee", "reason", "paymentRoute", "budgetLine", "supplierId", "documents"] as const;
const MAX_TEMPLATES = 30;

function clip(v: unknown, n = 2000): string {
  return String(v ?? "").slice(0, n);
}

export async function listTemplates(env: Env, email: string, unitId: string) {
  const { results } = await env.DB.prepare("SELECT id, entity_id, name, data, created_at FROM expense_templates WHERE email_norm = ? AND (? = '' OR entity_id = ?) ORDER BY name")
    .bind(normaliseEmail(email), unitId, unitId)
    .all<{ id: string; entity_id: string; name: string; data: string; created_at: string }>();
  return { templates: results.map((r) => ({ id: r.id, unitId: r.entity_id, name: r.name, createdAt: r.created_at, ...JSON.parse(r.data) })) };
}

export async function saveTemplate(env: Env, tree: Tree, access: Map<string, Role>, email: string, body: Record<string, unknown>) {
  const unitId = String(body.unitId || "");
  if (!tree.byId.has(unitId)) throw new InvoiceError("Say which unit the template is for");
  requireRole(access, unitId, "staff");
  const name = String(body.name || "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!name) throw new InvoiceError("Give the template a name, e.g. Office rent");
  const src = (body.request && typeof body.request === "object" ? body.request : {}) as Record<string, unknown>;
  const data: Record<string, unknown> = {};
  for (const k of KEPT) if (k in src) data[k] = k === "types" ? (Array.isArray(src.types) ? src.types.map(String).slice(0, 5) : []) : clip(src[k]);
  const items = Array.isArray(src.items) ? src.items.slice(0, MAX_ITEMS) : [];
  data.items = items.map((i) => ({ description: clip((i as Record<string, unknown>)?.description, 300), qty: clip((i as Record<string, unknown>)?.qty, 20), unit: clip((i as Record<string, unknown>)?.unit, 20) })).filter((i) => i.description || i.unit);
  const norm = normaliseEmail(email);
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM expense_templates WHERE email_norm = ?").bind(norm).first<{ n: number }>();
  const same = await env.DB.prepare("SELECT id FROM expense_templates WHERE email_norm = ? AND entity_id = ? AND lower(name) = lower(?)").bind(norm, unitId, name).first<{ id: string }>();
  if (same) {
    await env.DB.prepare("UPDATE expense_templates SET data = ?, created_at = ? WHERE id = ?").bind(JSON.stringify(data), nowIso(), same.id).run();
    return { id: same.id, name, unitId, replaced: true };
  }
  if ((count?.n ?? 0) >= MAX_TEMPLATES) throw new InvoiceError(`You can keep up to ${MAX_TEMPLATES} templates. Remove one first.`);
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO expense_templates (id, email_norm, entity_id, name, data, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(id, norm, unitId, name, JSON.stringify(data), nowIso()).run();
  return { id, name, unitId, replaced: false };
}

export async function removeTemplate(env: Env, email: string, id: string) {
  const r = await env.DB.prepare("DELETE FROM expense_templates WHERE id = ? AND email_norm = ?").bind(id, normaliseEmail(email)).run();
  if (!r.meta.changes) throw new InvoiceError("No such template", 404);
  return { removed: id };
}

// Search across everything a person can see: invoices, quotes, expenditure and invoice requests,
// purchase orders, suppliers, saved clients and people. Each kind follows the same role rules as its
// page: finance records (suppliers, clients, quotes) need finance; invoices also show to viewers.
import { normaliseEmail } from "@finance-desk/core";
import type { Env } from "./env";
import type { Role, Tree } from "./units";

const RANK: Record<Role, number> = { viewer: 1, staff: 2, approver: 3, finance: 4, admin: 5 };
const PER_KIND = 6;

export interface SearchHit {
  type: "invoice" | "quote" | "expense" | "request" | "order" | "supplier" | "client" | "person";
  id: string;
  unitId: string;
  unitName: string;
  title: string;
  sub: string;
  link: string;
}

/** Escape LIKE wildcards so a search for "50%" means 50%. */
function like(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export async function search(env: Env, tree: Tree, access: Map<string, Role>, email: string, rawQuery: string): Promise<{ query: string; hits: SearchHit[] }> {
  const query = String(rawQuery || "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (query.length < 2) return { query, hits: [] };
  const pattern = like(query);
  // alsoManagers: a Manager (approver, and the old read-only viewer) sees the company's records.
  const allowed = (min: Role, alsoManagers = false) => [...access.entries()].filter(([, r]) => RANK[r] >= RANK[min] || (alsoManagers && (r === "viewer" || r === "approver"))).map(([id]) => id);
  const unitName = (id: string) => tree.byId.get(id)?.name || id;
  const hits: SearchHit[] = [];
  const marks = (ids: string[]) => ids.map(() => "?").join(",");

  async function rows<T>(sql: string, ids: string[], extra: unknown[]): Promise<T[]> {
    if (!ids.length) return [];
    const { results } = await env.DB.prepare(sql.replace("{UNITS}", marks(ids))).bind(...ids, ...extra).all<T>();
    return results;
  }

  type R = { id: string; entity_id: string; number: string | null; status: string; a: string | null; b: string | null };
  const ESC = "ESCAPE '\\'";

  const invoices = await rows<R>(
    `SELECT id, entity_id, number, status, json_extract(data, '$.client.name') AS a, NULL AS b FROM invoices WHERE entity_id IN ({UNITS}) AND (number LIKE ? ${ESC} OR json_extract(data, '$.client.name') LIKE ? ${ESC}) ORDER BY updated_at DESC LIMIT ${PER_KIND}`,
    allowed("finance", true), [pattern, pattern]);
  for (const r of invoices) hits.push({ type: "invoice", id: r.id, unitId: r.entity_id, unitName: unitName(r.entity_id), title: `${r.number || "Draft invoice"} · ${r.a || "No client"}`, sub: `Invoice, ${r.status}`, link: `index.html?open=${encodeURIComponent(r.id)}` });

  const quotes = await rows<R>(
    `SELECT id, entity_id, number, status, json_extract(data, '$.client.name') AS a, NULL AS b FROM quotes WHERE entity_id IN ({UNITS}) AND (number LIKE ? ${ESC} OR json_extract(data, '$.client.name') LIKE ? ${ESC}) ORDER BY updated_at DESC LIMIT ${PER_KIND}`,
    allowed("finance"), [pattern, pattern]);
  for (const r of quotes) hits.push({ type: "quote", id: r.id, unitId: r.entity_id, unitName: unitName(r.entity_id), title: `${r.number || "Draft quote"} · ${r.a || "No client"}`, sub: `Quote, ${r.status}`, link: `quotes.html?open=${encodeURIComponent(r.id)}` });

  // Requests: other people's drafts stay private, as in the tracker.
  const staffUnits = allowed("staff");
  const expenses = await rows<R>(
    `SELECT id, entity_id, number, status, json_extract(data, '$.payee') AS a, json_extract(data, '$.reason') AS b FROM expenditures WHERE entity_id IN ({UNITS}) AND (status <> 'draft' OR requested_by = ?) AND (number LIKE ? ${ESC} OR json_extract(data, '$.payee') LIKE ? ${ESC} OR json_extract(data, '$.reason') LIKE ? ${ESC}) ORDER BY updated_at DESC LIMIT ${PER_KIND}`,
    staffUnits, [email, pattern, pattern, pattern]);
  for (const r of expenses) hits.push({ type: "expense", id: r.id, unitId: r.entity_id, unitName: unitName(r.entity_id), title: `${r.number || "Draft request"} · ${r.a || "No payee"}`, sub: `Expenditure request, ${r.status}`, link: `expenditure.html?open=${encodeURIComponent(r.id)}` });

  const requests = await rows<R>(
    `SELECT id, entity_id, number, status, json_extract(data, '$.clientName') AS a, json_extract(data, '$.description') AS b FROM invoice_requests WHERE entity_id IN ({UNITS}) AND (status <> 'draft' OR requested_by = ?) AND (number LIKE ? ${ESC} OR json_extract(data, '$.clientName') LIKE ? ${ESC} OR json_extract(data, '$.description') LIKE ? ${ESC}) ORDER BY updated_at DESC LIMIT ${PER_KIND}`,
    staffUnits, [email, pattern, pattern, pattern]);
  for (const r of requests) hits.push({ type: "request", id: r.id, unitId: r.entity_id, unitName: unitName(r.entity_id), title: `${r.number || "Draft request"} · ${r.a || "No client"}`, sub: `Invoice request, ${r.status}${r.b ? ` · ${r.b}` : ""}`, link: "request.html" });

  const orders = await rows<R>(
    `SELECT o.id, o.entity_id, o.number, o.status, s.name AS a, NULL AS b FROM purchase_orders o LEFT JOIN suppliers s ON s.id = o.supplier_id WHERE o.entity_id IN ({UNITS}) AND (o.number LIKE ? ${ESC} OR s.name LIKE ? ${ESC}) ORDER BY o.updated_at DESC LIMIT ${PER_KIND}`,
    staffUnits, [pattern, pattern]);
  for (const r of orders) hits.push({ type: "order", id: r.id, unitId: r.entity_id, unitName: unitName(r.entity_id), title: `${r.number || "Draft order"} · ${r.a || "No supplier"}`, sub: `Purchase order, ${r.status}`, link: `orders.html?open=${encodeURIComponent(r.id)}` });

  const financeUnits = allowed("finance");
  const suppliers = await rows<{ id: string; entity_id: string; name: string; tin: string }>(
    `SELECT id, entity_id, name, tin FROM suppliers WHERE entity_id IN ({UNITS}) AND active = 1 AND (name LIKE ? ${ESC} OR tin LIKE ? ${ESC}) ORDER BY name LIMIT ${PER_KIND}`,
    financeUnits, [pattern, pattern]);
  for (const r of suppliers) hits.push({ type: "supplier", id: r.id, unitId: r.entity_id, unitName: unitName(r.entity_id), title: r.name, sub: r.tin ? `Supplier · TIN ${r.tin}` : "Supplier", link: "payables.html" });

  const clients = await rows<{ id: string; entity_id: string; a: string | null; b: string | null }>(
    `SELECT id, entity_id, json_extract(data, '$.name') AS a, json_extract(data, '$.tin') AS b FROM clients WHERE entity_id IN ({UNITS}) AND (json_extract(data, '$.name') LIKE ? ${ESC} OR json_extract(data, '$.tin') LIKE ? ${ESC}) LIMIT ${PER_KIND}`,
    financeUnits, [pattern, pattern]);
  for (const r of clients) hits.push({ type: "client", id: r.id, unitId: r.entity_id, unitName: unitName(r.entity_id), title: r.a || "Client", sub: r.b ? `Client · TIN ${r.b}` : "Client", link: `statements.html?name=${encodeURIComponent(r.a || "")}` });

  // People who hold a role in any unit this person can see.
  const units = [...access.keys()];
  const people = await rows<{ email: string; name: string; title: string; entity_id: string }>(
    `SELECT DISTINCT u.email, u.name, u.title, m.entity_id FROM users u JOIN memberships m ON m.email_norm = u.email_norm WHERE m.entity_id IN ({UNITS}) AND u.active = 1 AND (u.name LIKE ? ${ESC} OR u.email LIKE ? ${ESC} OR u.title LIKE ? ${ESC}) LIMIT 20`,
    units, [pattern, pattern, pattern]);
  const seen = new Set<string>();
  for (const p of people) {
    const key = normaliseEmail(p.email);
    if (seen.has(key) || seen.size >= PER_KIND) continue;
    seen.add(key);
    hits.push({ type: "person", id: p.email, unitId: p.entity_id, unitName: unitName(p.entity_id), title: p.name || p.email, sub: [p.title, p.email].filter(Boolean).join(" · "), link: "" });
  }
  return { query, hits };
}

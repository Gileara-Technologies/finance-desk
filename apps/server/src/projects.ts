// Projects and cost centres: a register on each legal company, shared by its units.
// - An expenditure request names one in its "project" field (by code or name).
// - An invoice is tagged with one from the invoice page.
// - Each shows its budget, income (invoices, before tax), spend (paid), committed (authorised,
//   not yet paid) and what is left, so a project's margin and a cost centre's spend are visible.
import { Dec, InvoiceError } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { companyUnits } from "./payables";
import { fromPesewas, toPesewas } from "./receipts";
import type { Tree } from "./units";

interface Row {
  id: string;
  code: string;
  name: string;
  kind: "project" | "cost_centre";
  category: string;
  parent_id: string | null;
  unit_id: string | null;
  budget_pesewas: number;
  starts_on: string | null;
  ends_on: string | null;
  active: number;
}

const key = (t: unknown) => String(t || "").trim().replace(/\s+/g, " ").toLowerCase();

async function rows(env: Env, legalId: string): Promise<Row[]> {
  const { results } = await env.DB.prepare("SELECT id, code, name, kind, category, parent_id, unit_id, budget_pesewas, starts_on, ends_on, active FROM projects WHERE entity_id = ? ORDER BY active DESC, code").bind(legalId).all<Row>();
  return results;
}

export async function listProjects(env: Env, tree: Tree, unitId: string) {
  const { legalId, unitIds } = companyUnits(tree, unitId);
  const list = await rows(env, legalId);
  const byKey = new Map<string, Row>();
  for (const p of list) {
    byKey.set(key(p.code), p);
    byKey.set(key(p.name), p);
  }
  const usage = new Map<string, { income: number; spent: number; committed: number; requests: number; invoices: number }>();
  const use = (id: string) => {
    const u = usage.get(id) || { income: 0, spent: 0, committed: 0, requests: 0, invoices: 0 };
    usage.set(id, u);
    return u;
  };
  const marks = unitIds.map(() => "?").join(",");
  const { results: expenses } = await env.DB.prepare(`SELECT status, data FROM expenditures WHERE entity_id IN (${marks}) AND status IN ('payment', 'paid', 'reconciled')`).bind(...unitIds).all<{ status: string; data: string }>();
  for (const e of expenses) {
    const d = JSON.parse(e.data);
    const p = byKey.get(key(d.project));
    if (!p) continue;
    const u = use(p.id);
    u.requests += 1;
    if (e.status === "payment") u.committed += toPesewas(String(d.approvedAmount || d.totals?.requested || "0"));
    else u.spent += toPesewas(String(d.payment?.amount || d.approvedAmount || "0")) - toPesewas(String(d.payment?.inputVat || "0"));
  }
  const { results: tagged } = await env.DB.prepare(
    `SELECT t.project_id, i.data FROM invoice_projects t JOIN invoices i ON i.id = t.invoice_id WHERE i.status IN ('issued', 'paid') AND i.entity_id IN (${marks})`,
  )
    .bind(...unitIds)
    .all<{ project_id: string; data: string }>();
  for (const t of tagged) {
    const d = JSON.parse(t.data);
    const tot = d.totals || {};
    const u = use(t.project_id);
    u.invoices += 1;
    u.income += toPesewas(String(tot.gross || "0")) - toPesewas(String(tot.nhil || "0")) - toPesewas(String(tot.getfund || "0")) - toPesewas(String(tot.vat || "0"));
  }
  return {
    company: tree.get(legalId).legalName || tree.get(legalId).name,
    projects: list.map((p) => {
      const u = usage.get(p.id) || { income: 0, spent: 0, committed: 0, requests: 0, invoices: 0 };
      return {
        id: p.id,
        code: p.code,
        name: p.name,
        kind: p.kind,
        category: p.category || (p.kind === "cost_centre" ? "department" : "project"),
        parentId: p.parent_id,
        unitId: p.unit_id,
        budget: fromPesewas(p.budget_pesewas),
        startsOn: p.starts_on,
        endsOn: p.ends_on,
        active: Boolean(p.active),
        income: fromPesewas(u.income),
        spent: fromPesewas(u.spent),
        committed: fromPesewas(u.committed),
        left: fromPesewas(p.budget_pesewas - u.spent - u.committed),
        margin: fromPesewas(u.income - u.spent),
        requests: u.requests,
        invoices: u.invoices,
      };
    }),
  };
}

export async function saveProject(env: Env, tree: Tree, unitId: string, body: Record<string, unknown>, by: string, id = "") {
  const { legalId } = companyUnits(tree, unitId);
  const code = String(body.code || "").trim().toUpperCase().replace(/\s+/g, "-");
  if (!/^[A-Z0-9-]{2,20}$/.test(code)) throw new InvoiceError("Give it a short code of letters and digits, e.g. PRJ-OSU or CC-ADMIN");
  const name = String(body.name || "").trim();
  if (!name || name.length > 100) throw new InvoiceError("Give it a name");
  // Company → department or service component → optional project (a project sits under one of them).
  const category = ["department", "component", "project"].includes(String(body.category)) ? String(body.category) : body.kind === "cost_centre" ? "department" : "project";
  const kind = category === "project" ? "project" : "cost_centre";
  const parentId = category === "project" && body.parentId ? String(body.parentId) : null;
  if (parentId) {
    const parent = await env.DB.prepare("SELECT category FROM projects WHERE id = ? AND entity_id = ?").bind(parentId, legalId).first<{ category: string }>();
    if (!parent || parent.category === "project") throw new InvoiceError("A project sits under a department or a service component");
  }
  const budgetText = String(body.budget ?? "").replaceAll(",", "").trim() || "0";
  const budget = Dec.parse(budgetText);
  if (!budget || budget.cmp(Dec.zero()) < 0) throw new InvoiceError("Enter the budget as an amount, or 0");
  const dates = ["startsOn", "endsOn"].map((k) => {
    const v = String(body[k] || "");
    if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new InvoiceError("Dates must be real dates");
    return v || null;
  });
  const twin = await env.DB.prepare("SELECT id FROM projects WHERE entity_id = ? AND (upper(code) = ? OR lower(name) = ?) AND id <> ?").bind(legalId, code, key(name), id).first();
  if (twin) throw new InvoiceError("Another project already has that code or name", 409);
  const active = body.active === false ? 0 : 1;
  if (id) {
    const r = await env.DB.prepare("UPDATE projects SET code = ?, name = ?, kind = ?, category = ?, parent_id = ?, budget_pesewas = ?, starts_on = ?, ends_on = ?, active = ? WHERE id = ? AND entity_id = ?")
      .bind(code, name, kind, category, parentId, toPesewas(budget), dates[0], dates[1], active, id, legalId)
      .run();
    if (!r.meta.changes) throw new InvoiceError("No such project", 404);
  } else {
    id = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO projects (id, entity_id, code, name, kind, category, parent_id, budget_pesewas, starts_on, ends_on, active, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)")
      .bind(id, legalId, code, name, kind, category, parentId, toPesewas(budget), dates[0], dates[1], by, nowIso())
      .run();
  }
  return (await listProjects(env, tree, unitId)).projects.find((p) => p.id === id)!;
}

/** Tag an invoice with a project, or clear it with an empty id. */
export async function tagInvoice(env: Env, tree: Tree, unitId: string, invoiceId: string, projectId: string) {
  const inv = await env.DB.prepare("SELECT id FROM invoices WHERE id = ? AND entity_id = ?").bind(invoiceId, unitId).first();
  if (!inv) throw new InvoiceError("No such invoice", 404);
  if (!projectId) {
    await env.DB.prepare("DELETE FROM invoice_projects WHERE invoice_id = ?").bind(invoiceId).run();
    return { invoiceId, projectId: null };
  }
  const { legalId } = companyUnits(tree, unitId);
  const p = await env.DB.prepare("SELECT id FROM projects WHERE id = ? AND entity_id = ?").bind(projectId, legalId).first();
  if (!p) throw new InvoiceError("No such project", 404);
  await env.DB.prepare("INSERT INTO invoice_projects (invoice_id, project_id) VALUES (?, ?) ON CONFLICT (invoice_id) DO UPDATE SET project_id = excluded.project_id").bind(invoiceId, projectId).run();
  return { invoiceId, projectId };
}

export async function invoiceProject(env: Env, invoiceId: string): Promise<string | null> {
  const r = await env.DB.prepare("SELECT project_id FROM invoice_projects WHERE invoice_id = ?").bind(invoiceId).first<{ project_id: string }>();
  return r?.project_id || null;
}

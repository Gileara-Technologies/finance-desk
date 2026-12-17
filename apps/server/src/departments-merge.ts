// Turning an old component "company" (Gileara Technologies) into a department of its company
// (decided 2026-12-16). Its records move to the company and are tagged with the department, its
// people's roles move up, and the unit is marked merged, so it is no longer listed anywhere.
// Everything happens in one batch: it all moves or none of it does. A backup is made first.
import type { MergeCandidate } from "@finance-desk/contracts";
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import { applyRoleStatements, describe, givenOn, mergeAccess, type Access } from "./access";
import { logActivity } from "./activity";
import { runBackup } from "./backups";
import type { Env } from "./env";
import { nowIso } from "./http";
import { requireRole, type Role, type Tree, type Unit } from "./units";

/** Tables whose rows move to the company as they are. */
const MOVE = [
  "invoices", "quotes", "clients", "invoice_requests", "expenditures", "purchase_orders",
  "activity", "adjustments", "attachments", "bank_accounts", "bank_lines", "comments", "contract_documents",
  "contract_templates", "credit_notes", "employment", "expense_templates", "fixed_assets", "hr_cases",
  "hr_checklist_templates", "hr_checklists", "hr_flows", "integrations_api_keys", "integrations_webhooks",
  "inv_alerts", "inv_asset_custody", "inv_asset_maintenance", "inv_categories", "inv_grns", "inv_items",
  "inv_requisitions", "inv_stock_levels", "inv_stock_movements", "inv_stocktakes", "inv_units", "inv_warehouses",
  "invoice_emails", "journals", "notifications", "pay_changes", "payment_attempts", "payment_batches",
  "payment_links", "payroll_drafts", "payroll_runs", "petty_boxes", "pm_departments", "pm_feedback", "pm_projects",
  "pm_task_attachments", "pm_tasks", "positions", "proc_events", "proc_flows", "proc_frameworks",
  "proc_portal_invites", "proc_receipts", "proc_reminder_log", "proc_requisitions", "proc_supplier_ratings",
  "proc_vetting", "projects", "receipts", "recurring_invoices", "review_cycles", "salary_bands", "scenarios",
  "staff_intake_invites", "statutory_payments", "suppliers", "training_courses", "vacancies", "vat_remittances",
  "wht_remittances",
];
/** One row per company and period: the company's own row wins, so only missing ones move. */
const MOVE_IF_FREE = ["budgets", "periods", "asset_runs", "report_subscriptions"];
/** Columns naming a unit under another name. */
const MOVE_COLUMNS: [string, string][] = [
  ["ai_runs", "unit_id"], ["ai_proposals", "unit_id"], ["batch_items", "unit_id"],
  ["timesheet_entries", "home_entity_id"], ["timesheet_entries", "target_entity_id"],
  ["internal_recharges", "lending_entity_id"], ["internal_recharges", "borrowing_entity_id"],
  ["inv_transfers", "from_entity_id"], ["inv_transfers", "to_entity_id"],
];
/** Names and numbers unique within a company: a clash gets the old unit's prefix on the end. */
const RENAME_ON_CLASH: [string, string][] = [
  ["quotes", "number"], ["purchase_orders", "number"], ["credit_notes", "number"], ["payment_batches", "number"],
  ["proc_events", "number"], ["proc_frameworks", "number"], ["proc_receipts", "receipt_no"], ["proc_requisitions", "number"],
  ["inv_grns", "grn_no"], ["inv_requisitions", "req_no"], ["inv_stocktakes", "count_no"], ["inv_items", "sku"],
  ["inv_warehouses", "code"], ["inv_units", "abbreviation"], ["fixed_assets", "asset_tag"], ["projects", "code"],
  ["pm_departments", "name"],
];
/** Documents that carry the department that raised them. */
const TAGGED = ["invoices", "quotes", "clients", "invoice_requests", "expenditures", "purchase_orders"];
/** Numbered by a yearly sequence that must stay unique in the company. */
const SEQUENCED = ["invoices", "invoice_requests", "expenditures"];

const COUNTED: [string, string][] = [
  ["invoices", "Invoices"], ["quotes", "Quotes"], ["clients", "Clients"], ["invoice_requests", "Invoice tickets"],
  ["expenditures", "Expense requests"], ["purchase_orders", "Purchase orders"], ["journals", "Ledger entries"],
  ["employment", "Staff job records"], ["pm_projects", "Projects"], ["pm_tasks", "Project tasks"],
];

async function peopleOn(env: Env, unitId: string): Promise<string[]> {
  const { results } = await env.DB.prepare(
    "SELECT email_norm FROM access_roles WHERE entity_id = ?1 UNION SELECT email_norm FROM memberships WHERE entity_id = ?1 UNION SELECT email_norm FROM module_roles WHERE entity_id = ?1",
  )
    .bind(unitId)
    .all<{ email_norm: string }>();
  return results.map((r) => r.email_norm);
}

/** Who holds a role on the part, and what each already holds on the company. */
async function rolesOn(env: Env, unit: Unit) {
  const norms = await peopleOn(env, unit.id);
  return Promise.all(
    norms.map(async (norm) => {
      const [part, whole, user] = await Promise.all([
        givenOn(env, norm, unit.id),
        givenOn(env, norm, unit.parentId!),
        env.DB.prepare("SELECT email, name FROM users WHERE email_norm = ?").bind(norm).first<{ email: string; name: string }>(),
      ]);
      return { email: user?.email ?? norm, name: user?.name || user?.email || norm, onPart: part ? describe(part) : "", onCompany: whole ? describe(whole) : null };
    }),
  );
}

export async function mergePreview(env: Env, unit: Unit): Promise<MergeCandidate> {
  // One subquery each: D1 allows only a few terms in a UNION.
  const sql = `SELECT ${COUNTED.map(([t], i) => `(SELECT COUNT(*) FROM ${t} WHERE entity_id = ?1) AS n${i}`).join(", ")}`;
  const [row, roles] = await Promise.all([env.DB.prepare(sql).bind(unit.id).first<Record<string, number>>(), rolesOn(env, unit)]);
  return { id: unit.id, name: unit.name, people: roles.length, roles, moves: COUNTED.flatMap(([, label], i) => (row?.[`n${i}`] ? [{ label, count: row[`n${i}`] }] : [])) };
}

/** What someone brings to the company unless the admin keeps their role: the least. */
const staffOnly: Access = { role: "staff", teams: { finance: false, hr: false, procurement: false, inventory: false, projects: false } };

export async function convertComponent(env: Env, tree: Tree, access: Map<string, Role>, actor: string, unitId: string, keep: string[] = []) {
  if (tree.merged.has(unitId)) throw new InvoiceError("It is already a department", 409);
  const unit = tree.get(unitId);
  if (unit.kind !== "component" || !unit.parentId) throw new InvoiceError("Only a component can become a department", 400);
  const company = tree.get(unit.parentId);
  if (company.kind === "component") throw new InvoiceError("Make the component above it a department first", 409);
  requireRole(access, company.id, "admin");
  if (tree.children(unitId).length) throw new InvoiceError("It has units beneath it. Make those departments first.", 409);

  const from = unit.id;
  const to = company.id;
  const now = nowIso();
  const before = await mergePreview(env, unit);
  const existing = await env.DB.prepare("SELECT id FROM org_units WHERE entity_id = ? AND active = 1 AND parent_id IS NULL AND lower(name) = lower(?)").bind(to, unit.name).first<{ id: string }>();
  const departmentId = existing?.id ?? crypto.randomUUID();
  // It cannot be undone from inside Centra, so there is a backup from just before it.
  const backup = await runBackup(env);
  const kept = new Set(keep.map((e) => normaliseEmail(e)));
  const statements: D1PreparedStatement[] = [];
  const run = (sql: string, ...values: unknown[]) => statements.push(env.DB.prepare(sql).bind(...values));

  if (existing) run("UPDATE org_units SET unit_type = 'component', classification = 'business_unit' WHERE id = ?", departmentId);
  else
    run(
      "INSERT INTO org_units (id, code, name, entity_id, classification, unit_type, sort, created_at) VALUES (?, ?, ?, ?, 'business_unit', 'component', 50, ?)",
      departmentId,
      `${company.prefix}-${unit.prefix}-${departmentId.slice(0, 4).toUpperCase()}`,
      unit.name,
      to,
      now,
    );
  // Its component manager becomes the department head; that office ends.
  run(
    `UPDATE org_units SET head_norm = COALESCE(head_norm, (SELECT h.email_norm FROM office_holders h JOIN offices o ON o.id = h.office_id
       WHERE o.kind = 'component_manager' AND o.entity_id = ?1 AND h.starts_on <= ?2 AND (h.ends_on IS NULL OR h.ends_on > ?2) ORDER BY h.starts_on DESC LIMIT 1)) WHERE id = ?3`,
    from,
    isoToday(),
    departmentId,
  );
  run("UPDATE office_holders SET ends_on = ?1 WHERE ends_on IS NULL AND office_id IN (SELECT id FROM offices WHERE entity_id = ?2)", isoToday(), from);
  // Documents already issued keep the look they were issued with.
  for (const t of ["invoices", "expenditures"]) run(`UPDATE ${t} SET data = json_set(data, '$.brand', json_object('unit', ?1, 'name', ?2)) WHERE entity_id = ?1 AND status <> 'draft'`, from, unit.name);
  // Its own org units become the department's teams.
  run("UPDATE org_units SET parent_id = ?1, unit_type = 'team', entity_id = ?2 WHERE entity_id = ?3 AND id <> ?1", departmentId, to, from);

  // Mark it first: the append-only tables allow a move only into the company it merged into.
  run("UPDATE entities SET merged_into = ?, active = 0 WHERE id = ?", to, from);

  for (const t of TAGGED) run(`UPDATE ${t} SET department_id = ? WHERE entity_id = ? AND department_id IS NULL`, departmentId, from);
  for (const t of SEQUENCED) run(`UPDATE ${t} SET seq = seq + 1000000 * (SELECT rowid FROM entities WHERE id = ?1) WHERE entity_id = ?1 AND seq IS NOT NULL`, from);
  for (const [t, col] of RENAME_ON_CLASH) run(`UPDATE ${t} SET ${col} = ${col} || '-' || ?1 WHERE entity_id = ?2 AND ${col} IN (SELECT ${col} FROM ${t} WHERE entity_id = ?3)`, unit.prefix, from, to);
  run("UPDATE employment SET org_unit_id = ? WHERE entity_id = ? AND org_unit_id IS NULL", departmentId, from);
  run("UPDATE projects SET unit_id = NULL WHERE unit_id = ?", from);
  // Counters carry on from whichever is further, so a new number never repeats a moved one.
  for (const t of ["inv_numbers", "proc_numbers"])
    run(`INSERT INTO ${t} (entity_id, kind, year, last) SELECT ?1, kind, year, last FROM ${t} WHERE entity_id = ?2 ON CONFLICT (entity_id, kind, year) DO UPDATE SET last = MAX(last, excluded.last)`, to, from);
  for (const t of MOVE) run(`UPDATE ${t} SET entity_id = ? WHERE entity_id = ?`, to, from);
  for (const t of MOVE_IF_FREE) run(`UPDATE OR IGNORE ${t} SET entity_id = ? WHERE entity_id = ?`, to, from);
  for (const [t, col] of MOVE_COLUMNS) run(`UPDATE ${t} SET ${col} = ? WHERE ${col} = ?`, to, from);
  // Its products join the company's catalogue.
  run(
    `INSERT INTO catalogue (entity_id, items, source, updated_at)
       SELECT ?1, (SELECT json_group_array(json(j.value)) FROM catalogue c, json_each(c.items) j WHERE c.entity_id IN (?1, ?2)), source, ?3 FROM catalogue WHERE entity_id = ?2
     ON CONFLICT (entity_id) DO UPDATE SET items = excluded.items, updated_at = excluded.updated_at`,
    to,
    from,
    now,
  );

  // Roles move up: the company role is never lowered, and admin of a part does not become admin of the whole.
  const people = await peopleOn(env, from);
  for (const norm of people) {
    const [part, whole] = await Promise.all([givenOn(env, norm, from), givenOn(env, norm, to)]);
    if (!part) continue;
    statements.push(...applyRoleStatements(env, norm, to, mergeAccess(whole, kept.has(norm) ? part : staffOnly), actor));
    run("INSERT OR IGNORE INTO org_unit_members (org_unit_id, email_norm, added_by, added_at) VALUES (?, ?, ?, ?)", departmentId, norm, actor, now);
  }
  for (const t of ["access_roles", "memberships", "module_roles"]) run(`DELETE FROM ${t} WHERE entity_id = ?`, from);

  await env.DB.batch(statements);
  const moved = before.moves.reduce((n, m) => n + m.count, 0);
  await logActivity(env, { unitId: to, kind: "org", action: "unit", summary: `Made ${unit.name} a component unit of ${company.name}`, actor });
  return { departmentId, moved, people: people.length, backup: backup.id };
}

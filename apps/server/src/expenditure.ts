// Expenditure requests per unit. A request is numbered EXP-<PREFIX>-YYYY-NNN when it is
// submitted, in one D1 batch, so drafts never leave gaps and two submits never collide.
import {
  InvoiceError,
  applyExpenseAction,
  applyRequestFields,
  blankExpense,
  isoToday,
  missingForSubmit,
  normalise,
  pageOneEditable,
  waitingOn,
  type ExpenseRequest,
  type ExpenseStatus,
  type FlowAction,
  type FlowRole,
} from "@finance-desk/core";
import type { Env } from "./env";
import { checkNotStale, nowIso, savedAt } from "./http";
import { type Role, type Tree } from "./units";

interface Row {
  id: string;
  entity_id: string;
  number: string | null;
  status: ExpenseStatus;
  data: string;
  requested_by: string;
}

function fromRow(r: Row): ExpenseRequest {
  return { ...(JSON.parse(r.data) as ExpenseRequest), id: r.id, entityId: r.entity_id, number: r.number, status: r.status, requestedBy: r.requested_by };
}

function toData(r: ExpenseRequest): string {
  const { number: _n, status: _s, ...rest } = r;
  void _n;
  void _s;
  return JSON.stringify(rest);
}

const COLUMNS = "id, entity_id, number, status, data, requested_by";

export class Expenses {
  constructor(
    private env: Env,
    private tree: Tree,
    private unitId: string,
    private email: string,
    private role: Role,
  ) {}

  private get db() {
    return this.env.DB;
  }

  private async row(id: string): Promise<ExpenseRequest> {
    const r = await this.db.prepare(`SELECT ${COLUMNS} FROM expenditures WHERE id = ? AND entity_id = ?`).bind(id, this.unitId).first<Row>();
    if (!r) throw new InvoiceError("No such request", 404);
    return fromRow(r);
  }

  async list() {
    const { results } = await this.db.prepare(`SELECT ${COLUMNS} FROM expenditures WHERE entity_id = ? ORDER BY updated_at DESC`).bind(this.unitId).all<Row>();
    return {
      requests: results.map((r) => {
        const x = fromRow(r);
        return {
          id: x.id,
          number: x.number,
          status: x.status,
          payee: x.payee,
          purpose: x.items.find((i) => i.description)?.description || "",
          total: x.totals.requested,
          dateSubmitted: x.dateSubmitted,
          requestedBy: x.requestedBy,
        };
      }),
    };
  }

  async get(id: string) {
    return this.present(await this.row(id));
  }

  async create() {
    const now = nowIso();
    const record = blankExpense(crypto.randomUUID(), this.unitId, isoToday(), this.email, now);
    // Carry the requester's details from their last request in this unit.
    const last = await this.db
      .prepare(`SELECT ${COLUMNS} FROM expenditures WHERE entity_id = ? AND requested_by = ? ORDER BY created_at DESC LIMIT 1`)
      .bind(this.unitId, this.email)
      .first<Row>();
    if (last) {
      const prev = fromRow(last);
      record.requester = prev.requester;
      record.department = prev.department;
      record.lineManager = prev.lineManager;
      record.paymentRoute = prev.paymentRoute;
    } else {
      record.department = this.tree.get(this.unitId).name;
    }
    await this.db
      .prepare("INSERT INTO expenditures (id, entity_id, number, status, data, requested_by, created_at, updated_at) VALUES (?, ?, NULL, 'draft', ?, ?, ?, ?)")
      .bind(record.id, this.unitId, toData(record), this.email, now, now)
      .run();
    return record;
  }

  async update(id: string, body: Record<string, unknown>) {
    const current = await this.row(id);
    let next = current;
    // Page 1 is locked after submit; the page-2 blocks stay editable until it is closed.
    if (!pageOneEditable(current.status)) {
      if (current.status === "cancelled" || current.status === "paid" || current.status === "reconciled" || current.status === "rejected") {
        throw new InvoiceError(`A ${current.status} request cannot be changed`, 409);
      }
      throw new InvoiceError("Page 1 is locked after submitting. Send it back to change it.", 409);
    }
    checkNotStale(body.expectedUpdatedAt, current.updatedAt, "request");
    next = applyRequestFields(next, body);
    next.updatedAt = savedAt();
    const r = await this.db
      .prepare("UPDATE expenditures SET data = ?, updated_at = ? WHERE id = ? AND entity_id = ? AND status = ?")
      .bind(toData(next), next.updatedAt, id, this.unitId, current.status)
      .run();
    if (!r.meta.changes) throw new InvoiceError("Someone else changed this request. Reload it.", 409);
    return next;
  }

  async delete(id: string) {
    const current = await this.row(id);
    if (current.status !== "draft") throw new InvoiceError("Only a draft can be deleted. Cancel it instead.", 409);
    await this.db.prepare("DELETE FROM expenditures WHERE id = ? AND entity_id = ? AND status = 'draft'").bind(id, this.unitId).run();
  }

  async duplicate(id: string) {
    const source = await this.row(id);
    const fresh = await this.create();
    const copy = applyRequestFields(fresh, {
      ...Object.fromEntries(["typeOther", "department", "project", "requester", "lineManager", "payee", "reason", "paymentRoute", "budgetLine", "missingEvidence", "dateRequired", "documents"].map((k) => [k, (source as unknown as Record<string, unknown>)[k]])),
      types: source.types,
      items: source.items,
    });
    return this.update(copy.id, copy as unknown as Record<string, unknown>);
  }

  /**
   * draft -> endorsement, with a number from the unit's expense series.
   * returned -> endorsement again, keeping the number it already has.
   * Both go through the same completeness check.
   */
  async submit(id: string, input: { opsRequired?: boolean } = {}) {
    const current = await this.row(id);
    if (current.status !== "draft" && current.status !== "returned") throw new InvoiceError("Only a draft can be submitted", 409);
    const missing = missingForSubmit(current);
    if (missing.length) throw new InvoiceError(`Fill these in before submitting: ${missing.join("; ")}`);
    const today = isoToday();
    const now = nowIso();
    const stepped = applyExpenseAction(current, "submit", this.actor(), { opsRequired: Boolean(input.opsRequired) }, today);
    const next: ExpenseRequest = { ...stepped, updatedAt: now };
    if (current.status === "returned") {
      const r = await this.db
        .prepare("UPDATE expenditures SET status = 'endorsement', data = ?, updated_at = ? WHERE id = ? AND entity_id = ? AND status = 'returned'")
        .bind(toData(next), now, id, this.unitId)
        .run();
      if (!r.meta.changes) throw new InvoiceError("Someone else changed this request. Reload it.", 409);
      return this.present(await this.row(id));
    }
    const year = Number(today.slice(0, 4));
    const prefix = this.tree.get(this.unitId).prefix;
    const results = await this.db.batch([
      this.db.prepare("INSERT INTO series (entity_id, kind, year, last) VALUES (?, 'expense', ?, 0) ON CONFLICT (entity_id, kind, year) DO NOTHING").bind(this.unitId, year),
      this.db
        .prepare("UPDATE series SET last = last + 1 WHERE entity_id = ? AND kind = 'expense' AND year = ? AND EXISTS (SELECT 1 FROM expenditures WHERE id = ? AND entity_id = ? AND status = 'draft')")
        .bind(this.unitId, year, id, this.unitId),
      this.db
        .prepare(
          `UPDATE expenditures SET status = 'endorsement', year = ?,
             seq = (SELECT last FROM series WHERE entity_id = ? AND kind = 'expense' AND year = ?),
             number = 'EXP-' || ? || '-' || ? || '-' || printf('%03d', (SELECT last FROM series WHERE entity_id = ? AND kind = 'expense' AND year = ?)),
             data = ?, updated_at = ?
           WHERE id = ? AND entity_id = ? AND status = 'draft'`,
        )
        .bind(year, this.unitId, year, prefix, String(year), this.unitId, year, toData(next), now, id, this.unitId),
    ]);
    if (!results[2].meta.changes) throw new InvoiceError("Only a draft can be submitted", 409);
    return this.present(await this.row(id));
  }

  /** The old shortcut. It no longer skips endorsement or finance. */
  async setStatus(_id: string, _status: string) {
    throw new InvoiceError("An expenditure request moves one step at a time. Endorse, verify, authorise, then pay.", 409);
  }

  async act(id: string, body: Record<string, unknown>) {
    const current = await this.row(id);
    const action = String(body.action || "") as FlowAction;
    // Submitting numbers the request and checks it is complete. It never goes through here.
    if (action === "submit") return this.submit(id, { opsRequired: Boolean(body.opsRequired) });
    const next = applyExpenseAction(current, action, this.actor(), body, isoToday());
    next.updatedAt = savedAt();
    const r = await this.db
      .prepare("UPDATE expenditures SET status = ?, data = ?, updated_at = ? WHERE id = ? AND entity_id = ? AND status = ?")
      .bind(next.status, toData(next), next.updatedAt, id, this.unitId, current.status)
      .run();
    if (!r.meta.changes) throw new InvoiceError("Someone else changed this request. Reload it.", 409);
    return this.present(await this.row(id));
  }

  private actor(): { email: string; role: FlowRole } {
    const role: FlowRole | null = this.role === "admin" || this.role === "finance" ? "finance" : this.role === "approver" ? "approver" : this.role === "staff" ? "staff" : null;
    if (!role) throw new InvoiceError("This needs the staff role on this unit", 403);
    return { email: this.email, role };
  }

  private present(record: ExpenseRequest) {
    return { ...record, waiting: waitingOn(normalise(record)) };
  }
}

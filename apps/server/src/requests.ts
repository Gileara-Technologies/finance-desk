// Invoice tickets. Staff send finance a ticket with what was agreed and the supporting documents
// (terms of reference, proposal, contract). Finance accepts it, drafts the invoice from it (a draft,
// never issued directly), checks and issues it, and the ticket follows the invoice through payment
// and delivery to closing.
//
//   Submitted → Accepted → Invoice drafted → Issued and sent → Part paid / Paid → Work delivered → Closed
//
// The ticket stores its own steps (submitted, accepted, invoiced, delivered, closed). Whether the
// invoice is still a draft, issued, emailed or paid is read from the invoice itself, so the two can
// never disagree. Older requests ("proforma", "issued") still show, read-only.
import { InvoiceError, isoToday, normaliseEmail, parseClient, parseLines, sameClient, type Client } from "@finance-desk/core";
import type { Env } from "./env";
import { checkNotStale, nowIso, savedAt } from "./http";
import { Store } from "./store";
import type { Role, Tree } from "./units";

type Status = "draft" | "waiting" | "returned" | "declined" | "accepted" | "invoiced" | "delivered" | "closed" | "proforma" | "issued";

const RANK: Record<Role, number> = { viewer: 1, staff: 2, approver: 3, finance: 4, admin: 5 };

export const TICKET_STAGES = ["Submitted", "Accepted", "Invoice drafted", "Issued and sent", "Paid", "Work delivered", "Closed"];

interface RequestLine {
  description?: string;
  quantity?: string;
  unitPrice?: string;
}

interface RequestRow {
  id: string;
  number: string | null;
  status: Status;
  data: string;
  requested_by: string;
  document_number: string | null;
  invoice_id: string | null;
  updated_at?: string;
  created_at?: string;
  inv_number?: string | null;
  inv_status?: string | null;
  inv_data?: string | null;
  received?: number | null;
  emailed?: number | null;
}

interface Step {
  step: string;
  by: string;
  on: string;
  note: string;
}

function text(value: unknown, label: string, max = 500): string {
  const t = String(value ?? "").trim();
  if ([...t].length > max) throw new InvoiceError(`${label} is too long`);
  return t;
}

function cleanLines(raw: unknown[]): RequestLine[] {
  return raw.slice(0, 40).flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const line = {
      description: text(row.description, "Line description", 300),
      quantity: text(row.quantity ?? "1", "Line quantity", 20) || "1",
      unitPrice: text(row.unitPrice, "Line price", 20).replace(/,/g, ""),
    };
    return line.description || line.unitPrice ? [line] : [];
  });
}

const SELECT = `SELECT r.id, r.number, r.status, r.data, r.requested_by, r.document_number, r.invoice_id, r.updated_at, r.created_at,
  i.number AS inv_number, i.status AS inv_status, i.data AS inv_data,
  (SELECT COALESCE(SUM(amount_pesewas), 0) FROM receipts WHERE invoice_id = r.invoice_id AND reversed_at IS NULL) AS received,
  (SELECT COUNT(*) FROM invoice_emails WHERE invoice_id = r.invoice_id AND status = 'sent') AS emailed
  FROM invoice_requests r LEFT JOIN invoices i ON i.id = r.invoice_id`;

export class InvoiceRequests {
  constructor(private env: Env, private tree: Tree, private unitId: string, private email: string, private role: Role = "staff") {}

  private get db() {
    return this.env.DB;
  }

  private finance() {
    if (RANK[this.role] < RANK.finance) throw new InvoiceError("This needs the finance role on this unit", 403);
  }

  async list() {
    const { results } = await this.db.prepare(`${SELECT} WHERE r.entity_id = ? ORDER BY r.updated_at DESC`).bind(this.unitId).all<RequestRow>();
    return { requests: results.map((row) => this.present(row)), stages: TICKET_STAGES };
  }

  async create() {
    const id = crypto.randomUUID();
    const now = nowIso();
    const data = JSON.stringify({ clientName: "", clientId: "", clientEmail: "", description: "", neededBy: "", costCentre: "", notes: "", lines: [], steps: [] });
    await this.db.prepare("INSERT INTO invoice_requests (id, entity_id, number, status, data, requested_by, created_at, updated_at) VALUES (?, ?, NULL, 'draft', ?, ?, ?, ?)").bind(id, this.unitId, data, this.email, now, now).run();
    return this.get(id);
  }

  async get(id: string) {
    const row = await this.db.prepare(`${SELECT} WHERE r.id = ? AND r.entity_id = ?`).bind(id, this.unitId).first<RequestRow>();
    if (!row) throw new InvoiceError("No invoice ticket with that id on this unit", 404);
    return this.present(row);
  }

  async update(id: string, body: Record<string, unknown>) {
    const current = await this.get(id);
    if (current.status !== "draft" && current.status !== "returned") throw new InvoiceError("This ticket can no longer be edited", 409);
    if (normaliseEmail(current.requestedBy) !== normaliseEmail(this.email) && RANK[this.role] < RANK.finance) throw new InvoiceError("Only the person who raised it can change it", 403);
    checkNotStale(body.expectedUpdatedAt, current.updatedAt, "request");
    const clientEmail = text(body.clientEmail ?? current.clientEmail, "Client email", 160);
    if (clientEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clientEmail)) throw new InvoiceError("The client's email does not look complete");
    const next = {
      ...current,
      clientName: text(body.clientName ?? current.clientName, "Client"),
      clientId: text(body.clientId ?? current.clientId, "Saved client", 64),
      clientEmail,
      description: text(body.description ?? current.description, "What the invoice is for", 2000),
      neededBy: text(body.neededBy ?? current.neededBy, "Needed by", 10),
      costCentre: text(body.costCentre ?? current.costCentre, "Cost centre", 100),
      notes: text(body.notes ?? current.notes, "Notes", 2000),
      lines: Array.isArray(body.lines) ? cleanLines(body.lines) : current.lines,
    };
    await this.save(id, current.status, next);
    return this.get(id);
  }

  async submit(id: string) {
    const current = await this.get(id);
    if (current.status !== "draft" && current.status !== "returned") throw new InvoiceError("Only a draft can be sent to finance", 409);
    if (!current.clientName || !current.description) throw new InvoiceError("Add the client and what the invoice is for");
    const steps = [...(current.steps || []), this.step(current.status === "returned" ? "resubmitted" : "submitted", "")];
    if (current.number) {
      await this.save(id, "waiting", { ...current, steps });
      return this.get(id);
    }
    const today = isoToday();
    const year = Number(today.slice(0, 4));
    const prefix = this.tree.get(this.unitId).prefix;
    const now = nowIso();
    const results = await this.db.batch([
      this.db.prepare("INSERT INTO series (entity_id, kind, year, last) VALUES (?, 'invoice-request', ?, 0) ON CONFLICT (entity_id, kind, year) DO NOTHING").bind(this.unitId, year),
      this.db.prepare("UPDATE series SET last = last + 1 WHERE entity_id = ? AND kind = 'invoice-request' AND year = ? AND EXISTS (SELECT 1 FROM invoice_requests WHERE id = ? AND status = 'draft')").bind(this.unitId, year, id),
      this.db.prepare(`UPDATE invoice_requests SET status = 'waiting', year = ?, seq = (SELECT last FROM series WHERE entity_id = ? AND kind = 'invoice-request' AND year = ?), number = 'IRQ-' || ? || '-' || ? || '-' || printf('%03d', (SELECT last FROM series WHERE entity_id = ? AND kind = 'invoice-request' AND year = ?)), updated_at = ? WHERE id = ? AND status = 'draft'`).bind(year, this.unitId, year, prefix, String(year), this.unitId, year, now, id),
    ]);
    if (!results[2].meta.changes) throw new InvoiceError("Only a draft can be sent to finance", 409);
    const fresh = await this.get(id);
    await this.save(id, "waiting", { ...fresh, steps });
    return this.get(id);
  }

  /** A step on the ticket. Finance: accept, return, decline, draftInvoice, close. Requester or finance: delivered. */
  async act(id: string, action: string, body: Record<string, unknown>) {
    const current = await this.get(id);
    const note = text(body.decision ?? body.note, "Note", 1000);
    if (action === "accept") {
      this.finance();
      if (current.status !== "waiting") throw new InvoiceError("Only a submitted ticket can be accepted", 409);
      return this.move(current, "waiting", "accepted", this.step("accepted", note));
    }
    if (action === "return") {
      this.finance();
      if (current.status !== "waiting" && current.status !== "accepted") throw new InvoiceError("This ticket is not with finance", 409);
      if (!note) throw new InvoiceError("Say what the requester needs to add or correct");
      return this.move(current, current.status, "returned", this.step("returned", note));
    }
    if (action === "decline") {
      this.finance();
      if (current.status !== "waiting" && current.status !== "accepted" && current.status !== "proforma") throw new InvoiceError("This ticket cannot be declined now", 409);
      if (!note) throw new InvoiceError("Say why it is declined");
      return this.move(current, current.status, "declined", this.step("declined", note));
    }
    if (action === "draftInvoice") return this.draftInvoice(current);
    if (action === "delivered") {
      const mine = normaliseEmail(current.requestedBy) === normaliseEmail(this.email);
      if (!mine && RANK[this.role] < RANK.finance) throw new InvoiceError("The person who raised it, or finance, marks the work delivered", 403);
      if (current.status !== "invoiced") throw new InvoiceError("Mark the work delivered once the invoice is drafted", 409);
      const on = text(body.date, "Date delivered", 10) || isoToday();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) throw new InvoiceError("Enter the date the work was delivered");
      return this.move(current, "invoiced", "delivered", { ...this.step("delivered", note), on }, { deliveredOn: on });
    }
    if (action === "close") {
      this.finance();
      if (current.status !== "delivered" && current.status !== "invoiced") throw new InvoiceError("Close a ticket once its invoice is issued", 409);
      if (current.invoiceStatus === "draft" || !current.invoiceId) throw new InvoiceError("Issue the invoice before closing the ticket", 409);
      return this.move(current, current.status, "closed", this.step("closed", note));
    }
    if (action === "reopen") {
      this.finance();
      if (current.status !== "closed" && current.status !== "declined") throw new InvoiceError("Only a closed or declined ticket can be reopened", 409);
      const back: Status = current.invoiceId ? "invoiced" : "accepted";
      return this.move(current, current.status, back, this.step("reopened", note));
    }
    throw new InvoiceError("That is not a step on an invoice ticket");
  }

  /** Finance makes a DRAFT invoice from the ticket, linked to it. Issuing happens on the invoice. */
  private async draftInvoice(current: Awaited<ReturnType<InvoiceRequests["get"]>>) {
    this.finance();
    if (current.status !== "waiting" && current.status !== "accepted") throw new InvoiceError("Draft the invoice from a ticket that is with finance", 409);
    if (current.invoiceId) return { ...current, invoiceId: current.invoiceId };
    // Prices on the ticket must be amounts; a line without a price is filled in on the invoice.
    const priced = ((current.lines || []) as RequestLine[]).filter((l) => l.description && l.unitPrice);
    if (priced.length) parseLines(priced.map((l, i) => ({ id: `line-${i + 1}`, description: String(l.description), quantity: l.quantity || "1", unitPrice: String(l.unitPrice), unit: "each" })));
    // Claim the ticket first, so a second click cannot make a second draft.
    const claim = await this.db.prepare("UPDATE invoice_requests SET status = 'invoiced', updated_at = ? WHERE id = ? AND entity_id = ? AND status = ? AND invoice_id IS NULL").bind(nowIso(), current.id, this.unitId, current.status).run();
    if (!claim.meta.changes) throw new InvoiceError("Someone has already drafted the invoice for this ticket", 409);
    const store = new Store(this.env, this.tree, this.unitId);
    try {
      const saved = await this.savedClient(store, current.clientId, current.clientName, current.clientEmail);
      const lines = ((current.lines || []) as RequestLine[])
        .filter((l) => l.description)
        .map((l) => ({ id: crypto.randomUUID(), catalogueId: null, description: String(l.description), quantity: l.quantity || "1", unitPrice: l.unitPrice || "", unit: "each" }));
      const draft = await store.createFrom(
        { client: saved.client, lines: lines as never, discountRate: "0", withholdingAgent: saved.withholdingAgent, notes: current.description },
        { requestId: current.id, requestNumber: current.number || "" },
      );
      const steps = [...(current.steps || []), this.step("invoiced", "")];
      await this.db.prepare("UPDATE invoice_requests SET invoice_id = ?, data = ?, updated_at = ? WHERE id = ?").bind(draft.id, JSON.stringify(this.stored({ ...current, steps })), savedAt(), current.id).run();
      return { ...(await this.get(current.id)), invoiceId: draft.id };
    } catch (error) {
      await this.db.prepare("UPDATE invoice_requests SET status = ?, updated_at = ? WHERE id = ? AND status = 'invoiced' AND invoice_id IS NULL").bind(current.status, nowIso(), current.id).run();
      throw error;
    }
  }

  private async move(current: Awaited<ReturnType<InvoiceRequests["get"]>>, from: Status, to: Status, step: Step, extra: Record<string, unknown> = {}) {
    const steps = [...(current.steps || []), step];
    const r = await this.db.prepare("UPDATE invoice_requests SET status = ?, data = ?, updated_at = ? WHERE id = ? AND entity_id = ? AND status = ?")
      .bind(to, JSON.stringify(this.stored({ ...current, ...extra, steps })), savedAt(), current.id, this.unitId, from)
      .run();
    if (!r.meta.changes) throw new InvoiceError("Someone else changed this ticket. Reload it.", 409);
    return this.get(current.id);
  }

  private step(step: string, note: string): Step {
    return { step, by: this.email, on: isoToday(), note };
  }

  /**
   * The unit's saved client for this ticket: the one picked by id, or one with the same name.
   * The invoice then carries their address, TIN and withholding status.
   */
  private async savedClient(store: Store, clientId: unknown, name: unknown, email: unknown): Promise<{ client: Client; withholdingAgent: boolean }> {
    const typed = String(name || "");
    const clients = (await store.listClients()) as (Partial<Client> & { id: string; withholdingAgent?: boolean })[];
    const match = clients.find((c) => clientId && c.id === clientId) ?? clients.find((c) => sameClient(c, { name: typed }));
    if (!match) return { client: { name: typed, address: "", tin: "", email: String(email || ""), phone: "" }, withholdingAgent: false };
    const client = parseClient(match);
    if (!client.email && email) client.email = String(email);
    return { client, withholdingAgent: Boolean(match.withholdingAgent) };
  }

  /** The ticket with where it stands in the pipeline, read partly from its invoice. */
  private present(row: RequestRow) {
    const data = JSON.parse(row.data || "{}");
    const inv = row.inv_data ? JSON.parse(row.inv_data) : null;
    const gross = inv?.totals?.gross ? Math.round(Number(inv.totals.gross) * 100) : 0;
    const received = Number(row.received || 0);
    const payment = !row.invoice_id || !inv ? "none" : row.inv_status === "paid" || (gross > 0 && received >= gross) ? "paid" : received > 0 ? "part" : "unpaid";
    // Where it is: 0 Submitted … 6 Closed. -1 while still a draft or back with the requester.
    let stage = -1;
    const s = row.status;
    if (s === "waiting") stage = 0;
    else if (s === "accepted") stage = 1;
    else if (s === "invoiced" || s === "delivered" || s === "closed" || s === "issued" || s === "proforma") {
      stage = row.inv_status === "draft" ? 2 : row.invoice_id || s === "issued" ? 3 : 1;
      if (payment === "paid") stage = 4;
      if (s === "delivered") stage = 5;
      if (s === "closed") stage = 6;
    }
    const legacy = s === "issued" || s === "proforma";
    return {
      id: row.id,
      number: row.number,
      status: row.status,
      requestedBy: row.requested_by,
      documentNumber: row.document_number,
      createdAt: row.created_at || "",
      updatedAt: row.updated_at || "",
      clientName: data.clientName || "",
      clientId: data.clientId || "",
      clientEmail: data.clientEmail || "",
      description: data.description || "",
      neededBy: data.neededBy || "",
      costCentre: data.costCentre || "",
      notes: data.notes || "",
      lines: data.lines || [],
      steps: (data.steps || []) as Step[],
      deliveredOn: data.deliveredOn || "",
      invoiceId: row.invoice_id,
      invoiceNumber: row.inv_number || (legacy ? row.document_number : null),
      invoiceStatus: row.inv_status || (legacy ? "issued" : null),
      invoiceGross: inv?.totals?.gross || null,
      received: (received / 100).toFixed(2),
      emailed: Number(row.emailed || 0) > 0,
      payment,
      stage,
      stages: TICKET_STAGES,
      legacy,
    };
  }

  private stored(data: Record<string, unknown>) {
    return {
      clientName: data.clientName || "",
      clientId: data.clientId || "",
      clientEmail: data.clientEmail || "",
      description: data.description || "",
      neededBy: data.neededBy || "",
      costCentre: data.costCentre || "",
      notes: data.notes || "",
      lines: data.lines || [],
      steps: data.steps || [],
      deliveredOn: data.deliveredOn || "",
    };
  }

  private async save(id: string, status: Status, data: Record<string, unknown>) {
    await this.db.prepare("UPDATE invoice_requests SET status = ?, data = ?, updated_at = ? WHERE id = ? AND entity_id = ?").bind(status, JSON.stringify(this.stored(data)), savedAt(), id, this.unitId).run();
  }
}

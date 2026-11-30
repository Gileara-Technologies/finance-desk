// Staff ask for an invoice. Finance answers with a proforma or an official invoice.
// Only the official issue consumes the unit's invoice series.
import { InvoiceError, addDays, isoToday, parseClient, parseLines, sameClient, type Client } from "@finance-desk/core";
import type { Env } from "./env";
import { checkNotStale, nowIso, savedAt } from "./http";
import { Store } from "./store";
import type { Tree } from "./units";

type Status = "draft" | "waiting" | "returned" | "declined" | "proforma" | "issued";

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
  updated_at?: string;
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
    return [{
      description: text(row.description, "Line description", 300),
      quantity: text(row.quantity ?? "1", "Line quantity", 20) || "1",
      unitPrice: text(row.unitPrice, "Line price", 20),
    }];
  });
}

export class InvoiceRequests {
  constructor(private env: Env, private tree: Tree, private unitId: string, private email: string) {}

  private get db() {
    return this.env.DB;
  }

  async list() {
    const { results } = await this.db.prepare("SELECT id, number, status, data, requested_by, document_number, updated_at FROM invoice_requests WHERE entity_id = ? ORDER BY updated_at DESC").bind(this.unitId).all<RequestRow & { updated_at: string }>();
    return { requests: results.map((row) => this.present(row)) };
  }

  async create() {
    const id = crypto.randomUUID();
    const now = nowIso();
    const data = JSON.stringify({ clientName: "", clientId: "", description: "", neededBy: "", wanted: "official", notes: "", lines: [{ description: "", quantity: "1", unitPrice: "" }] });
    await this.db.prepare("INSERT INTO invoice_requests (id, entity_id, number, status, data, requested_by, created_at, updated_at) VALUES (?, ?, NULL, 'draft', ?, ?, ?, ?)").bind(id, this.unitId, data, this.email, now, now).run();
    return this.get(id);
  }

  async get(id: string) {
    const row = await this.db.prepare("SELECT id, number, status, data, requested_by, document_number, updated_at FROM invoice_requests WHERE id = ? AND entity_id = ?").bind(id, this.unitId).first<RequestRow>();
    if (!row) throw new InvoiceError("No invoice request with that id on this unit", 404);
    return this.present(row);
  }

  async update(id: string, body: Record<string, unknown>) {
    const current = await this.get(id);
    if (current.status !== "draft" && current.status !== "returned") throw new InvoiceError("This request can no longer be edited", 409);
    checkNotStale(body.expectedUpdatedAt, current.updatedAt, "request");
    const next = {
      ...current,
      clientName: text(body.clientName ?? current.clientName, "Client"),
      clientId: text(body.clientId ?? current.clientId, "Saved client", 64),
      description: text(body.description ?? current.description, "What was done", 2000),
      neededBy: text(body.neededBy ?? current.neededBy, "Needed by", 10),
      wanted: body.wanted === "proforma" ? "proforma" : "official",
      notes: text(body.notes ?? current.notes, "Notes", 2000),
      lines: Array.isArray(body.lines) ? cleanLines(body.lines) : current.lines,
    };
    await this.save(id, current.status, next, current.number, current.documentNumber);
    return this.get(id);
  }

  async submit(id: string) {
    const current = await this.get(id);
    if (current.status !== "draft" && current.status !== "returned") throw new InvoiceError("Only a draft can be submitted", 409);
    if (!current.clientName || !current.description) throw new InvoiceError("Add the client and what the invoice is for");
    const today = isoToday();
    const year = Number(today.slice(0, 4));
    const prefix = this.tree.get(this.unitId).prefix;
    const now = nowIso();
    if (current.number) {
      await this.save(id, "waiting", current, current.number, null);
      return this.get(id);
    }
    const results = await this.db.batch([
      this.db.prepare("INSERT INTO series (entity_id, kind, year, last) VALUES (?, 'invoice-request', ?, 0) ON CONFLICT (entity_id, kind, year) DO NOTHING").bind(this.unitId, year),
      this.db.prepare("UPDATE series SET last = last + 1 WHERE entity_id = ? AND kind = 'invoice-request' AND year = ? AND EXISTS (SELECT 1 FROM invoice_requests WHERE id = ? AND status = 'draft')").bind(this.unitId, year, id),
      this.db.prepare(`UPDATE invoice_requests SET status = 'waiting', year = ?, seq = (SELECT last FROM series WHERE entity_id = ? AND kind = 'invoice-request' AND year = ?), number = 'IRQ-' || ? || '-' || ? || '-' || printf('%03d', (SELECT last FROM series WHERE entity_id = ? AND kind = 'invoice-request' AND year = ?)), updated_at = ? WHERE id = ? AND status = 'draft'`).bind(year, this.unitId, year, prefix, String(year), this.unitId, year, now, id),
    ]);
    if (!results[2].meta.changes) throw new InvoiceError("Only a draft can be submitted", 409);
    return this.get(id);
  }

  async act(id: string, action: string, body: Record<string, unknown>) {
    const current = await this.get(id);
    if (action === "return") {
      if (current.status !== "waiting") throw new InvoiceError("This request is not waiting", 409);
      await this.save(id, "returned", { ...current, notes: text(body.decision, "What finance needs") || current.notes }, current.number, null);
      return this.get(id);
    }
    if (action === "decline") {
      if (current.status !== "waiting" && current.status !== "proforma") throw new InvoiceError("This request cannot be declined", 409);
      await this.save(id, "declined", current, current.number, current.documentNumber);
      return this.get(id);
    }
    if (action === "proforma") return this.markProforma(current);
    if (action === "issue") return this.issueOfficial(current);
    throw new InvoiceError("That is not a step on an invoice request");
  }

  private async markProforma(current: Awaited<ReturnType<InvoiceRequests["get"]>>) {
    if (current.status !== "waiting" && current.status !== "returned") throw new InvoiceError("Prepare a proforma from a request that is waiting", 409);
    if (current.documentNumber && current.documentNumber.startsWith("PF-")) return current;
    const today = isoToday();
    const year = Number(today.slice(0, 4));
    const prefix = this.tree.get(this.unitId).prefix;
    const results = await this.db.batch([
      this.db.prepare("INSERT INTO series (entity_id, kind, year, last) VALUES (?, 'proforma', ?, 0) ON CONFLICT (entity_id, kind, year) DO NOTHING").bind(this.unitId, year),
      this.db.prepare("UPDATE series SET last = last + 1 WHERE entity_id = ? AND kind = 'proforma' AND year = ? AND EXISTS (SELECT 1 FROM invoice_requests WHERE id = ? AND entity_id = ? AND status = ?)").bind(this.unitId, year, current.id, this.unitId, current.status),
      this.db.prepare("UPDATE invoice_requests SET status = 'proforma', document_number = 'PF-' || ? || '-' || ? || '-' || printf('%03d', (SELECT last FROM series WHERE entity_id = ? AND kind = 'proforma' AND year = ?)), updated_at = ? WHERE id = ? AND entity_id = ? AND status = ?").bind(prefix, String(year), this.unitId, year, nowIso(), current.id, this.unitId, current.status),
    ]);
    if (!results[2].meta.changes) throw new InvoiceError("This request was already answered", 409);
    return this.get(current.id);
  }

  private async issueOfficial(current: Awaited<ReturnType<InvoiceRequests["get"]>>) {
    if (current.status !== "waiting" && current.status !== "proforma") throw new InvoiceError("Only a waiting request or a proforma can be issued", 409);
    const priced = ((current.lines || []) as RequestLine[]).filter((item) => item && item.description && item.unitPrice);
    if (!priced.length) throw new InvoiceError("Add at least one line with a price before issuing");
    const lines = priced.map((item, i) => ({ id: `line-${i + 1}`, description: item.description, quantity: item.quantity || "1", unitPrice: item.unitPrice, unit: "each" }));
    // Check the lines before anything is written, so a bad price leaves no stray draft behind.
    parseLines(lines);
    // Claim the request first. A second click, or a second finance user, gets a 409 instead
    // of a second invoice.
    const claim = await this.db
      .prepare("UPDATE invoice_requests SET status = 'issued', updated_at = ? WHERE id = ? AND entity_id = ? AND status = ?")
      .bind(nowIso(), current.id, this.unitId, current.status)
      .run();
    if (!claim.meta.changes) throw new InvoiceError("This request was already answered", 409);
    const store = new Store(this.env, this.tree, this.unitId);
    let draftId = "";
    let issuedNumber: string | null = null;
    try {
      const terms = Number((await store.settings()).paymentTermsDays || 14);
      const saved = await this.savedClient(store, current.clientId, current.clientName);
      const draft = await store.create();
      draftId = draft.id;
      const today = isoToday();
      await store.update(draft.id, {
        client: saved.client,
        lines,
        discountRate: "0",
        withholdingAgent: saved.withholdingAgent,
        supplyDate: today,
        supplyTime: "09:00",
        dueDate: addDays(today, terms),
        paymentTermsDays: terms,
        notes: current.description,
      });
      const issued = await store.issue(draft.id, this.email);
      issuedNumber = issued.number;
      await this.save(current.id, "issued", current, current.number, issued.number);
      return { ...(await this.get(current.id)), invoiceId: issued.id };
    } catch (error) {
      // Once a number is used the invoice exists; keep the request issued and linked to it.
      if (issuedNumber) {
        await this.save(current.id, "issued", current, current.number, issuedNumber).catch(() => undefined);
        throw error;
      }
      // Put the request back and remove a draft that never got a number.
      if (draftId) await store.delete(draftId).catch(() => undefined);
      await this.db
        .prepare("UPDATE invoice_requests SET status = ?, updated_at = ? WHERE id = ? AND entity_id = ? AND status = 'issued' AND document_number IS ?")
        .bind(current.status, nowIso(), current.id, this.unitId, current.documentNumber ?? null)
        .run();
      throw error;
    }
  }

  /**
   * The unit's saved client for this request: the one picked by id, or else one with the
   * same name. The invoice then carries their address, TIN and withholding status.
   * With no match, only the name the requester typed is used.
   */
  private async savedClient(store: Store, clientId: unknown, name: unknown): Promise<{ client: Client; withholdingAgent: boolean }> {
    const typed = String(name || "");
    const clients = (await store.listClients()) as (Partial<Client> & { id: string; withholdingAgent?: boolean })[];
    const match = clients.find((c) => clientId && c.id === clientId) ?? clients.find((c) => sameClient(c, { name: typed }));
    if (!match) return { client: { name: typed, address: "", tin: "", email: "", phone: "" }, withholdingAgent: false };
    return { client: parseClient(match), withholdingAgent: Boolean(match.withholdingAgent) };
  }

  private present(row: RequestRow) {
    const data = JSON.parse(row.data || "{}");
    return { id: row.id, number: row.number, status: row.status, requestedBy: row.requested_by, documentNumber: row.document_number, updatedAt: row.updated_at || "", ...data };
  }

  private async save(id: string, status: Status, data: Record<string, unknown>, _number: string | null, documentNumber: string | null) {
    const stored = { clientName: data.clientName || "", clientId: data.clientId || "", description: data.description || "", neededBy: data.neededBy || "", wanted: data.wanted || "official", notes: data.notes || "", lines: data.lines || [] };
    await this.db.prepare("UPDATE invoice_requests SET status = ?, data = ?, document_number = ?, updated_at = ? WHERE id = ? AND entity_id = ?").bind(status, JSON.stringify(stored), documentNumber, savedAt(), id, this.unitId).run();
  }
}

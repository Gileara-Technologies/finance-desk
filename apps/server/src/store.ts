// The invoice register on D1. Same behaviour as the Store in the earlier Python desk
// (model.py), with one change: the number is assigned inside a single D1 batch, so two
// people issuing at the same moment get two different, consecutive numbers.
import {
  Dec,
  InvoiceError,
  blankInvoice,
  dumps,
  formatNumber,
  isoToday,
  parseClient,
  parseDate,
  parseEditable,
  parseLines,
  parseReceived,
  parseSettings,
  quote,
  requireIssuable,
  sameClient,
  withReceipt,
  type Invoice,
} from "@finance-desk/core";
import type { Env } from "./env";
import { checkNotStale, nowIso, savedAt } from "./http";
import { effectiveSettings, resolveCatalogue, saveUnitSettings, type EffectiveSettings, type Tree } from "./units";

interface InvoiceRow {
  id: string;
  entity_id: string;
  number: string | null;
  status: Invoice["status"];
  data: string;
  issued_by: string | null;
  updated_at: string;
}

function fromRow(row: InvoiceRow): Invoice {
  const data = JSON.parse(row.data) as Invoice;
  return { ...data, id: row.id, company: row.entity_id, number: row.number, status: row.status, issuedBy: row.issued_by };
}

/** Everything except the authoritative columns goes into `data`. */
function toData(invoice: Invoice): string {
  const { number: _n, status: _s, issuedBy: _b, ...rest } = invoice;
  void _n;
  void _s;
  void _b;
  return JSON.stringify(rest);
}

export class Store {
  private readonly company: string;
  constructor(private env: Env, private tree: Tree, unitId: string) {
    this.company = unitId;
  }

  private get prefix(): string {
    return this.tree.get(this.company).prefix;
  }

  private get db() {
    return this.env.DB;
  }

  today(): string {
    return isoToday();
  }

  async settings(): Promise<EffectiveSettings> {
    return effectiveSettings(this.env, this.tree, this.company);
  }

  async saveSettings(payload: unknown): Promise<EffectiveSettings> {
    const current = await this.settings();
    const body = { ...(payload as Record<string, unknown>) };
    // A component's legal name is its company's; it is not edited here.
    if (!current.isLegal || !body.legalName) body.legalName = current.legalName;
    if (!("onlineVatPayments" in body)) body.onlineVatPayments = current.onlineVatPayments;
    const cleaned = parseSettings(body);
    await saveUnitSettings(this.env, this.tree, this.company, cleaned, nowIso());
    if (current.isLegal) this.tree.get(this.company).legalName = cleaned.legalName;
    return this.settings();
  }

  async catalogue(): Promise<{ items: unknown[]; source: string }> {
    return resolveCatalogue(this.env, this.tree, this.company);
  }
  private async row(id: string): Promise<Invoice> {
    const row = await this.db
      .prepare("SELECT id, entity_id, number, status, data, issued_by, updated_at FROM invoices WHERE id = ? AND entity_id = ?")
      .bind(id, this.company)
      .first<InvoiceRow>();
    if (!row) throw new InvoiceError("Invoice not found", 404);
    return fromRow(row);
  }

  private present(invoice: Invoice, registered: boolean): Invoice & { pending: boolean } {
    if (invoice.totals == null) {
      const priced = quote(invoice.lines, invoice.discountRate, invoice.withholdingAgent, registered, invoice.amountReceived);
      return { ...invoice, totals: priced.totals, pending: priced.pending, amountReceived: priced.totals.amountReceived };
    }
    const totals = withReceipt(invoice.totals, invoice.amountReceived);
    return { ...invoice, totals, pending: false, amountReceived: totals.amountReceived };
  }

  async nextNumber(): Promise<string> {
    const year = Number(this.today().slice(0, 4));
    const row = await this.db.prepare("SELECT last FROM series WHERE entity_id = ? AND kind = 'invoice' AND year = ?").bind(this.company, year).first<{ last: number }>();
    return formatNumber(this.prefix, year, (row?.last ?? 0) + 1);
  }

  async listInvoices() {
    const registered = (await this.settings()).vatRegistered;
    const { results } = await this.db
      .prepare("SELECT id, entity_id, number, status, data, issued_by, updated_at FROM invoices WHERE entity_id = ? ORDER BY updated_at DESC")
      .bind(this.company)
      .all<InvoiceRow>();
    const invoices = results.map((r) => {
      const item = this.present(fromRow(r), registered);
      return {
        id: item.id,
        number: item.number,
        status: item.status,
        clientName: item.client?.name || "",
        supplyDate: item.supplyDate,
        updatedAt: item.updatedAt,
        gross: item.totals!.gross,
      };
    });
    return { invoices, nextNumber: await this.nextNumber() };
  }

  async get(id: string) {
    return this.present(await this.row(id), (await this.settings()).vatRegistered);
  }

  async create() {
    const settings = await this.settings();
    const now = nowIso();
    const invoice = blankInvoice(this.company, this.today(), Number(settings.paymentTermsDays || 14), now);
    await this.insert(invoice);
    return this.present(invoice, settings.vatRegistered);
  }

  private async insert(invoice: Invoice): Promise<void> {
    await this.db
      .prepare("INSERT INTO invoices (id, entity_id, number, status, data, created_at, updated_at) VALUES (?, ?, NULL, 'draft', ?, ?, ?)")
      .bind(invoice.id, this.company, toData(invoice), invoice.createdAt, invoice.updatedAt)
      .run();
  }

  async update(id: string, payload: unknown) {
    const current = await this.row(id);
    if (current.status !== "draft") throw new InvoiceError("An issued invoice cannot be edited. Void it and issue a new one.", 409);
    checkNotStale((payload as Record<string, unknown> | null)?.expectedUpdatedAt, current.updatedAt, "draft");
    const settings = await this.settings();
    const e = parseEditable(payload, settings.vatRegistered);
    const next: Invoice = {
      ...current,
      client: e.client,
      lines: e.lines,
      discountRate: e.discountRate,
      withholdingAgent: e.withholdingAgent,
      supplyDate: e.supplyDate,
      supplyTime: e.supplyTime,
      dueDate: e.dueDate,
      paymentTermsDays: e.paymentTermsDays,
      notes: e.notes,
      amountReceived: e.amountReceived,
      updatedAt: savedAt(),
    };
    const result = await this.db
      .prepare("UPDATE invoices SET data = ?, updated_at = ? WHERE id = ? AND entity_id = ? AND status = 'draft'")
      .bind(toData(next), next.updatedAt, id, this.company)
      .run();
    if (!result.meta.changes) throw new InvoiceError("An issued invoice cannot be edited. Void it and issue a new one.", 409);
    return this.present(next, settings.vatRegistered);
  }

  /**
   * Issue a draft. One D1 batch (a transaction): make sure the year's series exists,
   * bump it only if the invoice is still a draft, then write the number from the bumped
   * value. If the invoice was already issued by someone else, nothing changes and no
   * number is used.
   */
  async issue(id: string, issuedBy: string) {
    const invoice = await this.row(id);
    if (invoice.status !== "draft") throw new InvoiceError("Only a draft can be issued", 409);
    requireIssuable(invoice);
    const issuer = await this.settings();
    const priced = quote(invoice.lines, invoice.discountRate, invoice.withholdingAgent, issuer.vatRegistered, invoice.amountReceived);
    const today = this.today();
    const year = Number(today.slice(0, 4));
    const now = nowIso();
    const frozen: Invoice = {
      ...invoice,
      lines: priced.lines.map(({ amount: _a, ...rest }) => (void _a, rest)),
      totals: priced.totals,
      issuedOn: today,
      issuer,
      updatedAt: now,
    };
    const results = await this.db.batch([
      this.db.prepare("INSERT INTO series (entity_id, kind, year, last) VALUES (?, 'invoice', ?, 0) ON CONFLICT (entity_id, kind, year) DO NOTHING").bind(this.company, year),
      this.db
        .prepare("UPDATE series SET last = last + 1 WHERE entity_id = ? AND kind = 'invoice' AND year = ? AND EXISTS (SELECT 1 FROM invoices WHERE id = ? AND entity_id = ? AND status = 'draft')")
        .bind(this.company, year, id, this.company),
      this.db
        .prepare(
          `UPDATE invoices SET
             status = 'issued',
             year = ?,
             seq = (SELECT last FROM series WHERE entity_id = ? AND kind = 'invoice' AND year = ?),
             number = ? || '-' || ? || '-' || printf('%03d', (SELECT last FROM series WHERE entity_id = ? AND kind = 'invoice' AND year = ?)),
             data = ?, issued_by = ?, updated_at = ?
           WHERE id = ? AND entity_id = ? AND status = 'draft'`,
        )
        .bind(year, this.company, year, this.prefix, String(year), this.company, year, toData(frozen), issuedBy, now, id, this.company),
    ]);
    if (!results[2].meta.changes) throw new InvoiceError("Only a draft can be issued", 409);
    return this.present(await this.row(id), issuer.vatRegistered);
  }

  async markPaid(id: string, paidOn: unknown) {
    const paid = parseDate(paidOn, "Date paid");
    const invoice = await this.row(id);
    if (invoice.status !== "issued") throw new InvoiceError("Only an issued invoice can be marked paid", 409);
    const next: Invoice = { ...invoice, paidOn: paid, amountReceived: invoice.totals?.gross || invoice.amountReceived || "0.00", updatedAt: savedAt() };
    await this.setStatus(next, "paid", "issued");
    return this.get(id);
  }

  async void(id: string) {
    const invoice = await this.row(id);
    if (invoice.status !== "issued" && invoice.status !== "paid") throw new InvoiceError("Only an issued or paid invoice can be voided", 409);
    const next: Invoice = { ...invoice, voidedOn: this.today(), updatedAt: savedAt() };
    await this.setStatus(next, "void", invoice.status);
    return this.get(id);
  }

  private async setStatus(next: Invoice, status: Invoice["status"], expected: Invoice["status"]) {
    const r = await this.db
      .prepare("UPDATE invoices SET status = ?, data = ?, updated_at = ? WHERE id = ? AND entity_id = ? AND status = ?")
      .bind(status, toData(next), next.updatedAt, next.id, this.company, expected)
      .run();
    if (!r.meta.changes) throw new InvoiceError("Someone else changed this invoice. Reload it.", 409);
  }

  async delete(id: string) {
    const invoice = await this.row(id);
    if (invoice.status !== "draft") throw new InvoiceError("An issued number cannot be deleted", 409);
    await this.db.prepare("DELETE FROM invoices WHERE id = ? AND entity_id = ? AND status = 'draft'").bind(id, this.company).run();
  }

  async copy(id: string) {
    const source = await this.row(id);
    const terms = Number(source.paymentTermsDays || 14);
    const invoice = blankInvoice(this.company, this.today(), terms, nowIso());
    invoice.client = { ...source.client };
    invoice.lines = source.lines.map(({ amount: _a, ...line }) => (void _a, { ...line, id: crypto.randomUUID() }));
    invoice.discountRate = source.discountRate;
    invoice.withholdingAgent = source.withholdingAgent;
    invoice.notes = source.notes;
    await this.insert(invoice);
    return this.present(invoice, (await this.settings()).vatRegistered);
  }

  async recordReceipt(id: string, amount: unknown) {
    const invoice = await this.row(id);
    if (invoice.status !== "issued" && invoice.status !== "paid") throw new InvoiceError("Save the draft to record a receipt on it. This is for an issued invoice.", 409);
    const gross = Dec.parse(String(invoice.totals?.gross || "0")) ?? Dec.zero();
    const next: Invoice = { ...invoice, amountReceived: parseReceived(amount, gross), updatedAt: savedAt() };
    await this.setStatus(next, invoice.status, invoice.status);
    return this.get(id);
  }

  async listClients(): Promise<Record<string, unknown>[]> {
    const { results } = await this.db.prepare("SELECT id, data FROM clients WHERE entity_id = ? ORDER BY updated_at").bind(this.company).all<{ id: string; data: string }>();
    return results.map((r) => ({ ...JSON.parse(r.data), id: r.id }));
  }

  async saveClient(payload: Record<string, unknown>) {
    const client = parseClient(payload);
    if (!client.name) throw new InvoiceError("Add the client name before saving them");
    const record = { ...client, withholdingAgent: Boolean(payload.withholdingAgent) };
    const rawId = String(payload.id || "");
    const exists = rawId
      ? await this.db.prepare("SELECT 1 FROM clients WHERE id = ? AND entity_id = ?").bind(rawId, this.company).first()
      : null;
    const id = exists ? rawId : crypto.randomUUID();
    await this.db
      .prepare("INSERT INTO clients (id, entity_id, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at WHERE clients.entity_id = excluded.entity_id")
      .bind(id, this.company, JSON.stringify(record), nowIso())
      .run();
    return { clients: await this.listClients(), saved: id };
  }

  async deleteClient(id: string) {
    await this.db.prepare("DELETE FROM clients WHERE id = ? AND entity_id = ?").bind(id, this.company).run();
    return { clients: await this.listClients(), deleted: id };
  }

  /** Issued and paid totals for this client in the calendar year. Drafts and voids are left out. */
  async priorBillings(client: Record<string, string>, excludeId = ""): Promise<Dec> {
    const year = this.today().slice(0, 4);
    const { results } = await this.db
      .prepare("SELECT id, entity_id, number, status, data, issued_by, updated_at FROM invoices WHERE entity_id = ? AND status IN ('issued', 'paid') AND year = ?")
      .bind(this.company, Number(year))
      .all<InvoiceRow>();
    let total = Dec.zero();
    for (const r of results) {
      if (r.id === excludeId) continue;
      const inv = fromRow(r);
      if (!String(inv.issuedOn || "").startsWith(year)) continue;
      if (!sameClient(inv.client || {}, client)) continue;
      total = total.add(Dec.parse(String(inv.totals?.gross || "0")) ?? Dec.zero());
    }
    return total;
  }

  async preview(payload: Record<string, unknown>) {
    const lines = parseLines(payload.lines ?? []);
    const registered = (await this.settings()).vatRegistered;
    const priced = quote(lines, payload.discountRate ?? "0", Boolean(payload.withholdingAgent), registered, payload.amountReceived);
    const client = parseClient(payload.client ?? {});
    const prior = await this.priorBillings(client as unknown as Record<string, string>, String(payload.id || ""));
    const combined = prior.add(Dec.parse(priced.totals.gross)!);
    const threshold = Dec.parse("2000.00")!;
    return {
      ...priced,
      yearToDate: {
        prior: dumps(prior),
        withThis: dumps(combined),
        threshold: "2000.00",
        over: combined.cmp(threshold) > 0 && Boolean(client.name || client.tin),
      },
    };
  }
}

// The invoice register on D1. Same behaviour as the Store in the earlier Python desk
// (model.py), with one change: the number is assigned inside a single D1 batch, so two
// people issuing at the same moment get two different, consecutive numbers.
import { Dec, InvoiceError, blankInvoice, dumps, formatNumber, isoToday, parseClient, parseDate, parseEditable, parseLines, parseReceived, parseSettings, quote, requireIssuable, sameClient, withReceipt, type Invoice, ghsTotals, parseCurrency, parseRate, toGhs } from "@finance-desk/core";
import type { Env } from "./env";
import { checkNotStale, nowIso, savedAt } from "./http";
import { cedisPer } from "./currency";
import { addReceipt, fromPesewas, insertReceipt, listForInvoice, parseReceipt, receivedPesewas, resync, reverseReceipt, settledPesewas, toPesewas } from "./receipts";
import { effectiveSettings, resolveCatalogue, saveUnitSettings, type EffectiveSettings, type Tree } from "./units";
import { appointCompanyMd, clearCompanyMd } from "./org";
import { mdOfficeHolder } from "./workflow";
import { assertOpenFor } from "./ledger";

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
    const s = await effectiveSettings(this.env, this.tree, this.company);
    const holder = await mdOfficeHolder(this.env, this.tree, this.company);
    return holder ? ({ ...s, mdEmail: holder } as EffectiveSettings) : s;
  }

  async saveSettings(payload: unknown, by = "settings"): Promise<EffectiveSettings> {
    const current = await this.settings();
    const body = { ...(payload as Record<string, unknown>) };
    // A component's legal name is its company's; it is not edited here.
    if (!current.isLegal || !body.legalName) body.legalName = current.legalName;
    if (!("onlineVatPayments" in body)) body.onlineVatPayments = current.onlineVatPayments;
    const cleaned = parseSettings(body);
    await saveUnitSettings(this.env, this.tree, this.company, cleaned, nowIso());
    if (current.isLegal) this.tree.get(this.company).legalName = cleaned.legalName;
    const md = String((cleaned as unknown as { mdEmail?: string }).mdEmail || "").trim();
    if (current.isLegal && this.tree.get(this.company).kind === "subsidiary" && md && md.toLowerCase() !== String((current as unknown as { mdEmail?: string }).mdEmail || "").trim().toLowerCase()) {
      await appointCompanyMd(this.env, this.tree, this.company, md, by);
    }
    if (current.isLegal && !md && String((current as unknown as { mdEmail?: string }).mdEmail || "").trim()) await clearCompanyMd(this.env, this.company);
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

  private present(invoice: Invoice, registered: boolean): Invoice & { pending: boolean; amountCredited?: string } {
    if (invoice.totals == null) {
      const priced = quote(invoice.lines, invoice.discountRate, invoice.withholdingAgent, registered, invoice.amountReceived);
      return { ...invoice, totals: priced.totals, pending: priced.pending, amountReceived: priced.totals.amountReceived };
    }
    const totals = withReceipt(invoice.totals, invoice.amountReceived);
    // What credit notes took off is no longer owed either.
    const credited = Dec.parse(String((invoice as Invoice & { amountCredited?: string }).amountCredited || "0")) ?? Dec.zero();
    if (credited.cmp(Dec.zero()) > 0) totals.balanceDue = dumps((Dec.parse(totals.balanceDue) ?? Dec.zero()).sub(credited));
    return { ...invoice, totals, pending: false, amountReceived: totals.amountReceived, amountCredited: dumps(credited) };
  }

  async nextNumber(): Promise<string> {
    const year = Number(this.today().slice(0, 4));
    const row = await this.db.prepare("SELECT last FROM series WHERE entity_id = ? AND kind = 'invoice' AND year = ?").bind(this.company, year).first<{ last: number }>();
    return formatNumber(this.prefix, year, (row?.last ?? 0) + 1);
  }

  /**
   * Invoices a page at a time (newest change first), searched and filtered on the server. `all`
   * returns every invoice (exports). `before` is the cursor the last page gave.
   */
  async listInvoices(opts: { limit?: number; before?: string; q?: string; status?: string; from?: string; to?: string; all?: boolean } = {}) {
    const registered = (await this.settings()).vatRegistered;
    const where = ["entity_id = ?"];
    const binds: (string | number)[] = [this.company];
    const q = String(opts.q || "").trim().toLowerCase().slice(0, 80);
    if (q) {
      where.push("lower(COALESCE(number, '') || ' ' || COALESCE(json_extract(data, '$.client.name'), '')) LIKE ? ESCAPE '!'");
      binds.push(`%${q.replace(/[!%_]/g, (c) => `!${c}`)}%`);
    }
    if (opts.status && ["draft", "issued", "paid", "void"].includes(opts.status)) {
      where.push("status = ?");
      binds.push(opts.status);
    }
    const day = /^\d{4}-\d{2}-\d{2}$/;
    const dated = "COALESCE(json_extract(data, '$.issuedOn'), json_extract(data, '$.supplyDate'), '')";
    if (opts.from && day.test(opts.from)) {
      where.push(`${dated} >= ?`);
      binds.push(opts.from);
    }
    if (opts.to && day.test(opts.to)) {
      where.push(`${dated} <= ?`);
      binds.push(opts.to);
    }
    const filtered = [...where];
    const filterBinds = [...binds];
    // The cursor: updated_at|id of the last invoice on the previous page.
    const [afterAt, afterId] = String(opts.before || "").split("|");
    if (afterAt && afterId) {
      where.push("(updated_at < ? OR (updated_at = ? AND id < ?))");
      binds.push(afterAt, afterAt, afterId);
    }
    const limit = opts.all ? 100000 : Math.min(Math.max(Number(opts.limit) || 100, 1), 500);
    const [{ results }, count] = await Promise.all([
      this.db.prepare(`SELECT id, entity_id, number, status, data, issued_by, updated_at FROM invoices WHERE ${where.join(" AND ")} ORDER BY updated_at DESC, id DESC LIMIT ?`).bind(...binds, limit + 1).all<InvoiceRow>(),
      this.db.prepare(`SELECT COUNT(*) AS n FROM invoices WHERE ${filtered.join(" AND ")}`).bind(...filterBinds).first<{ n: number }>(),
    ]);
    const more = results.length > limit;
    if (more) results.length = limit;
    const last = results[results.length - 1];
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
        // For exports: the rest of the figures a list can show without opening each invoice.
        clientTin: item.client?.tin || "",
        issuedOn: item.issuedOn || null,
        dueDate: item.dueDate,
        paidOn: item.paidOn || null,
        taxable: item.totals!.taxable,
        tax: item.totals!.totalTax,
        received: item.totals!.amountReceived,
        balance: item.totals!.balanceDue,
        currency: item.currency || "GHS",
        // In cedis, for totals across invoices (at the invoice's rate).
        grossGhs: item.totalsGhs ? item.totalsGhs.gross : toGhs(item.totals!.gross, item.fx?.rate || item.fxRate || "1"),
        balanceGhs: toGhs(item.totals!.balanceDue, item.fx?.rate || (item.currency && item.currency !== "GHS" ? item.fxRate || "1" : "1")),
      };
    });
    return { invoices, nextNumber: await this.nextNumber(), total: count?.n ?? invoices.length, more, next: more && last ? `${last.updated_at}|${last.id}` : null };
  }

  async get(id: string) {
    const invoice = this.present(await this.row(id), (await this.settings()).vatRegistered);
    const receipts = invoice.status === "draft" ? [] : await listForInvoice(this.env, this.company, id);
    return { ...invoice, receipts };
  }

  private gross(invoice: Invoice): number {
    return toPesewas(String(invoice.totals?.gross || "0"));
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
      currency: e.currency,
      fxRate: e.fxRate,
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
    await assertOpenFor(this.env, this.tree, this.company, this.today(), "Issuing today");
    const issuer = await this.settings();
    const priced = quote(invoice.lines, invoice.discountRate, invoice.withholdingAgent, issuer.vatRegistered, invoice.amountReceived);
    const today = this.today();
    const year = Number(today.slice(0, 4));
    const now = nowIso();
    // A foreign-currency invoice fixes its rate now: the one typed on the draft, or today's
    // Bank of Ghana rate. Its cedi figures are kept beside it for the books, VAT and reports.
    const currency = parseCurrency(invoice.currency);
    let fx: Invoice["fx"] = null;
    if (currency !== "GHS") {
      const bog = invoice.fxRate ? null : await cedisPer(this.env, currency);
      fx = { currency, rate: invoice.fxRate || bog!.rate, rateDate: bog ? bog.rateDate : today, source: bog ? bog.source : "Typed on the invoice" };
    }
    const frozen: Invoice = {
      ...invoice,
      lines: priced.lines.map(({ amount: _a, ...rest }) => (void _a, rest)),
      totals: priced.totals,
      currency,
      fxRate: fx ? fx.rate : "1",
      fx,
      totalsGhs: fx ? ghsTotals(priced.totals, fx.rate) : null,
      issuedOn: today,
      issuer,
      updatedAt: now,
    };
    const gross = toPesewas(priced.totals.gross);
    const deposit = Dec.parse(String(priced.totals.amountReceived || "0")) ?? Dec.zero();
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
      // Money taken before issue (a deposit typed on the draft) becomes the first receipt.
      ...(deposit.cmp(Dec.zero()) > 0
        ? [
            insertReceipt(this.env, this.company, id, gross, { receivedOn: today, amount: deposit, method: "other", reference: "", note: "Received before the invoice was issued", rate: fx ? fx.rate : undefined }, issuedBy),
            resync(this.env, this.company, id, gross, now),
          ]
        : []),
    ]);
    if (!results[2].meta.changes) throw new InvoiceError("Only a draft can be issued", 409);
    return this.get(id);
  }

  /**
   * Mark paid: records the balance still due as one payment on that date, which makes the
   * invoice paid. The method defaults to bank transfer; the Record a payment dialog is the
   * way to give the details.
   */
  async markPaid(id: string, payload: Record<string, unknown>, by: string) {
    const invoice = await this.row(id);
    if (invoice.status !== "issued") throw new InvoiceError("Only an issued invoice can be marked paid", 409);
    const gross = this.gross(invoice);
    const balance = gross - (await settledPesewas(this.env, id));
    const receivedOn = payload.receivedOn ?? payload.paidOn;
    if (balance > 0) {
      const r = parseReceipt({ method: "bank", ...payload, receivedOn, amount: fromPesewas(balance) }, this.today());
      await assertOpenFor(this.env, this.tree, this.company, r.receivedOn, "This payment");
      r.rate = await this.receiptRate(invoice, payload);
      await addReceipt(this.env, this.company, id, gross, r, by, invoice.currency || "GHS");
    } else {
      await this.env.DB.batch([resync(this.env, this.company, id, gross)]);
    }
    return this.get(id);
  }

  async void(id: string) {
    const invoice = await this.row(id);
    if (invoice.status !== "issued" && invoice.status !== "paid") throw new InvoiceError("Only an issued or paid invoice can be voided", 409);
    const credited = await this.db.prepare("SELECT 1 FROM credit_notes WHERE invoice_id = ? LIMIT 1").bind(id).first();
    if (credited) throw new InvoiceError("This invoice has a credit note, so it cannot be voided. Credit what is left instead.", 409);
    await assertOpenFor(this.env, this.tree, this.company, String(invoice.issuedOn || ""), "This invoice");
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

  /** A new draft with the same client, lines and terms. `on` is its supply date (default today). */
  async copy(id: string, on = this.today()) {
    const source = await this.row(id);
    const terms = Number(source.paymentTermsDays || 14);
    const invoice = blankInvoice(this.company, on, terms, nowIso());
    invoice.client = { ...source.client };
    invoice.lines = source.lines.map(({ amount: _a, ...line }) => (void _a, { ...line, id: crypto.randomUUID() }));
    invoice.discountRate = source.discountRate;
    invoice.withholdingAgent = source.withholdingAgent;
    invoice.notes = source.notes;
    await this.insert(invoice);
    return this.present(invoice, (await this.settings()).vatRegistered);
  }

  /** A new draft filled from another record (an accepted quote). `extra` is kept on the invoice. */
  async createFrom(fields: Pick<Invoice, "client" | "lines" | "discountRate" | "withholdingAgent" | "notes">, extra: Record<string, string> = {}) {
    const settings = await this.settings();
    const invoice = blankInvoice(this.company, this.today(), Number(settings.paymentTermsDays || 14), nowIso());
    invoice.client = { ...fields.client };
    invoice.lines = fields.lines.map(({ amount: _a, ...line }) => (void _a, { ...line, id: crypto.randomUUID() }));
    invoice.discountRate = fields.discountRate;
    invoice.withholdingAgent = fields.withholdingAgent;
    invoice.notes = fields.notes;
    Object.assign(invoice, extra);
    await this.insert(invoice);
    return this.present(invoice, settings.vatRegistered);
  }

  /** Record one payment against an issued invoice. */
  async addPayment(id: string, payload: Record<string, unknown>, by: string) {
    const invoice = await this.row(id);
    if (invoice.status !== "issued") {
      throw new InvoiceError(invoice.status === "paid" ? "This invoice is already paid in full" : "Payments are recorded on an issued invoice", 409);
    }
    const receipt = parseReceipt(payload, this.today());
    await assertOpenFor(this.env, this.tree, this.company, receipt.receivedOn, "This payment");
    receipt.rate = await this.receiptRate(invoice, payload);
    await addReceipt(this.env, this.company, id, this.gross(invoice), receipt, by, invoice.currency || "GHS");
    return this.get(id);
  }

  /**
   * A payment on a foreign-currency invoice: cedis for 1 unit on the day it arrived, as typed, or
   * today's Bank of Ghana rate. Undefined for an invoice in cedis.
   */
  private async receiptRate(invoice: Invoice, payload: Record<string, unknown>): Promise<string | undefined> {
    const currency = parseCurrency(invoice.currency);
    if (currency === "GHS") return undefined;
    if (payload.rate !== undefined && String(payload.rate).trim() !== "") return parseRate(payload.rate, currency, "Rate on the day");
    return (await cedisPer(this.env, currency)).rate;
  }

  async reversePayment(id: string, receiptId: string, reason: unknown, by: string) {
    const invoice = await this.row(id);
    if (invoice.status !== "issued" && invoice.status !== "paid") throw new InvoiceError("Payments on a void invoice cannot be changed", 409);
    const was = await this.env.DB.prepare("SELECT received_on FROM receipts WHERE id = ? AND invoice_id = ?").bind(receiptId, id).first<{ received_on: string }>();
    if (was) await assertOpenFor(this.env, this.tree, this.company, was.received_on, "That payment");
    await reverseReceipt(this.env, this.company, id, this.gross(invoice), receiptId, reason, by);
    return this.get(id);
  }

  /**
   * The older "amount received" box, still sent by copies of the app from before the ledger.
   * A higher figure records the difference as a payment today; a lower one is refused, because
   * a payment is now reversed on its own, with a reason.
   */
  async recordReceipt(id: string, amount: unknown, by: string) {
    const invoice = await this.row(id);
    if (invoice.status !== "issued" && invoice.status !== "paid") throw new InvoiceError("Save the draft to record a receipt on it. This is for an issued invoice.", 409);
    const gross = Dec.parse(String(invoice.totals?.gross || "0")) ?? Dec.zero();
    const wanted = toPesewas(parseReceived(amount, gross));
    const have = await receivedPesewas(this.env, id);
    if (wanted < have) throw new InvoiceError("Payments are now listed one by one. Update Centra, then reverse the payment that was wrong.", 409);
    if (wanted > have) {
      const r = { receivedOn: this.today(), amount: Dec.parse(fromPesewas(wanted - have))!, method: "other" as const, reference: "", note: "Recorded as a total received" };
      await assertOpenFor(this.env, this.tree, this.company, r.receivedOn, "This payment");
      await addReceipt(this.env, this.company, id, this.gross(invoice), r, by);
    }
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
      total = total.add(Dec.parse(String((inv.totalsGhs || inv.totals)?.gross || "0")) ?? Dec.zero());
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

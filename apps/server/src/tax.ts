// The VAT return worksheet for one legal company and one month: output tax on the invoices it
// issued that month (VAT, NHIL, GETFund), input VAT finance recorded on supplier payments that
// month, and what is left to pay. It prepares the figures for the GRA portal; it does not file.
import { InvoiceError } from "@finance-desk/core";
import type { Env } from "./env";
import { companyUnits, getSupplier, paidExpenses } from "./payables";
import { fromPesewas, toPesewas } from "./receipts";
import type { Tree } from "./units";

interface InvoiceRow {
  id: string;
  entity_id: string;
  number: string | null;
  data: string;
}

/** The last weekday of the month after `month` (YYYY-MM): when the return and payment are due. */
export function vatDueDate(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m + 1, 0));
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export async function vatReturn(env: Env, tree: Tree, unitId: string, month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new InvoiceError("Choose a month like 2026-11");
  const { legalId, unitIds } = companyUnits(tree, unitId);
  const [y, m] = month.split("-").map(Number);
  const last = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
  const { results } = await env.DB.prepare(
    `SELECT id, entity_id, number, data FROM invoices WHERE status IN ('issued', 'paid') AND entity_id IN (${unitIds.map(() => "?").join(",")})`,
  )
    .bind(...unitIds)
    .all<InvoiceRow>();
  const sales: { id: string; number: string; issuedOn: string; client: string; clientTin: string; unitName: string; taxable: string; nhil: string; getfund: string; vat: string; gross: string; vatCharged: boolean }[] = [];
  for (const r of results) {
    const d = JSON.parse(r.data);
    const issuedOn = String(d.issuedOn || "");
    if (!issuedOn || issuedOn < `${month}-01` || issuedOn > last) continue;
    const t = d.totals || {};
    sales.push({
      id: r.id,
      number: r.number || "",
      issuedOn,
      client: d.client?.name || "",
      clientTin: d.client?.tin || "",
      unitName: tree.get(r.entity_id).name,
      taxable: t.taxable || "0.00",
      nhil: t.nhil || "0.00",
      getfund: t.getfund || "0.00",
      vat: t.vat || "0.00",
      gross: t.gross || "0.00",
      vatCharged: toPesewas(t.vat || "0") > 0,
    });
  }
  sales.sort((a, b) => a.issuedOn.localeCompare(b.issuedOn) || a.number.localeCompare(b.number));
  const paid = await paidExpenses(env, tree, unitId, `${month}-01`, last);
  const purchases = [];
  for (const p of paid.filter((x) => toPesewas(x.inputVat || "0") > 0)) {
    const s = await getSupplier(env, tree, unitId, p.supplierId);
    purchases.push({ id: p.id, number: p.number, paidOn: p.paidOn, supplier: s?.name || p.payee, supplierTin: s?.tin || "", gross: p.gross, inputVat: p.inputVat });
  }
  const sum = (rows: Record<string, unknown>[], field: string) => rows.reduce((acc, r) => acc + toPesewas(String(r[field] || "0")), 0);
  const standard = sales.filter((s) => s.vatCharged);
  const other = sales.filter((s) => !s.vatCharged);
  const nhil = sum(standard, "nhil");
  const getfund = sum(standard, "getfund");
  const vat = sum(standard, "vat");
  const input = sum(purchases, "inputVat");
  const output = nhil + getfund + vat;
  const due = vatDueDate(month);
  const nextMonthStart = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  const { results: remitted } = await env.DB.prepare("SELECT paid_on, amount, reference FROM vat_remittances WHERE entity_id = ? AND paid_on >= ? AND paid_on <= ? ORDER BY paid_on")
    .bind(legalId, nextMonthStart, due)
    .all<{ paid_on: string; amount: string; reference: string }>();
  return {
    month,
    company: tree.get(legalId).legalName || tree.get(legalId).name,
    dueOn: due,
    sales,
    purchases,
    summary: {
      standardSales: fromPesewas(sum(standard, "taxable")),
      otherSales: fromPesewas(sum(other, "gross")),
      nhil: fromPesewas(nhil),
      getfund: fromPesewas(getfund),
      vat: fromPesewas(vat),
      output: fromPesewas(output),
      input: fromPesewas(input),
      payable: fromPesewas(output - input),
      invoices: sales.length,
    },
    remitted: remitted.map((r) => ({ paidOn: r.paid_on, amount: r.amount, reference: r.reference })),
    missingTin: sales.filter((s) => s.vatCharged && !s.clientTin).length + purchases.filter((p) => !p.supplierTin).length,
  };
}

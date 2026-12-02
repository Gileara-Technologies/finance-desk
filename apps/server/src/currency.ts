// Foreign-currency invoices on the server: the Bank of Ghana rate for a currency, and the cedi
// figures the books, VAT and reports use. An invoice in cedis has no rate (it is 1).
import { Dec, InvoiceError, parseCurrency, parseRate, type Currency } from "@finance-desk/core";
import type { Env } from "./env";
import { latestRates } from "./fx";
import { toPesewas } from "./receipts";

/** Cedis for one unit of the currency today (Bank of Ghana interbank middle rate), with its date. */
export async function cedisPer(env: Env, currency: Currency): Promise<{ rate: string; rateDate: string; source: string }> {
  if (currency === "GHS") return { rate: "1", rateDate: "", source: "" };
  const r = await latestRates(env).catch(() => null);
  const perCedi = r?.rates[currency];
  if (!r || !perCedi) throw new InvoiceError(`The Bank of Ghana rate for ${currency} could not be loaded. Type the rate (cedis for 1 ${currency}) and try again.`, 502);
  return { rate: parseRate((1 / perCedi).toFixed(6), currency), rateDate: r.date, source: r.source };
}

/** The rate an invoice was issued at ("1" for cedis). */
export function rateOf(data: { currency?: string; fx?: { rate?: string } | null; fxRate?: string }): string {
  if (!data.currency || data.currency === "GHS") return "1";
  return String(data.fx?.rate || data.fxRate || "1");
}

/** Hundredths of the invoice's currency as pesewas at a rate. */
export function pesewasAt(hundredths: number, rate: string): number {
  if (rate === "1") return hundredths;
  return toPesewas(new Dec(BigInt(Math.trunc(hundredths)), 2).mul(Dec.parse(rate) ?? Dec.zero()));
}

/** The invoice's totals in cedis: stored at issue for foreign invoices, the totals themselves otherwise. */
export function ghsTotalsOf(data: { totals?: Record<string, unknown> | null; totalsGhs?: Record<string, unknown> | null }): Record<string, unknown> {
  return (data.totalsGhs || data.totals || {}) as Record<string, unknown>;
}

export { parseCurrency };

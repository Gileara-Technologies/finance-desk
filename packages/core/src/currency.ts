// Invoices in foreign currencies. The invoice is priced and paid in its own currency; the books,
// VAT and every report stay in cedis. The rate is the Bank of Ghana interbank middle rate, as
// cedis for one unit of the currency, fixed when the invoice is issued. A payment received at a
// different rate makes an exchange gain or loss in the books.
import { Dec, InvoiceError, dumps } from "./money";
import type { Totals } from "./quote";
import { numberInWords } from "./words";

export const CURRENCIES = ["GHS", "USD", "EUR", "GBP"] as const;
export type Currency = (typeof CURRENCIES)[number];

export const CURRENCY_NAME: Record<Currency, string> = { GHS: "Ghana cedis", USD: "US dollars", EUR: "Euros", GBP: "Pounds sterling" };

/** [one, many, one minor, many minor] for writing amounts in words. */
const WORDS: Record<Currency, [string, string, string, string]> = {
  GHS: ["Ghana cedi", "Ghana cedis", "pesewa", "pesewas"],
  USD: ["US dollar", "US dollars", "cent", "cents"],
  EUR: ["euro", "euros", "cent", "cents"],
  GBP: ["pound sterling", "pounds sterling", "penny", "pence"],
};

export function parseCurrency(value: unknown): Currency {
  const c = String(value ?? "").trim().toUpperCase() || "GHS";
  if (!(CURRENCIES as readonly string[]).includes(c)) throw new InvoiceError("Choose the currency: GHS, USD, EUR or GBP");
  return c as Currency;
}

/** Cedis for one unit of the currency, up to 6 decimal places. Always "1" for cedis. */
export function parseRate(value: unknown, currency: Currency, label = "Exchange rate"): string {
  if (currency === "GHS") return "1";
  const text = String(value ?? "").replace(/,/g, "").trim();
  const d = Dec.parse(text);
  if (!d || d.cmp(Dec.zero()) <= 0) throw new InvoiceError(`${label}: give the cedis for 1 ${currency}, e.g. 15.25`);
  const r = d.round(6);
  if (!r.eq(d)) throw new InvoiceError(`${label} can have at most 6 decimal places`);
  if (r.cmp(Dec.parse("10000") as Dec) > 0) throw new InvoiceError(`${label} looks wrong: cedis for 1 ${currency}, e.g. 15.25`);
  return r.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
}

/** An amount in the currency as cedis at the rate, to the pesewa. */
export function toGhs(amount: string | Dec, rate: string): string {
  const a = typeof amount === "string" ? Dec.parse(amount.replace(/,/g, "")) ?? Dec.zero() : amount;
  return dumps(a.mul(Dec.parse(rate) ?? Dec.zero()).round(2));
}

/**
 * The invoice's totals in cedis at its rate. Each part is converted and rounded, then the sums are
 * rebuilt from the parts, so the cedi figures add up exactly as the currency ones do.
 */
export function ghsTotals(t: Totals, rate: string): Totals {
  if (rate === "1") return { ...t };
  const c = (v: string) => Dec.parse(toGhs(String(v || "0"), rate)) as Dec;
  const subtotal = c(t.subtotal);
  const taxable = c(t.taxable);
  const nhil = c(t.nhil);
  const getfund = c(t.getfund);
  const vat = c(t.vat);
  const totalTax = nhil.add(getfund).add(vat);
  const gross = taxable.add(totalTax);
  const wht = c(t.withholdingTax);
  const received = c(t.amountReceived);
  return {
    ...t,
    subtotal: dumps(subtotal),
    discount: dumps(subtotal.sub(taxable)),
    taxable: dumps(taxable),
    nhil: dumps(nhil),
    getfund: dumps(getfund),
    vat: dumps(vat),
    totalTax: dumps(totalTax),
    gross: dumps(gross),
    withholdingTax: dumps(wht),
    payToGileara: dumps(gross.sub(wht)),
    remitToGra: dumps(wht),
    amountReceived: dumps(received),
    balanceDue: dumps(gross.sub(received)),
  };
}

/** "12345.67" in a currency → "Twelve thousand, ... US dollars and sixty-seven cents". */
export function amountInWords(amount: string | number, currency: Currency = "GHS"): string {
  const text = String(amount ?? "").replace(/,/g, "").trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return "";
  const [whole, frac = ""] = text.split(".");
  const units = Number(whole);
  const minor = Number((frac + "00").slice(0, 2));
  const [one, many, oneMinor, manyMinor] = WORDS[currency];
  let out = `${numberInWords(units)} ${units === 1 ? one : many}`;
  if (minor) out += ` and ${numberInWords(minor)} ${minor === 1 ? oneMinor : manyMinor}`;
  else out += " only";
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/** "USD 1,234.50" for screens and emails. */
export function formatMoney(amount: string | number, currency: string = "GHS"): string {
  const [whole, frac] = Number(amount || 0).toFixed(2).split(".");
  return `${currency} ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${frac}`;
}

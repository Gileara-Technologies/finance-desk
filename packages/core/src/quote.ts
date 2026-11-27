// The 2026 Ghana VAT quote. VAT, NHIL and the GETFund levy are each rounded to the
// pesewa on the same taxable value: not cascaded, not collapsed into one 20% line.
// Withholding (7.5%) does not reduce the invoice total; it splits what the client
// pays the supplier from what they remit to the GRA.
import { Dec, InvoiceError, PES, component, dumps, formatQty, money, quantityOf, toDec } from "./money";
import type { Line } from "./validate";

export interface Totals {
  subtotal: string;
  discountRate: string;
  discount: string;
  taxable: string;
  nhil: string;
  getfund: string;
  vat: string;
  totalTax: string;
  vatRegistered: boolean;
  gross: string;
  withholding: boolean;
  withholdingTax: string;
  payToGileara: string;
  remitToGra: string;
  amountReceived: string;
  balanceDue: string;
}

export interface Quote {
  lines: Line[];
  pending: boolean;
  totals: Totals;
}

export function parseReceived(value: unknown, gross: Dec): string {
  const text = String(value ?? "").trim();
  const received = text === "" ? Dec.zero() : money(text, "Amount received");
  if (received.cmp(gross) > 0) throw new InvoiceError("Amount received cannot be more than the amount payable");
  return dumps(received);
}

export function quote(
  lines: Line[],
  discountRate: unknown,
  withholding: boolean,
  chargeVat = true,
  amountReceived: unknown = null,
): Quote {
  const ready: Line[] = [];
  let pending = false;
  let subtotal = Dec.zero();
  lines.forEach((line, i) => {
    const complete = Boolean(line.description && line.quantity && line.unitPrice !== "");
    if (!complete) {
      pending = true;
      return;
    }
    const qty = quantityOf(line.quantity);
    const price = money(line.unitPrice, `Line ${i + 1} unit price`);
    const amount = qty.mul(price).round(PES);
    subtotal = subtotal.add(amount);
    ready.push({ ...line, quantity: formatQty(qty), unitPrice: dumps(price), amount: dumps(amount) });
  });

  let rate = toDec(String(discountRate ?? "").trim() !== "" ? discountRate : "0", "Discount");
  if (rate.isNeg() || rate.cmp(new Dec(100n, 0)) > 0) throw new InvoiceError("Discount must be between 0 and 100");
  rate = rate.round(PES);
  const discount = subtotal.mul(rate).shift(2).round(PES);
  const taxable = subtotal.sub(discount).round(PES);
  if (taxable.isNeg()) throw new InvoiceError("Discount is larger than the subtotal");
  const zero = Dec.zero();
  const nhil = chargeVat ? component(taxable, "0.025") : zero;
  const getfund = chargeVat ? component(taxable, "0.025") : zero;
  const vat = chargeVat ? component(taxable, "0.15") : zero;
  const totalTax = nhil.add(getfund).add(vat);
  const gross = taxable.add(totalTax);
  const wht = withholding ? component(taxable, "0.075") : zero;
  const received = parseReceived(amountReceived, gross);
  return {
    lines: ready,
    pending,
    totals: {
      subtotal: dumps(subtotal),
      discountRate: dumps(rate),
      discount: dumps(discount),
      taxable: dumps(taxable),
      nhil: dumps(nhil),
      getfund: dumps(getfund),
      vat: dumps(vat),
      totalTax: dumps(totalTax),
      vatRegistered: Boolean(chargeVat),
      gross: dumps(gross),
      withholding: Boolean(withholding),
      withholdingTax: dumps(wht),
      payToGileara: dumps(gross.sub(wht)),
      remitToGra: dumps(wht),
      amountReceived: received,
      balanceDue: dumps(gross.sub(Dec.parse(received)!)),
    },
  };
}

/** Re-apply a receipt to frozen totals without recomputing tax. */
export function withReceipt(totals: Totals, amountReceived: unknown): Totals {
  const gross = Dec.parse(String(totals.gross || "0")) ?? Dec.zero();
  let received = "0.00";
  try {
    received = parseReceived(amountReceived, gross);
  } catch {
    received = "0.00";
  }
  return { ...totals, amountReceived: received, balanceDue: dumps(gross.sub(Dec.parse(received)!)) };
}

// Exact decimal arithmetic on BigInt, matching Python's Decimal with ROUND_HALF_UP
// for the operations the invoice maths needs: parse, add, subtract, multiply, round.

export class InvoiceError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "InvoiceError";
    this.status = status;
  }
}

/** A decimal number: value / 10^scale. */
export class Dec {
  constructor(readonly v: bigint, readonly s: number) {}

  static zero(): Dec {
    return new Dec(0n, 2);
  }

  static parse(text: string): Dec | null {
    const t = text.trim();
    const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(t);
    if (!m || (m[2] === "" && (m[3] === undefined || m[3] === ""))) return null;
    const sign = m[1] === "-" ? -1n : 1n;
    const whole = m[2] || "0";
    const frac = m[3] || "";
    return new Dec(sign * BigInt(whole + frac), frac.length);
  }

  private align(other: Dec): [bigint, bigint, number] {
    const s = Math.max(this.s, other.s);
    return [this.v * 10n ** BigInt(s - this.s), other.v * 10n ** BigInt(s - other.s), s];
  }

  add(o: Dec): Dec {
    const [a, b, s] = this.align(o);
    return new Dec(a + b, s);
  }

  sub(o: Dec): Dec {
    const [a, b, s] = this.align(o);
    return new Dec(a - b, s);
  }

  mul(o: Dec): Dec {
    return new Dec(this.v * o.v, this.s + o.s);
  }

  /** Divide by 10^n exactly (used for percentages). */
  shift(n: number): Dec {
    return new Dec(this.v, this.s + n);
  }

  cmp(o: Dec): number {
    const [a, b] = this.align(o);
    return a < b ? -1 : a > b ? 1 : 0;
  }

  isNeg(): boolean {
    return this.v < 0n;
  }

  /** Round to `scale` places, ties away from zero (ROUND_HALF_UP). */
  round(scale: number): Dec {
    if (scale >= this.s) return new Dec(this.v * 10n ** BigInt(scale - this.s), scale);
    const div = 10n ** BigInt(this.s - scale);
    const neg = this.v < 0n;
    const abs = neg ? -this.v : this.v;
    let q = abs / div;
    const r = abs % div;
    if (r * 2n >= div) q += 1n;
    return new Dec(neg ? -q : q, scale);
  }

  eq(o: Dec): boolean {
    return this.cmp(o) === 0;
  }

  /** Fixed-point text with exactly `scale` places (rounds half-up first). */
  toFixed(scale: number): string {
    const r = this.round(scale);
    const neg = r.v < 0n;
    let digits = (neg ? -r.v : r.v).toString();
    if (scale === 0) return (neg ? "-" : "") + digits;
    digits = digits.padStart(scale + 1, "0");
    return `${neg ? "-" : ""}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
  }
}

export const PES = 2;
export const QTY_PLACES = 4;

export function toDec(value: unknown, name: string): Dec {
  const text = String(value ?? "").trim().replaceAll(",", "").replace("GHS", "").trim();
  if (text === "") throw new InvoiceError(`${name} is empty`);
  const d = Dec.parse(text);
  if (!d) throw new InvoiceError(`${name} is not a number`);
  return d;
}

export function money(value: unknown, name = "Amount"): Dec {
  const amount = toDec(value, name);
  if (amount.isNeg()) throw new InvoiceError(`${name} cannot be negative`);
  return amount.round(PES);
}

export function dumps(amount: Dec): string {
  return amount.toFixed(PES);
}

export function quantityOf(value: unknown): Dec {
  const amount = toDec(value, "Quantity");
  if (amount.cmp(new Dec(0n, 0)) <= 0) throw new InvoiceError("Quantity must be greater than zero");
  const rounded = amount.round(QTY_PLACES);
  if (!rounded.eq(amount)) throw new InvoiceError("Quantity can have at most 4 decimal places");
  return rounded;
}

export function formatQty(value: Dec | string): string {
  const d = typeof value === "string" ? Dec.parse(value) ?? Dec.zero() : value;
  const text = d.toFixed(QTY_PLACES).replace(/0+$/, "").replace(/\.$/, "");
  return text || "0";
}

/** "1234567.50" -> "1,234,567.50" */
export function ghs(amount: string): string {
  let [whole, frac] = String(amount).split(".");
  let sign = "";
  if (whole.startsWith("-")) {
    sign = "-";
    whole = whole.slice(1);
  }
  const body = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") || "0";
  return `${sign}${body}.${frac ?? "00"}`;
}

export function component(taxable: Dec, rate: string): Dec {
  return taxable.mul(Dec.parse(rate)!).round(PES);
}

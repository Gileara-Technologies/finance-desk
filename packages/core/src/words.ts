// Amounts in words, as cheques and Ghanaian invoices write them:
// 12,345.67 → "Twelve thousand, three hundred and forty-five Ghana cedis and sixty-seven pesewas".
const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALES = ["", "thousand", "million", "billion", "trillion"];

function belowThousand(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  const parts: string[] = [];
  if (hundreds) parts.push(`${ONES[hundreds]} hundred`);
  if (rest) {
    const words = rest < 20 ? ONES[rest] : `${TENS[Math.floor(rest / 10)]}${rest % 10 ? `-${ONES[rest % 10]}` : ""}`;
    parts.push(hundreds ? `and ${words}` : words);
  }
  return parts.join(" ");
}

/** A whole number in words (up to trillions). */
export function numberInWords(whole: number): string {
  if (!Number.isFinite(whole) || whole < 0) return "";
  if (whole === 0) return "zero";
  const groups: number[] = [];
  let n = Math.floor(whole);
  while (n > 0) {
    groups.push(n % 1000);
    n = Math.floor(n / 1000);
  }
  if (groups.length > SCALES.length) return "";
  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (!g) continue;
    let words = belowThousand(g);
    // "one thousand and five": the last group joins with "and" when it is under a hundred.
    if (i === 0 && groups.length > 1 && g < 100) words = `and ${words}`;
    parts.push(SCALES[i] ? `${words} ${SCALES[i]}` : words);
  }
  return parts.join(", ").replace(/, and /g, " and ");
}

/** "12345.67" → "Twelve thousand, three hundred and forty-five Ghana cedis and sixty-seven pesewas". */
export function cedisInWords(amount: string | number): string {
  const text = String(amount ?? "").replace(/,/g, "").trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return "";
  const [whole, frac = ""] = text.split(".");
  const cedis = Number(whole);
  const pesewas = Number((frac + "00").slice(0, 2));
  let out = `${numberInWords(cedis)} Ghana ${cedis === 1 ? "cedi" : "cedis"}`;
  if (pesewas) out += ` and ${numberInWords(pesewas)} ${pesewas === 1 ? "pesewa" : "pesewas"}`;
  else out += " only";
  return out.charAt(0).toUpperCase() + out.slice(1);
}

import { InvoiceError } from "@finance-desk/core";

export const MAX_BODY = 1_000_000;

export function json(payload: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

export async function body(request: Request): Promise<Record<string, unknown>> {
  const length = Number(request.headers.get("Content-Length") || "0");
  if (length > MAX_BODY) throw new InvoiceError("That request is too large", 413);
  const raw = await request.text();
  if (raw.length > MAX_BODY) throw new InvoiceError("That request is too large", 413);
  if (!raw) return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new InvoiceError("The request is not valid JSON");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new InvoiceError("The request must be a JSON object");
  return data as Record<string, unknown>;
}

/**
 * Two people editing the same record: the app sends the updatedAt it last saw. If the record
 * has been saved since, the save is refused instead of quietly overwriting the other person.
 */
export function checkNotStale(expected: unknown, current: string | undefined, what: string): void {
  if (expected === undefined || expected === null || expected === "") return;
  if (String(expected) === String(current || "")) return;
  const at = String(current || "").slice(11, 16);
  throw new InvoiceError(`Someone else saved this ${what}${at ? ` at ${at} GMT` : ""}. Reload it to see their changes, then make yours again.`, 409);
}

export function nowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * A record's "last saved" stamp, to the millisecond, so two saves in the same second still
 * differ and the stale-save check can tell them apart.
 */
export function savedAt(): string {
  return new Date().toISOString();
}

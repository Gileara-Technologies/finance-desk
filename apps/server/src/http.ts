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

export function nowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

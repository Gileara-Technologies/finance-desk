// Reading receipts and supplier invoices with Cloudflare Workers AI. The photo is sent to a vision
// model on Cloudflare's own network (nothing leaves Cloudflare), the answer is cut down to what
// Centra uses (core/reading.ts), and the person checks every field before saving. The photo is not
// kept here: the app attaches it to the request as an ordinary file.
import { InvoiceError, READING_PROMPT, cleanReading } from "@finance-desk/core";
import type { Env } from "./env";
import { allow } from "./ratelimit";

/** Llama 4 Scout reads images and follows a JSON answer format. Override with RECEIPT_MODEL. */
export const DEFAULT_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";
const TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 4_000_000;

export function readerReady(env: Env): boolean {
  return Boolean(env.AI);
}

export async function readReceipt(env: Env, email: string, body: Record<string, unknown>) {
  if (!env.AI) throw new InvoiceError("Reading receipts is not switched on yet: the server needs its Workers AI binding (see docs/OWNER-STEPS.md).", 503);
  if (!allow(`read:${email.toLowerCase()}`, 30, 3_600_000)) throw new InvoiceError("That is a lot of receipts in an hour. Wait a little and try again.", 429);
  const type = String(body.contentType || "image/jpeg");
  if (!TYPES.includes(type)) throw new InvoiceError("Send a photo (JPEG, PNG or WebP). For a PDF, take a photo or screenshot of it.");
  const data = String(body.image || "").replace(/^data:[^,]*,/, "");
  if (!data || !/^[A-Za-z0-9+/=\s]+$/.test(data)) throw new InvoiceError("The photo did not arrive. Try again.");
  if ((data.length * 3) / 4 > MAX_BYTES) throw new InvoiceError("The photo is too large to read. Take it again a little further away.", 413);
  const model = env.RECEIPT_MODEL || DEFAULT_MODEL;
  let answer: unknown;
  try {
    const out = (await env.AI.run(model, {
      messages: [
        { role: "system", content: READING_PROMPT },
        {
          role: "user",
          content: [
            { type: "text", text: "Read this receipt or invoice." },
            { type: "image_url", image_url: { url: `data:${type};base64,${data.replace(/\s+/g, "")}` } },
          ],
        },
      ],
      max_tokens: 1500,
      temperature: 0,
    })) as { response?: unknown };
    answer = out && typeof out === "object" && "response" in out ? out.response : out;
  } catch (e) {
    console.error("receipt reading failed", e);
    throw new InvoiceError("Centra could not read that photo just now. Try again, or type the details in.", 502);
  }
  const reading = cleanReading(answer);
  const found = Boolean(reading.supplier || reading.total || reading.lines.length);
  return { reading, found, model };
}

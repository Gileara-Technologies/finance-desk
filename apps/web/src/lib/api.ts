// Calls to Centra's server, typed by @finance-desk/contracts. On the web the session is an
// HttpOnly cookie on the same address, so nothing here sees or stores it.
import { endpoints, type Endpoint } from "@finance-desk/contracts";
import type { z } from "zod";

type Spec<E extends Endpoint> = (typeof endpoints)[E];
type Answer<E extends Endpoint> = z.infer<Spec<E>["response"]>;
type BodyOf<E extends Endpoint> = Spec<E> extends { body: z.ZodType } ? z.input<Spec<E>["body"]> : undefined;

/** A refusal or failure from the server, with its status and the server's own words. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly data: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const UNIT_KEY = "financeDesk.unit";
export const currentUnitId = () => {
  try {
    return localStorage.getItem(UNIT_KEY) || "";
  } catch {
    return "";
  }
};
export const rememberUnit = (id: string) => {
  try {
    localStorage.setItem(UNIT_KEY, id);
  } catch {
    /* private window */
  }
};

async function send(method: string, path: string, body?: unknown, unitId = currentUnitId()): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...(unitId ? { "X-Unit": unitId } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Can't reach the server. Check the connection and try again.", 0);
  }
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    const d = (data || {}) as Record<string, unknown>;
    throw new ApiError(String(d.error || `The server answered ${res.status}`), res.status, d);
  }
  return data;
}

/**
 * Call an endpoint the contracts know: `api("GET /api/me")`. While developing, the answer is
 * checked against its schema so a mismatch shows at once; in the built app it is trusted.
 */
export async function api<E extends Endpoint>(endpoint: E, ...args: BodyOf<E> extends undefined ? [] : [body: BodyOf<E>]): Promise<Answer<E>> {
  const [method, path] = endpoint.split(" ") as [string, string];
  const spec = endpoints[endpoint];
  const data = await send(method, path, args[0]);
  if (import.meta.env.DEV) {
    const checked = spec.response.safeParse(data);
    if (!checked.success) console.error(`${endpoint} answered outside its contract`, checked.error.issues);
  }
  return data as Answer<E>;
}

/** Signing in and out: not under /api, and the answers set or clear the session cookie. */
export const auth = {
  requestCode: (email: string) => send("POST", "/auth/code", { email, web: true, appVersion: APP_VERSION }) as Promise<{ to?: string }>,
  verify: (body: { email: string; code: string; totp?: string }) => send("POST", "/auth/verify", { ...body, web: true, appVersion: APP_VERSION }) as Promise<{ email: string }>,
  passkeyOptions: () => send("POST", "/auth/passkey/options", {}) as Promise<{ options: unknown; challengeId: string }>,
  passkeyVerify: (challengeId: string, response: unknown) => send("POST", "/auth/passkey/verify", { challengeId, response, web: true, appVersion: APP_VERSION }) as Promise<{ email: string }>,
  signOut: () => send("POST", "/auth/signout", {}),
};

export const APP_VERSION = "next";

// Calls to Centra's server, typed by @finance-desk/contracts. On the web the session is an
// HttpOnly cookie on the same address, so nothing here sees or stores it; in the desktop app
// lib/platform adds the server's address and the sign-in token (docs/UPGRADE-PLAN.md).
import { endpoints, type Endpoint } from "@finance-desk/contracts";
import type { z } from "zod";
import { cacheRead, describeOfflineMutation, enqueueMutation, getCachedRead, isOfflineQueueable, isReadCacheable, type QueuedMutation } from "./offline";
import { address, desktop, forgetSession, keepSession, requestInit, saveBlob } from "./platform";
import { toast } from "./toast";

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
  // Tell the open screens the unit changed, so the top bar and lists follow it.
  window.dispatchEvent(new Event(UNIT_EVENT));
};
export const UNIT_EVENT = "centra:unit";
/** Said after any save goes through, so every open screen reloads and shows the change (main.tsx). */
export const CHANGED_EVENT = "centra:changed";
// Background chatter that changes nothing a person is looking at.
const QUIET_WRITES = /\/(presence|push|heartbeat|ping|seen|read)(\/|$)/;

/** Said when the server refuses a call for want of a session (components/SessionExpired.tsx). */
export const UNAUTHORISED_EVENT = "centra:unauthorised";
let signingOut = false;
/** True once the person asked to sign out, so late refusals are not taken for an ended session. */
export const isSigningOut = () => signingOut;
/** Said when the server holds this sign-in to the passkey rule; its detail is "enroll" or "signin" (components/PasskeyGate.tsx). */
export const PASSKEY_EVENT = "centra:passkey";
function noteStatus(path: string, status: number, data?: Record<string, unknown>) {
  // Only /api: a wrong sign-in code answers 401 too, from /auth.
  if (status === 401 && path.startsWith("/api/")) window.dispatchEvent(new Event(UNAUTHORISED_EVENT));
  if (status === 403 && path.startsWith("/api/") && (data?.passkey === "enroll" || data?.passkey === "signin")) window.dispatchEvent(new CustomEvent(PASSKEY_EVENT, { detail: data.passkey }));
}

async function send(
  method: string,
  path: string,
  body?: unknown,
  unitId = currentUnitId(),
  extraHeaders?: Record<string, string>,
  skipOfflineQueue = false,
): Promise<unknown> {
  const upperMethod = method.toUpperCase();
  const cacheKey = `${unitId || "_"}:${path}`;

  let res: Response;
  try {
    res = await fetch(
      address(path),
      requestInit({
        method: upperMethod,
        headers: {
          "Content-Type": "application/json",
          ...(unitId ? { "X-Unit": unitId } : {}),
          ...extraHeaders,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
  } catch {
    if (upperMethod === "GET") {
      if (isReadCacheable(path)) {
        const cached = await getCachedRead(cacheKey);
        if (cached !== null) return cached;
      }
      throw new ApiError("You are not connected to the internet. Check your connection and try again.", 0, { offline: true });
    }
    if (!skipOfflineQueue && (upperMethod === "POST" || upperMethod === "PUT") && isOfflineQueueable(upperMethod, path)) {
      const queued = await enqueueMutation({
        method: upperMethod,
        path,
        body,
        unit: unitId,
        label: describeOfflineMutation(upperMethod, path),
      });
      toast("Saved offline. It will sync automatically when you're back online");
      return { queued: true, offline: true, id: queued.id };
    }
    throw new ApiError("You are not connected to the internet. This action requires an online connection.", 0, { offline: true });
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
    noteStatus(path, res.status, d);
    throw new ApiError(String(d.error || `The server answered ${res.status}`), res.status, d);
  }
  if (upperMethod === "GET" && isReadCacheable(path)) {
    void cacheRead(cacheKey, data);
  }
  if (upperMethod !== "GET" && !QUIET_WRITES.test(path)) window.dispatchEvent(new Event(CHANGED_EVENT));
  return data;
}

/** Replays a single queued offline mutation with its idempotency key. */
export async function replayQueuedMutation(item: QueuedMutation): Promise<void> {
  await send(item.method, item.path, item.body, item.unit, { "X-Idempotency-Key": item.idempotencyKey }, true);
}

type Params<E extends string> = E extends `${string}:${infer P}/${infer Rest}` ? { [K in P]: string } & Params<Rest> : E extends `${string}:${infer P}` ? { [K in P]: string } : {};
type Options<E extends Endpoint> = (keyof Params<E> extends never ? { params?: undefined } : { params: Params<E> }) &
  (BodyOf<E> extends undefined ? { body?: undefined } : { body: BodyOf<E> }) & {
    query?: Record<string, string | undefined>;
    /** The unit the call acts on, when it is not the one the person is working in (sent as X-Unit). */
    unit?: string;
  };
type Args<E extends Endpoint> = keyof Params<E> extends never ? (BodyOf<E> extends undefined ? [options?: Options<E>] : [options: Options<E>]) : [options: Options<E>];

/** The address for an endpoint, with its :params filled in and its query added. */
export function pathFor(template: string, params: Record<string, string> = {}, query: Record<string, string | undefined> = {}) {
  const path = template.replace(/:([A-Za-z]+)/g, (_, k: string) => encodeURIComponent(params[k] ?? ""));
  const q = new URLSearchParams(Object.entries(query).filter((e): e is [string, string] => Boolean(e[1])));
  return q.size ? `${path}?${q}` : path;
}

/**
 * Call an endpoint the contracts know: `api("GET /api/hr/people/:id", { params: { id } })`.
 * While developing, the answer is checked against its schema so a mismatch shows at once.
 */
export async function api<E extends Endpoint>(endpoint: E, ...args: Args<E>): Promise<Answer<E>> {
  const [method, template] = endpoint.split(" ") as [string, string];
  const opts = (args[0] ?? {}) as { params?: Record<string, string>; body?: unknown; query?: Record<string, string | undefined>; unit?: string };
  const data = await send(method, pathFor(template, opts.params, opts.query), opts.body, opts.unit ?? currentUnitId());
  if (import.meta.env.DEV && !(typeof data === "object" && data !== null && (data as Record<string, unknown>).queued === true)) {
    const checked = endpoints[endpoint].response.safeParse(data);
    if (!checked.success) console.error(`${endpoint} answered outside its contract`, checked.error.issues);
  }
  return data as Answer<E>;
}

/**
 * Send a file as the request body, with what it is in the query string. The answer is JSON as
 * usual: `upload("POST /api/hr/people/:id/documents", file, { params: { id }, query: {...} })`.
 */
export async function upload<E extends Endpoint>(endpoint: E, file: Blob, opts: { params?: Record<string, string>; query?: Record<string, string | undefined> } = {}): Promise<Answer<E>> {
  const [method, template] = endpoint.split(" ") as [string, string];
  const unitId = currentUnitId();
  let res: Response;
  try {
    res = await fetch(address(pathFor(template, opts.params, opts.query)), requestInit({ method, headers: { "Content-Type": file.type || "application/octet-stream", ...(unitId ? { "X-Unit": unitId } : {}) }, body: file }));
  } catch {
    throw new ApiError("Can't reach the server. Check the connection and try again.", 0);
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  noteStatus(template, res.status, data);
  if (!res.ok) throw new ApiError(String(data.error || `The server answered ${res.status}`), res.status, data);
  return data as Answer<E>;
}

/** Send a form (fields and files together) to an endpoint, as the public careers page does. */
export async function postForm<E extends Endpoint>(endpoint: E, form: FormData, opts: { params?: Record<string, string> } = {}): Promise<Answer<E>> {
  const [method, template] = endpoint.split(" ") as [string, string];
  let res: Response;
  try {
    res = await fetch(address(pathFor(template, opts.params)), requestInit({ method, body: form }));
  } catch {
    throw new ApiError("Can't reach the server. Check the connection and try again.", 0);
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(String(data.error || `The server answered ${res.status}`), res.status, data);
  return data as Answer<E>;
}

/** Fetch a stored file with a POST (so a reason can go with it) and save it under its own name. */
export async function saveFile(path: string, body: unknown, fallbackName: string): Promise<void> {
  let res: Response;
  const unitId = currentUnitId();
  try {
    res = await fetch(address(path), requestInit({ method: "POST", headers: { "Content-Type": "application/json", ...(unitId ? { "X-Unit": unitId } : {}) }, body: JSON.stringify(body) }));
  } catch {
    throw new ApiError("Can't reach the server. Check the connection and try again.", 0);
  }
  if (!res.ok) {
    noteStatus(path, res.status);
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    throw new ApiError(String(data.error || `The server answered ${res.status}`), res.status, data);
  }
  const star = /filename\*=UTF-8''([^;]+)/.exec(res.headers.get("Content-Disposition") || "");
  const name = star ? decodeURIComponent(star[1]) : fallbackName;
  await saveBlob(await res.blob(), name);
}

/**
 * A server picture for an <img>: on the web its address works as it is; on the desktop it has to
 * be fetched with the token and shown from a blob address.
 */
export function serverUrl(path: string): { direct: string; fetchBlob: () => Promise<string> } {
  const init = requestInit();
  const headers = init.headers as Record<string, string>;
  if (!headers.Authorization) return { direct: address(path), fetchBlob: async () => address(path) };
  return {
    direct: "",
    fetchBlob: async () => {
      const res = await fetch(address(path), init);
      if (!res.ok) throw new ApiError(`The server answered ${res.status}`, res.status);
      return URL.createObjectURL(await res.blob());
    },
  };
}

/** Signing in and out: not under /api, and the answers set or clear the session cookie. */
const web = !desktop;
type Session = { email: string; token?: string };
const kept = async (answer: Promise<unknown>) => {
  const session = (await answer) as Session;
  await keepSession(session);
  signingOut = false;
  return { email: session.email };
};
export const auth = {
  requestCode: (email: string) => send("POST", "/auth/code", { email, web, appVersion: APP_VERSION }) as Promise<{ to?: string }>,
  verify: (body: { email: string; code: string; totp?: string }) => kept(send("POST", "/auth/verify", { ...body, web, appVersion: APP_VERSION })),
  totp: (body: { email: string; code: string }) => kept(send("POST", "/auth/totp", { ...body, web, appVersion: APP_VERSION })),
  passkeyOptions: () => send("POST", "/auth/passkey/options", {}) as Promise<{ options: unknown; challengeId: string }>,
  passkeyVerify: (challengeId: string, response: unknown) => kept(send("POST", "/auth/passkey/verify", { challengeId, response, web, appVersion: APP_VERSION })),
  signOut: async () => {
    signingOut = true;
    try {
      await send("POST", "/auth/signout", {});
    } finally {
      await forgetSession();
    }
  },
};

export const APP_VERSION = "next";

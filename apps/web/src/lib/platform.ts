// Where the app is running.
//
//   web      served by Centra's own server under /next/. The session is an HttpOnly cookie on the
//            same address, so requests carry nothing and pages never see the session.
//   desktop  bundled into the Tauri app (apps/desktop/ui/next/). Requests go to the server named in
//            config.js with the sign-in token as a Bearer header; the token is kept in the system's
//            credential store by the app, shared with the old pages. Files are saved under
//            Documents/FinanceDesk and opened, as the old pages do.
type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
interface DeskConfig {
  server: string;
  version: string;
  platform: "web" | "desktop";
}
declare global {
  interface Window {
    __TAURI__?: {
      core: { invoke: Invoke };
      event?: { listen: <T>(event: string, handler: (event: { payload: T }) => void) => Promise<() => void> };
    };
    FINANCE_DESK_CONFIG?: DeskConfig;
  }
}

const tauri = typeof window === "undefined" ? undefined : window.__TAURI__;
/** True inside the desktop app. */
export const desktop = Boolean(tauri);
const invoke: Invoke = (cmd, args) => (tauri ? tauri.core.invoke(cmd, args) : Promise.reject(new Error("Only in the desktop app")));
const server = desktop ? (window.FINANCE_DESK_CONFIG?.server ?? "").replace(/\/$/, "") : "";
let token = "";

/** Reads the saved sign-in on the desktop. Called once before the first page shows. */
export async function ready() {
  if (desktop) token = (await invoke<string | null>("session_get").catch(() => null)) ?? "";
}

/** The full address of a server path ("/api/me"). */
export const address = (path: string) => server + path;

/** What every request to the server carries: the cookie on the web, the token on the desktop. */
export function requestInit(init: RequestInit = {}): RequestInit {
  const headers = { ...(init.headers as Record<string, string> | undefined), ...(desktop && token ? { Authorization: `Bearer ${token}` } : {}) };
  return { ...init, headers, credentials: desktop ? "omit" : "same-origin" };
}

/** Keeps the token from a desktop sign-in (the web's answer sets a cookie instead). */
export async function keepSession(answer: { token?: string }) {
  if (!desktop || !answer.token) return;
  token = answer.token;
  await invoke("session_set", { token });
}

export async function forgetSession() {
  token = "";
  if (desktop) await invoke("session_clear").catch(() => undefined);
}

/** An address inside the new app ("/hr/me"), for a plain link from outside its router. */
export const appLink = (path: string) => (desktop ? `/next/index.html#${path}` : `/next${path}`);

/**
 * Where a stored link goes ("next/hr/tasks", "/next/", "index.html?open=…"): pages of the new app
 * become its own addresses on the desktop; the old pages' addresses are used as they are.
 */
export function pageLink(link: string) {
  const path = `/${link.replace(/^\/+/, "")}`;
  const inApp = /^\/next(\/.*)?$/.exec(path);
  return inApp ? appLink(inApp[1] || "/") : path;
}

/** A plain name the desktop will write: letters, digits, dot, dash and underscore. */
export function diskName(name: string) {
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot).toLowerCase().replace(/[^.a-z0-9]/g, "") : "";
  const stem =
    (dot > 0 ? name.slice(0, dot) : name)
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^A-Za-z0-9_-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-+|-+$/g, "") || "file";
  return `${stem.slice(0, 80 - ext.length)}${ext}`;
}

const FOLDER = ["Centra"];

/**
 * Saves a file and says where. The browser downloads it; the desktop writes it under
 * Documents/FinanceDesk/<folder> and opens it.
 */
export async function saveBlob(blob: Blob, name: string, folder: string[] = FOLDER): Promise<string> {
  if (desktop) {
    const safe = diskName(name);
    if (safe.endsWith(".csv")) return invoke<string>("save_export", { folder, name: safe, text: `﻿${await blob.text()}` });
    return invoke<string>("save_attachment", { folder, name: safe, bytes: Array.from(new Uint8Array(await blob.arrayBuffer())) });
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return `Downloads/${name}`;
}

export interface UpdateInfo {
  current: string;
  available?: string | null;
  notes?: string | null;
}

/** Asks the release feed for a newer desktop app. Null on the web or when the check fails. */
export const checkUpdate = () => (desktop ? invoke<UpdateInfo>("check_update").catch(() => null) : Promise.resolve(null));
/** Downloads, verifies and installs the update; the app restarts. */
export const installUpdate = () => invoke<void>("install_update");

export type DesktopOS = "windows" | "macos" | "linux" | "web";

/** Best-effort synchronous OS hint (refined via Tauri command on desktop). */
export const isMac =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

/** Human-friendly modifier key label ("⌘" on macOS, "Ctrl" elsewhere). */
export const modKey = isMac ? "⌘" : "Ctrl";

let cachedOs: DesktopOS | null = null;
/** Returns the host OS on Tauri desktop, or "web" in a browser. */
export async function desktopOs(): Promise<DesktopOS> {
  if (!desktop) return "web";
  if (cachedOs) return cachedOs;
  const os = await invoke<DesktopOS>("window_platform").catch(() => (isMac ? "macos" : "windows") as DesktopOS);
  cachedOs = os;
  return os;
}

export const windowMinimize = () => (desktop ? invoke<void>("window_minimize").catch(() => undefined) : Promise.resolve());
export const windowToggleMaximize = () => (desktop ? invoke<boolean>("window_toggle_maximize").catch(() => false) : Promise.resolve(false));
export const windowIsMaximized = () => (desktop ? invoke<boolean>("window_is_maximized").catch(() => false) : Promise.resolve(false));
export const windowClose = () => (desktop ? invoke<void>("window_close").catch(() => undefined) : Promise.resolve());
export const windowStartDragging = () => (desktop ? invoke<void>("window_start_dragging").catch(() => undefined) : Promise.resolve());

/** Sends a native OS notification via WebView2 / browser Notification API (desktop & web). */
export async function notifyDesktop(title: string, body?: string): Promise<void> {
  if (typeof window === "undefined" || typeof Notification === "undefined") return;
  try {
    let perm = Notification.permission;
    if (perm === "default") perm = await Notification.requestPermission();
    if (perm === "granted") {
      new Notification(title, { body: body || undefined, icon: "/brand/centra-mark.svg" });
    }
  } catch {
    // Notifications blocked or unavailable in this environment.
  }
}

/** Subscribes to module quick-launch events emitted from the native OS system tray. */
export function onTrayNavigate(handler: (path: string) => void): () => void {
  const listen = tauri?.event?.listen;
  if (!desktop || !listen) return () => undefined;
  let unlisten: (() => void) | null = null;
  let cancelled = false;
  void listen<string>("centra:navigate", (e) => {
    if (typeof e.payload === "string" && e.payload.startsWith("/")) handler(e.payload);
  })
    .then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    })
    .catch(() => undefined);
  return () => {
    cancelled = true;
    unlisten?.();
  };
}

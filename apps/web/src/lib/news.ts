// What's new: release notes from changelog.json, the same file and the same "last seen" record
// as the old pages (apps/desktop/ui/news.js), so reading them in one place counts in the other.
import { useQuery } from "@tanstack/react-query";
import { desktop } from "./platform";

export type ChangeKind = "added" | "changed" | "fixed";
export type Release = { version: string; date: string; title?: string; items: { kind: ChangeKind; text: string }[] };

const KINDS: ChangeKind[] = ["added", "changed", "fixed"];
export const KIND_LABEL: Record<ChangeKind, string> = { added: "New", changed: "Improved", fixed: "Fixed" };

/** The version this copy of Centra is (from config.js). */
export const appVersion = () => window.FINANCE_DESK_CONFIG?.version ?? "";

/** -1, 0 or 1, comparing "0.10.2" and "0.9.9" as numbers, part by part. Anything unreadable sorts first. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => (/^\d+(\.\d+)*$/.test(String(v || "")) ? String(v).split(".").map(Number) : null);
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return x ? 1 : y ? -1 : 0;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** A release's items as New, Improved, Fixed; empty groups left out. */
export const groupItems = (r: Release) => KINDS.map((kind) => ({ kind, label: KIND_LABEL[kind], items: r.items.filter((i) => i.kind === kind) })).filter((g) => g.items.length);

const keyFor = (email: string) => `centra.seen:${email.trim().toLowerCase()}`;
export function lastSeen(email: string): string {
  try {
    return localStorage.getItem(keyFor(email)) || localStorage.getItem("centra.seenVersion") || "";
  } catch {
    return "";
  }
}
export function markSeen(email: string, version = appVersion()) {
  try {
    localStorage.setItem(keyFor(email), version);
  } catch {
    /* private window */
  }
}
export function clearSeen() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith("centra.seen:")) localStorage.removeItem(k);
    }
  } catch {
    /* private window */
  }
}

/** The releases this copy has shipped, newest first. changelog.json sits beside the old pages. */
export const useReleases = () =>
  useQuery({
    queryKey: ["changelog"],
    queryFn: async () => {
      const url = desktop ? new URL("../changelog.json", location.href).toString() : "/changelog.json";
      const list = (await fetch(url, { cache: "no-store" }).then((r) => r.json()).catch(() => [])) as Release[];
      const now = appVersion();
      return list.filter((r) => compareVersions(r.version, now) <= 0).sort((a, b) => compareVersions(b.version, a.version));
    },
    staleTime: 60 * 60_000,
  });

export const longDate = (iso: string) => {
  const [y, m, d] = String(iso || "").split("-").map(Number);
  if (!y) return iso || "";
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, (m || 1) - 1, d || 1)));
};

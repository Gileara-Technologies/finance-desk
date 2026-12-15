import type { Me } from "@finance-desk/contracts";
import { useEffect, useState } from "react";
import { serverUrl } from "@/lib/api";
import { cn } from "@/lib/cn";

type UnitLike = Pick<Me["units"][number], "id" | "name" | "kind">;

// Session cache: unitId -> resolved object/direct URL, or null when no logo/icon exists.
const iconCache = new Map<string, string | null>();
const inflight = new Map<string, Promise<string | null>>();

function initials(name: string): string {
  const words = name
    .replace(/[^A-Za-z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) return `${words[0]![0]}${words[1]![0]}`.toUpperCase();
  return (words[0] || name || "?").slice(0, 2).toUpperCase();
}

async function resolveUnitIcon(unitId: string): Promise<string | null> {
  if (iconCache.has(unitId)) return iconCache.get(unitId) ?? null;
  const existing = inflight.get(unitId);
  if (existing) return existing;

  const job = (async () => {
    for (const kind of ["icon", "logo"] as const) {
      const path = `/api/units/${encodeURIComponent(unitId)}/assets/${kind}`;
      const { direct, fetchBlob } = serverUrl(path);
      if (direct) {
        try {
          const res = await fetch(direct, { credentials: "same-origin" });
          if (res.ok && res.headers.get("content-type")?.startsWith("image/")) {
            iconCache.set(unitId, direct);
            return direct;
          }
        } catch {
          // try next
        }
      } else {
        try {
          const url = await fetchBlob();
          iconCache.set(unitId, url);
          return url;
        } catch {
          // try next
        }
      }
    }
    iconCache.set(unitId, null);
    return null;
  })();

  inflight.set(unitId, job);
  const result = await job;
  inflight.delete(unitId);
  return result;
}

/**
 * Displays a company or unit's uploaded icon/logo (fetched with auth on desktop),
 * falling back cleanly to a crisp colour-coded monogram badge.
 */
export function UnitAvatar({
  unit,
  size = "md",
  className,
}: {
  unit: UnitLike;
  size?: "xs" | "sm" | "md";
  className?: string;
}) {
  const [src, setSrc] = useState<string | null>(() => (iconCache.has(unit.id) ? (iconCache.get(unit.id) ?? null) : null));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (iconCache.has(unit.id)) {
      setSrc(iconCache.get(unit.id) ?? null);
      return;
    }
    let alive = true;
    void resolveUnitIcon(unit.id).then((url) => {
      if (alive) setSrc(url);
    });
    return () => {
      alive = false;
    };
  }, [unit.id]);

  const dims =
    size === "xs"
      ? "h-4 w-4 rounded text-[11px]"
      : size === "sm"
        ? "h-5 w-5 rounded-[5px] text-[11px]"
        : "h-7 w-7 rounded-md text-[11px]";

  if (src && !failed) {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center justify-center overflow-hidden bg-white/95 p-0.5 ring-1 ring-black/10 dark:ring-white/15",
          dims,
          className,
        )}
      >
        <img
          src={src}
          alt=""
          className="h-full w-full object-contain"
          onError={() => {
            setFailed(true);
            iconCache.set(unit.id, null);
          }}
        />
      </span>
    );
  }

  const tone =
    unit.kind === "holding"
      ? "bg-[#d4af37]/20 text-[#b08a18] ring-1 ring-[#d4af37]/40 dark:text-[#f3d46b]"
      : unit.kind === "subsidiary"
        ? "bg-primary/15 text-primary ring-1 ring-primary/25 dark:bg-primary/25 dark:text-white"
        : "bg-surface-2 text-muted ring-1 ring-border";

  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex shrink-0 select-none items-center justify-center font-semibold tracking-tight", dims, tone, className)}
    >
      {initials(unit.name)}
    </span>
  );
}

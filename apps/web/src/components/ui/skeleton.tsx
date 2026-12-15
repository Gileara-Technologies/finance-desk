import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

/** Subtle animated shimmer placeholder for loading states (eliminates bare "Loading…" text). */
export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div aria-hidden="true" className={cn("animate-pulse rounded-md bg-surface-2", className)} {...props} />;
}

/** Placeholder matching a 4-column StatStrip while KPIs stream in. */
export function StatStripSkeleton({ cols = 4 }: { cols?: number }) {
  return (
    <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4" role="status" aria-label="Loading summary">
      {Array.from({ length: cols }).map((_, i) => (
        <div key={i} className="rounded-lg border border-border bg-surface px-3 py-2.5">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="mt-2 h-5 w-28" />
          <Skeleton className="mt-1.5 h-3 w-32" />
        </div>
      ))}
    </div>
  );
}

/** Placeholder matching a dense data table while rows stream in. */
export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface" role="status" aria-label="Loading records">
      <div className="flex items-center gap-4 border-b border-border px-4 py-2.5">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-3 w-20" />
        <Skeleton className="h-3 w-28" />
        <Skeleton className="ml-auto h-3 w-16" />
      </div>
      <div className="divide-y divide-border">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center gap-4 px-4 py-3">
            <Skeleton className="h-3.5 w-36" />
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-3.5 flex-1 max-w-xs" />
            <Skeleton className="ml-auto h-3.5 w-20" />
          </div>
        ))}
      </div>
    </div>
  );
}

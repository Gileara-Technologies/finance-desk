import * as Popover from "@radix-ui/react-popover";
import { desktop, notifyDesktop, pageLink } from "@/lib/platform";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Bell } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";

/** The notices bell: unread count, the latest notices, and mark-all-read. */
export function NotificationsBell({ variant = "default" }: { variant?: "default" | "chrome" }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: ["notifications"], queryFn: () => api("GET /api/notifications"), refetchInterval: 60_000 });
  const markAll = useMutation({
    mutationFn: () => api("POST /api/notifications/read", { body: {} }),
    onSuccess: (next) => qc.setQueryData(["notifications"], next),
  });
  const unread = data?.unread ?? 0;
  const seenIdsRef = useRef<Set<string> | null>(null);

  // Fire native OS notifications when brand-new unread notices arrive (desktop app or background tab).
  useEffect(() => {
    if (!data?.notifications) return;
    const list = data.notifications;
    if (seenIdsRef.current === null) {
      seenIdsRef.current = new Set(list.map((n) => n.id));
      return;
    }
    const fresh = list.filter((n) => !n.read && !seenIdsRef.current!.has(n.id));
    for (const n of list) seenIdsRef.current.add(n.id);
    if (!fresh.length || (!desktop && !document.hidden)) return;
    if (fresh.length === 1) {
      const n = fresh[0]!;
      void notifyDesktop(n.title, n.body || undefined);
    } else {
      void notifyDesktop(`Centra · ${fresh.length} new notices`, fresh[0]?.title);
    }
  }, [data]);
  const triggerClass =
    variant === "chrome"
      ? "relative inline-flex h-7 w-7 items-center justify-center rounded-md text-side-text hover:bg-white/10 hover:text-white transition-colors"
      : "relative inline-flex h-9 w-9 items-center justify-center rounded-md hover:bg-surface-2";
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger aria-label={unread ? `${unread} unread notices` : "Notices"} title="Notices" className={triggerClass}>
        <Bell className={variant === "chrome" ? "h-4 w-4" : "h-5 w-5"} />
        {unread > 0 && (
          <span
            className={cn(
              "absolute min-w-4 rounded-full bg-[#b42318] px-1 text-[11px] font-semibold leading-4 text-white",
              variant === "chrome" ? "-right-0.5 -top-0.5" : "right-1 top-1",
            )}
          >
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} collisionPadding={8} className="z-50 flex max-h-[70vh] w-96 max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-lg">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <p className="font-semibold">Notices</p>
            {unread > 0 && (
              <button className="text-sm text-accent hover:underline" onClick={() => markAll.mutate()} disabled={markAll.isPending}>
                Mark all read
              </button>
            )}
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {(data?.notifications ?? []).slice(0, 20).map((n) => (
              <li key={n.id}>
                <a href={n.link ? pageLink(n.link) : "#"} className={cn("block border-b border-border px-4 py-3 hover:bg-surface-2", !n.read && "bg-surface-2")}>
                  <p className={cn("text-sm", !n.read && "font-semibold")}>{n.title}</p>
                  {n.body && <p className="mt-0.5 text-xs text-muted">{n.body}</p>}
                </a>
              </li>
            ))}
            {!data?.notifications.length && (
              <li className="px-4 py-6 text-center">
                <p className="text-sm text-muted">No notices yet.</p>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    void navigate({ to: "/profile" });
                  }}
                  className="mt-2 inline-flex items-center rounded-sm text-xs font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
                >
                  Configure email digests
                </button>
              </li>
            )}
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

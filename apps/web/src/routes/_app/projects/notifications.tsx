import type { Notification } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Bell, Check, CheckCheck, ExternalLink, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Toolbar } from "@/components/ui/toolbar";
import { api } from "@/lib/api";
import { errMessage } from "@/lib/projects";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/projects/notifications")({
  component: ProjectsNotificationsPage,
});

type NoticeTab = "unread" | "all";

function isProjectsNotice(n: Notification): boolean {
  if (n.kind === "projects") return true;
  const link = (n.link || "").toLowerCase();
  return link.includes("/projects/") || link.endsWith("/projects");
}

function taskIdFor(n: Notification): string | null {
  const match = (n.link || "").match(/\/projects\/tasks\/([^/?#]+)/i);
  if (match?.[1]) {
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return match[1];
    }
  }
  if (n.kind === "projects" && n.recordId) return n.recordId;
  return null;
}

function fallbackRouteFor(n: Notification): string {
  const raw = (n.link || "").trim();
  if (raw.startsWith("/next/projects")) return raw.slice("/next".length);
  if (raw.startsWith("/projects")) return raw;
  return "/projects";
}

function formatDateTime(iso: string) {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function ProjectsNotificationsPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<NoticeTab>("unread");
  const [search, setSearch] = useState("");
  const [markingId, setMarkingId] = useState<string | null>(null);

  const noticesQuery = useQuery({
    queryKey: ["notifications"],
    queryFn: () => api("GET /api/notifications"),
    refetchInterval: 60_000,
  });

  const projectNotices = useMemo(
    () => (noticesQuery.data?.notifications ?? []).filter(isProjectsNotice),
    [noticesQuery.data?.notifications],
  );

  const unreadNotices = useMemo(
    () => projectNotices.filter((n) => !n.read),
    [projectNotices],
  );

  const filtered = useMemo(() => {
    const base = tab === "unread" ? unreadNotices : projectNotices;
    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (n) =>
        n.title.toLowerCase().includes(q) ||
        (n.body || "").toLowerCase().includes(q),
    );
  }, [tab, unreadNotices, projectNotices, search]);

  const markReadMut = useMutation({
    mutationFn: (ids: string[]) => {
      if (ids.length === 1) setMarkingId(ids[0]!);
      return api("POST /api/notifications/read", { body: { ids: ids.slice(0, 100) } });
    },
    onSuccess: (next) => {
      qc.setQueryData(["notifications"], next);
    },
    onError: (err) => toast(errMessage(err), "warn"),
    onSettled: () => setMarkingId(null),
  });

  function markAllProjectsRead() {
    const ids = unreadNotices.map((n) => n.id);
    if (!ids.length) return;
    markReadMut.mutate(ids, {
      onSuccess: () => toast("Marked all Projects notifications as read."),
    });
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-7 md:px-8">
      {/* Zone 1: Heading with single primary CTA */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-[-0.02em] text-text">Notifications</h1>
          <p className="mt-1 max-w-[70ch] text-sm text-muted">
            Task assignments, comments, and workflow updates across Centra Projects.
          </p>
        </div>
        {unreadNotices.length > 0 && (
          <div className="cx-actions flex items-center gap-2">
            <Button onClick={markAllProjectsRead} disabled={markReadMut.isPending}>
              <CheckCheck className="h-4 w-4" aria-hidden />
              Mark all read
            </Button>
          </div>
        )}
      </header>

      {/* Zone 2: SectionTabs */}
      <div className="mt-6">
        <SectionTabs<NoticeTab>
          label="Notification views"
          value={tab}
          onChange={setTab}
          items={[
            {
              id: "unread",
              label: (
                <>
                  <span>Unread</span>
                  {unreadNotices.length > 0 && <Badge tone="danger">{unreadNotices.length}</Badge>}
                </>
              ),
            },
            {
              id: "all",
              label: (
                <>
                  <span>All</span>
                  <Badge tone="neutral">{projectNotices.length}</Badge>
                </>
              ),
            },
          ]}
        />
      </div>

      {/* Zones 3 & 4: Toolbar */}
      <Toolbar
        actions={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void qc.invalidateQueries({ queryKey: ["notifications"] })}
          >
            <RefreshCw className="h-4 w-4" aria-hidden /> Refresh
          </Button>
        }
      >
        <Field label="Search" htmlFor="pm-notif-search" className="cx-wide min-w-[200px] flex-1">
          <Input
            id="pm-notif-search"
            type="search"
            placeholder="Filter notifications by title or details…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </Field>
      </Toolbar>

      {noticesQuery.error && (
        <p role="alert" className="mt-4 rounded-md border border-danger/40 bg-danger-bg px-4 py-3 text-sm text-danger">
          {errMessage(noticesQuery.error)}
        </p>
      )}

      {/* Zone 5: Records */}
      <Card className="mt-4 overflow-hidden">
        {noticesQuery.isLoading ? (
          <div className="px-4 py-10 text-center text-sm text-muted">Loading notifications…</div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
            <Bell className="h-8 w-8 text-muted/60" aria-hidden />
            <p className="text-sm font-medium text-text">
              {tab === "unread" ? "You're all caught up" : "No Projects notifications yet"}
            </p>
            <p className="text-xs text-muted">
              {search
                ? "Try clearing your search filter."
                : "Task assignments and updates will appear here as work moves."}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {filtered.map((n) => {
              const taskId = taskIdFor(n);
              const isMarking = markReadMut.isPending && markingId === n.id;
              return (
                <li
                  key={n.id}
                  className={`flex flex-wrap items-start justify-between gap-4 px-4 py-3.5 transition-colors hover:bg-surface-2/60 ${
                    !n.read ? "bg-surface-2/40" : ""
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      {!n.read && (
                        <span
                          className="h-2 w-2 shrink-0 rounded-full bg-accent"
                          aria-label="Unread"
                        />
                      )}
                      {taskId ? (
                        <Link
                          to="/projects/tasks/$id"
                          params={{ id: taskId }}
                          onClick={() => {
                            if (!n.read) markReadMut.mutate([n.id]);
                          }}
                          className={`text-sm hover:text-accent hover:underline ${
                            !n.read ? "font-semibold text-text" : "font-medium text-text"
                          }`}
                        >
                          {n.title}
                        </Link>
                      ) : (
                        <Link
                          to={fallbackRouteFor(n) as never}
                          onClick={() => {
                            if (!n.read) markReadMut.mutate([n.id]);
                          }}
                          className={`text-sm hover:text-accent hover:underline ${
                            !n.read ? "font-semibold text-text" : "font-medium text-text"
                          }`}
                        >
                          {n.title}
                        </Link>
                      )}
                    </div>
                    {n.body && <p className="mt-1 text-xs text-muted">{n.body}</p>}
                    <p className="mt-1.5 text-[11px] text-muted">{formatDateTime(n.createdAt)}</p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {!n.read && (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={isMarking}
                        onClick={() => markReadMut.mutate([n.id])}
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden />
                        {isMarking ? "Marking…" : "Mark read"}
                      </Button>
                    )}
                    {taskId ? (
                      <Link
                        to="/projects/tasks/$id"
                        params={{ id: taskId }}
                        onClick={() => {
                          if (!n.read) markReadMut.mutate([n.id]);
                        }}
                        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-sm font-medium text-text transition-colors hover:bg-surface-2"
                      >
                        Open task
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                      </Link>
                    ) : (
                      <Link
                        to={fallbackRouteFor(n) as never}
                        onClick={() => {
                          if (!n.read) markReadMut.mutate([n.id]);
                        }}
                        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-sm font-medium text-text transition-colors hover:bg-surface-2"
                      >
                        Open
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                      </Link>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}

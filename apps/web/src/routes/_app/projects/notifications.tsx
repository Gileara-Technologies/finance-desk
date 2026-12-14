import type { Notification } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Bell, Check, CheckCheck, ExternalLink, RefreshCw, Search } from "lucide-react";
import { useMemo, useState } from "react";
import {
  EmptyState,
  FilterBar,
  FlatSection,
  MetricTile,
  PageBody,
  PageHeader,
  PageShell,
  StatStrip,
} from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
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

  const readCount = projectNotices.length - unreadNotices.length;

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
    <PageShell>
      <PageHeader
        icon={<Bell />}
        title="Notifications"
        subtitle="Task assignments, comments, and workflow updates across Centra Projects."
        badge={unreadNotices.length > 0 ? <Badge tone="danger">{unreadNotices.length} unread</Badge> : undefined}
        actions={
          unreadNotices.length > 0 ? (
            <Button size="sm" onClick={markAllProjectsRead} disabled={markReadMut.isPending}>
              <CheckCheck className="h-4 w-4" aria-hidden />
              Mark all read
            </Button>
          ) : undefined
        }
        tabs={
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
        }
      />

      <PageBody flush>
        <StatStrip cols={3}>
          <MetricTile
            label="Unread"
            value={unreadNotices.length}
            tone={unreadNotices.length > 0 ? "danger" : "ok"}
            hint={unreadNotices.length > 0 ? "Needs your attention" : "All caught up"}
          />
          <MetricTile label="Total updates" value={projectNotices.length} tone="accent" hint="Projects activity feed" />
          <MetricTile label="Read" value={readCount} hint="Previously viewed" />
        </StatStrip>

        <FilterBar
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
          <div className="cx-wide relative min-w-[220px] flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <Input
              id="pm-notif-search"
              type="search"
              aria-label="Search notifications"
              placeholder="Filter notifications by title or details…"
              className="pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </FilterBar>

        {noticesQuery.error && (
          <p role="alert" className="rounded-md border border-danger/40 bg-danger-bg px-4 py-3 text-sm text-danger">
            {errMessage(noticesQuery.error)}
          </p>
        )}

        {noticesQuery.isLoading ? (
          <EmptyState
            icon={<Bell className="h-5 w-5" />}
            title="Loading notifications…"
            description="Checking for task assignments, comments, and workflow updates."
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Bell className="h-5 w-5" />}
            title={tab === "unread" ? "You're all caught up" : "No Projects notifications yet"}
            description={
              search
                ? "Try clearing your search filter."
                : "Task assignments and updates will appear here as work moves."
            }
          />
        ) : (
          <FlatSection
            title={tab === "unread" ? "Unread updates" : "All Projects notifications"}
            icon={<Bell />}
            badge={<Badge tone="neutral">{filtered.length}</Badge>}
          >
            <ul className="divide-y divide-border">
              {filtered.map((n) => {
                const taskId = taskIdFor(n);
                const isMarking = markReadMut.isPending && markingId === n.id;
                return (
                  <li
                    key={n.id}
                    className={`flex flex-wrap items-start justify-between gap-4 py-3.5 transition-colors hover:bg-surface-2/60 ${
                      !n.read ? "bg-surface-2/30 px-3 -mx-3 rounded-md" : ""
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
                      <p className="mt-1.5 text-[11px] tabular-nums text-muted">{formatDateTime(n.createdAt)}</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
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
                          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-text transition-colors hover:bg-surface-2"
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
                          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-text transition-colors hover:bg-surface-2"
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
          </FlatSection>
        )}
      </PageBody>
    </PageShell>
  );
}

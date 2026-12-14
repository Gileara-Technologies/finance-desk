import {
  PM_FEEDBACK_CATEGORY_LABEL,
  PM_FEEDBACK_STATUS_LABEL,
  type PmFeedback,
  type PmFeedbackCategory,
  type PmFeedbackStatus,
} from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, MessageSquarePlus, RefreshCw, Search } from "lucide-react";
import { useCallback, useMemo, useState, type FormEvent } from "react";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import {
  EmptyState,
  FilterBar,
  FlatSection,
  InspectorRail,
  InspectorSection,
  MetricTile,
  PageBody,
  PageHeader,
  PageShell,
  SplitCanvas,
  StatStrip,
} from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { api } from "@/lib/api";
import { errMessage } from "@/lib/projects";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/projects/feedback")({
  component: ProjectsFeedbackPage,
});

type FeedbackTab = "submit" | "inbox";

const CATEGORIES: PmFeedbackCategory[] = ["feature", "bug", "ux", "other"];
const STATUSES: PmFeedbackStatus[] = ["open", "triaged", "resolved", "closed"];

function statusTone(status: PmFeedbackStatus): "neutral" | "ok" | "warn" | "danger" {
  switch (status) {
    case "resolved":
      return "ok";
    case "triaged":
      return "warn";
    case "open":
      return "danger";
    default:
      return "neutral";
  }
}

function categoryTone(category: PmFeedbackCategory): "neutral" | "ok" | "warn" | "danger" {
  switch (category) {
    case "bug":
      return "danger";
    case "ux":
      return "warn";
    default:
      return "neutral";
  }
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

function ProjectsFeedbackPage() {
  const qc = useQueryClient();
  const unit = useCurrentUnit();
  const entityId = unit?.id || undefined;

  const [tab, setTab] = useState<FeedbackTab>("submit");

  // Submit form state
  const [category, setCategory] = useState<PmFeedbackCategory>("feature");
  const [title, setTitle] = useState("");
  const [pagePath, setPagePath] = useState("");
  const [description, setDescription] = useState("");
  const [submitNotice, setSubmitNotice] = useState("");

  // Inbox filter state
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");

  // Review / detail dialog state
  const [activeItem, setActiveItem] = useState<PmFeedback | null>(null);
  const [editStatus, setEditStatus] = useState<PmFeedbackStatus>("open");
  const [editNote, setEditNote] = useState("");

  const feedbackQuery = useQuery({
    queryKey: ["projects", "feedback", entityId ?? ""],
    queryFn: () => api("GET /api/projects/feedback", { query: entityId ? { entityId } : undefined }),
  });

  const items = feedbackQuery.data?.items ?? [];
  const canManage = feedbackQuery.data?.canManage ?? false;

  const stats = useMemo(() => {
    let open = 0;
    let resolved = 0;
    let bugs = 0;
    for (const i of items) {
      if (i.status === "open" || i.status === "triaged") open++;
      if (i.status === "resolved") resolved++;
      if (i.category === "bug") bugs++;
    }
    return { total: items.length, open, resolved, bugs };
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter && item.status !== statusFilter) return false;
      if (categoryFilter && item.category !== categoryFilter) return false;
      if (!q) return true;
      const hay = [
        item.title,
        item.description,
        item.pagePath,
        item.submittedByName ?? "",
        item.submittedBy,
        item.resolutionNote ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [items, search, statusFilter, categoryFilter]);

  const submitMut = useMutation({
    mutationFn: () =>
      api("POST /api/projects/feedback", {
        body: {
          entityId,
          category,
          title: title.trim(),
          description: description.trim(),
          pagePath: pagePath.trim(),
        },
      }),
    onSuccess: () => {
      setTitle("");
      setPagePath("");
      setDescription("");
      setSubmitNotice("Thanks. Your feedback has been sent to the Centra Projects team.");
      toast("Feedback submitted.");
      void qc.invalidateQueries({ queryKey: ["projects", "feedback"] });
    },
    onError: (err) => toast(errMessage(err), "warn"),
  });

  const updateMut = useMutation({
    mutationFn: ({ id, status, resolutionNote }: { id: string; status: PmFeedbackStatus; resolutionNote: string }) =>
      api("PATCH /api/projects/feedback/:id", {
        params: { id },
        body: { status, resolutionNote: resolutionNote.trim() || null },
      }),
    onSuccess: (updated) => {
      toast(`Marked "${updated.title}" as ${PM_FEEDBACK_STATUS_LABEL[updated.status]}.`);
      setActiveItem(null);
      void qc.invalidateQueries({ queryKey: ["projects", "feedback"] });
    },
    onError: (err) => toast(errMessage(err), "warn"),
  });

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSubmitNotice("");
    submitMut.mutate();
  }

  const openReview = useCallback((item: PmFeedback) => {
    setActiveItem(item);
    setEditStatus(item.status);
    setEditNote(item.resolutionNote ?? "");
  }, []);

  function handleUpdate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!activeItem) return;
    updateMut.mutate({ id: activeItem.id, status: editStatus, resolutionNote: editNote });
  }

  const columns = useMemo<DataGridColumn<PmFeedback>[]>(
    () => [
      {
        key: "feedback",
        header: "Feedback",
        sortable: true,
        sortValue: (i) => i.title.toLowerCase(),
        minWidth: 260,
        render: (item) => (
          <div className="max-w-md">
            <div className="font-medium text-text">{item.title}</div>
            <p className="mt-0.5 line-clamp-2 text-xs text-muted">{item.description}</p>
            {item.pagePath && <p className="mt-1 font-mono text-[11px] text-muted">{item.pagePath}</p>}
            {item.resolutionNote && <p className="mt-1 text-xs text-accent">Note: {item.resolutionNote}</p>}
          </div>
        ),
      },
      {
        key: "category",
        header: "Category",
        sortable: true,
        sortValue: (i) => i.category,
        width: 120,
        render: (item) => (
          <Badge tone={categoryTone(item.category)}>{PM_FEEDBACK_CATEGORY_LABEL[item.category]}</Badge>
        ),
      },
      {
        key: "submittedBy",
        header: "Submitted by",
        sortable: true,
        sortValue: (i) => (i.submittedByName || i.submittedBy).toLowerCase(),
        width: 185,
        render: (item) => (
          <div className="whitespace-nowrap">
            <div className="text-text">{item.submittedByName || item.submittedBy}</div>
            <div className="text-xs tabular-nums text-muted">{formatDateTime(item.createdAt)}</div>
          </div>
        ),
      },
      {
        key: "status",
        header: "Status",
        sortable: true,
        sortValue: (i) => i.status,
        width: 115,
        render: (item) => <Badge tone={statusTone(item.status)}>{PM_FEEDBACK_STATUS_LABEL[item.status]}</Badge>,
      },
      {
        key: "action",
        header: "Action",
        align: "right",
        width: 100,
        hideable: false,
        render: (item) => (
          <div onClick={(e) => e.stopPropagation()}>
            <Button variant="secondary" size="sm" onClick={() => openReview(item)}>
              {canManage ? "Review" : "View"}
            </Button>
          </div>
        ),
      },
    ],
    [canManage, openReview],
  );

  return (
    <PageShell>
      <PageHeader
        icon={<MessageSquarePlus />}
        title="Feedback"
        subtitle={`Tell the product team what is useful, broken, or missing from your Centra Projects workflow${unit?.name ? ` in ${unit.name}` : ""}.`}
        badge={stats.open > 0 ? <Badge tone="neutral">{stats.open} open</Badge> : undefined}
        tabs={
          <SectionTabs<FeedbackTab>
            label="Feedback sections"
            value={tab}
            onChange={setTab}
            items={[
              { id: "submit", label: "Submit Feedback" },
              {
                id: "inbox",
                label: (
                  <>
                    <span>Feedback Inbox</span>
                    {stats.open > 0 && <Badge tone="neutral">{stats.open}</Badge>}
                  </>
                ),
              },
            ]}
          />
        }
      />

      <PageBody flush>
        <StatStrip cols={4}>
          <MetricTile
            label="Total submissions"
            value={stats.total}
            tone="accent"
            hint={canManage ? "All company feedback" : "Your submissions"}
          />
          <MetricTile
            label="Open & triaged"
            value={stats.open}
            tone={stats.open > 0 ? "warn" : "default"}
            hint="Awaiting resolution"
          />
          <MetricTile label="Resolved" value={stats.resolved} tone="ok" hint="Completed & addressed" />
          <MetricTile
            label="Bug reports"
            value={stats.bugs}
            tone={stats.bugs > 0 ? "danger" : "default"}
            hint="Reported issues"
          />
        </StatStrip>

        {/* Submit Form */}
        {tab === "submit" && (
          <SplitCanvas
            rail={
              <InspectorRail>
                <InspectorSection title="What helps most">
                  <ul className="grid gap-2.5 text-xs leading-5 text-muted">
                    <li>Include the page or route where you noticed the issue or friction.</li>
                    <li>Describe what you expected to happen versus what actually happened.</li>
                    <li>For feature ideas, mention the team workflow or problem it solves.</li>
                  </ul>
                </InspectorSection>
                <InspectorSection title="Submission details">
                  <p className="text-xs leading-5 text-muted">
                    Your name, staff account{unit?.name ? `, and current unit (${unit.name})` : ""} are attached
                    automatically when you submit.
                  </p>
                </InspectorSection>
              </InspectorRail>
            }
          >
            <FlatSection title="Share product feedback" icon={<MessageSquarePlus />} padded>
              <form className="grid max-w-2xl gap-4" onSubmit={handleSubmit}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Category" htmlFor="fb-category">
                    <Select
                      id="fb-category"
                      value={category}
                      onChange={(e) => setCategory(e.target.value as PmFeedbackCategory)}
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {PM_FEEDBACK_CATEGORY_LABEL[c]}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Page or area (optional)" htmlFor="fb-page">
                    <Input
                      id="fb-page"
                      maxLength={200}
                      placeholder="e.g. /projects/board or Task detail"
                      value={pagePath}
                      onChange={(e) => setPagePath(e.target.value)}
                    />
                  </Field>
                </div>

                <Field label="Summary title" htmlFor="fb-title">
                  <Input
                    id="fb-title"
                    required
                    minLength={3}
                    maxLength={160}
                    placeholder="Short headline for the bug or suggestion"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </Field>

                <Field label="What should we know?" htmlFor="fb-description">
                  <Textarea
                    id="fb-description"
                    required
                    minLength={10}
                    maxLength={4000}
                    rows={6}
                    placeholder="Describe what you were trying to do, what happened, and what would make it better."
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                  <p className="mt-1 text-xs tabular-nums text-muted">{description.length}/4000 characters</p>
                </Field>

                {submitNotice && (
                  <p
                    role="status"
                    className="flex items-center gap-2 rounded-md border border-success/40 bg-success/10 px-3 py-2 text-sm text-success"
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                    {submitNotice}
                  </p>
                )}

                {submitMut.error && (
                  <p role="alert" className="rounded-md border border-danger/40 bg-danger-bg px-3 py-2 text-sm text-danger">
                    {errMessage(submitMut.error)}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                  <span className="text-xs text-muted">
                    Your name and staff account are attached automatically.
                  </span>
                  <Button type="submit" disabled={submitMut.isPending}>
                    <MessageSquarePlus className="h-4 w-4" aria-hidden />
                    {submitMut.isPending ? "Sending…" : "Send feedback"}
                  </Button>
                </div>
              </form>
            </FlatSection>
          </SplitCanvas>
        )}

        {/* Feedback Inbox */}
        {tab === "inbox" && (
          <>
            <FilterBar
              actions={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void qc.invalidateQueries({ queryKey: ["projects", "feedback"] })}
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
                  id="fb-search"
                  type="search"
                  aria-label="Search feedback"
                  placeholder="Title, description, page, submitter…"
                  className="pl-9"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <Field label="Status" htmlFor="fb-status" className="min-w-[140px]">
                <Select id="fb-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                  <option value="">All statuses</option>
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {PM_FEEDBACK_STATUS_LABEL[s]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Category" htmlFor="fb-cat-filter" className="min-w-[150px]">
                <Select id="fb-cat-filter" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                  <option value="">All categories</option>
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {PM_FEEDBACK_CATEGORY_LABEL[c]}
                    </option>
                  ))}
                </Select>
              </Field>
            </FilterBar>

            {feedbackQuery.error && (
              <p role="alert" className="rounded-md border border-danger/40 bg-danger-bg px-4 py-3 text-sm text-danger">
                {errMessage(feedbackQuery.error)}
              </p>
            )}

            {feedbackQuery.isLoading ? (
              <EmptyState
                icon={<MessageSquarePlus className="h-5 w-5" />}
                title="Loading feedback…"
                description="Fetching submitted product feedback and review statuses."
              />
            ) : filteredItems.length === 0 ? (
              <EmptyState
                icon={<MessageSquarePlus className="h-5 w-5" />}
                title={
                  search || statusFilter || categoryFilter
                    ? "No feedback matches the current filters"
                    : "No feedback submitted yet"
                }
                description={
                  search || statusFilter || categoryFilter
                    ? "Try adjusting or clearing your filter criteria."
                    : "Share a bug report or feature idea from the Submit Feedback tab."
                }
                action={
                  !(search || statusFilter || categoryFilter) ? (
                    <Button size="sm" onClick={() => setTab("submit")}>
                      <MessageSquarePlus className="h-4 w-4" aria-hidden /> Submit feedback
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <DataGrid
                flush
                id="projects-feedback"
                columns={columns}
                rows={filteredItems}
                rowKey={(i) => i.id}
                onRowOpen={openReview}
                toolbarLeft={
                  <span className="text-xs font-medium text-muted">
                    {canManage
                      ? `All company feedback (${filteredItems.length})`
                      : `Your submissions (${filteredItems.length})`}
                  </span>
                }
              />
            )}
          </>
        )}
      </PageBody>

      <Dialog
        open={Boolean(activeItem)}
        size="md"
        onOpenChange={(open) => {
          if (!open) setActiveItem(null);
        }}
        title={activeItem?.title ?? "Feedback details"}
        description={
          activeItem
            ? `${PM_FEEDBACK_CATEGORY_LABEL[activeItem.category]} · Submitted by ${activeItem.submittedByName || activeItem.submittedBy} on ${formatDateTime(activeItem.createdAt)}`
            : undefined
        }
        footer={
          canManage ? (
            <>
              <Button type="button" variant="secondary" onClick={() => setActiveItem(null)}>
                Cancel
              </Button>
              <Button type="submit" form="feedback-review-form" disabled={updateMut.isPending}>
                {updateMut.isPending ? "Saving…" : "Save review"}
              </Button>
            </>
          ) : (
            <>
              <span />
              <Button type="button" variant="secondary" onClick={() => setActiveItem(null)}>
                Close
              </Button>
            </>
          )
        }
      >
        {activeItem && (
          <div className="grid gap-4">
            {activeItem.pagePath && (
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-muted">Page / Area</p>
                <p className="mt-1 font-mono text-xs text-text">{activeItem.pagePath}</p>
              </div>
            )}
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted">Description</p>
              <p className="mt-1 whitespace-pre-wrap rounded-md border border-border bg-surface-2 px-3 py-2.5 text-sm text-text">
                {activeItem.description}
              </p>
            </div>

            {canManage ? (
              <form id="feedback-review-form" className="grid gap-4 border-t border-border pt-4" onSubmit={handleUpdate}>
                <Field label="Review status" htmlFor="fb-edit-status">
                  <Select
                    id="fb-edit-status"
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as PmFeedbackStatus)}
                  >
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {PM_FEEDBACK_STATUS_LABEL[s]}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Resolution note (optional)" htmlFor="fb-edit-note">
                  <Textarea
                    id="fb-edit-note"
                    rows={3}
                    maxLength={2000}
                    placeholder="Record triage notes, fix details, or follow-up…"
                    value={editNote}
                    onChange={(e) => setEditNote(e.target.value)}
                  />
                </Field>
                {updateMut.error && (
                  <p role="alert" className="text-sm text-danger">
                    {errMessage(updateMut.error)}
                  </p>
                )}
              </form>
            ) : (
              <div className="grid gap-2 border-t border-border pt-4">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium uppercase tracking-wide text-muted">Status</span>
                  <Badge tone={statusTone(activeItem.status)}>
                    {PM_FEEDBACK_STATUS_LABEL[activeItem.status]}
                  </Badge>
                </div>
                {activeItem.resolutionNote && (
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-muted">Resolution note</p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-text">{activeItem.resolutionNote}</p>
                  </div>
                )}
                {activeItem.resolvedByName && (
                  <p className="text-xs text-muted">Reviewed by {activeItem.resolvedByName}</p>
                )}
              </div>
            )}
          </div>
        )}
      </Dialog>
    </PageShell>
  );
}

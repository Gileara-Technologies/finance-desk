import {
  PM_FEEDBACK_CATEGORY_LABEL,
  PM_FEEDBACK_STATUS_LABEL,
  type PmFeedback,
  type PmFeedbackCategory,
  type PmFeedbackStatus,
} from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, MessageSquarePlus, RefreshCw } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Toolbar } from "@/components/ui/toolbar";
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

  const openCount = useMemo(
    () => items.filter((i) => i.status === "open" || i.status === "triaged").length,
    [items],
  );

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

  function openReview(item: PmFeedback) {
    setActiveItem(item);
    setEditStatus(item.status);
    setEditNote(item.resolutionNote ?? "");
  }

  function handleUpdate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!activeItem) return;
    updateMut.mutate({ id: activeItem.id, status: editStatus, resolutionNote: editNote });
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-7 md:px-8">
      {/* Zone 1: Heading */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-[-0.02em] text-text">Feedback</h1>
          <p className="mt-1 max-w-[70ch] text-sm text-muted">
            Tell the product team what is useful, broken, or missing from your Centra Projects workflow
            {unit?.name ? ` in ${unit.name}` : ""}.
          </p>
        </div>
      </header>

      {/* Zone 2: SectionTabs */}
      <div className="mt-6">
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
                  {openCount > 0 && <Badge tone="neutral">{openCount}</Badge>}
                </>
              ),
            },
          ]}
        />
      </div>

      {/* Zone 3, 4 & 5: Submit Form */}
      {tab === "submit" && (
        <div className="mt-6 max-w-2xl">
          <Card>
            <CardHeader>
              <CardTitle>Share product feedback</CardTitle>
            </CardHeader>
            <CardBody>
              <form className="grid gap-4" onSubmit={handleSubmit}>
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
                  <p className="mt-1 text-xs text-muted">{description.length}/4000 characters</p>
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
            </CardBody>
          </Card>
        </div>
      )}

      {/* Zone 3, 4 & 5: Feedback Inbox */}
      {tab === "inbox" && (
        <>
          <Toolbar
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
            <Field label="Search" htmlFor="fb-search" className="cx-wide min-w-[200px] flex-1">
              <Input
                id="fb-search"
                type="search"
                placeholder="Title, description, page, submitter…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </Field>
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
          </Toolbar>

          {feedbackQuery.error && (
            <p role="alert" className="mt-4 rounded-md border border-danger/40 bg-danger-bg px-4 py-3 text-sm text-danger">
              {errMessage(feedbackQuery.error)}
            </p>
          )}

          <Card className="mt-4 overflow-hidden">
            <CardHeader>
              <CardTitle>
                {canManage ? `All company feedback (${filteredItems.length})` : `Your submissions (${filteredItems.length})`}
              </CardTitle>
            </CardHeader>
            <div className="overflow-x-auto">
              <table className="stack-table w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border bg-surface-2 text-xs uppercase tracking-wide text-muted">
                    <th className="px-4 py-3 font-semibold">Feedback</th>
                    <th className="px-4 py-3 font-semibold">Category</th>
                    <th className="px-4 py-3 font-semibold">Submitted by</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {feedbackQuery.isLoading ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-muted">
                        Loading feedback…
                      </td>
                    </tr>
                  ) : filteredItems.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-muted">
                        {search || statusFilter || categoryFilter
                          ? "No feedback matches the current filters."
                          : "No feedback submitted yet."}
                      </td>
                    </tr>
                  ) : (
                    filteredItems.map((item) => (
                      <tr
                        key={item.id}
                        className="cursor-pointer border-b border-border transition-colors last:border-0 hover:bg-surface-2/60"
                        onClick={() => openReview(item)}
                      >
                        <td data-stack-title="" className="max-w-md px-4 py-3">
                          <div className="font-medium text-text">{item.title}</div>
                          <p className="mt-0.5 line-clamp-2 text-xs text-muted">{item.description}</p>
                          {item.pagePath && (
                            <p className="mt-1 font-mono text-[11px] text-muted">{item.pagePath}</p>
                          )}
                          {item.resolutionNote && (
                            <p className="mt-1 text-xs text-accent">Note: {item.resolutionNote}</p>
                          )}
                        </td>
                        <td data-label="Category" className="whitespace-nowrap px-4 py-3">
                          <Badge tone={categoryTone(item.category)}>
                            {PM_FEEDBACK_CATEGORY_LABEL[item.category]}
                          </Badge>
                        </td>
                        <td data-label="Submitted by" className="whitespace-nowrap px-4 py-3">
                          <div className="text-text">{item.submittedByName || item.submittedBy}</div>
                          <div className="text-xs text-muted">{formatDateTime(item.createdAt)}</div>
                        </td>
                        <td data-label="Status" className="whitespace-nowrap px-4 py-3">
                          <Badge tone={statusTone(item.status)}>
                            {PM_FEEDBACK_STATUS_LABEL[item.status]}
                          </Badge>
                        </td>
                        <td
                          data-actions=""
                          className="whitespace-nowrap px-4 py-3 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Button variant="secondary" size="sm" onClick={() => openReview(item)}>
                            {canManage ? "Review" : "View"}
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      <Dialog
        open={Boolean(activeItem)}
        onOpenChange={(open) => {
          if (!open) setActiveItem(null);
        }}
        title={activeItem?.title ?? "Feedback details"}
        description={
          activeItem
            ? `${PM_FEEDBACK_CATEGORY_LABEL[activeItem.category]} · Submitted by ${activeItem.submittedByName || activeItem.submittedBy} on ${formatDateTime(activeItem.createdAt)}`
            : undefined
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
              <form className="grid gap-4 border-t border-border pt-4" onSubmit={handleUpdate}>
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
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="secondary" onClick={() => setActiveItem(null)}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={updateMut.isPending}>
                    {updateMut.isPending ? "Saving…" : "Save review"}
                  </Button>
                </div>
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
    </div>
  );
}

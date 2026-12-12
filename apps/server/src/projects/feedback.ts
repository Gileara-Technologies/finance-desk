// Centra Projects: Product feedback & bug reports API.
import {
  CreatePmFeedbackInput,
  UpdatePmFeedbackInput,
  type PmFeedback,
  type PmFeedbackCategory,
  type PmFeedbackList,
  type PmFeedbackStatus,
} from "@finance-desk/contracts";
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import { Hono } from "hono";
import { logActivity } from "../activity";
import type { Env } from "../env";
import { valid, type AppEnv } from "../hono";
import { json, nowIso } from "../http";
import { escapeLike, pmScope, resolvePeopleMap } from "./helpers";

export const feedbackApi = new Hono<AppEnv>();

interface FeedbackRow {
  id: string;
  entity_id: string;
  category: PmFeedbackCategory;
  title: string;
  description: string;
  page_path: string;
  status: PmFeedbackStatus;
  submitted_by: string;
  resolved_by: string | null;
  resolution_note: string | null;
  created_at: string;
  updated_at: string;
}

async function hydrateFeedback(env: Env, rows: FeedbackRow[]): Promise<PmFeedback[]> {
  if (!rows.length) return [];
  const userIds: string[] = [];
  for (const r of rows) {
    userIds.push(r.submitted_by);
    if (r.resolved_by) userIds.push(r.resolved_by);
  }
  const people = await resolvePeopleMap(env, userIds);
  return rows.map((r): PmFeedback => {
    const subNorm = normaliseEmail(r.submitted_by);
    const resNorm = r.resolved_by ? normaliseEmail(r.resolved_by) : null;
    return {
      id: r.id,
      entityId: r.entity_id,
      category: r.category,
      title: r.title,
      description: r.description,
      pagePath: r.page_path,
      status: r.status,
      submittedBy: r.submitted_by,
      submittedByName: people.get(subNorm)?.name ?? r.submitted_by,
      resolvedBy: r.resolved_by,
      resolvedByName: resNorm ? (people.get(resNorm)?.name ?? r.resolved_by) : null,
      resolutionNote: r.resolution_note,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });
}

// GET /api/projects/feedback
// Staff/leads see their own submissions; managers/admins see all submissions for the company.
feedbackApi.get("/feedback", async (c) => {
  const scope = await pmScope(c);
  const canManage = scope.isManager || scope.isAdmin;

  const status = (c.req.query("status") || "").trim();
  const category = (c.req.query("category") || "").trim();
  const q = (c.req.query("q") || "").trim();

  const where: string[] = ["entity_id = ?"];
  const params: unknown[] = [scope.entityId];

  if (!canManage) {
    where.push("submitted_by = ?");
    params.push(scope.actorNorm);
  }
  if (status) {
    where.push("status = ?");
    params.push(status);
  }
  if (category) {
    where.push("category = ?");
    params.push(category);
  }
  if (q) {
    const like = `%${escapeLike(q.toLowerCase())}%`;
    where.push(
      "(lower(title) LIKE ? ESCAPE '\\' OR lower(description) LIKE ? ESCAPE '\\' OR lower(page_path) LIKE ? ESCAPE '\\' OR lower(submitted_by) LIKE ? ESCAPE '\\')",
    );
    params.push(like, like, like, like);
  }

  const { results } = await scope.env.DB.prepare(
    `SELECT * FROM pm_feedback
     WHERE ${where.join(" AND ")}
     ORDER BY created_at DESC
     LIMIT 200`,
  )
    .bind(...params)
    .all<FeedbackRow>();

  const payload: PmFeedbackList = {
    items: await hydrateFeedback(scope.env, results),
    canManage,
  };
  return json(payload);
});

// POST /api/projects/feedback
// Any Centra Projects user can submit product feedback or a bug report.
feedbackApi.post("/feedback", async (c) => {
  const input = await valid(c.get("ctx").request, CreatePmFeedbackInput);
  const scope = await pmScope(c, input.entityId);

  const id = crypto.randomUUID();
  const now = nowIso();

  await scope.env.DB.prepare(
    `INSERT INTO pm_feedback (
      id, entity_id, category, title, description, page_path, status,
      submitted_by, resolved_by, resolution_note, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, NULL, NULL, ?, ?)`,
  )
    .bind(id, scope.entityId, input.category, input.title, input.description, input.pagePath || "", scope.actorNorm, now, now)
    .run();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "projects",
    recordId: id,
    action: "feedback_submitted",
    summary: `Submitted ${input.category} feedback: ${input.title}`,
    actor: scope.actor,
  });

  const created = await scope.env.DB.prepare("SELECT * FROM pm_feedback WHERE id = ?")
    .bind(id)
    .first<FeedbackRow>();
  if (!created) throw new InvoiceError("Feedback could not be loaded after saving", 500);

  const [item] = await hydrateFeedback(scope.env, [created]);
  return json(item, 201);
});

// PATCH /api/projects/feedback/:id
// Managers and admins can triage, resolve, or close feedback with an optional resolution note.
feedbackApi.patch("/feedback/:id", async (c) => {
  const id = c.req.param("id");
  const existing = await c.get("ctx").env.DB.prepare("SELECT * FROM pm_feedback WHERE id = ?")
    .bind(id)
    .first<FeedbackRow>();
  if (!existing) throw new InvoiceError("Feedback item not found", 404);

  const scope = await pmScope(c, existing.entity_id);
  if (!scope.isManager && !scope.isAdmin) {
    throw new InvoiceError("Triaging or resolving feedback requires the Projects manager or admin role", 403);
  }

  const input = await valid(c.get("ctx").request, UpdatePmFeedbackInput);
  const now = nowIso();

  const resolvedBy =
    input.status === "resolved" || input.status === "closed"
      ? scope.actorNorm
      : input.status === "open"
        ? null
        : existing.resolved_by;

  const resolutionNote =
    input.resolutionNote !== undefined
      ? input.resolutionNote && input.resolutionNote.trim()
        ? input.resolutionNote.trim()
        : null
      : existing.resolution_note;

  await scope.env.DB.prepare(
    `UPDATE pm_feedback
     SET status = ?, resolved_by = ?, resolution_note = ?, updated_at = ?
     WHERE id = ?`,
  )
    .bind(input.status, resolvedBy, resolutionNote, now, id)
    .run();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "projects",
    recordId: id,
    action: "feedback_updated",
    summary: `Marked feedback "${existing.title}" as ${input.status}`,
    actor: scope.actor,
  });

  const updated = await scope.env.DB.prepare("SELECT * FROM pm_feedback WHERE id = ?")
    .bind(id)
    .first<FeedbackRow>();
  if (!updated) throw new InvoiceError("Feedback item not found", 404);

  const [item] = await hydrateFeedback(scope.env, [updated]);
  return json(item);
});

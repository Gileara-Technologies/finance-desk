// Centra Projects: R2 task attachments with Content-Length pre-read guard, magic-byte validation,
// and sandboxed file downloads.
import type { PmTaskAttachment } from "@finance-desk/contracts";
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import { Hono } from "hono";
import { logActivity } from "../activity";
import { checkUpload, fileDownload, MAX_FILE_BYTES } from "../attachments";
import type { AppEnv } from "../hono";
import { json, nowIso } from "../http";
import { recordTaskActivity, resolvePeopleMap, sameUser } from "./helpers";
import { loadVisibleTask } from "./tasks";

export const attachmentsApi = new Hono<AppEnv>();

interface AttachmentRow {
  id: string;
  task_id: string;
  entity_id: string;
  added_by_id: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  r2_key: string;
  created_at: string;
}

const MULTIPART_OVERHEAD_BYTES = 256 * 1024;

// ---- List Attachments ----

attachmentsApi.get("/tasks/:id/attachments", async (c) => {
  const taskId = c.req.param("id");
  const { scope } = await loadVisibleTask(c, taskId);

  const { results } = await scope.env.DB.prepare(
    "SELECT * FROM pm_task_attachments WHERE task_id = ? AND entity_id = ? ORDER BY created_at ASC",
  )
    .bind(taskId, scope.entityId)
    .all<AttachmentRow>();

  const peopleMap = await resolvePeopleMap(
    scope.env,
    results.map((r) => r.added_by_id),
  );

  const attachments: PmTaskAttachment[] = results.map((r) => {
    const norm = normaliseEmail(r.added_by_id);
    return {
      id: r.id,
      taskId: r.task_id,
      entityId: r.entity_id,
      addedById: norm,
      addedByName: peopleMap.get(norm)?.name ?? r.added_by_id,
      originalName: r.original_name,
      mimeType: r.mime_type,
      sizeBytes: r.size_bytes,
      createdAt: r.created_at,
    };
  });

  return json({ attachments, storage: Boolean(scope.env.FILES) });
});

// ---- Upload Attachment ----

attachmentsApi.post("/tasks/:id/attachments", async (c) => {
  const taskId = c.req.param("id");
  const { scope, row } = await loadVisibleTask(c, taskId);

  if (row.status === "CLOSED") {
    throw new InvoiceError("Closed tasks cannot accept new attachments", 409);
  }
  if (!scope.env.FILES) {
    throw new InvoiceError(
      "File storage is not set up on this server yet. Ask the administrator to create the R2 bucket.",
      503,
    );
  }

  // Pre-read Content-Length guard to reject oversized uploads before buffering into memory.
  const contentLength = Number(c.req.header("Content-Length") || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_FILE_BYTES + MULTIPART_OVERHEAD_BYTES) {
    throw new InvoiceError("Files can be up to 10 MB. Scan at a lower resolution or split the file.", 413);
  }

  const contentType = (c.req.header("Content-Type") || "").toLowerCase();
  let fileName: unknown = "";
  let bytes: Uint8Array;

  if (contentType.includes("multipart/form-data")) {
    let form: FormData;
    try {
      form = await c.req.raw.formData();
    } catch {
      throw new InvoiceError("Send the file in a multipart form upload", 400);
    }
    const candidate = form.get("file") ?? [...form.values()].find((v) => v instanceof File);
    if (!(candidate instanceof File)) {
      throw new InvoiceError("Choose a file to upload", 400);
    }
    if (candidate.size > MAX_FILE_BYTES) {
      throw new InvoiceError("Files can be up to 10 MB. Scan at a lower resolution or split the file.", 413);
    }
    fileName = candidate.name;
    bytes = new Uint8Array(await candidate.arrayBuffer());
  } else {
    fileName = c.req.header("X-File-Name") || c.req.query("name") || "";
    const buf = await c.req.raw.arrayBuffer();
    bytes = new Uint8Array(buf);
  }

  const { name, type } = checkUpload(fileName, bytes);

  const id = crypto.randomUUID();
  const r2Key = `projects/${scope.entityId}/${taskId}/${id}`;
  const now = nowIso();

  await scope.env.FILES.put(r2Key, bytes, {
    httpMetadata: { contentType: type },
    customMetadata: { name, uploadedBy: scope.actor, taskId },
  });

  try {
    await scope.env.DB.batch([
      scope.env.DB.prepare(
        `INSERT INTO pm_task_attachments (id, task_id, entity_id, added_by_id, original_name, mime_type, size_bytes, r2_key, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(id, taskId, scope.entityId, scope.actorNorm, name, type, bytes.length, r2Key, now),
      scope.env.DB.prepare("UPDATE pm_tasks SET updated_at = ? WHERE id = ?").bind(now, taskId),
    ]);
  } catch (error) {
    await scope.env.FILES.delete(r2Key).catch(() => undefined);
    throw error;
  }

  await recordTaskActivity(scope.env, taskId, scope.actorNorm, "attachment.added", {
    attachmentId: id,
    originalName: name,
    sizeBytes: bytes.length,
  });

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "projects",
    recordId: taskId,
    action: "attachment.added",
    summary: `Attached "${name}" to task "${row.title}"`,
    actor: scope.actor,
  });

  const peopleMap = await resolvePeopleMap(scope.env, [scope.actorNorm]);
  const payload: PmTaskAttachment = {
    id,
    taskId,
    entityId: scope.entityId,
    addedById: scope.actorNorm,
    addedByName: peopleMap.get(scope.actorNorm)?.name ?? scope.actor,
    originalName: name,
    mimeType: type,
    sizeBytes: bytes.length,
    createdAt: now,
  };

  return json(payload, 201);
});

// ---- Download Attachment ----

attachmentsApi.get("/tasks/:id/attachments/:attachmentId", async (c) => {
  const taskId = c.req.param("id");
  const attachmentId = c.req.param("attachmentId");
  const { scope } = await loadVisibleTask(c, taskId);

  if (!scope.env.FILES) {
    throw new InvoiceError(
      "File storage is not set up on this server yet. Ask the administrator to create the R2 bucket.",
      503,
    );
  }

  const att = await scope.env.DB.prepare(
    "SELECT * FROM pm_task_attachments WHERE id = ? AND task_id = ? AND entity_id = ?",
  )
    .bind(attachmentId, taskId, scope.entityId)
    .first<AttachmentRow>();
  if (!att) throw new InvoiceError("Attachment not found", 404);

  const object = await scope.env.FILES.get(att.r2_key);
  if (!object) throw new InvoiceError("The file is missing from storage", 410);

  return fileDownload(object.body, att.original_name, att.mime_type, att.size_bytes);
});

// ---- Delete Attachment ----

attachmentsApi.delete("/tasks/:id/attachments/:attachmentId", async (c) => {
  const taskId = c.req.param("id");
  const attachmentId = c.req.param("attachmentId");
  const { scope, row } = await loadVisibleTask(c, taskId);

  if (row.status === "CLOSED") {
    throw new InvoiceError("Closed tasks cannot have attachments removed", 409);
  }

  const att = await scope.env.DB.prepare(
    "SELECT * FROM pm_task_attachments WHERE id = ? AND task_id = ? AND entity_id = ?",
  )
    .bind(attachmentId, taskId, scope.entityId)
    .first<AttachmentRow>();
  if (!att) throw new InvoiceError("Attachment not found", 404);

  const canRemove =
    sameUser(att.added_by_id, scope.actorNorm) ||
    sameUser(row.creator_user_id, scope.actorNorm) ||
    scope.isManager;
  if (!canRemove) {
    throw new InvoiceError(
      "Only the person who uploaded this file, the task creator, or a Projects manager can remove it",
      403,
    );
  }

  if (scope.env.FILES) {
    await scope.env.FILES.delete(att.r2_key).catch(() => undefined);
  }

  await scope.env.DB.batch([
    scope.env.DB.prepare("DELETE FROM pm_task_attachments WHERE id = ?").bind(attachmentId),
    scope.env.DB.prepare("UPDATE pm_tasks SET updated_at = ? WHERE id = ?").bind(nowIso(), taskId),
  ]);

  await recordTaskActivity(scope.env, taskId, scope.actorNorm, "attachment.deleted", {
    attachmentId,
    originalName: att.original_name,
  });

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "projects",
    recordId: taskId,
    action: "attachment.deleted",
    summary: `Removed attachment "${att.original_name}" from task "${row.title}"`,
    actor: scope.actor,
  });

  return json({ deleted: attachmentId });
});

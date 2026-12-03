// Attachments: the actual files behind a record (a receipt, a quote, a contract, a delivery
// note), stored in R2. D1 keeps what each file is and who added it.
//
// - Anyone who can see the record can see and download its files.
// - Staff and above add files. The person who added a file, or finance, can remove it while
//   the record is still open; a removed file is hidden, not destroyed.
// - Only document and image types are accepted, at most 10 MB, and a PDF, PNG or JPEG must
//   really be one (its first bytes are checked), so a renamed program is refused.
// - On an expenditure request, a file also counts as its evidence, so the existing rule
//   "no payment without the supporting document" is met by uploading it.
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { namesFor } from "./people";

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const KINDS = ["expense", "invoice", "request"] as const;
export type RecordKind = (typeof KINDS)[number];

const TABLE: Record<RecordKind, string> = { expense: "expenditures", invoice: "invoices", request: "invoice_requests" };

const TYPES: Record<string, { type: string; magic?: (b: Uint8Array) => boolean }> = {
  pdf: { type: "application/pdf", magic: (b) => starts(b, [0x25, 0x50, 0x44, 0x46, 0x2d]) },
  png: { type: "image/png", magic: (b) => starts(b, [0x89, 0x50, 0x4e, 0x47]) },
  jpg: { type: "image/jpeg", magic: (b) => starts(b, [0xff, 0xd8, 0xff]) },
  jpeg: { type: "image/jpeg", magic: (b) => starts(b, [0xff, 0xd8, 0xff]) },
  webp: { type: "image/webp", magic: (b) => starts(b, [0x52, 0x49, 0x46, 0x46]) && starts(b.subarray(8), [0x57, 0x45, 0x42, 0x50]) },
  docx: { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", magic: (b) => starts(b, [0x50, 0x4b, 0x03, 0x04]) },
  xlsx: { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", magic: (b) => starts(b, [0x50, 0x4b, 0x03, 0x04]) },
  csv: { type: "text/csv", magic: (b) => !b.includes(0) },
  txt: { type: "text/plain", magic: (b) => !b.includes(0) },
};
export const ALLOWED_EXTENSIONS = Object.keys(TYPES);

function starts(bytes: Uint8Array, sig: number[]): boolean {
  return bytes.length >= sig.length && sig.every((v, i) => bytes[i] === v);
}

/** A file name safe to store and to offer back: no folders, no control characters, a known extension. */
export function cleanFileName(raw: unknown): { name: string; ext: string } {
  const base = String(raw ?? "").split(/[\\/]/).pop() || "";
  const name = base.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "").replace(/\s+/g, " ").trim().slice(-120);
  const ext = (/\.([a-z0-9]+)$/i.exec(name)?.[1] || "").toLowerCase();
  if (!name || name.startsWith(".")) throw new InvoiceError("The file needs a name");
  if (!TYPES[ext]) throw new InvoiceError(`Centra takes PDF, image (PNG, JPEG, WebP), Word, Excel, CSV and text files. ${ext ? `.${ext} files are` : "Files without an extension are"} not accepted.`);
  return { name, ext };
}

/** Check an uploaded file: a known type, not empty, at most 10 MB, and really what its name says. */
export function checkUpload(fileName: unknown, bytes: Uint8Array): { name: string; type: string } {
  const { name, ext } = cleanFileName(fileName);
  if (!bytes.length) throw new InvoiceError("That file is empty");
  if (bytes.length > MAX_FILE_BYTES) throw new InvoiceError("Files can be up to 10 MB. Scan at a lower resolution or split the file.", 413);
  const spec = TYPES[ext];
  if (spec.magic && !spec.magic(bytes)) throw new InvoiceError(`That file is not really a .${ext} file. Save it again as .${ext} and try once more.`);
  return { name, type: spec.type };
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface Attachment {
  id: string;
  recordKind: RecordKind;
  recordId: string;
  name: string;
  contentType: string;
  size: number;
  sha256: string;
  uploadedBy: string;
  uploadedByName: string;
  uploadedAt: string;
  removed: boolean;
  removedAt: string | null;
  removedBy: string | null;
}

interface Row {
  id: string;
  record_kind: RecordKind;
  record_id: string;
  name: string;
  content_type: string;
  size: number;
  sha256: string;
  object_key: string;
  uploaded_by: string;
  uploaded_at: string;
  removed_at: string | null;
  removed_by: string | null;
}

function bucket(env: Env): R2Bucket {
  if (!env.FILES) throw new InvoiceError("File storage is not set up on this server yet. Ask the administrator to create the R2 bucket.", 503);
  return env.FILES;
}

export function parseKind(value: unknown): RecordKind {
  const kind = String(value || "") as RecordKind;
  if (!KINDS.includes(kind)) throw new InvoiceError("Say which kind of record the file belongs to");
  return kind;
}

/** The record must exist on this unit. Returns its status. */
async function recordStatus(env: Env, unitId: string, kind: RecordKind, recordId: string): Promise<string> {
  const row = await env.DB.prepare(`SELECT status FROM ${TABLE[kind]} WHERE id = ? AND entity_id = ?`).bind(recordId, unitId).first<{ status: string }>();
  if (!row) throw new InvoiceError("That record is not on this unit", 404);
  return row.status;
}

/** Closed records keep their files as they are. */
function isClosed(kind: RecordKind, status: string): boolean {
  if (kind === "expense") return ["paid", "reconciled", "rejected", "cancelled"].includes(status);
  if (kind === "request") return ["declined", "closed"].includes(status);
  return status === "void";
}

async function shape(env: Env, rows: Row[]): Promise<Attachment[]> {
  const names = await namesFor(env, rows.map((r) => r.uploaded_by));
  return rows.map((r) => ({
    id: r.id,
    recordKind: r.record_kind,
    recordId: r.record_id,
    name: r.name,
    contentType: r.content_type,
    size: r.size,
    sha256: r.sha256,
    uploadedBy: r.uploaded_by,
    uploadedByName: names.get(normaliseEmail(r.uploaded_by)) || "",
    uploadedAt: r.uploaded_at,
    removed: Boolean(r.removed_at),
    removedAt: r.removed_at,
    removedBy: r.removed_by,
  }));
}

const COLUMNS = "id, record_kind, record_id, name, content_type, size, sha256, object_key, uploaded_by, uploaded_at, removed_at, removed_by";

export async function listAttachments(env: Env, unitId: string, kind: RecordKind, recordId: string): Promise<{ attachments: Attachment[]; storage: boolean; closed: boolean }> {
  const status = await recordStatus(env, unitId, kind, recordId);
  const { results } = await env.DB.prepare(`SELECT ${COLUMNS} FROM attachments WHERE entity_id = ? AND record_kind = ? AND record_id = ? AND removed_at IS NULL ORDER BY uploaded_at`)
    .bind(unitId, kind, recordId)
    .all<Row>();
  return { attachments: await shape(env, results), storage: Boolean(env.FILES), closed: isClosed(kind, status) };
}

export interface UploadInput {
  kind: RecordKind;
  recordId: string;
  fileName: unknown;
  bytes: Uint8Array;
  by: string;
  /** Adds the file as evidence on an expenditure request; throws if the request is closed. */
  asEvidence?: (name: string) => Promise<unknown>;
}

export async function uploadAttachment(env: Env, unitId: string, input: UploadInput): Promise<Attachment> {
  const store = bucket(env);
  const { name, type } = checkUpload(input.fileName, input.bytes);
  const status = await recordStatus(env, unitId, input.kind, input.recordId);
  if (isClosed(input.kind, status)) throw new InvoiceError("This record is closed, so its files cannot change", 409);

  const id = crypto.randomUUID();
  const key = `${unitId}/${input.kind}/${input.recordId}/${id}`;
  const sha256 = await sha256Hex(input.bytes);
  await store.put(key, input.bytes, { httpMetadata: { contentType: type }, customMetadata: { name, uploadedBy: input.by } });
  try {
    if (input.asEvidence) await input.asEvidence(name);
    await env.DB.prepare(
      `INSERT INTO attachments (id, entity_id, record_kind, record_id, name, content_type, size, sha256, object_key, uploaded_by, uploaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, unitId, input.kind, input.recordId, name, type, input.bytes.length, sha256, key, input.by, nowIso()).run();
  } catch (error) {
    await store.delete(key).catch(() => undefined);
    throw error;
  }
  const row = await env.DB.prepare(`SELECT ${COLUMNS} FROM attachments WHERE id = ?`).bind(id).first<Row>();
  return (await shape(env, [row!]))[0];
}

async function rowOf(env: Env, unitId: string, id: string): Promise<Row> {
  const row = await env.DB.prepare(`SELECT ${COLUMNS} FROM attachments WHERE id = ? AND entity_id = ? AND removed_at IS NULL`).bind(id, unitId).first<Row>();
  if (!row) throw new InvoiceError("That file is not on this unit", 404);
  return row;
}

/** The file itself, as a download. Always sent as an attachment with its checked type. */
export async function downloadAttachment(env: Env, unitId: string, id: string): Promise<Response> {
  const row = await rowOf(env, unitId, id);
  const object = await bucket(env).get(row.object_key);
  if (!object) throw new InvoiceError("The file is missing from storage", 410);
  return fileDownload(object.body, row.name, row.content_type, row.size);
}

/** A stored file as a download: always an attachment, with its checked type, never cached. */
export function fileDownload(body: ReadableStream, name: string, contentType: string, size: number): Response {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return new Response(body, {
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(size),
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cache-Control": "private, no-store",
    },
  });
}

/** Hide a file. The person who added it can, and so can finance; never on a closed record. */
export async function removeAttachment(env: Env, unitId: string, id: string, by: string, isFinance: boolean): Promise<Attachment> {
  const row = await rowOf(env, unitId, id);
  if (!isFinance && normaliseEmail(row.uploaded_by) !== normaliseEmail(by)) throw new InvoiceError("Only the person who added this file, or finance, can remove it", 403);
  const status = await recordStatus(env, unitId, row.record_kind, row.record_id);
  if (isClosed(row.record_kind, status)) throw new InvoiceError("This record is closed, so its files cannot change", 409);
  await env.DB.prepare("UPDATE attachments SET removed_at = ?, removed_by = ? WHERE id = ? AND removed_at IS NULL").bind(nowIso(), by, id).run();
  return (await shape(env, [{ ...row, removed_at: nowIso(), removed_by: by }]))[0];
}


// Nightly backups of the whole register to storage separate from the database.
//
// - Every table, as JSON, gzipped, to the BACKUPS bucket (or, until that bucket exists, the files
//   bucket under backups/). The last 35 are kept.
// - Left out on purpose: sign-in sessions and codes (short-lived secrets), authenticator secrets
//   (people set those up again after a restore), and who has a record open.
// - Restoring: download a backup here, then `node scripts/restore-backup.mjs <file>` writes the SQL
//   to load into a fresh database with `wrangler d1 execute`. The tests restore a backup into an
//   empty database and compare every table.
import { InvoiceError } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import type { Role, Tree } from "./units";

const SKIP = new Set(["sessions", "login_codes", "presence", "totp_factors", "d1_migrations"]);
const KEEP = 35;
const PAGE = 500;

function bucketOf(env: Env): { bucket: R2Bucket; name: string; prefix: string } | null {
  if (env.BACKUPS) return { bucket: env.BACKUPS, name: "backups", prefix: "" };
  if (env.FILES) return { bucket: env.FILES, name: "files", prefix: "backups/" };
  return null;
}

/** Every table worth keeping, with its columns and rows. */
export async function snapshot(env: Env) {
  const { results: tables } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY rowid").all<{ name: string }>();
  const out: Record<string, { columns: string[]; rows: unknown[][] }> = {};
  let rows = 0;
  for (const { name } of tables) {
    if (SKIP.has(name) || !/^[A-Za-z0-9_]+$/.test(name)) continue;
    const { results: cols } = await env.DB.prepare(`PRAGMA table_info("${name}")`).all<{ name: string }>();
    const columns = cols.map((c) => c.name);
    const data: unknown[][] = [];
    for (let offset = 0; ; offset += PAGE) {
      const { results } = await env.DB.prepare(`SELECT * FROM "${name}" LIMIT ? OFFSET ?`).bind(PAGE, offset).all<Record<string, unknown>>();
      for (const r of results) data.push(columns.map((c) => r[c] ?? null));
      if (results.length < PAGE) break;
    }
    out[name] = { columns, rows: data };
    rows += data.length;
  }
  return { format: "centra-backup", version: 1, at: nowIso(), tables: out, rows };
}

async function gzip(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function runBackup(env: Env) {
  const target = bucketOf(env);
  const id = crypto.randomUUID();
  const at = nowIso();
  const key = `${target?.prefix || ""}centra-${at.slice(0, 19).replace(/[:T]/g, "-")}.json.gz`;
  try {
    if (!target) throw new Error("No storage bucket is bound (BACKUPS or FILES)");
    const snap = await snapshot(env);
    const bytes = await gzip(JSON.stringify(snap));
    await target.bucket.put(key, bytes, { httpMetadata: { contentType: "application/gzip" }, customMetadata: { tables: String(Object.keys(snap.tables).length), rows: String(snap.rows) } });
    await env.DB.prepare("INSERT INTO backups (id, at, object_key, bucket, bytes, tables, rows_count, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'ok')").bind(id, at, key, target.name, bytes.length, Object.keys(snap.tables).length, snap.rows).run();
    // Keep the newest few.
    const { results: old } = await env.DB.prepare("SELECT id, object_key FROM backups WHERE status = 'ok' AND bucket = ? ORDER BY at DESC LIMIT -1 OFFSET ?").bind(target.name, KEEP).all<{ id: string; object_key: string }>();
    for (const o of old) {
      await target.bucket.delete(o.object_key).catch(() => undefined);
      await env.DB.prepare("DELETE FROM backups WHERE id = ?").bind(o.id).run();
    }
    return { id, at, key, bytes: bytes.length, tables: Object.keys(snap.tables).length, rows: snap.rows };
  } catch (error) {
    console.error("backup failed", error);
    const message = String((error as Error).message || error).slice(0, 300);
    await env.DB.prepare("INSERT INTO backups (id, at, object_key, bucket, status, error) VALUES (?, ?, ?, ?, 'failed', ?)").bind(id, at, key, target?.name || "", message).run();
    throw new InvoiceError("Backup failed. Check server logs.", 500);
  }
}

/** Backups are for admins of the holding company only: they hold every company's records. */
export function requireTopAdmin(tree: Tree, access: Map<string, Role>) {
  const top = [...tree.byId.values()].find((u) => !u.parentId);
  if (!top || access.get(top.id) !== "admin") throw new InvoiceError("Backups are for admins of the holding company", 403);
}

export async function listBackups(env: Env) {
  const { results } = await env.DB.prepare("SELECT id, at, object_key, bucket, bytes, tables, rows_count, status, error FROM backups ORDER BY at DESC LIMIT 60").all<{ id: string; at: string; object_key: string; bucket: string; bytes: number; tables: number; rows_count: number; status: string; error: string }>();
  return {
    bucket: env.BACKUPS ? "backups" : env.FILES ? "files (until a separate backups bucket is set up)" : "none",
    separate: Boolean(env.BACKUPS),
    backups: results.map((b) => ({ id: b.id, at: b.at, name: b.object_key.replace(/^backups\//, ""), bytes: b.bytes, tables: b.tables, rows: b.rows_count, status: b.status, error: b.error })),
  };
}

export async function downloadBackup(env: Env, id: string): Promise<Response> {
  const b = await env.DB.prepare("SELECT object_key, bucket FROM backups WHERE id = ? AND status = 'ok'").bind(id).first<{ object_key: string; bucket: string }>();
  const target = bucketOf(env);
  if (!b || !target || b.bucket !== target.name) throw new InvoiceError("No such backup", 404);
  const obj = await target.bucket.get(b.object_key);
  if (!obj) throw new InvoiceError("That backup is no longer in storage", 404);
  const name = b.object_key.replace(/^backups\//, "");
  return new Response(obj.body, { headers: { "Content-Type": "application/gzip", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}

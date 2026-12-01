#!/usr/bin/env node
// Restore a Centra backup.
//
//   node scripts/restore-backup.mjs centra-2026-12-01-03-17-00.json.gz > restore.sql
//   npx wrangler d1 execute <database> --remote --file restore.sql
//
// Load it into a NEW, empty database that has every migration applied (wrangler d1 create, then
// wrangler d1 migrations apply), check it, and only then point the Worker at it. Sign-in sessions
// and authenticator apps are not in backups: everyone signs in again, and sets up their app again.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { backupToSql } from "./backup-sql.mjs";

const file = process.argv[2];
if (!file) {
  console.error("Usage: node scripts/restore-backup.mjs <backup.json.gz> > restore.sql");
  process.exit(1);
}
const raw = readFileSync(file);
const text = file.endsWith(".gz") ? gunzipSync(raw).toString("utf8") : raw.toString("utf8");
const backup = JSON.parse(text);
process.stdout.write(backupToSql(backup).join("\n") + "\n");
console.error(`${Object.keys(backup.tables).length} tables, ${backup.rows} rows, taken ${backup.at}`);

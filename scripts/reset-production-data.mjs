#!/usr/bin/env node
/**
 * Safe Production Data Clean-Reset Script for Centra (v1.0.0 cutover).
 *
 * Wipes all transactional, test, and audit/log data across Finance, HR,
 * Procurement, Inventory, and Projects while PRESERVING core configuration,
 * org structure, users, roles, MFA/passkeys, statutory defaults, and D1
 * migration history.
 *
 * Handles SQLite immutability triggers from 0047_security_hardening.sql and
 * 0048_projects.sql by dropping them before DELETE and recreating them
 * verbatim immediately afterwards.
 *
 * SAFETY:
 *   - Defaults to --dry-run (prints tables + full SQL preview, executes nothing).
 *   - Only executes when --confirm is explicitly passed.
 *   - Defaults to --local; --remote must also be passed explicitly to target
 *     remote Cloudflare D1.
 *
 * Usage:
 *   node scripts/reset-production-data.mjs --dry-run
 *   node scripts/reset-production-data.mjs --dry-run --out reset-preview.sql
 *   node scripts/reset-production-data.mjs --confirm --local
 *   node scripts/reset-production-data.mjs --confirm --remote --db finance-desk
 *   node scripts/reset-production-data.mjs --confirm --remote --db finance-desk-sandbox --env sandbox
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..");
const SERVER_DIR = join(REPO_ROOT, "apps", "server");
const MIGRATIONS_DIR = join(SERVER_DIR, "migrations");

/**
 * Core configuration, org structure, access control, and statutory default tables.
 * These are NEVER wiped by this script.
 */
const PRESERVED_TABLES = new Set([
  // Cloudflare D1 migration registry
  "d1_migrations",
  // Companies / units & org hierarchy
  "entities",
  "org_units",
  "departments",
  "offices",
  "office_holders",
  // Suite module toggles, approval workflows & company settings
  "entity_modules",
  "approval_chains",
  "approval_rules",
  "settings",
  // Identity, access roles, MFA, passkeys & signatures
  "users",
  "memberships",
  "module_roles",
  "access_roles",
  "user_photos",
  "user_signatures",
  "totp_factors",
  "passkeys",
  "vault_grants",
  // Module policy & statutory/default reference tables
  "proc_policy",
  "leave_types",
  "leave_policies",
  "holidays",
  "paye_bands",
  "attendance_settings",
  "hr_checklist_templates",
  "inv_units",
]);

function stripSqlComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/--[^\r\n]*/g, "");
}

/**
 * Parse all SQL migrations in order to determine the exact live set of tables
 * and the exact verbatim DDL for all triggers (including immutability triggers).
 */
function inspectMigrations(migrationsDir) {
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  const tables = new Map();
  const triggers = new Map();

  for (const file of files) {
    const raw = readFileSync(join(migrationsDir, file), "utf8");
    const clean = stripSqlComments(raw);

    for (const m of clean.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?([a-zA-Z0-9_]+)["`]?/gi)) {
      tables.set(m[1].toLowerCase(), file);
    }
    for (const m of clean.matchAll(/DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?["`]?([a-zA-Z0-9_]+)["`]?/gi)) {
      tables.delete(m[1].toLowerCase());
    }
    for (const m of clean.matchAll(/ALTER\s+TABLE\s+["`]?([a-zA-Z0-9_]+)["`]?\s+RENAME\s+TO\s+["`]?([a-zA-Z0-9_]+)["`]?/gi)) {
      tables.delete(m[1].toLowerCase());
      tables.set(m[2].toLowerCase(), file);
    }
    for (const m of clean.matchAll(/DROP\s+TRIGGER\s+(?:IF\s+EXISTS\s+)?["`]?([a-zA-Z0-9_]+)["`]?/gi)) {
      triggers.delete(m[1].toLowerCase());
    }
    for (const m of clean.matchAll(/CREATE\s+TRIGGER\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?([a-zA-Z0-9_]+)["`]?[\s\S]*?END\s*;/gi)) {
      const name = m[1];
      const ddl = m[0].trim();
      triggers.set(name.toLowerCase(), { name, file, ddl });
    }
  }

  return {
    files,
    tables: [...tables.keys()].sort(),
    triggers: [...triggers.values()],
  };
}

function buildResetSql({ wipedTables, preservedTables, triggers }) {
  const lines = [
    "-- Centra Production Data Clean-Reset SQL",
    `-- Generated: ${new Date().toISOString()}`,
    `-- Preserved tables (${preservedTables.length}): ${preservedTables.join(", ")}`,
    `-- Wiped tables (${wipedTables.length})`,
    "-- Note: No explicit BEGIN/COMMIT because Cloudflare D1 remote execution manages transactions.",
    "",
    "PRAGMA foreign_keys = OFF;",
    "",
    "-- 1. Temporarily drop immutability triggers so audit/ledger tables can be wiped cleanly",
    ...triggers.map((t) => `DROP TRIGGER IF EXISTS ${t.name};`),
    "",
    "-- 2. Wipe all transactional, test, and audit/log tables",
    ...wipedTables.map((t) => `DELETE FROM ${t};`),
    "",
    "-- 3. Recreate immutability triggers verbatim",
    ...triggers.flatMap((t) => [`-- From ${t.file}`, t.ddl, ""]),
    "PRAGMA foreign_keys = ON;",
    "",
  ];
  return lines.join("\n");
}

function parseArgs(argv) {
  const opts = {
    confirm: false,
    dryRun: true,
    remote: false,
    local: false,
    db: "finance-desk",
    env: "",
    out: "",
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--confirm") {
      opts.confirm = true;
      opts.dryRun = false;
    } else if (arg === "--dry-run") {
      opts.dryRun = true;
      opts.confirm = false;
    } else if (arg === "--remote") {
      opts.remote = true;
    } else if (arg === "--local") {
      opts.local = true;
    } else if (arg === "--db" && argv[i + 1]) {
      opts.db = argv[++i];
    } else if (arg === "--env" && argv[i + 1]) {
      opts.env = argv[++i];
    } else if (arg === "--out" && argv[i + 1]) {
      opts.out = argv[++i];
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(1);
    }
  }

  if (opts.remote && opts.local) {
    console.error("Cannot pass both --local and --remote.");
    process.exit(1);
  }
  if (!opts.remote && !opts.local) {
    opts.local = true;
  }
  return opts;
}

function printHelp() {
  console.log(`Centra Safe Production Data Clean-Reset Script

Usage:
  node scripts/reset-production-data.mjs [options]

Options:
  --dry-run        Preview preserved/wiped tables and generated SQL without executing (default)
  --confirm        Actually execute the reset via wrangler d1 execute
  --local          Target local D1 database (default when executing)
  --remote         Target remote Cloudflare D1 database (requires --confirm)
  --db <name>      D1 database name (default: finance-desk)
  --env <name>     Wrangler environment (e.g. sandbox)
  --out <file>     Write generated SQL to a file for inspection
  -h, --help       Show this help message
`);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const { files, tables, triggers } = inspectMigrations(MIGRATIONS_DIR);

  const preservedTables = [...PRESERVED_TABLES].sort();
  const wipedTables = tables.filter((t) => !PRESERVED_TABLES.has(t));

  // Verify every preserved table (except d1_migrations) actually exists in the schema
  const tableSet = new Set(tables);
  const missingPreserved = preservedTables.filter((t) => t !== "d1_migrations" && !tableSet.has(t));
  if (missingPreserved.length > 0) {
    console.error(`ERROR: PRESERVED_TABLES contains unknown table(s): ${missingPreserved.join(", ")}`);
    process.exit(1);
  }

  const sql = buildResetSql({ wipedTables, preservedTables, triggers });

  if (opts.out) {
    const outPath = resolve(process.cwd(), opts.out);
    writeFileSync(outPath, sql, "utf8");
    console.log(`Wrote reset SQL to ${outPath}`);
  }

  const targetFlag = opts.remote ? "--remote" : "--local";
  console.log("=== Centra Production Data Clean-Reset ===");
  console.log(`Migrations scanned : ${files.length} files (${tables.length} tables, ${triggers.length} triggers)`);
  console.log(`Target database    : ${opts.db} (${targetFlag}${opts.env ? `, --env ${opts.env}` : ""})`);
  console.log(`Mode               : ${opts.confirm ? "EXECUTE (--confirm)" : "DRY-RUN (no changes will be made)"}`);
  console.log("");
  console.log(`PRESERVED tables (${preservedTables.length}):`);
  console.log(`  ${preservedTables.join(", ")}`);
  console.log("");
  console.log(`WIPED tables (${wipedTables.length}):`);
  console.log(`  ${wipedTables.join(", ")}`);
  console.log("");
  console.log(`IMMUTABILITY TRIGGERS dropped & restored (${triggers.length}):`);
  for (const t of triggers) {
    console.log(`  - ${t.name} (${t.file})`);
  }
  console.log("");

  if (!opts.confirm) {
    console.log("--- Generated SQL Preview ---");
    console.log(sql);
    console.log("--- End of Dry-Run Preview ---");
    console.log("No database was modified. Pass --confirm (with --local or --remote) to execute.");
    return;
  }

  const tmpDir = mkdtempSync(join(tmpdir(), "centra-reset-"));
  const sqlFile = join(tmpDir, "reset-production-data.sql");
  try {
    writeFileSync(sqlFile, sql, "utf8");
    const wranglerArgs = ["wrangler", "d1", "execute", opts.db, targetFlag, "--file", sqlFile];
    if (opts.env) wranglerArgs.push("--env", opts.env);
    if (opts.remote) wranglerArgs.push("--yes");

    console.log(`Running: npx ${wranglerArgs.join(" ")} (cwd: ${SERVER_DIR})`);
    const res = spawnSync("npx", wranglerArgs, {
      cwd: SERVER_DIR,
      stdio: "inherit",
      shell: process.platform === "win32",
    });
    if (res.status !== 0) {
      console.error(`wrangler d1 execute failed with exit code ${res.status ?? 1}`);
      process.exit(res.status ?? 1);
    }
    console.log("Clean-reset completed successfully and all immutability triggers were restored.");
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

main();

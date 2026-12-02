#!/usr/bin/env node
// The restore drill: proves a backup can be brought back, without touching the live database.
//
//   node scripts/restore-drill.mjs <backup.json.gz>
//
// It makes an empty database on this computer, applies every migration, loads the backup into it,
// then checks that every table has exactly the rows the backup says it has, and that the books still
// open. Prints PASSED or FAILED with the reason. Run it after downloading a night's backup from
// Settings > Backups (the group's top admin sees them), at least once a quarter.
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { gunzipSync } from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";
import { backupToSql } from "./backup-sql.mjs";

const file = process.argv[2];
if (!file) {
  console.error("Usage: node scripts/restore-drill.mjs <backup.json.gz>");
  process.exit(1);
}
const root = fileURLToPath(new URL("..", import.meta.url));
const server = `${root}apps/server/`;
const require = createRequire(`${server}package.json`);
const { Miniflare } = await import(pathToFileURL(require.resolve("miniflare")).href);

const raw = readFileSync(file);
const backup = JSON.parse(file.endsWith(".gz") ? gunzipSync(raw).toString("utf8") : raw.toString("utf8"));
console.log(`Backup taken ${backup.at}: ${Object.keys(backup.tables).length} tables, ${backup.rows} rows.`);

const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: { DB: `restore-drill-${Date.now()}` } });
const failures = [];
try {
  const db = await mf.getD1Database("DB");
  // 1. An empty database with every migration, as a new production database would have.
  for (const name of readdirSync(`${server}migrations`).sort()) {
    for (const statement of readFileSync(`${server}migrations/${name}`, "utf8").split(/;\s*$/m).map((s) => s.replace(/--.*$/gm, "").trim()).filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }
  // 2. The backup loaded into it, statement by statement.
  const sql = backupToSql(backup).filter((s) => !s.startsWith("PRAGMA"));
  for (let i = 0; i < sql.length; i += 50) await db.batch(sql.slice(i, i + 50).map((s) => db.prepare(s)));
  // 3. Every table has the rows the backup has.
  for (const [name, t] of Object.entries(backup.tables)) {
    const got = await db.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).first().catch(() => null);
    if (!got) failures.push(`${name}: the table is missing after the migrations`);
    else if (Number(got.n) !== t.rows.length) failures.push(`${name}: ${got.n} rows, the backup has ${t.rows.length}`);
  }
  // 4. The records still read: companies, people and invoices.
  const companies = await db.prepare("SELECT COUNT(*) AS n FROM entities").first();
  const people = await db.prepare("SELECT COUNT(*) AS n FROM users").first();
  const invoices = await db.prepare("SELECT COUNT(*) AS n FROM invoices WHERE json_valid(data)").first();
  console.log(`Restored: ${companies.n} companies and units, ${people.n} people, ${invoices.n} invoices.`);
} catch (e) {
  failures.push(e instanceof Error ? e.message : String(e));
} finally {
  await mf.dispose();
}
if (failures.length) {
  console.log("FAILED:");
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
console.log("PASSED: every table came back with every row.");

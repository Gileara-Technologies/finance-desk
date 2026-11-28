#!/usr/bin/env node
// Load company settings, the catalogue, unit logos and people into D1.
//
//   node scripts/seed.mjs --local            # local dev database
//   node scripts/seed.mjs --remote           # the live database (owner, after wrangler login)
//   node scripts/seed.mjs --remote --approve name.gileara@gmail.com [more...] [--unit gileara] [--role staff]
//   node scripts/seed.mjs --remote --brands   # unit logos from seed/private/brands (seed/export-brands.py)
//   node scripts/seed.mjs --remote --remove name.gileara@gmail.com
//
// Reads seed/private/{settings.json,catalogue.json,icon.png} made by seed/export-catalogue.py.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const remote = args.includes("--remote");
if (!remote && !args.includes("--local")) {
  console.error("Say --local or --remote.");
  process.exit(2);
}
const take = (flag) => {
  const i = args.indexOf(flag);
  if (i < 0) return [];
  const out = [];
  for (let j = i + 1; j < args.length && !args[j].startsWith("--"); j++) out.push(args[j]);
  return out;
};
const approve = take("--approve");
const remove = take("--remove");
const brands = args.includes("--brands");

const FORMAT = /^[a-z][a-z0-9]*\.[a-z0-9]+@gmail\.com$/;
const unitArg = take("--unit")[0] || "afh";
const roleArg = take("--role")[0] || "admin";
function normalise(email) {
  const lower = email.trim().toLowerCase();
  const [local, domain] = lower.split("@");
  return domain === "gmail.com" ? `${local.split("+")[0].replaceAll(".", "")}@gmail.com` : lower;
}
const q = (s) => `'${String(s).replaceAll("'", "''")}'`;
const now = new Date().toISOString();
const sql = [];

if (brands) {
  // seed/private/brands/<unit>--<icon|logo>.png, made by seed/export-brands.py
  for (const file of readdirSync("seed/private/brands")) {
    const m = /^([a-z0-9-]+)--(icon|logo)\.png$/.exec(file);
    if (!m) continue;
    const data = readFileSync(`seed/private/brands/${file}`).toString("base64");
    sql.push(`INSERT INTO assets (entity_id, name, content_type, data) VALUES (${q(m[1])}, ${q(m[2])}, 'image/png', ${q(data)}) ON CONFLICT (entity_id, name) DO UPDATE SET content_type = excluded.content_type, data = excluded.data;`);
  }
} else if (!approve.length && !remove.length) {
  const dir = "seed/private";
  if (existsSync(`${dir}/settings.json`)) {
    sql.push(`INSERT INTO settings (entity_id, data, updated_at) VALUES ('gileara', ${q(readFileSync(`${dir}/settings.json`, "utf8"))}, ${q(now)}) ON CONFLICT (entity_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at;`);
  }
  if (existsSync(`${dir}/catalogue.json`)) {
    const c = JSON.parse(readFileSync(`${dir}/catalogue.json`, "utf8"));
    sql.push(`INSERT INTO catalogue (entity_id, items, source, updated_at) VALUES ('gileara', ${q(JSON.stringify(c.items))}, ${q(c.source || "")}, ${q(now)}) ON CONFLICT (entity_id) DO UPDATE SET items = excluded.items, source = excluded.source, updated_at = excluded.updated_at;`);
  }
  if (existsSync(`${dir}/icon.png`)) {
    sql.push(`INSERT INTO assets (entity_id, name, content_type, data) VALUES ('gileara', 'icon', 'image/png', ${q(readFileSync(`${dir}/icon.png`).toString("base64"))}) ON CONFLICT (entity_id, name) DO UPDATE SET data = excluded.data;`);
  }
}
for (const email of approve) {
  if (!FORMAT.test(email.trim().toLowerCase())) {
    console.error(`${email} is not in the name.company@gmail.com form. Not added.`);
    process.exit(1);
  }
  sql.push(`INSERT INTO users (email_norm, email, created_at) VALUES (${q(normalise(email))}, ${q(email.trim().toLowerCase())}, ${q(now)}) ON CONFLICT (email_norm) DO UPDATE SET active = 1;`);
  sql.push(`INSERT INTO memberships (email_norm, entity_id, role) VALUES (${q(normalise(email))}, ${q(unitArg)}, ${q(roleArg)}) ON CONFLICT (email_norm, entity_id) DO UPDATE SET role = excluded.role;`);
}
for (const email of remove) {
  sql.push(`DELETE FROM memberships WHERE email_norm = ${q(normalise(email))};`);
  sql.push(`DELETE FROM sessions WHERE email = ${q(email.trim().toLowerCase())};`);
}
if (!sql.length) {
  console.error("Nothing to seed. Run seed/export-catalogue.py first, or pass --approve.");
  process.exit(1);
}
const file = join(mkdtempSync(join(tmpdir(), "fd-seed-")), "seed.sql");
writeFileSync(file, sql.join("\n"));
execFileSync(process.platform === "win32" ? "npx.cmd" : "npx", ["wrangler", "d1", "execute", "finance-desk", remote ? "--remote" : "--local", "--file", file], {
  cwd: "apps/server",
  stdio: "inherit",
  shell: process.platform === "win32",
});
console.log(`Seeded ${sql.length} statement(s) ${remote ? "to the live database" : "locally"}.`);

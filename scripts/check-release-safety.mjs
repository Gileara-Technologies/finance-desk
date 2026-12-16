#!/usr/bin/env node
// Stops sandbox or local-only settings reaching production. Run by ci.yml, deploy-web.yml and
// release.yml; see docs/RELEASING.md.
//
//   node scripts/check-release-safety.mjs
//
// The top level of apps/server/wrangler.toml IS production: `wrangler deploy` with no --env.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PRODUCTION_URL = "https://centra.gileara.org";
// Folders and files that end up in what people run.
const SHIPPED = /^(apps\/(server\/src|web\/(src|public|index\.html|vite\.config\.ts)|desktop\/(src-tauri|ui|build-ui\.mjs))|packages\/[^/]+\/(src|assets))/;

/** Reads the part of TOML that wrangler.toml uses. Anything else throws, so the check fails closed. */
export function parseToml(text) {
  let at = 0;
  const fail = (what) => {
    throw new Error(`wrangler.toml line ${text.slice(0, at).split("\n").length}: ${what}`);
  };
  const skip = (newlines) => {
    const re = newlines ? /(?:\s|#[^\n]*)*/y : /(?:[ \t\r]|#[^\n]*)*/y;
    re.lastIndex = at;
    re.exec(text);
    at = re.lastIndex;
  };
  const take = (re) => {
    re.lastIndex = at;
    const m = re.exec(text);
    if (m) at = re.lastIndex;
    return m;
  };
  const key = () => {
    const parts = [];
    do {
      skip(false);
      const m = take(/"([^"\\\n]*)"|'([^'\n]*)'|([A-Za-z0-9_-]+)/y) ?? fail("expected a name");
      parts.push(m[1] ?? m[2] ?? m[3]);
      skip(false);
    } while (take(/\./y));
    return parts;
  };
  const value = () => {
    skip(false);
    if (text.startsWith('"""', at) || text.startsWith("'''", at)) fail("multi-line strings are not supported");
    let m;
    if ((m = take(/"(?:[^"\\\n]|\\.)*"/y))) return JSON.parse(m[0]);
    if ((m = take(/'([^'\n]*)'/y))) return m[1];
    if ((m = take(/true|false/y))) return m[0] === "true";
    if ((m = take(/[+-]?\d[\d_]*(?:\.\d+)?/y))) return Number(m[0].replaceAll("_", ""));
    if (take(/\[/y)) {
      const list = [];
      for (skip(true); !take(/\]/y); skip(true)) {
        list.push(value());
        skip(true);
        take(/,/y);
      }
      return list;
    }
    if (take(/\{/y)) {
      const table = {};
      for (skip(false); !take(/\}/y); skip(false)) {
        pair(table);
        skip(false);
        take(/,/y);
      }
      return table;
    }
    return fail("unsupported value");
  };
  const child = (table, name) => {
    if (!Object.hasOwn(table, name)) table[name] = {};
    const next = table[name];
    return Array.isArray(next) ? next[next.length - 1] : next;
  };
  const pair = (table) => {
    const path = key();
    if (!take(/=/y)) fail("expected =");
    const last = path.pop();
    path.reduce(child, table)[last] = value();
  };

  const root = {};
  let table = root;
  for (skip(true); at < text.length; skip(true)) {
    if (take(/\[\[/y)) {
      const path = key();
      if (!take(/\]\]/y)) fail("expected ]]");
      const last = path.pop();
      const parent = path.reduce(child, root);
      table = {};
      (parent[last] ??= []).push(table);
    } else if (take(/\[/y)) {
      const path = key();
      if (!take(/\]/y)) fail("expected ]");
      table = path.reduce(child, root);
    } else pair(table);
    skip(false);
    if (at < text.length && text[at] !== "\n") fail("unexpected text");
  }
  return root;
}

const databases = (c) => (c.d1_databases ?? []).flatMap((d) => [d.database_id, d.database_name, d.preview_database_id]).filter(Boolean);
const buckets = (c) => (c.r2_buckets ?? []).flatMap((b) => [b.bucket_name, b.preview_bucket_name]).filter(Boolean);
const routes = (c) => [...(c.routes ?? []), ...(c.route ? [c.route] : [])].map((r) => (typeof r === "string" ? r : r.pattern));
const hosts = (c) => (c.vars?.APP_URL ? [new URL(c.vars.APP_URL).host] : []);

function hasKey(value, name) {
  if (!value || typeof value !== "object") return false;
  return Object.hasOwn(value, name) || Object.values(value).some((v) => hasKey(v, name));
}

/** Every problem found, in plain words. `files` is [{ path, text }] for every tracked file. */
export function releaseProblems(files) {
  const problems = [];
  for (const { path } of files) {
    if (/(^|\/)\.dev\.vars(\..*)?$/.test(path)) problems.push(`${path} is committed. It holds local-only settings and secrets.`);
  }

  const toml = files.find((f) => f.path === "apps/server/wrangler.toml");
  if (!toml) return [...problems, "apps/server/wrangler.toml was not found."];
  const config = parseToml(toml.text);
  const { env = {}, ...production } = config;

  const environment = production.vars?.ENVIRONMENT;
  if (environment !== undefined && environment !== "production") problems.push(`Production sets ENVIRONMENT = "${environment}". Leave it unset.`);
  if (hasKey(config, "DEV_AUTH")) problems.push("wrangler.toml sets DEV_AUTH. It belongs only in a local .dev.vars file.");
  if (production.workers_dev !== false) problems.push("Production must say workers_dev = false.");
  if (production.vars?.APP_URL !== PRODUCTION_URL) problems.push(`Production APP_URL must be ${PRODUCTION_URL}.`);
  for (const name of [...databases(production), ...buckets(production)]) {
    if (/sandbox/i.test(name)) problems.push(`Production is bound to "${name}", a sandbox resource.`);
  }
  if (/sandbox|workers\.dev|localhost|127\.0\.0\.1/i.test(routes(production).join(" "))) problems.push("A production route points away from production.");
  for (const origin of String(production.vars?.ALLOWED_ORIGINS ?? "").split(",")) {
    if (/sandbox|workers\.dev|^http:\/\/(localhost|127\.0\.0\.1)/i.test(origin.trim())) problems.push(`Production allows requests from ${origin.trim()}.`);
  }

  const sandboxStrings = new Set();
  for (const [envName, other] of Object.entries(env)) {
    const label = `[env.${envName}]`;
    // Routes are inherited from the top level unless the environment sets its own.
    if (other.routes === undefined && other.route === undefined) problems.push(`${label} does not set routes, so it would take production's. Add routes = [].`);
    if (other.name === production.name) problems.push(`${label} has the same Worker name as production.`);
    if (other.vars?.ENVIRONMENT !== envName) problems.push(`${label} must set ENVIRONMENT = "${envName}".`);
    for (const [what, list] of [["database", databases], ["bucket", buckets], ["route", routes]]) {
      for (const shared of list(other).filter((v) => list(production).includes(v))) problems.push(`${label} shares the ${what} "${shared}" with production.`);
    }
    for (const value of [...databases(other), ...buckets(other), ...hosts(other)]) sandboxStrings.add(value);
  }

  for (const { path, text } of files) {
    if (!SHIPPED.test(path) || /\.test\.[cm]?[jt]sx?$/.test(path)) continue;
    for (const value of sandboxStrings) {
      if (text.includes(value)) problems.push(`${path} hardcodes "${value}", which belongs to the sandbox.`);
    }
  }
  return problems;
}

/** Every file git tracks, read from disk. */
export function trackedFiles(root) {
  const list = execFileSync("git", ["-C", root, "ls-files", "-z"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  return list.split("\0").filter(Boolean).flatMap((path) => {
    try {
      return [{ path, text: readFileSync(join(root, path), "utf8") }];
    } catch {
      return []; // deleted but not yet committed
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const files = trackedFiles(root);
  const problems = releaseProblems(files);
  if (problems.length) {
    console.error(`Release safety check FAILED:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`Release safety check passed (${files.length} tracked files).`);
}

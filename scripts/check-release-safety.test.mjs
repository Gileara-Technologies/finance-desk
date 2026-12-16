// node --test scripts/check-release-safety.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseToml, releaseProblems, trackedFiles } from "./check-release-safety.mjs";

const files = trackedFiles(join(fileURLToPath(new URL(".", import.meta.url)), ".."));
const real = files.find((f) => f.path === "apps/server/wrangler.toml").text.replaceAll("\r\n", "\n");

/** The repository with one thing changed. */
const withToml = (from, to) => {
  assert.ok(real.includes(from), `wrangler.toml no longer has ${from}`);
  return releaseProblems([{ path: "apps/server/wrangler.toml", text: real.replace(from, () => to) }]);
};
const fails = (problems, words) => assert.ok(problems.some((p) => words.test(p)), `${words} not in: ${problems.join(" | ") || "(no problems)"}`);

test("the repository as it stands passes", () => {
  assert.deepEqual(releaseProblems(files), []);
});

test("reads the production and sandbox blocks apart", () => {
  const config = parseToml(real);
  assert.equal(config.d1_databases[0].database_name, "finance-desk");
  assert.equal(config.env.sandbox.d1_databases[0].database_name, "finance-desk-sandbox");
  assert.equal(config.routes.length, 2);
  assert.throws(() => parseToml('a = """x"""'));
  assert.throws(() => parseToml("a = 1 b = 2"));
});

test("catches sandbox settings in production", () => {
  fails(withToml('[vars]\n', '[vars]\nENVIRONMENT = "sandbox"\n'), /ENVIRONMENT/);
  fails(withToml('[vars]\n', '[vars]\nDEV_AUTH = "1"\n'), /DEV_AUTH/);
  fails(withToml("workers_dev = false", "workers_dev = true"), /workers_dev/);
  fails(withToml('APP_URL = "https://centra.gileara.org"', 'APP_URL = "https://finance-desk-sandbox.gileara.workers.dev"'), /APP_URL/);
  fails(withToml('database_id = "309bdeba-bf63-4c81-a101-55dda3273b93"', 'database_id = "e6f07ad0-2ec7-4c12-b69c-7e592452cb5d"'), /shares the database/);
  fails(withToml('bucket_name = "centra-files"\n', 'bucket_name = "centra-files-sandbox"\n'), /sandbox resource/);
  fails(withToml("routes = []", 'routes = [{ pattern = "centra.gileara.org", custom_domain = true }]'), /shares the route/);
  fails(withToml("routes = []", ""), /does not set routes/);
});

test("catches a committed .dev.vars and a hardcoded sandbox address", () => {
  fails(releaseProblems([...files, { path: "apps/server/.dev.vars", text: "" }]), /is committed/);
  fails(releaseProblems([...files, { path: "apps/web/src/x.ts", text: 'fetch("https://finance-desk-sandbox.gileara.workers.dev/api")' }]), /hardcodes/);
});

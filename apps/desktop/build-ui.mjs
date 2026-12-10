// Builds the pages for the desktop app or for the web.
//
//   node build-ui.mjs                 desktop: writes ui/core.js and ui/config.js in place, and
//                                     copies the new app (apps/web/dist) to ui/next/
//   node build-ui.mjs --web <dir>     web: copies ui/ to <dir> with a web config.js, core.js,
//                                     the new app at next/ and _headers (security headers)
//
// core.js bundles @finance-desk/core (maths + PDF) for the browser as window.FinanceCore.
//
//   FD_SERVER       desktop only; default https://storage.gileara.org
//   FD_DEV_AUTH=1   desktop only; shows the local developer sign-in (localhost server only)
import { build } from "esbuild";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const ui = resolve(here, "ui");
const pkg = JSON.parse(readFileSync(resolve(here, "package.json"), "utf8"));
const webIndex = process.argv.indexOf("--web");
const web = webIndex !== -1;
const out = web ? resolve(process.cwd(), process.argv[webIndex + 1] || "public") : ui;

if (web) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  // Generated desktop files are rebuilt below for the web.
  cpSync(ui, out, { recursive: true, filter: (src) => !/[\\/](config|core)\.js$/.test(src) });
}

await build({
  stdin: {
    contents: 'export * from "@finance-desk/core"; export { renderInvoicePdf } from "@finance-desk/core/pdf"; export { renderExpenseForm } from "@finance-desk/core/expform"; export { renderDocPdf } from "@finance-desk/core/docpdf"; export { qrSvg } from "@finance-desk/core/qr";',
    resolveDir: here,
    loader: "ts",
  },
  bundle: true,
  format: "iife",
  globalName: "FinanceCore",
  platform: "browser",
  target: "es2022",
  minify: true,
  outfile: resolve(out, "core.js"),
  logLevel: "info",
});

let config;
if (web) {
  // The web app talks to the server it is served from, with the session in an HttpOnly cookie.
  config = { server: "", version: pkg.version, devAuth: false, platform: "web" };
} else {
  const server = (process.env.FD_SERVER || "https://storage.gileara.org").replace(/\/$/, "");
  const devAuth = process.env.FD_DEV_AUTH === "1" && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(server);
  config = { server, version: pkg.version, devAuth, platform: "desktop" };
}
writeFileSync(resolve(out, "config.js"), `window.FINANCE_DESK_CONFIG = ${JSON.stringify(config, null, 2)};\n`);
console.log("config:", config);

// The official expenditure form template (unbranded) ships with the app.
copyFileSync(resolve(here, "../../packages/core/assets/expenditure-form.pdf"), resolve(out, "expenditure-form.pdf"));

if (web) {
  // Security headers for every page (Cloudflare Workers static assets read _headers).
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "font-src 'self' data:",
    "object-src 'none'",
    "frame-src 'self' blob:",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
  writeFileSync(
    resolve(out, "_headers"),
    [
      "/*",
      `  Content-Security-Policy: ${csp}`,
      "  Strict-Transport-Security: max-age=31536000; includeSubDomains",
      "  X-Content-Type-Options: nosniff",
      "  X-Frame-Options: DENY",
      "  Referrer-Policy: same-origin",
      "  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()",
      "  Cross-Origin-Opener-Policy: same-origin",
      "/boot.js",
      "  Cache-Control: no-cache",
      "/next/boot.js",
      "  Cache-Control: no-cache",
      "/changelog.json",
      "  Cache-Control: no-cache",
      "/config.js",
      "  Cache-Control: no-cache",
      "/next/index.html",
      "  Cache-Control: no-cache",
      "/next/assets/*",
      "  Cache-Control: public, max-age=31536000, immutable",
      "",
    ].join("\n"),
  );
  console.log("web app written to", out);
}

// The new React app (apps/web, docs/UPGRADE-PLAN.md) lives at next/ beside the old pages, on the
// web and in the desktop app. Centra's home and HR are there, so the desktop cannot ship without it.
const next = resolve(here, "../web/dist");
rmSync(resolve(out, "next"), { recursive: true, force: true });
if (existsSync(resolve(next, "index.html"))) {
  cpSync(next, resolve(out, "next"), { recursive: true });
  const boot = existsSync(resolve(next, "boot.js")) ? resolve(next, "boot.js") : resolve(here, "../web/public/boot.js");
  if (existsSync(boot)) copyFileSync(boot, resolve(out, "boot.js"));
  console.log("new app copied to", resolve(out, "next"));
} else if (web) {
  console.warn("apps/web/dist is missing: run pnpm --filter @finance-desk/web build first; /next/ will not be served");
} else {
  console.error("apps/web/dist is missing: run pnpm --filter @finance-desk/web build first");
  process.exit(1);
}

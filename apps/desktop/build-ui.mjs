// Bundles @finance-desk/core (maths + PDF) for the webview as window.FinanceCore and
// writes ui/config.js from the environment.
//
//   FD_SERVER            default https://storage.gileara.org
//   FD_DEV_AUTH=1        show the local developer sign-in (only with a localhost server)
import { build } from "esbuild";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";

const here = new URL(".", import.meta.url);
const pkg = JSON.parse(readFileSync(new URL("package.json", here), "utf8"));

await build({
  stdin: {
    contents: 'export * from "@finance-desk/core"; export { renderInvoicePdf } from "@finance-desk/core/pdf"; export { renderExpenseForm } from "@finance-desk/core/expform";',
    resolveDir: new URL(".", here).pathname.replace(/^\/([A-Za-z]:)/, "$1"),
    loader: "ts",
  },
  bundle: true,
  format: "iife",
  globalName: "FinanceCore",
  platform: "browser",
  target: "es2022",
  minify: true,
  outfile: new URL("ui/core.js", here).pathname.replace(/^\/([A-Za-z]:)/, "$1"),
  logLevel: "info",
});

const server = (process.env.FD_SERVER || "https://storage.gileara.org").replace(/\/$/, "");
const devAuth = process.env.FD_DEV_AUTH === "1" && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(server);
const config = {
  server,
  version: pkg.version,
  devAuth,
};
writeFileSync(new URL("ui/config.js", here), `window.FINANCE_DESK_CONFIG = ${JSON.stringify(config, null, 2)};\n`);
console.log("config:", config);

// The official expenditure form template (unbranded) ships with the app.
copyFileSync(new URL("../../packages/core/assets/expenditure-form.pdf", here), new URL("ui/expenditure-form.pdf", here));

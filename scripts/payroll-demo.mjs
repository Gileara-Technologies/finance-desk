#!/usr/bin/env node
// Sets up the Paystack payroll demo on the SANDBOX only: a made-up company with made-up staff and a
// payroll that HR has already prepared, so the pay run can be tried end to end with Paystack's test key.
//
//   node scripts/payroll-demo.mjs --finance a.name@gmail.com b.name@gmail.com --hr c.name@gmail.com
//   node scripts/payroll-demo.mjs --local --finance a.name@gmail.com b.name@gmail.com --hr c.name@gmail.com
//
// - Two finance people are needed: the person who makes the pay run cannot give the finance approval.
// - Everyone named here is the people you choose, never real staff. The staff in the payroll are invented.
// - The demo is its own company, paid with Gileara's Paystack test key (test keys only).
// - It writes to the sandbox database (finance-desk-sandbox) and refuses anything else. Run it again
//   to put the demo back as it was; it never touches another company.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const local = args.includes("--local");
const take = (flag) => {
  const i = args.indexOf(flag);
  if (i < 0) return [];
  const out = [];
  for (let j = i + 1; j < args.length && !args[j].startsWith("--"); j++) out.push(args[j]);
  return out;
};
const finance = take("--finance");
const hr = take("--hr");
if (finance.length < 2 || hr.length < 1) {
  console.error("Name two finance people and one HR person: --finance a@gmail.com b@gmail.com --hr c@gmail.com");
  process.exit(2);
}
const norm = (email) => {
  const lower = email.trim().toLowerCase();
  const [l, d] = lower.split("@");
  return d === "gmail.com" ? `${l.split("+")[0].replaceAll(".", "")}@gmail.com` : lower;
};
const q = (s) => `'${String(s).replaceAll("'", "''")}'`;
const now = new Date().toISOString();
const prev = new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1);
const month = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`;
const ID = "demo-payroll";

// Invented people. Gross, SSNIT 5.5% of basic, PAYE and net are worked out the same way Centra does.
const people = [
  ["Akua Demo", "DEMO-001", 6200, 800],
  ["Kwabena Demo", "DEMO-002", 4800, 500],
  ["Efua Demo", "DEMO-003", 7500, 1000],
  ["Yaw Demo", "DEMO-004", 3900, 400],
  ["Abena Demo", "DEMO-005", 5400, 600],
];
const paye = (taxable) => {
  const bands = [[490, 0], [110, 0.05], [130, 0.1], [3166.67, 0.175], [16000, 0.25], [30520, 0.3], [Infinity, 0.35]];
  let left = taxable;
  let tax = 0;
  for (const [w, r] of bands) {
    const part = Math.min(left, w);
    if (part <= 0) break;
    tax += part * r;
    left -= part;
  }
  return tax;
};
const f = (n) => (Math.round(n * 100) / 100).toFixed(2);
const lines = people.map(([employee, staffId, basic, allowances]) => {
  const gross = basic + allowances;
  const ssnitEmployee = basic * 0.055;
  const p = paye(gross - ssnitEmployee);
  return { employee, staffId, tin: `DEMO-TIN-${staffId.slice(-3)}`, ssnitNo: `DEMO-SSNIT-${staffId.slice(-3)}`, basic: f(basic), allowances: f(allowances), gross: f(gross), ssnitEmployee: f(ssnitEmployee), ssnitEmployer: f(basic * 0.13), paye: f(p), other: "0.00", net: f(gross - ssnitEmployee - p) };
});
const sum = (k) => lines.reduce((s, l) => s + Number(l[k]), 0);
const totals = { employees: lines.length, gross: f(sum("gross")), ssnitEmployee: f(sum("ssnitEmployee")), ssnitEmployer: f(sum("ssnitEmployer")), paye: f(sum("paye")), net: f(sum("net")) };

const sql = [
  // Its own company, so its payroll and books stay apart from every real company. Its id starts with
  // "demo-", so it pays with Gileara's Paystack test key (never a live key).
  `INSERT OR IGNORE INTO entities (id, parent_id, kind, name, legal_name, prefix, sort, created_at) VALUES (${q(ID)}, 'afh', 'subsidiary', 'Demo Payroll', 'Demo Payroll Limited', 'DPR', 99, ${q(now)});`,
  `UPDATE entities SET parent_id = 'afh', kind = 'subsidiary', legal_name = 'Demo Payroll Limited' WHERE id = ${q(ID)};`,
  // Start the demo clean: no earlier pay run, payment or posted payroll for this company.
  `DELETE FROM pay_run_lines WHERE run_id IN (SELECT id FROM pay_runs WHERE entity_id = ${q(ID)});`,
  `DELETE FROM pay_runs WHERE entity_id = ${q(ID)};`,
  `DELETE FROM payout_accounts WHERE entity_id = ${q(ID)};`,
  `DELETE FROM payroll_drafts WHERE entity_id = ${q(ID)};`,
];
for (const email of [...finance, ...hr]) sql.push(`INSERT INTO users (email_norm, email, name, created_at) VALUES (${q(norm(email))}, ${q(email)}, '', ${q(now)}) ON CONFLICT DO NOTHING;`);
for (const email of finance) sql.push(`INSERT OR REPLACE INTO memberships (email_norm, entity_id, role) VALUES (${q(norm(email))}, ${q(ID)}, 'finance');`);
for (const email of hr) {
  // Signing in needs a company role, so the HR officer gets the lowest one, plus the HR officer role.
  sql.push(`INSERT OR IGNORE INTO memberships (email_norm, entity_id, role) VALUES (${q(norm(email))}, ${q(ID)}, 'viewer');`);
  sql.push(`INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at) SELECT ${q(norm(email))}, ${q(ID)}, 'hr', 'officer', 'payroll-demo', ${q(now)} WHERE NOT EXISTS (SELECT 1 FROM module_roles WHERE email_norm = ${q(norm(email))} AND entity_id = ${q(ID)} AND module = 'hr');`);
}
sql.push(`INSERT INTO payroll_drafts (id, entity_id, month, lines, totals, warnings, prepared_by, prepared_at) VALUES (${q(crypto.randomUUID())}, ${q(ID)}, ${q(month)}, ${q(JSON.stringify(lines))}, ${q(JSON.stringify(totals))}, '[]', ${q(hr[0])}, ${q(now)});`);

if (args.includes("--print")) {
  console.log(sql.join("\n"));
  process.exit(0);
}
const dir = mkdtempSync(join(tmpdir(), "payroll-demo-"));
const file = join(dir, "demo.sql");
writeFileSync(file, sql.join("\n") + "\n");
const database = local ? ["finance-desk", "--local"] : ["finance-desk-sandbox", "--remote", "--env", "sandbox"];
execFileSync(process.platform === "win32" ? "npx.cmd" : "npx", ["wrangler", "d1", "execute", ...database, "--file", file], { stdio: "inherit", cwd: "apps/server", shell: process.platform === "win32" });
console.log(`\nDemo ready: Demo Payroll Limited, ${month}, ${lines.length} invented staff, net pay GHS ${totals.net}.`);
console.log("Next: switch to Demo Payroll, HR prepares or Finance posts, add payout accounts with Paystack test numbers, approve, send.");

#!/usr/bin/env node
// Fails if anything that looks like real company or client data is committed.
// Generic patterns catch Ghana TINs, phone and wallet numbers, and long account numbers.
// Exact strings can be added in scripts/scan.local.txt (gitignored) or the
// FINANCE_DESK_SCAN env var (one per line; a CI secret), so the strings themselves
// never enter the repo.
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const files = execSync("git ls-files --cached --others --exclude-standard", { encoding: "utf8" })
  .split("\n")
  .filter(Boolean)
  .filter((f) => !/\.(png|ico|icns|jpg|jpeg|webp|pdf|lock)$/i.test(f) && !f.includes("pnpm-lock.yaml") && f !== "LICENSE");

const generic = [
  { name: "Ghana TIN", re: /\b[CPG]00\d{8}\b/g },
  { name: "Ghana phone", re: /\+233\s?\d{2}\s?\d{3}\s?\d{4}\b/g },
  { name: "Ghana mobile number", re: /\b0[235]\d\s?\d{3}\s?\d{4}\b/g },
  { name: "long account number", re: /\b\d{12,16}\b/g },
];

// Made-up values used in tests and examples.
const allowed = [/^\+233\s?20\s?000\s?000\d$/, /^\+2332000000\d\d$/, /^020\s?000\s?000\d$/, /^0200000003$/, /^9990001112223$/, /^X0000000001$/, /^0{11,}\d?$/, /^2332000000\d\d$/];

const exact = [];
if (existsSync("scripts/scan.local.txt")) exact.push(...readFileSync("scripts/scan.local.txt", "utf8").split("\n"));
if (process.env.FINANCE_DESK_SCAN) exact.push(...process.env.FINANCE_DESK_SCAN.split("\n"));
const exactClean = exact.map((s) => s.trim()).filter((s) => s.length >= 5);

let problems = 0;
for (const file of files) {
  if (file === "scripts/scan.local.txt") continue;
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  for (const { name, re } of generic) {
    for (const m of text.matchAll(re)) {
      if (allowed.some((a) => a.test(m[0]))) continue;
      const line = text.slice(0, m.index).split("\n").length;
      console.error(`${file}:${line}: looks like a ${name}`);
      problems++;
    }
  }
  for (const s of exactClean) {
    if (text.includes(s)) {
      console.error(`${file}: contains a listed private string`);
      problems++;
    }
  }
}
if (problems) {
  console.error(`\n${problems} possible company-data leak(s). Remove them before committing.`);
  process.exit(1);
}
console.log(`Scanned ${files.length} files: no company data found.`);

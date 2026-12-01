// Turns a Centra backup (the JSON inside a .json.gz from Settings > Backups) into SQL that loads
// it into a database that already has Centra's tables (all migrations applied).
// Used by scripts/restore-backup.mjs and by the restore test.

const quote = (v) => {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "NULL";
  if (typeof v === "boolean") return v ? "1" : "0";
  return `'${String(v).replace(/'/g, "''")}'`;
};

/** One statement per line. Tables are emptied first, then filled in the order they were saved. */
export function backupToSql(backup) {
  if (!backup || backup.format !== "centra-backup") throw new Error("This is not a Centra backup");
  const names = Object.keys(backup.tables).filter((n) => /^[A-Za-z0-9_]+$/.test(n));
  const out = ["PRAGMA defer_foreign_keys = true;"];
  for (const name of [...names].reverse()) out.push(`DELETE FROM "${name}";`);
  for (const name of names) {
    const { columns, rows } = backup.tables[name];
    if (!columns.every((c) => /^[A-Za-z0-9_]+$/.test(c))) throw new Error(`Unexpected column name in ${name}`);
    const cols = columns.map((c) => `"${c}"`).join(", ");
    for (const r of rows) out.push(`INSERT INTO "${name}" (${cols}) VALUES (${r.map(quote).join(", ")});`);
  }
  return out;
}

// Export to Excel (CSV), the same files the old pages wrote: Excel opens them as they are, and the
// desktop saves them under Documents/FinanceDesk/<unit path>/Exports.
import type { Unit } from "@finance-desk/contracts";
import { desktop, saveBlob } from "./platform";

export type Cell = string | number | boolean | null | undefined;

/**
 * Rows to CSV text that Excel opens as-is: commas, quotes and line breaks are quoted, lines end in
 * CRLF, and a text cell that starts like a formula (=, +, -, @) gets a leading apostrophe so a
 * spreadsheet shows it instead of running it. Numbers are left as numbers.
 */
export function toCsv(headers: string[], rows: Cell[][]): string {
  const cell = (value: Cell) => {
    if (value === null || value === undefined) return "";
    if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
    if (typeof value === "boolean") return value ? "Yes" : "No";
    let text = String(value);
    const numeric = /^-?\d+(\.\d+)?$/.test(text);
    if (!numeric && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) || /^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return `${[headers, ...rows].map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}

/** "Tracker-GTC-2026-12-04.csv": what it is, the unit's prefix unless it spans the group, and today. */
export function exportName(what: string, prefix: string, date: string): string {
  const clean = (t: string) => String(t || "").replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return `${[clean(what) || "Export", clean(prefix), clean(date)].filter(Boolean).join("-").slice(0, 76)}.csv`;
}

/** The desktop folder for a unit's files of one kind: the last three names below the group, then the kind. */
export function folderFor(unit: Pick<Unit, "name" | "path"> | null | undefined, kind: string): string[] {
  const names = unit?.path?.length ? unit.path : [unit?.name || "Unassigned"];
  const below = names.length > 1 ? names.slice(1) : names;
  const clean = below.map((n) => String(n).replace(/[^\p{L}\p{N} &\-_,'()]/gu, "").slice(0, 60).trim() || "Unit");
  return [...clean.slice(-3), kind];
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * Save rows as a CSV and say where it went. A group-wide export (every unit the person can see) is
 * not named after the unit they are in.
 */
export async function exportCsv(what: string, headers: string[], rows: Cell[][], { unit, groupWide = false }: { unit?: Unit | null; groupWide?: boolean } = {}): Promise<string> {
  const name = exportName(what, unit && !groupWide ? unit.prefix : "", today());
  const where = await saveBlob(new Blob([toCsv(headers, rows)], { type: "text/csv" }), name, folderFor(unit, "Exports"));
  return desktop ? `Saved and opened ${where}.` : `Downloaded ${name}. It opens in Excel.`;
}

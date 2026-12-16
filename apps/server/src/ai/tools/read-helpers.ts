// Shared types and formatting helpers for Stage 1 (T0) read-only AI tools.
// Every read tool enforces: whitelisted fields, hard row cap (default 10), totalCount + truncated flag,
// server-formatted currency strings (GHS default), and touchesVault: false at the type level.
import { fromPesewas } from "../../receipts";
import type { AgentRuntimeContext } from "../context";
import type { ReadTool, ToolExecutionResult } from "../types";

export const DEFAULT_ROW_CAP = 10;
export const MAX_ROW_CAP = 10;

export interface Stage1ReadTool extends ReadTool {
  readonly tier: "T0";
  readonly stage: 1;
  readonly touchesVault: false;
  readonly fields: readonly string[];
}

export interface CappedResult<T> {
  items: T[];
  count: number;
  totalCount: number;
  truncated: boolean;
}

export function cleanLimit(raw: unknown, fallback = DEFAULT_ROW_CAP): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.max(1, Math.floor(n)), MAX_ROW_CAP);
}

export function cleanQuery(raw: unknown, maxLen = 80): string {
  return typeof raw === "string" ? raw.trim().slice(0, maxLen) : "";
}

export function cleanLower(raw: unknown, maxLen = 80): string {
  return cleanQuery(raw, maxLen).toLowerCase();
}

export function capRows<T>(rows: readonly T[], limit = DEFAULT_ROW_CAP): CappedResult<T> {
  const cap = cleanLimit(limit);
  const items = rows.slice(0, cap);
  return {
    items,
    count: items.length,
    totalCount: rows.length,
    truncated: rows.length > items.length,
  };
}

/** Server-formatted currency string, defaulting to GHS (e.g. "GHS 1,234.50"). */
export function formatMoney(amount: string | number | null | undefined, currency = "GHS"): string {
  const ccy = (currency || "GHS").trim().toUpperCase();
  if (amount === null || amount === undefined || amount === "") return `${ccy} 0.00`;
  const cleaned = typeof amount === "number" ? amount : Number(String(amount).replaceAll(",", "").trim());
  if (!Number.isFinite(cleaned)) return `${ccy} 0.00`;
  const sign = cleaned < 0 ? "-" : "";
  const formatted = Math.abs(cleaned).toLocaleString("en-GB", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}${ccy} ${formatted}`;
}

/** Format an integer pesewa/minor-unit value as a server-formatted currency string. */
export function formatPesewas(pesewas: number | null | undefined, currency = "GHS"): string {
  return formatMoney(fromPesewas(Number(pesewas ?? 0)), currency);
}

export function readOk(
  tool: string,
  label: string,
  summary: string,
  data: Record<string, unknown>,
): ToolExecutionResult {
  return {
    trace: { tool, label, summary, ok: true },
    data,
  };
}

export function readDenied(tool: string, label: string, message: string): ToolExecutionResult {
  return {
    trace: { tool, label, summary: message, ok: false },
    data: { ok: false, code: "forbidden", message },
  };
}

export function readError(tool: string, label: string, code: string, message: string): ToolExecutionResult {
  return {
    trace: { tool, label, summary: message, ok: false },
    data: { ok: false, code, message },
  };
}

export function isValidIsoDate(raw: unknown): raw is string {
  return typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim());
}

export function isValidMonth(raw: unknown): raw is string {
  return typeof raw === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw.trim());
}

export type ReadToolRunner = (ctx: AgentRuntimeContext, args: Record<string, unknown>) => Promise<ToolExecutionResult>;

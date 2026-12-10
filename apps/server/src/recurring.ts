// Recurring invoices: retainers and subscriptions. An invoice is the pattern; on each date the
// nightly job makes a new invoice with the same client, lines and terms, dated that day.
//
// - "Make a draft" leaves it for finance to check and issue; "Issue it" issues it at once, in
//   the name of the person who set the schedule, if they still have the finance role.
// - Finance is told either way. A month that is closed, or a pattern that can no longer be
//   issued, leaves a draft and the reason on the schedule.
// - Dates keep to the start date's day: from 31 January, the next are 28 February, 31 March...
import { InvoiceError, isoToday, parseDate } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { notify, peopleWithRoles } from "./notify";
import { Store } from "./store";
import { Tree, accessFor, atLeast } from "./units";

const EVERY = { month: 1, quarter: 3, year: 12 } as const;
type Every = keyof typeof EVERY;
const EVERY_LABEL: Record<Every, string> = { month: "Every month", quarter: "Every quarter", year: "Every year" };
/** At most this many missed dates are caught up in one night. */
const CATCH_UP = 12;

interface Row {
  id: string;
  entity_id: string;
  source_invoice_id: string;
  every: Every;
  starts_on: string;
  next_on: string;
  ends_on: string | null;
  auto_issue: number;
  active: number;
  last_run_on: string | null;
  last_invoice_id: string | null;
  last_error: string;
  runs: number;
  created_by: string;
  created_at: string;
}

/** The start date moved on by `n` periods, keeping its day where the month has it. */
export function nthDate(start: string, every: Every, n: number): string {
  const [y, m, d] = start.split("-").map(Number);
  const months = m - 1 + EVERY[every] * n;
  const year = y + Math.floor(months / 12);
  const month = months % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

async function shape(env: Env, rows: Row[]) {
  const ids = [...new Set(rows.flatMap((r) => [r.source_invoice_id, r.last_invoice_id || ""]).filter(Boolean))];
  const info = new Map<string, { number: string | null; client: string; gross: string; status: string }>();
  if (ids.length) {
    const { results } = await env.DB.prepare(`SELECT id, number, status, json_extract(data, '$.client.name') AS client, json_extract(data, '$.totals.gross') AS gross FROM invoices WHERE id IN (${ids.map(() => "?").join(",")})`)
      .bind(...ids)
      .all<{ id: string; number: string | null; status: string; client: string | null; gross: string | null }>();
    for (const r of results) info.set(r.id, { number: r.number, client: r.client || "", gross: r.gross || "", status: r.status });
  }
  return rows.map((r) => ({
    id: r.id,
    sourceInvoiceId: r.source_invoice_id,
    sourceNumber: info.get(r.source_invoice_id)?.number || "",
    client: info.get(r.source_invoice_id)?.client || "",
    amount: info.get(r.source_invoice_id)?.gross || "",
    every: r.every,
    everyLabel: EVERY_LABEL[r.every],
    startsOn: r.starts_on,
    nextOn: r.active ? r.next_on : null,
    endsOn: r.ends_on,
    autoIssue: Boolean(r.auto_issue),
    active: Boolean(r.active),
    lastRunOn: r.last_run_on,
    lastInvoiceId: r.last_invoice_id,
    lastNumber: r.last_invoice_id ? info.get(r.last_invoice_id)?.number || "a draft" : "",
    lastError: r.last_error,
    runs: r.runs,
    createdBy: r.created_by,
  }));
}

const COLUMNS = "id, entity_id, source_invoice_id, every, starts_on, next_on, ends_on, auto_issue, active, last_run_on, last_invoice_id, last_error, runs, created_by, created_at";

export async function listRecurring(env: Env, unitId: string) {
  const { results } = await env.DB.prepare(`SELECT ${COLUMNS} FROM recurring_invoices WHERE entity_id = ? ORDER BY active DESC, next_on`).bind(unitId).all<Row>();
  return { schedules: await shape(env, results) };
}

function parseEvery(v: unknown): Every {
  const e = String(v || "month") as Every;
  if (!(e in EVERY)) throw new InvoiceError("Choose how often: every month, quarter or year");
  return e;
}

export async function addRecurring(env: Env, unitId: string, body: Record<string, unknown>, by: string) {
  const sourceId = String(body.sourceInvoiceId || "");
  const source = await env.DB.prepare("SELECT id, status, json_extract(data, '$.lines') AS lines FROM invoices WHERE id = ? AND entity_id = ?").bind(sourceId, unitId).first<{ id: string; status: string; lines: string | null }>();
  if (!source) throw new InvoiceError("Choose the invoice to repeat", 404);
  if (source.status === "void") throw new InvoiceError("A void invoice cannot be repeated", 409);
  if (!source.lines || source.lines === "[]") throw new InvoiceError("The invoice has no lines to repeat", 409);
  const every = parseEvery(body.every);
  const startsOn = parseDate(body.startOn, "First date");
  if (startsOn < isoToday()) throw new InvoiceError("The first date cannot be in the past");
  const endsOn = body.endsOn ? parseDate(body.endsOn, "Last date") : null;
  if (endsOn && endsOn < startsOn) throw new InvoiceError("The last date must be after the first");
  const dup = await env.DB.prepare("SELECT 1 FROM recurring_invoices WHERE source_invoice_id = ? AND active = 1").bind(sourceId).first();
  if (dup) throw new InvoiceError("This invoice is already repeating. Change that schedule instead.", 409);
  const id = crypto.randomUUID();
  await env.DB.prepare(`INSERT INTO recurring_invoices (id, entity_id, source_invoice_id, every, starts_on, next_on, ends_on, auto_issue, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, unitId, sourceId, every, startsOn, startsOn, endsOn, body.autoIssue ? 1 : 0, by, nowIso())
    .run();
  const { schedules } = await listRecurring(env, unitId);
  return schedules.find((s) => s.id === id)!;
}

export async function updateRecurring(env: Env, unitId: string, id: string, body: Record<string, unknown>) {
  const row = await env.DB.prepare(`SELECT ${COLUMNS} FROM recurring_invoices WHERE id = ? AND entity_id = ?`).bind(id, unitId).first<Row>();
  if (!row) throw new InvoiceError("No such schedule", 404);
  const active = "active" in body ? (body.active ? 1 : 0) : row.active;
  const endsOn = "endsOn" in body ? (body.endsOn ? parseDate(body.endsOn, "Last date") : null) : row.ends_on;
  if (endsOn && endsOn < row.next_on && active) throw new InvoiceError("The last date is before the next invoice. Stop the schedule instead.");
  const autoIssue = "autoIssue" in body ? (body.autoIssue ? 1 : 0) : row.auto_issue;
  await env.DB.prepare("UPDATE recurring_invoices SET active = ?, ends_on = ?, auto_issue = ? WHERE id = ?").bind(active, endsOn, autoIssue, id).run();
  const { schedules } = await listRecurring(env, unitId);
  return schedules.find((s) => s.id === id)!;
}

/** Make the invoice for one due date. Returns its id and any reason it was left as a draft. */
async function makeOne(env: Env, tree: Tree, row: Row, on: string): Promise<{ id: string; number: string | null; note: string }> {
  const store = new Store(env, tree, row.entity_id);
  const draft = await store.copy(row.source_invoice_id, on);
  if (!row.auto_issue) return { id: draft.id, number: null, note: "" };
  const access = await accessFor(env, tree, row.created_by);
  if (!atLeast(access.get(row.entity_id), "finance")) return { id: draft.id, number: null, note: "Left as a draft: the person who set the schedule no longer has the finance role here." };
  try {
    const issued = await store.issue(draft.id, row.created_by);
    return { id: draft.id, number: issued.number, note: "" };
  } catch (error) {
    return { id: draft.id, number: null, note: `Left as a draft: ${(error as Error).message}` };
  }
}

/** Run one schedule for every date that has come, up to today. */
async function runSchedule(env: Env, tree: Tree, row: Row, today: string, force = false): Promise<{ made: number; numbers: string[]; note: string }> {
  let runs = row.runs;
  let next = row.next_on;
  let made = 0;
  let note = "";
  let lastId = row.last_invoice_id;
  const numbers: string[] = [];
  while ((next <= today || (force && made === 0)) && made < CATCH_UP && (!row.ends_on || next <= row.ends_on)) {
    const on = next > today ? today : next;
    const one = await makeOne(env, tree, row, on);
    lastId = one.id;
    if (one.number) numbers.push(one.number);
    if (one.note) note = one.note;
    made += 1;
    runs += 1;
    next = nthDate(row.starts_on, row.every, runs);
  }
  const ended = Boolean(row.ends_on && next > row.ends_on);
  await env.DB.prepare("UPDATE recurring_invoices SET next_on = ?, runs = ?, last_run_on = ?, last_invoice_id = ?, last_error = ?, active = ? WHERE id = ?")
    .bind(next, runs, made ? today : row.last_run_on, lastId, made ? note : row.last_error, ended ? 0 : row.active, row.id)
    .run();
  if (made) {
    const finance = await peopleWithRoles(env, tree, row.entity_id, ["finance", "admin"]);
    const title = numbers.length
      ? `Recurring invoice${numbers.length === 1 ? "" : "s"} ${numbers.join(", ")} issued`
      : `${made === 1 ? "A recurring invoice is" : `${made} recurring invoices are`} ready as draft${made === 1 ? "" : "s"}`;
    await notify(env, finance, { unitId: row.entity_id, kind: "invoice", recordId: lastId || undefined, title, body: note || (numbers.length ? "Email it to the client from the invoice." : "Check it and issue it."), link: "/next/finance/invoices" }, "");
  }
  return { made, numbers, note };
}

/** The nightly job: every active schedule whose next date has come. */
export async function runDueRecurring(env: Env, today = isoToday()) {
  const { results } = await env.DB.prepare(`SELECT ${COLUMNS} FROM recurring_invoices WHERE active = 1 AND next_on <= ?`).bind(today).all<Row>();
  if (!results.length) return { schedules: 0, made: 0 };
  const tree = await Tree.load(env);
  let made = 0;
  for (const row of results) {
    try {
      made += (await runSchedule(env, tree, row, today)).made;
    } catch (error) {
      console.error("recurring failed", row.id, error);
      await env.DB.prepare("UPDATE recurring_invoices SET last_error = ? WHERE id = ?").bind(String((error as Error).message || "Could not make the invoice").slice(0, 300), row.id).run();
    }
  }
  return { schedules: results.length, made };
}

/** Make the next invoice now, without waiting for its date. */
export async function runRecurringNow(env: Env, tree: Tree, unitId: string, id: string) {
  const row = await env.DB.prepare(`SELECT ${COLUMNS} FROM recurring_invoices WHERE id = ? AND entity_id = ?`).bind(id, unitId).first<Row>();
  if (!row) throw new InvoiceError("No such schedule", 404);
  if (!row.active) throw new InvoiceError("This schedule is stopped. Start it again first.", 409);
  const done = await runSchedule(env, tree, row, isoToday(), true);
  const { schedules } = await listRecurring(env, unitId);
  return { ...done, schedule: schedules.find((s) => s.id === id)! };
}

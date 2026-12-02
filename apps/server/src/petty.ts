// Petty cash on the imprest system: a box with a fixed float, kept by one person (the custodian).
//
// - Finance tops the box up from the bank (Dr Petty cash, Cr cash and bank not yet reconciled).
//   The top-up offered is what brings it back to the float: exactly what was spent since.
// - The custodian or finance records each small payment with its expense account and receipt
//   number (Dr the expense, Cr Petty cash). It cannot take the box below nothing.
// - A count records the cash actually in the box. Any difference from the books is posted at once:
//   short to Other expenses, over to Other income, so the books match the box.
// All of it is in the books on account 1095 Petty cash, part of cash and bank.
import { InvoiceError, isoToday, money, normaliseEmail, parseDate } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { assertOpen, chartFor } from "./ledger";
import { companyUnits } from "./payables";
import { namesFor } from "./people";
import { fromPesewas, toPesewas } from "./receipts";
import { atLeast, type Role, type Tree } from "./units";

interface Box { id: string; entity_id: string; name: string; custodian: string; float_pesewas: number; active: number; created_by: string; created_at: string }
interface EntryRow { id: string; box_id: string; kind: "topup" | "spend" | "count"; on_date: string; amount_pesewas: number; expected_pesewas: number | null; account: string; description: string; reference: string; recorded_by: string; created_at: string }

/** What the box holds after its entries (a count resets it to what was counted). */
export function boxBalance(entries: Pick<EntryRow, "kind" | "amount_pesewas">[]): number {
  let bal = 0;
  for (const e of entries) {
    if (e.kind === "topup") bal += e.amount_pesewas;
    else if (e.kind === "spend") bal -= e.amount_pesewas;
    else bal = e.amount_pesewas;
  }
  return bal;
}

async function entriesOf(env: Env, boxId: string): Promise<EntryRow[]> {
  const { results } = await env.DB.prepare("SELECT * FROM petty_entries WHERE box_id = ? ORDER BY on_date, created_at").bind(boxId).all<EntryRow>();
  return results;
}

async function boxOf(env: Env, legalId: string, id: string): Promise<Box> {
  const b = await env.DB.prepare("SELECT * FROM petty_boxes WHERE id = ? AND entity_id = ?").bind(id, legalId).first<Box>();
  if (!b) throw new InvoiceError("No such petty cash box", 404);
  return b;
}

function canSpend(access: Map<string, Role>, legalId: string, box: Box, email: string) {
  return atLeast(access.get(legalId), "finance") || normaliseEmail(box.custodian) === normaliseEmail(email);
}

export async function listBoxes(env: Env, tree: Tree, access: Map<string, Role>, unitId: string, email: string) {
  const { legalId } = companyUnits(tree, unitId);
  const finance = atLeast(access.get(legalId), "finance");
  const { results } = await env.DB.prepare("SELECT * FROM petty_boxes WHERE entity_id = ? ORDER BY active DESC, name").bind(legalId).all<Box>();
  const mine = results.filter((b) => finance || normaliseEmail(b.custodian) === normaliseEmail(email));
  const names = await namesFor(env, mine.map((b) => b.custodian));
  const boxes = [];
  for (const b of mine) {
    const entries = await entriesOf(env, b.id);
    const balance = boxBalance(entries);
    const lastCount = [...entries].reverse().find((e) => e.kind === "count");
    boxes.push({
      id: b.id,
      name: b.name,
      custodian: b.custodian,
      custodianName: names.get(normaliseEmail(b.custodian)) || b.custodian,
      float: fromPesewas(b.float_pesewas),
      balance: fromPesewas(balance),
      topUpDue: fromPesewas(Math.max(0, b.float_pesewas - balance)),
      active: Boolean(b.active),
      lastCountOn: lastCount?.on_date || null,
      canSpend: canSpend(access, legalId, b, email),
      entries: entries.slice(-60).reverse().map((e) => ({
        id: e.id,
        kind: e.kind,
        date: e.on_date,
        amount: fromPesewas(e.amount_pesewas),
        variance: e.kind === "count" && e.expected_pesewas !== null ? fromPesewas(e.amount_pesewas - e.expected_pesewas) : null,
        account: e.account,
        description: e.description,
        reference: e.reference,
        recordedBy: e.recorded_by,
      })),
    });
  }
  const { accounts } = await chartFor(env, legalId);
  return {
    company: tree.get(legalId).legalName || tree.get(legalId).name,
    finance,
    boxes,
    accounts: accounts.filter((a) => a.type === "expense" && !["7900", "5800", "5200", "5210"].includes(a.code)).map((a) => ({ code: a.code, name: a.name })),
  };
}

export async function saveBox(env: Env, tree: Tree, access: Map<string, Role>, unitId: string, body: Record<string, unknown>, by: string, id = "") {
  const { legalId } = companyUnits(tree, unitId);
  if (!atLeast(access.get(legalId), "finance")) throw new InvoiceError("Setting up petty cash needs the finance role on the company", 403);
  const name = String(body.name ?? "").replace(/\s+/g, " ").trim();
  if (!name || name.length > 60) throw new InvoiceError("Name the box, e.g. Front office petty cash");
  const custodian = normaliseEmail(String(body.custodian ?? ""));
  const person = await env.DB.prepare("SELECT email FROM users WHERE email_norm = ? AND active = 1").bind(custodian).first<{ email: string }>();
  if (!person) throw new InvoiceError("The custodian must be someone in Centra who is switched on");
  const float = toPesewas(money(body.float, "Float"));
  if (float <= 0) throw new InvoiceError("Enter the float, the amount the box is kept at");
  if (id) {
    await boxOf(env, legalId, id);
    await env.DB.prepare("UPDATE petty_boxes SET name = ?, custodian = ?, float_pesewas = ?, active = ? WHERE id = ?").bind(name, person.email, float, body.active === false ? 0 : 1, id).run();
  } else {
    id = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO petty_boxes (id, entity_id, name, custodian, float_pesewas, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(id, legalId, name, person.email, float, by, nowIso()).run();
  }
  return { id };
}

export async function addEntry(env: Env, tree: Tree, access: Map<string, Role>, unitId: string, boxId: string, body: Record<string, unknown>, by: string) {
  const { legalId } = companyUnits(tree, unitId);
  const box = await boxOf(env, legalId, boxId);
  if (!box.active) throw new InvoiceError("This box is closed", 409);
  const kind = String(body.kind || "");
  if (!["topup", "spend", "count"].includes(kind)) throw new InvoiceError("Choose a top-up, a payment or a count");
  const finance = atLeast(access.get(legalId), "finance");
  if (kind === "spend" ? !canSpend(access, legalId, box, by) : !finance) throw new InvoiceError(kind === "spend" ? "Only the custodian or finance records payments from this box" : "Top-ups and counts need the finance role on the company", 403);
  const date = body.date ? parseDate(body.date, "Date") : isoToday();
  if (date > isoToday()) throw new InvoiceError("The date cannot be in the future");
  await assertOpen(env, legalId, date, "This entry");
  const amount = toPesewas(money(body.amount, kind === "count" ? "Cash counted" : "Amount"));
  if (kind !== "count" && amount <= 0) throw new InvoiceError("Enter the amount");
  const entries = await entriesOf(env, box.id);
  const balance = boxBalance(entries.filter((e) => e.on_date <= date));
  let account = "";
  const description = String(body.description ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const reference = String(body.reference ?? "").trim().slice(0, 60);
  if (kind === "spend") {
    if (!description) throw new InvoiceError("Say what it was for");
    if (amount > balance) throw new InvoiceError(`The box only holds GHS ${fromPesewas(balance)}. Top it up first.`);
    const { accounts } = await chartFor(env, legalId);
    account = String(body.account || "5400");
    if (!accounts.some((a) => a.code === account && a.type === "expense")) throw new InvoiceError("Choose the expense account");
  }
  await env.DB.prepare("INSERT INTO petty_entries (id, box_id, kind, on_date, amount_pesewas, expected_pesewas, account, description, reference, recorded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), box.id, kind, date, amount, kind === "count" ? balance : null, account, kind === "topup" ? description || "Top-up from the bank" : kind === "count" ? description || "Cash count" : description, reference, by, nowIso())
    .run();
  return { balance: fromPesewas(boxBalance(await entriesOf(env, box.id))), variance: kind === "count" ? fromPesewas(amount - balance) : null };
}

/** Ledger postings for every box of a company, up to a date. */
export async function pettyEntries(env: Env, legalId: string, to: string) {
  const { results } = await env.DB.prepare(
    "SELECT e.*, b.name AS box_name FROM petty_entries e JOIN petty_boxes b ON b.id = e.box_id WHERE b.entity_id = ? AND e.on_date <= ? ORDER BY e.on_date, e.created_at",
  )
    .bind(legalId, to)
    .all<EntryRow & { box_name: string }>();
  const out: { id: string; date: string; ref: string; memo: string; postings: { code: string; debit: number; credit: number }[] }[] = [];
  for (const e of results) {
    const a = e.amount_pesewas;
    if (e.kind === "topup" && a) out.push({ id: `petty:${e.id}`, date: e.on_date, ref: e.box_name, memo: `${e.box_name} topped up`, postings: [{ code: "1095", debit: a, credit: 0 }, { code: "1090", debit: 0, credit: a }] });
    else if (e.kind === "spend" && a) out.push({ id: `petty:${e.id}`, date: e.on_date, ref: e.reference || e.box_name, memo: `${e.box_name}: ${e.description}`, postings: [{ code: e.account || "5400", debit: a, credit: 0 }, { code: "1095", debit: 0, credit: a }] });
    else if (e.kind === "count" && e.expected_pesewas !== null && a !== e.expected_pesewas) {
      const diff = a - e.expected_pesewas;
      out.push({
        id: `petty:${e.id}`, date: e.on_date, ref: e.box_name, memo: `${e.box_name} counted: ${diff < 0 ? "short" : "over"}`,
        postings: diff < 0 ? [{ code: "5900", debit: -diff, credit: 0 }, { code: "1095", debit: 0, credit: -diff }] : [{ code: "1095", debit: diff, credit: 0 }, { code: "4900", debit: 0, credit: diff }],
      });
    }
  }
  return out;
}

/** Whether this person keeps a petty cash box anywhere, so the app shows them Petty cash. */
export async function keepsPettyCash(env: Env, email: string): Promise<boolean> {
  const row = await env.DB.prepare("SELECT 1 AS x FROM petty_boxes b JOIN users u ON lower(u.email) = lower(b.custodian) WHERE u.email_norm = ? AND b.active = 1 LIMIT 1").bind(normaliseEmail(email)).first();
  return Boolean(row);
}

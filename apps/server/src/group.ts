// Group view: this year's income and spending for every unit the person can see, each
// with its own figures and a rolled-up total for itself and the units beneath it.
import { Dec, dumps, isoToday } from "@finance-desk/core";
import type { Env } from "./env";
import { publicUnit, type Role, type Tree } from "./units";

interface Figures {
  invoiced: Dec;
  received: Dec;
  invoices: number;
  expApproved: Dec;
  expPaid: Dec;
  expPending: Dec;
  requests: number;
}

const zero = (): Figures => ({ invoiced: Dec.zero(), received: Dec.zero(), invoices: 0, expApproved: Dec.zero(), expPaid: Dec.zero(), expPending: Dec.zero(), requests: 0 });
const num = (v: unknown) => Dec.parse(String(v ?? "0") || "0") ?? Dec.zero();

function add(a: Figures, b: Figures): Figures {
  return {
    invoiced: a.invoiced.add(b.invoiced),
    received: a.received.add(b.received),
    invoices: a.invoices + b.invoices,
    expApproved: a.expApproved.add(b.expApproved),
    expPaid: a.expPaid.add(b.expPaid),
    expPending: a.expPending.add(b.expPending),
    requests: a.requests + b.requests,
  };
}

function out(f: Figures) {
  return {
    invoiced: dumps(f.invoiced),
    received: dumps(f.received),
    outstanding: dumps(f.invoiced.sub(f.received)),
    invoices: f.invoices,
    expenditureApproved: dumps(f.expApproved),
    expenditurePaid: dumps(f.expPaid),
    expenditurePending: dumps(f.expPending),
    requests: f.requests,
  };
}

export async function groupSummary(env: Env, tree: Tree, access: Map<string, Role>) {
  const year = Number(isoToday().slice(0, 4));
  const visible = [...access.keys()];
  const own = new Map<string, Figures>(visible.map((id) => [id, zero()]));
  if (visible.length) {
    const marks = visible.map(() => "?").join(",");
    const inv = await env.DB.prepare(
      `SELECT entity_id, status, COALESCE(json_extract(data, '$.totalsGhs.gross'), json_extract(data, '$.totals.gross')) AS gross, json_extract(data, '$.amountReceived') AS received,
              COALESCE(json_extract(data, '$.fx.rate'), '1') AS rate FROM invoices WHERE year = ? AND status IN ('issued', 'paid') AND entity_id IN (${marks})`,
    )
      .bind(year, ...visible)
      .all<{ entity_id: string; status: string; gross: string; received: string; rate: string }>();
    for (const r of inv.results) {
      const f = own.get(r.entity_id)!;
      f.invoices += 1;
      f.invoiced = f.invoiced.add(num(r.gross));
      f.received = f.received.add(r.status === "paid" ? num(r.gross) : num(r.received).mul(num(r.rate)).round(2));
    }
    const exp = await env.DB.prepare(
      `SELECT entity_id, status, json_extract(data, '$.totals.requested') AS total, json_extract(data, '$.approvedAmount') AS approved, json_extract(data, '$.payment.amount') AS paid FROM expenditures WHERE year = ? AND status IN ('endorsement', 'ops', 'verification', 'authorisation', 'payment', 'paid', 'reconciled', 'submitted', 'approved') AND entity_id IN (${marks})`,
    )
      .bind(year, ...visible)
      .all<{ entity_id: string; status: string; total: string; approved: string | null; paid: string | null }>();
    for (const r of exp.results) {
      const f = own.get(r.entity_id)!;
      f.requests += 1;
      const pending = r.status === "endorsement" || r.status === "ops" || r.status === "verification" || r.status === "authorisation" || r.status === "submitted";
      const authorised = r.status === "payment" || r.status === "approved" || r.status === "paid" || r.status === "reconciled";
      // Finance may authorise less than was asked, and pay less than was authorised.
      const approved = r.approved ? num(r.approved) : num(r.total);
      const paid = r.paid ? num(r.paid) : approved;
      if (pending) f.expPending = f.expPending.add(num(r.total));
      if (authorised) f.expApproved = f.expApproved.add(approved);
      if (r.status === "paid" || r.status === "reconciled") f.expPaid = f.expPaid.add(paid);
    }
  }
  const units = visible
    .map((id) => {
      const u = tree.get(id);
      const rolled = tree.subtree(id).filter((s) => own.has(s.id)).reduce((acc, s) => add(acc, own.get(s.id)!), zero());
      return { ...publicUnit(u, access.get(id), tree), own: out(own.get(id)!), total: out(rolled) };
    })
    .sort((a, b) => tree.chain(a.id).length - tree.chain(b.id).length || a.name.localeCompare(b.name));
  return { year, units };
}

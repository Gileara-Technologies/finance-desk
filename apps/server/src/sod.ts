// Segregation of duties: who can do more than one step of the same payment, unit by unit,
// and the requests where one person actually did.
//
// The steps of an expenditure request: raise it (staff), endorse it (an approver who did not
// raise it), then verify, authorise and pay (finance). A tier sign-off can name anyone.
// Centra already stops someone endorsing their own request; finance can still verify,
// authorise and pay a request they raised. This report shows where that is possible and where
// it happened, so an admin can decide whether the roles need splitting.
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import type { Env } from "./env";
import { rulesFor } from "./controls";
import { namesFor } from "./people";
import { companyUnits } from "./payables";
import { accessFor, atLeast, type Role, type Tree } from "./units";

const STEP_SAID: Record<string, string> = { raise: "raised", endorse: "endorsed", review: "reviewed", verify: "verified", authorise: "authorised", pay: "paid", signOff: "signed off" };

export async function dutiesReport(env: Env, tree: Tree, access: Map<string, Role>, unitId: string, from: string, to: string) {
  const { legalId, unitIds } = companyUnits(tree, unitId);
  if (!atLeast(access.get(legalId), "finance") && !atLeast(access.get(unitId), "admin")) throw new InvoiceError("This report needs the finance role on the company, or admin on the unit", 403);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) throw new InvoiceError("Choose the start and end dates");
  // Everyone with a role on the company, above it, or standing in for such a person today.
  const chain = new Set<string>();
  for (const u of unitIds) for (const c of tree.chain(u)) chain.add(c.id);
  const ids = [...chain];
  const { results: members } = await env.DB.prepare(
    `SELECT DISTINCT u.email FROM memberships m JOIN users u ON u.email_norm = m.email_norm WHERE u.active = 1 AND m.entity_id IN (${ids.map(() => "?").join(",")})`,
  )
    .bind(...ids)
    .all<{ email: string }>();
  const today = isoToday();
  const { results: standIns } = await env.DB.prepare(
    "SELECT DISTINCT u.email FROM stand_ins s JOIN users u ON u.email_norm = s.stand_in_norm WHERE s.cancelled_at IS NULL AND s.starts_on <= ? AND s.ends_on >= ? AND u.active = 1",
  )
    .bind(today, today)
    .all<{ email: string }>();
  const people = [...new Set([...members, ...standIns].map((r) => r.email))];
  const roles = new Map<string, Map<string, Role>>();
  for (const p of people) roles.set(p, await accessFor(env, tree, p));
  const names = await namesFor(env, people);
  const nameOf = (e: string) => names.get(normaliseEmail(e)) || e;

  const units = [];
  for (const id of unitIds) {
    const u = tree.get(id);
    if (!u.active) continue;
    const signers = new Set((await rulesFor(env, tree, id)).tiers.flatMap((t) => t.approvers.map((a) => normaliseEmail(a))));
    const rows = [];
    for (const p of people) {
      const role = roles.get(p)!.get(id);
      const signs = signers.has(normaliseEmail(p));
      if (!atLeast(role, "staff") && !signs) continue;
      const raise = atLeast(role, "staff");
      const endorse = atLeast(role, "approver");
      const finance = atLeast(role, "finance");
      const flags: string[] = [];
      if (finance) flags.push("Can verify, authorise and pay a request they raised, once someone else endorses it");
      if (signs && finance) flags.push("Signs off by amount and also authorises as finance");
      rows.push({ email: p, name: nameOf(p), role: role || "", raise, endorse, verify: finance, authorise: finance, pay: finance, signOff: signs, flags });
    }
    const endorsers = rows.filter((r) => r.endorse);
    const financeCount = rows.filter((r) => r.pay).length;
    const notes: string[] = [];
    if (financeCount === 1) notes.push("Only one person has the finance role here, so the same person verifies, authorises and pays every request.");
    if (financeCount === 0) notes.push("No one has the finance role here, so requests cannot be verified or paid.");
    if (endorsers.length === 1) notes.push(`Only ${endorsers[0].name} can endorse here, so their own requests can only be endorsed by someone from a unit above.`);
    rows.sort((a, b) => b.flags.length - a.flags.length || a.name.localeCompare(b.name));
    units.push({ unitId: id, name: u.name, people: rows, notes });
  }

  // What actually happened: requests in the period where one person did two or more steps.
  const { results: requests } = await env.DB.prepare(
    `SELECT id, entity_id, number, status, data, requested_by FROM expenditures WHERE entity_id IN (${unitIds.map(() => "?").join(",")}) AND status NOT IN ('draft', 'cancelled') AND number IS NOT NULL`,
  )
    .bind(...unitIds)
    .all<{ id: string; entity_id: string; number: string; status: string; data: string; requested_by: string }>();
  const findings = [];
  for (const r of requests) {
    const d = JSON.parse(r.data);
    const steps: { step: string; by: string; on: string }[] = Array.isArray(d.steps) ? d.steps : [];
    const submitted = steps.find((s) => s.step === "submit")?.on || String(d.createdAt || "").slice(0, 10);
    if (submitted < from || submitted > to) continue;
    const did = new Map<string, Set<string>>();
    const add = (who: string, what: string) => {
      if (!who) return;
      const k = normaliseEmail(who);
      if (!did.has(k)) did.set(k, new Set());
      did.get(k)!.add(what);
    };
    add(r.requested_by, "raise");
    for (const s of steps) if (STEP_SAID[s.step] && s.step !== "review") add(s.by, s.step);
    for (const [who, set] of did) {
      const key = ["raise", "verify", "authorise", "pay"].filter((s) => set.has(s));
      const serious = (set.has("raise") && (set.has("authorise") || set.has("pay"))) || (set.has("authorise") && set.has("pay"));
      if (key.length < 2 || !serious) continue;
      findings.push({
        id: r.id,
        number: r.number,
        unitName: tree.get(r.entity_id).name,
        status: r.status,
        person: who,
        name: nameOf(who),
        did: [...set].map((s) => STEP_SAID[s]),
        raisedAndPaid: set.has("raise") && set.has("pay"),
        amount: d.payment?.amount || d.approvedAmount || d.totals?.requested || "",
        submittedOn: submitted,
      });
    }
  }
  findings.sort((a, b) => Number(b.raisedAndPaid) - Number(a.raisedAndPaid) || b.submittedOn.localeCompare(a.submittedOn));
  return {
    company: tree.get(legalId).legalName || tree.get(legalId).name,
    from,
    to,
    units,
    findings,
    summary: {
      units: units.length,
      peopleFlagged: new Set(units.flatMap((u) => u.people.filter((p) => p.flags.length).map((p) => p.email))).size,
      requestsWithOnePerson: new Set(findings.map((f) => f.id)).size,
      raisedAndPaid: findings.filter((f) => f.raisedAndPaid).length,
    },
  };
}

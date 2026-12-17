// Cost centres on a person's HR record, and loan arrangements (migration 0060). One arrangement is in
// force at a time: a split of the person's time across cost centres that totals 100%. A cost centre
// of another company than the one employing them is a loan.
import type { CostArrangement, CostChoice, CostShare, PersonCosting, SetCosting } from "@finance-desk/contracts";
import { InvoiceError, isoToday } from "@finance-desk/core";
import type { z } from "zod";
import type { Env } from "../env";
import { nowIso } from "../http";
import type { Tree } from "../units";
import { employeeRecord } from "./people";

type Input = z.output<typeof SetCosting>;

interface SplitRow {
  arrangement_id: string;
  effective_from: string;
  project_id: string;
  percent: number;
  note: string;
  recorded_by: string;
  recorded_at: string;
}

interface CentreRow {
  id: string;
  entity_id: string;
  code: string;
  name: string;
}

async function centres(env: Env): Promise<Map<string, CentreRow>> {
  const { results } = await env.DB.prepare("SELECT id, entity_id, code, name FROM projects WHERE kind = 'cost_centre' AND active = 1 ORDER BY code").all<CentreRow>();
  return new Map(results.map((r) => [r.id, r]));
}

export async function personCosting(env: Env, tree: Tree, email: string, employeeId: string): Promise<PersonCosting> {
  // employeeRecord decides who may see this person at all.
  const record = await employeeRecord(env, tree, email, employeeId);
  const employer = record.current ? tree.legalUnit(record.current.entityId).id : "";
  const [{ results }, all] = await Promise.all([
    env.DB.prepare("SELECT arrangement_id, effective_from, project_id, percent, note, recorded_by, recorded_at FROM staff_cost_splits WHERE employee_id = ? ORDER BY effective_from DESC, recorded_at DESC, percent DESC").bind(employeeId).all<SplitRow>(),
    centres(env),
  ]);
  // A cost centre closed since still shows in history, by looking it up once more.
  const known = new Map(all);
  const missing = [...new Set(results.map((r) => r.project_id))].filter((id) => !known.has(id));
  for (const id of missing) {
    const r = await env.DB.prepare("SELECT id, entity_id, code, name FROM projects WHERE id = ?").bind(id).first<CentreRow>();
    if (r) known.set(id, r);
  }
  const share = (r: SplitRow): CostShare | null => {
    const c = known.get(r.project_id);
    if (!c) return null;
    const legal = tree.byId.has(c.entity_id) ? tree.legalUnit(c.entity_id).id : c.entity_id;
    return { projectId: c.id, code: c.code, name: c.name, entityId: legal, entityName: tree.byId.get(legal)?.name ?? legal, percent: r.percent, loan: Boolean(employer) && legal !== employer };
  };
  const byArr = new Map<string, SplitRow[]>();
  for (const r of results) byArr.set(r.arrangement_id, [...(byArr.get(r.arrangement_id) ?? []), r]);
  const history: CostArrangement[] = [...byArr.values()].map((rows) => ({
    effectiveFrom: rows[0].effective_from,
    note: rows[0].note,
    recordedBy: rows[0].recorded_by,
    recordedAt: rows[0].recorded_at,
    shares: rows.flatMap((r) => share(r) ?? []),
  }));
  const today = isoToday();
  const current = history.find((a) => a.effectiveFrom <= today) ?? null;
  const choices: CostChoice[] = [...all.values()].map((c) => {
    const legal = tree.byId.has(c.entity_id) ? tree.legalUnit(c.entity_id).id : c.entity_id;
    return { projectId: c.id, code: c.code, name: c.name, entityId: legal, entityName: tree.byId.get(legal)?.name ?? legal, loan: Boolean(employer) && legal !== employer };
  });
  return { current, history, choices, can: record.can };
}

export async function setCosting(env: Env, tree: Tree, email: string, employeeId: string, input: Input): Promise<PersonCosting> {
  const record = await employeeRecord(env, tree, email, employeeId);
  if (!record.can.edit) throw new InvoiceError("Setting cost centres needs the HR officer or HR admin role where they work", 403);
  if (record.status !== "active") throw new InvoiceError("Only current staff can be charged to cost centres", 409);
  if (input.effectiveFrom < record.joinedOn) throw new InvoiceError(`The arrangement can't start before they joined (${record.joinedOn})`);
  const all = await centres(env);
  for (const s of input.splits) if (!all.has(s.projectId)) throw new InvoiceError("One of those cost centres does not exist or is closed", 400);
  const arrangement = crypto.randomUUID();
  const now = nowIso();
  await env.DB.batch(
    input.splits.map((s) =>
      env.DB.prepare("INSERT INTO staff_cost_splits (id, employee_id, arrangement_id, effective_from, project_id, percent, note, recorded_by, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(crypto.randomUUID(), employeeId, arrangement, input.effectiveFrom, s.projectId, s.percent, input.note, email, now),
    ),
  );
  return personCosting(env, tree, email, employeeId);
}

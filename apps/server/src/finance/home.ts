// Finance home in one trip: what the old home page gathered with six calls (invoices, expenses, group,
// tracker, VAT), worked out here for the unit the person is working in.
import type { FinanceHome } from "@finance-desk/contracts";
import type { Env } from "../env";
import { groupSummary } from "../group";
import { Store } from "../store";
import { tracker } from "../tracker";
import { atLeast, requireRole, type Role, type Tree } from "../units";
import { vatPosition } from "../vat";

/** Requests still moving through approval (apps/desktop/ui/logic.js MOVING). */
const MOVING = ["endorsement", "ops", "submitted", "verification", "authorisation", "payment"];

export async function financeHome(env: Env, tree: Tree, access: Map<string, Role>, email: string, unitId: string): Promise<FinanceHome> {
  const role = requireRole(access, unitId, "viewer");
  const unit = tree.get(unitId);
  const finance = atLeast(role, "finance");
  const me = email.trim().toLowerCase();
  const year = new Date().getUTCFullYear();
  const store = new Store(env, tree, unitId);

  const [group, listing, counts, track, vat, tax] = await Promise.all([
    groupSummary(env, tree, access),
    store.listInvoices({ limit: 1 }),
    env.DB.prepare(
      `SELECT status, lower(requested_by) = ? AS mine, year = ? AS this_year, COUNT(*) AS n FROM expenditures WHERE entity_id = ? GROUP BY status, mine, this_year`,
    )
      .bind(me, year, unitId)
      .all<{ status: string; mine: number; this_year: number; n: number }>(),
    tracker(env, tree, access, email),
    finance ? vatFor(env, tree, store, unitId) : Promise.resolve(null),
    finance ? taxFor(store) : Promise.resolve(null),
  ]);

  const sum = (keep: (r: { status: string; mine: number; this_year: number }) => boolean) => counts.results.filter(keep).reduce((n, r) => n + r.n, 0);
  const waiting = track.items.filter((i) => i.actionable);
  return {
    unit: { id: unit.id, name: unit.name, legalName: unit.legalName || "" },
    role,
    outstanding: group.units.find((u) => u.id === unitId)?.total.outstanding ?? "0.00",
    invoices: listing.total ?? listing.invoices.length,
    moving: sum((r) => MOVING.includes(r.status)),
    mine: {
      open: track.items.filter((i) => i.mine && i.open).length,
      returned: sum((r) => Boolean(r.mine) && r.status === "returned"),
      drafts: sum((r) => Boolean(r.mine) && r.status === "draft"),
      paid: sum((r) => Boolean(r.mine) && Boolean(r.this_year) && (r.status === "paid" || r.status === "reconciled")),
    },
    waiting: { count: waiting.length, items: waiting.slice(0, 8).map((i) => ({ ...i })) },
    activity: [], // recent activity now lives on Centra Home
    vat,
    tax,
  };
}

/** Only what the saved settings say: a TIN on file is not proof of registration, so the screen says no more. */
async function taxFor(store: Store) {
  const s = await store.settings();
  return { tinOnFile: Boolean(String(s.tin || "").trim()), vatRegistered: Boolean(s.vatRegistered), onlineVat: Boolean(s.onlineVatPayments) };
}

/** The company's VAT to remit, when online VAT payment is turned on for it. */
async function vatFor(env: Env, tree: Tree, store: Store, unitId: string) {
  const settings = await store.settings();
  return settings.onlineVatPayments ? vatPosition(env, tree, unitId) : null;
}

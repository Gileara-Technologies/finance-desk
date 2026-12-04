// Who sees each Finance page, by their role in the unit they are working in: the old shell's rules
// (apps/desktop/ui/shell.js PAGE_ACCESS), moved here so the new menu and Help agree with them. The
// server checks every request anyway; this keeps each person's menu to the work they do.
import type { Me, Unit } from "@finance-desk/contracts";

const RANK: Record<string, number> = { viewer: 1, staff: 2, approver: 3, finance: 4, admin: 5 };
export const rankOf = (unit: Pick<Unit, "role"> | null | undefined) => (unit?.role ? RANK[unit.role] ?? 0 : 0);
export const atLeast = (unit: Pick<Unit, "role"> | null | undefined, role: keyof typeof RANK) => rankOf(unit) >= RANK[role]!;

export type FinancePage =
  | "home" | "profile" | "changes" | "tracker" | "insights" | "group" | "request" | "quotes" | "invoices" | "orders" | "expenditure" | "budget"
  | "statements" | "suppliers" | "bank" | "online" | "help" | "org" | "petty" | "payroll" | "tax" | "books" | "people" | "settings";

type Rule = (r: number, me: Me) => boolean;
const ANY: Rule = () => true;
// Managers (approver; the old read-only viewer) see their companies' records, as Viewers did.
const MANAGERS: Rule = (r) => r === RANK.viewer || r >= RANK.approver!;
const PAGE_ACCESS: Record<FinancePage, Rule> = {
  home: ANY,
  profile: ANY,
  changes: ANY,
  help: ANY,
  org: ANY,
  tracker: (r) => r >= RANK.staff!,
  insights: MANAGERS,
  group: (r, me) => MANAGERS(r, me) && me.units.length > 1,
  request: (r) => r >= RANK.staff!,
  quotes: (r) => r >= RANK.finance!,
  invoices: MANAGERS,
  orders: (r) => r >= RANK.staff!,
  expenditure: (r) => r >= RANK.staff!,
  budget: MANAGERS,
  statements: MANAGERS,
  suppliers: (r) => r >= RANK.finance!,
  bank: (r) => r >= RANK.finance!,
  online: (r) => r >= RANK.finance!,
  petty: (r, me) => r >= RANK.finance! || Boolean(me.pettyCustodian),
  payroll: (r) => r >= RANK.finance!,
  tax: (r) => r >= RANK.finance!,
  books: (r) => r >= RANK.finance!,
  people: (_r, me) => me.units.some((u) => u.role === "admin"),
  settings: (r, me) => r >= RANK.finance! || me.units.some((u) => u.role === "admin"),
};

/** Whether this person's role in the unit they are working in includes the page. */
export function canSee(page: FinancePage, me: Me | undefined, unit: Pick<Unit, "role"> | null | undefined): boolean {
  if (!me) return false;
  return PAGE_ACCESS[page](rankOf(unit), me);
}

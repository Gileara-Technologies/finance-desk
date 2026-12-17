// The approvals engine: for each governance area, chains of steps (initiate, review, recommend,
// approve, dual) taken from the group's HR authority matrix. Each step names who acts:
//   office:<kind>   the holder of that office nearest the unit (office:company_md, office:head_hr)
//   rel:operational the person's operational manager; rel:functional their functional supervisor
//   role:<role>     anyone with that role on the unit (role:finance, role:hr_officer, role:hr_admin)
//   requester       the person who starts it
// Conditions pick the chain: categories, budgeted, an amount, days, flags, an independent office.
// The first active chain for the area whose conditions all hold is used.
import { Dec, InvoiceError, normaliseEmail } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { moduleAccessFor, moduleAtLeast, type Module } from "./modules";
import { companyMdFor, managerOf, officeHolderFor, OFFICE_KINDS } from "./org";
import { atLeast, type Role, type Tree } from "./units";

export type StepKind = "initiate" | "review" | "recommend" | "approve" | "dual";
export const STEP_KINDS: StepKind[] = ["initiate", "review", "recommend", "approve", "dual"];

export interface ChainStep {
  kind: StepKind;
  who: string[];
  label: string;
  /** A name code can look a step up by: line_manager, oversight. */
  key?: string;
  note?: string;
}

export interface ChainConditions {
  categories?: string[];
  budgeted?: boolean;
  minAmount?: string;
  maxAmount?: string;
  minDays?: number;
  flags?: string[];
  independentOffice?: boolean;
}

export interface Chain {
  id: string;
  module: Module;
  area: string;
  title: string;
  conditions: ChainConditions;
  steps: ChainStep[];
  recordKeeper: string;
  sort: number;
  active: boolean;
}

export const AREAS: Record<string, { module: Module; title: string }> = {
  expenditure: { module: "finance", title: "Expenditure requests" },
  vacancy: { module: "hr", title: "Vacancy creation" },
  recruitment: { module: "hr", title: "Recruitment" },
  offer: { module: "hr", title: "Offers" },
  contract: { module: "hr", title: "Contracts" },
  probation: { module: "hr", title: "Probation" },
  leave: { module: "hr", title: "Leave" },
  performance: { module: "hr", title: "Performance reviews" },
  pay_change: { module: "hr", title: "Salary changes" },
  promotion: { module: "hr", title: "Promotions" },
  transfer: { module: "hr", title: "Transfers" },
  disciplinary: { module: "hr", title: "Disciplinary" },
  termination: { module: "hr", title: "Termination" },
  dispute: { module: "hr", title: "Grievances and disputes" },
  payroll_change: { module: "hr", title: "Payroll changes" },
  hr_policy: { module: "hr", title: "HR policy" },
  requisition: { module: "procurement", title: "Purchase requisitions" },
  award: { module: "procurement", title: "Contract awards (competed)" },
  award_direct: { module: "procurement", title: "Contract awards (direct / single source)" },
};

const s = (kind: StepKind, who: string | string[], label: string, extra: Partial<ChainStep> = {}): ChainStep => ({ kind, who: Array.isArray(who) ? who : [who], label, ...extra });
const chain = (id: string, area: string, title: string, steps: ChainStep[], recordKeeper: string, conditions: ChainConditions = {}, sort = 10): Omit<Chain, "active"> => ({
  id,
  module: AREAS[area].module,
  area,
  title,
  conditions,
  steps,
  recordKeeper,
  sort,
});

/**
 * The starting chains: today's expenditure route, and the 15 HR areas as the authority matrix sets
 * them. Admins adjust them in Settings; only missing chains are ever added back.
 */
export const DEFAULT_CHAINS: Omit<Chain, "active">[] = [
  chain("expenditure", "expenditure", "Expenditure request", [
    s("initiate", "requester", "Requester raises it"),
    s("approve", "rel:operational", "Line manager approves", { key: "line_manager", note: "The line manager named on the request; by default the requester's operational manager." }),
    s("review", "office:company_md", "Operational oversight", { key: "oversight", note: "When the line manager asks for it, or the request is over its cost centre's budget." }),
    s("review", "role:finance", "Finance verifies"),
    s("approve", "role:finance", "Finance authorises and pays"),
  ], "role:finance"),

  chain("vacancy-budgeted", "vacancy", "Vacancy within budget", [
    s("initiate", "requester", "Department head requests it"),
    s("review", "office:head_hr", "HR confirms the job description and grade"),
    s("review", "office:head_finance", "Finance confirms the budget"),
    s("approve", "office:company_md", "Company MD approves"),
  ], "office:head_hr", { budgeted: true }, 10),
  chain("vacancy-unbudgeted", "vacancy", "Vacancy outside the budget", [
    s("initiate", "requester", "Department head requests it"),
    s("review", "office:head_hr", "HR confirms the job description and grade"),
    s("review", "office:head_finance", "Finance confirms the cost"),
    s("approve", "office:ceo", "Executive Committee Chairperson approves"),
  ], "office:head_hr", { budgeted: false }, 20),

  chain("recruitment-group", "recruitment", "Recruitment to a group or executive role", [
    s("initiate", "requester", "Hiring manager"),
    s("review", "office:head_hr", "Head of HR"),
    s("recommend", ["office:head_legal", "office:head_finance"], "Head of Legal and Head of Finance recommend"),
    s("approve", "office:ceo", "Executive Committee Chairperson approves"),
  ], "office:head_hr", { categories: ["group", "executive"] }, 10),
  chain("recruitment", "recruitment", "Recruitment", [
    s("initiate", "requester", "Hiring manager"),
    s("review", "office:hr_lead", "HR lead"),
    s("recommend", ["office:head_legal", "office:head_finance"], "Head of Legal and Head of Finance recommend"),
    s("approve", "office:company_md", "Company MD approves"),
  ], "office:head_hr", {}, 20),

  chain("offer-outside-band", "offer", "Offer outside the salary band", [
    s("initiate", "office:hr_lead", "HR lead drafts the offer"),
    s("review", "office:head_hr", "Head of HR"),
    s("approve", "office:ceo", "Executive Committee Chairperson approves"),
  ], "office:head_hr", { flags: ["outside_band"] }, 10),
  chain("offer", "offer", "Offer within the salary band", [
    s("initiate", "office:hr_lead", "HR lead drafts the offer"),
    s("review", "office:head_hr", "Head of HR"),
    s("approve", "office:company_md", "Company MD approves"),
  ], "office:head_hr", {}, 20),

  chain("contract", "contract", "Employment contract", [
    s("initiate", "office:head_hr", "Head of HR prepares it"),
    s("review", "office:head_legal", "Head of Legal checks it"),
    s("approve", "office:company_md", "Company MD approves"),
    s("dual", ["office:company_md", "office:head_hr"], "Signed by the employing company and the Head of HR"),
  ], "office:head_hr"),
  chain("contract-renewal", "contract", "Contract renewal", [
    s("initiate", "requester", "HR prepares the renewal"),
    s("review", "office:head_hr", "Head of HR checks it"),
    s("approve", "office:company_md", "Company MD approves"),
  ], "office:head_hr", { flags: ["renewal"] }, 5),
  chain("contract-amendment", "contract", "Contract amendment", [
    s("initiate", "requester", "HR prepares the amendment"),
    s("review", "office:head_hr", "Head of HR checks it"),
    s("approve", "office:company_md", "Company MD approves"),
  ], "office:head_hr", { flags: ["amendment"] }, 6),

  chain("probation-group", "probation", "Probation, group staff", [
    s("initiate", "rel:operational", "Line manager reviews at 30, 60 and 90 days"),
    s("review", "office:head_hr", "Head of HR"),
    s("approve", "office:coo", "COO confirms, extends or ends"),
  ], "office:head_hr", { categories: ["group", "executive"] }, 10),
  chain("probation", "probation", "Probation", [
    s("initiate", "rel:operational", "Line manager reviews at 30, 60 and 90 days"),
    s("review", "office:hr_lead", "HR lead"),
    s("recommend", "office:head_hr", "Head of HR recommends"),
    s("approve", "office:company_md", "Company MD confirms, extends or ends"),
  ], "office:head_hr", {}, 20),

  chain("leave-independent", "leave", "Leave, independent offices", [
    s("initiate", "requester", "Employee requests it"),
    s("review", "role:hr_officer", "HR checks the entitlement"),
    s("approve", "office:board_chair", "Board Chairperson approves"),
  ], "role:hr_officer", { independentOffice: true }, 10),
  chain("leave-unpaid-long", "leave", "Unpaid leave over 14 days", [
    s("initiate", "requester", "Employee requests it"),
    s("review", "rel:operational", "Line manager"),
    s("review", "role:hr_officer", "HR checks the entitlement"),
    s("dual", ["office:head_hr", "office:company_md"], "Head of HR and Company MD both approve"),
  ], "role:hr_officer", { flags: ["unpaid"], minDays: 15 }, 20),
  chain("leave", "leave", "Leave", [
    s("initiate", "requester", "Employee requests it"),
    s("review", "rel:operational", "Line manager"),
    s("review", "role:hr_officer", "HR checks the entitlement"),
    s("approve", "office:company_md", "Department head or Company MD approves"),
  ], "role:hr_officer", {}, 30),

  chain("performance-executive", "performance", "Performance review, executives", [
    s("initiate", "rel:operational", "Reviewer"),
    s("review", "office:head_hr", "Head of HR"),
    s("recommend", "office:bpo", "Business Performance Officer calibrates"),
    s("approve", "office:ceo", "Executive Committee Chairperson signs off"),
  ], "office:head_hr", { categories: ["executive"] }, 10),
  chain("performance", "performance", "Performance review", [
    s("initiate", "rel:operational", "Line manager reviews"),
    s("review", "office:hr_lead", "HR lead"),
    s("recommend", ["office:bpo", "rel:functional"], "Business Performance Officer and functional head"),
    s("approve", "office:company_md", "Company MD signs off"),
  ], "office:head_hr", {}, 20),

  chain("pay-change", "pay_change", "Salary change", [
    s("initiate", "requester", "Company MD or department head proposes it"),
    s("dual", ["office:head_hr", "office:head_finance"], "Head of HR and Head of Finance both review"),
    s("recommend", "office:coo", "COO or the remuneration committee recommends"),
    s("approve", "office:ceo", "Executive Committee Chairperson approves"),
  ], "office:head_hr"),

  chain("promotion-executive", "promotion", "Promotion to an executive role", [
    s("initiate", "requester", "Department head or Company MD proposes it"),
    s("review", "office:head_hr", "Head of HR checks the grade (needs an exceeded benchmark)"),
    s("recommend", "office:coo", "COO or functional head"),
    s("approve", "office:ceo", "Executive Committee Chairperson approves"),
  ], "office:head_hr", { categories: ["executive"] }, 10),
  chain("promotion", "promotion", "Promotion", [
    s("initiate", "requester", "Department head or Company MD proposes it"),
    s("review", "office:head_hr", "Head of HR checks the grade (needs an exceeded benchmark)"),
    s("recommend", ["office:coo", "rel:functional"], "COO or functional head"),
    s("approve", "office:company_md", "Company MD approves"),
  ], "office:head_hr", {}, 20),

  chain("transfer", "transfer", "Transfer between companies or components", [
    s("initiate", "requester", "Releasing or receiving head"),
    s("dual", ["office:head_hr", "office:company_md"], "Head of HR and the releasing Company MD"),
    s("dual", ["office:coo", "office:ceo"], "COO and Executive Committee Chairperson approve", { note: "30 days' notice. The staff ID stays the same." }),
  ], "office:head_hr"),

  chain("disciplinary-suspension", "disciplinary", "Suspension", [
    s("initiate", "rel:operational", "Line manager raises it"),
    s("review", ["office:hr_lead", "office:head_legal"], "HR lead and Head of Legal"),
    s("recommend", "office:head_hr", "Head of HR or the disciplinary committee"),
    s("approve", "office:coo", "COO approves the suspension"),
  ], "office:head_hr", { flags: ["suspension"] }, 10),
  chain("disciplinary", "disciplinary", "Disciplinary action", [
    s("initiate", "rel:operational", "Line manager raises it"),
    s("review", ["office:hr_lead", "office:head_legal"], "HR lead and Head of Legal"),
    s("recommend", "office:head_hr", "Head of HR or the disciplinary committee"),
    s("approve", "office:company_md", "Company MD issues the written outcome"),
  ], "office:head_hr", {}, 20),

  chain("termination", "termination", "Termination", [
    s("initiate", "office:company_md", "Company MD proposes it"),
    s("dual", ["office:head_hr", "office:head_legal"], "Head of HR and Head of Legal both review"),
    s("approve", "office:ceo", "Executive Committee Chairperson approves"),
  ], "office:head_hr"),
  chain("termination-dismissal", "termination", "Dismissal", [
    s("initiate", "requester", "HR prepares the letter"),
    s("review", "office:head_hr", "Head of HR checks it"),
    s("review", "office:head_legal", "Head of Legal checks it"),
    s("approve", "office:company_md", "Company MD approves"),
  ], "office:head_hr", { flags: ["dismissal"] }, 5),
  chain("termination-redundancy", "termination", "Redundancy", [
    s("initiate", "requester", "HR prepares the letter"),
    s("review", "office:head_hr", "Head of HR checks it"),
    s("review", "office:head_legal", "Head of Legal checks it"),
    s("approve", "office:company_md", "Company MD approves"),
  ], "office:head_hr", { flags: ["redundancy"] }, 6),

  chain("dispute", "dispute", "Grievance or dispute", [
    s("initiate", "requester", "Employee or HR raises it"),
    s("dual", ["office:head_hr", "office:head_legal"], "Head of HR and Head of Legal"),
    s("recommend", "office:internal_auditor", "Grievance and ethics committee", { note: "An independent investigator where the matrix requires one." }),
    s("approve", "office:ceo", "Executive Committee Chairperson or the audit committee resolves it"),
  ], "office:head_hr"),

  chain("payroll-off-cycle", "payroll_change", "Off-cycle payroll addition", [
    s("initiate", "role:hr_officer", "Payroll specialist"),
    s("review", "office:head_hr", "Head of HR"),
    s("dual", ["office:head_finance", "office:ceo"], "Head of Finance and Executive Committee Chairperson both approve"),
  ], "role:hr_officer", { flags: ["off_cycle"] }, 10),
  chain("payroll-change", "payroll_change", "Payroll change", [
    s("initiate", "role:hr_officer", "Payroll specialist, by the 20th"),
    s("review", "office:head_hr", "Head of HR"),
    s("recommend", "office:head_finance", "Head of Finance"),
    s("approve", "office:company_md", "Company MD for the employing company"),
  ], "role:hr_officer", {}, 20),

  chain("hr-policy", "hr_policy", "HR policy", [
    s("initiate", "office:head_hr", "Head of HR drafts it"),
    s("review", "office:head_legal", "Head of Legal"),
    s("recommend", "office:coo", "COO"),
    s("approve", "office:ceo", "Executive Committee Chairperson approves"),
  ], "office:head_hr"),
  // Procurement (docs/PROCUREMENT-0.18-PLAN.md, 1.7): requisitions by value, awards by value and method.
  chain("requisition-small", "requisition", "Requisition up to GHS 50,000", [
    s("initiate", "requester", "Requester raises it"),
    s("approve", "rel:operational", "Line manager approves", { key: "line_manager" }),
  ], "role:procurement_admin", { maxAmount: "50000" }, 10),
  chain("requisition", "requisition", "Requisition over GHS 50,000", [
    s("initiate", "requester", "Requester raises it"),
    s("approve", "rel:operational", "Line manager approves", { key: "line_manager" }),
    s("review", "role:finance", "Finance confirms the budget"),
    s("approve", "office:company_md", "Company MD approves"),
  ], "role:procurement_admin", {}, 20),
  chain("award-a", "award", "Award up to GHS 20,000", [
    s("initiate", "requester", "Procurement recommends"),
    s("approve", "office:head_procurement", "Head of Procurement approves"),
  ], "role:procurement_admin", { maxAmount: "20000" }, 10),
  chain("award-b", "award", "Award up to GHS 200,000", [
    s("initiate", "requester", "Procurement recommends"),
    s("review", "office:head_procurement", "Head of Procurement reviews"),
    s("approve", "office:company_md", "Company MD approves"),
  ], "role:procurement_admin", { maxAmount: "200000" }, 20),
  chain("award-c", "award", "Award up to GHS 1,000,000", [
    s("initiate", "requester", "Procurement recommends"),
    s("review", "office:head_procurement", "Head of Procurement reviews"),
    s("review", "office:head_finance", "Head of Finance reviews"),
    s("approve", "office:ceo", "Executive Committee Chairperson approves"),
  ], "role:procurement_admin", { maxAmount: "1000000" }, 30),
  chain("award-d", "award", "Award over GHS 1,000,000", [
    s("initiate", "requester", "Procurement recommends"),
    s("review", "office:head_procurement", "Head of Procurement reviews"),
    s("review", "office:head_finance", "Head of Finance reviews"),
    s("approve", "office:ceo", "Executive Committee Chairperson approves"),
    s("approve", "office:board_chair", "The holding company's Board of Directors approves (recorded by the Board Chair)"),
  ], "role:procurement_admin", {}, 40),
  chain("award-direct-a", "award_direct", "Direct award up to GHS 20,000", [
    s("initiate", "requester", "Procurement recommends"),
    s("review", "office:head_procurement", "Head of Procurement reviews"),
    s("approve", "office:company_md", "Company MD approves"),
  ], "role:procurement_admin", { maxAmount: "20000" }, 10),
  chain("award-direct-b", "award_direct", "Direct award up to GHS 200,000", [
    s("initiate", "requester", "Procurement recommends"),
    s("review", "office:head_procurement", "Head of Procurement reviews"),
    s("review", "office:head_finance", "Head of Finance reviews"),
    s("approve", "office:company_md", "Company MD approves"),
  ], "role:procurement_admin", { maxAmount: "200000" }, 20),
  chain("award-direct-c", "award_direct", "Direct award up to GHS 1,000,000", [
    s("initiate", "requester", "Procurement recommends"),
    s("review", "office:head_procurement", "Head of Procurement reviews"),
    s("review", "office:head_finance", "Head of Finance reviews"),
    s("approve", "office:ceo", "Executive Committee Chairperson approves"),
  ], "role:procurement_admin", { maxAmount: "1000000" }, 30),
  chain("award-direct-d", "award_direct", "Direct award over GHS 1,000,000", [
    s("initiate", "requester", "Procurement recommends"),
    s("review", "office:head_procurement", "Head of Procurement reviews"),
    s("review", "office:head_finance", "Head of Finance reviews"),
    s("approve", "office:ceo", "Executive Committee Chairperson approves"),
    s("approve", "office:board_chair", "The holding company's Board of Directors approves (recorded by the Board Chair)"),
  ], "role:procurement_admin", {}, 40),
];

const ROLE_WHO = ["role:viewer", "role:staff", "role:approver", "role:finance", "role:admin", "role:hr_manager", "role:hr_officer", "role:hr_admin", "role:procurement_buyer", "role:procurement_approver", "role:procurement_admin"];

function validWho(who: string): boolean {
  if (who === "requester" || who === "rel:operational" || who === "rel:functional") return true;
  if (who.startsWith("office:")) return Boolean(OFFICE_KINDS[who.slice(7)]);
  return ROLE_WHO.includes(who);
}

/** Describe who acts, for screens: "Head of HR", "Their line manager". */
export function whoLabel(who: string): string {
  if (who === "requester") return "The person who starts it";
  if (who === "rel:operational") return "Their line manager";
  if (who === "rel:functional") return "Their functional supervisor";
  if (who.startsWith("office:")) return OFFICE_KINDS[who.slice(7)] || who;
  const roles: Record<string, string> = { "role:viewer": "Viewers", "role:staff": "Staff", "role:approver": "Approvers", "role:finance": "Finance", "role:admin": "Admins", "role:hr_manager": "HR managers", "role:hr_officer": "HR officers", "role:hr_admin": "HR admins", "role:procurement_buyer": "Buyers", "role:procurement_approver": "Procurement approvers", "role:procurement_admin": "Procurement admins" };
  return roles[who] || who;
}

interface ChainRow {
  id: string;
  module: Module;
  area: string;
  title: string;
  conditions: string;
  steps: string;
  record_keeper: string;
  sort: number;
  active: number;
}

const fromRow = (r: ChainRow): Chain => ({ id: r.id, module: r.module, area: r.area, title: r.title, conditions: JSON.parse(r.conditions), steps: JSON.parse(r.steps), recordKeeper: r.record_keeper, sort: r.sort, active: Boolean(r.active) });

/** Add any starting chain that is missing. Chains already there are never touched. */
export async function ensureChains(env: Env): Promise<void> {
  const now = nowIso();
  await env.DB.batch(
    DEFAULT_CHAINS.map((c) =>
      env.DB.prepare("INSERT OR IGNORE INTO approval_chains (id, module, area, title, conditions, steps, record_keeper, sort, active, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'centra', ?)").bind(
        c.id,
        c.module,
        c.area,
        c.title,
        JSON.stringify(c.conditions),
        JSON.stringify(c.steps),
        c.recordKeeper,
        c.sort,
        now,
      ),
    ),
  );
}

export async function chainsFor(env: Env, area: string): Promise<Chain[]> {
  await ensureChains(env);
  const { results } = await env.DB.prepare("SELECT * FROM approval_chains WHERE area = ? ORDER BY sort, id").bind(area).all<ChainRow>();
  return results.map(fromRow);
}

/** Who may change chains: a Finance admin on the holding company, or the module's admin there. */
async function mayEditChains(env: Env, tree: Tree, finance: Map<string, Role>, email: string, module: Module): Promise<boolean> {
  const top = [...tree.byId.values()].find((u) => u.kind === "holding" && !u.parentId);
  if (!top) return false;
  if (atLeast(finance.get(top.id), "admin")) return true;
  if (module === "finance") return false;
  const own = await moduleAccessFor(env, tree, email, module);
  return own.get(top.id) === "admin";
}

export async function listChains(env: Env, tree: Tree, finance: Map<string, Role>, email: string) {
  await ensureChains(env);
  const { results } = await env.DB.prepare("SELECT * FROM approval_chains ORDER BY module, area, sort, id").all<ChainRow>();
  const editable: Record<string, boolean> = {};
  for (const m of ["finance", "hr", "procurement"] as Module[]) editable[m] = await mayEditChains(env, tree, finance, email, m);
  return {
    chains: results.map(fromRow),
    areas: AREAS,
    offices: OFFICE_KINDS,
    roles: ROLE_WHO.map((r) => ({ id: r, label: whoLabel(r) })),
    editable,
  };
}

function cleanSteps(raw: unknown): ChainStep[] {
  if (!Array.isArray(raw) || !raw.length) throw new InvoiceError("A chain needs at least one step");
  if (raw.length > 12) throw new InvoiceError("A chain can have up to 12 steps");
  return raw.map((x, i) => {
    const step = (x || {}) as Record<string, unknown>;
    const kind = String(step.kind || "") as StepKind;
    if (!STEP_KINDS.includes(kind)) throw new InvoiceError(`Step ${i + 1}: choose initiate, review, recommend, approve or dual`);
    const who = (Array.isArray(step.who) ? step.who : [step.who]).map((w) => String(w || "").trim()).filter(Boolean);
    if (!who.length) throw new InvoiceError(`Step ${i + 1}: say who acts`);
    for (const w of who) if (!validWho(w)) throw new InvoiceError(`Step ${i + 1}: "${w}" is not an office, a reporting line or a role`);
    if (kind === "dual" && who.length < 2) throw new InvoiceError(`Step ${i + 1}: a dual approval needs two people or offices`);
    const label = String(step.label || "").trim().slice(0, 120) || whoLabel(who[0]);
    const out: ChainStep = { kind, who, label };
    if (step.key) out.key = String(step.key).slice(0, 30);
    if (step.note) out.note = String(step.note).trim().slice(0, 240);
    return out;
  });
}

function cleanConditions(raw: unknown): ChainConditions {
  const c = (raw || {}) as Record<string, unknown>;
  const out: ChainConditions = {};
  if (Array.isArray(c.categories) && c.categories.length) out.categories = c.categories.map((x) => String(x).trim().toLowerCase()).filter(Boolean).slice(0, 10);
  if (typeof c.budgeted === "boolean") out.budgeted = c.budgeted;
  if (typeof c.independentOffice === "boolean") out.independentOffice = c.independentOffice;
  for (const k of ["minAmount", "maxAmount"] as const) {
    if (c[k] !== undefined && c[k] !== "" && c[k] !== null) {
      const d = Dec.parse(String(c[k]).replace(/,/g, ""));
      if (!d) throw new InvoiceError(`${k === "minAmount" ? "The lowest" : "The highest"} amount must be a number`);
      out[k] = d.toFixed(2);
    }
  }
  if (c.minDays !== undefined && c.minDays !== "" && c.minDays !== null) {
    const n = Number(c.minDays);
    if (!Number.isInteger(n) || n < 0 || n > 366) throw new InvoiceError("Days must be a whole number up to 366");
    out.minDays = n;
  }
  if (Array.isArray(c.flags) && c.flags.length) out.flags = c.flags.map((x) => String(x).trim().toLowerCase().replace(/\s+/g, "_")).filter(Boolean).slice(0, 10);
  return out;
}

/** Change a chain (or add one for an area). The change is recorded with what it replaced. */
export async function saveChain(env: Env, tree: Tree, finance: Map<string, Role>, email: string, id: string | null, body: Record<string, unknown>) {
  await ensureChains(env);
  const area = String(body.area || "");
  const before = id ? await env.DB.prepare("SELECT * FROM approval_chains WHERE id = ?").bind(id).first<ChainRow>() : null;
  if (id && !before) throw new InvoiceError("That chain does not exist", 404);
  const areaInfo = AREAS[before ? before.area : area];
  if (!areaInfo) throw new InvoiceError("Choose a governance area");
  if (!(await mayEditChains(env, tree, finance, email, areaInfo.module))) throw new InvoiceError("Changing approval chains needs the admin role on the holding company, or the module's admin role there", 403);
  const title = String(body.title || before?.title || "").trim().slice(0, 100);
  if (title.length < 3) throw new InvoiceError("Give the chain a name");
  const steps = cleanSteps(body.steps ?? (before ? JSON.parse(before.steps) : undefined));
  const conditions = cleanConditions(body.conditions ?? (before ? JSON.parse(before.conditions) : {}));
  const recordKeeper = String(body.recordKeeper ?? before?.record_keeper ?? "").trim();
  if (recordKeeper && !validWho(recordKeeper)) throw new InvoiceError("The record keeper must be an office or a role");
  const sort = Number.isInteger(Number(body.sort)) ? Number(body.sort) : before?.sort ?? 50;
  const active = body.active === undefined ? (before ? before.active : 1) : body.active ? 1 : 0;
  // The expenditure chain must keep its two named steps: the code looks them up.
  if ((before?.id ?? "") === "expenditure") {
    for (const key of ["line_manager", "oversight"]) if (!steps.some((st) => st.key === key)) throw new InvoiceError("The expenditure chain must keep its line manager and operational oversight steps; change who holds them instead");
    if (!active) throw new InvoiceError("The expenditure chain cannot be switched off");
  }
  const chainId = before?.id ?? `${areaInfo === AREAS[area] ? area : "chain"}-${crypto.randomUUID().slice(0, 8)}`;
  const now = nowIso();
  const after: Chain = { id: chainId, module: areaInfo.module, area: before ? before.area : area, title, conditions, steps, recordKeeper, sort, active: Boolean(active) };
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO approval_chains (id, module, area, title, conditions, steps, record_keeper, sort, active, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET title = excluded.title, conditions = excluded.conditions, steps = excluded.steps, record_keeper = excluded.record_keeper, sort = excluded.sort, active = excluded.active, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    ).bind(chainId, after.module, after.area, title, JSON.stringify(conditions), JSON.stringify(steps), recordKeeper, sort, active, email, now),
    env.DB.prepare("INSERT INTO approval_chain_changes (id, chain_id, before, after, changed_by, changed_at) VALUES (?, ?, ?, ?, ?, ?)").bind(crypto.randomUUID(), chainId, before ? JSON.stringify(fromRow(before)) : null, JSON.stringify(after), email, now),
  ]);
  return after;
}

/** The record of changes to a chain, newest first. */
export async function chainHistory(env: Env, id: string) {
  const { results } = await env.DB.prepare("SELECT c.id, c.before, c.after, c.changed_by, c.changed_at, u.name FROM approval_chain_changes c LEFT JOIN users u ON lower(u.email) = lower(c.changed_by) WHERE c.chain_id = ? ORDER BY c.changed_at DESC LIMIT 50").bind(id).all<{ id: string; before: string | null; after: string; changed_by: string; changed_at: string; name: string | null }>();
  return { changes: results.map((r) => ({ id: r.id, before: r.before ? JSON.parse(r.before) : null, after: JSON.parse(r.after), by: r.changed_by, byName: r.name || r.changed_by, at: r.changed_at })) };
}

/** Facts about one case, for picking the chain. */
export interface ChainFacts {
  category?: string;
  budgeted?: boolean;
  amount?: string;
  days?: number;
  flags?: string[];
  independentOffice?: boolean;
}

export function matches(c: ChainConditions, f: ChainFacts): boolean {
  if (c.categories && !(f.category && c.categories.includes(f.category.toLowerCase()))) return false;
  if (c.budgeted !== undefined && f.budgeted !== c.budgeted) return false;
  if (c.independentOffice !== undefined && Boolean(f.independentOffice) !== c.independentOffice) return false;
  if (c.minDays !== undefined && !(typeof f.days === "number" && f.days >= c.minDays)) return false;
  if (c.flags && !c.flags.every((x) => (f.flags || []).map((y) => y.toLowerCase()).includes(x))) return false;
  const amount = f.amount !== undefined ? Dec.parse(String(f.amount).replace(/,/g, "")) : null;
  if (c.minAmount !== undefined && !(amount && amount.cmp(Dec.parse(c.minAmount) as Dec) >= 0)) return false;
  if (c.maxAmount !== undefined && !(amount && amount.cmp(Dec.parse(c.maxAmount) as Dec) <= 0)) return false;
  return true;
}

/** The chain that applies to a case: the first active one for the area whose conditions hold. */
export async function chainFor(env: Env, area: string, facts: ChainFacts = {}): Promise<Chain | null> {
  const list = (await chainsFor(env, area)).filter((c) => c.active);
  return list.find((c) => matches(c.conditions, facts)) ?? null;
}

/** People who hold a role (Finance, HR or Procurement) on a unit, for "role:" steps. */
async function roleHolders(env: Env, tree: Tree, unitId: string, who: string): Promise<string[]> {
  const name = who.slice(5);
  const chainIds = tree.chain(unitId).map((u) => u.id);
  if (!chainIds.length) return [];
  const marks = chainIds.map(() => "?").join(",");
  const finance: Record<string, string[]> = { viewer: ["viewer", "staff", "approver", "finance", "admin"], staff: ["staff", "approver", "finance", "admin"], approver: ["approver", "finance", "admin"], finance: ["finance", "admin"], admin: ["admin"] };
  if (finance[name]) {
    const roles = finance[name];
    const { results } = await env.DB.prepare(`SELECT DISTINCT u.email FROM memberships m JOIN users u ON u.email_norm = m.email_norm WHERE u.active = 1 AND m.entity_id IN (${marks}) AND m.role IN (${roles.map(() => "?").join(",")})`).bind(...chainIds, ...roles).all<{ email: string }>();
    return results.map((r) => r.email);
  }
  const [module, role] = name.startsWith("hr_") ? ["hr", name.slice(3)] : ["procurement", name.replace(/^procurement_/, "")];
  const { results } = await env.DB.prepare(`SELECT DISTINCT u.email, m.role FROM module_roles m JOIN users u ON u.email_norm = m.email_norm WHERE u.active = 1 AND m.module = ? AND m.entity_id IN (${marks})`).bind(module, ...chainIds).all<{ email: string; role: string }>();
  return results.filter((r) => moduleAtLeast(module as "hr" | "procurement", r.role, role)).map((r) => r.email);
}

/** For HR cases: the person's group unit, so a Company MD step finds its stand-in at the holding company. */
export interface HrSubject {
  orgUnitId: string | null;
}

/** Who acts on one "who" for a case: emails, possibly empty when the office is vacant. */
export async function resolveWho(env: Env, tree: Tree, unitId: string, who: string, subject: string, hr?: HrSubject): Promise<string[]> {
  if (who === "requester") return subject ? [subject] : [];
  if (who === "rel:operational" || who === "rel:functional") {
    const m = subject ? await managerOf(env, subject, who === "rel:operational" ? "operational" : "functional") : null;
    return m ? [m.email] : [];
  }
  if (who.startsWith("office:")) {
    const h = hr && who === "office:company_md" ? await companyMdFor(env, tree, unitId, { orgUnitId: hr.orgUnitId, subject }) : await officeHolderFor(env, tree, unitId, who.slice(7));
    return h ? [h.email] : [];
  }
  if (who.startsWith("role:")) return roleHolders(env, tree, unitId, who);
  return [];
}

/**
 * The chain for a case with every step worked out: who acts (by email and name), and which steps
 * cannot be filled yet (a vacant office, no line manager set).
 */
export async function resolveChain(env: Env, tree: Tree, area: string, unitId: string, subject: string, facts: ChainFacts = {}, hr?: HrSubject) {
  const c = await chainFor(env, area, facts);
  if (!c) return null;
  const names = new Map<string, string>();
  const steps = [];
  for (const st of c.steps) {
    const groups = [];
    for (const who of st.who) {
      const people = await resolveWho(env, tree, unitId, who, subject, hr);
      groups.push({ who, label: whoLabel(who), people });
      for (const p of people) names.set(normaliseEmail(p), p);
    }
    steps.push({ ...st, groups, unfilled: groups.filter((g) => !g.people.length).map((g) => g.label) });
  }
  if (names.size) {
    const list = [...names.keys()];
    const { results } = await env.DB.prepare(`SELECT email_norm, name FROM users WHERE email_norm IN (${list.map(() => "?").join(",")})`).bind(...list).all<{ email_norm: string; name: string }>();
    const named = new Map(results.map((r) => [r.email_norm, r.name]));
    for (const st of steps) for (const g of st.groups) (g as { names?: string[] }).names = g.people.map((p) => named.get(normaliseEmail(p)) || p);
  }
  return { chain: { id: c.id, title: c.title, area: c.area, recordKeeper: c.recordKeeper, recordKeeperLabel: c.recordKeeper ? whoLabel(c.recordKeeper) : "" }, steps };
}

/** The holder(s) of a keyed step in a chain (e.g. the expenditure chain's "oversight"). */
export async function keyedStepPeople(env: Env, tree: Tree, area: string, key: string, unitId: string, subject: string, facts: ChainFacts = {}): Promise<string[]> {
  const c = await chainFor(env, area, facts);
  const step = c?.steps.find((st) => st.key === key);
  if (!step) return [];
  for (const who of step.who) {
    const people = await resolveWho(env, tree, unitId, who, subject);
    if (people.length) return people;
  }
  return [];
}

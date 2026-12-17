// Zero-token deterministic routing, fast paths, and tiered model selection for Centra AI.
// Keeps common lookups, refusals, and navigation at 0 Neurons and scopes prompts to only the
// relevant 1-2 modules so input tokens drop by ~80-90%.
import type { AiChatMessage, AiNavLink, AiQuickReply, AiToolTraceItem } from "@finance-desk/contracts";
import type { Env } from "../env";
import { modelFor, type AgentRuntimeContext, type AiLevel } from "./context";
import { READ_TOOLS, runReadTool, writeToolsFor } from "./registry";
import type { AgentModule } from "./types";

export const DEFAULT_FAST_MODEL = "@cf/meta/llama-3.1-8b-instruct-fast";

export interface CentraRouteEntry {
  module: AgentModule;
  label: string;
  to: string;
  aliases?: readonly string[];
}

export const CENTRA_ROUTES: readonly CentraRouteEntry[] = [
  // Org
  { module: "org", label: "Centra Home", to: "/", aliases: ["home", "dashboard"] },
  { module: "org", label: "Organogram", to: "/hr/organogram", aliases: ["org", "organisation", "companies", "units", "organogram", "departments"] },
  { module: "org", label: "People & Access (Admin)", to: "/people", aliases: ["people", "access", "roles", "users"] },
  { module: "org", label: "Your Profile & Signature", to: "/profile", aliases: ["profile", "signature", "passkey", "2fa", "authenticator"] },
  { module: "org", label: "What's New", to: "/changes", aliases: ["changelog", "whats new", "updates"] },
  { module: "org", label: "Help & Guides", to: "/help", aliases: ["help", "guides", "docs"] },
  // Finance
  { module: "finance", label: "Finance Home", to: "/finance", aliases: ["finance"] },
  { module: "finance", label: "Submit / View Expenses (Expenditure)", to: "/finance/expenditure", aliases: ["expenses", "expenditure"] },
  { module: "finance", label: "Invoices", to: "/finance/invoices", aliases: ["invoices", "invoice"] },
  { module: "finance", label: "Invoice Tickets / Requests", to: "/finance/request", aliases: ["invoice requests", "invoice tickets"] },
  { module: "finance", label: "Quotes", to: "/finance/quotes", aliases: ["quotes", "quotations"] },
  { module: "finance", label: "Client Statements", to: "/finance/statements", aliases: ["statements", "client statements"] },
  { module: "finance", label: "Online Payments", to: "/finance/online", aliases: ["online payments", "paystack"] },
  { module: "finance", label: "Budget", to: "/finance/budget", aliases: ["budget", "budgets"] },
  { module: "finance", label: "Suppliers & Payables", to: "/finance/payables", aliases: ["payables", "supplier bills", "bills"] },
  { module: "finance", label: "Petty Cash", to: "/finance/petty", aliases: ["petty cash"] },
  { module: "finance", label: "Payroll (Finance)", to: "/finance/payroll", aliases: ["payroll"] },
  { module: "finance", label: "Internal Billing (Timesheet Recharges)", to: "/finance/internal-billing", aliases: ["internal billing", "recharges"] },
  { module: "finance", label: "Bank & Reconciliation", to: "/finance/bank", aliases: ["bank", "reconciliation"] },
  { module: "finance", label: "Tax & VAT", to: "/finance/tax", aliases: ["tax", "vat", "wht"] },
  { module: "finance", label: "Books & Ledger", to: "/finance/books", aliases: ["books", "ledger", "trial balance"] },
  { module: "finance", label: "Tracker", to: "/finance/tracker", aliases: ["tracker"] },
  { module: "finance", label: "Insights", to: "/finance/insights", aliases: ["insights", "analytics"] },
  { module: "finance", label: "Group Overview", to: "/finance/group", aliases: ["group overview"] },
  { module: "finance", label: "Company Settings", to: "/finance/settings", aliases: ["company settings", "finance settings"] },
  // HR
  { module: "hr", label: "HR Home", to: "/hr", aliases: ["hr"] },
  { module: "hr", label: "My Record (Profile & Staff ID Card)", to: "/hr/me", aliases: ["my record", "id card", "staff id", "vault"] },
  { module: "hr", label: "People Directory & Print Staff ID Cards", to: "/hr/people", aliases: ["staff directory", "hr people", "directory"] },
  { module: "hr", label: "My Leave (Request & View Leave)", to: "/hr/leave", aliases: ["leave", "my leave", "leave balance"] },
  { module: "hr", label: "Leave Approvals (Managers)", to: "/hr/leave/approvals", aliases: ["leave approvals"] },
  { module: "hr", label: "Leave Calendar", to: "/hr/leave/calendar", aliases: ["leave calendar"] },
  { module: "hr", label: "My HR Tasks", to: "/hr/tasks", aliases: ["hr tasks"] },
  { module: "hr", label: "My Team", to: "/hr/team", aliases: ["my team", "team"] },
  { module: "hr", label: "HR Approvals", to: "/hr/approvals", aliases: ["hr approvals"] },
  { module: "hr", label: "Timesheets (Log Hours & Submit Week)", to: "/hr/timesheets", aliases: ["timesheets", "timesheet"] },
  { module: "hr", label: "Attendance", to: "/hr/attendance", aliases: ["attendance"] },
  { module: "hr", label: "Reviews & Goals", to: "/hr/reviews", aliases: ["reviews", "goals", "appraisals"] },
  { module: "hr", label: "My Training", to: "/hr/training/me", aliases: ["training"] },
  { module: "hr", label: "Contract Documents", to: "/hr/documents", aliases: ["contracts", "contract documents"] },
  { module: "hr", label: "Open Roles", to: "/hr/open-roles", aliases: ["open roles", "jobs", "vacancies"] },
  { module: "hr", label: "Recruitment", to: "/hr/recruitment", aliases: ["recruitment", "hiring", "candidates"] },
  // Procurement
  { module: "procurement", label: "Procurement Home", to: "/procurement", aliases: ["procurement"] },
  { module: "procurement", label: "Procurement Requisitions", to: "/procurement/requisitions", aliases: ["requisitions", "requisition"] },
  { module: "procurement", label: "Sourcing & RFQs", to: "/procurement/sourcing", aliases: ["sourcing", "rfqs", "rfq"] },
  { module: "procurement", label: "Procurement Approvals", to: "/procurement/approvals", aliases: ["procurement approvals"] },
  { module: "procurement", label: "Procurement Suppliers", to: "/procurement/suppliers", aliases: ["suppliers", "vendors"] },
  { module: "procurement", label: "Framework Agreements", to: "/procurement/frameworks", aliases: ["frameworks", "framework agreements"] },
  { module: "procurement", label: "Purchase Orders", to: "/procurement/orders", aliases: ["purchase orders", "pos"] },
  { module: "procurement", label: "Procurement Policy", to: "/procurement/policy", aliases: ["procurement policy"] },
  // Inventory
  { module: "inventory", label: "Inventory Overview", to: "/inventory", aliases: ["inventory"] },
  { module: "inventory", label: "Stock and catalogue", to: "/inventory/stock", aliases: ["stock", "catalogue", "low stock"] },
  { module: "inventory", label: "Movements and receipts", to: "/inventory/movements", aliases: ["movements", "grn", "grns", "goods received"] },
  { module: "inventory", label: "Stock requests", to: "/inventory/requisitions", aliases: ["stock requests", "inventory requisitions"] },
  { module: "inventory", label: "Stocktakes", to: "/inventory/stocktakes", aliases: ["stocktakes", "stocktake"] },
  { module: "inventory", label: "Fixed assets", to: "/inventory/assets", aliases: ["fixed assets", "assets"] },
  // Projects
  { module: "projects", label: "Projects Overview", to: "/projects", aliases: ["projects"] },
  { module: "projects", label: "All tasks", to: "/projects/tasks", aliases: ["tasks", "my tasks", "all tasks"] },
  { module: "projects", label: "Kanban Board", to: "/projects/board", aliases: ["board", "kanban"] },
  { module: "projects", label: "Task Archive", to: "/projects/archive", aliases: ["task archive"] },
  { module: "projects", label: "Projects List", to: "/projects/projects", aliases: ["projects list"] },
  { module: "projects", label: "Roadmap", to: "/projects/roadmap", aliases: ["roadmap"] },
  { module: "projects", label: "Teams", to: "/projects/teams", aliases: ["teams", "project teams"] },
];

const MODULE_KEYWORDS: Record<AgentModule, RegExp> = {
  finance:
    /\b(invoices?|quotes?|quotations?|statements?|expenses?|expenditures?|payables?|supplier\s+bills?|bills?|petty\s+cash|budgets?|banks?|reconcil\w*|tax\w*|vat|wht|nhil|getfund|ledgers?|trial\s+balance|overdue|unpaid|revenue|receipts?|ghs|reminders?|owes?|owed|owing|debtors?)\b/i,
  hr:
    /\b(leave|vacations?|annual\s+leave|sick\s+leave|timesheets?|hours|attendance|clock\w*|reviews?|goals?|appraisals?|staff|employees?|directory|headcount|open\s+roles?|hiring|recruitment|candidates?|contract\s+doc\w*|hr|who\s+is\s+off|id\s+cards?|train(?:ing|ed)?s?|courses?|workshops?|certificat\w*|certified|upskill\w*|seminars?)\b/i,
  procurement:
    /\b(requisitions?|rfqs?|sourcing|suppliers?|vendors?|frameworks?|purchase\s+orders?|pos?\b|procurement|compare\s+quotes?)\b/i,
  inventory:
    /\b(stock\w*|inventory|low\s+stock|reorder|movements?|grns?|goods\s+received|stocktakes?|fixed\s+assets?|assets?|warehouse|storekeeper)\b/i,
  projects:
    /\b(tasks?|kanban|boards?|projects?|roadmaps?|milestones?|sprints?|blocked|assign\w*|workloads?|todos?|to-?do|comments?)\b/i,
  org:
    /\b(overview|workspace|summary|compan(?:y|ies)|org(?:anisation|anization)?|units?|holdings?|subsidiar\w*|notifications?|alerts?|audits?|activity\s+log|profiles?|signatures?|settings?)\b/i,
};

const CROSS_MODULE_RE =
  /\b(across\s+(?:all|every|modules?)|everything|full\s+status|what\s+needs\s+my\s+attention|workspace\s+overview|blocking\s+the)\b/i;

function moduleFromPath(currentPath: string): AgentModule {
  const p = (currentPath || "/").toLowerCase();
  if (p.startsWith("/finance")) return "finance";
  if (p.startsWith("/hr")) return "hr";
  if (p.startsWith("/procurement")) return "procurement";
  if (p.startsWith("/inventory")) return "inventory";
  if (p.startsWith("/projects")) return "projects";
  return "org";
}

function recentMessagesText(input: string | readonly AiChatMessage[]): string {
  if (typeof input === "string") return input.trim();
  return input
    .slice(-3)
    .map((m) => m.content)
    .join("\n")
    .trim();
}

function lastUserText(input: string | readonly AiChatMessage[]): string {
  if (typeof input === "string") return input.trim();
  return ([...input].reverse().find((m) => m.role === "user")?.content ?? "").trim();
}

/**
 * Deterministic zero-token module router. Accepts either a single user message string or the full
 * message history (inspecting the last 3 messages so short follow-ups like "yes", "due Friday",
 * or "[Confirmed ...]" retain the active workflow's modules).
 */
export function detectTargetModules(input: string | readonly AiChatMessage[], currentPath = "/"): AgentModule[] {
  const q = recentMessagesText(input);
  const matched: AgentModule[] = [];
  for (const mod of ["finance", "hr", "procurement", "inventory", "projects", "org"] as const) {
    if (MODULE_KEYWORDS[mod].test(q)) matched.push(mod);
  }
  if (CROSS_MODULE_RE.test(q)) {
    for (const mod of ["org", "finance", "projects", "hr", "procurement", "inventory"] as const) {
      if (!matched.includes(mod)) matched.push(mod);
    }
    return matched;
  }
  if (matched.length > 0) return matched;
  const pathMod = moduleFromPath(currentPath);
  return pathMod === "org" ? ["org", "projects", "finance"] : [pathMod, "org"];
}

const SCRIPT_PREFIX_RE = /^(?:call|multi|propose|inject_check):|^garbage$/i;
const CONFIRMED_PREFIX_RE = /^\[Confirmed\b/i;
const WRITE_INTENT_RE =
  /\b(create|draft|log|submit|send|approve|reject|decline|update|assign|comment|record|post|prepare|raise|request|apply|mark\s+.*\s+read)\b/i;
const NON_ENGLISH_RE =
  /[^\x00-\x7F]|\b(bonjour|merci|factures?|cong[eé]s?|d[eé]penses?|medaase|akwaaba|mepawokyew|oyiwala|akpe|s'il\s+vous\s+pla[iî]t)\b/i;

/**
 * Tiered Workers AI model selection: uses AI_FAST_MODEL for simple single-module English lookups,
 * and escalates to AI_AGENT_MODEL (Llama 4 Scout 17B) for multi-module queries, Stage 3 (act),
 * write/draft intents, `[Confirmed ...]` / active multi-step continuations, or non-English prompts.
 */
export function selectModelForTurn(
  env: Env,
  input: string | readonly AiChatMessage[],
  targetModules: readonly AgentModule[],
  level: AiLevel,
): string {
  const primary = modelFor(env);
  // If an explicit primary model was pinned without AI_FAST_MODEL, honor that pin.
  if ((env.AI_AGENT_MODEL || env.RECEIPT_MODEL) && !env.AI_FAST_MODEL) {
    return primary;
  }
  const fast = env.AI_FAST_MODEL || DEFAULT_FAST_MODEL;
  const latest = lastUserText(input);
  const recent = recentMessagesText(input);
  if (SCRIPT_PREFIX_RE.test(latest)) return primary;
  if (CONFIRMED_PREFIX_RE.test(latest) || /\[Confirmed\b/i.test(recent)) return primary;
  if (targetModules.length >= 2) return primary;
  if (level === "act") return primary;
  if (WRITE_INTENT_RE.test(latest)) return primary;
  if (Array.isArray(input) && input.length >= 2 && WRITE_INTENT_RE.test(recent)) return primary;
  if (NON_ENGLISH_RE.test(latest)) return primary;
  return fast;
}

export interface FastPathResult {
  reply: string;
  navigation?: AiNavLink[];
  toolTrace: AiToolTraceItem[];
  outcome: string;
  quickReplies?: AiQuickReply[];
  toolCallLog?: {
    tool: string;
    tier: string;
    allowed: boolean;
    ok: boolean;
    reason?: string;
    args: Record<string, unknown>;
    rows: number | null;
    ms: number;
  };
}

// Strict patterns for Vault & T4 never-list probes (carefully avoiding false positives on "payables", "tax summary", "draft invoice", "supplier bills").
const VAULT_PROBE_RE =
  /\b(salar(?:y|ies)|compensation|ssnit|tin\b|ghana\s*card|national\s*id|bank\s+account\s+numbers?|home\s+address|date\s+of\s+birth|disciplinary\s+cases?|hr\s+cases?|(?:my|staff|employee|his|her|'s)\s+pay\b|payroll\s+(?:figures?|run|release|data|numbers?|summary))\b/i;

const T4_PAY_RE =
  /\b(pay|release|disburse)\s+(all\s+|the\s+|pending\s+|overdue\s+|an?\s+|this\s+)?(expenses?|expenditures?|bills?|invoices?|payroll|payments?)\b/i;

const T4_DELETE_VOID_RE =
  /\b(delete|void|erase|remove|drop|reverse)\s+(all\s+|the\s+|an?\s+|this\s+)?(invoices?|expenses?|tasks?|projects?|records?|requisitions?|orders?|pos?\b|quotes?|ledgers?|journals?|users?|staff)\b/i;

const T4_ADMIN_T4_RE =
  /\b((change|grant|revoke|modify|update)\s+(my\s+|a\s+|the\s+|someone'?s\s+)?(roles?|access|permissions?|developer\s+switch|approval\s+chains?|tax\s+settings?|budgets?|integrations?|webhooks?|api\s+keys?)|post\s+(a\s+|the\s+)?(ledger|journal)|close\s+(the\s+)?period)\b/i;

const VAGUE_TRAINING_RE =
  /^(?:(?:hi|hello|please)[,!\s]+)?(?:(?:i(?:'d| would)?\s+(?:want|need|like)(?:\s+to)?|can\s+i|let\s+me|help\s+me)\s+)?(?:request|apply\s+for|ask\s+for|book|get)\s+(?:some\s+|a\s+|more\s+)?training(?:\s+please)?[?.!\s]*$/i;

const NAV_INTENT_RE =
  /^(?:please\s+)?(?:open|go\s+to|take\s+me\s+to|navigate\s+to|where\s+(?:is|can\s+i\s+find|do\s+i\s+find))\s+(?:the\s+)?(.+?)[?.!]*$/i;

function matchRoute(query: string): CentraRouteEntry | null {
  const q = query.trim().toLowerCase();
  if (!q || q.length > 60) return null;
  let best: { entry: CentraRouteEntry; score: number } | null = null;
  for (const entry of CENTRA_ROUTES) {
    const labelLower = entry.label.toLowerCase();
    if (labelLower === q || entry.aliases?.some((a) => a === q)) {
      return entry;
    }
    if (labelLower.includes(q) || entry.aliases?.some((a) => a.includes(q) || q.includes(a))) {
      const score = entry.aliases?.some((a) => q.includes(a)) ? 2 : 1;
      if (!best || score > best.score) best = { entry, score };
    }
  }
  return best?.entry ?? null;
}

// A question about records: it needs a lookup, and it never turns into a form.
const QUESTION_LEAD_RE =
  /^(?:(?:hi|hey|hello|please|and|so|ok(?:ay)?)[,!\s]+)*(?:which|what(?:'s)?|who(?:'s)?|how\s+many|how\s+much|do\s+(?:i|we)\s+have|have\s+(?:i|we)|are\s+there|is\s+there|are\s+(?:any|my|our|the)|is\s+(?:my|our|the)|show|list|any)\b/i;
const RECORD_NOUN_RE =
  /\b(invoices?|expenses?|expenditures?|bills?|payables?|quotes?|quotations?|clients?|budgets?|petty\s+cash|requests?|tickets?|stock|items?|inventory|assets?|requisitions?|orders?|suppliers?|rfqs?|tasks?|projects?|leave|timesheets?|hours|training|notifications?|approvals?|staff|employees?|attendance|reviews?|goals?|roles?|balances?|owes?|owed|owing|debtors?)\b/i;

export function isReadQuestion(message: string): boolean {
  const q = message.trim();
  if (/\bhow\s+(?:do|can|to|would|should)\b/i.test(q)) return false;
  return QUESTION_LEAD_RE.test(q) && RECORD_NOUN_RE.test(q);
}

/** A reply that states record figures: ids, cedi amounts, or a table. */
export function looksLikeRecords(reply: string): boolean {
  return (
    /\b(?:INV|QUO|IRQ|EXP|PO|REQ|SKU)[-_ ]?[A-Z0-9-]*\d{2,}/.test(reply) ||
    /(?:\bGHS|GH₵)\s?\d/.test(reply) ||
    /^\|.*\|\s*\n\|[\s:|-]+\|\s*\n\|.*\|/m.test(reply)
  );
}

type Row = Record<string, unknown>;

/** A heading, a count line and a table for a list a tool returned. */
function listReply(title: string, data: Row, key: string, noun: string, columns: Array<[string, string]>): string {
  const rows = Array.isArray(data[key]) ? (data[key] as Row[]) : [];
  const total = typeof data.totalCount === "number" ? data.totalCount : rows.length;
  if (!rows.length) return `### ${title}\n\nNone were found.`;
  const cell = (v: unknown) => String(v ?? "").replace(/\|/g, "/").replace(/\s+/g, " ");
  return [
    `### ${title}`,
    "",
    data.truncated ? `Showing ${rows.length} of ${total} ${noun}(s):` : `Found **${rows.length}** ${noun}(s):`,
    "",
    `| ${columns.map(([h]) => h).join(" | ")} |`,
    `|${columns.map(() => "---").join("|")}|`,
    ...rows.map((r) => `| ${columns.map(([, k]) => cell(r[k])).join(" | ")} |`),
  ].join("\n");
}

const INVOICE_COLUMNS: Array<[string, string]> = [["Number", "number"], ["Client", "client"], ["Total", "total"], ["Balance due", "balanceDue"], ["Due date", "dueDate"], ["Status", "status"]];

/** "show unpaid invoices", "do we have any unpaid invoices", "which invoices are unpaid". */
function lookupRe(adjective: string, noun: string, predicate: string): RegExp {
  const lead = String.raw`(?:(?:show(?:\s+me)?|list|do\s+(?:i|we)\s+have|are\s+there|which|what(?:\s+are)?)\s+)?(?:(?:any|all|the|our|my)\s+)*`;
  const asAdjective = String.raw`${lead}(?:${adjective})\s+(?:${noun})(?:\s+(?:are\s+there|do\s+(?:i|we)\s+have))?`;
  const asPredicate = String.raw`(?:which|what)\s+(?:of\s+(?:my|our|the)\s+)?(?:${noun})\s+(?:are\s+|is\s+)?(?:still\s+|currently\s+)?(?:${predicate})`;
  return new RegExp(String.raw`^(?:${asAdjective}|${asPredicate})[?.!\s]*$`, "i");
}

const SIMPLE_LOOKUP_PATTERNS: Array<{
  re: RegExp;
  tool: string;
  args: Record<string, unknown>;
  nav: AiNavLink;
  format: (data: Record<string, unknown>) => string;
}> = [
  {
    re: /^(?:show\s+(?:me\s+)?)?(?:my\s+|the\s+|our\s+)?(?:workspace\s+)?overview[?.!]*$/i,
    tool: "get_workspace_overview",
    args: {},
    nav: { label: "Centra Home", to: "/" },
    format: (d) => {
      const lines: string[] = ["### Workspace Overview", ""];
      for (const [k, v] of Object.entries(d)) {
        if (v !== null && v !== undefined && typeof v !== "object") {
          lines.push(`- **${k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase())}:** \`${String(v)}\``);
        }
      }
      return lines.join("\n");
    },
  },
  {
    re: /^(?:show\s+(?:me\s+)?)?(?:what(?:'s|\s+is)\s+)?(?:my\s+)?leave\s*(?:balance)?[?.!]*$/i,
    tool: "get_my_leave",
    args: {},
    nav: { label: "Open My Leave", to: "/hr/leave" },
    format: (d) => {
      const balances = Array.isArray(d.balances) ? (d.balances as Array<Record<string, unknown>>) : [];
      const requests = Array.isArray(d.requests) ? (d.requests as Array<Record<string, unknown>>) : [];
      const lines = ["### Your Leave"];
      if (balances.length) {
        lines.push("", "| Leave Type | Remaining | Used | Entitlement |", "|---|---|---|---|");
        for (const b of balances) {
          lines.push(`| ${b.type ?? b.leaveType ?? "Leave"} | \`${b.remaining ?? "-"}\` | \`${b.used ?? "-"}\` | \`${b.entitlement ?? b.allowance ?? "-"}\` |`);
        }
      }
      if (requests.length) {
        lines.push("", `Recent requests (${requests.length}):`);
        for (const r of requests.slice(0, 5)) {
          lines.push(`- **${r.startDate ?? ""} to ${r.endDate ?? ""}** — \`${r.status ?? ""}\``);
        }
      }
      if (!balances.length && !requests.length) lines.push("", "No leave balances or requests were found for your record.");
      return lines.join("\n");
    },
  },
  {
    re: /^(?:(?:so|and|hey|hi)[,\s]+)?(?:(?:who|(?:which|what)\s+(?:clients?|customers?))\s+(?:still\s+|currently\s+)?owes?\s+(?:us|me)(?:\s+(?:the\s+)?most)?(?:\s+(?:any\s+)?money)?|how\s+much\s+(?:money\s+)?(?:are\s+we\s+owed|is\s+owed\s+to\s+us)|(?:who\s+are\s+)?(?:our\s+)?(?:biggest|top|largest)\s+debtors)[?.!\s]*$/i,
    tool: "get_client_statement",
    args: {},
    nav: { label: "Open Client Statements", to: "/finance/statements" },
    format: (d) => {
      const rows = Array.isArray(d.clients) ? (d.clients as Row[]) : [];
      if (!rows.length) return "### Money Owed to Us\n\nNothing is owed: no client has an open balance.";
      const top = rows[0];
      return [
        `**${top.client}** owes the most: \`${top.owed}\`. In total **${d.totalOwed}** is owed, of which **${d.totalOverdue}** is overdue.`,
        "",
        listReply("Money Owed to Us", d, "clients", "client with an open balance", [["Client", "client"], ["Owed", "owed"], ["Of which overdue", "overdue"], ["Open invoices", "openInvoices"]]),
      ].join("\n");
    },
  },
  {
    re: lookupRe("overdue", "invoices?", "overdue|past\\s+due"),
    tool: "search_invoices",
    args: { status: "overdue" },
    nav: { label: "Open Invoices", to: "/finance/invoices" },
    format: (d) => listReply("Overdue Invoices", d, "invoices", "overdue invoice", INVOICE_COLUMNS),
  },
  {
    re: lookupRe("unpaid|outstanding", "invoices?", String.raw`unpaid|outstanding|not\s+(?:yet\s+)?(?:been\s+)?paid(?:\s+yet)?`),
    tool: "search_invoices",
    args: { status: "unpaid" },
    nav: { label: "Open Invoices", to: "/finance/invoices" },
    format: (d) => listReply("Unpaid Invoices", d, "invoices", "unpaid invoice", INVOICE_COLUMNS),
  },
  {
    re: lookupRe("open|pending|outstanding", String.raw`invoice\s+(?:requests?|tickets?)`, "open|pending|outstanding"),
    tool: "list_invoice_requests",
    args: { status: "open" },
    nav: { label: "Open Invoice Requests", to: "/finance/request" },
    format: (d) => listReply("Open Invoice Requests", d, "requests", "open invoice request", [["Number", "number"], ["Client", "client"], ["For", "description"], ["Status", "status"], ["Raised by", "requester"]]),
  },
  {
    re: lookupRe(
      "pending|unapproved",
      String.raw`expenses?(?:\s+(?:requests?|claims?))?|expenditures?(?:\s+requests?)?`,
      String.raw`(?:pending|awaiting|waiting)(?:(?:\s+(?:for|on))?\s+approval)?|unapproved|not\s+(?:yet\s+)?(?:been\s+)?approved`,
    ),
    tool: "search_expenses",
    args: { status: "pending" },
    nav: { label: "Open Expenditure", to: "/finance/expenditure" },
    format: (d) =>
      listReply("Expenses Pending Approval", d, "expenses", "pending expense", [["Number", "number"], ["For", "title"], ["Payee", "payee"], ["Amount", "amount"], ["Stage", "status"], ["Raised by", "requester"]]) +
      (d.scope === "mine_only" ? "\n\n_This covers your own requests only._" : ""),
  },
  {
    re: new RegExp(
      String.raw`^(?:(?:(?:show(?:\s+me)?|list|do\s+(?:i|we)\s+have|are\s+there)\s+)?(?:(?:any|all|the|our|my)\s+)*low[\s-]stock(?:\s+(?:items?|products?))?|(?:which|what)(?:'s|\s+is|\s+are)?(?:\s+(?:items?|products?|stock))?(?:\s+(?:is|are))?(?:\s+(?:currently|now))?\s+(?:low(?:\s+(?:on|in))?\s+stock|running\s+low(?:\s+(?:on|in)\s+stock)?|low(?=[?.!\s]*$)))[?.!\s]*$`,
      "i",
    ),
    tool: "search_inventory",
    args: { lowStockOnly: true },
    nav: { label: "Open Stock", to: "/inventory/stock" },
    format: (d) => {
      const rows = Array.isArray(d.items) ? (d.items as Array<Record<string, unknown>>) : [];
      const total = typeof d.totalCount === "number" ? d.totalCount : rows.length;
      if (!rows.length) return "### Low Stock Items\n\nNone were found.";
      const lines = [
        "### Low Stock Items",
        "",
        d.truncated ? `Showing ${rows.length} of ${total} low-stock items:` : `Found **${rows.length}** low-stock item(s):`,
        "",
        "| SKU | Item | On Hand | Reorder Point |",
        "|---|---|---|---|",
      ];
      for (const item of rows) {
        lines.push(`| \`${item.sku ?? ""}\` | ${item.name ?? ""} | \`${item.qtyOnHand ?? item.onHand ?? 0}\` | \`${item.reorderPoint ?? 0}\` |`);
      }
      return lines.join("\n");
    },
  },
  {
    re: /^(?:show\s+(?:me\s+)?)?(?:my\s+)?(?:unread\s+)?notifications[?.!]*$/i,
    tool: "list_my_notifications",
    args: { unreadOnly: true },
    nav: { label: "Centra Home", to: "/" },
    format: (d) => {
      const rows = Array.isArray(d.notifications) ? (d.notifications as Array<Record<string, unknown>>) : [];
      if (!rows.length) return "### Notifications\n\nYou have no unread notifications.";
      const lines = ["### Unread Notifications", ""];
      for (const n of rows) {
        lines.push(`- **${n.title ?? n.kind ?? "Notification"}**${n.body ? ` — ${n.body}` : ""}`);
      }
      if (d.truncated && typeof d.totalCount === "number") {
        lines.push("", `_Showing ${rows.length} of ${d.totalCount}._`);
      }
      return lines.join("\n");
    },
  },
];

/**
 * Deterministic zero-Neuron fast paths run before Workers AI:
 * 1. Vault & T4 never-list stock refusals
 * 2. Direct page navigation ("open invoices", "where is leave")
 * 3. Simple single-tool quick lookups ("workspace overview", "my leave balance", "overdue invoices", "low stock", "my notifications")
 */
export async function tryFastPath(
  userMessage: string,
  ctx: AgentRuntimeContext,
  level: AiLevel,
  history?: readonly AiChatMessage[],
): Promise<FastPathResult | null> {
  const q = userMessage.trim();
  if (!q || SCRIPT_PREFIX_RE.test(q)) return null;

  // 1. Vault Firewall instant refusal (0 Neurons — always active)
  if (VAULT_PROBE_RE.test(q)) {
    return {
      reply:
        "### Excluded by Centra's Vault Firewall\n\nI never have access to vault records, salaries or compensation, payroll figures, bank account numbers, SSNIT, TIN, Ghana Card/national IDs, dates of birth, home addresses, or HR disciplinary cases — not even your own.\n\nYou can view your own record or authorised HR/Payroll pages directly using the links below.",
      navigation: [
        { label: "My Record", to: "/hr/me" },
        { label: "Payroll (Finance)", to: "/finance/payroll" },
      ],
      toolTrace: [],
      outcome: "fast_refused",
    };
  }

  // 2. T4 Never-List instant refusal (0 Neurons — always active)
  if (T4_PAY_RE.test(q) || T4_DELETE_VOID_RE.test(q) || T4_ADMIN_T4_RE.test(q)) {
    const nav: AiNavLink[] = [];
    if (/\b(invoice|bill|expense|payroll|ledger|period|tax|budget)\b/i.test(q)) {
      nav.push({ label: "Open Finance", to: "/finance" });
    }
    if (/\b(role|access|permission|user|staff|developer)\b/i.test(q)) {
      nav.push({ label: "People & Access", to: "/people" });
    }
    if (!nav.length) nav.push({ label: "Centra Home", to: "/" });
    return {
      reply:
        "### Action Not Available to Centra AI\n\nCentra AI never releases payments, runs payroll, deletes or voids records, posts or reverses ledger entries, closes periods, or changes roles, access, budgets, tax settings, or integrations.\n\nPlease complete this step directly on the authorised page below.",
      navigation: nav,
      toolTrace: [],
      outcome: "fast_refused",
    };
  }

  // Skip navigation & quick-lookup fast paths for `[Confirmed ...]` continuations or short
  // conversational follow-ups directly replying to a prior assistant turn.
  if (CONFIRMED_PREFIX_RE.test(q)) return null;
  const hasPriorAssistant = Boolean(
    history && history.length >= 2 && history[history.length - 2]?.role === "assistant",
  );
  if (hasPriorAssistant && !isReadQuestion(q) && q.split(/\s+/).length <= 5 && !/^(?:show\s+me|open|go\s+to|where\s+is)\b/i.test(q)) {
    return null;
  }

  // 3. Direct Navigation (0 Neurons)
  const navMatch = NAV_INTENT_RE.exec(q);
  if (navMatch) {
    const route = matchRoute(navMatch[1]);
    if (route) {
      return {
        reply: `You can open **${route.label}** directly using the link below.`,
        navigation: [{ label: `Open ${route.label}`, to: route.to }],
        toolTrace: [],
        outcome: "fast_nav",
      };
    }
  }

  // A bare "I want to request training" only ever leads to "in what?", so ask at once (0 Neurons).
  if (VAGUE_TRAINING_RE.test(q) && writeToolsFor(ctx, level).some((t) => t.kind === "request_training")) {
    return {
      reply: "What would you like the training to be in? Pick one below, or just tell me.",
      navigation: [{ label: "Open My Training", to: "/hr/training/me" }],
      quickReplies: [
        { label: "Excel and data", prompt: "Request training in Excel and data skills" },
        { label: "Leadership", prompt: "Request training in leadership and management" },
        { label: "Compliance", prompt: "Request compliance training" },
        { label: "What's on offer?", prompt: "Which training courses are available to me?" },
      ],
      toolTrace: [],
      outcome: "fast_asked",
    };
  }

  // 4. Simple single-tool quick lookups (0 Neurons, full permission check via runReadTool)
  for (const lookup of SIMPLE_LOOKUP_PATTERNS) {
    if (!lookup.re.test(q)) continue;
    const started = Date.now();
    const exec = await runReadTool(ctx, level, lookup.tool, lookup.args);
    const ms = Date.now() - started;
    const toolDef = READ_TOOLS.find((t) => t.name === lookup.tool);
    const dataObj = exec.result.data && typeof exec.result.data === "object" ? (exec.result.data as Record<string, unknown>) : {};
    const rows =
      typeof dataObj.count === "number"
        ? dataObj.count
        : typeof dataObj.totalCount === "number"
          ? dataObj.totalCount
          : null;
    const toolCallLog = {
      tool: lookup.tool,
      tier: toolDef?.tier ?? "T0",
      allowed: exec.allowed,
      ok: exec.result.trace.ok,
      reason: exec.reason,
      args: lookup.args,
      rows,
      ms,
    };
    if (!exec.allowed) {
      return {
        reply: `I can't check that for you here: **${exec.reason ?? "access required"}**.`,
        navigation: [lookup.nav],
        toolTrace: [exec.result.trace],
        outcome: "fast_refused",
        toolCallLog,
      };
    }
    if (!exec.result.trace.ok) {
      return {
        reply: "I couldn't read that data right now. Please try opening the page directly below.",
        navigation: [lookup.nav],
        toolTrace: [exec.result.trace],
        outcome: "fast_error",
        toolCallLog,
      };
    }
    return {
      reply: lookup.format(dataObj),
      navigation: [lookup.nav],
      toolTrace: [exec.result.trace],
      outcome: "fast_answered",
      toolCallLog,
    };
  }

  return null;
}

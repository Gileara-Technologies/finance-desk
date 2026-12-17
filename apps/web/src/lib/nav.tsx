import type { Me, ModuleId } from "@finance-desk/contracts";
import {
  Archive,
  ArrowLeftRight,
  Banknote,
  Bell,
  BookOpen,
  BookOpenCheck,
  Boxes,
  Briefcase,
  Building,
  Calculator,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  CircleHelp,
  ClipboardCheck,
  ClipboardList,
  Clock3,
  Coins,
  Contact,
  CreditCard,
  Crown,
  FileBarChart,
  FileClock,
  FileSignature,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  Gauge,
  Gavel,
  GitBranch,
  GraduationCap,
  Handshake,
  Home,
  IdCard,
  Inbox,
  Kanban,
  Landmark,
  Laptop,
  LineChart,
  ListChecks,
  ListTodo,
  MessageSquarePlus,
  MessagesSquare,
  Network,
  PiggyBank,
  Receipt,
  ReceiptText,
  Scale,
  Settings2,
  ShieldAlert,
  Megaphone,
  Stamp,
  ShieldCheck,
  Target,
  TreePalm,
  Truck,
  User,
  UserCheck,
  UserRoundCheck,
  Users,
  UsersRound,
  Wallet,
  Waypoints,
  Webhook,
} from "lucide-react";
import type { ReactNode } from "react";
import { canSee, type FinancePage } from "@/lib/access";
import { MODULES, MODULE_STATE, type ModuleKey } from "@/lib/modules";

type Unit = Me["units"][number];

/** A sidebar / command-palette entry. Entries sharing a group sit under one heading. */
export interface NavItem {
  label: string;
  icon: ReactNode;
  to: string;
  group: string;
  module: ModuleKey;
  exact?: boolean;
  keywords?: string[];
}

export const MODULE_ORDER: ModuleKey[] = ["centra", "finance", "hr", "procurement", "inventory", "projects"];

export const MODULE_HOME: Record<ModuleKey, string> = {
  centra: "/",
  finance: "/finance",
  hr: "/hr",
  procurement: "/procurement",
  inventory: "/inventory",
  projects: "/projects",
};

const icon = (C: typeof Home) => <C className="h-4 w-4 shrink-0" />;

function centraNav(isAdmin: boolean): NavItem[] {
  return [
    { label: "Home", icon: icon(Home), to: "/", group: "Group", module: "centra", exact: true, keywords: ["dashboard", "hub", "overview"] },
    { label: "Approvals and records", icon: icon(ShieldCheck), to: "/org", group: "Group", module: "centra", keywords: ["approval chains", "vault", "ai activity"] },
    ...(isAdmin
      ? [
          { label: "People and access", icon: icon(Users), to: "/people", group: "Group", module: "centra" as const, keywords: ["roles", "permissions", "users"] },
          { label: "Integrations", icon: icon(Webhook), to: "/integrations", group: "Group", module: "centra" as const, keywords: ["webhooks", "api", "paystack"] },
        ]
      : []),
    { label: "Your profile", icon: icon(User), to: "/profile", group: "You", module: "centra", keywords: ["account", "digest", "passkey"] },
    { label: "What's new", icon: icon(Megaphone), to: "/changes", group: "You", module: "centra", keywords: ["changelog", "releases", "updates"] },
    { label: "Feedback", icon: icon(MessageSquarePlus), to: "/feedback", group: "You", module: "centra", keywords: ["bug", "report", "idea", "suggestion"] },
    { label: "Help", icon: icon(CircleHelp), to: "/help", group: "You", module: "centra", keywords: ["docs", "guide", "support"] },
  ];
}

function hrNav(keepsRecords: boolean): NavItem[] {
  return [
    { label: "Overview", icon: icon(Home), to: "/hr", group: "Me", module: "hr", exact: true },
    { label: "My record", icon: icon(IdCard), to: "/hr/me", group: "Me", module: "hr" },
    { label: "My leave", icon: icon(TreePalm), to: "/hr/leave", group: "Me", module: "hr", keywords: ["vacation", "time off", "pto"] },
    { label: "Onboarding tasks", icon: icon(ListTodo), to: "/hr/tasks", group: "Me", module: "hr" },
    { label: "My training", icon: icon(GraduationCap), to: "/hr/training/me", group: "Me", module: "hr" },
    { label: "Organogram", icon: icon(Network), to: "/hr/organogram", group: "Organisation", module: "hr", keywords: ["org chart", "structure", "canvas"] },
    { label: "Units and teams", icon: icon(Building), to: "/hr/departments", group: "Organisation", module: "hr", keywords: ["departments", "org units", "service units", "component units"] },
    { label: "Offices", icon: icon(Crown), to: "/hr/offices", group: "Organisation", module: "hr", keywords: ["holders", "md", "ceo"] },
    { label: "Stand-ins", icon: icon(UserCheck), to: "/hr/stand-ins", group: "Organisation", module: "hr", keywords: ["cover", "delegate", "away"] },
    ...(keepsRecords ? [{ label: "Reporting lines", icon: icon(GitBranch), to: "/hr/lines", group: "Organisation", module: "hr" as const, keywords: ["line manager"] }] : []),
    { label: "Leave to approve", icon: icon(CalendarCheck), to: "/hr/leave/approvals", group: "Team", module: "hr" },
    { label: "Leave calendar", icon: icon(CalendarDays), to: "/hr/leave/calendar", group: "Team", module: "hr" },
    { label: "My team", icon: icon(UsersRound), to: "/hr/team", group: "Team", module: "hr" },
    { label: "HR approvals", icon: icon(Stamp), to: "/hr/approvals", group: "Team", module: "hr" },
    { label: "Reviews and goals", icon: icon(Target), to: "/hr/reviews", group: "Team", module: "hr" },
    { label: "Attendance", icon: icon(Clock3), to: "/hr/attendance", group: "Team", module: "hr" },
    { label: "Timesheets", icon: icon(FileClock), to: "/hr/timesheets", group: "Team", module: "hr" },
    { label: "Cases", icon: icon(ShieldAlert), to: "/hr/cases", group: "Team", module: "hr" },
    { label: "Contract documents", icon: icon(FileSignature), to: "/hr/documents", group: "Team", module: "hr" },
    { label: "Open roles", icon: icon(Megaphone), to: "/hr/open-roles", group: "Hiring", module: "hr" },
    { label: "My interviews", icon: icon(MessagesSquare), to: "/hr/interviews", group: "Hiring", module: "hr" },
    { label: "Recruitment", icon: icon(Briefcase), to: "/hr/recruitment", group: "Hiring", module: "hr", keywords: ["hiring", "candidates", "jobs"] },
    ...(keepsRecords
      ? [
          { label: "People", icon: icon(Contact), to: "/hr/people", group: "Records", module: "hr" as const, keywords: ["staff", "employees", "directory"] },
          { label: "ID cards", icon: icon(IdCard), to: "/hr/id-cards", group: "Records", module: "hr" as const },
          { label: "Due and expiring", icon: icon(FileClock), to: "/hr/contracts", group: "Records", module: "hr" as const },
          { label: "Detail changes", icon: icon(ClipboardCheck), to: "/hr/changes", group: "Records", module: "hr" as const },
          { label: "Onboarding and exits", icon: icon(Waypoints), to: "/hr/lifecycle", group: "Records", module: "hr" as const },
          { label: "Pay", icon: icon(Banknote), to: "/hr/pay", group: "Pay and performance", module: "hr" as const, keywords: ["salary", "compensation"] },
          { label: "Performance", icon: icon(Gauge), to: "/hr/performance", group: "Pay and performance", module: "hr" as const },
          { label: "Training", icon: icon(BookOpenCheck), to: "/hr/training", group: "Pay and performance", module: "hr" as const },
          { label: "Reports", icon: icon(FileBarChart), to: "/hr/reports", group: "Pay and performance", module: "hr" as const },
          { label: "Leave settings", icon: icon(Settings2), to: "/hr/leave/settings", group: "Settings", module: "hr" as const },
          { label: "Checklist settings", icon: icon(ListChecks), to: "/hr/checklists", group: "Settings", module: "hr" as const },
        ]
      : []),
  ];
}

function financeNav(see: (page: FinancePage) => boolean): NavItem[] {
  const items: (NavItem & { page: FinancePage })[] = [
    { page: "home", label: "Overview", icon: icon(Home), to: "/finance", group: "Overview", module: "finance", exact: true },
    { page: "tracker", label: "Tracker", icon: icon(ListChecks), to: "/finance/tracker", group: "Overview", module: "finance", keywords: ["approvals", "waiting"] },
    { page: "insights", label: "Insights", icon: icon(LineChart), to: "/finance/insights", group: "Overview", module: "finance", keywords: ["analytics", "charts"] },
    { page: "group", label: "Group", icon: icon(Network), to: "/finance/group", group: "Overview", module: "finance", keywords: ["consolidated", "holdings"] },
    { page: "request", label: "Invoice tickets", icon: icon(Inbox), to: "/finance/request", group: "Sales", module: "finance" },
    { page: "quotes", label: "Quotes", icon: icon(FileText), to: "/finance/quotes", group: "Sales", module: "finance", keywords: ["estimates", "proposals"] },
    { page: "invoices", label: "Invoices", icon: icon(ReceiptText), to: "/finance/invoices", group: "Sales", module: "finance", keywords: ["billing", "receivables"] },
    { page: "statements", label: "Client statements", icon: icon(FileSpreadsheet), to: "/finance/statements", group: "Sales", module: "finance" },
    { page: "online", label: "Online payments", icon: icon(CreditCard), to: "/finance/online", group: "Sales", module: "finance", keywords: ["paystack"] },
    { page: "expenditure", label: "Expenditure", icon: icon(Wallet), to: "/finance/expenditure", group: "Spending", module: "finance", keywords: ["expenses", "requisitions"] },
    { page: "budget", label: "Budget", icon: icon(PiggyBank), to: "/finance/budget", group: "Spending", module: "finance" },
    { page: "suppliers", label: "Suppliers", icon: icon(Truck), to: "/finance/payables", group: "Spending", module: "finance", keywords: ["vendors", "payables"] },
    { page: "petty", label: "Petty cash", icon: icon(Coins), to: "/finance/petty", group: "Spending", module: "finance" },
    { page: "payroll", label: "Payroll", icon: icon(Banknote), to: "/finance/payroll", group: "Spending", module: "finance", keywords: ["salaries", "wages"] },
    { page: "payroll", label: "Internal billing", icon: icon(ArrowLeftRight), to: "/finance/internal-billing", group: "Spending", module: "finance", keywords: ["intercompany"] },
    { page: "bank", label: "Bank", icon: icon(Landmark), to: "/finance/bank", group: "Accounts", module: "finance", keywords: ["reconciliation", "cash"] },
    { page: "tax", label: "Tax", icon: icon(Calculator), to: "/finance/tax", group: "Accounts", module: "finance", keywords: ["vat", "nhil", "getfund", "wht"] },
    { page: "books", label: "Books", icon: icon(BookOpen), to: "/finance/books", group: "Accounts", module: "finance", keywords: ["ledger", "journals", "coa"] },
    { page: "settings", label: "Company settings", icon: icon(Settings2), to: "/finance/settings", group: "Settings", module: "finance" },
  ];
  return items.filter((n) => see(n.page));
}

function procurementNav(): NavItem[] {
  return [
    { label: "Overview", icon: icon(Home), to: "/procurement", group: "Work", module: "procurement", exact: true },
    { label: "Requisitions", icon: icon(ClipboardList), to: "/procurement/requisitions", group: "Work", module: "procurement" },
    { label: "Sourcing", icon: icon(Gavel), to: "/procurement/sourcing", group: "Work", module: "procurement", keywords: ["rfq", "bids", "tenders"] },
    { label: "Procurement approvals", icon: icon(Stamp), to: "/procurement/approvals", group: "Work", module: "procurement" },
    { label: "Suppliers", icon: icon(Truck), to: "/procurement/suppliers", group: "Suppliers and orders", module: "procurement", keywords: ["vendors"] },
    { label: "Framework agreements", icon: icon(Handshake), to: "/procurement/frameworks", group: "Suppliers and orders", module: "procurement", keywords: ["contracts"] },
    { label: "Purchase orders", icon: icon(Receipt), to: "/procurement/orders", group: "Suppliers and orders", module: "procurement", keywords: ["po"] },
    { label: "Reports", icon: icon(FileBarChart), to: "/procurement/reports", group: "Rules", module: "procurement" },
    { label: "Policy", icon: icon(Scale), to: "/procurement/policy", group: "Rules", module: "procurement", keywords: ["thresholds"] },
  ];
}

function inventoryNav(): NavItem[] {
  return [
    { label: "Overview", icon: icon(Home), to: "/inventory", group: "Overview", module: "inventory", exact: true },
    { label: "Stock and catalogue", icon: icon(Boxes), to: "/inventory/stock", group: "Stock", module: "inventory", keywords: ["items", "sku", "warehouse"] },
    { label: "Movements and receipts", icon: icon(ArrowLeftRight), to: "/inventory/movements", group: "Stock", module: "inventory", keywords: ["transfers", "receipts"] },
    { label: "Stock requests", icon: icon(ClipboardList), to: "/inventory/requisitions", group: "Operations", module: "inventory" },
    { label: "Stocktakes", icon: icon(ClipboardCheck), to: "/inventory/stocktakes", group: "Operations", module: "inventory", keywords: ["counts", "audit"] },
    { label: "Fixed assets", icon: icon(Laptop), to: "/inventory/assets", group: "Assets", module: "inventory", keywords: ["equipment", "custody", "depreciation"] },
  ];
}

function projectsNav(): NavItem[] {
  return [
    { label: "Overview", icon: icon(Home), to: "/projects", group: "Overview", module: "projects", exact: true },
    { label: "All tasks", icon: icon(ListChecks), to: "/projects/tasks", group: "Work", module: "projects", keywords: ["issues", "tickets"] },
    { label: "Board", icon: icon(Kanban), to: "/projects/board", group: "Work", module: "projects", keywords: ["kanban", "columns"] },
    { label: "Archive", icon: icon(Archive), to: "/projects/archive", group: "Work", module: "projects" },
    { label: "My people", icon: icon(UserRoundCheck), to: "/projects/my-people", group: "Work", module: "projects", keywords: ["assign", "reports", "line managed"] },
    { label: "Projects", icon: icon(FolderKanban), to: "/projects/projects", group: "Planning", module: "projects" },
    { label: "Roadmap", icon: icon(CalendarRange), to: "/projects/roadmap", group: "Planning", module: "projects", keywords: ["timeline", "milestones"] },
    { label: "Teams", icon: icon(UsersRound), to: "/projects/teams", group: "Planning", module: "projects" },
    { label: "Notifications", icon: icon(Bell), to: "/projects/notifications", group: "Workspace", module: "projects" },
  ];
}

/** Which modules the person can open in the Rail and Command Palette. */
export function accessibleModules(me: Me | undefined, unit: Unit | undefined): ModuleKey[] {
  const units = me?.units ?? [];
  const mods: ModuleKey[] = ["centra"];
  for (const key of ["finance", "hr", "procurement", "inventory", "projects"] as ModuleId[]) {
    if (!MODULE_STATE[key].live) continue;
    const held = key === "finance" ? units.some((u) => Boolean(u.role)) : units.some((u) => Boolean(u[key]));
    const enabledForUnit = !unit?.modules || unit.modules[key] !== false;
    if (held && enabledForUnit) mods.push(key);
  }
  return mods;
}

/** Navigation items for a single module. */
export function navForModule(module: ModuleKey, me: Me | undefined, unit: Unit | undefined): NavItem[] {
  const isAdmin = (me?.units ?? []).some((u) => u.role === "admin");
  const keepsRecords = (me?.units ?? []).some((u) => u.hr === "officer" || u.hr === "admin");
  if (module === "hr") return hrNav(keepsRecords);
  if (module === "procurement") return procurementNav();
  if (module === "finance") return financeNav((page) => canSee(page, me, unit));
  if (module === "inventory") return inventoryNav();
  if (module === "projects") return projectsNav();
  return centraNav(isAdmin);
}

/** Every navigation item across all modules the user can access (for Ctrl+K). */
export function allAccessibleNav(me: Me | undefined, unit: Unit | undefined): NavItem[] {
  return accessibleModules(me, unit).flatMap((m) => navForModule(m, me, unit));
}

/** Resolve active route breadcrumbs for the integrated TitleBar. */
export function findBreadcrumb(pathname: string, module: ModuleKey, nav: NavItem[]): { moduleTitle: string; pageLabel?: string } {
  const clean = pathname.replace(/^\/next(?=\/|$)/, "") || "/";
  const moduleTitle = module === "centra" ? "Centra" : MODULES[module].sub;
  // Prefer longest matching route so "/hr/leave/calendar" matches before "/hr/leave".
  let best: NavItem | undefined;
  for (const item of nav) {
    const matched = item.exact ? clean === item.to : clean === item.to || clean.startsWith(`${item.to}/`);
    if (matched && (!best || item.to.length > best.to.length)) best = item;
  }
  return { moduleTitle, pageLabel: best?.label };
}

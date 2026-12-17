// The quick actions card on Home and on each module's overview: one press to start something.
import { Link } from "@tanstack/react-router";
import { Banknote, Boxes, ClipboardList, Clock3, FileText, FolderPlus, Gavel, IdCard, Inbox, ListTodo, PackagePlus, ReceiptText, TreePalm, Truck, UserPlus, UserRoundCheck, UsersRound, Wallet, type LucideIcon } from "lucide-react";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { canSee } from "@/lib/access";
import { askToCreate } from "@/lib/intent";
import { MODULES, type ModuleKey } from "@/lib/modules";
import { useCurrentUnit, useMe } from "@/lib/session";

export interface QuickAction {
  label: string;
  icon: LucideIcon;
  to: string;
  module: Exclude<ModuleKey, "centra">;
  /** Open the page's new-item form on arrival. */
  create?: boolean;
  /** Put in the address, for pages that read it. */
  search?: Record<string, string>;
}

function useActions(): QuickAction[] {
  const me = useMe().data;
  const unit = useCurrentUnit();
  const units = me?.units ?? [];
  const has = (m: "hr" | "procurement" | "inventory" | "projects") => units.some((u) => Boolean(u[m])) && unit?.modules?.[m] !== false;
  const finance = units.some((u) => Boolean(u.role)) && unit?.modules?.finance !== false;
  const keepsRecords = units.some((u) => u.hr === "officer" || u.hr === "admin");
  const see = (page: Parameters<typeof canSee>[0]) => finance && canSee(page, me, unit);
  const all: (QuickAction | false)[] = [
    see("expenditure") && { label: "Ask for money", icon: Wallet, to: "/finance/expenditure", module: "finance", search: { new: "1" } },
    see("request") && { label: "Invoice ticket", icon: Inbox, to: "/finance/request", module: "finance", create: true },
    see("invoices") && { label: "New invoice", icon: ReceiptText, to: "/finance/invoices", module: "finance", create: true },
    see("quotes") && { label: "New quote", icon: FileText, to: "/finance/quotes", module: "finance", create: true },
    see("payroll") && { label: "Payroll", icon: Banknote, to: "/finance/payroll", module: "finance" },
    has("hr") && { label: "Ask for leave", icon: TreePalm, to: "/hr/leave", module: "hr", create: true },
    has("hr") && { label: "Clock in or out", icon: Clock3, to: "/hr/attendance", module: "hr" },
    has("hr") && { label: "My record", icon: IdCard, to: "/hr/me", module: "hr" },
    has("hr") && keepsRecords && { label: "Add a person", icon: UserPlus, to: "/hr/people/new", module: "hr" },
    has("hr") && keepsRecords && { label: "Departments", icon: UsersRound, to: "/hr/departments", module: "hr" },
    has("procurement") && { label: "New requisition", icon: ClipboardList, to: "/procurement/requisitions/new", module: "procurement" },
    has("procurement") && { label: "Sourcing", icon: Gavel, to: "/procurement/sourcing", module: "procurement" },
    has("procurement") && { label: "Suppliers", icon: Truck, to: "/procurement/suppliers", module: "procurement" },
    has("inventory") && { label: "Request stock", icon: PackagePlus, to: "/inventory/requisitions", module: "inventory", create: true },
    has("inventory") && { label: "Items and stock", icon: Boxes, to: "/inventory/stock", module: "inventory" },
    has("projects") && { label: "New task", icon: ListTodo, to: "/projects/tasks", module: "projects", search: { new: "1" } },
    has("projects") && { label: "Assign to my people", icon: UserRoundCheck, to: "/projects/my-people", module: "projects" },
    has("projects") && { label: "New project", icon: FolderPlus, to: "/projects/projects", module: "projects", create: true },
  ];
  return all.filter((a): a is QuickAction => Boolean(a));
}

/** With a module, that module's actions; without, the first few from each, for Home. */
export function QuickActions({ module }: { module?: QuickAction["module"] }) {
  const all = useActions();
  const actions = module ? all.filter((a) => a.module === module) : all.filter((a) => all.filter((b) => b.module === a.module).indexOf(a) < 2);
  if (!actions.length) return null;
  return (
    <Card className="shrink-0">
      <CardHeader>
        <CardTitle>Quick actions</CardTitle>
      </CardHeader>
      <CardBody>
        <nav aria-label="Quick actions" className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-2">
          {actions.map((a) => (
            <Link
              key={a.label}
              to={a.to}
              search={(a.search ?? {}) as never}
              onClick={() => a.create && askToCreate(a.to)}
              className="flex min-h-11 items-center gap-2.5 rounded-lg border border-border px-3 py-2 text-[13px] font-medium text-text transition-colors hover:border-border-strong hover:bg-surface-2"
            >
              <a.icon className="h-4 w-4 shrink-0" style={{ color: MODULES[a.module].accent }} aria-hidden="true" />
              <span className="min-w-0 truncate">{a.label}</span>
            </Link>
          ))}
        </nav>
      </CardBody>
    </Card>
  );
}

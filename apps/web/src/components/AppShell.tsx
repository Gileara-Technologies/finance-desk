import * as Drawer from "@radix-ui/react-dialog";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { GraduationCap, BookOpenCheck, FileSignature, Megaphone, MessagesSquare, Network, UsersRound, Stamp, Banknote, Briefcase, Target, Gauge, Clock3, ShieldAlert, FileBarChart, ListChecks, ListTodo, Waypoints, ArrowLeft, Building, CircleHelp, CalendarDays, CalendarCheck, ClipboardCheck, Contact, FileClock, TreePalm, Settings2, Home, IdCard, LogOut, Menu as MenuIcon, Monitor, Moon, ListChecks as TrackerIcon, LineChart, Landmark, FileText, Wallet, PiggyBank, BookOpen, Coins, ReceiptText, CreditCard, Calculator, FileSpreadsheet, Network as GroupIcon, Inbox, ClipboardList, Gavel, Truck, Handshake, Scale, Receipt, Sparkles, Sun, User, Users, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { auth, serverUrl } from "@/lib/api";
import { MODULES, type ModuleKey } from "@/lib/modules";
import { useCurrentUnit, useMe } from "@/lib/session";
import { useTheme } from "@/lib/theme";
import { DesktopUpdate } from "./DesktopUpdate";
import { NotificationsBell } from "./NotificationsBell";
import { UnitPicker } from "./UnitPicker";
import { Toaster } from "@/lib/toast";
import { canSee, type FinancePage } from "@/lib/access";

type NavItem = { label: string; icon: ReactNode; to?: string; href?: string };

/** Centra's own menu. Pages not moved yet are plain links to the old pages. */
function centraNav(isAdmin: boolean): NavItem[] {
  return [
    { label: "Centra home", icon: <Home className="h-4 w-4" />, to: "/" },
    { label: "Organisation", icon: <Building className="h-4 w-4" />, href: "/org.html" },
    ...(isAdmin ? [{ label: "People and access", icon: <Users className="h-4 w-4" />, href: "/people.html" }] : []),
    { label: "Your profile", icon: <User className="h-4 w-4" />, href: "/profile.html" },
    { label: "What's new", icon: <Sparkles className="h-4 w-4" />, to: "/changes" },
    { label: "Help", icon: <CircleHelp className="h-4 w-4" />, to: "/help" },
  ];
}

/** Centra HR's menu. The People list is for HR officers and admins. */
function hrNav(keepsRecords: boolean): NavItem[] {
  return [
    { label: "HR home", icon: <Home className="h-4 w-4" />, to: "/hr" },
    { label: "My record", icon: <IdCard className="h-4 w-4" />, to: "/hr/me" },
    { label: "My leave", icon: <TreePalm className="h-4 w-4" />, to: "/hr/leave" },
    { label: "Leave to approve", icon: <CalendarCheck className="h-4 w-4" />, to: "/hr/leave/approvals" },
    { label: "Leave calendar", icon: <CalendarDays className="h-4 w-4" />, to: "/hr/leave/calendar" },
    { label: "My tasks", icon: <ListTodo className="h-4 w-4" />, to: "/hr/tasks" },
    { label: "My team", icon: <UsersRound className="h-4 w-4" />, to: "/hr/team" },
    { label: "Contract documents", icon: <FileSignature className="h-4 w-4" />, to: "/hr/documents" },
    { label: "HR approvals", icon: <Stamp className="h-4 w-4" />, to: "/hr/approvals" },
    { label: "Reviews and goals", icon: <Target className="h-4 w-4" />, to: "/hr/reviews" },
    { label: "My training", icon: <GraduationCap className="h-4 w-4" />, to: "/hr/training/me" },
    { label: "Open roles", icon: <Megaphone className="h-4 w-4" />, to: "/hr/open-roles" },
    { label: "My interviews", icon: <MessagesSquare className="h-4 w-4" />, to: "/hr/interviews" },
    { label: "Recruitment", icon: <Briefcase className="h-4 w-4" />, to: "/hr/recruitment" },
    { label: "Attendance", icon: <Clock3 className="h-4 w-4" />, to: "/hr/attendance" },
    { label: "Cases", icon: <ShieldAlert className="h-4 w-4" />, to: "/hr/cases" },
    ...(keepsRecords
      ? [
          { label: "People", icon: <Contact className="h-4 w-4" />, to: "/hr/people" },
          { label: "Reporting lines", icon: <Network className="h-4 w-4" />, to: "/hr/lines" },
          { label: "Due and expiring", icon: <FileClock className="h-4 w-4" />, to: "/hr/contracts" },
          { label: "Detail changes", icon: <ClipboardCheck className="h-4 w-4" />, to: "/hr/changes" },
          { label: "Onboarding and exits", icon: <Waypoints className="h-4 w-4" />, to: "/hr/lifecycle" },
          { label: "Pay", icon: <Banknote className="h-4 w-4" />, to: "/hr/pay" },
          { label: "Performance", icon: <Gauge className="h-4 w-4" />, to: "/hr/performance" },
          { label: "Training", icon: <BookOpenCheck className="h-4 w-4" />, to: "/hr/training" },
          { label: "Reports", icon: <FileBarChart className="h-4 w-4" />, to: "/hr/reports" },
          { label: "Leave settings", icon: <Settings2 className="h-4 w-4" />, to: "/hr/leave/settings" },
          { label: "Checklist settings", icon: <ListChecks className="h-4 w-4" />, to: "/hr/checklists" },
        ]
      : []),
    { label: "Organisation", icon: <Building className="h-4 w-4" />, href: "/org.html" },
  ];
}

/**
 * Centra Finance's menu, in the old pages' order. Pages moved to the new app are router links; the
 * rest are plain links to the old pages until they move (docs/UPGRADE-PLAN.md, Phase 3).
 */
function financeNav(see: (page: FinancePage) => boolean): NavItem[] {
  const i = (C: typeof Home) => <C className="h-4 w-4" />;
  const items: (NavItem & { page: FinancePage })[] = [
    { page: "home", label: "Finance home", icon: i(Home), to: "/finance" },
    { page: "tracker", label: "Tracker", icon: i(TrackerIcon), to: "/finance/tracker" },
    { page: "insights", label: "Insights", icon: i(LineChart), to: "/finance/insights" },
    { page: "group", label: "Group", icon: i(GroupIcon), href: "/group.html" },
    { page: "request", label: "Invoice tickets", icon: i(Inbox), href: "/request.html" },
    { page: "quotes", label: "Quotes", icon: i(FileText), href: "/quotes.html" },
    { page: "invoices", label: "Invoices", icon: i(ReceiptText), to: "/finance/invoices" },
    { page: "orders", label: "Purchase orders", icon: i(Receipt), href: "/orders.html" },
    { page: "expenditure", label: "Expenditure", icon: i(Wallet), to: "/finance/expenditure" },
    { page: "budget", label: "Budget", icon: i(PiggyBank), href: "/budget.html" },
    { page: "statements", label: "Client statements", icon: i(FileSpreadsheet), href: "/statements.html" },
    { page: "suppliers", label: "Suppliers", icon: i(Truck), href: "/payables.html" },
    { page: "bank", label: "Bank", icon: i(Landmark), href: "/bank.html" },
    { page: "online", label: "Online payments", icon: i(CreditCard), href: "/online.html" },
    { page: "petty", label: "Petty cash", icon: i(Coins), href: "/petty.html" },
    { page: "payroll", label: "Payroll", icon: i(Banknote), href: "/payroll.html" },
    { page: "tax", label: "Tax", icon: i(Calculator), href: "/tax.html" },
    { page: "books", label: "Books", icon: i(BookOpen), href: "/books.html" },
    { page: "settings", label: "Company settings", icon: i(Settings2), href: "/settings.html" },
    { page: "help", label: "Help", icon: i(CircleHelp), to: "/help" },
  ];
  return items.filter((n) => see(n.page));
}

/** Centra Procurement's menu. Purchase orders still live on the old Finance page. */
function procurementNav(): NavItem[] {
  return [
    { label: "Procurement home", icon: <Home className="h-4 w-4" />, to: "/procurement" },
    { label: "Requisitions", icon: <ClipboardList className="h-4 w-4" />, to: "/procurement/requisitions" },
    { label: "Sourcing", icon: <Gavel className="h-4 w-4" />, to: "/procurement/sourcing" },
    { label: "Procurement approvals", icon: <Stamp className="h-4 w-4" />, to: "/procurement/approvals" },
    { label: "Suppliers", icon: <Truck className="h-4 w-4" />, to: "/procurement/suppliers" },
    { label: "Framework agreements", icon: <Handshake className="h-4 w-4" />, to: "/procurement/frameworks" },
    { label: "Policy", icon: <Scale className="h-4 w-4" />, to: "/procurement/policy" },
    { label: "Purchase orders", icon: <Receipt className="h-4 w-4" />, href: "/orders.html" },
    { label: "Organisation", icon: <Building className="h-4 w-4" />, href: "/org.html" },
  ];
}

const navClass = "flex items-center gap-3 rounded-md px-3 py-2 text-sm text-side-text hover:bg-white/5 hover:text-white";

export function AppShell({ module = "centra", children }: { module?: ModuleKey; children: ReactNode }) {
  const me = useMe().data;
  const unit = useCurrentUnit();
  const mod = MODULES[module];
  const isAdmin = (me?.units ?? []).some((u) => u.role === "admin");
  const keepsRecords = (me?.units ?? []).some((u) => u.hr === "officer" || u.hr === "admin");
  const nav = module === "hr" ? hrNav(keepsRecords) : module === "procurement" ? procurementNav() : module === "finance" ? financeNav((page) => canSee(page, me, unit)) : centraNav(isAdmin);
  const [theme, setTheme] = useTheme();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const signOut = async () => {
    await auth.signOut().catch(() => undefined);
    qc.clear();
    navigate({ to: "/signin" });
  };
  return (
    <div className="flex h-full" style={{ ["--cx-module" as string]: mod.accent }}>
      <Toaster />
      <aside className="hidden w-62 shrink-0 flex-col bg-side md:flex">
        <SideNav module={module} nav={nav} />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-15 shrink-0 items-center gap-3 border-b border-border bg-surface px-4 md:px-6">
          <PhoneMenu module={module} nav={nav} />
          <UnitPicker />
          <div className="flex-1" />
          <NotificationsBell />
          <Menu.Root>
            <Menu.Trigger aria-label="Your account" className="inline-flex h-9 items-center gap-2 rounded-md px-2 hover:bg-surface-2">
              {me?.photoAt ? (
                <Photo src={`/api/people/photo?email=${encodeURIComponent(me.email)}&v=${encodeURIComponent(me.photoAt)}`} alt="" className="h-8 w-8 rounded-full object-cover" />
              ) : (
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-sm font-semibold text-white">{(me?.name || me?.email || "?").slice(0, 1).toUpperCase()}</span>
              )}
              <span className="hidden text-sm sm:inline">{me?.name || me?.email}</span>
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Content align="end" sideOffset={6} className="z-50 min-w-56 rounded-lg border border-border bg-surface p-1 shadow-lg">
                <div className="px-2 py-2">
                  <p className="text-sm font-medium">{me?.name || me?.email}</p>
                  {me?.title && <p className="text-xs text-muted">{me.title}</p>}
                </div>
                <Menu.Separator className="my-1 h-px bg-border" />
                <Menu.Item onSelect={() => navigate({ to: "/changes" })} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-surface-2">
                  <Sparkles className="h-4 w-4" />
                  What's new
                </Menu.Item>
                <Menu.Separator className="my-1 h-px bg-border" />
                <Menu.Label className="px-2 py-1 text-xs text-muted">Look</Menu.Label>
                {(
                  [
                    ["light", "Light", <Sun key="s" className="h-4 w-4" />],
                    ["dark", "Dark", <Moon key="m" className="h-4 w-4" />],
                    ["system", "Auto", <Monitor key="a" className="h-4 w-4" />],
                  ] as const
                ).map(([value, label, icon]) => (
                  <Menu.Item key={value} onSelect={() => setTheme(value)} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-surface-2">
                    {icon}
                    <span className="flex-1">{label}</span>
                    {theme === value && <span className="text-xs text-accent">On</span>}
                  </Menu.Item>
                ))}
                <Menu.Separator className="my-1 h-px bg-border" />
                <Menu.Item onSelect={signOut} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm text-danger outline-none data-[highlighted]:bg-surface-2">
                  <LogOut className="h-4 w-4" />
                  Sign out
                </Menu.Item>
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
        </header>
        <main className="flex-1 overflow-y-auto">{children}</main>
        <DesktopUpdate />
      </div>
    </div>
  );
}

/** The module's name and menu: the sidebar on wide screens, and the phone menu's panel. */
function SideNav({ module, nav }: { module: ModuleKey; nav: NavItem[] }) {
  const mod = MODULES[module];
  return (
    <>
      <div className="flex items-center gap-3 px-5 py-5">
        <img src={mod.mark} alt="" className="h-8 w-8" />
        <span className="text-base font-semibold text-white">{mod.title}</span>
      </div>
      <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-3 pb-4" aria-label={mod.title}>
        {module !== "centra" && (
          <Link to="/" className={`${navClass} mb-2 text-side-muted`}>
            <ArrowLeft className="h-4 w-4" />
            All of Centra
          </Link>
        )}
        {nav.map((item) =>
          item.to ? (
            <Link key={item.label} to={item.to} className={navClass} activeProps={{ className: "bg-white/10 !text-white shadow-[inset_3px_0_0_var(--cx-module)]" }} activeOptions={{ exact: item.to === "/" || item.to === "/hr" || item.to === "/finance" || item.to === "/procurement" }}>
              {item.icon}
              {item.label}
            </Link>
          ) : (
            <a key={item.label} href={item.href} className={navClass}>
              {item.icon}
              {item.label}
            </a>
          ),
        )}
      </nav>
    </>
  );
}

/** On a phone the menu opens from a button in the header and closes when a page is chosen. */
function PhoneMenu({ module, nav }: { module: ModuleKey; nav: NavItem[] }) {
  const [open, setOpen] = useState(false);
  const path = useRouterState({ select: (s) => s.location.pathname });
  useEffect(() => setOpen(false), [path]);
  return (
    <Drawer.Root open={open} onOpenChange={setOpen}>
      <Drawer.Trigger aria-label="Menu" className="-ml-2 inline-flex h-9 w-9 items-center justify-center rounded-md hover:bg-surface-2 md:hidden">
        <MenuIcon className="h-5 w-5" />
      </Drawer.Trigger>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-black/40 md:hidden" />
        <Drawer.Content className="fixed inset-y-0 left-0 z-50 flex w-[min(18rem,85vw)] flex-col bg-side shadow-xl md:hidden" style={{ ["--cx-module" as string]: MODULES[module].accent }}>
          <Drawer.Title className="sr-only">{MODULES[module].title} menu</Drawer.Title>
          <Drawer.Description className="sr-only">Pages in {MODULES[module].title}</Drawer.Description>
          <Drawer.Close aria-label="Close the menu" className="absolute right-3 top-5 rounded-md p-1 text-side-muted hover:text-white">
            <X className="h-5 w-5" />
          </Drawer.Close>
          <div className="flex min-h-0 flex-1 flex-col" onClick={(e) => (e.target as HTMLElement).closest("a") && setOpen(false)}>
            <SideNav module={module} nav={nav} />
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

/** A picture from the server; on the desktop it is fetched with the sign-in token. */
function Photo({ src, ...rest }: { src: string; alt: string; className?: string }) {
  const [url, setUrl] = useState(() => serverUrl(src).direct);
  useEffect(() => {
    const { direct, fetchBlob } = serverUrl(src);
    if (direct) return setUrl(direct);
    let gone = false;
    let made = "";
    fetchBlob().then((u) => (gone ? URL.revokeObjectURL(u) : setUrl((made = u))), () => undefined);
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [src]);
  return url ? <img src={url} {...rest} /> : <span className={rest.className} />;
}

import * as Drawer from "@radix-ui/react-dialog";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { Archive, Bell, CalendarRange, FolderKanban, GraduationCap, Kanban, BookOpenCheck, FileSignature, Megaphone, MessageSquarePlus, MessagesSquare, Network, UsersRound, Stamp, Banknote, Briefcase, Target, Gauge, Clock3, ShieldAlert, FileBarChart, ListChecks, ListTodo, Waypoints, ArrowLeft, ArrowRight, ArrowLeftRight, Boxes, Building, CircleHelp, CalendarDays, CalendarCheck, ClipboardCheck, Contact, FileClock, TreePalm, Settings2, Home, IdCard, Laptop, LogOut, Menu as MenuIcon, Monitor, Moon, ListChecks as TrackerIcon, LineChart, Landmark, FileText, Wallet, PiggyBank, BookOpen, Coins, ReceiptText, CreditCard, Calculator, FileSpreadsheet, Network as GroupIcon, Inbox, ClipboardList, Gavel, Truck, Handshake, Scale, Receipt, Sparkles, Sun, User, Users, X, RefreshCw } from "lucide-react";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { api, auth, serverUrl } from "@/lib/api";
import { address, requestInit } from "@/lib/platform";
import { MODULES, type ModuleKey } from "@/lib/modules";
import { clearSeen } from "@/lib/news";
import { useCurrentUnit, useMe } from "@/lib/session";
import { useTheme } from "@/lib/theme";
import { checkForUpdates, VersionLine } from "./DesktopUpdate";
import { NotificationsBell } from "./NotificationsBell";
import { OfflineBanner } from "./OfflineScreen";
import { UnitPicker } from "./UnitPicker";
import { Toaster, toast } from "@/lib/toast";
import { canSee, type FinancePage } from "@/lib/access";

/** A sidebar entry. Entries that share a group sit under one heading. */
type NavItem = { label: string; icon: ReactNode; to?: string; href?: string; group?: string };

/** Centra's own menu. */
function centraNav(isAdmin: boolean): NavItem[] {
  return [
    { label: "Centra home", icon: <Home className="h-4 w-4" />, to: "/", group: "Group" },
    { label: "Organisation", icon: <Building className="h-4 w-4" />, to: "/org", group: "Group" },
    ...(isAdmin ? [{ label: "People and access", icon: <Users className="h-4 w-4" />, to: "/people", group: "Group" }] : []),
    { label: "Your profile", icon: <User className="h-4 w-4" />, to: "/profile", group: "You" },
    { label: "What's new", icon: <Sparkles className="h-4 w-4" />, to: "/changes", group: "You" },
    { label: "Help", icon: <CircleHelp className="h-4 w-4" />, to: "/help", group: "You" },
  ];
}

/** Centra HR's menu. The People list is for HR officers and admins. */
function hrNav(keepsRecords: boolean): NavItem[] {
  return [
    { label: "HR home", icon: <Home className="h-4 w-4" />, to: "/hr", group: "Me" },
    { label: "My record", icon: <IdCard className="h-4 w-4" />, to: "/hr/me", group: "Me" },
    { label: "My leave", icon: <TreePalm className="h-4 w-4" />, to: "/hr/leave", group: "Me" },
    { label: "My tasks", icon: <ListTodo className="h-4 w-4" />, to: "/hr/tasks", group: "Me" },
    { label: "My training", icon: <GraduationCap className="h-4 w-4" />, to: "/hr/training/me", group: "Me" },
    { label: "Leave to approve", icon: <CalendarCheck className="h-4 w-4" />, to: "/hr/leave/approvals", group: "Team" },
    { label: "Leave calendar", icon: <CalendarDays className="h-4 w-4" />, to: "/hr/leave/calendar", group: "Team" },
    { label: "My team", icon: <UsersRound className="h-4 w-4" />, to: "/hr/team", group: "Team" },
    { label: "HR approvals", icon: <Stamp className="h-4 w-4" />, to: "/hr/approvals", group: "Team" },
    { label: "Reviews and goals", icon: <Target className="h-4 w-4" />, to: "/hr/reviews", group: "Team" },
    { label: "Attendance", icon: <Clock3 className="h-4 w-4" />, to: "/hr/attendance", group: "Team" },
    { label: "Timesheets", icon: <FileClock className="h-4 w-4" />, to: "/hr/timesheets", group: "Team" },
    { label: "Cases", icon: <ShieldAlert className="h-4 w-4" />, to: "/hr/cases", group: "Team" },
    { label: "Contract documents", icon: <FileSignature className="h-4 w-4" />, to: "/hr/documents", group: "Team" },
    { label: "Open roles", icon: <Megaphone className="h-4 w-4" />, to: "/hr/open-roles", group: "Hiring" },
    { label: "My interviews", icon: <MessagesSquare className="h-4 w-4" />, to: "/hr/interviews", group: "Hiring" },
    { label: "Recruitment", icon: <Briefcase className="h-4 w-4" />, to: "/hr/recruitment", group: "Hiring" },
    ...(keepsRecords
      ? [
          { label: "People", icon: <Contact className="h-4 w-4" />, to: "/hr/people", group: "Records" },
          { label: "Reporting lines", icon: <Network className="h-4 w-4" />, to: "/hr/lines", group: "Records" },
          { label: "Due and expiring", icon: <FileClock className="h-4 w-4" />, to: "/hr/contracts", group: "Records" },
          { label: "Detail changes", icon: <ClipboardCheck className="h-4 w-4" />, to: "/hr/changes", group: "Records" },
          { label: "Onboarding and exits", icon: <Waypoints className="h-4 w-4" />, to: "/hr/lifecycle", group: "Records" },
          { label: "Pay", icon: <Banknote className="h-4 w-4" />, to: "/hr/pay", group: "Pay and performance" },
          { label: "Performance", icon: <Gauge className="h-4 w-4" />, to: "/hr/performance", group: "Pay and performance" },
          { label: "Training", icon: <BookOpenCheck className="h-4 w-4" />, to: "/hr/training", group: "Pay and performance" },
          { label: "Reports", icon: <FileBarChart className="h-4 w-4" />, to: "/hr/reports", group: "Pay and performance" },
          { label: "Leave settings", icon: <Settings2 className="h-4 w-4" />, to: "/hr/leave/settings", group: "Settings" },
          { label: "Checklist settings", icon: <ListChecks className="h-4 w-4" />, to: "/hr/checklists", group: "Settings" },
        ]
      : []),
  ];
}

/**
 * Centra Finance's menu — strictly Finance pages.
 */
function financeNav(see: (page: FinancePage) => boolean): NavItem[] {
  const i = (C: typeof Home) => <C className="h-4 w-4" />;
  const items: (NavItem & { page: FinancePage })[] = [
    { page: "home", label: "Finance home", icon: i(Home), to: "/finance", group: "Overview" },
    { page: "tracker", label: "Tracker", icon: i(TrackerIcon), to: "/finance/tracker", group: "Overview" },
    { page: "insights", label: "Insights", icon: i(LineChart), to: "/finance/insights", group: "Overview" },
    { page: "group", label: "Group", icon: i(GroupIcon), to: "/finance/group", group: "Overview" },
    { page: "request", label: "Invoice tickets", icon: i(Inbox), to: "/finance/request", group: "Sales" },
    { page: "quotes", label: "Quotes", icon: i(FileText), to: "/finance/quotes", group: "Sales" },
    { page: "invoices", label: "Invoices", icon: i(ReceiptText), to: "/finance/invoices", group: "Sales" },
    { page: "statements", label: "Client statements", icon: i(FileSpreadsheet), to: "/finance/statements", group: "Sales" },
    { page: "online", label: "Online payments", icon: i(CreditCard), to: "/finance/online", group: "Sales" },
    { page: "expenditure", label: "Expenditure", icon: i(Wallet), to: "/finance/expenditure", group: "Spending" },
    { page: "budget", label: "Budget", icon: i(PiggyBank), to: "/finance/budget", group: "Spending" },
    { page: "suppliers", label: "Suppliers", icon: i(Truck), to: "/finance/payables", group: "Spending" },
    { page: "petty", label: "Petty cash", icon: i(Coins), to: "/finance/petty", group: "Spending" },
    { page: "payroll", label: "Payroll", icon: i(Banknote), to: "/finance/payroll", group: "Spending" },
    { page: "payroll", label: "Internal billing", icon: i(ArrowLeftRight), to: "/finance/internal-billing", group: "Spending" },
    { page: "bank", label: "Bank", icon: i(Landmark), to: "/finance/bank", group: "Accounts" },
    { page: "tax", label: "Tax", icon: i(Calculator), to: "/finance/tax", group: "Accounts" },
    { page: "books", label: "Books", icon: i(BookOpen), to: "/finance/books", group: "Accounts" },
    { page: "settings", label: "Company settings", icon: i(Settings2), to: "/finance/settings", group: "Settings" },
  ];
  return items.filter((n) => see(n.page));
}

/** Centra Procurement's menu — strictly Procurement pages. */
function procurementNav(): NavItem[] {
  return [
    { label: "Procurement home", icon: <Home className="h-4 w-4" />, to: "/procurement", group: "Work" },
    { label: "Requisitions", icon: <ClipboardList className="h-4 w-4" />, to: "/procurement/requisitions", group: "Work" },
    { label: "Sourcing", icon: <Gavel className="h-4 w-4" />, to: "/procurement/sourcing", group: "Work" },
    { label: "Procurement approvals", icon: <Stamp className="h-4 w-4" />, to: "/procurement/approvals", group: "Work" },
    { label: "Suppliers", icon: <Truck className="h-4 w-4" />, to: "/procurement/suppliers", group: "Suppliers and orders" },
    { label: "Framework agreements", icon: <Handshake className="h-4 w-4" />, to: "/procurement/frameworks", group: "Suppliers and orders" },
    { label: "Purchase orders", icon: <Receipt className="h-4 w-4" />, to: "/procurement/orders", group: "Suppliers and orders" },
    { label: "Reports", icon: <FileBarChart className="h-4 w-4" />, to: "/procurement/reports", group: "Rules" },
    { label: "Policy", icon: <Scale className="h-4 w-4" />, to: "/procurement/policy", group: "Rules" },
  ];
}

/** Centra Inventory's menu — strictly Inventory & Assets pages. */
function inventoryNav(): NavItem[] {
  return [
    { label: "Overview", icon: <Home className="h-4 w-4" />, to: "/inventory", group: "Overview" },
    { label: "Stock & Catalogue", icon: <Boxes className="h-4 w-4" />, to: "/inventory/stock", group: "Stock" },
    { label: "Movements & GRNs", icon: <ArrowLeftRight className="h-4 w-4" />, to: "/inventory/movements", group: "Stock" },
    { label: "Requisitions", icon: <ClipboardList className="h-4 w-4" />, to: "/inventory/requisitions", group: "Operations" },
    { label: "Stocktakes", icon: <ClipboardCheck className="h-4 w-4" />, to: "/inventory/stocktakes", group: "Operations" },
    { label: "Fixed Assets", icon: <Laptop className="h-4 w-4" />, to: "/inventory/assets", group: "Assets" },
  ];
}

/** Centra Projects' menu — strictly Projects & Tasks pages. */
function projectsNav(): NavItem[] {
  return [
    { label: "Overview", icon: <Home className="h-4 w-4" />, to: "/projects", group: "Overview" },
    { label: "All Tasks", icon: <ListChecks className="h-4 w-4" />, to: "/projects/tasks", group: "Work" },
    { label: "Board", icon: <Kanban className="h-4 w-4" />, to: "/projects/board", group: "Work" },
    { label: "Archive", icon: <Archive className="h-4 w-4" />, to: "/projects/archive", group: "Work" },
    { label: "Projects", icon: <FolderKanban className="h-4 w-4" />, to: "/projects/projects", group: "Planning" },
    { label: "Roadmap", icon: <CalendarRange className="h-4 w-4" />, to: "/projects/roadmap", group: "Planning" },
    { label: "Teams", icon: <UsersRound className="h-4 w-4" />, to: "/projects/teams", group: "Planning" },
    { label: "Notifications", icon: <Bell className="h-4 w-4" />, to: "/projects/notifications", group: "Workspace" },
    { label: "Feedback", icon: <MessageSquarePlus className="h-4 w-4" />, to: "/projects/feedback", group: "Workspace" },
  ];
}

const navClass = "flex items-center gap-3 rounded-md px-3 py-2 text-sm text-side-text hover:bg-white/5 hover:text-white";

export function AppShell({ module = "centra", children }: { module?: ModuleKey; children: ReactNode }) {
  const me = useMe().data;
  const unit = useCurrentUnit();
  const mod = MODULES[module];
  const isAdmin = (me?.units ?? []).some((u) => u.role === "admin");
  const keepsRecords = (me?.units ?? []).some((u) => u.hr === "officer" || u.hr === "admin");
  const nav =
    module === "hr"
      ? hrNav(keepsRecords)
      : module === "procurement"
        ? procurementNav()
        : module === "finance"
          ? financeNav((page) => canSee(page, me, unit))
          : module === "inventory"
            ? inventoryNav()
            : module === "projects"
              ? projectsNav()
              : centraNav(isAdmin);
  const [theme, setTheme] = useTheme();
  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: async () => {
      const res = await fetch(address("/health"), requestInit({ method: "GET" }));
      if (!res.ok) return { ok: false, environment: "production" };
      return (await res.json()) as { ok: boolean; environment?: string };
    },
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });
  const winEnv = typeof window !== "undefined" ? (window as { CENTRA_CONFIG?: { environment?: string } }).CENTRA_CONFIG?.environment : undefined;
  const isSandbox = (health?.environment ?? winEnv) === "sandbox";
  const qc = useQueryClient();
  const navigate = useNavigate();
  const router = useRouter();
  const signOut = async () => {
    await auth.signOut().catch(() => undefined);
    clearSeen();
    qc.clear();
    navigate({ to: "/signin" });
  };
  const isHolding = unit?.kind === "holding";
  const myEmail = (me?.email ?? "").toLowerCase();

  // Apply the active module theme hue (centra, finance, hr, procurement, inventory) on <html>
  // so light and dark tokens adapt cleanly to each module while Centra Home stays default dark blue.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.module = module;
    return () => {
      root.dataset.module = "centra";
    };
  }, [module]);

  // Other people's changes arrive every 15 seconds while the app is visible, as the old pages did:
  // the lists refresh, and screens that listen for "centra:changed" (invoices) update their open record.
  useEffect(() => {
    let since = new Date().toISOString();
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      let d;
      try {
        d = await api("GET /api/changes", { query: { since } });
      } catch {
        return;
      }
      since = d.now || since;
      const theirs = d.changes.filter((c) => c.actor.toLowerCase() !== myEmail);
      if (!theirs.length) return;
      window.dispatchEvent(new CustomEvent("centra:changed", { detail: theirs }));
      // Keep a dialog the person has open untouched.
      if (!document.querySelector("[role='dialog']")) void qc.invalidateQueries();
    };
    const timer = window.setInterval(tick, 15_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [myEmail, qc]);

  // On a phone every table reads as a list of records (styles.css). Each cell is told its column's
  // name; the first cell is the record's heading, and a nameless cell of buttons is its action row.
  useEffect(() => {
    const mark = (cell: Element, name: string, on: boolean) => {
      if (cell.hasAttribute(name) !== on) cell.toggleAttribute(name, on);
    };
    const stack = () => {
      document.querySelectorAll("table").forEach((table) => {
        table.classList.add("stack-table");
        const heads = [...table.querySelectorAll("thead th")].map((th) => th.textContent?.trim() ?? "");
        if (!heads.length) return;
        table.querySelectorAll("tbody tr, tfoot tr").forEach((tr) => {
          const total = tr.parentElement?.tagName === "TFOOT";
          let column = 0;
          [...tr.children].forEach((cell, i) => {
            const span = (cell as HTMLTableCellElement).colSpan || 1;
            const head = /^actions?$/i.test(heads[column] ?? "") ? "" : (heads[column] ?? "");
            column += span;
            const title = i === 0 && span < heads.length && (total || (cell.textContent?.trim() ?? "") !== "");
            mark(cell, "data-stack-title", title);
            const label = title || span >= heads.length ? "" : head;
            if (cell.getAttribute("data-label") !== label) cell.setAttribute("data-label", label);
            mark(cell, "data-actions", !title && !head && !!cell.querySelector("button, a"));
          });
        });
      });
    };
    stack();
    const observer = new MutationObserver(stack);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, []);

  // The refresh button and F5 reload the page, as in the old app.
  const refresh = () => window.location.reload();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F5") {
        e.preventDefault();
        refresh();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="flex h-full w-full flex-col overflow-hidden" style={isHolding ? { ["--cx-module" as string]: "#d4af37" } : undefined}>
      {isSandbox && (
        <div
          role="status"
          className="flex shrink-0 items-center justify-center gap-2 border-b border-amber-500/40 bg-amber-400 px-4 py-1.5 text-center text-xs font-semibold tracking-wide text-amber-950"
        >
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>SANDBOX ENVIRONMENT — Test data only (isolated from live production)</span>
        </div>
      )}
      <OfflineBanner />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Toaster />
        <aside className="cx-sidebar hidden w-62 shrink-0 select-none flex-col border-r border-white/5 md:flex">
          <SideNav module={module} nav={nav} />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-15 shrink-0 select-none items-center gap-3 border-b border-border bg-surface px-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] md:px-6">
          <PhoneMenu module={module} nav={nav} isHolding={isHolding} />
          <UnitPicker />
          <div className="flex-1" />
          <button type="button" title="Back" aria-label="Back" onClick={() => router.history.back()} className="hidden min-[480px]:inline-flex h-9 w-9 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-text">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <button type="button" title="Forward" aria-label="Forward" onClick={() => router.history.forward()} className="hidden min-[480px]:inline-flex h-9 w-9 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-text">
            <ArrowRight className="h-4 w-4" />
          </button>
          <button type="button" title="Refresh (F5)" aria-label="Refresh" onClick={refresh} className="inline-flex h-9 w-9 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-text">
            <RefreshCw className="h-4 w-4" />
          </button>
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
                <Menu.Item onSelect={() => void checkForUpdates()} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-surface-2">
                  <RefreshCw className="h-4 w-4" />
                  Check for updates
                </Menu.Item>
                <Menu.Separator className="my-1 h-px bg-border" />
                <Menu.Item onSelect={signOut} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm text-danger outline-none data-[highlighted]:bg-surface-2">
                  <LogOut className="h-4 w-4" />
                  Sign out
                </Menu.Item>
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
        </header>
          <main className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden overscroll-contain">{children}</main>
        </div>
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
        {nav.map((item, i) => (
          <Fragment key={item.label}>
            {item.group && item.group !== nav[i - 1]?.group && <p className="px-3 pb-1 pt-4 text-xs font-semibold uppercase tracking-wide text-side-muted first:pt-0">{item.group}</p>}
            {item.to ? (
              <Link to={item.to} className={navClass} activeProps={{ className: "bg-white/10 !text-white shadow-[inset_3px_0_0_var(--cx-module)]" }} activeOptions={{ exact: item.to === "/" || item.to === "/hr" || item.to === "/finance" || item.to === "/procurement" || item.to === "/inventory" || item.to === "/projects" }}>
                {item.icon}
                {item.label}
              </Link>
            ) : (
              <a href={item.href} className={navClass}>
                {item.icon}
                {item.label}
              </a>
            )}
          </Fragment>
        ))}
      </nav>
      <div className="px-5 pb-4">
        <VersionLine />
      </div>
    </>
  );
}

/** On a phone the menu opens from a button in the header and closes when a page is chosen. */
function PhoneMenu({ module, nav, isHolding }: { module: ModuleKey; nav: NavItem[]; isHolding: boolean }) {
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
        <Drawer.Content className="cx-sidebar fixed inset-y-0 left-0 z-50 flex w-[min(18rem,85vw)] flex-col bg-side shadow-xl md:hidden" style={isHolding ? { ["--cx-module" as string]: "#d4af37" } : undefined}>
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

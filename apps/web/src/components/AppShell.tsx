import * as Menu from "@radix-ui/react-dropdown-menu";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Building, CircleHelp, Contact, Home, IdCard, LogOut, Monitor, Moon, Sun, User, Users } from "lucide-react";
import type { ReactNode } from "react";
import { auth } from "@/lib/api";
import { MODULES, type ModuleKey } from "@/lib/modules";
import { useMe } from "@/lib/session";
import { useTheme } from "@/lib/theme";
import { NotificationsBell } from "./NotificationsBell";
import { UnitPicker } from "./UnitPicker";

type NavItem = { label: string; icon: ReactNode; to?: string; href?: string };

/** Centra's own menu. Pages not moved yet are plain links to the old pages. */
function centraNav(isAdmin: boolean): NavItem[] {
  return [
    { label: "Centra home", icon: <Home className="h-4 w-4" />, to: "/" },
    { label: "Organisation", icon: <Building className="h-4 w-4" />, href: "/org.html" },
    ...(isAdmin ? [{ label: "People and access", icon: <Users className="h-4 w-4" />, href: "/people.html" }] : []),
    { label: "Your profile", icon: <User className="h-4 w-4" />, href: "/profile.html" },
    { label: "Help", icon: <CircleHelp className="h-4 w-4" />, href: "/help.html" },
  ];
}

/** Centra HR's menu. The People list is for HR officers and admins. */
function hrNav(keepsRecords: boolean): NavItem[] {
  return [
    { label: "HR home", icon: <Home className="h-4 w-4" />, to: "/hr" },
    { label: "My record", icon: <IdCard className="h-4 w-4" />, to: "/hr/me" },
    ...(keepsRecords ? [{ label: "People", icon: <Contact className="h-4 w-4" />, to: "/hr/people" }] : []),
    { label: "Organisation", icon: <Building className="h-4 w-4" />, href: "/org.html" },
  ];
}

const navClass = "flex items-center gap-3 rounded-md px-3 py-2 text-sm text-side-text hover:bg-white/5 hover:text-white";

export function AppShell({ module = "centra", children }: { module?: ModuleKey; children: ReactNode }) {
  const me = useMe().data;
  const mod = MODULES[module];
  const isAdmin = (me?.units ?? []).some((u) => u.role === "admin");
  const keepsRecords = (me?.units ?? []).some((u) => u.hr === "officer" || u.hr === "admin");
  const nav = module === "hr" ? hrNav(keepsRecords) : centraNav(isAdmin);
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
      <aside className="hidden w-62 shrink-0 flex-col bg-side md:flex">
        <div className="flex items-center gap-3 px-5 py-5">
          <img src={mod.mark} alt="" className="h-8 w-8" />
          <span className="text-base font-semibold text-white">{mod.title}</span>
        </div>
        <nav className="flex flex-1 flex-col gap-0.5 px-3" aria-label={mod.title}>
          {module !== "centra" && (
            <Link to="/" className={`${navClass} mb-2 text-side-muted`}>
              <ArrowLeft className="h-4 w-4" />
              All of Centra
            </Link>
          )}
          {nav.map((item) =>
            item.to ? (
              <Link key={item.label} to={item.to} className={navClass} activeProps={{ className: "bg-white/10 !text-white shadow-[inset_3px_0_0_var(--cx-module)]" }} activeOptions={{ exact: item.to === "/" || item.to === "/hr" }}>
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
        <p className="px-5 py-4 text-xs text-side-muted">New Centra app · preview</p>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-15 shrink-0 items-center gap-3 border-b border-border bg-surface px-4 md:px-6">
          <UnitPicker />
          <div className="flex-1" />
          <NotificationsBell />
          <Menu.Root>
            <Menu.Trigger aria-label="Your account" className="inline-flex h-9 items-center gap-2 rounded-md px-2 hover:bg-surface-2">
              {me?.photoAt ? (
                <img src={`/api/people/photo?email=${encodeURIComponent(me.email)}&v=${encodeURIComponent(me.photoAt)}`} alt="" className="h-8 w-8 rounded-full object-cover" />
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
      </div>
    </div>
  );
}

import * as Menu from "@radix-ui/react-dropdown-menu";
import { useQueryClient } from "@tanstack/react-query";
import { describeAccess } from "@finance-desk/contracts";
import { Check, ChevronDown } from "lucide-react";
import { UnitAvatar } from "@/components/ui/unit-avatar";
import { rememberUnit } from "@/lib/api";
import { useCurrentUnit, useMe } from "@/lib/session";

type Unit = NonNullable<ReturnType<typeof useMe>["data"]>["units"][number];

/** Which company or unit the person is working in. Shows company logo/monogram, full name, and role summary. */
export function UnitPicker({ variant = "default" }: { variant?: "default" | "sidebar" }) {
  const me = useMe().data;
  const units = me?.units ?? [];
  const current = useCurrentUnit();
  const qc = useQueryClient();
  if (!current) return null;

  const groups: { title: string; units: Unit[] }[] = [
    { title: "Holding", units: units.filter((u) => u.kind === "holding") },
    { title: "Companies", units: units.filter((u) => u.kind === "subsidiary") },
    { title: "Components", units: units.filter((u) => u.kind === "component") },
  ].filter((g) => g.units.length > 0);

  const choose = (u: Unit) => {
    rememberUnit(u.id);
    void qc.invalidateQueries();
  };

  const triggerClass =
    variant === "sidebar"
      ? "flex h-8 w-full items-center gap-2 rounded-md border border-white/[0.08] bg-white/[0.05] px-2 text-[12.5px] font-medium text-side-text hover:bg-white/[0.09] hover:text-white transition-colors"
      : "inline-flex h-8 max-w-64 items-center gap-2 rounded-md border border-border bg-surface px-2.5 text-[13px] font-medium hover:bg-surface-2";

  return (
    <Menu.Root>
      <Menu.Trigger className={triggerClass} title={`Active workspace: ${current.name}`}>
        <UnitAvatar unit={current} size="sm" />
        <span className="min-w-0 flex-1 truncate text-left">{current.name}</span>
        {current.kind === "holding" && variant === "sidebar" && (
          <span className="shrink-0 rounded bg-[#d4af37]/20 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#f3d46b]">
            Group
          </span>
        )}
        <ChevronDown className={variant === "sidebar" ? "h-3.5 w-3.5 shrink-0 text-side-muted" : "h-3.5 w-3.5 shrink-0 text-muted"} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          side={variant === "sidebar" ? "top" : "bottom"}
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="z-50 max-h-[75vh] w-80 max-w-[calc(100vw-1rem)] overflow-y-auto overflow-x-hidden rounded-xl border border-border-strong bg-surface p-1.5 shadow-xl"
        >
          {groups.map((group, i) => (
            <div key={group.title}>
              {i > 0 && <Menu.Separator className="my-1.5 h-px bg-border" />}
              <Menu.Label className="px-2 pb-1 pt-1.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted">
                {group.title}
              </Menu.Label>
              {group.units.map((u) => {
                const parent = u.path.length > 1 ? u.path[u.path.length - 2] : "";
                const roleLabel = me?.developer ? "Developer" : u.access ? describeAccess(u.access) : "";
                const meta = [group.title === "Components" && parent ? `in ${parent}` : "", roleLabel].filter(Boolean).join(" · ");
                const active = u.id === current.id;
                return (
                  <Menu.Item
                    key={u.id}
                    onSelect={() => choose(u)}
                    title={meta ? `${u.name} — ${meta}` : u.name}
                    className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 text-left outline-none transition-colors data-[highlighted]:bg-surface-2"
                  >
                    <UnitAvatar unit={u} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[13px] font-medium text-text">{u.name}</span>
                        {u.kind === "holding" && (
                          <span className="shrink-0 rounded bg-[#d4af37]/15 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#b08a18] dark:text-[#f3d46b]">
                            Holding
                          </span>
                        )}
                      </div>
                      {meta && <p className="mt-0.5 truncate text-[11px] text-muted">{meta}</p>}
                    </div>
                    {active && <Check className="h-4 w-4 shrink-0 text-accent" />}
                  </Menu.Item>
                );
              })}
            </div>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

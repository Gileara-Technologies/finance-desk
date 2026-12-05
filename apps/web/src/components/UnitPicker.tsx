import * as Menu from "@radix-ui/react-dropdown-menu";
import { useQueryClient } from "@tanstack/react-query";
import { describeAccess } from "@finance-desk/contracts";
import { Building2, Check, ChevronDown } from "lucide-react";
import { rememberUnit } from "@/lib/api";
import { useCurrentUnit, useMe } from "@/lib/session";

type Unit = NonNullable<ReturnType<typeof useMe>["data"]>["units"][number];

/** Which company or unit the person is working in. Shared with the old pages. */
export function UnitPicker() {
  const me = useMe().data;
  const units = me?.units ?? [];
  const current = useCurrentUnit();
  const qc = useQueryClient();
  if (!current) return null;

  // The holding, then the standing companies, then the components inside them: each on its own heading.
  const groups: { title: string; units: Unit[] }[] = [
    { title: "Holding", units: units.filter((u) => u.kind === "holding") },
    { title: "Companies", units: units.filter((u) => u.kind === "subsidiary") },
    { title: "Components", units: units.filter((u) => u.kind === "component") },
  ].filter((g) => g.units.length > 0);

  const choose = (u: Unit) => {
    rememberUnit(u.id);
    qc.invalidateQueries();
  };

  return (
    <Menu.Root>
      <Menu.Trigger className="inline-flex h-9 max-w-64 items-center gap-2 rounded-md border border-border bg-surface px-3 text-sm hover:bg-surface-2">
        <Building2 className="h-4 w-4 shrink-0 text-muted" />
        <span className="truncate">{current.name}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={6} collisionPadding={8} className="z-50 max-h-[80vh] w-72 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-lg border border-border bg-surface p-1 shadow-lg">
          {groups.map((group, i) => (
            <div key={group.title}>
              {i > 0 && <Menu.Separator className="my-1 h-px bg-border" />}
              <Menu.Label className="px-2 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-muted">{group.title}</Menu.Label>
              {group.units.map((u) => {
                const parent = u.path.length > 1 ? u.path[u.path.length - 2] : "";
                return (
                  <Menu.Item key={u.id} onSelect={() => choose(u)} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-surface-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{u.name}</span>
                      {group.title === "Components" && parent && <span className="block truncate text-xs text-muted">in {parent}</span>}
                    </span>
                    {(me?.developer || u.access) && <span className="shrink-0 text-xs text-muted">{me?.developer ? "Developer" : u.access && describeAccess(u.access)}</span>}
                    {u.id === current.id && <Check className="h-4 w-4 shrink-0 text-accent" />}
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

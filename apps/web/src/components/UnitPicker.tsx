import * as Menu from "@radix-ui/react-dropdown-menu";
import { useQueryClient } from "@tanstack/react-query";
import { describeAccess } from "@finance-desk/contracts";
import { Building2, Check, ChevronDown } from "lucide-react";
import { rememberUnit } from "@/lib/api";
import { useCurrentUnit, useMe } from "@/lib/session";

/** Which company or unit the person is working in. Shared with the old pages. */
export function UnitPicker() {
  const me = useMe().data;
  const units = me?.units ?? [];
  const current = useCurrentUnit();
  const qc = useQueryClient();
  if (!current) return null;
  return (
    <Menu.Root>
      <Menu.Trigger className="inline-flex h-9 max-w-64 items-center gap-2 rounded-md border border-border bg-surface px-3 text-sm hover:bg-surface-2">
        <Building2 className="h-4 w-4 shrink-0 text-muted" />
        <span className="truncate">{current.name}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={6} className="z-50 max-h-96 min-w-64 overflow-y-auto rounded-lg border border-border bg-surface p-1 shadow-lg">
          {units.map((u) => (
            <Menu.Item
              key={u.id}
              onSelect={() => {
                rememberUnit(u.id);
                qc.invalidateQueries();
              }}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-surface-2"
              style={{ paddingLeft: `${8 + (u.path.length - 1) * 12}px` }}
            >
              <span className="flex-1 truncate">{u.name}</span>
              {(me?.developer || u.access) && <span className="text-xs text-muted">{me?.developer ? "Developer" : u.access && describeAccess(u.access)}</span>}
              {u.id === current.id && <Check className="h-4 w-4 text-accent" />}
            </Menu.Item>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

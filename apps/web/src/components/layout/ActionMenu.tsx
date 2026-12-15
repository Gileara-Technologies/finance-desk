import * as Menu from "@radix-ui/react-dropdown-menu";
import { useNavigate } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { Button, type ButtonProps } from "@/components/ui/button";

export interface ActionMenuItem {
  label: string;
  description?: string;
  icon?: ReactNode;
  to?: string;
  onSelect?: () => void;
  danger?: boolean;
}

export interface ActionMenuProps {
  label: string;
  icon?: ReactNode;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  items: ActionMenuItem[];
  align?: "start" | "end";
}

/**
 * Progressive-disclosure action menu for PageHeaders (keeps headers to 1 primary CTA + clean overflow).
 */
export function ActionMenu({ label, icon, variant = "secondary", size = "md", items, align = "end" }: ActionMenuProps) {
  const navigate = useNavigate();
  if (items.length === 0) return null;

  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <Button variant={variant} size={size} className="whitespace-nowrap">
          {icon}
          <span>{label}</span>
          <ChevronDown className="h-3.5 w-3.5 opacity-70" aria-hidden="true" />
        </Button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align={align}
          sideOffset={6}
          collisionPadding={8}
          className="z-50 min-w-56 rounded-lg border border-border-strong bg-surface p-1 shadow-xl"
        >
          {items.map((item) => (
            <Menu.Item
              key={item.label}
              onSelect={() => {
                if (item.onSelect) item.onSelect();
                else if (item.to) void navigate({ to: item.to });
              }}
              className={`flex cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2 text-left outline-none transition-colors data-[highlighted]:bg-surface-2 ${
                item.danger ? "text-danger" : "text-text"
              }`}
            >
              {item.icon && <span className="mt-0.5 shrink-0 text-muted [&_svg]:h-3.5 [&_svg]:w-3.5">{item.icon}</span>}
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium leading-4">{item.label}</span>
                {item.description && <span className="mt-0.5 block text-[11px] leading-4 text-muted">{item.description}</span>}
              </span>
            </Menu.Item>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

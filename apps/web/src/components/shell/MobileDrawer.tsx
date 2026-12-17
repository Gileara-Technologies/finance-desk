import { readModuleColours } from "@/lib/theme";
import * as Drawer from "@radix-ui/react-dialog";
import { useRouterState } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useEffect } from "react";
import { MODULES, type ModuleKey } from "@/lib/modules";
import type { NavItem } from "@/lib/nav";
import { ModuleRail } from "./ModuleRail";
import { ModuleSidebar } from "./ModuleSidebar";

export interface MobileDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  module: ModuleKey;
  nav: NavItem[];
  isHolding: boolean;
  onOpenShortcuts: () => void;
}

/**
 * Discord-style dual-pane mobile drawer (< 768px):
 * 56px Module Rail on the left + active Module Sidebar on the right.
 */
export function MobileDrawer({ open, onOpenChange, module, nav, isHolding, onOpenShortcuts }: MobileDrawerProps) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  useEffect(() => {
    onOpenChange(false);
  }, [path, onOpenChange]);

  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-black/50 md:hidden" />
        <Drawer.Content
          className="fixed inset-y-0 left-0 z-50 flex w-[min(21rem,92vw)] overflow-hidden shadow-2xl md:hidden"
          style={isHolding && readModuleColours() ? { ["--cx-module" as string]: "#d4af37" } : undefined}
        >
          <Drawer.Title className="sr-only">{MODULES[module].title} navigation</Drawer.Title>
          <Drawer.Description className="sr-only">Switch Centra modules and pages</Drawer.Description>
          <ModuleRail
            activeModule={module}
            onOpenShortcuts={() => {
              onOpenChange(false);
              onOpenShortcuts();
            }}
          />
          <div className="cx-sidebar relative flex min-w-0 flex-1 flex-col">
            <Drawer.Close
              aria-label="Close navigation"
              className="absolute right-2.5 top-2 z-10 inline-flex h-7 w-7 items-center justify-center rounded-md text-side-muted hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </Drawer.Close>
            <ModuleSidebar module={module} nav={nav} onNavigate={() => onOpenChange(false)} />
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

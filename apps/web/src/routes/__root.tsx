import type { QueryClient } from "@tanstack/react-query";
import { Outlet, createRootRouteWithContext } from "@tanstack/react-router";
import { DesktopUpdate } from "@/components/DesktopUpdate";
import { OfflineSyncManager } from "@/components/OfflineScreen";
import { StandaloneWindowBar } from "@/components/shell/WindowControls";
import { appLink } from "@/lib/platform";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: () => (
    <>
      <OfflineSyncManager />
      <Outlet />
      <DesktopUpdate />
    </>
  ),
  notFoundComponent: () => (
    <div className="flex h-full w-full flex-col overflow-hidden">
      <StandaloneWindowBar />
      <div className="mx-auto max-w-md p-10 text-center">
        <h1 className="text-xl font-semibold">That page is not here</h1>
        <p className="mt-2 text-muted">
          <a className="text-accent hover:underline" href={appLink("/")}>
            Go to Centra home
          </a>
        </p>
      </div>
    </div>
  ),
});

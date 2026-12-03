import type { QueryClient } from "@tanstack/react-query";
import { Outlet, createRootRouteWithContext } from "@tanstack/react-router";
import { appLink } from "@/lib/platform";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: () => <Outlet />,
  notFoundComponent: () => (
    <div className="mx-auto max-w-md p-10 text-center">
      <h1 className="text-xl font-semibold">That page is not here</h1>
      <p className="mt-2 text-muted">
        <a className="text-accent hover:underline" href={appLink("/")}>
          Go to Centra home
        </a>
      </p>
    </div>
  ),
});

import { Outlet, createFileRoute, redirect, useRouterState } from "@tanstack/react-router";
import { AppShell } from "@/components/AppShell";
import { BootScreen, detectModuleFromLocation } from "@/components/BootScreen";
import { api, ApiError } from "@/lib/api";

function PendingBoot() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  return <BootScreen module={detectModuleFromLocation(path)} />;
}

// Every page inside needs a session: without one, the person goes to sign in and comes back.
export const Route = createFileRoute("/_app")({
  beforeLoad: async ({ context, location }) => {
    try {
      await context.queryClient.ensureQueryData({ queryKey: ["me"], queryFn: () => api("GET /api/me"), staleTime: 60_000 });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) throw redirect({ to: "/signin", search: { next: location.href } });
      throw error;
    }
  },
  pendingComponent: PendingBoot,
  component: Layout,
  errorComponent: ({ error }) => (
    <div className="mx-auto max-w-md p-10 text-center">
      <h1 className="text-xl font-semibold">Centra could not load</h1>
      <p className="mt-2 text-muted">{error instanceof Error ? error.message : String(error)}</p>
    </div>
  ),
});

/** The shell takes the colours and menu of the module the page belongs to. */
function Layout() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const module = /^(\/next)?\/hr(\/|$)/.test(path)
    ? "hr"
    : /^(\/next)?\/procurement(\/|$)/.test(path)
      ? "procurement"
      : /^(\/next)?\/finance(\/|$)/.test(path)
        ? "finance"
        : /^(\/next)?\/inventory(\/|$)/.test(path)
          ? "inventory"
          : /^(\/next)?\/projects(\/|$)/.test(path)
            ? "projects"
            : "centra";
  return (
    <AppShell module={module}>
      <Outlet />
    </AppShell>
  );
}

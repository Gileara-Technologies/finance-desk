import { Outlet, createFileRoute, redirect } from "@tanstack/react-router";
import { AppShell } from "@/components/AppShell";
import { api, ApiError } from "@/lib/api";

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
  component: () => (
    <AppShell>
      <Outlet />
    </AppShell>
  ),
  errorComponent: ({ error }) => (
    <div className="mx-auto max-w-md p-10 text-center">
      <h1 className="text-xl font-semibold">Centra could not load</h1>
      <p className="mt-2 text-muted">{error instanceof Error ? error.message : String(error)}</p>
    </div>
  ),
});

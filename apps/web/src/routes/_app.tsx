import { Outlet, createFileRoute, redirect, useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { AppShell } from "@/components/AppShell";
import { BootScreen, detectModuleFromLocation } from "@/components/BootScreen";
import { OfflineScreen } from "@/components/OfflineScreen";
import { PasskeyGate } from "@/components/PasskeyGate";
import { StandaloneWindowBar } from "@/components/shell/WindowControls";
import { api, ApiError } from "@/lib/api";
import { useOnlineStatus } from "@/lib/offline";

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
  errorComponent: AppLoadError,
});

function AppLoadError({ error }: { error: unknown }) {
  const router = useRouter();
  const { online, checking, checkNow } = useOnlineStatus();
  const isOfflineError = !online || (error instanceof ApiError && error.status === 0);

  // Automatically reconnect when the browser regains connectivity while on the offline screen.
  useEffect(() => {
    if (!isOfflineError) return;
    const onOnline = () => {
      void router.invalidate();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [isOfflineError, router]);

  if (isOfflineError) {
    return (
      <div className="flex h-full w-full flex-col overflow-hidden">
        <StandaloneWindowBar />
        <div className="min-h-0 flex-1 overflow-y-auto">
          <OfflineScreen
            checking={checking}
            onRetry={async () => {
              const ok = await checkNow();
              if (ok) void router.invalidate();
            }}
          />
        </div>
      </div>
    );
  }

  // A role that must use a passkey, signed in by a code: the first request is refused before the
  // shell exists, so the passkey screen is shown here instead of an error.
  if (error instanceof ApiError && error.status === 403 && (error.data.passkey === "enroll" || error.data.passkey === "signin")) {
    return (
      <div className="flex h-full w-full flex-col overflow-hidden">
        <StandaloneWindowBar />
        <PasskeyGate initial={error.data.passkey} />
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden">
      <StandaloneWindowBar />
      <div className="mx-auto max-w-md p-10 text-center">
        <h1 className="text-xl font-semibold">Centra could not load</h1>
        <p className="mt-2 text-muted">{error instanceof Error ? error.message : String(error)}</p>
      </div>
    </div>
  );
}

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

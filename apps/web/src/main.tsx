import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createHashHistory, createRouter } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PagePending } from "./components/PagePending";
import { CHANGED_EVENT, UNIT_EVENT } from "./lib/api";
import { desktop, ready } from "./lib/platform";
import { applyTheme } from "./lib/theme";
import { routeTree } from "./routeTree.gen";
import "./styles.css";

applyTheme();

if (!desktop && typeof window !== "undefined" && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: true } } });

// Moving to another company empties what the screens hold (never show one company's figures under
// another's name) and loads the new company's data. Who the person is stays.
window.addEventListener(UNIT_EVENT, () => {
  void queryClient.resetQueries({ predicate: (q) => q.queryKey[0] !== "me" });
  void queryClient.invalidateQueries({ queryKey: ["me"] });
});
// After any save, whatever is open reloads, so one screen never shows what another has changed.
let reload: ReturnType<typeof setTimeout> | undefined;
window.addEventListener(CHANGED_EVENT, () => {
  clearTimeout(reload);
  reload = setTimeout(() => void queryClient.invalidateQueries(), 250);
});
const routerDefaults = {
  routeTree,
  context: { queryClient },
  defaultPreload: "intent" as const,
  // Moving between pages stays put, as in an app: the loading screen is only for opening Centra
  // (routes/_app.tsx). A page that is slow to arrive shows a small spinner in the workspace.
  defaultPendingMs: 400,
  defaultPendingMinMs: 200,
  defaultPendingComponent: PagePending,
};
// On the web the app lives under /next/. In the desktop app it is a bundled file
// (next/index.html), so its pages are told apart by the part after the #.
const router = desktop
  ? createRouter({ ...routerDefaults, history: createHashHistory() })
  : createRouter({ ...routerDefaults, basepath: "/next" });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

// The desktop's saved sign-in is read first, so the first request already carries it.
void ready().then(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  );
  const boot = document.getElementById("fd-boot");
  if (boot) {
    requestAnimationFrame(() => {
      boot.classList.add("fd-boot-out");
      window.setTimeout(() => boot.remove(), 240);
    });
  }
});

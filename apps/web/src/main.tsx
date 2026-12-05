import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createHashHistory, createRouter } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { desktop, ready } from "./lib/platform";
import { applyTheme } from "./lib/theme";
import { routeTree } from "./routeTree.gen";
import "./styles.css";

applyTheme();

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: true } } });
// On the web the app lives under /next/. In the desktop app it is a bundled file
// (next/index.html), so its pages are told apart by the part after the #.
const router = desktop
  ? createRouter({ routeTree, history: createHashHistory(), context: { queryClient }, defaultPreload: "intent" })
  : createRouter({ routeTree, basepath: "/next", context: { queryClient }, defaultPreload: "intent" });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

// The desktop's saved sign-in is read first, so the first request already carries it.
void ready().then(() => {
  document.getElementById("fd-boot")?.remove();
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  );
});

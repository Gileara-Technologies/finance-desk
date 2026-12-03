import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createRouter } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applyTheme } from "./lib/theme";
import { routeTree } from "./routeTree.gen";
import "./styles.css";

applyTheme();

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: true } } });
const router = createRouter({ routeTree, basepath: "/next", context: { queryClient }, defaultPreload: "intent" });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);

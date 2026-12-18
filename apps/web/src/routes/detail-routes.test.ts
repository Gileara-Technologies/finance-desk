import { QueryClient } from "@tanstack/react-query";
import { createMemoryHistory, createRouter } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { routeTree } from "@/routeTree.gen";

// A detail page nested under its list never shows: the list has no place to draw it, so "Open"
// changed the address and nothing else. Detail pages are siblings of their lists.
describe("detail pages that open from a list", () => {
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ["/"] }), context: { queryClient: new QueryClient() } });
  const parentOf = (id: string) => (router.routesById as unknown as Record<string, { parentRoute?: { id: string } }>)[id]?.parentRoute?.id;

  it("opens a task as its own page, not inside the task list", () => {
    expect(parentOf("/_app/projects/tasks_/$id")).toBe("/_app");
  });
  it("opens a team as its own page, not inside the team list", () => {
    expect(parentOf("/_app/projects/teams_/$id")).toBe("/_app");
  });
  it("keeps the same addresses as before", () => {
    const paths = Object.values(router.routesById).map((r) => (r as { fullPath: string }).fullPath);
    expect(paths).toContain("/projects/tasks/$id");
    expect(paths).toContain("/projects/teams/$id");
  });
});

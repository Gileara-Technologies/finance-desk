import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: { path: string; body?: unknown }[] = [];
const task = { id: "t1", title: "Ship the report", status: "TODO", priority: "P2", labels: [], assignees: [], departmentId: null, participatingDepartmentIds: [], projectId: null };

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (o: unknown) => o,
  Link: ({ children, ...p }: { children: React.ReactNode }) => <a {...(p as object)}>{children}</a>,
  useNavigate: () => vi.fn(),
}));
vi.mock("@/lib/session", () => ({ useCurrentUnit: () => ({ id: "u1" }) }));
vi.mock("../../../lib/api", () => ({
  api: async (path: string, opts?: { body?: unknown }) => {
    calls.push({ path, body: opts?.body });
    if (path === "GET /api/projects/options") return { departments: [], projects: [] };
    if (path === "GET /api/projects/tasks") return { tasks: [task] };
    return { ...task, status: (opts?.body as { status: string }).status };
  },
}));

const { Route } = await import("./board");

function dataTransfer() {
  const store: Record<string, string> = {};
  return { setData: (k: string, v: string) => (store[k] = v), getData: (k: string) => store[k], effectAllowed: "", dropEffect: "" };
}

describe("task board drag and drop", () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it("moves a card to another column when it is dropped there", async () => {
    const Page = (Route as unknown as { component: () => React.ReactNode }).component;
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Page />
      </QueryClientProvider>,
    );
    const card = (await screen.findByText("Ship the report")).closest("article") as HTMLElement;
    expect(card.draggable).toBe(true);
    const target = screen.getAllByRole("region").find((r) => /progress/i.test(r.getAttribute("aria-label") ?? "")) as HTMLElement;
    const dt = dataTransfer();
    fireEvent.dragStart(card, { dataTransfer: dt });
    fireEvent.dragOver(target, { dataTransfer: dt });
    fireEvent.drop(target, { dataTransfer: dt });
    await waitFor(() => expect(calls.some((c) => c.path === "PUT /api/projects/tasks/:id" && (c.body as { status: string }).status === "IN_PROGRESS")).toBe(true));
  });

  it("does nothing when a card is dropped on its own column", async () => {
    const Page = (Route as unknown as { component: () => React.ReactNode }).component;
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Page />
      </QueryClientProvider>,
    );
    const card = (await screen.findByText("Ship the report")).closest("article") as HTMLElement;
    const own = card.closest("section") as HTMLElement;
    const dt = dataTransfer();
    fireEvent.dragStart(card, { dataTransfer: dt });
    fireEvent.drop(own, { dataTransfer: dt });
    expect(calls.some((c) => c.path.startsWith("PUT"))).toBe(false);
  });
});

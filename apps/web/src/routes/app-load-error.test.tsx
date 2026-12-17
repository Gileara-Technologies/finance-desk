import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (o: unknown) => o,
  Outlet: () => null,
  redirect: vi.fn(),
  useRouter: () => ({ invalidate: vi.fn() }),
  useRouterState: () => "/",
}));
vi.mock("@/lib/offline", () => ({ useOnlineStatus: () => ({ online: true, checking: false, checkNow: async () => true }) }));
vi.mock("@/components/shell/WindowControls", () => ({ StandaloneWindowBar: () => null }));
vi.mock("@/components/AppShell", () => ({ AppShell: () => null }));
vi.mock("@/components/BootScreen", () => ({ BootScreen: () => null, detectModuleFromLocation: () => "centra" }));

const { Route } = await import("./_app");
const { ApiError } = await import("@/lib/api");

const ErrorPage = (Route as unknown as { errorComponent: (p: { error: unknown }) => React.ReactNode }).errorComponent;

describe("the page that shows when Centra cannot load", () => {
  it("asks for a passkey when the role needs one and none is added yet", () => {
    render(<ErrorPage error={new ApiError("Your role needs a passkey. Add one to carry on.", 403, { passkey: "enroll" })} />);
    expect(screen.getByRole("heading", { name: "Add a passkey to carry on" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add a passkey" })).toBeTruthy();
    expect(screen.queryByText("Centra could not load")).toBeNull();
  });

  it("tells someone who has a passkey to sign in with it", () => {
    render(<ErrorPage error={new ApiError("Your role needs a passkey. Sign in again with it.", 403, { passkey: "signin" })} />);
    expect(screen.getByRole("heading", { name: "Sign in with your passkey" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  });

  it("still shows the plain error for any other failure", () => {
    render(<ErrorPage error={new ApiError("The server answered 500", 500)} />);
    expect(screen.getByText("Centra could not load")).toBeTruthy();
  });
});

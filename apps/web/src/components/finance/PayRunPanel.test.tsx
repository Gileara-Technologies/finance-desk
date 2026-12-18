import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls: { path: string; body?: unknown }[] = [];
let run: any = null;
const account = { staffId: "E-1", kind: "momo", provider: "MTN", last4: "0001", name: "AKUA DEMO", ready: true };
const base = (status: string, lines: any[]) => ({ id: "r1", month: "2026-11", status, createdBy: "a@x.com", hrApprovedBy: null, hrApprovedAt: null, financeApprovedBy: null, financeApprovedAt: null, total: "9000.00", toSend: "9000.00", balance: "20000.00", short: null, keyReady: true, missingAccounts: 0, lines });
const line = (seq: number, employee: string, status: string, extra: object = {}) => ({ seq, staffId: `E-${seq}`, employee, amount: "4500.00", status, reason: "", booked: false, account: account, ...extra });

vi.mock("@/lib/session", () => ({ useCurrentUnit: () => ({ id: "u1" }) }));
vi.mock("@/lib/api", () => ({
  api: async (path: string, opts?: { body?: unknown }) => {
    calls.push({ path, body: opts?.body });
    if (path === "GET /api/payroll/pay-run") return { run };
    if (path === "POST /api/payroll/pay-run") return (run = base("draft", [line(1, "Akua Demo", "ready"), line(2, "Kwabena Demo", "ready", { account: null })]));
    if (path.endsWith("/approve-hr")) return (run = { ...run, status: "hr_approved", hrApprovedBy: "hr@x.com" });
    if (path.endsWith("/send")) return (run = { ...run, status: "sending", lines: run.lines.map((l: any) => ({ ...l, status: "sent" })) });
    if (path === "PUT /api/payroll/payouts/:staffId") return account;
    return run;
  },
}));

const { PayRunPanel } = await import("./PayRunPanel");

function show(can: { finance?: boolean; hr?: boolean }) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PayRunPanel unitId="u1" month="2026-11" can={can} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  calls.length = 0;
  run = null;
});
afterEach(cleanup);

describe("pay run panel", () => {
  it("offers finance a way to make the pay run, and shows each person's account or its absence", async () => {
    show({ finance: true });
    fireEvent.click(await screen.findByRole("button", { name: /make the pay run/i }));
    expect(await screen.findByText("Akua Demo")).toBeTruthy();
    expect(screen.getByText("No account yet")).toBeTruthy();
    expect(screen.getByText(/MTN MoMo/)).toBeTruthy();
    expect(screen.getByText("Waiting for HR")).toBeTruthy();
    expect(calls.some((c) => c.path === "POST /api/payroll/pay-run" && (c.body as { month: string }).month === "2026-11")).toBe(true);
  });

  it("gives HR the approval button and finance does not see it", async () => {
    run = base("draft", [line(1, "Akua Demo", "ready")]);
    const hr = show({ hr: true });
    fireEvent.click(await screen.findByRole("button", { name: /approve as hr/i }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/approve-hr"))).toBe(true));
    expect(await screen.findByText("Waiting for finance")).toBeTruthy();
    hr.unmount();
    run = base("draft", [line(1, "Akua Demo", "ready")]);
    show({ finance: true });
    await screen.findByText("Akua Demo");
    expect(screen.queryByRole("button", { name: /approve as hr/i })).toBeNull();
  });

  it("sends everything in one batch, and one failed person again on their own, naming who", async () => {
    run = base("approved", [line(1, "Akua Demo", "ready"), line(2, "Kwabena Demo", "failed", { reason: "Number not registered for mobile money" })]);
    show({ finance: true });
    expect(await screen.findByText("Number not registered for mobile money")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /send again to kwabena demo/i }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/send") && (c.body as { mode: string; seq: number }).mode === "single" && (c.body as { seq: number }).seq === 2)).toBe(true));
    run = base("approved", [line(1, "Akua Demo", "ready"), line(2, "Kwabena Demo", "ready")]);
    cleanup();
    show({ finance: true });
    fireEvent.click(await screen.findByRole("button", { name: /send all 2 in one batch/i }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/send") && (c.body as { mode: string }).mode === "batch")).toBe(true));
  });

  it("holds the batch back and says so when the Paystack balance is short", async () => {
    run = { ...base("approved", [line(1, "Akua Demo", "ready")]), balance: "100.00", short: "4400.00" };
    show({ finance: true });
    expect(await screen.findByText(/short by GHS 4,400.00/)).toBeTruthy();
    expect((screen.getByRole("button", { name: /send all 1 in one batch/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("saves a payout account from its dialog", async () => {
    run = base("draft", [line(1, "Akua Demo", "ready", { account: null })]);
    show({ finance: true });
    fireEvent.click(await screen.findByRole("button", { name: /add the payout account for akua demo/i }));
    fireEvent.change(await screen.findByLabelText(/mobile money number/i), { target: { value: "0200000001" } });
    fireEvent.click(screen.getByRole("button", { name: /save account/i }));
    await waitFor(() => expect(calls.some((c) => c.path === "PUT /api/payroll/payouts/:staffId" && (c.body as { number: string }).number === "0200000001")).toBe(true));
  });
});

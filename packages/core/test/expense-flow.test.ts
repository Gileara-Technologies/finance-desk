import { describe, expect, it } from "vitest";
import { InvoiceError } from "../src/money";
import { applyRequestFields, blankExpense } from "../src/expenditure";
import { applyExpenseAction, waitingEmail, waitingOn, type FlowActor, type FlowRecord } from "../src/expense-flow";

const staff: FlowActor = { email: "amos.gileara@gmail.com", role: "staff" };
const approver: FlowActor = { email: "julian.gileara@gmail.com", role: "approver" };
const finance: FlowActor = { email: "finance.gileara@gmail.com", role: "finance" };
const TODAY = "2026-11-28";

function ready(): FlowRecord {
  const blank = blankExpense("id-1", "gileara-marketing", TODAY, staff.email, `${TODAY}T08:00:00Z`);
  return applyRequestFields(blank, {
    types: ["operational"],
    department: "Gileara Marketing",
    requester: "Amos, Lead",
    payee: "Print Shop",
    dateRequired: "2026-12-05",
    reason: "Flyers",
    items: [{ description: "Flyers", qty: "500", unit: "0.8" }],
  }) as FlowRecord;
}

function act(record: FlowRecord, action: Parameters<typeof applyExpenseAction>[1], actor: FlowActor, input: Parameters<typeof applyExpenseAction>[3] = {}) {
  return applyExpenseAction(record, action, actor, input, TODAY) as FlowRecord;
}

describe("expenditure process", () => {
  it("walks endorsement, verification, authorisation, payment and reconciliation", () => {
    let r = act(ready(), "submit", staff);
    expect(r.status).toBe("endorsement");
    expect(waitingOn(r)?.role).toBe("approver");
    expect(waitingEmail("EXP-GMK-2026-001", r)).toBe("EXP-GMK-2026-001 is waiting for endorsement. Open Centra.");
    expect(waitingEmail("EXP-GMK-2026-001", r)).not.toMatch(/Print Shop|400|Flyers/);

    expect(() => act(r, "endorse", { ...approver, email: staff.email }, { decision: "Fine" })).toThrow(/own request/);
    expect(() => act(r, "verify", finance, { decision: "Checked" })).toThrow(/earlier steps/);
    r = act(r, "endorse", approver, { decision: "Endorsed" });
    expect(r.status).toBe("verification");
    expect(r.approvals.ops.decision).toBe("Not required");

    expect(() => act(r, "verify", { email: "x.gileara@gmail.com", role: "staff" }, { decision: "Checked" })).toThrow(/finance role/);
    r = act(r, "verify", finance, { decision: "Checked" });
    r = act(r, "authorise", finance, { decision: "Authorised", approvedAmount: "400" });
    expect(r.approvedAmount).toBe("400.00");
    expect(r.status).toBe("payment");
    expect(() => act(r, "pay", approver, { payment: { recipient: "Print Shop", method: "Bank", date: TODAY, amount: "400" } })).toThrow(/finance role/);
    r = act(r, "pay", finance, { payment: { recipient: "Print Shop", method: "Bank", date: TODAY, amount: "400", voucher: "PV-1" } });
    expect(r.status).toBe("paid");
    expect(r.financeStatus).toBe("paid");
    expect(r.payment.voucher).toBe("PV-1");
    r = act(r, "reconcile", finance);
    expect(r.status).toBe("reconciled");
    expect(r.steps.map((s) => s.step)).toEqual(["submit", "endorse", "verify", "authorise", "pay", "reconcile"]);
  });

  it("inserts operational review only when marked, and the same finance person may verify and authorise", () => {
    let r = act(ready(), "submit", staff, { opsRequired: true });
    r = act(r, "endorse", approver, { decision: "Endorsed" });
    expect(r.status).toBe("ops");
    expect(() => act(r, "verify", finance, { decision: "Checked" })).toThrow(/not waiting|earlier steps|Operational review/);
    r = act(r, "review", approver, { decision: "Reviewed" });
    r = act(r, "verify", finance, { decision: "Checked" });
    r = act(r, "authorise", finance, { decision: "Authorised", approvedAmount: "350" });
    expect(r.approvedAmount).toBe("350.00");
    expect(() => act(r, "pay", finance, { payment: { recipient: "Print Shop", method: "Bank", date: TODAY, amount: "351" } })).toThrow(/cannot be more than/);
  });

  it("sends a request back without losing the step trail, and rejects with a reason", () => {
    let r = act(ready(), "submit", staff);
    r = act(r, "sendBack", approver, { decision: "Need the quote" });
    expect(r.status).toBe("returned");
    expect(waitingOn(r)?.role).toBe("staff");
    r = act(r, "submit", staff);
    expect(r.status).toBe("endorsement");
    r = act(r, "reject", approver, { decision: "Not in the budget" });
    expect(r.status).toBe("rejected");
    expect(() => act(r, "submit", staff)).toThrow(InvoiceError);
    expect(() => act(act(ready(), "submit", staff), "reject", approver, {})).toThrow(/Reason for rejection/);
  });

  it("lets the requester cancel before finance has it, and not after it is paid", () => {
    const submitted = act(ready(), "submit", staff);
    expect(act(submitted, "cancel", staff, { decision: "No longer needed" }).status).toBe("cancelled");
    let r = act(submitted, "endorse", approver, { decision: "Endorsed" });
    r = act(r, "verify", finance, { decision: "Checked" });
    r = act(r, "authorise", finance, { decision: "Authorised", approvedAmount: "400" });
    expect(() => act(r, "cancel", staff, { decision: "Stop" })).toThrow(/Only finance/);
    r = act(r, "pay", finance, { payment: { recipient: "Print Shop", method: "MoMo", date: TODAY, amount: "400" } });
    expect(() => act(r, "cancel", finance, { decision: "Stop" })).toThrow(/cannot be cancelled/);
  });

  it("carries the evidence packet through every step and blocks payment until finance files it", () => {
    const draft = applyRequestFields(ready(), { documents: "pending" }) as FlowRecord;
    let r = act(draft, "submit", staff);
    expect(r.documents).toBe("pending");
    r = act(r, "endorse", approver, { decision: "Endorsed" });
    expect(r.evidence).toEqual([]);
    r = act(r, "addEvidence", staff, { evidence: { name: "quote.pdf", note: "Supplier quote" } });
    expect(r.documents).toBe("attached");
    expect(r.evidence[0].name).toBe("quote.pdf");
    r = act(r, "verify", finance, { decision: "Checked" });
    r = act(r, "authorise", finance, { decision: "Authorised", approvedAmount: "400" });
    expect(r.evidence[0].addedBy).toBe(staff.email);
    expect(() => act(r, "pay", finance, { payment: { recipient: "Print Shop", method: "Bank", date: TODAY, amount: "400" } })).toThrow(/not filed/);
    r = act(r, "fileEvidence", finance);
    expect(r.evidenceFiledAt).toBe(TODAY);
    r = act(r, "pay", finance, { payment: { recipient: "Print Shop", method: "Bank", date: TODAY, amount: "400" } });
    expect(r.status).toBe("paid");
    expect(r.evidence).toHaveLength(1);
  });

  it("refuses to submit an attached request with no document on it", () => {
    const draft = applyRequestFields(ready(), { documents: "attached" }) as FlowRecord;
    expect(() => act(draft, "submit", staff)).toThrow(/supporting document is on the request/);
  });

  it("can mark evidence outstanding without skipping payment", () => {
    let r = act(ready(), "submit", staff);
    r = act(r, "endorse", approver, { decision: "Endorsed" });
    r = act(r, "verify", finance, { decision: "Checked" });
    r = act(r, "authorise", finance, { decision: "Authorised", approvedAmount: "400" });
    r = act(r, "awaitingEvidence", finance);
    expect(r.status).toBe("payment");
    expect(r.financeStatus).toBe("awaiting_evidence");
  });
});

describe("amount rules and withholding", () => {
  const tiers = [{ over: "300.00", label: "Director", approvers: ["dir@gmail.com"] }, { over: "1000.00", label: "Group FD", approvers: ["gfd@gmail.com"] }];
  const atAuthorisation = () => {
    let r = act(ready(), "submit", staff);
    r = act(r, "endorse", approver, { decision: "Ok" });
    return act(r, "verify", finance, { decision: "Checked" });
  };

  it("asks only for the tiers the amount is over, and blocks authorisation until they are signed", () => {
    let r = atAuthorisation();
    expect(() => act(r, "authorise", finance, { decision: "Ok", approvedAmount: "400", tiers })).toThrow(/sign-off from Director/);
    expect(() => act(r, "signOff", { email: "dir@gmail.com", role: "approver" }, { decision: "Yes", tiers, signoff: { tier: "Group FD" } })).toThrow(/not needed/);
    expect(() => act(r, "signOff", { email: staff.email, role: "approver" }, { decision: "Yes", tiers, signoff: { tier: "Director" } })).toThrow(/own request/);
    r = act(r, "signOff", { email: "dir@gmail.com", role: "approver" }, { decision: "Yes", tiers, signoff: { tier: "Director" } });
    expect(r.status).toBe("authorisation");
    expect(() => act(r, "signOff", { email: "dir@gmail.com", role: "approver" }, { decision: "Again", tiers, signoff: { tier: "Director" } })).toThrow(/not needed/);
    r = act(r, "authorise", finance, { decision: "Ok", approvedAmount: "400", tiers });
    expect(r.status).toBe("payment");
  });

  it("withholds at the chosen rate, pays the supplier the rest, and records input VAT", () => {
    let r = act(atAuthorisation(), "authorise", finance, { decision: "Ok", approvedAmount: "400" });
    expect(() => act(r, "pay", finance, { payment: { recipient: "Print Shop", method: "Bank", date: TODAY, amount: "400", whtRate: "30" } })).toThrow(/between 0 and 25/);
    expect(() => act(r, "pay", finance, { payment: { recipient: "Print Shop", method: "Bank", date: TODAY, amount: "400", inputVat: "500" } })).toThrow(/Input VAT/);
    r = act(r, "pay", finance, { payment: { recipient: "Print Shop", method: "Bank", date: TODAY, amount: "400", whtRate: "7.5", inputVat: "52.17" } });
    expect(r.payment).toMatchObject({ amount: "400.00", whtRate: "7.50", withheld: "30.00", net: "370.00", inputVat: "52.17" });
    expect(r.steps.at(-1)?.decision).toBe("Bank 370.00 (withheld 30.00)");
  });
});

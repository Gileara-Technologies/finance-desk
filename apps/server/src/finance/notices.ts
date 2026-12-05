// Who hears about an expenditure request as it moves, moved out of legacy.ts so the Hono
// expenditure routes and the payment batches (still in legacy.ts) send the same notices.
import type { Env } from "../env";
import { notify, peopleWithRoles } from "../notify";
import type { Role, Tree } from "../units";

/** Step names as a notice says them. */
const EXPENSE_STEP: Record<string, string> = {
  endorsement: "endorsement",
  ops: "operational review",
  verification: "finance verification",
  authorisation: "authorisation",
  payment: "payment",
};

/** Who hears about an expenditure request now, and what they are told. No amounts or names of payees. */
export async function expenseNotices(
  env: Env,
  tree: Tree,
  unitId: string,
  saved: { id: string; number?: string | null; status: string; requestedBy?: string; lineManagerEmail?: string; mdEmail?: string | null; signoffsNeeded?: { label: string; approvers: string[] }[] },
  actor: string,
) {
  const ref = saved.number || "An expenditure request";
  const base = { unitId, kind: "expense", recordId: saved.id, link: `/next/finance/expenditure?open=${encodeURIComponent(saved.id)}` };
  const pending = saved.status === "authorisation" ? saved.signoffsNeeded || [] : [];
  if (pending.length) {
    // Amount rules: the named signers hear first; finance authorises after them.
    const signers = pending.flatMap((t) => t.approvers).filter((p) => p.toLowerCase() !== String(saved.requestedBy || "").toLowerCase());
    await notify(env, signers, { ...base, title: `${ref} is waiting for your sign-off`, body: `Its amount needs sign-off (${pending.map((t) => t.label).join(", ")}) before finance can authorise it.` }, actor);
    return;
  }
  const step = EXPENSE_STEP[saved.status];
  // The named line manager, then the Company MD, hear by name rather than everyone with a role.
  const named = saved.status === "endorsement" ? saved.lineManagerEmail : saved.status === "ops" ? saved.mdEmail : "";
  if (step && named) {
    const what = saved.status === "endorsement" ? "your approval as line manager" : "your operational oversight";
    await notify(env, [named], { ...base, title: `${ref} is waiting for ${what}`, body: "Open it, check it and sign, or send it back." }, actor);
    return;
  }
  if (step) {
    const roles: Role[] = saved.status === "endorsement" || saved.status === "ops" ? ["approver", "finance", "admin"] : ["finance", "admin"];
    // The requester is never asked to endorse their own request.
    const people = (await peopleWithRoles(env, tree, unitId, roles)).filter((p) => p.toLowerCase() !== String(saved.requestedBy || "").toLowerCase());
    await notify(env, people, { ...base, title: `${ref} is waiting for ${step}`, body: "It needs someone with your role to take the next step." }, actor);
    return;
  }
  const toRequester: Record<string, string> = {
    returned: `${ref} was sent back to you`,
    rejected: `${ref} was rejected`,
    paid: `${ref} has been paid`,
    cancelled: `${ref} was cancelled`,
  };
  if (toRequester[saved.status] && saved.requestedBy) {
    const body = saved.status === "returned" ? "Open it to see what needs correcting, then submit it again. The reference stays the same." : "";
    await notify(env, [saved.requestedBy], { ...base, title: toRequester[saved.status], body }, actor);
  }
}

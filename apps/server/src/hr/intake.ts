// Self-service staff data intake: HR sends a 7-day link, the person fills in their own
// personal and vault details, and HR approves the submission into the employee register.
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import type { ApproveIntake, CreateIntakeInvite, IntakeInvite, PublicIntakeView, SubmitIntake } from "@finance-desk/contracts";
import { checkUpload, sha256Hex } from "../attachments";
import type { Env } from "../env";
import { nowIso } from "../http";
import { appUrl, layout, sendMail } from "../mail";
import type { Tree } from "../units";
import { addEmployee, hrAccess, keeps } from "./people";

type InviteRow = {
  id: string;
  token_hash: string;
  entity_id: string;
  email: string;
  email_norm: string;
  first_name: string;
  last_name: string;
  job_title: string;
  category: string;
  joined_on: string;
  status: string;
  expires_at: string;
  submitted_at: string | null;
  payload: string | null;
  employee_id: string | null;
  created_by: string;
  created_at: string;
};

const LINK_DAYS = 7;

function rowOut(r: InviteRow, tree: Tree): IntakeInvite {
  let payload: IntakeInvite["payload"] = null;
  if (r.payload) {
    try {
      payload = JSON.parse(r.payload);
    } catch {
      payload = null;
    }
  }
  return {
    id: r.id,
    entityId: r.entity_id,
    entityName: tree.byId.get(r.entity_id)?.name ?? r.entity_id,
    email: r.email,
    firstName: r.first_name,
    lastName: r.last_name,
    jobTitle: r.job_title,
    category: r.category as IntakeInvite["category"],
    joinedOn: r.joined_on,
    status: r.status as IntakeInvite["status"],
    expiresAt: r.expires_at,
    submittedAt: r.submitted_at,
    employeeId: r.employee_id,
    createdBy: r.created_by,
    createdAt: r.created_at,
    payload,
  };
}

export async function listIntakeInvites(env: Env, tree: Tree, email: string) {
  const access = await hrAccess(env, tree, email);
  const kept = [...access.keys()].filter((id) => keeps(access, id));
  if (!kept.length) return { invites: [] as IntakeInvite[], canAdd: false };
  const placeholders = kept.map(() => "?").join(", ");
  const rows = await env.DB.prepare(
    `SELECT * FROM staff_intake_invites WHERE entity_id IN (${placeholders}) ORDER BY CASE status WHEN 'submitted' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, created_at DESC LIMIT 100`,
  )
    .bind(...kept)
    .all<InviteRow>();
  return { invites: rows.results.map((r) => rowOut(r, tree)), canAdd: true };
}

export async function createIntakeInvite(env: Env, tree: Tree, actor: string, input: CreateIntakeInvite) {
  if (!tree.byId.has(input.entityId)) throw new InvoiceError("That company or unit does not exist");
  const access = await hrAccess(env, tree, actor);
  if (!keeps(access, input.entityId)) throw new InvoiceError(`Keeping staff records for ${tree.get(input.entityId).name} needs the HR officer or HR admin role there`, 403);

  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const tokenHash = await sha256Hex(new TextEncoder().encode(token));
  const id = crypto.randomUUID();
  const now = Date.now();
  const expiresAt = new Date(now + LINK_DAYS * 86_400_000).toISOString();
  const createdAt = nowIso();
  const email = input.email.trim();
  const norm = normaliseEmail(email);

  await env.DB.prepare(
    `INSERT INTO staff_intake_invites (id, token_hash, entity_id, email, email_norm, first_name, last_name, job_title, category, joined_on, status, expires_at, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
  )
    .bind(id, tokenHash, input.entityId, email, norm, input.firstName, input.lastName, input.jobTitle || "", input.category || "probation", input.joinedOn, expiresAt, actor, createdAt)
    .run();

  const row = await env.DB.prepare("SELECT * FROM staff_intake_invites WHERE id = ?").bind(id).first<InviteRow>();
  const link = `${appUrl(env)}/next/intake/${token}`;
  const company = tree.get(input.entityId).name;

  let emailed = false;
  if (input.sendEmail !== false) {
    const app = appUrl(env);
    const html = layout({
      preheader: `${company} invited you to fill in your onboarding details.`,
      heading: "Complete your staff details",
      body: `<p>Hi ${input.firstName},</p><p>${company} has invited you to fill in your onboarding details in Centra. Use the link below within ${LINK_DAYS} days:</p>`,
      cta: { label: "Fill in my details", href: link },
      footnote: "This link works once and expires automatically.",
      app,
    });
    emailed = await sendMail(env, email, {
      subject: `Complete your staff details for ${company}`,
      text: `Hi ${input.firstName},\n\n${company} has invited you to fill in your onboarding details in Centra. Open this link within ${LINK_DAYS} days:\n\n${link}\n`,
      html,
    });
  }

  return { invite: rowOut(row!, tree), link, emailed };
}

export async function cancelIntakeInvite(env: Env, tree: Tree, actor: string, id: string) {
  const row = await env.DB.prepare("SELECT * FROM staff_intake_invites WHERE id = ?").bind(id).first<InviteRow>();
  if (!row) throw new InvoiceError("Intake invite not found", 404);
  const access = await hrAccess(env, tree, actor);
  if (!keeps(access, row.entity_id)) throw new InvoiceError("Only HR officers or admins for that company can cancel this invite", 403);
  if (row.status === "approved") throw new InvoiceError("That submission has already been approved", 409);
  await env.DB.prepare("UPDATE staff_intake_invites SET status = 'cancelled' WHERE id = ?").bind(id).run();
  return rowOut({ ...row, status: "cancelled" }, tree);
}

async function inviteByToken(env: Env, token: string): Promise<InviteRow> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new InvoiceError("This intake link is not valid", 404);
  const hash = await sha256Hex(new TextEncoder().encode(token));
  const row = await env.DB.prepare("SELECT * FROM staff_intake_invites WHERE token_hash = ?").bind(hash).first<InviteRow>();
  if (!row) throw new InvoiceError("This intake link is not valid", 404);
  return row;
}

export async function publicIntakeView(env: Env, tree: Tree, token: string): Promise<PublicIntakeView> {
  const row = await inviteByToken(env, token);
  const company = tree.byId.get(row.entity_id)?.name ?? row.entity_id;
  if (row.status === "cancelled") throw new InvoiceError("This intake link was cancelled by HR", 410);
  if (row.status === "pending" && row.expires_at < nowIso()) throw new InvoiceError("This intake link has expired. Ask HR for a new one.", 410);
  const done =
    row.status === "submitted"
      ? "Thank you. Your details have been submitted to HR for review."
      : row.status === "approved"
        ? "Your onboarding record has been approved and added to Centra."
        : undefined;
  return {
    company,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    jobTitle: row.job_title,
    joinedOn: row.joined_on,
    expiresAt: row.expires_at,
    status: row.status as PublicIntakeView["status"],
    done,
  };
}

export async function submitPublicIntake(env: Env, tree: Tree, token: string, input: SubmitIntake): Promise<PublicIntakeView> {
  const row = await inviteByToken(env, token);
  if (row.status === "cancelled") throw new InvoiceError("This intake link was cancelled by HR", 410);
  if (row.status !== "pending") throw new InvoiceError("These details have already been submitted", 409);
  if (row.expires_at < nowIso()) throw new InvoiceError("This intake link has expired. Ask HR for a new one.", 410);

  const submittedAt = nowIso();
  await env.DB.prepare("UPDATE staff_intake_invites SET status = 'submitted', submitted_at = ?, payload = ? WHERE id = ?")
    .bind(submittedAt, JSON.stringify(input), row.id)
    .run();

  return {
    company: tree.byId.get(row.entity_id)?.name ?? row.entity_id,
    email: row.email,
    firstName: input.firstName,
    lastName: input.lastName,
    jobTitle: row.job_title,
    joinedOn: row.joined_on,
    expiresAt: row.expires_at,
    status: "submitted",
    done: "Thank you. Your details have been submitted to HR for review.",
  };
}

export async function approveIntakeInvite(env: Env, tree: Tree, actor: string, id: string, input: ApproveIntake) {
  const row = await env.DB.prepare("SELECT * FROM staff_intake_invites WHERE id = ?").bind(id).first<InviteRow>();
  if (!row) throw new InvoiceError("Intake invite not found", 404);
  const access = await hrAccess(env, tree, actor);
  if (!keeps(access, input.entityId)) throw new InvoiceError(`Keeping staff records for ${tree.get(input.entityId).name} needs the HR officer or HR admin role there`, 403);
  if (row.status !== "submitted") throw new InvoiceError("Only submitted forms can be approved", 409);

  const submitted = (row.payload ? JSON.parse(row.payload) : {}) as Partial<SubmitIntake>;
  const employee = await addEmployee(env, tree, actor, {
    firstName: submitted.firstName || row.first_name,
    lastName: submitted.lastName || row.last_name,
    otherNames: submitted.otherNames || "",
    preferredName: submitted.preferredName || "",
    email: row.email,
    workPhone: submitted.workPhone || "",
    joinedOn: input.joinedOn || row.joined_on,
    formerIds: [],
    entityId: input.entityId,
    orgUnitId: input.orgUnitId || "",
    departmentCode: input.departmentCode || "",
    positionId: input.positionId || "",
    jobTitle: input.jobTitle || row.job_title,
    category: input.category ?? (row.category as NonNullable<ApproveIntake["category"]>),
    workLocation: input.workLocation || "",
  });

  // Store the personal / bank / ID / emergency fields in the restricted vault for this person.
  const vaultData: Record<string, string> = {};
  for (const key of [
    "dateOfBirth",
    "homeAddress",
    "idType",
    "idNumber",
    "ssnit",
    "tin",
    "bankName",
    "bankBranch",
    "bankAccountName",
    "bankAccountNumber",
    "momoNumber",
    "emergencyName",
    "emergencyRelation",
    "emergencyPhone",
  ] as const) {
    if (submitted[key]) vaultData[key] = String(submitted[key]);
  }
  if (Object.keys(vaultData).length > 0) {
    const existing = await env.DB.prepare("SELECT data FROM restricted_records WHERE email_norm = ?").bind(row.email_norm).first<{ data: string }>();
    const merged = { ...(existing?.data ? JSON.parse(existing.data) : {}), ...vaultData };
    await env.DB.prepare(
      `INSERT INTO restricted_records (email_norm, data, updated_at, updated_by) VALUES (?, ?, ?, ?)
       ON CONFLICT (email_norm) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    )
      .bind(row.email_norm, JSON.stringify(merged), nowIso(), actor)
      .run();
  }

  const reviewedAt = nowIso();
  await env.DB.prepare("UPDATE staff_intake_invites SET status = 'approved', employee_id = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?")
    .bind(employee.id, actor, reviewedAt, row.id)
    .run();

  const updated = await env.DB.prepare("SELECT * FROM staff_intake_invites WHERE id = ?").bind(row.id).first<InviteRow>();
  void checkUpload;
  return { invite: rowOut(updated!, tree), employee };
}

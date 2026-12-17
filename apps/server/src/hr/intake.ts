// Self-service staff data intake: HR sends a 7-day link, the person fills in their own
// personal and vault details, and HR approves the submission into the employee register.
import { ensureDefaultStaffAccess } from "../access";
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import type {
  ApproveIntake,
  CompanyIntakeLink,
  CompanyIntakeLinksResponse,
  CreateIntakeInvite,
  IntakeInvite,
  IntakeUnitChoice,
  PublicCompanyIntakeView,
  PublicIntakeView,
  SubmitCompanyIntake,
  SubmitIntake,
} from "@finance-desk/contracts";
import { checkUpload, sha256Hex } from "../attachments";
import type { Env } from "../env";
import { json, nowIso } from "../http";
import { appUrl, layout, sendMail } from "../mail";
import { notify } from "../notify";
import { resolveAsset, type Tree, type Unit } from "../units";
import { logRead, reach } from "../vault";
import { keepersFor } from "./changes";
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

const RESTRICTED_VAULT_FIELDS = new Set<string>([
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
  "momoNetwork",
  "momoNumber",
]);

function stripRestricted(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!RESTRICTED_VAULT_FIELDS.has(k)) out[k] = v;
  }
  return out;
}

function rowOut(r: InviteRow, tree: Tree, includeRestricted = false): IntakeInvite {
  let payload: IntakeInvite["payload"] = null;
  if (r.payload) {
    try {
      const parsed = JSON.parse(r.payload) as Record<string, unknown>;
      payload = (includeRestricted ? parsed : stripRestricted(parsed)) as IntakeInvite["payload"];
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

export async function listIntakeInvites(env: Env, tree: Tree, email: string, unitId?: string) {
  const access = await hrAccess(env, tree, email);
  const allKept = [...access.keys()].filter((id) => keeps(access, id));
  if (!allKept.length) return { invites: [] as IntakeInvite[], canAdd: false };
  const kept = unitId && tree.byId.has(unitId) && allKept.includes(unitId)
    ? tree.subtree(unitId).map((u) => u.id).filter((id) => allKept.includes(id))
    : allKept;
  const includeRestricted = (await reach(env, tree, email)) === "all";
  const placeholders = kept.map(() => "?").join(", ");
  const rows = await env.DB.prepare(
    `SELECT * FROM staff_intake_invites WHERE entity_id IN (${placeholders}) ORDER BY CASE status WHEN 'submitted' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, created_at DESC LIMIT 100`,
  )
    .bind(...kept)
    .all<InviteRow>();
  return { invites: rows.results.map((r) => rowOut(r, tree, includeRestricted)), canAdd: true };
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
    const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
    const html = layout({
      preheader: `${company} invited you to fill in your onboarding details.`,
      heading: "Complete your staff details",
      body:
        `<tr><td style="padding:0 0 14px">Hi ${esc(input.firstName)},</td></tr>` +
        `<tr><td style="padding:0 0 14px">${esc(company)} has invited you to fill in your onboarding details in Centra. Use the link below within ${LINK_DAYS} days:</td></tr>`,
      cta: { label: "Fill in my details", href: link },
      footnote: "This link works once and expires automatically.",
      app,
      module: "hr",
    });
    emailed = await sendMail(
      env,
      email,
      {
        subject: `Complete your staff details for ${company}`,
        text: `Hi ${input.firstName},\n\n${company} has invited you to fill in your onboarding details in Centra. Open this link within ${LINK_DAYS} days:\n\n${link}\n`,
        html,
      },
      "hr",
    );
  }

  return { invite: rowOut(row!, tree), link, emailed };
}

export async function cancelIntakeInvite(env: Env, tree: Tree, actor: string, id: string) {
  const row = await env.DB.prepare("SELECT * FROM staff_intake_invites WHERE id = ?").bind(id).first<InviteRow>();
  if (!row) throw new InvoiceError("Intake invite not found", 404);
  const access = await hrAccess(env, tree, actor);
  if (!keeps(access, row.entity_id)) throw new InvoiceError("Only HR officers or admins for that company can cancel this invite", 403);
  if (row.status === "approved") throw new InvoiceError("That submission has already been approved", 409);
  let redactedPayload: string | null = null;
  if (row.payload) {
    try {
      redactedPayload = JSON.stringify(stripRestricted(JSON.parse(row.payload) as Record<string, unknown>));
    } catch {
      redactedPayload = null;
    }
  }
  await env.DB.prepare("UPDATE staff_intake_invites SET status = 'cancelled', payload = ? WHERE id = ?")
    .bind(redactedPayload, id)
    .run();
  return rowOut({ ...row, status: "cancelled", payload: redactedPayload }, tree, false);
}

async function inviteByToken(env: Env, token: string): Promise<InviteRow> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new InvoiceError("This intake link is not valid", 404);
  const hash = await sha256Hex(new TextEncoder().encode(token));
  const row = await env.DB.prepare("SELECT * FROM staff_intake_invites WHERE token_hash = ?").bind(hash).first<InviteRow>();
  if (!row) throw new InvoiceError("This intake link is not valid", 404);
  return row;
}

/** The service units and component units a new hire of this company can say they are joining. */
export async function intakeUnits(env: Env, tree: Tree, entityId: string): Promise<IntakeUnitChoice[]> {
  const { results } = await env.DB.prepare("SELECT id, entity_id, name, unit_type, classification FROM org_units WHERE active = 1 AND parent_id IS NULL ORDER BY sort, lower(name)").all<{ id: string; entity_id: string; name: string; unit_type: string; classification: string }>();
  return results
    .filter((r) => tree.byId.has(r.entity_id) && tree.resolve(r.entity_id) === entityId)
    .map((r) => ({ id: r.id, name: r.name, type: (r.unit_type === "component" || (r.unit_type !== "service" && r.classification === "business_unit") ? "component" : "service") as "service" | "component" }));
}

async function checkUnitChoice(env: Env, tree: Tree, entityId: string, orgUnitId: string | undefined) {
  if (orgUnitId && !(await intakeUnits(env, tree, entityId)).some((u) => u.id === orgUnitId)) throw new InvoiceError("Choose one of the units listed for this company", 400);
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
    units: row.status === "pending" ? await intakeUnits(env, tree, row.entity_id) : [],
    done,
  };
}

export async function submitPublicIntake(env: Env, tree: Tree, token: string, input: SubmitIntake): Promise<PublicIntakeView> {
  const row = await inviteByToken(env, token);
  if (row.status === "cancelled") throw new InvoiceError("This intake link was cancelled by HR", 410);
  if (row.status !== "pending") throw new InvoiceError("These details have already been submitted", 409);
  if (row.expires_at < nowIso()) throw new InvoiceError("This intake link has expired. Ask HR for a new one.", 410);

  await checkUnitChoice(env, tree, row.entity_id, input.orgUnitId);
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
  if (!keeps(access, row.entity_id)) {
    throw new InvoiceError("Only HR officers or admins for that company can approve this invite", 403);
  }
  if (!tree.byId.has(input.entityId)) throw new InvoiceError("That company or unit does not exist", 404);
  if (!keeps(access, input.entityId)) throw new InvoiceError(`Keeping staff records for ${tree.get(input.entityId).name} needs the HR officer or HR admin role there`, 403);
  if (row.status !== "submitted") throw new InvoiceError("Only submitted forms can be approved", 409);

  const submitted = (row.payload ? JSON.parse(row.payload) : {}) as Partial<SubmitIntake>;
  const cleanEmail = row.email.trim().toLowerCase();
  const fullName = `${submitted.firstName || row.first_name} ${submitted.lastName || row.last_name}`.trim();
  const now = nowIso();
  await env.DB.prepare(
    `INSERT INTO users (email_norm, email, name, title, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)
     ON CONFLICT (email_norm) DO UPDATE SET
       name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE users.name END,
       title = CASE WHEN excluded.title <> '' THEN excluded.title ELSE users.title END,
       active = 1, updated_at = excluded.updated_at`,
  )
    .bind(row.email_norm, cleanEmail, fullName, input.jobTitle || row.job_title || "", now, now)
    .run();

  const employee = await addEmployee(env, tree, actor, {
    firstName: submitted.firstName || row.first_name,
    lastName: submitted.lastName || row.last_name,
    otherNames: submitted.otherNames || "",
    preferredName: submitted.preferredName || "",
    email: cleanEmail,
    workPhone: submitted.workPhone || "",
    joinedOn: input.joinedOn || row.joined_on,
    formerIds: [],
    entityId: input.entityId,
    orgUnitId: input.orgUnitId || submitted.orgUnitId || "",
    departmentCode: input.departmentCode || "",
    positionId: input.positionId || "",
    jobTitle: input.jobTitle || row.job_title,
    category: input.category ?? (row.category as NonNullable<ApproveIntake["category"]>),
    workLocation: input.workLocation || "",
  });

  await ensureDefaultStaffAccess(env, tree, {
    email: cleanEmail,
    unitId: input.entityId,
    name: fullName,
    title: input.jobTitle || row.job_title || "",
    grantedBy: actor,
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
      .bind(row.email_norm, JSON.stringify(merged), now, actor)
      .run();
    await logRead(env, actor, row.email, "update", Object.keys(vaultData), "Staff self-service intake approval");
  }

  const redactedPayload = row.payload ? JSON.stringify(stripRestricted(submitted as Record<string, unknown>)) : null;
  const reviewedAt = nowIso();
  await env.DB.prepare("UPDATE staff_intake_invites SET status = 'approved', employee_id = ?, reviewed_by = ?, reviewed_at = ?, payload = ? WHERE id = ?")
    .bind(employee.id, actor, reviewedAt, redactedPayload, row.id)
    .run();

  const updated = await env.DB.prepare("SELECT * FROM staff_intake_invites WHERE id = ?").bind(row.id).first<InviteRow>();
  void checkUpload;
  return { invite: rowOut(updated!, tree, false), employee };
}

// ---- Reusable company-level onboarding links (parent & subsidiaries only) ----

type CompanyLinkRow = {
  id: string;
  entity_id: string;
  token: string;
  token_hash: string;
  active: number;
  default_category: string;
  created_by: string;
  created_at: string;
  updated_at: string;
};

type CompanyCountsRow = {
  entity_id: string;
  total: number;
  pending: number;
};

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function isLegalCompany(tree: Tree, u: Unit): boolean {
  if (!u.active) return false;
  return (u.kind === "holding" || u.kind === "subsidiary") && tree.legalUnit(u.id).id === u.id;
}

function companyLinkUrl(env: Env, token: string): string {
  return `${appUrl(env)}/next/intake/company/${token}`;
}

async function companySubmissionCounts(env: Env, entityIds: string[]): Promise<Map<string, { total: number; pending: number }>> {
  const out = new Map<string, { total: number; pending: number }>();
  if (!entityIds.length) return out;
  const placeholders = entityIds.map(() => "?").join(", ");
  const { results } = await env.DB.prepare(
    `SELECT entity_id,
            COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN status = 'submitted' THEN 1 ELSE 0 END), 0) AS pending
       FROM staff_intake_invites
      WHERE company_link_id IS NOT NULL AND entity_id IN (${placeholders})
      GROUP BY entity_id`,
  )
    .bind(...entityIds)
    .all<CompanyCountsRow>();
  for (const r of results) {
    out.set(r.entity_id, { total: Number(r.total) || 0, pending: Number(r.pending) || 0 });
  }
  return out;
}

function companyLinkOut(
  env: Env,
  unit: Unit,
  row: CompanyLinkRow | undefined,
  counts: { total: number; pending: number } | undefined,
  rawToken?: string,
): CompanyIntakeLink {
  return {
    entityId: unit.id,
    entityName: unit.name,
    legalName: unit.legalName || unit.name,
    kind: unit.kind,
    isParent: unit.kind === "holding" || unit.parentId === null,
    active: row ? Boolean(row.active) : false,
    token: rawToken ?? null,
    link: rawToken ? companyLinkUrl(env, rawToken) : null,
    submissionCount: counts?.total ?? 0,
    pendingCount: counts?.pending ?? 0,
    updatedAt: row?.updated_at ?? null,
  };
}

function requireLegalCompany(tree: Tree, entityId: string): Unit {
  const unit = tree.byId.get(entityId);
  if (!unit) throw new InvoiceError("That company does not exist", 404);
  if (!isLegalCompany(tree, unit)) {
    throw new InvoiceError("Onboarding links can only be created for legal companies (parent and subsidiaries), not departments or teams", 400);
  }
  return unit;
}

export async function listCompanyIntakeLinks(env: Env, tree: Tree, email: string): Promise<CompanyIntakeLinksResponse> {
  const access = await hrAccess(env, tree, email);
  const companies = [...tree.byId.values()]
    .filter((u) => isLegalCompany(tree, u) && keeps(access, u.id))
    .sort((a, b) => Number(b.kind === "holding" || b.parentId === null) - Number(a.kind === "holding" || a.parentId === null) || a.sort - b.sort || a.name.localeCompare(b.name));

  if (!companies.length) return { companies: [], canManage: false };

  const ids = companies.map((u) => u.id);
  const placeholders = ids.map(() => "?").join(", ");
  const [linkRows, counts] = await Promise.all([
    env.DB.prepare(`SELECT * FROM staff_company_intake_links WHERE entity_id IN (${placeholders})`).bind(...ids).all<CompanyLinkRow>(),
    companySubmissionCounts(env, ids),
  ]);
  const byEntity = new Map(linkRows.results.map((r) => [r.entity_id, r]));

  return {
    companies: companies.map((u) => companyLinkOut(env, u, byEntity.get(u.id), counts.get(u.id))),
    canManage: true,
  };
}

export async function ensureOrRotateCompanyIntakeLink(
  env: Env,
  tree: Tree,
  actor: string,
  entityId: string,
  rotate = false,
): Promise<{ link: string; record: CompanyIntakeLink }> {
  const unit = requireLegalCompany(tree, entityId);
  const access = await hrAccess(env, tree, actor);
  if (!keeps(access, entityId)) {
    throw new InvoiceError(`Managing onboarding links for ${unit.name} needs the HR officer or HR admin role there`, 403);
  }

  let row = await env.DB.prepare("SELECT * FROM staff_company_intake_links WHERE entity_id = ?").bind(entityId).first<CompanyLinkRow>();
  const now = nowIso();
  let rawToken: string | undefined;

  if (!row) {
    rawToken = randomToken();
    const tokenHash = await sha256Hex(new TextEncoder().encode(rawToken));
    const id = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO staff_company_intake_links (id, entity_id, token, token_hash, active, default_category, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, 'probation', ?, ?, ?)`,
    )
      .bind(id, entityId, tokenHash, tokenHash, actor, now, now)
      .run();
    row = await env.DB.prepare("SELECT * FROM staff_company_intake_links WHERE entity_id = ?").bind(entityId).first<CompanyLinkRow>();
  } else if (rotate) {
    rawToken = randomToken();
    const tokenHash = await sha256Hex(new TextEncoder().encode(rawToken));
    await env.DB.prepare("UPDATE staff_company_intake_links SET token = ?, token_hash = ?, updated_at = ? WHERE entity_id = ?")
      .bind(tokenHash, tokenHash, now, entityId)
      .run();
    row = await env.DB.prepare("SELECT * FROM staff_company_intake_links WHERE entity_id = ?").bind(entityId).first<CompanyLinkRow>();
  }

  const counts = await companySubmissionCounts(env, [entityId]);
  const record = companyLinkOut(env, unit, row!, counts.get(entityId), rawToken);
  return { link: record.link ?? "", record };
}

export async function toggleCompanyIntakeLink(
  env: Env,
  tree: Tree,
  actor: string,
  entityId: string,
  active: boolean,
): Promise<CompanyIntakeLink> {
  const unit = requireLegalCompany(tree, entityId);
  const access = await hrAccess(env, tree, actor);
  if (!keeps(access, entityId)) {
    throw new InvoiceError(`Managing onboarding links for ${unit.name} needs the HR officer or HR admin role there`, 403);
  }

  const existing = await env.DB.prepare("SELECT * FROM staff_company_intake_links WHERE entity_id = ?").bind(entityId).first<CompanyLinkRow>();
  if (!existing) throw new InvoiceError("Create an onboarding link for this company first", 404);

  const now = nowIso();
  await env.DB.prepare("UPDATE staff_company_intake_links SET active = ?, updated_at = ? WHERE entity_id = ?")
    .bind(active ? 1 : 0, now, entityId)
    .run();

  const updated = await env.DB.prepare("SELECT * FROM staff_company_intake_links WHERE entity_id = ?").bind(entityId).first<CompanyLinkRow>();
  const counts = await companySubmissionCounts(env, [entityId]);
  return companyLinkOut(env, unit, updated!, counts.get(entityId));
}

async function companyLinkByToken(env: Env, token: string): Promise<CompanyLinkRow> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new InvoiceError("This company onboarding link is not valid", 404);
  const hash = await sha256Hex(new TextEncoder().encode(token));
  const row = await env.DB.prepare("SELECT * FROM staff_company_intake_links WHERE token_hash = ?").bind(hash).first<CompanyLinkRow>();
  if (!row) throw new InvoiceError("This company onboarding link is not valid", 404);
  if (!row.active) throw new InvoiceError("This company onboarding link is currently paused. Ask HR for an active link.", 410);
  return row;
}

export async function publicCompanyIntakeView(env: Env, tree: Tree, token: string): Promise<PublicCompanyIntakeView> {
  const row = await companyLinkByToken(env, token);
  const unit = tree.byId.get(row.entity_id);
  if (!unit || !isLegalCompany(tree, unit)) throw new InvoiceError("This company onboarding link is not valid", 404);
  const logo = await resolveAsset(env, tree, unit.id, "logo");
  return {
    entityId: unit.id,
    companyName: unit.name,
    legalName: unit.legalName || unit.name,
    logoUrl: logo ? `/api/intake/company/${encodeURIComponent(token)}/logo` : null,
    active: true,
    units: await intakeUnits(env, tree, unit.id),
  };
}

export async function publicCompanyIntakeLogo(env: Env, tree: Tree, token: string): Promise<Response> {
  const row = await companyLinkByToken(env, token);
  const logo = await resolveAsset(env, tree, row.entity_id, "logo");
  if (!logo) return json({ error: "No logo" }, 404);
  const bytes = Uint8Array.from(atob(logo.data), (c) => c.charCodeAt(0));
  return new Response(bytes, {
    headers: {
      "Content-Type": logo.content_type,
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function submitPublicCompanyIntake(
  env: Env,
  tree: Tree,
  token: string,
  input: SubmitCompanyIntake,
): Promise<PublicCompanyIntakeView> {
  const linkRow = await companyLinkByToken(env, token);
  const unit = tree.byId.get(linkRow.entity_id);
  if (!unit || !isLegalCompany(tree, unit)) throw new InvoiceError("This company onboarding link is not valid", 404);
  await checkUnitChoice(env, tree, unit.id, input.orgUnitId);

  const email = input.email.trim();
  const norm = normaliseEmail(email);

  const duplicate = await env.DB.prepare(
    `SELECT id FROM staff_intake_invites
      WHERE entity_id = ? AND email_norm = ? AND status IN ('pending', 'submitted')
      LIMIT 1`,
  )
    .bind(linkRow.entity_id, norm)
    .first<{ id: string }>();
  if (duplicate) {
    throw new InvoiceError("An onboarding submission for this email is already pending HR review for this company", 409);
  }

  const id = crypto.randomUUID();
  const now = nowIso();
  const joinedOn = isoToday();
  const uniqueTokenHash = await sha256Hex(new TextEncoder().encode(`company-intake:${linkRow.id}:${id}`));

  await env.DB.prepare(
    `INSERT INTO staff_intake_invites (
       id, token_hash, entity_id, email, email_norm, first_name, last_name, job_title,
       category, joined_on, status, expires_at, submitted_at, payload, created_by, created_at, company_link_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?, ?, 'self-service', ?, ?)`,
  )
    .bind(
      id,
      uniqueTokenHash,
      linkRow.entity_id,
      email,
      norm,
      input.firstName,
      input.lastName,
      input.jobTitle || "",
      linkRow.default_category || "probation",
      joinedOn,
      now,
      now,
      JSON.stringify(input),
      now,
      linkRow.id,
    )
    .run();

  const recipients = await keepersFor(env, tree, unit.id);
  if (recipients.length) {
    await notify(env, recipients, {
      unitId: unit.id,
      kind: "hr",
      recordId: id,
      title: `New staff onboarding submission for ${unit.name}`,
      body: `${input.firstName} ${input.lastName} (${email}) submitted their onboarding details for HR review.`,
      link: "next/hr/people",
    });
  }

  const logo = await resolveAsset(env, tree, unit.id, "logo");
  return {
    entityId: unit.id,
    companyName: unit.name,
    legalName: unit.legalName || unit.name,
    logoUrl: logo ? `/api/intake/company/${encodeURIComponent(token)}/logo` : null,
    active: true,
    done: "Thank you. Your details have been submitted to HR for review.",
  };
}

// Virtual Staff ID Cards: issue, update, reissue, revoke, and token-gated public verification.
// Public verification strictly exposes badge identity fields only — zero vault or private PII.
import {
  RevokeIdCardBody,
  UpsertIdCardBody,
  type BloodGroup,
  type IdCard,
  type IdCardListResponse,
  type IdCardRecord,
  type MyIdCardResponse,
  type PublicIdVerifyResponse,
} from "@finance-desk/contracts";
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import { asc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { Hono } from "hono";
import { logActivity } from "../activity";
import { departments, employees, employment, orgUnits } from "../db/hr";
import type { Env } from "../env";
import type { AppEnv } from "../hono";
import { valid } from "../hono";
import { json, nowIso } from "../http";
import { ctxWaitUntil, dispatchIntegrationEvent } from "../integrations";
import { photoOf } from "../people";
import { allow, limitsFrom } from "../ratelimit";
import { effectiveSettings, resolveAsset, Tree, type EffectiveSettings } from "../units";
import { currentOf, displayName, hrAccess, keeps } from "./people";

type EmployeeRow = typeof employees.$inferSelect;
type EmploymentRow = typeof employment.$inferSelect;

interface CardRow {
  id: string;
  employee_id: string;
  verify_token: string;
  blood_group: string | null;
  emergency_phone: string | null;
  status: "active" | "revoked";
  issued_at: string;
  issued_by: string;
  revoked_at: string | null;
  revoked_by: string | null;
  revoke_reason: string | null;
  updated_at: string;
}

const db = (env: Env) => drizzle(env.DB);
const TOKEN_RE = /^[A-Za-z0-9_-]{16,80}$/;
const DEFAULT_BRAND_LOGO_URL = "/brand/centra-mark.svg";

function generateVerifyToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function cardRowOut(r: CardRow): IdCardRecord {
  return {
    id: r.id,
    employeeId: r.employee_id,
    verifyToken: r.verify_token,
    verifyPath: `/next/verify/id/${encodeURIComponent(r.verify_token)}`,
    bloodGroup: (r.blood_group as BloodGroup | null) ?? null,
    emergencyPhone: r.emergency_phone ?? null,
    status: r.status,
    issuedAt: r.issued_at,
    issuedBy: r.issued_by,
    revokedAt: r.revoked_at,
    revokedBy: r.revoked_by,
    revokeReason: r.revoke_reason,
    updatedAt: r.updated_at,
  };
}

function employeePhotoKey(emp: Pick<EmployeeRow, "emailNorm" | "workEmail">): string | null {
  if (emp.emailNorm) return emp.emailNorm;
  if (emp.workEmail && emp.workEmail.trim()) return normaliseEmail(emp.workEmail);
  return null;
}

function imageResponse(row: { content_type: string; data: string } | null, cache = "public, max-age=300"): Response {
  if (!row) return json({ error: "No image" }, 404);
  const bytes = Uint8Array.from(atob(row.data), (c) => c.charCodeAt(0));
  return new Response(bytes, {
    headers: {
      "Content-Type": row.content_type,
      "Cache-Control": cache,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function photoExistsSet(env: Env, emailNorms: string[]): Promise<Set<string>> {
  const unique = [...new Set(emailNorms.filter(Boolean))];
  const out = new Set<string>();
  if (!unique.length) return out;
  // SQLite IN clause in chunks of 80 to stay well below parameter limits.
  for (let i = 0; i < unique.length; i += 80) {
    const chunk = unique.slice(i, i + 80);
    const placeholders = chunk.map(() => "?").join(", ");
    const { results } = await env.DB.prepare(`SELECT email_norm FROM user_photos WHERE email_norm IN (${placeholders})`)
      .bind(...chunk)
      .all<{ email_norm: string }>();
    for (const r of results) out.add(r.email_norm);
  }
  return out;
}

/** Department names by code, plus unit names under "unit:<id>" so a card can name the unit a person belongs to. */
async function nameMap(env: Env, deps: { code: string; name: string }[]): Promise<Map<string, string>> {
  const units = await db(env).select({ id: orgUnits.id, name: orgUnits.name }).from(orgUnits);
  const out = new Map<string, string>(deps.map((d) => [d.code, d.name]));
  for (const u of units) out.set(`unit:${u.id}`, u.name);
  return out;
}

async function buildIdCardDto(
  env: Env,
  tree: Tree,
  emp: EmployeeRow,
  cur: EmploymentRow,
  depMap: Map<string, string>,
  settingsCache: Map<string, EffectiveSettings>,
  logoCache: Map<string, boolean>,
  photoSet: Set<string>,
  cardRow: CardRow | null,
): Promise<IdCard> {
  const entityId = cur.entityId;
  let settings = settingsCache.get(entityId);
  if (!settings) {
    settings = await effectiveSettings(env, tree, entityId);
    settingsCache.set(entityId, settings);
  }
  let hasLogo = logoCache.get(entityId);
  if (hasLogo === undefined) {
    hasLogo = Boolean(await resolveAsset(env, tree, entityId, "logo"));
    logoCache.set(entityId, hasLogo);
  }

  const photoKey = employeePhotoKey(emp);
  const hasPhoto = Boolean(photoKey && photoSet.has(photoKey));
  const encodedToken = cardRow ? encodeURIComponent(cardRow.verify_token) : null;

  const logoUrl = hasLogo
    ? encodedToken
      ? `/api/public/verify-id/${encodedToken}/logo`
      : `/api/units/${encodeURIComponent(entityId)}/assets/logo`
    : DEFAULT_BRAND_LOGO_URL;

  const photoUrl = hasPhoto
    ? encodedToken
      ? `/api/public/verify-id/${encodedToken}/photo`
      : `/api/people/photo?email=${encodeURIComponent(photoKey!)}`
    : null;

  return {
    employeeId: emp.id,
    staffNumber: emp.id,
    fullName: displayName(emp),
    jobTitle: cur.jobTitle,
    unitName: cur.orgUnitId ? (depMap.get(`unit:${cur.orgUnitId}`) ?? null) : null,
    departmentName: cur.departmentCode ? (depMap.get(cur.departmentCode) ?? null) : null,
    entityId,
    entityName: settings.brandName || tree.byId.get(entityId)?.name || entityId,
    legalEntityName: settings.legalName || settings.brandName || entityId,
    companyAddress: settings.address || "",
    companyPhone: settings.phone || "",
    companyEmail: settings.email || "",
    logoUrl,
    photoUrl,
    employeeStatus: emp.status,
    card: cardRow ? cardRowOut(cardRow) : null,
  };
}

async function loadSingleEmployeeCard(env: Env, tree: Tree, emp: EmployeeRow, cardRow: CardRow | null): Promise<IdCard | null> {
  const jobs = await db(env).select().from(employment).where(eq(employment.employeeId, emp.id));
  const cur = currentOf(jobs);
  if (!cur || !tree.byId.has(cur.entityId)) return null;
  const deps = await db(env).select({ code: departments.code, name: departments.name }).from(departments);
  const depMap = await nameMap(env, deps);
  const photoKey = employeePhotoKey(emp);
  const photoSet = await photoExistsSet(env, photoKey ? [photoKey] : []);
  return buildIdCardDto(env, tree, emp, cur, depMap, new Map(), new Map(), photoSet, cardRow);
}

/** GET /api/hr/id-cards/me — the signed-in staff member's own Virtual ID Card (auto-issues if active & missing). */
export async function getMyIdCard(env: Env, tree: Tree, email: string): Promise<MyIdCardResponse> {
  const norm = normaliseEmail(email);
  let [emp] = await db(env).select().from(employees).where(eq(employees.emailNorm, norm)).limit(1);
  if (!emp) {
    const candidates = await db(env).select().from(employees);
    emp = candidates.find((c) => c.workEmail && normaliseEmail(c.workEmail) === norm) as EmployeeRow | undefined as EmployeeRow;
  }
  if (!emp) return { item: null };

  let cardRow = await env.DB.prepare("SELECT * FROM employee_id_cards WHERE employee_id = ? LIMIT 1")
    .bind(emp.id)
    .first<CardRow>();

  if (!cardRow && emp.status === "active") {
    const now = nowIso();
    const id = crypto.randomUUID();
    const verifyToken = generateVerifyToken();
    await env.DB.prepare(
      `INSERT INTO employee_id_cards (
         id, employee_id, verify_token, blood_group, emergency_phone, status, issued_at, issued_by, updated_at
       ) VALUES (?, ?, ?, NULL, NULL, 'active', ?, 'system', ?)`,
    )
      .bind(id, emp.id, verifyToken, now, now)
      .run();
    cardRow = await env.DB.prepare("SELECT * FROM employee_id_cards WHERE employee_id = ? LIMIT 1")
      .bind(emp.id)
      .first<CardRow>();
  }

  const item = await loadSingleEmployeeCard(env, tree, emp, cardRow ?? null);
  return { item };
}

/** GET /api/hr/id-cards — HR/Admin only, unit-scoped list of employees and their ID card records. */
export async function listIdCards(
  env: Env,
  tree: Tree,
  email: string,
  query: { q?: string; unit?: string; status?: string; cardStatus?: string },
): Promise<IdCardListResponse> {
  const access = await hrAccess(env, tree, email);
  const kept = [...access.keys()].filter((id) => keeps(access, id));
  if (!kept.length) return { items: [], canManage: false };

  const scope =
    query.unit && tree.byId.has(query.unit) && kept.includes(query.unit)
      ? new Set(tree.subtree(query.unit).map((u) => u.id).filter((id) => kept.includes(id)))
      : new Set(kept);

  const empStatus = query.status === "left" ? "left" : query.status === "all" ? null : "active";
  const people = await db(env)
    .select()
    .from(employees)
    .where(empStatus ? eq(employees.status, empStatus) : undefined)
    .orderBy(asc(employees.lastName), asc(employees.firstName));

  if (!people.length) return { items: [], canManage: true };

  const ids = people.map((p) => p.id);
  const [jobs, deps, cardRes] = await Promise.all([
    db(env).select().from(employment).where(inArray(employment.employeeId, ids)),
    db(env).select({ code: departments.code, name: departments.name }).from(departments),
    env.DB.prepare("SELECT * FROM employee_id_cards").all<CardRow>(),
  ]);

  const jobsByPerson = new Map<string, EmploymentRow[]>();
  for (const j of jobs) {
    const arr = jobsByPerson.get(j.employeeId);
    if (arr) arr.push(j);
    else jobsByPerson.set(j.employeeId, [j]);
  }
  const depMap = await nameMap(env, deps);
  const cardByPerson = new Map(cardRes.results.map((c) => [c.employee_id, c]));

  const scopedPairs: { emp: EmployeeRow; cur: EmploymentRow }[] = [];
  for (const p of people) {
    const cur = currentOf(jobsByPerson.get(p.id) ?? []);
    if (!cur || !scope.has(cur.entityId) || !tree.byId.has(cur.entityId)) continue;
    scopedPairs.push({ emp: p, cur });
  }

  const photoKeys = scopedPairs.map(({ emp }) => employeePhotoKey(emp)).filter((x): x is string => Boolean(x));
  const photoSet = await photoExistsSet(env, photoKeys);
  const settingsCache = new Map<string, EffectiveSettings>();
  const logoCache = new Map<string, boolean>();

  const q = (query.q || "").trim().toLowerCase();
  const cardFilter = query.cardStatus || "all";
  const items: IdCard[] = [];

  for (const { emp, cur } of scopedPairs) {
    const cardRow = cardByPerson.get(emp.id) ?? null;
    if (cardFilter === "active" && cardRow?.status !== "active") continue;
    if (cardFilter === "revoked" && cardRow?.status !== "revoked") continue;
    if (cardFilter === "unissued" && cardRow !== null) continue;

    const dto = await buildIdCardDto(env, tree, emp, cur, depMap, settingsCache, logoCache, photoSet, cardRow);
    if (
      q &&
      !`${dto.staffNumber} ${dto.fullName} ${emp.firstName} ${emp.lastName} ${dto.jobTitle} ${dto.departmentName ?? ""} ${dto.entityName}`
        .toLowerCase()
        .includes(q)
    ) {
      continue;
    }
    items.push(dto);
  }

  return { items, canManage: true };
}

/** PUT /api/hr/people/:id/id-card — HR/Admin only: create/update blood group & emergency phone, or reissue (rotates token). */
export async function upsertIdCard(
  env: Env,
  tree: Tree,
  actor: string,
  employeeId: string,
  input: { bloodGroup?: BloodGroup | null; emergencyPhone?: string | null; reissue?: boolean },
): Promise<IdCard> {
  const [emp] = await db(env).select().from(employees).where(eq(employees.id, employeeId)).limit(1);
  if (!emp) throw new InvoiceError("There is no employee with that staff ID", 404);

  const jobs = await db(env).select().from(employment).where(eq(employment.employeeId, employeeId));
  const cur = currentOf(jobs);
  if (!cur || !tree.byId.has(cur.entityId)) throw new InvoiceError("This employee has no active job record", 400);

  const access = await hrAccess(env, tree, actor);
  if (!keeps(access, cur.entityId)) {
    throw new InvoiceError(`Managing staff ID cards for ${tree.get(cur.entityId).name} needs the HR officer or HR admin role there`, 403);
  }

  const existing = await env.DB.prepare("SELECT * FROM employee_id_cards WHERE employee_id = ? LIMIT 1")
    .bind(employeeId)
    .first<CardRow>();

  const now = nowIso();
  let actionLabel = "Updated";

  if (!existing) {
    const id = crypto.randomUUID();
    const verifyToken = generateVerifyToken();
    await env.DB.prepare(
      `INSERT INTO employee_id_cards (
         id, employee_id, verify_token, blood_group, emergency_phone, status, issued_at, issued_by, updated_at
       ) VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
    )
      .bind(id, employeeId, verifyToken, input.bloodGroup ?? null, input.emergencyPhone ?? null, now, actor, now)
      .run();
    actionLabel = "Issued";
  } else {
    const nextBlood = input.bloodGroup !== undefined ? input.bloodGroup : existing.blood_group;
    const nextPhone = input.emergencyPhone !== undefined ? input.emergencyPhone : existing.emergency_phone;
    if (input.reissue) {
      const verifyToken = generateVerifyToken();
      await env.DB.prepare(
        `UPDATE employee_id_cards
            SET verify_token = ?,
                blood_group = ?,
                emergency_phone = ?,
                status = 'active',
                issued_at = ?,
                issued_by = ?,
                revoked_at = NULL,
                revoked_by = NULL,
                revoke_reason = NULL,
                updated_at = ?
          WHERE employee_id = ?`,
      )
        .bind(verifyToken, nextBlood, nextPhone, now, actor, now, employeeId)
        .run();
      actionLabel = "Reissued";
    } else {
      await env.DB.prepare(
        `UPDATE employee_id_cards
            SET blood_group = ?,
                emergency_phone = ?,
                updated_at = ?
          WHERE employee_id = ?`,
      )
        .bind(nextBlood, nextPhone, now, employeeId)
        .run();
    }
  }

  const updated = await env.DB.prepare("SELECT * FROM employee_id_cards WHERE employee_id = ? LIMIT 1")
    .bind(employeeId)
    .first<CardRow>();

  await logActivity(env, {
    unitId: cur.entityId,
    kind: "hr",
    recordId: employeeId,
    action: "id_card",
    summary: `${actionLabel} virtual ID card for ${displayName(emp)} (${employeeId})`,
    actor,
  });

  const dto = await loadSingleEmployeeCard(env, tree, emp, updated ?? null);
  if (!dto) throw new InvoiceError("Could not build ID card", 500);
  return dto;
}

/** POST /api/hr/people/:id/id-card/revoke — HR/Admin only: revoke a staff member's ID card. */
export async function revokeIdCard(
  env: Env,
  tree: Tree,
  actor: string,
  employeeId: string,
  reason: string,
): Promise<IdCard> {
  const [emp] = await db(env).select().from(employees).where(eq(employees.id, employeeId)).limit(1);
  if (!emp) throw new InvoiceError("There is no employee with that staff ID", 404);

  const jobs = await db(env).select().from(employment).where(eq(employment.employeeId, employeeId));
  const cur = currentOf(jobs);
  if (!cur || !tree.byId.has(cur.entityId)) throw new InvoiceError("This employee has no active job record", 400);

  const access = await hrAccess(env, tree, actor);
  if (!keeps(access, cur.entityId)) {
    throw new InvoiceError(`Revoking staff ID cards for ${tree.get(cur.entityId).name} needs the HR officer or HR admin role there`, 403);
  }

  const existing = await env.DB.prepare("SELECT * FROM employee_id_cards WHERE employee_id = ? LIMIT 1")
    .bind(employeeId)
    .first<CardRow>();
  if (!existing) throw new InvoiceError("This staff member does not have an issued ID card yet", 404);

  const now = nowIso();
  const cleanReason = reason.trim() || null;
  await env.DB.prepare(
    `UPDATE employee_id_cards
        SET status = 'revoked',
            revoked_at = ?,
            revoked_by = ?,
            revoke_reason = ?,
            updated_at = ?
      WHERE employee_id = ?`,
  )
    .bind(now, actor, cleanReason, now, employeeId)
    .run();

  const updated = await env.DB.prepare("SELECT * FROM employee_id_cards WHERE employee_id = ? LIMIT 1")
    .bind(employeeId)
    .first<CardRow>();

  await logActivity(env, {
    unitId: cur.entityId,
    kind: "hr",
    recordId: employeeId,
    action: "id_card_revoke",
    summary: `Revoked virtual ID card for ${displayName(emp)} (${employeeId})${cleanReason ? `: ${cleanReason}` : ""}`,
    actor,
  });

  const dto = await loadSingleEmployeeCard(env, tree, emp, updated ?? null);
  if (!dto) throw new InvoiceError("Could not build ID card", 500);
  return dto;
}

/** GET /api/public/verify-id/:token — strictly public badge verification; zero private/vault fields. */
export async function publicVerifyIdCard(env: Env, tree: Tree, token: string): Promise<PublicIdVerifyResponse> {
  const notFound: PublicIdVerifyResponse = {
    valid: false,
    status: "not_found",
    fullName: null,
    jobTitle: null,
    staffNumber: null,
    department: null,
    companyName: null,
    legalEntityName: null,
    logoUrl: null,
    photoUrl: null,
    revokedAt: null,
  };
  if (!TOKEN_RE.test(token)) return notFound;

  const card = await env.DB.prepare("SELECT * FROM employee_id_cards WHERE verify_token = ? LIMIT 1")
    .bind(token)
    .first<CardRow>();
  if (!card) return notFound;

  const [emp] = await db(env).select().from(employees).where(eq(employees.id, card.employee_id)).limit(1);
  if (!emp) return notFound;

  const jobs = await db(env).select().from(employment).where(eq(employment.employeeId, emp.id));
  const cur = currentOf(jobs);
  if (!cur) return notFound;

  let departmentName: string | null = null;
  if (cur.departmentCode) {
    const [dep] = await db(env).select({ name: departments.name }).from(departments).where(eq(departments.code, cur.departmentCode)).limit(1);
    departmentName = dep?.name ?? null;
  }

  const unit = tree.byId.get(cur.entityId);
  const legal = unit ? tree.legalUnit(cur.entityId) : null;
  const companyName = unit?.name ?? cur.entityId;
  const legalEntityName = legal?.legalName || companyName;

  const [logo, photo] = await Promise.all([
    unit ? resolveAsset(env, tree, cur.entityId, "logo") : Promise.resolve(null),
    (() => {
      const photoKey = employeePhotoKey(emp);
      return photoKey ? photoOf(env, photoKey) : Promise.resolve(null);
    })(),
  ]);

  const encoded = encodeURIComponent(token);
  const isActive = card.status === "active" && emp.status === "active";

  return {
    valid: isActive,
    status: isActive ? "active" : "revoked",
    fullName: displayName(emp),
    jobTitle: cur.jobTitle,
    staffNumber: emp.id,
    department: departmentName,
    companyName,
    legalEntityName,
    logoUrl: logo ? `/api/public/verify-id/${encoded}/logo` : DEFAULT_BRAND_LOGO_URL,
    photoUrl: photo ? `/api/public/verify-id/${encoded}/photo` : null,
    revokedAt: card.revoked_at ?? (emp.status === "left" ? emp.leftOn : null),
  };
}

export async function publicVerifyIdCardPhoto(env: Env, token: string): Promise<Response> {
  if (!TOKEN_RE.test(token)) return json({ error: "Not found" }, 404);
  const card = await env.DB.prepare("SELECT employee_id FROM employee_id_cards WHERE verify_token = ? LIMIT 1")
    .bind(token)
    .first<{ employee_id: string }>();
  if (!card) return json({ error: "Not found" }, 404);
  const [emp] = await db(env)
    .select({ emailNorm: employees.emailNorm, workEmail: employees.workEmail })
    .from(employees)
    .where(eq(employees.id, card.employee_id))
    .limit(1);
  if (!emp) return json({ error: "Not found" }, 404);
  const photoKey = employeePhotoKey(emp);
  if (!photoKey) return json({ error: "No image" }, 404);
  return imageResponse(await photoOf(env, photoKey));
}

export async function publicVerifyIdCardLogo(env: Env, tree: Tree, token: string): Promise<Response> {
  if (!TOKEN_RE.test(token)) return json({ error: "Not found" }, 404);
  const card = await env.DB.prepare("SELECT employee_id FROM employee_id_cards WHERE verify_token = ? LIMIT 1")
    .bind(token)
    .first<{ employee_id: string }>();
  if (!card) return json({ error: "Not found" }, 404);
  const jobs = await db(env).select().from(employment).where(eq(employment.employeeId, card.employee_id));
  const cur = currentOf(jobs);
  if (!cur || !tree.byId.has(cur.entityId)) return json({ error: "No image" }, 404);
  return imageResponse(await resolveAsset(env, tree, cur.entityId, "logo"));
}

/**
 * Public (unauthenticated) ID verification routes.
 * Mount in apps/server/src/app.ts BEFORE `app.use("/api/*", ...)` so session auth is bypassed.
 */
export function registerPublicIdCardRoutes(app: Hono<AppEnv>) {
  app.use("/api/public/verify-id/*", async (c, next) => {
    const ip = c.req.header("CF-Connecting-IP") || "local";
    if (!allow(`verify-id:${ip}`, limitsFrom(c.env).publicPerIp, 60_000)) {
      return json({ error: "Too many requests. Wait a minute and try again." }, 429);
    }
    await next();
  });
  app.get("/api/public/verify-id/:token", async (c) =>
    json(await publicVerifyIdCard(c.env, await Tree.load(c.env), c.req.param("token"))),
  );
  app.get("/api/public/verify-id/:token/photo", async (c) =>
    publicVerifyIdCardPhoto(c.env, c.req.param("token")),
  );
  app.get("/api/public/verify-id/:token/logo", async (c) =>
    publicVerifyIdCardLogo(c.env, await Tree.load(c.env), c.req.param("token")),
  );
  app.all("/api/public/verify-id/*", () => json({ error: "Not found" }, 404));
  app.get("/verify/id/:token", (c) =>
    Response.redirect(new URL(`/next/verify/id/${encodeURIComponent(c.req.param("token"))}`, c.req.url).toString(), 302),
  );
}

/**
 * Authenticated HR Virtual ID Card routes.
 * Mount in apps/server/src/app.ts AFTER `app.use("/api/*", ...)` (e.g. right after `app.route("/api/hr", hr)`).
 */
export function registerHrIdCardRoutes(app: Hono<AppEnv>) {
  app.get("/api/hr/id-cards/me", async (c) => {
    const { env, tree, email } = c.get("ctx");
    return json(await getMyIdCard(env, tree, email));
  });

  app.get("/api/hr/id-cards", async (c) => {
    const { env, tree, email } = c.get("ctx");
    return json(
      await listIdCards(env, tree, email, {
        q: c.req.query("q") || undefined,
        unit: c.req.query("unit") || c.req.header("X-Unit") || undefined,
        status: c.req.query("status") || undefined,
        cardStatus: c.req.query("cardStatus") || undefined,
      }),
    );
  });

  app.put("/api/hr/people/:id/id-card", async (c) => {
    const { env, tree, email, request } = c.get("ctx");
    const body = await valid(request, UpsertIdCardBody);
    const card = await upsertIdCard(env, tree, email, c.req.param("id"), body);
    const companyName = tree.byId.get(card.entityId)?.name ?? card.entityName ?? card.entityId;
    await dispatchIntegrationEvent(
      env,
      {
        entityId: card.entityId,
        event: "hr.id_card_issued",
        title: `Virtual ID card issued for ${card.fullName}`,
        description: `An official Centra virtual staff ID card was ${body.reissue ? "reissued" : "issued"} for **${card.fullName}** (${card.employeeId}).`,
        fields: [
          { name: "Staff ID", value: card.employeeId, inline: true },
          { name: "Job Title", value: card.jobTitle || "–", inline: true },
          { name: "Company", value: companyName, inline: true },
          { name: "Issued by", value: email, inline: true },
        ],
        url: "/next/hr/id-cards",
      },
      ctxWaitUntil(c),
    );
    return json(card);
  });

  app.post("/api/hr/people/:id/id-card/revoke", async (c) => {
    const { env, tree, email, request } = c.get("ctx");
    const body = await valid(request, RevokeIdCardBody);
    return json(await revokeIdCard(env, tree, email, c.req.param("id"), body.reason));
  });
}

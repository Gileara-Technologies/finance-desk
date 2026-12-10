// Supplier self-service quotation portal (docs/PROCUREMENT-0.18-PLAN.md, Part 3 Step 4):
//
// Procurement generates a tokenised portal link per invited supplier on a draft or open sourcing
// event. The supplier opens `/next/portal/<token>` without signing in, views only their own
// invitation and event scope (never other bidders' names or prices), and submits their quote
// directly into `proc_bids`.
import {
  CreatePortalInviteInput,
  PROC_METHOD_LABEL,
  PublicPortalSubmitInput,
  type PortalInvite,
  type PortalInviteList,
  type PortalInviteStatus,
  type PublicPortalView,
} from "@finance-desk/contracts";
import { InvoiceError, isoToday } from "@finance-desk/core";
import { and, desc, eq, or } from "drizzle-orm";
import { Hono } from "hono";
import { logActivity } from "../activity";
import { sha256Hex } from "../attachments";
import { procBids, procEvents, procPortalInvites } from "../db/procurement";
import type { Env } from "../env";
import { valid, type AppEnv } from "../hono";
import { json, nowIso } from "../http";
import { appUrl, layout, sendMail } from "../mail";
import { notify } from "../notify";
import { getSupplier } from "../payables";
import { Tree } from "../units";
import { cedis, db, needTeam, pesewas, procAccess, teamFor } from "./common";
import { vettingMap } from "./suppliers";

type InviteRow = typeof procPortalInvites.$inferSelect;
type EventRow = typeof procEvents.$inferSelect;

const DEFAULT_EXPIRY_DAYS = 14;
const TOKEN_RE = /^[A-Za-z0-9_-]{16,80}$/;

function generateToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function portalUrlFor(env: Env, token: string): string {
  return `${appUrl(env)}/next/portal/${token}`;
}

function parseInvited(raw: string | null): string[] {
  try {
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

function effectiveStatus(invite: InviteRow, event: EventRow | null): PortalInviteStatus {
  if (invite.status === "revoked") return "revoked";
  if (invite.status === "submitted") return "submitted";
  if (invite.status === "expired") return "expired";
  if (invite.expiresAt < nowIso()) return "expired";
  if (event && event.closesOn && isoToday() > event.closesOn) return "expired";
  if (event && !["draft", "open"].includes(event.status)) return "expired";
  return "pending";
}

function companyDisplayName(tree: Tree, entityId: string): string {
  const unit = tree.byId.get(entityId);
  if (!unit) return entityId;
  const legal = tree.legalUnit(entityId);
  return legal.legalName || legal.name || unit.name;
}

async function eventRowOf(env: Env, id: string): Promise<EventRow> {
  const [row] = await db(env).select().from(procEvents).where(eq(procEvents.id, id)).limit(1);
  if (!row) throw new InvoiceError("No such sourcing event", 404);
  return row;
}

async function hashPortalToken(raw: string): Promise<string> {
  return sha256Hex(new TextEncoder().encode(raw));
}

async function inviteByToken(env: Env, token: string): Promise<InviteRow> {
  if (!TOKEN_RE.test(token)) throw new InvoiceError("This supplier portal link is not valid", 404);
  const tokenHash = await hashPortalToken(token);
  const [row] = await db(env)
    .select()
    .from(procPortalInvites)
    .where(or(eq(procPortalInvites.token, tokenHash), eq(procPortalInvites.token, token)))
    .limit(1);
  if (!row) throw new InvoiceError("This supplier portal link is not valid", 404);
  return row;
}

function inviteOut(
  env: Env,
  row: InviteRow,
  event: EventRow | null,
  supplier: { name: string; email: string } | null,
  rawToken?: string,
): PortalInvite {
  return {
    id: row.id,
    entityId: row.entityId,
    eventId: row.eventId,
    supplierId: row.supplierId,
    supplierName: supplier?.name ?? "(not in the register)",
    supplierEmail: supplier?.email ?? "",
    token: rawToken ?? "",
    portalUrl: rawToken ? portalUrlFor(env, rawToken) : "",
    status: effectiveStatus(row, event),
    expiresAt: row.expiresAt,
    submittedAt: row.submittedAt,
    bidId: row.bidId,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  };
}

export async function listPortalInvites(env: Env, tree: Tree, email: string, eventId: string): Promise<PortalInviteList> {
  const event = await eventRowOf(env, eventId);
  const access = await procAccess(env, tree, email);
  needTeam(access, event.entityId, "Viewing supplier portal invitations");

  const rows = await db(env)
    .select()
    .from(procPortalInvites)
    .where(eq(procPortalInvites.eventId, event.id))
    .orderBy(desc(procPortalInvites.createdAt));

  const legalId = tree.legalUnit(event.entityId).id;
  const suppliers = new Map<string, { name: string; email: string } | null>();
  for (const r of rows) {
    if (!suppliers.has(r.supplierId)) {
      const s = await getSupplier(env, tree, legalId, r.supplierId);
      suppliers.set(r.supplierId, s ? { name: s.name, email: s.email } : null);
    }
  }

  return {
    eventId: event.id,
    invites: rows.map((r) => inviteOut(env, r, event, suppliers.get(r.supplierId) ?? null)),
  };
}

export async function createPortalInvite(
  env: Env,
  tree: Tree,
  email: string,
  eventId: string,
  input: CreatePortalInviteInput,
): Promise<PortalInvite> {
  const event = await eventRowOf(env, eventId);
  const access = await procAccess(env, tree, email);
  needTeam(access, event.entityId, "Creating supplier portal invitations");

  if (!["draft", "open"].includes(event.status)) {
    throw new InvoiceError("Portal invitations can only be created while the sourcing event is draft or open", 409);
  }
  if (event.closesOn && isoToday() > event.closesOn) {
    throw new InvoiceError(`Bids closed on ${event.closesOn}; new portal invitations cannot be created`, 409);
  }

  const legalId = tree.legalUnit(event.entityId).id;
  const supplier = await getSupplier(env, tree, legalId, input.supplierId);
  if (!supplier) throw new InvoiceError("Choose a supplier from this company's register", 404);

  const vets = await vettingMap(env, [input.supplierId]);
  const vet = vets.get(input.supplierId);
  if (vet && (vet.status === "suspended" || vet.status === "debarred")) {
    throw new InvoiceError(`${supplier.name} is ${vet.status} and cannot be invited`, 409);
  }

  const invited = parseInvited(event.invited);
  if (event.method !== "rft" && !invited.includes(input.supplierId)) {
    throw new InvoiceError("Invite this supplier to the sourcing event before creating a portal link", 409);
  }

  const existingRows = await db(env)
    .select()
    .from(procPortalInvites)
    .where(and(eq(procPortalInvites.eventId, event.id), eq(procPortalInvites.supplierId, input.supplierId)))
    .orderBy(desc(procPortalInvites.createdAt));

  if (existingRows.some((r) => r.status === "submitted")) {
    throw new InvoiceError(`${supplier.name} has already submitted a quote through the portal`, 409);
  }

  const days = input.expiresInDays ?? DEFAULT_EXPIRY_DAYS;
  const expiresAt = event.closesOn
    ? `${event.closesOn}T23:59:59.000Z`
    : new Date(Date.now() + days * 86_400_000).toISOString();

  const rawToken = generateToken();
  const tokenHash = await hashPortalToken(rawToken);
  const now = nowIso();

  let row: InviteRow;
  if (existingRows.length > 0) {
    // Upsert/replace the latest non-submitted invitation (e.g. revoked, expired, or regenerated pending).
    const target = existingRows[0];
    await db(env)
      .update(procPortalInvites)
      .set({
        token: tokenHash,
        status: "pending",
        expiresAt,
        submittedAt: null,
        bidId: null,
        createdBy: email,
        createdAt: now,
      })
      .where(eq(procPortalInvites.id, target.id));
    row = {
      ...target,
      token: tokenHash,
      status: "pending",
      expiresAt,
      submittedAt: null,
      bidId: null,
      createdBy: email,
      createdAt: now,
    };
  } else {
    const id = crypto.randomUUID();
    row = {
      id,
      entityId: event.entityId,
      eventId: event.id,
      supplierId: input.supplierId,
      token: tokenHash,
      status: "pending",
      expiresAt,
      submittedAt: null,
      bidId: null,
      createdBy: email,
      createdAt: now,
    };
    await db(env).insert(procPortalInvites).values(row);
  }

  const portalUrl = portalUrlFor(env, rawToken);
  if (input.sendEmail !== false && supplier.email) {
    const company = companyDisplayName(tree, event.entityId);
    const app = appUrl(env);
    const closingNote = event.closesOn ? ` Closing date: ${event.closesOn}.` : "";
    const html = layout({
      preheader: `${company} invited you to submit a quote for ${event.number}.`,
      heading: `Invitation to quote: ${event.number}`,
      body:
        `<tr><td style="padding:0 0 14px">Hello ${escapeHtml(supplier.name)},</td></tr>` +
        `<tr><td style="padding:0 0 14px">${escapeHtml(company)} has invited you to submit a quotation for <strong>${escapeHtml(event.title)}</strong> (${escapeHtml(PROC_METHOD_LABEL[event.method])}).${escapeHtml(closingNote)}</td></tr>`,
      cta: { label: "View invitation & submit quote", href: portalUrl },
      footnote: "This link is unique to your organisation and expires automatically.",
      app,
      module: "procurement",
    });
    await sendMail(
      env,
      supplier.email,
      {
        subject: `Invitation to quote (${event.number}): ${event.title}`.slice(0, 120),
        text: `Hello ${supplier.name},\n\n${company} has invited you to submit a quotation for ${event.title} (${event.number}).${closingNote}\n\nOpen your supplier portal link:\n${portalUrl}\n`,
        html,
      },
      "procurement",
    );
  }

  await logActivity(env, {
    unitId: event.entityId,
    kind: "purchase",
    recordId: event.id,
    action: "portal_invite",
    summary: `Issued supplier portal link for ${supplier.name} on ${event.number}`,
    actor: email,
  });

  return inviteOut(env, row, event, { name: supplier.name, email: supplier.email }, rawToken);
}

export async function revokePortalInvite(env: Env, tree: Tree, email: string, inviteId: string): Promise<PortalInvite> {
  const [invite] = await db(env).select().from(procPortalInvites).where(eq(procPortalInvites.id, inviteId)).limit(1);
  if (!invite) throw new InvoiceError("No such portal invitation", 404);

  const access = await procAccess(env, tree, email);
  needTeam(access, invite.entityId, "Revoking supplier portal invitations");

  if (invite.status === "submitted") {
    throw new InvoiceError("Cannot revoke an invitation after a quote has been submitted", 409);
  }

  await db(env).update(procPortalInvites).set({ status: "revoked" }).where(eq(procPortalInvites.id, invite.id));
  const [event] = await db(env).select().from(procEvents).where(eq(procEvents.id, invite.eventId)).limit(1);
  const legalId = tree.legalUnit(invite.entityId).id;
  const supplier = await getSupplier(env, tree, legalId, invite.supplierId);

  await logActivity(env, {
    unitId: invite.entityId,
    kind: "purchase",
    recordId: invite.eventId,
    action: "portal_revoke",
    summary: `Revoked supplier portal link for ${supplier?.name ?? invite.supplierId} on ${event?.number ?? invite.eventId}`,
    actor: email,
  });

  return inviteOut(env, { ...invite, status: "revoked" }, event ?? null, supplier ? { name: supplier.name, email: supplier.email } : null);
}

async function buildPublicView(env: Env, tree: Tree, invite: InviteRow, event: EventRow): Promise<PublicPortalView> {
  const legalId = tree.legalUnit(event.entityId).id;
  const supplier = await getSupplier(env, tree, legalId, invite.supplierId);
  const status = effectiveStatus(invite, event);

  let submittedQuote: PublicPortalView["submittedQuote"] = null;
  if (status === "submitted") {
    const [ownBid] = invite.bidId
      ? await db(env).select().from(procBids).where(and(eq(procBids.id, invite.bidId), eq(procBids.supplierId, invite.supplierId))).limit(1)
      : await db(env).select().from(procBids).where(and(eq(procBids.eventId, event.id), eq(procBids.supplierId, invite.supplierId))).limit(1);
    if (ownBid) {
      submittedQuote = {
        amount: cedis(ownBid.amountPesewas),
        reference: ownBid.reference,
        notes: ownBid.notes,
        receivedOn: ownBid.receivedOn,
      };
    }
  }

  return {
    status,
    expired: status === "expired",
    submitted: status === "submitted",
    revoked: status === "revoked",
    companyName: companyDisplayName(tree, event.entityId),
    supplierName: supplier?.name ?? "Invited Supplier",
    eventNumber: event.number,
    method: event.method,
    methodLabel: PROC_METHOD_LABEL[event.method],
    category: event.category,
    title: event.title,
    scope: event.scope,
    closesOn: event.closesOn,
    expiresAt: invite.expiresAt,
    submittedAt: invite.submittedAt,
    submittedQuote,
  };
}

export async function getPublicPortalView(env: Env, tree: Tree, token: string): Promise<PublicPortalView> {
  const invite = await inviteByToken(env, token);
  const event = await eventRowOf(env, invite.eventId);
  return buildPublicView(env, tree, invite, event);
}

export async function submitPublicPortalQuote(
  env: Env,
  tree: Tree,
  token: string,
  input: PublicPortalSubmitInput,
): Promise<PublicPortalView> {
  const invite = await inviteByToken(env, token);
  const event = await eventRowOf(env, invite.eventId);

  if (invite.status === "revoked") {
    throw new InvoiceError("This supplier portal link has been revoked", 410);
  }
  if (invite.status === "submitted") {
    throw new InvoiceError("A quote has already been submitted using this link", 409);
  }
  if (invite.status === "expired" || invite.expiresAt < nowIso()) {
    throw new InvoiceError("This supplier portal link has expired", 410);
  }
  if (event.status === "draft") {
    throw new InvoiceError("This sourcing event is not open for quotes yet", 409);
  }
  if (event.status !== "open") {
    throw new InvoiceError("This sourcing event is no longer accepting quotes", 409);
  }
  if (event.closesOn && isoToday() > event.closesOn) {
    throw new InvoiceError(`Quotes closed on ${event.closesOn}; late submissions are not accepted`, 409);
  }

  const legalId = tree.legalUnit(event.entityId).id;
  const supplier = await getSupplier(env, tree, legalId, invite.supplierId);
  const vets = await vettingMap(env, [invite.supplierId]);
  const vet = vets.get(invite.supplierId);
  if (vet && (vet.status === "suspended" || vet.status === "debarred")) {
    throw new InvoiceError("This supplier account is not eligible to submit a quote", 403);
  }

  const amountPesewas = pesewas(input.amount, "The quote amount");
  const now = nowIso();
  const receivedOn = isoToday();
  const contactParts = [input.contactName?.trim(), input.contactEmail?.trim()].filter(Boolean);
  const contactLine = contactParts.length ? `Portal contact: ${contactParts.join(" · ")}` : "";
  const fullNotes = [input.notes?.trim() ?? "", contactLine].filter(Boolean).join("\n").slice(0, 1000);
  const reference = (input.reference ?? "").trim();
  const recordedBy = input.contactEmail?.trim() || supplier?.email || "supplier-portal";

  const [existingBid] = await db(env)
    .select()
    .from(procBids)
    .where(and(eq(procBids.eventId, event.id), eq(procBids.supplierId, invite.supplierId)))
    .limit(1);

  let bidId: string;
  if (existingBid) {
    bidId = existingBid.id;
    await db(env)
      .update(procBids)
      .set({
        amountPesewas,
        receivedOn,
        reference,
        notes: fullNotes,
        responsive: 1,
        recordedBy,
        recordedAt: now,
      })
      .where(eq(procBids.id, existingBid.id));
  } else {
    bidId = crypto.randomUUID();
    await db(env).insert(procBids).values({
      id: bidId,
      eventId: event.id,
      supplierId: invite.supplierId,
      amountPesewas,
      receivedOn,
      reference,
      notes: fullNotes,
      responsive: 1,
      scores: "{}",
      recordedBy,
      recordedAt: now,
    });
  }

  await db(env)
    .update(procPortalInvites)
    .set({ status: "submitted", submittedAt: now, bidId })
    .where(eq(procPortalInvites.id, invite.id));

  await db(env).update(procEvents).set({ updatedAt: now }).where(eq(procEvents.id, event.id));

  await logActivity(env, {
    unitId: event.entityId,
    kind: "purchase",
    recordId: event.id,
    action: "portal_submit",
    summary: `Quote submitted via Supplier Portal by ${supplier?.name ?? invite.supplierId} for ${event.number}`,
    actor: recordedBy,
  });

  const recipients = await teamFor(env, tree, event.entityId);
  if (recipients.length) {
    await notify(
      env,
      recipients,
      {
        unitId: event.entityId,
        kind: "procurement",
        recordId: event.id,
        title: `New portal quote on ${event.number}`,
        body: `${supplier?.name ?? "An invited supplier"} submitted a quote for ${event.title}.`,
        link: `next/procurement/sourcing/${event.id}`,
      },
      recordedBy,
    );
  }

  return buildPublicView(env, tree, { ...invite, status: "submitted", submittedAt: now, bidId }, event);
}

// ---- Hono sub-routers ----

/** Admin routes mounted under `/api/procurement` in `apps/server/src/procurement/routes.ts`. */
export const portalAdminRoutes = new Hono<AppEnv>();

portalAdminRoutes.get("/events/:id/portal-invites", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await listPortalInvites(env, tree, email, c.req.param("id")));
});

portalAdminRoutes.post("/events/:id/portal-invites", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const input = await valid(request, CreatePortalInviteInput);
  return json(await createPortalInvite(env, tree, email, c.req.param("id"), input), 201);
});

portalAdminRoutes.post("/portal-invites/:id/revoke", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await revokePortalInvite(env, tree, email, c.req.param("id")));
});

/** Unauthenticated supplier portal routes mounted at `/api/supplier-portal` in `apps/server/src/app.ts`. */
export const portalPublicRoutes = new Hono<AppEnv>();

portalPublicRoutes.get("/:token", async (c) => {
  return json(await getPublicPortalView(c.env, await Tree.load(c.env), c.req.param("token")));
});

portalPublicRoutes.post("/:token", async (c) => {
  const input = await valid(c.req.raw, PublicPortalSubmitInput);
  return json(await submitPublicPortalQuote(c.env, await Tree.load(c.env), c.req.param("token"), input), 201);
});

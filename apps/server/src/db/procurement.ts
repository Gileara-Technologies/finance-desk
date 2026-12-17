// Drizzle's view of the procurement tables (migrations/0041_procurement.sql and 0045_procurement_complete.sql).
// The SQL migrations are the source of truth; this gives typed queries over the same tables.
import { integer, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const procPolicy = sqliteTable("proc_policy", {
  entityId: text("entity_id").primaryKey(),
  data: text("data").notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const procNumbers = sqliteTable(
  "proc_numbers",
  {
    entityId: text("entity_id").notNull(),
    kind: text("kind").notNull(),
    year: text("year").notNull(),
    last: integer("last").notNull(),
  },
  (t) => [primaryKey({ columns: [t.entityId, t.kind, t.year] })],
);

export const procVetting = sqliteTable("proc_vetting", {
  supplierId: text("supplier_id").primaryKey(),
  entityId: text("entity_id").notNull(),
  status: text("status", { enum: ["prospective", "approved", "suspended", "debarred"] }).notNull(),
  categories: text("categories").notNull().default("[]"),
  checks: text("checks").notNull().default("{}"),
  relatedParties: text("related_parties").notNull().default(""),
  bankEnteredBy: text("bank_entered_by"),
  bankConfirmedBy: text("bank_confirmed_by"),
  bankConfirmedAt: text("bank_confirmed_at"),
  statusNote: text("status_note").notNull().default(""),
  carriedOver: integer("carried_over").notNull().default(0),
  decidedBy: text("decided_by"),
  decidedAt: text("decided_at"),
  ratingTotal: integer("rating_total").notNull().default(0),
  ratingCount: integer("rating_count").notNull().default(0),
  updatedAt: text("updated_at").notNull(),
});

const CATEGORY = ["goods", "services", "works"] as const;

export const procRequisitions = sqliteTable("proc_requisitions", {
  id: text("id").primaryKey(),
  entityId: text("entity_id").notNull(),
  number: text("number"),
  category: text("category", { enum: CATEGORY }).notNull(),
  title: text("title").notNull(),
  justification: text("justification").notNull(),
  lines: text("lines").notNull().default("[]"),
  estimatePesewas: integer("estimate_pesewas").notNull(),
  costCentre: text("cost_centre").notNull().default(""),
  orgUnitId: text("org_unit_id"),
  forGroup: integer("for_group").notNull().default(0),
  neededBy: text("needed_by"),
  method: text("method", { enum: ["petty", "rfq", "rft", "rfp", "direct", "call_off"] }).notNull(),
  directGround: text("direct_ground", { enum: ["sole_source", "compatibility", "emergency", "specialist", "failed_competition"] }),
  directEvidence: text("direct_evidence").notNull().default(""),
  frameworkId: text("framework_id"),
  status: text("status", { enum: ["draft", "pending", "approved", "declined", "withdrawn", "sourcing", "ordered", "cancelled"] }).notNull(),
  requestedBy: text("requested_by").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  decidedAt: text("decided_at"),
});

export const procEvents = sqliteTable("proc_events", {
  id: text("id").primaryKey(),
  entityId: text("entity_id").notNull(),
  number: text("number").notNull(),
  requisitionId: text("requisition_id"),
  method: text("method", { enum: ["rfq", "rft", "rfp", "direct", "call_off"] }).notNull(),
  category: text("category", { enum: CATEGORY }).notNull(),
  title: text("title").notNull(),
  scope: text("scope").notNull().default(""),
  closesOn: text("closes_on"),
  criteria: text("criteria").notNull().default("{}"),
  invited: text("invited").notNull().default("[]"),
  panel: text("panel").notNull().default("[]"),
  directGround: text("direct_ground", { enum: ["sole_source", "compatibility", "emergency", "specialist", "failed_competition"] }),
  directEvidence: text("direct_evidence").notNull().default(""),
  frameworkId: text("framework_id"),
  status: text("status", { enum: ["draft", "open", "evaluation", "pending", "awarded", "declined", "cancelled"] }).notNull(),
  recommendation: text("recommendation"),
  awardSupplierId: text("award_supplier_id"),
  awardPesewas: integer("award_pesewas"),
  orderId: text("order_id"),
  createdFrameworkId: text("created_framework_id"),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  openedAt: text("opened_at"),
  closedAt: text("closed_at"),
});

export const procBids = sqliteTable("proc_bids", {
  id: text("id").primaryKey(),
  eventId: text("event_id").notNull(),
  supplierId: text("supplier_id").notNull(),
  amountPesewas: integer("amount_pesewas").notNull(),
  receivedOn: text("received_on").notNull(),
  reference: text("reference").notNull().default(""),
  notes: text("notes").notNull().default(""),
  responsive: integer("responsive").notNull().default(1),
  scores: text("scores").notNull().default("{}"),
  recordedBy: text("recorded_by").notNull(),
  recordedAt: text("recorded_at").notNull(),
});

export const procDeclarations = sqliteTable(
  "proc_declarations",
  {
    eventId: text("event_id").notNull(),
    emailNorm: text("email_norm").notNull(),
    email: text("email").notNull(),
    conflict: integer("conflict").notNull(),
    detail: text("detail").notNull().default(""),
    at: text("at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.emailNorm] })],
);

export const procFrameworks = sqliteTable("proc_frameworks", {
  id: text("id").primaryKey(),
  entityId: text("entity_id").notNull(),
  number: text("number").notNull(),
  supplierId: text("supplier_id").notNull(),
  category: text("category", { enum: CATEGORY }).notNull(),
  title: text("title").notNull(),
  startsOn: text("starts_on").notNull(),
  endsOn: text("ends_on").notNull(),
  perOrderPesewas: integer("per_order_pesewas").notNull(),
  ceilingPesewas: integer("ceiling_pesewas").notNull(),
  rates: text("rates").notNull().default(""),
  status: text("status", { enum: ["active", "ended", "suspended"] }).notNull(),
  eventId: text("event_id"),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const procFlows = sqliteTable("proc_flows", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: ["requisition", "award"] }).notNull(),
  recordId: text("record_id").notNull(),
  entityId: text("entity_id").notNull(),
  title: text("title").notNull(),
  details: text("details").notNull(),
  chainTitle: text("chain_title").notNull(),
  steps: text("steps").notNull(),
  step: integer("step"),
  status: text("status", { enum: ["pending", "approved", "declined", "withdrawn"] }).notNull(),
  requestedBy: text("requested_by").notNull(),
  createdAt: text("created_at").notNull(),
  decidedAt: text("decided_at"),
  decisionNote: text("decision_note").notNull(),
});

export const procReceipts = sqliteTable("proc_receipts", {
  id: text("id").primaryKey(),
  entityId: text("entity_id").notNull(),
  poId: text("po_id").notNull(),
  receiptNo: text("receipt_no").notNull(),
  kind: text("kind", { enum: ["goods", "service"] }).notNull(),
  receivedBy: text("received_by").notNull(),
  receivedOn: text("received_on").notNull(),
  deliveryNoteNo: text("delivery_note_no").notNull().default(""),
  notes: text("notes").notNull().default(""),
  evidenceKey: text("evidence_key").notNull().default(""),
  invGrnId: text("inv_grn_id"),
  status: text("status", { enum: ["posted", "void"] }).notNull().default("posted"),
  createdAt: text("created_at").notNull(),
});

export const procReceiptLines = sqliteTable("proc_receipt_lines", {
  id: text("id").primaryKey(),
  receiptId: text("receipt_id").notNull(),
  poLineIndex: integer("po_line_index").notNull(),
  description: text("description").notNull(),
  qtyOrdered: real("qty_ordered").notNull().default(0),
  qtyReceived: real("qty_received").notNull().default(0),
  qtyRejected: real("qty_rejected").notNull().default(0),
  unitPricePesewas: integer("unit_price_pesewas").notNull().default(0),
  amountPesewas: integer("amount_pesewas").notNull().default(0),
  rejectReason: text("reject_reason").notNull().default(""),
});

export const procSupplierRatings = sqliteTable("proc_supplier_ratings", {
  id: text("id").primaryKey(),
  entityId: text("entity_id").notNull(),
  supplierId: text("supplier_id").notNull(),
  poId: text("po_id").notNull(),
  receiptId: text("receipt_id"),
  quality: integer("quality").notNull(),
  timeliness: integer("timeliness").notNull(),
  service: integer("service").notNull(),
  comment: text("comment").notNull().default(""),
  ratedBy: text("rated_by").notNull(),
  createdAt: text("created_at").notNull(),
});

export const procPortalInvites = sqliteTable("proc_portal_invites", {
  id: text("id").primaryKey(),
  entityId: text("entity_id").notNull(),
  eventId: text("event_id").notNull(),
  supplierId: text("supplier_id").notNull(),
  token: text("token").notNull(),
  status: text("status", { enum: ["pending", "submitted", "expired", "revoked"] }).notNull().default("pending"),
  expiresAt: text("expires_at").notNull(),
  submittedAt: text("submitted_at"),
  bidId: text("bid_id"),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
});

export const procReminderLog = sqliteTable("proc_reminder_log", {
  id: text("id").primaryKey(),
  entityId: text("entity_id").notNull(),
  kind: text("kind").notNull(),
  targetId: text("target_id").notNull(),
  periodKey: text("period_key").notNull(),
  sentAt: text("sent_at").notNull(),
});

// Contracts for Invoice tickets (/api/invoice-requests*) and the remaining core/shared Finance
// routes moved out of legacy.ts into Hono (activity, search, changes, presence, receipt reading,
// credit notes list, comment mentionables, and recurring schedule updates/runs).
import { z } from "zod";
import { ActivityItem, CreditNote } from "./finance";

const text = z.string();
const maybe = z.string().nullable();

// ---- Invoice tickets (/api/invoice-requests*) ----

export const InvoiceRequestStatus = z.enum([
  "draft",
  "waiting",
  "returned",
  "declined",
  "accepted",
  "invoiced",
  "delivered",
  "closed",
  "proforma",
  "issued",
]);
export type InvoiceRequestStatus = z.infer<typeof InvoiceRequestStatus>;

export const InvoiceRequestLine = z
  .object({
    description: text.optional(),
    quantity: text.optional(),
    unitPrice: text.optional(),
  })
  .passthrough();
export type InvoiceRequestLine = z.infer<typeof InvoiceRequestLine>;

export const InvoiceRequestStep = z
  .object({
    step: text,
    by: text,
    on: text,
    note: text,
  })
  .passthrough();
export type InvoiceRequestStep = z.infer<typeof InvoiceRequestStep>;

/** One invoice ticket as presented by the server, including invoice status and pipeline stage. */
export const InvoiceRequest = z
  .object({
    id: text,
    number: maybe,
    status: InvoiceRequestStatus,
    requestedBy: text,
    documentNumber: maybe,
    createdAt: text,
    updatedAt: text,
    clientName: text,
    clientId: text,
    clientEmail: text,
    description: text,
    neededBy: text,
    costCentre: text,
    notes: text,
    lines: z.array(InvoiceRequestLine),
    steps: z.array(InvoiceRequestStep),
    deliveredOn: text,
    invoiceId: maybe,
    invoiceNumber: maybe,
    invoiceStatus: maybe,
    invoiceGross: maybe,
    received: text,
    emailed: z.boolean(),
    payment: z.enum(["none", "unpaid", "part", "paid"]),
    stage: z.number(),
    stages: z.array(text),
    legacy: z.boolean(),
  })
  .passthrough();
export type InvoiceRequest = z.infer<typeof InvoiceRequest>;

export const InvoiceRequestList = z
  .object({
    requests: z.array(InvoiceRequest),
    stages: z.array(text),
  })
  .passthrough();
export type InvoiceRequestList = z.infer<typeof InvoiceRequestList>;

/** Saving a draft or returned invoice ticket. */
export const UpdateInvoiceRequest = z
  .object({
    expectedUpdatedAt: text.optional(),
    clientName: text.optional(),
    clientId: text.optional(),
    clientEmail: text.optional(),
    description: text.optional(),
    neededBy: text.optional(),
    costCentre: text.optional(),
    notes: text.optional(),
    lines: z.array(InvoiceRequestLine).optional(),
  })
  .passthrough();
export type UpdateInvoiceRequest = z.input<typeof UpdateInvoiceRequest>;

export const InvoiceRequestAction = z.enum(["accept", "return", "decline", "draftInvoice", "delivered", "close", "reopen"]);
export type InvoiceRequestAction = z.infer<typeof InvoiceRequestAction>;

/** Acting on an invoice ticket (finance steps and marking work delivered). */
export const InvoiceRequestAct = z
  .object({
    action: InvoiceRequestAction,
    decision: text.optional(),
    note: text.optional(),
    date: text.optional(),
  })
  .passthrough();
export type InvoiceRequestAct = z.input<typeof InvoiceRequestAct>;

// ---- Activity, Search, Live changes, Presence, Receipt reading ----

export const ActivityList = z.object({ activity: z.array(ActivityItem) }).passthrough();
export type ActivityList = z.infer<typeof ActivityList>;

export const SearchHit = z
  .object({
    type: z.enum(["invoice", "quote", "expense", "request", "order", "supplier", "client", "person"]),
    id: text,
    unitId: text,
    unitName: text,
    title: text,
    sub: text,
    link: text,
  })
  .passthrough();
export type SearchHit = z.infer<typeof SearchHit>;

export const SearchResult = z
  .object({
    query: text,
    hits: z.array(SearchHit),
  })
  .passthrough();
export type SearchResult = z.infer<typeof SearchResult>;

export const LiveChange = z
  .object({
    unitId: maybe,
    kind: text,
    recordId: maybe,
    action: text,
    actor: text,
    at: text,
  })
  .passthrough();
export type LiveChange = z.infer<typeof LiveChange>;

export const LiveChanges = z
  .object({
    now: text,
    changes: z.array(LiveChange),
  })
  .passthrough();
export type LiveChanges = z.infer<typeof LiveChanges>;

export const PresenceHeartbeat = z
  .object({
    kind: text,
    id: text,
    editing: z.boolean().optional(),
    leaving: z.boolean().optional(),
  })
  .passthrough();
export type PresenceHeartbeat = z.input<typeof PresenceHeartbeat>;

export const PresenceOther = z
  .object({
    name: text,
    editing: z.boolean(),
    seenAt: text,
  })
  .passthrough();
export type PresenceOther = z.infer<typeof PresenceOther>;

export const PresenceResult = z.object({ others: z.array(PresenceOther) }).passthrough();
export type PresenceResult = z.infer<typeof PresenceResult>;

export const ReadReceiptInput = z
  .object({
    image: text,
    contentType: text.optional(),
    unitId: text.optional(),
  })
  .passthrough();
export type ReadReceiptInput = z.input<typeof ReadReceiptInput>;

export const ReadReceiptResult = z
  .object({
    reading: z.object({}).passthrough(),
    found: z.boolean(),
    model: text,
  })
  .passthrough();
export type ReadReceiptResult = z.infer<typeof ReadReceiptResult>;

// ---- Credit notes register, Comment mentionables, Recurring schedule updates ----

export const CreditNoteList = z
  .object({
    from: text,
    to: text,
    creditNotes: z.array(CreditNote),
    total: text,
  })
  .passthrough();
export type CreditNoteList = z.infer<typeof CreditNoteList>;

export const CommentPerson = z.object({ email: text, name: text }).passthrough();
export type CommentPerson = z.infer<typeof CommentPerson>;

export const CommentPeople = z.object({ people: z.array(CommentPerson) }).passthrough();
export type CommentPeople = z.infer<typeof CommentPeople>;

export const UpdateRecurring = z
  .object({
    active: z.boolean().optional(),
    endsOn: maybe.optional(),
    autoIssue: z.boolean().optional(),
  })
  .passthrough();
export type UpdateRecurring = z.input<typeof UpdateRecurring>;

export const RecurringSchedule = z
  .object({
    id: text,
    sourceInvoiceId: text,
    sourceNumber: text,
    client: text,
    amount: text,
    every: text,
    everyLabel: text,
    startsOn: text,
    nextOn: maybe,
    endsOn: maybe,
    autoIssue: z.boolean(),
    active: z.boolean(),
    lastRunOn: maybe,
    lastInvoiceId: maybe,
    lastNumber: text,
    lastError: text,
    runs: z.number(),
    createdBy: text,
  })
  .passthrough();
export type RecurringSchedule = z.infer<typeof RecurringSchedule>;

export const RecurringRunResult = z
  .object({
    made: z.number(),
    numbers: z.array(text),
    note: text,
    schedule: RecurringSchedule,
  })
  .passthrough();
export type RecurringRunResult = z.infer<typeof RecurringRunResult>;

/** New endpoints not already registered in packages/contracts/src/index.ts. */
export const ticketsCoreEndpoints = {
  "GET /api/invoice-requests": { response: InvoiceRequestList },
  "POST /api/invoice-requests": { response: InvoiceRequest },
  "GET /api/invoice-requests/:id": { response: InvoiceRequest },
  "PUT /api/invoice-requests/:id": { body: UpdateInvoiceRequest, response: InvoiceRequest },
  "POST /api/invoice-requests/:id/submit": { response: InvoiceRequest },
  "POST /api/invoice-requests/:id/act": { body: InvoiceRequestAct, response: InvoiceRequest },
  "GET /api/activity": { response: ActivityList },
  "GET /api/search": { response: SearchResult },
  "GET /api/changes": { response: LiveChanges },
  "POST /api/presence": { body: PresenceHeartbeat, response: PresenceResult },
  "POST /api/receipts/read": { body: ReadReceiptInput, response: ReadReceiptResult },
  "GET /api/credit-notes": { response: CreditNoteList },
  "GET /api/comments/people": { response: CommentPeople },
  "PUT /api/recurring/:id": { body: UpdateRecurring, response: RecurringSchedule },
  "POST /api/recurring/:id/run": { response: RecurringRunResult },
} as const;

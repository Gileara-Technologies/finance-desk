// Purchase orders (Centra Procurement) and Quotes (Centra Finance) contracts.
import { z } from "zod";

// ---- Purchase orders (/api/purchase-orders…) ----

export const PurchaseOrderStatus = z.enum(["draft", "approved", "received", "closed", "cancelled"]);
export type PurchaseOrderStatus = z.infer<typeof PurchaseOrderStatus>;

export const PurchaseOrderLine = z.object({
  description: z.string(),
  qty: z.string(),
  unitPrice: z.string(),
});
export type PurchaseOrderLine = z.infer<typeof PurchaseOrderLine>;

export const PurchaseOrderSupplier = z
  .object({
    name: z.string(),
    tin: z.string().optional(),
    address: z.string().optional(),
    phone: z.string().optional(),
    email: z.string().optional(),
  })
  .passthrough();
export type PurchaseOrderSupplier = z.infer<typeof PurchaseOrderSupplier>;

export const PurchaseOrderLinkedRequest = z
  .object({
    id: z.string(),
    number: z.string().nullable(),
    status: z.string(),
    requested: z.string(),
    paid: z.string(),
  })
  .passthrough();
export type PurchaseOrderLinkedRequest = z.infer<typeof PurchaseOrderLinkedRequest>;

export const PurchaseOrder = z
  .object({
    id: z.string(),
    number: z.string().nullable(),
    status: PurchaseOrderStatus,
    supplierId: z.string(),
    supplier: PurchaseOrderSupplier.nullable(),
    lines: z.array(PurchaseOrderLine),
    neededBy: z.string(),
    deliverTo: z.string(),
    notes: z.string(),
    receivedOn: z.string().optional(),
    receivedNote: z.string().optional(),
    closedNote: z.string().optional(),
    total: z.string(),
    requested: z.string(),
    paid: z.string(),
    requests: z.array(PurchaseOrderLinkedRequest),
    approvedBy: z.string().nullable(),
    approvedAt: z.string().nullable(),
    createdBy: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
    approvalSignature: z.string().optional(),
    approvedByName: z.string().optional(),
  })
  .passthrough();
export type PurchaseOrder = z.infer<typeof PurchaseOrder>;

export const PurchaseOrderList = z
  .object({
    orders: z.array(PurchaseOrder),
  })
  .passthrough();
export type PurchaseOrderList = z.infer<typeof PurchaseOrderList>;

export const PurchaseOrderInput = z
  .object({
    supplierId: z.string(),
    neededBy: z.string().optional(),
    deliverTo: z.string().optional(),
    notes: z.string().optional(),
    lines: z.array(PurchaseOrderLine),
  })
  .passthrough();
export type PurchaseOrderInput = z.input<typeof PurchaseOrderInput>;

export const PurchaseOrderActionInput = z
  .object({
    signature: z.string().optional(),
    date: z.string().optional(),
    note: z.string().optional(),
  })
  .passthrough();
export type PurchaseOrderActionInput = z.input<typeof PurchaseOrderActionInput>;

export const PurchaseOrderRequestMade = z
  .object({
    requestId: z.string(),
    order: PurchaseOrder,
  })
  .passthrough();
export type PurchaseOrderRequestMade = z.infer<typeof PurchaseOrderRequestMade>;

// ---- Quotes (/api/quotes…) ----

export const QuoteStatus = z.enum(["draft", "sent", "accepted", "declined", "invoiced"]);
export type QuoteStatus = z.infer<typeof QuoteStatus>;

export const QuoteClient = z
  .object({
    name: z.string(),
    address: z.string().optional().default(""),
    tin: z.string().optional().default(""),
    phone: z.string().optional().default(""),
    email: z.string().optional().default(""),
  })
  .passthrough();
export type QuoteClient = z.infer<typeof QuoteClient>;

export const QuoteLine = z
  .object({
    id: z.string().optional(),
    description: z.string(),
    quantity: z.string(),
    unitPrice: z.string(),
    unit: z.string().optional(),
    amount: z.string().optional(),
  })
  .passthrough();
export type QuoteLine = z.infer<typeof QuoteLine>;

export const QuoteTotals = z
  .object({
    subtotal: z.string(),
    discountRate: z.string(),
    discount: z.string(),
    taxable: z.string(),
    nhil: z.string(),
    getfund: z.string(),
    vat: z.string(),
    totalTax: z.string(),
    vatRegistered: z.boolean(),
    gross: z.string(),
    withholding: z.boolean().optional(),
    remitToGra: z.string().optional(),
    payToGileara: z.string().optional(),
  })
  .passthrough();
export type QuoteTotals = z.infer<typeof QuoteTotals>;

export const QuoteLinkedInvoice = z
  .object({
    id: z.string(),
    number: z.string().nullable(),
    status: z.string(),
  })
  .passthrough();
export type QuoteLinkedInvoice = z.infer<typeof QuoteLinkedInvoice>;

export const QuoteSummary = z
  .object({
    id: z.string(),
    number: z.string().nullable(),
    status: QuoteStatus,
    expired: z.boolean(),
    client: z.string(),
    validUntil: z.string(),
    gross: z.string(),
    invoiceNumber: z.string().nullable(),
    updatedAt: z.string(),
  })
  .passthrough();
export type QuoteSummary = z.infer<typeof QuoteSummary>;

export const QuoteList = z
  .object({
    quotes: z.array(QuoteSummary),
  })
  .passthrough();
export type QuoteList = z.infer<typeof QuoteList>;

export const Quote = z
  .object({
    id: z.string(),
    number: z.string().nullable(),
    status: QuoteStatus,
    expired: z.boolean(),
    client: QuoteClient,
    lines: z.array(QuoteLine),
    discountRate: z.string(),
    withholdingAgent: z.boolean(),
    validUntil: z.string(),
    notes: z.string(),
    sentOn: z.string().optional(),
    answeredOn: z.string().optional(),
    answerNote: z.string().optional(),
    totals: QuoteTotals,
    invoice: QuoteLinkedInvoice.nullable(),
    createdBy: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .passthrough();
export type Quote = z.infer<typeof Quote>;

export const QuoteCreateInput = z
  .object({
    client: QuoteClient.partial().optional(),
    lines: z.array(QuoteLine).optional(),
  })
  .passthrough();
export type QuoteCreateInput = z.input<typeof QuoteCreateInput>;

export const QuoteUpdateInput = z
  .object({
    client: QuoteClient.partial().optional(),
    lines: z.array(QuoteLine).optional(),
    discountRate: z.string().optional(),
    withholdingAgent: z.boolean().optional(),
    validUntil: z.string().optional(),
    notes: z.string().optional(),
  })
  .passthrough();
export type QuoteUpdateInput = z.input<typeof QuoteUpdateInput>;

export const QuoteDeleted = z
  .object({
    deleted: z.string(),
  })
  .passthrough();
export type QuoteDeleted = z.infer<typeof QuoteDeleted>;

export const QuoteActionInput = z
  .object({
    note: z.string().optional(),
  })
  .passthrough();
export type QuoteActionInput = z.input<typeof QuoteActionInput>;

export const ordersQuotesEndpoints = {
  "GET /api/purchase-orders": { response: PurchaseOrderList },
  "POST /api/purchase-orders": { body: PurchaseOrderInput, response: PurchaseOrder },
  "GET /api/purchase-orders/:id": { response: PurchaseOrder },
  "PUT /api/purchase-orders/:id": { body: PurchaseOrderInput, response: PurchaseOrder },
  "POST /api/purchase-orders/:id/request": { response: PurchaseOrderRequestMade },
  "POST /api/purchase-orders/:id/:action": { body: PurchaseOrderActionInput, response: PurchaseOrder },
  "GET /api/quotes": { response: QuoteList },
  "POST /api/quotes": { body: QuoteCreateInput, response: Quote },
  "GET /api/quotes/:id": { response: Quote },
  "PUT /api/quotes/:id": { body: QuoteUpdateInput, response: Quote },
  "DELETE /api/quotes/:id": { response: QuoteDeleted },
  "POST /api/quotes/:id/:action": { body: QuoteActionInput, response: Quote },
} as const;

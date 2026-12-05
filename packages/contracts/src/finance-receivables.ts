// Centra Finance receivables & online payments contracts (pages #8, #9, #25):
// client balances, client statements, overdue reminders, Paystack online payments & settlements,
// and the public payment link API.
import { z } from "zod";

const text = z.string();
const maybe = z.string().nullable().optional();

// ---- Client balances & statements (GET /api/clients/balances, GET /api/clients/statement) ----

export const ClientBalance = z
  .object({
    name: text,
    invoiced: text,
    received: text,
    owed: text,
    overdue: text,
    openInvoices: z.number(),
    oldestDue: z.string().nullable(),
  })
  .passthrough();
export type ClientBalance = z.infer<typeof ClientBalance>;

export const ClientBalances = z
  .object({
    clients: z.array(ClientBalance),
  })
  .passthrough();
export type ClientBalances = z.infer<typeof ClientBalances>;

export const StatementLine = z
  .object({
    date: text,
    kind: text,
    reference: text,
    detail: text,
    debit: text,
    credit: text,
    balance: text,
  })
  .passthrough();
export type StatementLine = z.infer<typeof StatementLine>;

export const StatementOpenInvoice = z
  .object({
    number: text,
    issuedOn: text,
    dueDate: text,
    owed: text,
    daysOverdue: z.number(),
  })
  .passthrough();
export type StatementOpenInvoice = z.infer<typeof StatementOpenInvoice>;

export const StatementAgeing = z
  .object({
    current: text,
    d30: text,
    d60: text,
    d90: text,
    older: text,
  })
  .passthrough();
export type StatementAgeing = z.infer<typeof StatementAgeing>;

export const ClientStatement = z
  .object({
    client: text,
    clientEmail: text,
    from: text,
    to: text,
    opening: text,
    closing: text,
    invoiced: text,
    paid: text,
    lines: z.array(StatementLine),
    open: z.array(StatementOpenInvoice),
    ageing: StatementAgeing,
  })
  .passthrough();
export type ClientStatement = z.infer<typeof ClientStatement>;

// ---- Overdue reminders (GET /api/reminders) ----

export const OverdueReminder = z
  .object({
    id: text,
    number: maybe,
    client: text,
    email: text,
    dueDate: text,
    daysLate: z.number(),
    balance: text,
    lastSentAt: maybe,
    lastOpenedAt: maybe,
  })
  .passthrough();
export type OverdueReminder = z.infer<typeof OverdueReminder>;

export const OverdueReminders = z
  .object({
    invoices: z.array(OverdueReminder),
  })
  .passthrough();
export type OverdueReminders = z.infer<typeof OverdueReminders>;

// ---- Online payments via Paystack (GET /api/online-payments, settlements, refund) ----

export const OnlinePaymentItem = z
  .object({
    reference: text,
    unitId: text,
    invoiceId: maybe,
    invoiceNumber: maybe,
    client: text,
    payer: maybe,
    amount: text,
    fee: text,
    net: text,
    status: text,
    channel: maybe,
    note: maybe,
    at: maybe,
    refund: text,
    refundedBy: text,
    refundedAt: text,
    canRefund: z.boolean(),
  })
  .passthrough();
export type OnlinePaymentItem = z.infer<typeof OnlinePaymentItem>;

export const OnlinePaymentsTotals = z
  .object({
    gross: text,
    fees: text,
    net: text,
  })
  .passthrough();
export type OnlinePaymentsTotals = z.infer<typeof OnlinePaymentsTotals>;

export const OnlinePaymentsList = z
  .object({
    enabled: z.boolean(),
    company: text,
    payments: z.array(OnlinePaymentItem),
    totals: OnlinePaymentsTotals,
  })
  .passthrough();
export type OnlinePaymentsList = z.infer<typeof OnlinePaymentsList>;

export const OnlineSettlement = z
  .object({
    id: text,
    status: text,
    total: text,
    fees: text,
    net: text,
    settledOn: text,
  })
  .passthrough();
export type OnlineSettlement = z.infer<typeof OnlineSettlement>;

export const OnlineSettlementsList = z
  .object({
    enabled: z.boolean(),
    settlements: z.array(OnlineSettlement),
    error: text.optional(),
  })
  .passthrough();
export type OnlineSettlementsList = z.infer<typeof OnlineSettlementsList>;

export const RefundOnlinePayment = z
  .object({
    reason: text,
  })
  .passthrough();
export type RefundOnlinePayment = z.input<typeof RefundOnlinePayment>;

export const RefundOnlinePaymentResult = z
  .object({
    reference: text,
    refund: text,
  })
  .passthrough();
export type RefundOnlinePaymentResult = z.infer<typeof RefundOnlinePaymentResult>;

// ---- Public pay-an-invoice page (/pay/api/:token…) ----

export const PublicPayView = z
  .object({
    company: text,
    brand: text,
    unitId: text,
    number: maybe,
    client: text,
    issuedOn: maybe,
    dueDate: maybe,
    total: text,
    balance: text,
    status: z.enum(["due", "paid", "void"]),
    online: z.boolean(),
  })
  .passthrough();
export type PublicPayView = z.infer<typeof PublicPayView>;

export const StartPublicPay = z
  .object({
    email: text,
  })
  .passthrough();
export type StartPublicPay = z.input<typeof StartPublicPay>;

export const StartPublicPayResult = z
  .object({
    url: text,
    reference: text,
  })
  .passthrough();
export type StartPublicPayResult = z.infer<typeof StartPublicPayResult>;

export const VerifyPublicPayResult = z
  .object({
    status: text,
    view: PublicPayView,
  })
  .passthrough();
export type VerifyPublicPayResult = z.infer<typeof VerifyPublicPayResult>;

export const receivablesEndpoints = {
  "GET /api/clients/balances": { response: ClientBalances },
  "GET /api/clients/statement": { response: ClientStatement },
  "GET /api/online-payments": { response: OnlinePaymentsList },
  "GET /api/online-payments/settlements": { response: OnlineSettlementsList },
  "POST /api/online-payments/:ref/refund": { body: RefundOnlinePayment, response: RefundOnlinePaymentResult },
  "GET /api/reminders": { response: OverdueReminders },
  "GET /pay/api/:token": { response: PublicPayView },
  "POST /pay/api/:token/start": { body: StartPublicPay, response: StartPublicPayResult },
  "GET /pay/api/:token/verify": { response: VerifyPublicPayResult },
} as const;

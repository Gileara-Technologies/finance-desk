// Centra Finance contracts for Tax (VAT & WHT returns) and Payables (suppliers, withholding
// register, staff advances, payment batches). Spread into endpoints in packages/contracts/src/index.ts.
import { z } from "zod";

const text = z.string();
const maybe = z.string().nullable();

// ---- VAT return (GET /api/tax/vat-return) and VAT position (GET /api/vat) ----

export const VatReturnSale = z
  .object({
    id: text,
    number: text,
    issuedOn: text,
    client: text,
    clientTin: text,
    unitName: text,
    taxable: text,
    nhil: text,
    getfund: text,
    vat: text,
    gross: text,
    vatCharged: z.boolean(),
  })
  .passthrough();
export type VatReturnSale = z.infer<typeof VatReturnSale>;

export const VatReturnCredit = z
  .object({
    id: text,
    number: text,
    issuedOn: text,
    invoiceNumber: text,
    client: text,
    clientTin: text,
    reason: text,
    taxable: text,
    nhil: text,
    getfund: text,
    vat: text,
    amount: text,
    vatCharged: z.boolean(),
  })
  .passthrough();
export type VatReturnCredit = z.infer<typeof VatReturnCredit>;

export const VatReturnPurchase = z
  .object({
    id: text,
    number: text,
    paidOn: text,
    supplier: text,
    supplierTin: text,
    gross: text,
    inputVat: text,
  })
  .passthrough();
export type VatReturnPurchase = z.infer<typeof VatReturnPurchase>;

export const VatReturnRemittance = z
  .object({
    paidOn: text,
    amount: text,
    reference: text,
  })
  .passthrough();
export type VatReturnRemittance = z.infer<typeof VatReturnRemittance>;

export const VatReturn = z
  .object({
    month: text,
    company: text,
    dueOn: text,
    sales: z.array(VatReturnSale),
    credits: z.array(VatReturnCredit),
    purchases: z.array(VatReturnPurchase),
    summary: z
      .object({
        standardSales: text,
        otherSales: text,
        credited: text,
        nhil: text,
        getfund: text,
        vat: text,
        output: text,
        input: text,
        payable: text,
        invoices: z.number(),
      })
      .passthrough(),
    remitted: z.array(VatReturnRemittance),
    missingTin: z.number(),
  })
  .passthrough();
export type VatReturn = z.infer<typeof VatReturn>;

/** GET /api/vat: whether online VAT payments are enabled, and the year-to-date VAT position when enabled. */
export const VatPositionView = z
  .object({
    enabled: z.boolean(),
    legalUnitId: text.optional(),
    legalName: text.optional(),
    year: z.number().optional(),
    collected: text.optional(),
    remitted: text.optional(),
    balance: text.optional(),
    payments: z
      .array(
        z
          .object({
            id: text,
            paid_on: text,
            amount: text,
            reference: text,
            recorded_by: text,
          })
          .passthrough(),
      )
      .optional(),
    portal: text.optional(),
  })
  .passthrough();
export type VatPositionView = z.infer<typeof VatPositionView>;

// ---- WHT return (GET /api/tax/wht-return, POST /api/tax/wht-payments) ----

export const WhtRateSummary = z
  .object({
    rate: text,
    label: text,
    payments: z.number(),
    gross: text,
    withheld: text,
  })
  .passthrough();
export type WhtRateSummary = z.infer<typeof WhtRateSummary>;

export const WhtScheduleRow = z
  .object({
    paidOn: text,
    number: text,
    certificateNumber: text,
    supplier: text,
    supplierTin: text,
    unitName: text,
    gross: text,
    rate: text,
    withheld: text,
    expenseId: text,
  })
  .passthrough();
export type WhtScheduleRow = z.infer<typeof WhtScheduleRow>;

export const WhtRemittance = z
  .object({
    id: text,
    paidOn: text,
    amount: text,
    reference: text,
    recordedBy: text,
  })
  .passthrough();
export type WhtRemittance = z.infer<typeof WhtRemittance>;

export const WhtReturn = z
  .object({
    month: text,
    company: text,
    dueOn: text,
    overdue: z.boolean(),
    byRate: z.array(WhtRateSummary),
    schedule: z.array(WhtScheduleRow),
    totals: z
      .object({
        gross: text,
        withheld: text,
        remitted: text,
        left: text,
      })
      .passthrough(),
    remittances: z.array(WhtRemittance),
    missingTin: z.number(),
  })
  .passthrough();
export type WhtReturn = z.infer<typeof WhtReturn>;

export const RecordWhtPayment = z.object({
  month: text.regex(/^\d{4}-(0[1-9]|1[0-2])$/, "a month like 2026-11"),
  paidOn: text.regex(/^\d{4}-\d{2}-\d{2}$/, "a date"),
  amount: text.regex(/^\d+(\.\d{1,2})?$/, "an amount like 1250.00"),
  reference: text.trim().min(1, "the GRA payment reference").max(80),
});
export type RecordWhtPayment = z.input<typeof RecordWhtPayment>;

// ---- Suppliers (GET/POST /api/suppliers, PUT /api/suppliers/:id) ----

export const WhtRateOption = z
  .object({
    code: text,
    label: text,
    rate: text,
  })
  .passthrough();
export type WhtRateOption = z.infer<typeof WhtRateOption>;

export const Supplier = z
  .object({
    id: text,
    name: text,
    tin: text,
    phone: text,
    email: text,
    address: text,
    bankName: text,
    bankAccountName: text,
    bankAccountNumber: text,
    bankBranch: text,
    momoNetwork: text,
    momoNumber: text,
    momoName: text,
    whtCode: text,
    vatRegistered: z.boolean(),
    note: text,
    active: z.boolean(),
  })
  .passthrough();
export type Supplier = z.infer<typeof Supplier>;

export const SupplierList = z
  .object({
    suppliers: z.array(Supplier),
    company: text,
    whtRates: z.array(WhtRateOption),
  })
  .passthrough();
export type SupplierList = z.infer<typeof SupplierList>;

export const SupplierInput = z
  .object({
    name: text.trim().min(1, "the supplier's name").max(120),
    tin: text.max(20).optional(),
    phone: text.max(40).optional(),
    email: text.max(120).optional(),
    address: text.max(300).optional(),
    bankName: text.max(80).optional(),
    bankAccountName: text.max(120).optional(),
    bankAccountNumber: text.max(40).optional(),
    bankBranch: text.max(80).optional(),
    momoNetwork: text.max(30).optional(),
    momoNumber: text.max(20).optional(),
    momoName: text.max(120).optional(),
    whtCode: text.optional(),
    vatRegistered: z.boolean().optional(),
    note: text.max(500).optional(),
    active: z.boolean().optional(),
  })
  .passthrough();
export type SupplierInput = z.input<typeof SupplierInput>;

// ---- Withholding register & certificate (GET /api/withholding, GET /api/withholding/:id/certificate) ----

export const WithholdingRow = z
  .object({
    id: text,
    unitId: text,
    number: text,
    payee: text,
    supplierId: text,
    paidOn: text,
    gross: text,
    whtRate: text,
    withheld: text,
    net: text,
    inputVat: text,
    types: z.array(text),
    purpose: text,
    method: text,
    requestedBy: text,
    supplierName: text,
    supplierTin: text,
    unitName: text,
  })
  .passthrough();
export type WithholdingRow = z.infer<typeof WithholdingRow>;

export const WithholdingRegister = z
  .object({
    month: text,
    company: text,
    dueOn: text,
    rows: z.array(WithholdingRow),
    totals: z.object({ gross: text, withheld: text }).passthrough(),
    missingTin: z.number(),
  })
  .passthrough();
export type WithholdingRegister = z.infer<typeof WithholdingRegister>;

export const WhtCertificate = z
  .object({
    number: maybe,
    certificateNumber: text,
    paidOn: text,
    supplierName: text,
    supplierTin: text,
    supplierAddress: text,
    description: text,
    gross: text,
    whtRate: text,
    withheld: text,
    net: text,
    voucher: text,
    unitName: text,
  })
  .passthrough();
export type WhtCertificate = z.infer<typeof WhtCertificate>;

// ---- Staff advances (GET /api/advances) ----

export const StaffAdvance = z
  .object({
    id: text,
    unitId: text,
    unitName: text,
    number: text,
    holder: text,
    requestedBy: text,
    paidOn: text,
    amount: text,
    retired: text,
    outstanding: text,
    days: z.number(),
    retirements: z.array(z.object({ spent: text, returned: text, date: text, note: text }).passthrough()),
  })
  .passthrough();
export type StaffAdvance = z.infer<typeof StaffAdvance>;

export const AdvanceList = z
  .object({
    advances: z.array(StaffAdvance),
    outstanding: text,
    open: z.number(),
  })
  .passthrough();
export type AdvanceList = z.infer<typeof AdvanceList>;

// ---- Payment batches (GET/POST /api/batches, GET /api/batches/:id, POST /api/batches/:id/paid|cancel) ----

export const BatchMethod = z.enum(["bank", "momo"]);
export type BatchMethod = z.infer<typeof BatchMethod>;

export const BatchStatus = z.enum(["prepared", "paid", "cancelled"]);
export type BatchStatus = z.infer<typeof BatchStatus>;

export const ReadyForBatch = z
  .object({
    id: text,
    unitId: text,
    unitName: text,
    number: text,
    payee: text,
    supplierId: text,
    amount: text,
    dateRequired: text,
    whtRate: text,
    bank: text,
    momo: text,
    evidenceMissing: z.boolean(),
  })
  .passthrough();
export type ReadyForBatch = z.infer<typeof ReadyForBatch>;

export const BatchItem = z
  .object({
    expenseId: text,
    number: text,
    payee: text,
    account: text,
    gross: text,
    whtRate: text,
    withheld: text,
    net: text,
    result: text,
  })
  .passthrough();
export type BatchItem = z.infer<typeof BatchItem>;

export const PaymentBatch = z
  .object({
    id: text,
    number: text,
    method: BatchMethod,
    methodLabel: text,
    status: BatchStatus,
    payOn: text,
    note: text,
    total: text,
    count: z.number(),
    createdBy: text,
    createdAt: text,
    closedBy: maybe,
    closedAt: maybe,
    items: z.array(BatchItem),
  })
  .passthrough();
export type PaymentBatch = z.infer<typeof PaymentBatch>;

export const BatchList = z
  .object({
    company: text,
    ready: z.array(ReadyForBatch),
    batches: z.array(PaymentBatch),
  })
  .passthrough();
export type BatchList = z.infer<typeof BatchList>;

export const CreateBatchInput = z.object({
  method: BatchMethod,
  payOn: text.regex(/^\d{4}-\d{2}-\d{2}$/, "a payment date").optional(),
  note: text.max(200).optional(),
  expenseIds: z.array(text.min(1)).min(1, "at least one request").max(100),
});
export type CreateBatchInput = z.input<typeof CreateBatchInput>;

export const BatchPaidResult = PaymentBatch.extend({
  paid: z.number(),
  failed: z.array(z.object({ number: text, reason: text }).passthrough()),
}).passthrough();
export type BatchPaidResult = z.infer<typeof BatchPaidResult>;

/** Endpoints for Tax and Payables (note: POST /api/vat/payments is already in index.ts). */
export const taxPayablesEndpoints = {
  "GET /api/tax/vat-return": { response: VatReturn },
  "GET /api/tax/wht-return": { response: WhtReturn },
  "POST /api/tax/wht-payments": { body: RecordWhtPayment, response: WhtReturn },
  "GET /api/vat": { response: VatPositionView },
  "GET /api/suppliers": { response: SupplierList },
  "POST /api/suppliers": { body: SupplierInput, response: Supplier },
  "PUT /api/suppliers/:id": { body: SupplierInput, response: Supplier },
  "GET /api/withholding": { response: WithholdingRegister },
  "GET /api/withholding/:id/certificate": { response: WhtCertificate },
  "GET /api/advances": { response: AdvanceList },
  "GET /api/batches": { response: BatchList },
  "POST /api/batches": { body: CreateBatchInput, response: PaymentBatch },
  "GET /api/batches/:id": { response: PaymentBatch },
  "POST /api/batches/:id/paid": { response: BatchPaidResult },
  "POST /api/batches/:id/cancel": { response: PaymentBatch },
} as const;

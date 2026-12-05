// Contracts for Petty cash (/api/petty…) and Payroll (/api/payroll…), moved out of legacy.ts.
import { z } from "zod";

// ---- colleagues (GET /api/colleagues, used for picking a petty cash custodian) ----

export const Colleague = z
  .object({
    email: z.string(),
    name: z.string(),
    title: z.string(),
    active: z.boolean(),
  })
  .passthrough();
export type Colleague = z.infer<typeof Colleague>;

export const ColleagueList = z
  .object({
    people: z.array(Colleague),
  })
  .passthrough();
export type ColleagueList = z.infer<typeof ColleagueList>;

// ---- petty cash (/api/petty…) ----

export const PettyEntryKind = z.enum(["topup", "spend", "count"]);
export type PettyEntryKind = z.infer<typeof PettyEntryKind>;

export const PettyEntry = z
  .object({
    id: z.string(),
    kind: PettyEntryKind,
    date: z.string(),
    amount: z.string(),
    variance: z.string().nullable(),
    account: z.string(),
    description: z.string(),
    reference: z.string(),
    recordedBy: z.string(),
  })
  .passthrough();
export type PettyEntry = z.infer<typeof PettyEntry>;

export const PettyBox = z
  .object({
    id: z.string(),
    name: z.string(),
    custodian: z.string(),
    custodianName: z.string(),
    float: z.string(),
    balance: z.string(),
    topUpDue: z.string(),
    active: z.boolean(),
    lastCountOn: z.string().nullable(),
    canSpend: z.boolean(),
    entries: z.array(PettyEntry),
  })
  .passthrough();
export type PettyBox = z.infer<typeof PettyBox>;

export const PettyAccount = z
  .object({
    code: z.string(),
    name: z.string(),
  })
  .passthrough();
export type PettyAccount = z.infer<typeof PettyAccount>;

export const PettyCashView = z
  .object({
    company: z.string(),
    finance: z.boolean(),
    boxes: z.array(PettyBox),
    accounts: z.array(PettyAccount),
  })
  .passthrough();
export type PettyCashView = z.infer<typeof PettyCashView>;

export const SavePettyBox = z.object({
  name: z.string().min(1).max(60),
  custodian: z.string().min(1),
  float: z.union([z.string(), z.number()]),
  active: z.boolean().optional(),
});
export type SavePettyBox = z.infer<typeof SavePettyBox>;

export const PettyBoxSaved = z
  .object({
    id: z.string(),
  })
  .passthrough();
export type PettyBoxSaved = z.infer<typeof PettyBoxSaved>;

export const AddPettyEntry = z.object({
  kind: PettyEntryKind,
  amount: z.union([z.string(), z.number()]),
  date: z.string().optional(),
  description: z.string().max(200).optional(),
  reference: z.string().max(60).optional(),
  account: z.string().optional(),
});
export type AddPettyEntry = z.infer<typeof AddPettyEntry>;

export const PettyEntrySaved = z
  .object({
    balance: z.string(),
    variance: z.string().nullable(),
  })
  .passthrough();
export type PettyEntrySaved = z.infer<typeof PettyEntrySaved>;

// ---- payroll (/api/payroll…) ----

export const PayrollPaymentKind = z.enum(["net_pay", "paye", "tier1", "tier2"]);
export type PayrollPaymentKind = z.infer<typeof PayrollPaymentKind>;

export const PayrollTotals = z
  .object({
    employees: z.number(),
    basic: z.string(),
    gross: z.string(),
    ssnitEmployee: z.string(),
    ssnitEmployer: z.string(),
    paye: z.string(),
    other: z.string(),
    net: z.string(),
    tier1: z.string(),
    tier2: z.string(),
  })
  .passthrough();
export type PayrollTotals = z.infer<typeof PayrollTotals>;

export const PayrollHistoryItem = z
  .object({
    id: z.string(),
    month: z.string(),
    importedBy: z.string(),
    importedAt: z.string(),
    reversed: z.boolean(),
    gross: z.string(),
    employees: z.number(),
  })
  .passthrough();
export type PayrollHistoryItem = z.infer<typeof PayrollHistoryItem>;

export const PayrollRun = z
  .object({
    id: z.string(),
    payOn: z.string(),
    importedBy: z.string(),
    importedAt: z.string(),
    totals: PayrollTotals,
    warnings: z.array(z.string()),
  })
  .passthrough();
export type PayrollRun = z.infer<typeof PayrollRun>;

export const PayrollObligation = z
  .object({
    kind: PayrollPaymentKind,
    label: z.string(),
    owed: z.string(),
    paid: z.string(),
    left: z.string(),
    dueOn: z.string(),
    late: z.boolean(),
  })
  .passthrough();
export type PayrollObligation = z.infer<typeof PayrollObligation>;

export const PayrollPayment = z
  .object({
    id: z.string(),
    kind: PayrollPaymentKind,
    label: z.string(),
    paidOn: z.string(),
    amount: z.string(),
    reference: z.string(),
    recordedBy: z.string(),
  })
  .passthrough();
export type PayrollPayment = z.infer<typeof PayrollPayment>;

export const PayeRow = z
  .object({
    employee: z.string(),
    staffId: z.string(),
    tin: z.string(),
    basic: z.string(),
    allowances: z.string(),
    gross: z.string(),
    ssnit: z.string(),
    paye: z.string(),
  })
  .passthrough();
export type PayeRow = z.infer<typeof PayeRow>;

export const SsnitRow = z
  .object({
    employee: z.string(),
    ssnitNo: z.string(),
    basic: z.string(),
    employee55: z.string(),
    employer13: z.string(),
    tier1: z.string(),
    tier2: z.string(),
    total: z.string(),
  })
  .passthrough();
export type SsnitRow = z.infer<typeof SsnitRow>;

export const PayrollMonth = z
  .object({
    company: z.string(),
    month: z.string(),
    history: z.array(PayrollHistoryItem),
    run: PayrollRun.nullable(),
    obligations: z.array(PayrollObligation).optional(),
    payments: z.array(PayrollPayment).optional(),
    paye: z.array(PayeRow).optional(),
    ssnit: z.array(SsnitRow).optional(),
  })
  .passthrough();
export type PayrollMonth = z.infer<typeof PayrollMonth>;

export const ImportPayroll = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  payOn: z.string().optional(),
  csv: z.string().min(1),
});
export type ImportPayroll = z.infer<typeof ImportPayroll>;

export const PayrollImported = z
  .object({
    id: z.string(),
    month: z.string(),
    journal: z.string(),
    totals: PayrollTotals,
    warnings: z.array(z.string()),
  })
  .passthrough();
export type PayrollImported = z.infer<typeof PayrollImported>;

export const RecordPayrollPayment = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  kind: PayrollPaymentKind,
  amount: z.union([z.string(), z.number()]),
  paidOn: z.string(),
  reference: z.string().min(1).max(80),
});
export type RecordPayrollPayment = z.infer<typeof RecordPayrollPayment>;

export const pettyPayrollEndpoints = {
  "GET /api/petty": { response: PettyCashView },
  "POST /api/petty": { body: SavePettyBox, response: PettyBoxSaved },
  "PUT /api/petty/:id": { body: SavePettyBox, response: PettyBoxSaved },
  "POST /api/petty/:id/entries": { body: AddPettyEntry, response: PettyEntrySaved },
  "GET /api/payroll": { response: PayrollMonth },
  "POST /api/payroll": { body: ImportPayroll, response: PayrollImported },
  "POST /api/payroll/payments": { body: RecordPayrollPayment, response: PayrollMonth },
  "POST /api/payroll/:id/reverse": { response: PayrollMonth },
} as const;

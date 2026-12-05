// Bank, MoMo and cash accounts, statement import, and reconciliation contracts (/api/bank/*).
import { z } from "zod";

export const BankAccountKind = z.enum(["bank", "momo", "cash"]);
export type BankAccountKind = z.infer<typeof BankAccountKind>;

export const BankAccount = z
  .object({
    id: z.string(),
    kind: BankAccountKind,
    name: z.string(),
    provider: z.string(),
    number: z.string(),
    openingOn: z.string(),
    opening: z.string(),
    balance: z.string(),
    lines: z.number(),
    unmatched: z.number(),
    lastOn: z.string().nullable(),
    active: z.boolean(),
  })
  .passthrough();
export type BankAccount = z.infer<typeof BankAccount>;

export const BankAccountList = z
  .object({
    accounts: z.array(BankAccount),
    total: z.string(),
    company: z.string(),
  })
  .passthrough();
export type BankAccountList = z.infer<typeof BankAccountList>;

export const BankAccountInput = z
  .object({
    kind: BankAccountKind.optional(),
    name: z.string(),
    provider: z.string().optional(),
    number: z.string().optional(),
    openingOn: z.string(),
    opening: z.string(),
    active: z.boolean().optional(),
  })
  .passthrough();
export type BankAccountInput = z.input<typeof BankAccountInput>;

export const BankCandidateKind = z.enum(["receipt", "expense"]);
export type BankCandidateKind = z.infer<typeof BankCandidateKind>;

export const BankCandidate = z
  .object({
    kind: BankCandidateKind,
    id: z.string(),
    date: z.string(),
    amount: z.string(),
    label: z.string(),
  })
  .passthrough();
export type BankCandidate = z.infer<typeof BankCandidate>;

export const BankMatchKind = z.enum(["receipt", "expense", "other"]);
export type BankMatchKind = z.infer<typeof BankMatchKind>;

export const BankLineMatch = z
  .object({
    kind: BankMatchKind,
    id: z.string().nullable(),
    note: z.string(),
    label: z.string(),
    by: z.string().nullable(),
    at: z.string().nullable(),
  })
  .passthrough();
export type BankLineMatch = z.infer<typeof BankLineMatch>;

export const BankLine = z
  .object({
    id: z.string(),
    date: z.string(),
    description: z.string(),
    reference: z.string(),
    amount: z.string(),
    match: BankLineMatch.nullable(),
    suggestions: z.array(BankCandidate),
  })
  .passthrough();
export type BankLine = z.infer<typeof BankLine>;

export const BankLineList = z
  .object({
    account: z.object({ id: z.string(), name: z.string() }).passthrough(),
    lines: z.array(BankLine),
    open: z.array(BankCandidate),
  })
  .passthrough();
export type BankLineList = z.infer<typeof BankLineList>;

export const BankDateFormat = z.enum(["dmy", "mdy", "ymd"]);
export type BankDateFormat = z.infer<typeof BankDateFormat>;

export const BankStatementMapping = z
  .object({
    date: z.number(),
    description: z.number(),
    reference: z.number().optional(),
    amount: z.number().optional(),
    debit: z.number().optional(),
    credit: z.number().optional(),
    dateFormat: BankDateFormat,
    skip: z.number(),
  })
  .passthrough();
export type BankStatementMapping = z.infer<typeof BankStatementMapping>;

const colIndex = z.union([z.number(), z.string()]);

export const BankStatementMappingInput = z
  .object({
    date: colIndex.optional(),
    description: colIndex.optional(),
    reference: colIndex.optional(),
    amount: colIndex.optional(),
    debit: colIndex.optional(),
    credit: colIndex.optional(),
    dateFormat: BankDateFormat.optional(),
    skip: colIndex.optional(),
  })
  .passthrough();
export type BankStatementMappingInput = z.input<typeof BankStatementMappingInput>;

export const BankImportInput = z
  .object({
    csv: z.string(),
    mapping: BankStatementMappingInput.optional(),
    fileName: z.string().optional(),
  })
  .passthrough();
export type BankImportInput = z.input<typeof BankImportInput>;

export const BankImportSampleLine = z
  .object({
    date: z.string(),
    description: z.string(),
    reference: z.string(),
    amount: z.string(),
  })
  .passthrough();
export type BankImportSampleLine = z.infer<typeof BankImportSampleLine>;

export const BankImportPreview = z
  .object({
    preview: z.array(z.array(z.string())),
    columns: z.number(),
    mapping: BankStatementMapping,
    sample: z.array(BankImportSampleLine),
    count: z.number(),
    skipped: z.number(),
  })
  .passthrough();
export type BankImportPreview = z.infer<typeof BankImportPreview>;

export const BankImportResult = z
  .object({
    added: z.number(),
    duplicates: z.number(),
    skipped: z.number(),
    from: z.string(),
    to: z.string(),
    matched: z.number(),
    matchedExpenses: z.array(z.string()),
  })
  .passthrough();
export type BankImportResult = z.infer<typeof BankImportResult>;

export const BankImportResponse = z.union([BankImportPreview, BankImportResult]);
export type BankImportResponse = z.infer<typeof BankImportResponse>;

export const BankAutoMatchResult = z
  .object({
    matched: z.number(),
    expenses: z.array(z.string()),
  })
  .passthrough();
export type BankAutoMatchResult = z.infer<typeof BankAutoMatchResult>;

export const BankMatchLineInput = z
  .object({
    kind: BankMatchKind,
    id: z.string().optional(),
    note: z.string().optional(),
  })
  .passthrough();
export type BankMatchLineInput = z.input<typeof BankMatchLineInput>;

export const BankMatchLineResult = z
  .object({
    id: z.string(),
    kind: z.string(),
    matchId: z.string().nullable(),
  })
  .passthrough();
export type BankMatchLineResult = z.infer<typeof BankMatchLineResult>;

export const BankUnmatchLineResult = z
  .object({
    id: z.string(),
    previous: z
      .object({
        kind: z.string(),
        id: z.string().nullable(),
      })
      .passthrough(),
  })
  .passthrough();
export type BankUnmatchLineResult = z.infer<typeof BankUnmatchLineResult>;

export const bankEndpoints = {
  "GET /api/bank/accounts": { response: BankAccountList },
  "POST /api/bank/accounts": { body: BankAccountInput, response: BankAccount },
  "PUT /api/bank/accounts/:id": { body: BankAccountInput, response: BankAccount },
  "GET /api/bank/accounts/:id/lines": { response: BankLineList },
  "POST /api/bank/accounts/:id/import": { body: BankImportInput, response: BankImportResponse },
  "POST /api/bank/accounts/:id/auto-match": { response: BankAutoMatchResult },
  "POST /api/bank/lines/:id/match": { body: BankMatchLineInput, response: BankMatchLineResult },
  "POST /api/bank/lines/:id/unmatch": { response: BankUnmatchLineResult },
} as const;

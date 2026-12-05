// Books, cashflow, scenarios, segregation of duties, and scheduled email reports contracts
// (docs/UPGRADE-PLAN.md, Phase 3, page 16).
import { z } from "zod";

// ---- Chart of accounts & financial statements (/api/books/*) ----

export const AccountType = z.enum(["asset", "liability", "equity", "income", "expense"]);
export type AccountType = z.infer<typeof AccountType>;

export const BookAccount = z
  .object({
    code: z.string(),
    name: z.string(),
    type: AccountType,
    line: z.string(),
    bank: z.boolean().optional(),
  })
  .passthrough();
export type BookAccount = z.infer<typeof BookAccount>;

export const BooksAccounts = z
  .object({
    company: z.string(),
    accounts: z.array(BookAccount),
  })
  .passthrough();
export type BooksAccounts = z.infer<typeof BooksAccounts>;

export const StatementAccount = z
  .object({
    code: z.string(),
    name: z.string(),
    amount: z.string(),
  })
  .passthrough();
export type StatementAccount = z.infer<typeof StatementAccount>;

export const StatementLine = z
  .object({
    line: z.string(),
    amount: z.string(),
    accounts: z.array(StatementAccount),
  })
  .passthrough();
export type StatementLine = z.infer<typeof StatementLine>;

export const TrialBalanceRow = z
  .object({
    code: z.string(),
    name: z.string(),
    type: AccountType,
    debit: z.string(),
    credit: z.string(),
  })
  .passthrough();
export type TrialBalanceRow = z.infer<typeof TrialBalanceRow>;

export const TrialBalance = z
  .object({
    company: z.string(),
    to: z.string(),
    rows: z.array(TrialBalanceRow),
    totals: z.object({ debit: z.string(), credit: z.string() }).passthrough(),
    balanced: z.boolean(),
  })
  .passthrough();
export type TrialBalance = z.infer<typeof TrialBalance>;

export const ProfitAndLoss = z
  .object({
    company: z.string(),
    from: z.string(),
    to: z.string(),
    income: z.array(StatementLine),
    expenses: z.array(StatementLine),
    totalIncome: z.string(),
    totalExpenses: z.string(),
    profit: z.string(),
  })
  .passthrough();
export type ProfitAndLoss = z.infer<typeof ProfitAndLoss>;

export const BalanceSheet = z
  .object({
    company: z.string(),
    at: z.string(),
    assets: z.array(StatementLine),
    liabilities: z.array(StatementLine),
    equity: z.array(StatementLine),
    totalAssets: z.string(),
    totalLiabilities: z.string(),
    totalEquity: z.string(),
    balanced: z.boolean(),
  })
  .passthrough();
export type BalanceSheet = z.infer<typeof BalanceSheet>;

export const LedgerRow = z
  .object({
    date: z.string(),
    kind: z.string(),
    ref: z.string(),
    memo: z.string(),
    debit: z.string(),
    credit: z.string(),
    balance: z.string(),
  })
  .passthrough();
export type LedgerRow = z.infer<typeof LedgerRow>;

export const AccountLedger = z
  .object({
    company: z.string(),
    account: BookAccount,
    from: z.string(),
    to: z.string(),
    opening: z.string(),
    closing: z.string(),
    rows: z.array(LedgerRow),
  })
  .passthrough();
export type AccountLedger = z.infer<typeof AccountLedger>;

// ---- Manual journals (/api/books/journals) ----

export const JournalLine = z
  .object({
    code: z.string(),
    debit: z.string(),
    credit: z.string(),
    note: z.string().optional(),
  })
  .passthrough();
export type JournalLine = z.infer<typeof JournalLine>;

export const Journal = z
  .object({
    id: z.string(),
    number: z.string(),
    date: z.string(),
    memo: z.string(),
    lines: z.array(JournalLine),
    reverses: z.string().nullable(),
    reversedBy: z.string().nullable(),
    createdBy: z.string(),
    createdAt: z.string(),
  })
  .passthrough();
export type Journal = z.infer<typeof Journal>;

export const JournalList = z
  .object({
    journals: z.array(Journal),
  })
  .passthrough();
export type JournalList = z.infer<typeof JournalList>;

export const JournalPosted = z
  .object({
    id: z.string(),
    number: z.string(),
    date: z.string(),
    memo: z.string(),
    lines: z.array(JournalLine),
  })
  .passthrough();
export type JournalPosted = z.infer<typeof JournalPosted>;

export const NewJournalLine = z.object({
  code: z.string(),
  debit: z.union([z.string(), z.number()]).optional(),
  credit: z.union([z.string(), z.number()]).optional(),
  note: z.string().optional(),
});

export const NewJournal = z.object({
  date: z.string(),
  memo: z.string(),
  lines: z.array(NewJournalLine),
});
export type NewJournal = z.infer<typeof NewJournal>;

export const ReverseJournal = z.object({
  date: z.string(),
});
export type ReverseJournal = z.infer<typeof ReverseJournal>;

// ---- Accruals and prepayments (/api/books/adjustments) ----

export const AdjustmentKind = z.enum(["accrual", "prepayment"]);
export type AdjustmentKind = z.infer<typeof AdjustmentKind>;

export const AdjustmentPost = z
  .object({
    seq: z.number(),
    date: z.string(),
    amount: z.string(),
    number: z.string(),
  })
  .passthrough();

export const Adjustment = z
  .object({
    id: z.string(),
    kind: AdjustmentKind,
    memo: z.string(),
    account: z.string(),
    accountName: z.string(),
    amount: z.string(),
    date: z.string(),
    months: z.number(),
    released: z.string(),
    remaining: z.string(),
    stopped: z.boolean(),
    finished: z.boolean(),
    behind: z.number(),
    journals: z.array(AdjustmentPost),
    createdBy: z.string(),
  })
  .passthrough();
export type Adjustment = z.infer<typeof Adjustment>;

export const AdjustmentList = z
  .object({
    company: z.string(),
    adjustments: z.array(Adjustment),
    accounts: z.array(z.object({ code: z.string(), name: z.string() }).passthrough()),
  })
  .passthrough();
export type AdjustmentList = z.infer<typeof AdjustmentList>;

export const NewAdjustment = z.object({
  kind: AdjustmentKind,
  memo: z.string(),
  account: z.string(),
  amount: z.union([z.string(), z.number()]),
  date: z.string(),
  months: z.number().optional(),
});
export type NewAdjustment = z.infer<typeof NewAdjustment>;

// ---- Fixed assets (/api/books/assets) ----

export const FixedAsset = z
  .object({
    id: z.string(),
    name: z.string(),
    category: z.string(),
    acquiredOn: z.string(),
    cost: z.string(),
    residual: z.string(),
    lifeMonths: z.number(),
    monthly: z.string(),
    depreciation: z.string(),
    bookValue: z.string(),
    lastCharged: z.string().nullable(),
    location: z.string(),
    serial: z.string(),
    disposedOn: z.string().nullable(),
    proceeds: z.string().nullable(),
  })
  .passthrough();
export type FixedAsset = z.infer<typeof FixedAsset>;

export const FixedAssetList = z
  .object({
    company: z.string(),
    assets: z.array(FixedAsset),
    totals: z.object({ cost: z.string(), depreciation: z.string(), bookValue: z.string() }).passthrough(),
    lastRun: z.string().nullable(),
  })
  .passthrough();
export type FixedAssetList = z.infer<typeof FixedAssetList>;

export const NewFixedAsset = z.object({
  name: z.string(),
  category: z.string().optional(),
  acquiredOn: z.string(),
  cost: z.union([z.string(), z.number()]),
  residual: z.union([z.string(), z.number()]).optional(),
  lifeMonths: z.union([z.number(), z.string()]),
  source: z.enum(["expense", "cash", "opening"]),
  serial: z.string().optional(),
  location: z.string().optional(),
});
export type NewFixedAsset = z.infer<typeof NewFixedAsset>;

export const FixedAssetAdded = z
  .object({
    id: z.string(),
    journal: z.string(),
  })
  .passthrough();
export type FixedAssetAdded = z.infer<typeof FixedAssetAdded>;

export const RunDepreciation = z.object({
  month: z.string(),
});
export type RunDepreciation = z.infer<typeof RunDepreciation>;

export const DepreciationRun = z
  .object({
    month: z.string(),
    total: z.string(),
    assets: z.number(),
    journal: z.string(),
  })
  .passthrough();
export type DepreciationRun = z.infer<typeof DepreciationRun>;

export const DisposeAsset = z.object({
  date: z.string(),
  proceeds: z.union([z.string(), z.number()]).optional(),
});
export type DisposeAsset = z.infer<typeof DisposeAsset>;

export const AssetDisposed = z
  .object({
    id: z.string(),
    journal: z.string(),
    gain: z.string(),
    loss: z.string(),
  })
  .passthrough();
export type AssetDisposed = z.infer<typeof AssetDisposed>;

// ---- Closing months / accounting periods (/api/books/periods) ----

export const PeriodMonth = z
  .object({
    month: z.string(),
    closed: z.boolean(),
    closedAt: z.string().nullable(),
    closedBy: z.string().nullable(),
    note: z.string(),
    unmatchedBankLines: z.number(),
  })
  .passthrough();
export type PeriodMonth = z.infer<typeof PeriodMonth>;

export const PeriodsView = z
  .object({
    company: z.string(),
    year: z.number(),
    months: z.array(PeriodMonth),
    authorisedNotPaid: z.number(),
  })
  .passthrough();
export type PeriodsView = z.infer<typeof PeriodsView>;

export const SetPeriod = z.object({
  month: z.string(),
  action: z.enum(["close", "reopen"]),
  note: z.string().optional(),
});
export type SetPeriod = z.infer<typeof SetPeriod>;

// ---- Cash position, 13-week forecast & what-if scenarios (/api/cash, /api/scenarios) ----

export const WhatIfItem = z
  .object({
    type: z.enum(["late", "spend", "income"]),
    client: z.string().optional(),
    days: z.number().optional(),
    label: z.string().optional(),
    amount: z.union([z.string(), z.number()]).optional(),
    start: z.string().optional(),
    repeat: z.enum(["once", "weekly", "monthly"]).optional(),
    until: z.string().optional(),
  })
  .passthrough();
export type WhatIfItem = z.infer<typeof WhatIfItem>;

export const CashAccountBalance = z
  .object({
    name: z.string(),
    kind: z.string(),
    balance: z.string(),
    lastOn: z.string().nullable(),
  })
  .passthrough();

export const CashPosition = z
  .object({
    companyId: z.string(),
    company: z.string(),
    statements: z.string(),
    book: z.string(),
    accounts: z.array(CashAccountBalance),
  })
  .passthrough();
export type CashPosition = z.infer<typeof CashPosition>;

export const CashWeek = z
  .object({
    start: z.string(),
    end: z.string(),
    inflow: z.string(),
    outflow: z.string(),
    tax: z.string(),
    pipeline: z.string(),
    closing: z.string(),
    closingIfApproved: z.string(),
  })
  .passthrough();
export type CashWeek = z.infer<typeof CashWeek>;

export const CashLowest = z
  .object({
    week: z.string(),
    amount: z.string(),
  })
  .passthrough();

export const CashScenarioResult = z
  .object({
    items: z.array(WhatIfItem),
    weeks: z.array(CashWeek),
    lowest: CashLowest,
    endsAt: z.string(),
  })
  .passthrough();
export type CashScenarioResult = z.infer<typeof CashScenarioResult>;

export const CashView = z
  .object({
    scope: z.enum(["company", "group"]),
    today: z.string(),
    position: z.array(CashPosition),
    opening: z.string(),
    overdueIncluded: z.string(),
    weeks: z.array(CashWeek),
    lowest: CashLowest,
    clients: z.array(z.string()),
    scenario: CashScenarioResult.optional(),
    assumptions: z.string(),
  })
  .passthrough();
export type CashView = z.infer<typeof CashView>;

export const CashWhatIfInput = z.object({
  scope: z.enum(["company", "group"]).optional(),
  items: z.array(WhatIfItem),
});
export type CashWhatIfInput = z.infer<typeof CashWhatIfInput>;

export const CashScenario = z
  .object({
    id: z.string(),
    name: z.string(),
    items: z.array(WhatIfItem),
    createdBy: z.string(),
    updatedAt: z.string(),
  })
  .passthrough();
export type CashScenario = z.infer<typeof CashScenario>;

export const ScenarioList = z
  .object({
    scenarios: z.array(CashScenario),
  })
  .passthrough();
export type ScenarioList = z.infer<typeof ScenarioList>;

export const SaveScenario = z.object({
  name: z.string(),
  items: z.array(WhatIfItem),
});
export type SaveScenario = z.infer<typeof SaveScenario>;

// ---- Segregation of duties (/api/duties) ----

export const DutyPerson = z
  .object({
    email: z.string(),
    name: z.string(),
    role: z.string(),
    raise: z.boolean(),
    endorse: z.boolean(),
    verify: z.boolean(),
    authorise: z.boolean(),
    pay: z.boolean(),
    signOff: z.boolean(),
    flags: z.array(z.string()),
  })
  .passthrough();
export type DutyPerson = z.infer<typeof DutyPerson>;

export const DutyUnit = z
  .object({
    unitId: z.string(),
    name: z.string(),
    people: z.array(DutyPerson),
    notes: z.array(z.string()),
  })
  .passthrough();
export type DutyUnit = z.infer<typeof DutyUnit>;

export const DutyFinding = z
  .object({
    id: z.string(),
    number: z.string(),
    unitName: z.string(),
    status: z.string(),
    person: z.string(),
    name: z.string(),
    did: z.array(z.string()),
    raisedAndPaid: z.boolean(),
    amount: z.string(),
    submittedOn: z.string(),
  })
  .passthrough();
export type DutyFinding = z.infer<typeof DutyFinding>;

export const DutiesReport = z
  .object({
    company: z.string(),
    from: z.string(),
    to: z.string(),
    units: z.array(DutyUnit),
    findings: z.array(DutyFinding),
    summary: z
      .object({
        units: z.number(),
        peopleFlagged: z.number(),
        requestsWithOnePerson: z.number(),
        raisedAndPaid: z.number(),
      })
      .passthrough(),
  })
  .passthrough();
export type DutiesReport = z.infer<typeof DutiesReport>;

// ---- Scheduled email reports (/api/reports/*) ----

export const ReportKind = z.enum(["cash_weekly", "pl_monthly", "board_monthly"]);
export type ReportKind = z.infer<typeof ReportKind>;

export const ReportSubscription = z
  .object({
    report: ReportKind,
    label: z.string(),
    when: z.string(),
    on: z.boolean(),
    lastSentAt: z.string().nullable(),
  })
  .passthrough();
export type ReportSubscription = z.infer<typeof ReportSubscription>;

export const ReportSubscriptions = z
  .object({
    company: z.string(),
    allowed: z.boolean(),
    reports: z.array(ReportSubscription),
    elsewhere: z.array(
      z
        .object({
          company: z.string(),
          report: z.string(),
          label: z.string(),
        })
        .passthrough(),
    ),
  })
  .passthrough();
export type ReportSubscriptions = z.infer<typeof ReportSubscriptions>;

export const SetReportSubscription = z.object({
  report: ReportKind,
  on: z.boolean(),
});
export type SetReportSubscription = z.infer<typeof SetReportSubscription>;

export const SendReportInput = z.object({
  report: ReportKind,
});
export type SendReportInput = z.infer<typeof SendReportInput>;

export const ReportSent = z
  .object({
    sent: z.boolean(),
    to: z.string(),
    report: z.string(),
  })
  .passthrough();
export type ReportSent = z.infer<typeof ReportSent>;

// ---- Endpoints map ----

export const booksEndpoints = {
  "GET /api/books/accounts": { response: BooksAccounts },
  "GET /api/books/trial-balance": { response: TrialBalance },
  "GET /api/books/pl": { response: ProfitAndLoss },
  "GET /api/books/balance-sheet": { response: BalanceSheet },
  "GET /api/books/ledger": { response: AccountLedger },
  "GET /api/books/journals": { response: JournalList },
  "POST /api/books/journals": { body: NewJournal, response: JournalPosted },
  "POST /api/books/journals/:id/reverse": { body: ReverseJournal, response: JournalPosted },
  "GET /api/books/adjustments": { response: AdjustmentList },
  "POST /api/books/adjustments": { body: NewAdjustment, response: Adjustment },
  "POST /api/books/adjustments/:id/stop": { response: Adjustment },
  "GET /api/books/assets": { response: FixedAssetList },
  "POST /api/books/assets": { body: NewFixedAsset, response: FixedAssetAdded },
  "POST /api/books/assets/depreciate": { body: RunDepreciation, response: DepreciationRun },
  "POST /api/books/assets/:id/dispose": { body: DisposeAsset, response: AssetDisposed },
  "GET /api/books/periods": { response: PeriodsView },
  "POST /api/books/periods": { body: SetPeriod, response: PeriodsView },
  "GET /api/cash": { response: CashView },
  "POST /api/cash/what-if": { body: CashWhatIfInput, response: CashView },
  "GET /api/scenarios": { response: ScenarioList },
  "POST /api/scenarios": { body: SaveScenario, response: CashScenario },
  "PUT /api/scenarios/:id": { body: SaveScenario, response: CashScenario },
  "DELETE /api/scenarios/:id": { response: ScenarioList },
  "GET /api/duties": { response: DutiesReport },
  "GET /api/reports/subscriptions": { response: ReportSubscriptions },
  "PUT /api/reports/subscriptions": { body: SetReportSubscription, response: ReportSubscriptions },
  "POST /api/reports/send": { body: SendReportInput, response: ReportSent },
} as const;

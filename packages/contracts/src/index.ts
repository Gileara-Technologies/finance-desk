// What Centra's server and screens agree on: each endpoint's request and answer, defined once.
// The server checks requests against these schemas; the screens get their types from them and
// check answers while developing. See docs/UPGRADE-PLAN.md.
import { z } from "zod";
import { AskDetailChange, DecideDetailChange, DetailChange, DetailChangeList, EmployeeDetails, EmployeeList, EmployeeRecord, EmploymentChange, HrOptions, MyDetailChanges, MyRecord, NewEmployee } from "./hr";

import { DecideLeave, LeaveAdjustment, LeaveApprovals, LeaveCalendar, LeavePolicy, LeavePolicyInput, LeaveQuote, LeaveQuoteInput, LeaveRequest, LeaveSettings, LeaveType, LeaveTypeEdit, MyLeave, NewHoliday, NewLeaveRequest, PersonLeave, Holiday, RecordLeave } from "./hr-leave";
import { AssignInvestigator, AttendanceDay, AttendanceEntry, AttendanceSettingsInput, CaseDetail, CaseList, CaseNote, Clock, CorrectAttendance, DecideCase, HrDashboard, HrReport, ImportAttendance, ImportResult, MyAttendance, NewCase } from "./hr-relations";
import { AcknowledgeReview, AdvertDown, AdvertInput, Application, CareersApplied, CareersPage, CareersRole, Goal, GoalInput, Hire, InternalApply, MyInterviews, OpenRoles, PanelInput, ScoreInput, ManagerReview, MoveApplication, MyReviews, NewApplication, NewCycle, NewOffer, NewVacancy, Offer, OfferResponse, PerformanceBoard, Review, ReviewCycle, SelfReview, StartProbationReviews, Vacancy, VacancyList, VacancyStatusChange } from "./hr-recruit";
import { BandInput, HrApproval, HrApprovals, PaySettings, PayrollPreview, PersonPay, PreparePayroll, ProposePay, RecordPay, SalaryBand } from "./hr-pay";
import { AssetAssignment, AssignTask, Checklist, ChecklistSettings, ChecklistTask, ChecklistTemplate, CloseChecklist, IssueAsset, LifecycleBoard, MyTasks, PersonLifecycle, SettleAsset, StartExit, StartOnboarding, TaskUpdate, TemplateInput } from "./hr-lifecycle";
import { ActingInput, ActingManager, DecideLineRequest, EndLine, LinePerson, LineRequest, LinesView, MoveTeam, MyTeam, Position, PositionInput, SetLine } from "./hr-lines";
import { CancelContractDoc, ContractDoc, ContractDocList, ContractTemplate, ContractTemplateInput, ContractTemplates, DraftContractDoc, EditContractDoc, PublicSigning, RecommendRenewal, SignContractDoc } from "./hr-contracts";
import { hrStudyEndpoints } from "./hr-training";
import { BookPeople, CompleteBooking, CourseInput, Course, DecideTraining, MyTraining, NeedInput, Need, Nominate, PersonTraining, SessionInput, Session, TrainingBoard, Booking } from "./hr-training";
import { BidInput, DeclareInput, EventInput, FrameworkInput, NewProcSupplier, ProcApproval, ProcApprovals, ProcDecide, ProcEvent, ProcEventList, ProcFramework, ProcFrameworkList, ProcHome, ProcOptions, ProcPolicy, ProcPolicyView, ProcScoreInput, ProcSupplier, ProcSupplierList, RecommendInput, Requisition, RequisitionInput, RequisitionList, SupplierStatusInput, VettingInput } from "./procurement";
import { AttachmentList, AttachmentSaved, CommentList, CommentSaved, CreditNoteRaised, DeleteClientAnswer, ExpenseAct, ExpenseAfterAct, ExpenseFields, ExpenseList, ExpenseRequest, ExpenseSubmit, ExpenseTemplates, FinanceHome, FxRates, Insights, Invoice, InvoiceCreditNotes, InvoiceDraft, InvoiceEmailDraft, InvoiceEmailSent, InvoiceListing, InvoiceProject, InvoiceQuote, InvoicesBootstrap, NewComment, NewRecurring, PayLinkMade, PayLinkRevoked, PayLinkState, PaymentsReceived, ProjectList, PutSignature, RaiseCreditNote, RecordPayment, RecordVatPayment, RecurringList, RecurringMade, ReversePayment, SaveClient, SaveClientAnswer, SaveExpenseTemplate, SavedClients, SavedExpenseTemplate, SavedSignature, SendInvoiceEmail, TagInvoiceProject, Tracker, VatPosition } from "./finance";
import { budgetMoveEndpoints, groupBudgetEndpoints } from "./finance-group-budget";
import { receivablesEndpoints } from "./finance-receivables";
import { pettyPayrollEndpoints } from "./finance-petty-payroll";
import { taxPayablesEndpoints } from "./finance-tax-payables";
import { ordersQuotesEndpoints } from "./finance-orders-quotes";
import { bankEndpoints } from "./finance-bank";
import { booksEndpoints } from "./finance-books";
import { settingsEndpoints } from "./finance-settings";
import { peopleEndpoints } from "./centra-people";
import { profileEndpoints } from "./centra-profile";
import { orgEndpoints } from "./centra-org";
import { departmentEndpoints } from "./departments";
import { ticketsCoreEndpoints } from "./finance-tickets-core";
import { hrCostingEndpoints } from "./hr-costing";
import { hrIntakeEndpoints } from "./hr-intake";
import { hrIdCardEndpoints } from "./hr-id-cards";
import { integrationsEndpoints } from "./integrations";
import { aiEndpoints } from "./ai";
import { inventoryEndpoints } from "./inventory";
import { projectsEndpoints } from "./projects";
import { TimesheetRoutes } from "./timesheets";
import { ConfirmProbation, Contract, ContractEdit, EmployeeDocument, HrDue, NewContract, PersonnelFile, RenewalDecision } from "./hr-files";

export * from "./departments";
export * from "./hr";
export * from "./hr-costing";
export * from "./hr-intake";
export * from "./hr-id-cards";
export * from "./integrations";
export * from "./ai";
export * from "./hr-contracts";
export * from "./hr-files";
export * from "./hr-leave";
export * from "./hr-lines";
export * from "./hr-lifecycle";
export * from "./hr-pay";
export * from "./hr-recruit";
export * from "./hr-relations";
export * from "./hr-training";
export * from "./procurement";
export * from "./inventory";
export * from "./projects";
export * from "./timesheets";
export * from "./finance";
export * from "./finance-receivables";
export * from "./finance-tax-payables";
export * from "./finance-orders-quotes";
export * from "./finance-bank";
export { booksEndpoints, AccountType, BookAccount, BooksAccounts, StatementAccount, StatementLine as BookStatementLine, TrialBalanceRow, TrialBalance, ProfitAndLoss, BalanceSheet, LedgerRow, AccountLedger, JournalLine, Journal, JournalList, JournalPosted, NewJournalLine, NewJournal, ReverseJournal, AdjustmentKind, AdjustmentPost, Adjustment, AdjustmentList, NewAdjustment, FixedAsset, FixedAssetList, NewFixedAsset, FixedAssetAdded, RunDepreciation, DepreciationRun, DisposeAsset, AssetDisposed, PeriodMonth, PeriodsView, SetPeriod, WhatIfItem, CashAccountBalance, CashPosition, CashWeek, CashLowest, CashScenarioResult, CashView, CashWhatIfInput, CashScenario, ScenarioList, SaveScenario, DutyPerson, DutyUnit, DutyFinding, DutiesReport, ReportKind, ReportSubscription, ReportSubscriptions, SetReportSubscription, SendReportInput, ReportSent } from "./finance-books";
export * from "./finance-settings";
export * from "./finance-tickets-core";
export { budgetMoveEndpoints, BUDGET_MOVE_LABEL, BudgetMove, BudgetMoveInput, BudgetMoveKind, BudgetMoves, groupBudgetEndpoints, GroupFigures, GroupUnit, GroupSummary, BudgetControl, BudgetLineKind, BudgetLine, BudgetSummary, SaveBudgetLineInput, SaveBudgetInput, SaveBudgetResponse, BudgetProject, BudgetProjectList, StandardProjectsResponse, SaveProjectInput } from "./finance-group-budget";
export { pettyPayrollEndpoints, PettyEntryKind, PettyEntry, PettyBox, PettyAccount, PettyCashView, SavePettyBox, PettyBoxSaved, AddPettyEntry, PettyEntrySaved, PayrollPaymentKind, PayrollTotals, PayrollHistoryItem, PayrollRun, PayrollObligation, PayrollPayment, PayeRow, SsnitRow, PayrollMonth, ImportPayroll, PayrollImported, RecordPayrollPayment, PostPayroll, PayoutAccount, PayoutAccounts, SavePayoutAccount, BankList, PayRunStatus, PayRunLineStatus, PayRunLine, PayRun, PayRunForMonth, MakePayRun, SkipPayRunLine, SendPayRun } from "./finance-petty-payroll";
export * from "./centra-people";
export { profileEndpoints, DigestMode, NoticeChannel, UpdateProfileInput, ProfileSnapshot, PutPhotoInput, DirectReport, MyDirectReports, VaultTier, MyVault, SaveMyVaultInput, PasskeyItem, PasskeyList, PasskeyOptions, RegisterPasskeyInput, PushDevice, PushState, SubscribePushInput, UnsubscribePushInput, PushTestResult, SecondFactorState, SecondFactorStart, ConfirmSecondFactorInput, SessionItem, SessionList, SessionEnded } from "./centra-profile";
export * from "./centra-org";

export const Role = z.enum(["viewer", "staff", "approver", "finance", "admin"]);
export type Role = z.infer<typeof Role>;

export const ModuleId = z.enum(["finance", "hr", "procurement", "inventory", "projects"]);
export type ModuleId = z.infer<typeof ModuleId>;

/** The one role model (2026-12-04): Staff, Manager or Admin on a unit, and the module teams. */
export const AccessRole = z.enum(["staff", "manager", "admin"]);
export const Access = z.object({
  role: AccessRole,
  teams: z.object({
    finance: z.boolean(),
    hr: z.boolean(),
    procurement: z.boolean(),
    inventory: z.boolean().optional().default(false),
    projects: z.boolean().optional().default(false),
  }),
});
export type Access = z.infer<typeof Access>;
export const ACCESS_LABEL: Record<z.infer<typeof AccessRole>, string> = { staff: "Staff", manager: "Manager", admin: "Admin" };
/** "Manager, HR team": how a role and its teams read. */
export function describeAccess(a: Access): string {
  const teams = (["finance", "hr", "procurement", "inventory", "projects"] as const)
    .filter((t) => Boolean(a.teams[t]))
    .map((t) => ({ finance: "Finance team", hr: "HR team", procurement: "Procurement team", inventory: "Inventory team", projects: "Projects team" })[t]);
  return [ACCESS_LABEL[a.role], ...teams].join(", ");
}

/** A company or unit as the signed-in person sees it, with their role there. */
export const Unit = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  kind: z.enum(["holding", "subsidiary", "component"]),
  name: z.string(),
  legalName: z.string().nullable().optional(),
  prefix: z.string(),
  active: z.union([z.boolean(), z.number()]).optional(),
  role: Role.nullable(),
  path: z.array(z.string()),
  modules: z.partialRecord(ModuleId, z.boolean()).optional(),
  hr: z.string().nullable().optional(),
  procurement: z.string().nullable().optional(),
  inventory: z.string().nullable().optional(),
  projects: z.string().nullable().optional(),
  /** Their role and teams in the one role model; role, hr, procurement, inventory and projects are what it gives. */
  access: Access.nullable().optional(),
});
export type Unit = z.infer<typeof Unit>;

export const Person = z.object({ email: z.string(), name: z.string().optional().default("") }).passthrough();

/** GET /api/me: who is signed in and where they work. Other fields pass through untouched. */
export const Me = z
  .object({
    email: z.string(),
    name: z.string(),
    title: z.string(),
    photoAt: z.string().nullable(),
    onboarded: z.boolean(),
    units: z.array(Unit),
    /** The company or component assigned to this person in HR, used as the default unit picker selection. */
    homeUnitId: z.string().nullable().optional(),
    sessionEndsAt: z.string().optional(),
    receiptReading: z.boolean().optional(),
    lineManager: Person.nullable().optional(),
    reportsCount: z.number().optional(),
    developer: z.boolean().optional(),
    /** Keeps a petty cash box somewhere, so sees Petty cash whatever their role. */
    pettyCustodian: z.boolean().optional(),
  })
  .passthrough();
export type Me = z.infer<typeof Me>;

export const Notification = z.object({
  id: z.string(),
  unitId: z.string().nullable(),
  kind: z.string(),
  recordId: z.string().nullable(),
  title: z.string(),
  body: z.string(),
  link: z.string(),
  createdAt: z.string(),
  read: z.boolean(),
});
export type Notification = z.infer<typeof Notification>;

/** GET /api/notifications and the answer to marking some read. */
export const Notifications = z.object({ unread: z.number(), notifications: z.array(Notification) });
export type Notifications = z.infer<typeof Notifications>;

/** POST /api/notifications/read: the notices to mark read; none means all of them. */
export const MarkRead = z.object({ ids: z.array(z.string().min(1)).max(100).optional() });
export type MarkRead = z.infer<typeof MarkRead>;

/** GET /auth/me: just whether there is a session, without loading the whole profile. */
export const SessionCheck = z.object({ email: z.string() });


/** Every error answer from the server. */
export const ApiError = z.object({ error: z.string() }).passthrough();

/** The endpoints the screens may call, with the schema of each answer. */
export const endpoints = {
  "GET /auth/me": { response: SessionCheck },
  "GET /api/me": { response: Me },
  "GET /api/notifications": { response: Notifications },
  "GET /api/tracker": { response: Tracker },
  "GET /api/me/signature": { response: SavedSignature },
  "PUT /api/me/signature": { body: PutSignature, response: SavedSignature },
  "GET /api/finance/home": { response: FinanceHome },
  "GET /api/insights": { response: Insights },
  "GET /api/bootstrap": { response: InvoicesBootstrap },
  "POST /api/quote": { body: InvoiceDraft, response: InvoiceQuote },
  "GET /api/invoices": { response: InvoiceListing },
  "POST /api/invoices": { response: Invoice },
  "GET /api/invoices/:id": { response: Invoice },
  "PUT /api/invoices/:id": { body: InvoiceDraft, response: Invoice },
  "DELETE /api/invoices/:id": { response: z.object({ deleted: z.string() }) },
  "POST /api/invoices/:id/issue": { response: Invoice },
  "POST /api/invoices/:id/copy": { response: Invoice },
  "POST /api/invoices/:id/void": { response: Invoice },
  "POST /api/invoices/:id/payments": { body: RecordPayment, response: Invoice },
  "POST /api/invoices/:id/payments/:receiptId/reverse": { body: ReversePayment, response: Invoice },
  "GET /api/invoices/:id/email": { response: InvoiceEmailDraft },
  "POST /api/invoices/:id/email": { body: SendInvoiceEmail, response: InvoiceEmailSent },
  "GET /api/invoices/:id/project": { response: InvoiceProject },
  "PUT /api/invoices/:id/project": { body: TagInvoiceProject, response: z.object({}).passthrough() },
  "GET /api/invoices/:id/pay-link": { response: PayLinkState },
  "POST /api/invoices/:id/pay-link": { response: PayLinkMade },
  "POST /api/invoices/:id/pay-link/revoke": { response: PayLinkRevoked },
  "GET /api/invoices/:id/credit-notes": { response: InvoiceCreditNotes },
  "POST /api/invoices/:id/credit-notes": { body: RaiseCreditNote, response: CreditNoteRaised },
  "GET /api/receipts": { response: PaymentsReceived },
  "GET /api/clients": { response: SavedClients },
  "PUT /api/clients": { body: SaveClient, response: SaveClientAnswer },
  "DELETE /api/clients/:id": { response: DeleteClientAnswer },
  "GET /api/rates": { response: FxRates },
  "GET /api/recurring": { response: RecurringList },
  "POST /api/recurring": { body: NewRecurring, response: RecurringMade },
  "GET /api/attachments": { response: AttachmentList },
  "POST /api/attachments": { response: AttachmentSaved },
  "POST /api/attachments/:id/remove": { response: z.object({}).passthrough() },
  "GET /api/comments": { response: CommentList },
  "POST /api/comments": { body: NewComment, response: CommentSaved },
  "POST /api/comments/:id/remove": { response: z.object({}).passthrough() },
  "POST /api/vat/payments": { body: RecordVatPayment, response: VatPosition },
  "GET /api/expenses": { response: ExpenseList },
  "POST /api/expenses": { response: ExpenseRequest },
  "GET /api/expenses/:id": { response: ExpenseRequest },
  "PUT /api/expenses/:id": { body: ExpenseFields, response: ExpenseRequest },
  "DELETE /api/expenses/:id": { response: z.object({ deleted: z.string() }) },
  "POST /api/expenses/:id/submit": { body: ExpenseSubmit, response: ExpenseRequest },
  "POST /api/expenses/:id/duplicate": { response: ExpenseRequest },
  "POST /api/expenses/:id/act": { body: ExpenseAct, response: ExpenseAfterAct },
  "GET /api/me/templates": { response: ExpenseTemplates },
  "POST /api/me/templates": { body: SaveExpenseTemplate, response: SavedExpenseTemplate },
  "DELETE /api/me/templates/:id": { response: z.object({ removed: z.string() }) },
  "POST /api/notifications/read": { body: MarkRead, response: Notifications },
  "GET /api/hr/options": { response: HrOptions },
  "GET /api/hr/me": { response: MyRecord },
  "GET /api/hr/people": { response: EmployeeList },
  "POST /api/hr/people": { body: NewEmployee, response: EmployeeRecord },
  "GET /api/hr/lines": { response: LinesView },
  "POST /api/hr/positions": { body: PositionInput, response: Position },
  "PUT /api/hr/positions/:id": { body: PositionInput, response: Position },
  "POST /api/hr/lines": { body: SetLine, response: LinePerson },
  "POST /api/hr/lines/end": { body: EndLine, response: LinePerson },
  "POST /api/hr/lines/move-team": { body: MoveTeam, response: z.object({ moved: z.array(z.string()), skipped: z.array(z.string()) }) },
  "POST /api/hr/acting": { body: ActingInput, response: ActingManager },
  "POST /api/hr/acting/:id/end": { response: ActingManager },
  "GET /api/hr/team": { response: MyTeam },
  "POST /api/hr/line-requests": { body: SetLine, response: LineRequest },
  "POST /api/hr/line-requests/:id/decide": { body: DecideLineRequest, response: LineRequest },
  "POST /api/hr/line-requests/:id/withdraw": { response: LineRequest },
  "GET /api/hr/people/:id": { response: EmployeeRecord },
  "PUT /api/hr/people/:id": { body: EmployeeDetails, response: EmployeeRecord },
  "POST /api/hr/people/:id/employment": { body: EmploymentChange, response: EmployeeRecord },
  "GET /api/hr/me/changes": { response: MyDetailChanges },
  "POST /api/hr/me/changes": { body: AskDetailChange, response: DetailChange },
  "POST /api/hr/me/changes/:id/withdraw": { response: DetailChange },
  "GET /api/hr/changes": { response: DetailChangeList },
  "POST /api/hr/changes/:id/decide": { body: DecideDetailChange, response: DetailChange },
  "GET /api/hr/people/:id/file": { response: PersonnelFile },
  "POST /api/hr/people/:id/contracts": { body: NewContract, response: Contract },
  "PUT /api/hr/contracts/:id": { body: ContractEdit, response: Contract },
  "POST /api/hr/contracts/:id/recommend": { body: RecommendRenewal, response: Contract },
  "GET /api/hr/contract-templates": { response: ContractTemplates },
  "POST /api/hr/contract-templates": { body: ContractTemplateInput, response: ContractTemplate },
  "PUT /api/hr/contract-templates/:id": { body: ContractTemplateInput, response: ContractTemplate },
  "GET /api/hr/contract-docs": { response: ContractDocList },
  "POST /api/hr/people/:id/contract-docs": { body: DraftContractDoc, response: ContractDoc },
  "POST /api/hr/people/:id/contract-docs/upload-signed": { response: ContractDoc },
  "GET /api/hr/contract-docs/:id": { response: ContractDoc },
  "PUT /api/hr/contract-docs/:id": { body: EditContractDoc, response: ContractDoc },
  "POST /api/hr/contract-docs/:id/attachment": { response: ContractDoc },
  "POST /api/hr/contract-docs/:id/submit": { response: ContractDoc },
  "POST /api/hr/contract-docs/:id/sign": { body: SignContractDoc, response: ContractDoc },
  "POST /api/hr/contract-docs/:id/cancel": { body: CancelContractDoc, response: ContractDoc },
  "POST /api/hr/contract-docs/:id/resend": { response: ContractDoc },
  "POST /api/hr/contract-docs/:id/paper": { response: ContractDoc },
  "GET /sign/api/:token": { response: PublicSigning },
  "POST /sign/api/:token": { body: SignContractDoc, response: PublicSigning },
  "GET /careers/api/:company": { response: CareersPage },
  "GET /careers/api/:company/:id": { response: CareersRole },
  "POST /careers/api/:company/:id/apply": { response: CareersApplied },
  "POST /api/hr/contracts/:id/renewal": { body: RenewalDecision, response: Contract },
  "POST /api/hr/contracts/:id/confirm-probation": { body: ConfirmProbation, response: Contract },
  /** The request body is the file itself (see DocumentUpload); send it with upload() in the web app. */
  "POST /api/hr/people/:id/documents": { response: EmployeeDocument },
  "POST /api/hr/documents/:id/verify": { response: EmployeeDocument },
  "POST /api/hr/documents/:id/remove": { response: EmployeeDocument },
  "GET /api/hr/due": { response: HrDue },
  "GET /api/hr/leave/me": { response: MyLeave },
  "POST /api/hr/leave/quote": { body: LeaveQuoteInput, response: LeaveQuote },
  "POST /api/hr/leave/requests": { body: NewLeaveRequest, response: LeaveRequest },
  "POST /api/hr/leave/requests/:id/withdraw": { response: LeaveRequest },
  "POST /api/hr/leave/requests/:id/cancel": { response: LeaveRequest },
  "POST /api/hr/leave/requests/:id/decide": { body: DecideLeave, response: LeaveRequest },
  "GET /api/hr/leave/approvals": { response: LeaveApprovals },
  "GET /api/hr/leave/calendar": { response: LeaveCalendar },
  "GET /api/hr/people/:id/leave": { response: PersonLeave },
  "POST /api/hr/people/:id/leave": { body: RecordLeave, response: LeaveRequest },
  "POST /api/hr/people/:id/leave/adjust": { body: LeaveAdjustment, response: PersonLeave },
  "GET /api/hr/leave/settings": { response: LeaveSettings },
  "PUT /api/hr/leave/types/:id": { body: LeaveTypeEdit, response: LeaveType },
  "POST /api/hr/leave/policies": { body: LeavePolicyInput, response: LeavePolicy },
  "PUT /api/hr/leave/policies/:id": { body: LeavePolicyInput, response: LeavePolicy },
  "POST /api/hr/leave/policies/:id/remove": { response: LeavePolicy },
  "POST /api/hr/leave/holidays": { body: NewHoliday, response: Holiday },
  "POST /api/hr/leave/holidays/:id/remove": { response: Holiday },
  "GET /api/hr/people/:id/lifecycle": { response: PersonLifecycle },
  "POST /api/hr/people/:id/onboarding": { body: StartOnboarding, response: Checklist },
  "POST /api/hr/people/:id/exit": { body: StartExit, response: Checklist },
  "POST /api/hr/checklists/:id/complete": { body: CloseChecklist, response: Checklist },
  "POST /api/hr/checklists/:id/cancel": { body: CloseChecklist, response: Checklist },
  "PUT /api/hr/tasks/:id": { body: TaskUpdate, response: ChecklistTask },
  "POST /api/hr/tasks/:id/assign": { body: AssignTask, response: ChecklistTask },
  "GET /api/hr/tasks/me": { response: MyTasks },
  "GET /api/hr/lifecycle": { response: LifecycleBoard },
  "POST /api/hr/people/:id/assets": { body: IssueAsset, response: AssetAssignment },
  "POST /api/hr/assets/:id/settle": { body: SettleAsset, response: AssetAssignment },
  "GET /api/hr/checklists/settings": { response: ChecklistSettings },
  "POST /api/hr/checklists/templates": { body: TemplateInput, response: ChecklistTemplate },
  "PUT /api/hr/checklists/templates/:id": { body: TemplateInput, response: ChecklistTemplate },
  "POST /api/hr/checklists/templates/:id/remove": { response: ChecklistTemplate },
  "GET /api/hr/people/:id/pay": { response: PersonPay },
  "POST /api/hr/people/:id/pay": { body: RecordPay, response: PersonPay },
  "POST /api/hr/people/:id/pay-changes": { body: ProposePay, response: HrApproval },
  "GET /api/hr/pay/settings": { response: PaySettings },
  "POST /api/hr/pay/bands": { body: BandInput, response: SalaryBand },
  "PUT /api/hr/pay/bands/:id": { body: BandInput, response: SalaryBand },
  "POST /api/hr/pay/bands/:id/remove": { response: SalaryBand },
  "GET /api/hr/payroll": { response: PayrollPreview },
  "POST /api/hr/payroll": { body: PreparePayroll, response: PayrollPreview },
  "GET /api/hr/approvals": { response: HrApprovals },
  "POST /api/hr/approvals/:id/decide": { body: DecideLeave, response: HrApproval },
  "POST /api/hr/approvals/:id/withdraw": { response: HrApproval },
  "GET /api/hr/vacancies": { response: VacancyList },
  "POST /api/hr/vacancies": { body: NewVacancy, response: Vacancy },
  "GET /api/hr/vacancies/:id": { response: Vacancy },
  "POST /api/hr/vacancies/:id/status": { body: VacancyStatusChange, response: Vacancy },
  "POST /api/hr/vacancies/:id/applications": { body: NewApplication, response: Application },
  "POST /api/hr/applications/:id/move": { body: MoveApplication, response: Application },
  "POST /api/hr/applications/:id/offers": { body: NewOffer, response: Offer },
  "POST /api/hr/offers/:id/respond": { body: OfferResponse, response: Offer },
  "POST /api/hr/applications/:id/hire": { body: Hire, response: EmployeeRecord },
  "PUT /api/hr/vacancies/:id/advert": { body: AdvertInput, response: Vacancy },
  "POST /api/hr/vacancies/:id/advert/down": { body: AdvertDown, response: Vacancy },
  "POST /api/hr/applications/:id/cv": { response: z.unknown() },
  "POST /api/hr/applications/:id/panel": { body: PanelInput, response: Application },
  "GET /api/hr/open-roles": { response: OpenRoles },
  "POST /api/hr/open-roles/:id/apply": { body: InternalApply, response: OpenRoles },
  "POST /api/hr/my-applications/:id/cv": { response: OpenRoles },
  "POST /api/hr/my-applications/:id/withdraw": { response: OpenRoles },
  "GET /api/hr/interviews": { response: MyInterviews },
  "POST /api/hr/interviews/:id": { body: ScoreInput, response: MyInterviews },
  "GET /api/hr/reviews/me": { response: MyReviews },
  "GET /api/hr/performance": { response: PerformanceBoard },
  "POST /api/hr/review-cycles": { body: NewCycle, response: ReviewCycle },
  "POST /api/hr/review-cycles/:id/close": { response: ReviewCycle },
  "POST /api/hr/people/:id/probation-reviews": { body: StartProbationReviews, response: z.object({ reviews: z.array(Review) }) },
  "GET /api/hr/people/:id/reviews": { response: z.object({ reviews: z.array(Review), goals: z.array(Goal), can: z.object({ startProbation: z.boolean() }) }) },
  "POST /api/hr/reviews/:id/self": { body: SelfReview, response: Review },
  "POST /api/hr/reviews/:id/manager": { body: ManagerReview, response: Review },
  "POST /api/hr/reviews/:id/acknowledge": { body: AcknowledgeReview, response: Review },
  "POST /api/hr/reviews/:id/cancel": { response: Review },
  "POST /api/hr/goals": { body: GoalInput, response: Goal },
  "PUT /api/hr/goals/:id": { body: GoalInput, response: Goal },
  "GET /api/hr/cases": { response: CaseList },
  "POST /api/hr/cases": { body: NewCase, response: CaseDetail },
  "GET /api/hr/cases/:id": { response: CaseDetail },
  "POST /api/hr/cases/:id/investigator": { body: AssignInvestigator, response: CaseDetail },
  "POST /api/hr/cases/:id/notes": { body: CaseNote, response: CaseDetail },
  "POST /api/hr/cases/:id/decide": { body: DecideCase, response: CaseDetail },
  "POST /api/hr/cases/:id/close": { response: CaseDetail },
  "GET /api/hr/attendance/me": { response: MyAttendance },
  "POST /api/hr/attendance/clock": { body: Clock, response: AttendanceEntry },
  "GET /api/hr/attendance": { response: AttendanceDay },
  "POST /api/hr/attendance/correct": { body: CorrectAttendance, response: AttendanceEntry },
  "POST /api/hr/attendance/import": { body: ImportAttendance, response: ImportResult },
  "PUT /api/hr/attendance/settings": { body: AttendanceSettingsInput, response: z.object({ ok: z.literal(true) }) },
  "GET /api/hr/training/me": { response: MyTraining },
  "GET /api/hr/training": { response: TrainingBoard },
  "GET /api/hr/people/:id/training": { response: PersonTraining },
  "POST /api/hr/training/needs": { body: NeedInput, response: Need },
  "POST /api/hr/training/needs/:id/decide": { body: DecideTraining, response: Need },
  "POST /api/hr/training/needs/:id/drop": { response: Need },
  "POST /api/hr/training/courses": { body: CourseInput, response: Course },
  "PUT /api/hr/training/courses/:id": { body: CourseInput, response: Course },
  "POST /api/hr/training/sessions": { body: SessionInput, response: Session },
  "PUT /api/hr/training/sessions/:id": { body: SessionInput, response: Session },
  "POST /api/hr/training/sessions/:id/book": { body: BookPeople, response: Session },
  "POST /api/hr/training/sessions/:id/nominate": { body: Nominate, response: Booking },
  "POST /api/hr/training/bookings/:id/decide": { body: DecideTraining, response: Booking },
  "POST /api/hr/training/bookings/:id/complete": { body: CompleteBooking, response: Booking },
  "POST /api/hr/training/bookings/:id/cancel": { response: Booking },
  "POST /api/hr/training/bookings/:id/certificate": { response: Booking },
  "GET /api/hr/dashboard": { response: HrDashboard },
  "GET /api/hr/reports/:key": { response: HrReport },
  "GET /api/procurement/options": { response: ProcOptions },
  "GET /api/procurement/home": { response: ProcHome },
  "GET /api/procurement/policy": { response: ProcPolicyView },
  "PUT /api/procurement/policy/:entityId": { body: ProcPolicy, response: ProcPolicyView },
  "GET /api/procurement/requisitions": { response: RequisitionList },
  "POST /api/procurement/requisitions": { body: RequisitionInput, response: Requisition },
  "GET /api/procurement/requisitions/:id": { response: Requisition },
  "PUT /api/procurement/requisitions/:id": { body: RequisitionInput, response: Requisition },
  "POST /api/procurement/requisitions/:id/submit": { response: Requisition },
  "POST /api/procurement/requisitions/:id/cancel": { response: Requisition },
  "GET /api/procurement/approvals": { response: ProcApprovals },
  "POST /api/procurement/approvals/:id/decide": { body: ProcDecide, response: ProcApproval },
  "POST /api/procurement/approvals/:id/withdraw": { response: ProcApproval },
  "GET /api/procurement/suppliers": { response: ProcSupplierList },
  "POST /api/procurement/suppliers": { body: NewProcSupplier, response: ProcSupplier },
  "PUT /api/procurement/suppliers/:id/vetting": { body: VettingInput, response: ProcSupplier },
  "POST /api/procurement/suppliers/:id/status": { body: SupplierStatusInput, response: ProcSupplier },
  "POST /api/procurement/suppliers/:id/confirm-bank": { response: ProcSupplier },
  "GET /api/procurement/events": { response: ProcEventList },
  "POST /api/procurement/events": { body: EventInput, response: ProcEvent },
  "GET /api/procurement/events/:id": { response: ProcEvent },
  "PUT /api/procurement/events/:id": { body: EventInput, response: ProcEvent },
  "POST /api/procurement/events/:id/open": { response: ProcEvent },
  "POST /api/procurement/events/:id/bids": { body: BidInput, response: ProcEvent },
  "POST /api/procurement/events/:id/close": { response: ProcEvent },
  "POST /api/procurement/events/:id/declare": { body: DeclareInput, response: ProcEvent },
  "POST /api/procurement/events/:id/score": { body: ProcScoreInput, response: ProcEvent },
  "POST /api/procurement/events/:id/recommend": { body: RecommendInput, response: ProcEvent },
  "POST /api/procurement/events/:id/cancel": { response: ProcEvent },
  "GET /api/procurement/frameworks": { response: ProcFrameworkList },
  "POST /api/procurement/frameworks": { body: FrameworkInput, response: ProcFramework },
  ...groupBudgetEndpoints,
  ...budgetMoveEndpoints,
  ...receivablesEndpoints,
  ...pettyPayrollEndpoints,
  ...taxPayablesEndpoints,
  ...ordersQuotesEndpoints,
  ...bankEndpoints,
  ...booksEndpoints,
  ...settingsEndpoints,
  ...peopleEndpoints,
  ...profileEndpoints,
  ...orgEndpoints,
  ...departmentEndpoints,
  ...ticketsCoreEndpoints,
  ...hrCostingEndpoints,
  ...hrStudyEndpoints,
  ...hrIntakeEndpoints,
  ...hrIdCardEndpoints,
  ...integrationsEndpoints,
  ...aiEndpoints,
  ...inventoryEndpoints,
  ...projectsEndpoints,
  ...TimesheetRoutes,
} as const;
export type Endpoint = keyof typeof endpoints;

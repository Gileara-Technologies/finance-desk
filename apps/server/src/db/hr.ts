// Drizzle's view of the HR tables (migrations/0028_hr_people.sql). The SQL migrations stay the
// source of truth for the database; this file gives typed queries over the same tables.
import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const employeeIds = sqliteTable("employee_ids", {
  year: text("year").primaryKey(),
  last: integer("last").notNull(),
});

export const employees = sqliteTable("employees", {
  id: text("id").primaryKey(),
  emailNorm: text("email_norm").unique(),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  otherNames: text("other_names").notNull().default(""),
  preferredName: text("preferred_name").notNull().default(""),
  workEmail: text("work_email").notNull().default(""),
  workPhone: text("work_phone").notNull().default(""),
  formerIds: text("former_ids").notNull().default("[]"),
  status: text("status", { enum: ["active", "left"] }).notNull().default("active"),
  joinedOn: text("joined_on").notNull(),
  leftOn: text("left_on"),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const employment = sqliteTable(
  "employment",
  {
    id: text("id").primaryKey(),
    employeeId: text("employee_id").notNull(),
    effectiveFrom: text("effective_from").notNull(),
    entityId: text("entity_id").notNull(),
    orgUnitId: text("org_unit_id"),
    departmentCode: text("department_code"),
    jobTitle: text("job_title").notNull(),
    category: text("category", { enum: ["permanent", "fixed_term", "probation", "contract", "intern", "national_service", "casual"] }).notNull(),
    workLocation: text("work_location").notNull().default(""),
    positionId: text("position_id"),
    reason: text("reason").notNull().default(""),
    recordedBy: text("recorded_by").notNull(),
    recordedAt: text("recorded_at").notNull(),
  },
  (t) => [index("employment_employee").on(t.employeeId, t.effectiveFrom)],
);

/** Tables the shared core made, read by HR. */
export const departments = sqliteTable("departments", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  active: integer("active").notNull(),
  sort: integer("sort").notNull(),
});

export const orgUnits = sqliteTable("org_units", {
  id: text("id").primaryKey(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  entityId: text("entity_id").notNull(),
  classification: text("classification").notNull(),
  active: integer("active").notNull(),
});

/** A line names the staff record where there is one, and the sign-in where there is one (0036). */
export const reportingLines = sqliteTable("reporting_lines", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id"),
  emailNorm: text("email_norm"),
  managerEmployeeId: text("manager_employee_id"),
  managerNorm: text("manager_norm"),
  line: text("line", { enum: ["operational", "functional"] }).notNull(),
  functionName: text("function_name").notNull().default(""),
  startsOn: text("starts_on").notNull(),
  endsOn: text("ends_on"),
  reason: text("reason").notNull().default(""),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
});

export const positions = sqliteTable("positions", {
  id: text("id").primaryKey(),
  entityId: text("entity_id").notNull(),
  title: text("title").notNull(),
  grade: text("grade").notNull().default(""),
  departmentCode: text("department_code"),
  orgUnitId: text("org_unit_id"),
  reportsTo: text("reports_to"),
  description: text("description").notNull().default(""),
  active: integer("active").notNull().default(1),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const actingManagers = sqliteTable("acting_managers", {
  id: text("id").primaryKey(),
  managerNorm: text("manager_norm").notNull(),
  actingNorm: text("acting_norm").notNull(),
  startsOn: text("starts_on").notNull(),
  lastDay: text("last_day").notNull(),
  reason: text("reason").notNull().default(""),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
  endedBy: text("ended_by"),
  endedAt: text("ended_at"),
});

export const lineRequests = sqliteTable("line_requests", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull(),
  line: text("line", { enum: ["operational", "functional"] }).notNull(),
  managerEmployeeId: text("manager_employee_id").notNull(),
  functionName: text("function_name").notNull().default(""),
  startsOn: text("starts_on").notNull(),
  reason: text("reason").notNull(),
  status: text("status", { enum: ["pending", "approved", "declined", "withdrawn"] }).notNull().default("pending"),
  requestedBy: text("requested_by").notNull(),
  requestedAt: text("requested_at").notNull(),
  decidedBy: text("decided_by"),
  decidedAt: text("decided_at"),
  decisionNote: text("decision_note").notNull().default(""),
});

export const users = sqliteTable("users", {
  emailNorm: text("email_norm").primaryKey(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  active: integer("active").notNull(),
});

export const detailChanges = sqliteTable("employee_detail_changes", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull(),
  requestedBy: text("requested_by").notNull(),
  beforeValues: text("before_values").notNull(),
  proposed: text("proposed").notNull(),
  note: text("note").notNull().default(""),
  status: text("status", { enum: ["pending", "approved", "declined", "withdrawn"] }).notNull().default("pending"),
  decidedBy: text("decided_by"),
  decidedAt: text("decided_at"),
  decisionNote: text("decision_note").notNull().default(""),
  createdAt: text("created_at").notNull(),
});

export const moduleRoles = sqliteTable("module_roles", {
  emailNorm: text("email_norm").notNull(),
  entityId: text("entity_id").notNull(),
  module: text("module").notNull(),
  role: text("role").notNull(),
});

export const contracts = sqliteTable("employee_contracts", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull(),
  type: text("type", { enum: ["permanent", "fixed_term", "internship", "national_service", "consultancy", "casual"] }).notNull(),
  reference: text("reference").notNull().default(""),
  startsOn: text("starts_on").notNull(),
  endsOn: text("ends_on"),
  probationMonths: integer("probation_months").notNull().default(0),
  probationConfirmedOn: text("probation_confirmed_on"),
  probationConfirmedBy: text("probation_confirmed_by"),
  renewal: text("renewal", { enum: ["undecided", "renew", "end"] }).notNull().default("undecided"),
  renewalNote: text("renewal_note").notNull().default(""),
  recommendation: text("recommendation", { enum: ["renew", "end"] }),
  recommendationNote: text("recommendation_note").notNull().default(""),
  recommendedBy: text("recommended_by"),
  recommendedAt: text("recommended_at"),
  notes: text("notes").notNull().default(""),
  recordedBy: text("recorded_by").notNull(),
  recordedAt: text("recorded_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const documents = sqliteTable("employee_documents", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull(),
  contractId: text("contract_id"),
  category: text("category", { enum: ["contract", "offer_letter", "identification", "certificate", "cv", "reference", "medical", "policy", "other"] }).notNull(),
  title: text("title").notNull(),
  tier: text("tier", { enum: ["standard", "manager_hr", "hr_admin", "restricted"] }).notNull(),
  expiresOn: text("expires_on"),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  size: integer("size").notNull(),
  sha256: text("sha256").notNull(),
  objectKey: text("object_key").notNull(),
  uploadedBy: text("uploaded_by").notNull(),
  uploadedAt: text("uploaded_at").notNull(),
  verifiedBy: text("verified_by"),
  verifiedAt: text("verified_at"),
  removedBy: text("removed_by"),
  removedAt: text("removed_at"),
  courseId: text("course_id"),
});

export const alertsSent = sqliteTable("hr_alerts_sent", {
  key: text("key").primaryKey(),
  sentAt: text("sent_at").notNull(),
});

export const leaveTypes = sqliteTable("leave_types", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  paid: integer("paid", { mode: "boolean" }).notNull(),
  tracked: integer("tracked", { mode: "boolean" }).notNull(),
  needsDocument: integer("needs_document", { mode: "boolean" }).notNull(),
  countsWeekends: integer("counts_weekends", { mode: "boolean" }).notNull(),
  days: real("days").notNull(),
  active: integer("active", { mode: "boolean" }).notNull(),
  sort: integer("sort").notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const leavePolicies = sqliteTable("leave_policies", {
  id: text("id").primaryKey(),
  typeId: text("type_id").notNull(),
  entityId: text("entity_id"),
  category: text("category"),
  days: real("days").notNull(),
  accrual: text("accrual", { enum: ["yearly", "monthly"] }).notNull(),
  carryOverMax: real("carry_over_max").notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const leaveLedger = sqliteTable("leave_ledger", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull(),
  typeId: text("type_id").notNull(),
  year: integer("year").notNull(),
  kind: text("kind", { enum: ["accrual", "adjustment", "carry_in", "carry_out", "expiry", "taken", "returned"] }).notNull(),
  days: real("days").notNull(),
  note: text("note").notNull(),
  requestId: text("request_id"),
  entryKey: text("entry_key"),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
});

export const holidays = sqliteTable("holidays", {
  id: text("id").primaryKey(),
  day: text("day").notNull(),
  name: text("name").notNull(),
  entityId: text("entity_id"),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
});

export const leaveRequests = sqliteTable("leave_requests", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull(),
  typeId: text("type_id").notNull(),
  startsOn: text("starts_on").notNull(),
  endsOn: text("ends_on").notNull(),
  startHalf: integer("start_half", { mode: "boolean" }).notNull(),
  endHalf: integer("end_half", { mode: "boolean" }).notNull(),
  days: real("days").notNull(),
  year: integer("year").notNull(),
  note: text("note").notNull(),
  covering: text("covering").notNull(),
  status: text("status", { enum: ["pending", "approved", "declined", "withdrawn", "cancelled"] }).notNull(),
  chainTitle: text("chain_title").notNull(),
  steps: text("steps").notNull(),
  step: integer("step"),
  requestedBy: text("requested_by").notNull(),
  createdAt: text("created_at").notNull(),
  decidedAt: text("decided_at"),
  decisionNote: text("decision_note").notNull(),
});

export const checklistTemplates = sqliteTable("hr_checklist_templates", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: ["onboarding", "exit"] }).notNull(),
  entityId: text("entity_id"),
  title: text("title").notNull(),
  detail: text("detail").notNull(),
  owner: text("owner").notNull(),
  dueDays: integer("due_days").notNull(),
  sort: integer("sort").notNull(),
  active: integer("active", { mode: "boolean" }).notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const checklists = sqliteTable("hr_checklists", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull(),
  kind: text("kind", { enum: ["onboarding", "exit"] }).notNull(),
  entityId: text("entity_id").notNull(),
  anchorOn: text("anchor_on").notNull(),
  reason: text("reason").notNull(),
  note: text("note").notNull(),
  status: text("status", { enum: ["open", "completed", "cancelled"] }).notNull(),
  startedBy: text("started_by").notNull(),
  startedAt: text("started_at").notNull(),
  closedBy: text("closed_by"),
  closedAt: text("closed_at"),
  closeNote: text("close_note").notNull(),
});

export const checklistTasks = sqliteTable("hr_checklist_tasks", {
  id: text("id").primaryKey(),
  checklistId: text("checklist_id").notNull(),
  templateId: text("template_id"),
  title: text("title").notNull(),
  detail: text("detail").notNull(),
  owner: text("owner").notNull(),
  assignee: text("assignee"),
  dueOn: text("due_on").notNull(),
  status: text("status", { enum: ["not_started", "in_progress", "completed", "blocked", "waived"] }).notNull(),
  note: text("note").notNull(),
  sort: integer("sort").notNull(),
  doneBy: text("done_by"),
  doneAt: text("done_at"),
  updatedBy: text("updated_by").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const assetAssignments = sqliteTable("hr_asset_assignments", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull(),
  fixedAssetId: text("fixed_asset_id"),
  item: text("item").notNull(),
  serial: text("serial").notNull(),
  issuedOn: text("issued_on").notNull(),
  conditionOut: text("condition_out").notNull(),
  expectedReturnOn: text("expected_return_on"),
  status: text("status", { enum: ["held", "returned", "lost", "written_off"] }).notNull(),
  settledOn: text("settled_on"),
  conditionIn: text("condition_in").notNull(),
  settleNote: text("settle_note").notNull(),
  issuedBy: text("issued_by").notNull(),
  issuedAt: text("issued_at").notNull(),
  settledBy: text("settled_by"),
  settledAt: text("settled_at"),
});

/** Finance's fixed asset register, read by HR to issue equipment. */
export const fixedAssets = sqliteTable("fixed_assets", {
  id: text("id").primaryKey(),
  entityId: text("entity_id").notNull(),
  name: text("name").notNull(),
  serial: text("serial").notNull(),
  disposedOn: text("disposed_on"),
});

export const hrFlows = sqliteTable("hr_flows", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: ["pay_change", "vacancy", "offer", "probation", "disciplinary", "contract"] }).notNull(),
  recordId: text("record_id").notNull(),
  entityId: text("entity_id").notNull(),
  employeeId: text("employee_id"),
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

export const salaryBands = sqliteTable("salary_bands", {
  id: text("id").primaryKey(),
  entityId: text("entity_id"),
  grade: text("grade").notNull(),
  minPesewas: integer("min_pesewas").notNull(),
  midPesewas: integer("mid_pesewas").notNull(),
  maxPesewas: integer("max_pesewas").notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const compensation = sqliteTable("compensation", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull(),
  effectiveFrom: text("effective_from").notNull(),
  grade: text("grade").notNull(),
  basicPesewas: integer("basic_pesewas").notNull(),
  allowances: text("allowances").notNull(),
  currency: text("currency").notNull(),
  frequency: text("frequency").notNull(),
  reason: text("reason").notNull(),
  payChangeId: text("pay_change_id"),
  recordedBy: text("recorded_by").notNull(),
  recordedAt: text("recorded_at").notNull(),
});

export const payChanges = sqliteTable("pay_changes", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull(),
  entityId: text("entity_id").notNull(),
  kind: text("kind", { enum: ["increase", "promotion", "adjustment", "correction"] }).notNull(),
  before: text("before"),
  grade: text("grade").notNull(),
  basicPesewas: integer("basic_pesewas").notNull(),
  allowances: text("allowances").notNull(),
  effectiveFrom: text("effective_from").notNull(),
  reason: text("reason").notNull(),
  outsideBand: integer("outside_band", { mode: "boolean" }).notNull(),
  status: text("status", { enum: ["pending", "approved", "declined", "withdrawn"] }).notNull(),
  flowId: text("flow_id"),
  requestedBy: text("requested_by").notNull(),
  createdAt: text("created_at").notNull(),
  decidedAt: text("decided_at"),
  payrollMonth: text("payroll_month"),
});

export const payeBands = sqliteTable("paye_bands", {
  id: text("id").primaryKey(),
  effectiveFrom: text("effective_from").notNull(),
  bands: text("bands").notNull(),
  note: text("note").notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const payrollDrafts = sqliteTable("payroll_drafts", {
  id: text("id").primaryKey(),
  entityId: text("entity_id").notNull(),
  month: text("month").notNull(),
  lines: text("lines").notNull(),
  totals: text("totals").notNull(),
  warnings: text("warnings").notNull(),
  preparedBy: text("prepared_by").notNull(),
  preparedAt: text("prepared_at").notNull(),
});

/** The vault's records, read by payroll for TIN and SSNIT numbers. */
export const restrictedRecords = sqliteTable("restricted_records", {
  emailNorm: text("email_norm").primaryKey(),
  data: text("data").notNull(),
});

// Step 6: recruitment and performance (migrations/0034_hr_recruit_reviews.sql).

export const vacancies = sqliteTable("vacancies", {
  id: text("id").primaryKey(),
  entityId: text("entity_id").notNull(),
  departmentCode: text("department_code"),
  jobTitle: text("job_title").notNull(),
  category: text("category").notNull(),
  grade: text("grade").notNull().default(""),
  headcount: integer("headcount").notNull().default(1),
  budgeted: integer("budgeted").notNull().default(1),
  salaryMinPesewas: integer("salary_min_pesewas"),
  salaryMaxPesewas: integer("salary_max_pesewas"),
  description: text("description").notNull().default(""),
  reason: text("reason").notNull().default(""),
  hiringManager: text("hiring_manager").notNull(),
  closesOn: text("closes_on"),
  status: text("status", { enum: ["pending", "open", "on_hold", "filled", "cancelled", "declined"] }).notNull().default("pending"),
  filled: integer("filled").notNull().default(0),
  flowId: text("flow_id"),
  requestedBy: text("requested_by").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  positionId: text("position_id"),
  requirements: text("requirements").notNull().default(""),
  internalFirst: integer("internal_first").notNull().default(0),
  advertStatus: text("advert_status", { enum: ["none", "draft", "published", "down"] }).notNull().default("none"),
  advertSummary: text("advert_summary").notNull().default(""),
  advertDuties: text("advert_duties").notNull().default(""),
  advertRequirements: text("advert_requirements").notNull().default(""),
  advertHowToApply: text("advert_how_to_apply").notNull().default(""),
  advertLocation: text("advert_location").notNull().default(""),
  internalUntil: text("internal_until"),
  publishedAt: text("published_at"),
  publishedBy: text("published_by"),
  advertDownNote: text("advert_down_note").notNull().default(""),
});

export const candidates = sqliteTable("candidates", {
  id: text("id").primaryKey(),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  email: text("email").notNull().default(""),
  phone: text("phone").notNull().default(""),
  source: text("source").notNull().default(""),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
  employeeId: text("employee_id"),
});

export const applications = sqliteTable("applications", {
  id: text("id").primaryKey(),
  vacancyId: text("vacancy_id").notNull(),
  candidateId: text("candidate_id").notNull(),
  stage: text("stage", { enum: ["applied", "screening", "interview", "assessment", "offer", "hired", "rejected", "withdrawn"] }).notNull().default("applied"),
  rating: integer("rating"),
  employeeId: text("employee_id"),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  channel: text("channel", { enum: ["added", "internal", "careers"] }).notNull().default("added"),
  note: text("note").notNull().default(""),
  cvKey: text("cv_key"),
  cvName: text("cv_name").notNull().default(""),
  cvType: text("cv_type").notNull().default(""),
  cvSize: integer("cv_size").notNull().default(0),
  consentAt: text("consent_at"),
  contractDocId: text("contract_doc_id"),
});

export const interviewScores = sqliteTable("interview_scores", {
  id: text("id").primaryKey(),
  applicationId: text("application_id").notNull(),
  interviewer: text("interviewer").notNull(),
  interviewerNorm: text("interviewer_norm").notNull(),
  interviewOn: text("interview_on"),
  score: integer("score"),
  recommendation: text("recommendation", { enum: ["hire", "maybe", "no"] }),
  notes: text("notes").notNull().default(""),
  submittedAt: text("submitted_at"),
  namedBy: text("named_by").notNull(),
  namedAt: text("named_at").notNull(),
});

export const applicationEvents = sqliteTable("application_events", {
  id: text("id").primaryKey(),
  applicationId: text("application_id").notNull(),
  stage: text("stage").notNull(),
  note: text("note").notNull().default(""),
  byEmail: text("by_email").notNull(),
  at: text("at").notNull(),
});

export const offers = sqliteTable("offers", {
  id: text("id").primaryKey(),
  applicationId: text("application_id").notNull(),
  grade: text("grade").notNull().default(""),
  basicPesewas: integer("basic_pesewas").notNull(),
  allowances: text("allowances").notNull().default("[]"),
  startsOn: text("starts_on").notNull(),
  outsideBand: integer("outside_band").notNull().default(0),
  status: text("status", { enum: ["pending", "approved", "declined", "withdrawn", "accepted", "rejected"] }).notNull().default("pending"),
  flowId: text("flow_id"),
  note: text("note").notNull().default(""),
  requestedBy: text("requested_by").notNull(),
  createdAt: text("created_at").notNull(),
  respondedAt: text("responded_at"),
});

export const reviewCycles = sqliteTable("review_cycles", {
  id: text("id").primaryKey(),
  entityId: text("entity_id"),
  title: text("title").notNull(),
  kind: text("kind", { enum: ["mid_year", "annual"] }).notNull(),
  periodFrom: text("period_from").notNull(),
  periodTo: text("period_to").notNull(),
  selfDue: text("self_due").notNull(),
  managerDue: text("manager_due").notNull(),
  status: text("status", { enum: ["open", "closed"] }).notNull().default("open"),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
});

export const reviews = sqliteTable("reviews", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: ["mid_year", "annual", "probation_30", "probation_60", "probation_90"] }).notNull(),
  cycleId: text("cycle_id"),
  employeeId: text("employee_id").notNull(),
  reviewer: text("reviewer").notNull(),
  status: text("status", { enum: ["self", "manager", "acknowledge", "done", "cancelled"] }).notNull().default("self"),
  dueOn: text("due_on").notNull(),
  selfComments: text("self_comments").notNull().default(""),
  selfRating: integer("self_rating"),
  managerComments: text("manager_comments").notNull().default(""),
  rating: integer("rating"),
  recommendation: text("recommendation", { enum: ["confirm", "extend", "end"] }),
  employeeComment: text("employee_comment").notNull().default(""),
  selfAt: text("self_at"),
  managerAt: text("manager_at"),
  acknowledgedAt: text("acknowledged_at"),
  flowId: text("flow_id"),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
  trainingNeed: text("training_need").notNull().default(""),
});

export const goals = sqliteTable("goals", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull(),
  cycleId: text("cycle_id"),
  title: text("title").notNull(),
  detail: text("detail").notNull().default(""),
  weight: integer("weight").notNull().default(0),
  dueOn: text("due_on"),
  status: text("status", { enum: ["open", "met", "partly_met", "missed", "dropped"] }).notNull().default("open"),
  progress: text("progress").notNull().default(""),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

// Step 7: cases and attendance (migrations/0035_hr_cases_attendance.sql).

export const hrCases = sqliteTable("hr_cases", {
  id: text("id").primaryKey(),
  ref: text("ref").notNull(),
  kind: text("kind", { enum: ["disciplinary", "grievance", "harassment", "whistleblower"] }).notNull(),
  entityId: text("entity_id").notNull(),
  subjectEmployeeId: text("subject_employee_id"),
  raisedBy: text("raised_by").notNull(),
  anonymous: integer("anonymous").notNull().default(0),
  title: text("title").notNull(),
  summary: text("summary").notNull(),
  investigator: text("investigator"),
  status: text("status", { enum: ["open", "investigating", "awaiting_approval", "decided", "closed"] }).notNull().default("open"),
  outcomeKind: text("outcome_kind", { enum: ["no_case", "resolved", "advice", "warning", "final_warning", "suspension", "dismissal"] }),
  outcome: text("outcome").notNull().default(""),
  flowId: text("flow_id"),
  decidedAt: text("decided_at"),
  closedAt: text("closed_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const hrCaseNotes = sqliteTable("hr_case_notes", {
  id: text("id").primaryKey(),
  caseId: text("case_id").notNull(),
  note: text("note").notNull(),
  byEmail: text("by_email").notNull(),
  at: text("at").notNull(),
});

export const attendanceSettings = sqliteTable("attendance_settings", {
  id: text("id").primaryKey(),
  entityId: text("entity_id"),
  workStart: text("work_start").notNull(),
  workEnd: text("work_end").notNull(),
  graceMinutes: integer("grace_minutes").notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const attendance = sqliteTable("attendance", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull(),
  day: text("day").notNull(),
  clockIn: text("clock_in"),
  clockOut: text("clock_out"),
  late: integer("late").notNull().default(0),
  source: text("source", { enum: ["self", "hr", "import"] }).notNull().default("self"),
  note: text("note").notNull().default(""),
  original: text("original"),
  correctedBy: text("corrected_by"),
  correctedAt: text("corrected_at"),
  updatedAt: text("updated_at").notNull(),
});

/** Contract documents (0037 + 0051): role-based templates, signable docs/NDAs, attachments, signing links. */
export const contractTemplates = sqliteTable("contract_templates", {
  id: text("id").primaryKey(),
  entityId: text("entity_id"),
  kind: text("kind", { enum: ["new", "renewal", "amendment", "termination", "nda", "policy", "agreement"] }).notNull(),
  contractType: text("contract_type", { enum: ["permanent", "fixed_term", "internship", "national_service", "consultancy", "casual"] }),
  roleType: text("role_type").notNull().default(""),
  title: text("title").notNull(),
  body: text("body").notNull(),
  fillableFields: text("fillable_fields").notNull().default("[]"),
  signatoryOffice: text("signatory_office").notNull().default("company_md"),
  active: integer("active").notNull().default(1),
  updatedBy: text("updated_by").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const contractDocuments = sqliteTable("contract_documents", {
  id: text("id").primaryKey(),
  reference: text("reference").notNull(),
  employeeId: text("employee_id").notNull(),
  entityId: text("entity_id").notNull(),
  kind: text("kind", { enum: ["new", "renewal", "amendment", "termination", "nda", "policy", "agreement"] }).notNull(),
  templateId: text("template_id"),
  roleType: text("role_type").notNull().default(""),
  title: text("title").notNull(),
  body: text("body").notNull(),
  terms: text("terms").notNull().default("{}"),
  fillableFields: text("fillable_fields").notNull().default("[]"),
  filledValues: text("filled_values").notNull().default("{}"),
  attachmentKey: text("attachment_key"),
  attachmentName: text("attachment_name").notNull().default(""),
  attachmentType: text("attachment_type").notNull().default(""),
  attachmentSize: integer("attachment_size").notNull().default(0),
  previousContractId: text("previous_contract_id"),
  contractId: text("contract_id"),
  status: text("status", { enum: ["draft", "approval", "signing", "signed", "cancelled"] }).notNull().default("draft"),
  flowId: text("flow_id"),
  lastDecision: text("last_decision").notNull().default(""),
  signatoryOffice: text("signatory_office").notNull().default("company_md"),
  signatoryEmail: text("signatory_email"),
  signatoryName: text("signatory_name").notNull().default(""),
  employeeSignedAt: text("employee_signed_at"),
  employeeSignedName: text("employee_signed_name").notNull().default(""),
  employeeSignature: text("employee_signature").notNull().default(""),
  employeeSignedByLink: integer("employee_signed_by_link").notNull().default(0),
  companySignedAt: text("company_signed_at"),
  companySignedBy: text("company_signed_by"),
  companySignature: text("company_signature").notNull().default(""),
  signedOn: text("signed_on"),
  documentId: text("document_id"),
  paperReason: text("paper_reason").notNull().default(""),
  cancelReason: text("cancel_reason").notNull().default(""),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  offerId: text("offer_id"),
});

export const signingLinks = sqliteTable("signing_links", {
  tokenHash: text("token_hash").primaryKey(),
  documentId: text("document_id").notNull(),
  email: text("email").notNull(),
  expiresAt: text("expires_at").notNull(),
  usedAt: text("used_at"),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
});

export const hrCounters = sqliteTable("hr_counters", {
  key: text("key").primaryKey(),
  last: integer("last").notNull(),
});

// 0.17 step 4: capacity development (migration 0039).

export const trainingCourses = sqliteTable("training_courses", {
  id: text("id").primaryKey(),
  entityId: text("entity_id"),
  title: text("title").notNull(),
  provider: text("provider", { enum: ["internal", "external"] }).notNull().default("internal"),
  providerName: text("provider_name").notNull().default(""),
  description: text("description").notNull().default(""),
  mandatoryFor: text("mandatory_for", { enum: ["none", "company", "department", "position"] }).notNull().default("none"),
  mandatoryDepartment: text("mandatory_department"),
  mandatoryPositionId: text("mandatory_position_id"),
  validMonths: integer("valid_months"),
  scopeUnitId: text("scope_unit_id"),
  scopeEmployeeId: text("scope_employee_id"),
  link: text("link").notNull().default(""),
  selfPaced: integer("self_paced").notNull().default(0),
  active: integer("active").notNull().default(1),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const trainingNeeds = sqliteTable("training_needs", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull(),
  title: text("title").notNull(),
  kind: text("kind", { enum: ["skill", "compliance", "development"] }).notNull(),
  priority: text("priority", { enum: ["low", "medium", "high"] }).notNull().default("medium"),
  targetOn: text("target_on"),
  detail: text("detail").notNull().default(""),
  courseId: text("course_id"),
  source: text("source", { enum: ["self", "manager", "hr", "review"] }).notNull(),
  reviewId: text("review_id"),
  status: text("status", { enum: ["raised", "agreed", "declined", "planned", "done", "dropped"] }).notNull().default("raised"),
  raisedBy: text("raised_by").notNull(),
  decidedBy: text("decided_by"),
  decidedAt: text("decided_at"),
  decisionNote: text("decision_note").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const trainingSessions = sqliteTable("training_sessions", {
  id: text("id").primaryKey(),
  courseId: text("course_id").notNull(),
  startsOn: text("starts_on").notNull(),
  endsOn: text("ends_on").notNull(),
  times: text("times").notNull().default(""),
  place: text("place").notNull().default(""),
  link: text("link").notNull().default(""),
  capacity: integer("capacity"),
  facilitator: text("facilitator").notNull().default(""),
  status: text("status", { enum: ["scheduled", "done", "cancelled"] }).notNull().default("scheduled"),
  notes: text("notes").notNull().default(""),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const trainingBookings = sqliteTable("training_bookings", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").notNull(),
  employeeId: text("employee_id").notNull(),
  needId: text("need_id"),
  status: text("status", { enum: ["nominated", "booked", "declined", "cancelled", "attended", "absent"] }).notNull(),
  outcome: text("outcome", { enum: ["passed", "failed", "completed"] }),
  outcomeNote: text("outcome_note").notNull().default(""),
  completedOn: text("completed_on"),
  certificateDocumentId: text("certificate_document_id"),
  note: text("note").notNull().default(""),
  nominatedBy: text("nominated_by").notNull(),
  decidedBy: text("decided_by"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

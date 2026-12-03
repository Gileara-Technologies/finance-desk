// Centra HR, step 6: recruitment and performance (docs/HR-FRAMEWORK.md, 0.17 step 6).
import { z } from "zod";
import { EmploymentCategory } from "./hr";
import { Allowance, Money } from "./hr-pay";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-03");
const optionalDate = z.union([z.literal(""), date]).optional().nullable().transform((v) => v || null);
const optionalMoney = z.union([z.literal(""), Money]).optional().nullable().transform((v) => v || null);
const text = (max: number) => z.string().trim().max(max).optional().default("");

// Recruitment

export const VacancyStatus = z.enum(["pending", "open", "on_hold", "filled", "cancelled", "declined"]);
export type VacancyStatus = z.infer<typeof VacancyStatus>;
export const VACANCY_STATUS_LABEL: Record<VacancyStatus, string> = { pending: "Waiting for approval", open: "Open", on_hold: "On hold", filled: "Filled", cancelled: "Cancelled", declined: "Declined" };

export const Stage = z.enum(["applied", "screening", "interview", "assessment", "offer", "hired", "rejected", "withdrawn"]);
export type Stage = z.infer<typeof Stage>;
export const STAGE_LABEL: Record<Stage, string> = { applied: "Applied", screening: "Screening", interview: "Interview", assessment: "Assessment", offer: "Offer", hired: "Hired", rejected: "Not taken forward", withdrawn: "Withdrew" };
/** The stages a candidate moves through, in order. */
export const PIPELINE: Stage[] = ["applied", "screening", "interview", "assessment", "offer", "hired"];

export const OfferStatus = z.enum(["pending", "approved", "declined", "withdrawn", "accepted", "rejected"]);
export type OfferStatus = z.infer<typeof OfferStatus>;
export const OFFER_STATUS_LABEL: Record<OfferStatus, string> = { pending: "Waiting for approval", approved: "Approved, with the candidate", declined: "Not approved", withdrawn: "Withdrawn", accepted: "Accepted", rejected: "Turned down" };

export const VacancySummary = z.object({
  id: z.string(),
  entityId: z.string(),
  entityName: z.string(),
  departmentCode: z.string().nullable(),
  jobTitle: z.string(),
  category: z.string(),
  grade: z.string(),
  headcount: z.number(),
  filled: z.number(),
  budgeted: z.boolean(),
  status: VacancyStatus,
  hiringManager: z.string(),
  hiringManagerName: z.string(),
  closesOn: z.string().nullable(),
  applications: z.number(),
  /** Counts of applications at each stage. */
  stages: z.record(z.string(), z.number()),
  requestedBy: z.string(),
  createdAt: z.string(),
});
export type VacancySummary = z.infer<typeof VacancySummary>;

/** GET /api/hr/vacancies */
export const VacancyList = z.object({
  vacancies: z.array(VacancySummary),
  /** Units where this person may ask for a vacancy. */
  canAsk: z.array(z.object({ id: z.string(), name: z.string() })),
});
export type VacancyList = z.infer<typeof VacancyList>;

export const Offer = z.object({
  id: z.string(),
  grade: z.string(),
  basic: z.string(),
  allowances: z.array(z.object({ name: z.string(), amount: z.string() })),
  gross: z.string(),
  startsOn: z.string(),
  outsideBand: z.boolean(),
  status: OfferStatus,
  flowId: z.string().nullable(),
  note: z.string(),
  requestedBy: z.string(),
  createdAt: z.string(),
  respondedAt: z.string().nullable(),
});
export type Offer = z.infer<typeof Offer>;

export const Application = z.object({
  id: z.string(),
  candidateId: z.string(),
  name: z.string(),
  email: z.string(),
  phone: z.string(),
  source: z.string(),
  stage: Stage,
  rating: z.number().nullable(),
  employeeId: z.string().nullable(),
  events: z.array(z.object({ stage: Stage, note: z.string(), by: z.string(), at: z.string() })),
  offers: z.array(Offer),
  updatedAt: z.string(),
  can: z.object({ move: z.boolean(), offer: z.boolean(), respond: z.boolean(), hire: z.boolean() }),
});
export type Application = z.infer<typeof Application>;

/** GET /api/hr/vacancies/:id */
export const Vacancy = VacancySummary.extend({
  description: z.string(),
  reason: z.string(),
  salaryMin: z.string().nullable(),
  salaryMax: z.string().nullable(),
  flowId: z.string().nullable(),
  pipeline: z.array(Application),
  can: z.object({ edit: z.boolean(), addCandidates: z.boolean(), status: z.boolean() }),
});
export type Vacancy = z.infer<typeof Vacancy>;

/** POST /api/hr/vacancies: asks for a vacancy; it opens once the vacancy chain approves it. */
export const NewVacancy = z
  .object({
    entityId: z.string().min(1, "Choose the company or unit"),
    departmentCode: z.string().optional().nullable().transform((v) => v || null),
    jobTitle: z.string().trim().min(1, "Give the job title").max(120),
    category: EmploymentCategory,
    grade: text(20),
    headcount: z.coerce.number().int().min(1, "At least one").max(50),
    budgeted: z.boolean(),
    salaryMin: optionalMoney,
    salaryMax: optionalMoney,
    description: text(4000),
    reason: z.string().trim().min(1, "Say why the role is needed").max(1000),
    hiringManager: z.union([z.literal(""), z.string().trim().email("That email does not look right")]).optional().default(""),
    closesOn: optionalDate,
  })
  .refine((v) => !v.salaryMin || !v.salaryMax || Number(v.salaryMin) <= Number(v.salaryMax), { message: "The top of the range is below the bottom", path: ["salaryMax"] });
export type NewVacancy = z.input<typeof NewVacancy>;

/** POST /api/hr/vacancies/:id/status */
export const VacancyStatusChange = z.object({ status: z.enum(["open", "on_hold", "cancelled"]), note: text(300) });
export type VacancyStatusChange = z.input<typeof VacancyStatusChange>;

/** POST /api/hr/vacancies/:id/applications: a candidate applying, new or already known. */
export const NewApplication = z.object({
  firstName: z.string().trim().min(1, "Give the first name").max(60),
  lastName: z.string().trim().min(1, "Give the last name").max(60),
  email: z.union([z.literal(""), z.string().trim().email("That email does not look right")]).optional().default(""),
  phone: text(30),
  source: text(60),
  note: text(1000),
});
export type NewApplication = z.input<typeof NewApplication>;

/** POST /api/hr/applications/:id/move */
export const MoveApplication = z.object({ stage: Stage.exclude(["offer", "hired"]), rating: z.coerce.number().int().min(1).max(5).optional().nullable(), note: text(1000) });
export type MoveApplication = z.input<typeof MoveApplication>;

/** POST /api/hr/applications/:id/offers: goes through the offer chain. */
export const NewOffer = z.object({
  grade: text(20),
  basic: Money,
  allowances: z.array(Allowance).max(12).optional().default([]),
  startsOn: date,
  note: text(500),
});
export type NewOffer = z.input<typeof NewOffer>;

/** POST /api/hr/offers/:id/respond: what the candidate said. */
export const OfferResponse = z.object({ answer: z.enum(["accepted", "rejected"]), note: text(300) });
export type OfferResponse = z.input<typeof OfferResponse>;

/** POST /api/hr/applications/:id/hire: the employee record from an accepted offer. */
export const Hire = z.object({ email: z.union([z.literal(""), z.string().trim().email("That email does not look right")]).optional().default(""), workLocation: text(120) });
export type Hire = z.input<typeof Hire>;

// Performance

export const ReviewKind = z.enum(["mid_year", "annual", "probation_30", "probation_60", "probation_90"]);
export type ReviewKind = z.infer<typeof ReviewKind>;
export const REVIEW_KIND_LABEL: Record<ReviewKind, string> = { mid_year: "Mid-year review", annual: "Annual review", probation_30: "Probation, 30 days", probation_60: "Probation, 60 days", probation_90: "Probation, 90 days" };

export const ReviewStatus = z.enum(["self", "manager", "acknowledge", "done", "cancelled"]);
export type ReviewStatus = z.infer<typeof ReviewStatus>;
export const REVIEW_STATUS_LABEL: Record<ReviewStatus, string> = { self: "With the employee", manager: "With the reviewer", acknowledge: "Waiting for acknowledgement", done: "Done", cancelled: "Cancelled" };

export const Recommendation = z.enum(["confirm", "extend", "end"]);
export type Recommendation = z.infer<typeof Recommendation>;
export const RECOMMENDATION_LABEL: Record<Recommendation, string> = { confirm: "Confirm the appointment", extend: "Extend probation", end: "End the appointment" };

export const RATING_LABEL: Record<number, string> = { 1: "Well below expectations", 2: "Below expectations", 3: "Meets expectations", 4: "Exceeds expectations", 5: "Outstanding" };

export const Review = z.object({
  id: z.string(),
  kind: ReviewKind,
  cycleId: z.string().nullable(),
  cycleTitle: z.string().nullable(),
  employeeId: z.string(),
  employeeName: z.string(),
  entityName: z.string(),
  reviewer: z.string(),
  reviewerName: z.string(),
  status: ReviewStatus,
  dueOn: z.string(),
  selfComments: z.string(),
  selfRating: z.number().nullable(),
  managerComments: z.string(),
  rating: z.number().nullable(),
  recommendation: Recommendation.nullable(),
  employeeComment: z.string(),
  selfAt: z.string().nullable(),
  managerAt: z.string().nullable(),
  acknowledgedAt: z.string().nullable(),
  flowId: z.string().nullable(),
  /** The probation outcome's approval, when one was asked for. */
  flowStatus: z.string().nullable(),
  can: z.object({ self: z.boolean(), manager: z.boolean(), acknowledge: z.boolean(), cancel: z.boolean() }),
});
export type Review = z.infer<typeof Review>;

export const GoalStatus = z.enum(["open", "met", "partly_met", "missed", "dropped"]);
export type GoalStatus = z.infer<typeof GoalStatus>;
export const GOAL_STATUS_LABEL: Record<GoalStatus, string> = { open: "Open", met: "Met", partly_met: "Partly met", missed: "Missed", dropped: "Dropped" };

export const Goal = z.object({
  id: z.string(),
  employeeId: z.string(),
  employeeName: z.string(),
  cycleId: z.string().nullable(),
  title: z.string(),
  detail: z.string(),
  weight: z.number(),
  dueOn: z.string().nullable(),
  status: GoalStatus,
  progress: z.string(),
  createdBy: z.string(),
  updatedAt: z.string(),
  can: z.object({ edit: z.boolean() }),
});
export type Goal = z.infer<typeof Goal>;

/** GET /api/hr/reviews/me: this person's own reviews and goals, and the reviews they are to write. */
export const MyReviews = z.object({
  mine: z.array(Review),
  toReview: z.array(Review),
  goals: z.array(Goal),
  /** People this person manages, for setting their goals. */
  team: z.array(z.object({ id: z.string(), name: z.string() })),
  employeeId: z.string().nullable(),
});
export type MyReviews = z.infer<typeof MyReviews>;

export const ReviewCycle = z.object({
  id: z.string(),
  entityId: z.string().nullable(),
  entityName: z.string(),
  title: z.string(),
  kind: z.enum(["mid_year", "annual"]),
  periodFrom: z.string(),
  periodTo: z.string(),
  selfDue: z.string(),
  managerDue: z.string(),
  status: z.enum(["open", "closed"]),
  progress: z.object({ total: z.number(), self: z.number(), manager: z.number(), acknowledge: z.number(), done: z.number() }),
  /** Average rating of finished reviews, and how many had each rating. */
  ratings: z.record(z.string(), z.number()),
  can: z.object({ close: z.boolean() }),
});
export type ReviewCycle = z.infer<typeof ReviewCycle>;

/** GET /api/hr/performance: cycles, reviews in progress and probation reviews for HR. */
export const PerformanceBoard = z.object({
  cycles: z.array(ReviewCycle),
  open: z.array(Review),
  adminUnits: z.array(z.object({ id: z.string(), name: z.string() })),
  groupAdmin: z.boolean(),
});
export type PerformanceBoard = z.infer<typeof PerformanceBoard>;

/** POST /api/hr/review-cycles: starts a review for everyone in the company with a line manager. */
export const NewCycle = z
  .object({
    entityId: z.string().optional().nullable().transform((v) => v || null),
    title: z.string().trim().min(1, "Name the cycle").max(80),
    kind: z.enum(["mid_year", "annual"]),
    periodFrom: date,
    periodTo: date,
    selfDue: date,
    managerDue: date,
  })
  .refine((v) => v.periodFrom <= v.periodTo, { message: "The period ends before it starts", path: ["periodTo"] })
  .refine((v) => v.selfDue <= v.managerDue, { message: "The reviewer's date is before the employee's", path: ["managerDue"] });
export type NewCycle = z.input<typeof NewCycle>;

/** POST /api/hr/people/:id/probation-reviews: 30, 60 and 90 days from joining, with their line manager. */
export const StartProbationReviews = z.object({ reviewer: z.union([z.literal(""), z.string().trim().email()]).optional().default("") });
export type StartProbationReviews = z.input<typeof StartProbationReviews>;

/** POST /api/hr/reviews/:id/self */
export const SelfReview = z.object({ comments: z.string().trim().min(1, "Write your view of the period").max(4000), rating: z.coerce.number().int().min(1).max(5).optional().nullable() });
export type SelfReview = z.input<typeof SelfReview>;

/** POST /api/hr/reviews/:id/manager */
export const ManagerReview = z.object({ comments: z.string().trim().min(1, "Write your review").max(4000), rating: z.coerce.number().int().min(1, "Give a rating").max(5), recommendation: Recommendation.optional().nullable() });
export type ManagerReview = z.input<typeof ManagerReview>;

/** POST /api/hr/reviews/:id/acknowledge */
export const AcknowledgeReview = z.object({ comment: text(2000) });
export type AcknowledgeReview = z.input<typeof AcknowledgeReview>;

/** POST /api/hr/goals, PUT /api/hr/goals/:id */
export const GoalInput = z.object({
  employeeId: z.string().min(1),
  cycleId: z.string().optional().nullable().transform((v) => v || null),
  title: z.string().trim().min(1, "Name the goal").max(160),
  detail: text(2000),
  weight: z.coerce.number().int().min(0).max(100).optional().default(0),
  dueOn: optionalDate,
  status: GoalStatus.optional().default("open"),
  progress: text(2000),
});
export type GoalInput = z.input<typeof GoalInput>;

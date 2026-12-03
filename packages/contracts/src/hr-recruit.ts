// Centra HR, step 6: recruitment and performance (docs/HR-FRAMEWORK.md, 0.17 step 6).
import { z } from "zod";
import { EmploymentCategory } from "./hr";
import { ContractDocStatus } from "./hr-contracts";
import { ContractType, needsEndDate } from "./hr-files";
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

export const AdvertStatus = z.enum(["none", "draft", "published", "down"]);
export type AdvertStatus = z.infer<typeof AdvertStatus>;
export const ADVERT_STATUS_LABEL: Record<AdvertStatus, string> = { none: "No advert yet", draft: "Advert drafted", published: "Advertised", down: "Advert taken down" };

export const Channel = z.enum(["added", "internal", "careers"]);
export type Channel = z.infer<typeof Channel>;
export const CHANNEL_LABEL: Record<Channel, string> = { added: "Added by HR", internal: "Internal", careers: "Careers page" };

export const PanelRecommendation = z.enum(["hire", "maybe", "no"]);
export type PanelRecommendation = z.infer<typeof PanelRecommendation>;
export const PANEL_RECOMMENDATION_LABEL: Record<PanelRecommendation, string> = { hire: "Hire", maybe: "Not sure", no: "Don't hire" };

/** CVs: PDF or Word, up to 5 MB. */
export const CV_MAX_BYTES = 5 * 1024 * 1024;
export const CV_EXTENSIONS = ["pdf", "docx"];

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
  positionId: z.string().nullable(),
  internalFirst: z.boolean(),
  advertStatus: AdvertStatus,
  /** Showing now: published, open and not past its closing date. */
  advertLive: z.boolean(),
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
  /** For HR: the companies whose careers pages they look after, to put the roles on each website. */
  careersPages: z.array(z.object({ companyId: z.string(), company: z.string() })),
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
  channel: Channel,
  note: z.string(),
  /** An employee applying from inside Centra. */
  internalEmployeeId: z.string().nullable(),
  cv: z.object({ name: z.string(), size: z.number() }).nullable(),
  consentAt: z.string().nullable(),
  panel: z.array(
    z.object({
      id: z.string(),
      interviewer: z.string(),
      name: z.string(),
      interviewOn: z.string().nullable(),
      score: z.number().nullable(),
      recommendation: PanelRecommendation.nullable(),
      notes: z.string(),
      submittedAt: z.string().nullable(),
    }),
  ),
  /** The contract an accepted offer drafted, while it is signed. */
  contractDoc: z.object({ id: z.string(), reference: z.string(), status: ContractDocStatus }).nullable(),
  can: z.object({ move: z.boolean(), offer: z.boolean(), respond: z.boolean(), hire: z.boolean(), panel: z.boolean() }),
});
export type Application = z.infer<typeof Application>;

/** GET /api/hr/vacancies/:id */
export const Vacancy = VacancySummary.extend({
  description: z.string(),
  reason: z.string(),
  salaryMin: z.string().nullable(),
  salaryMax: z.string().nullable(),
  flowId: z.string().nullable(),
  requirements: z.string(),
  advert: z.object({
    summary: z.string(),
    duties: z.string(),
    requirements: z.string(),
    howToApply: z.string(),
    location: z.string(),
    internalUntil: z.string().nullable(),
    publishedAt: z.string().nullable(),
    publishedBy: z.string().nullable(),
    downNote: z.string(),
  }),
  /** The company's public careers page, where the advert shows after the inside-first date. */
  careersPath: z.string(),
  pipeline: z.array(Application),
  can: z.object({ edit: z.boolean(), addCandidates: z.boolean(), status: z.boolean(), advert: z.boolean() }),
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
    /** An existing position; empty asks for a new one, made when the request is approved. */
    positionId: z.string().optional().nullable().transform((v) => v || null),
    requirements: text(4000),
    /** Advertise inside the group first, before the careers page. */
    internalFirst: z.boolean().optional().default(false),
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

/**
 * POST /api/hr/applications/:id/hire: the employee record from an accepted offer, and the contract
 * the offer drafts, sent to the new hire to sign.
 */
export const Hire = z
  .object({
    email: z.union([z.literal(""), z.string().trim().email("That email does not look right")]).optional().default(""),
    workLocation: text(120),
    contractType: ContractType.optional().default("permanent"),
    endsOn: optionalDate,
    probationMonths: z.coerce.number().int().min(0).max(12).optional().default(6),
  })
  .refine((v) => !needsEndDate(v.contractType) || v.endsOn, { message: "Give the date this contract ends", path: ["endsOn"] });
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
  trainingNeed: z.string(),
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
export const ManagerReview = z.object({ comments: z.string().trim().min(1, "Write your review").max(4000), rating: z.coerce.number().int().min(1, "Give a rating").max(5), recommendation: Recommendation.optional().nullable(), trainingNeed: z.string().trim().max(500).optional().default("") });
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

// Adverts, Open roles, the careers page and the interview panel (0.17 step 3).

/** PUT /api/hr/vacancies/:id/advert: save the advert, and publish it if asked. */
export const AdvertInput = z.object({
  summary: z.string().trim().min(1, "Write a short summary of the role").max(1500),
  duties: text(4000),
  requirements: text(4000),
  howToApply: text(1000),
  location: text(120),
  /** Inside the group only until this day; empty shows it on the careers page at once. */
  internalUntil: optionalDate,
  publish: z.boolean().optional().default(false),
});
export type AdvertInput = z.input<typeof AdvertInput>;

/** POST /api/hr/vacancies/:id/advert/down */
export const AdvertDown = z.object({ note: text(300) });
export type AdvertDown = z.input<typeof AdvertDown>;

export const OpenRole = z.object({
  id: z.string(),
  companyId: z.string(),
  entityName: z.string(),
  jobTitle: z.string(),
  category: z.string(),
  location: z.string(),
  closesOn: z.string().nullable(),
  summary: z.string(),
  duties: z.string(),
  requirements: z.string(),
  howToApply: z.string(),
  publishedAt: z.string().nullable(),
  /** Still inside the group only, until this day. */
  internalUntil: z.string().nullable(),
  /** This person has applied already. */
  applied: z.boolean(),
});
export type OpenRole = z.infer<typeof OpenRole>;

export const MyApplication = z.object({
  id: z.string(),
  vacancyId: z.string(),
  jobTitle: z.string(),
  entityName: z.string(),
  /** In plain words: under consideration, offered, joined, or not taken forward. */
  status: z.string(),
  appliedAt: z.string(),
  hasCv: z.boolean(),
});
export type MyApplication = z.infer<typeof MyApplication>;

/** GET /api/hr/open-roles: published roles anyone in the group can apply for, and their applications. */
export const OpenRoles = z.object({ roles: z.array(OpenRole), mine: z.array(MyApplication), canApply: z.boolean() });
export type OpenRoles = z.infer<typeof OpenRoles>;

/** POST /api/hr/open-roles/:id/apply: an employee applying from inside Centra. The CV follows. */
export const InternalApply = z.object({ note: z.string().trim().min(1, "Say briefly why you are applying").max(2000) });
export type InternalApply = z.input<typeof InternalApply>;

/** POST /api/hr/applications/:id/panel: the interviewers HR names. */
export const PanelInput = z.object({
  interviewers: z.array(z.string().trim().email("One of the emails does not look right")).min(1, "Name at least one interviewer").max(8),
  interviewOn: optionalDate,
});
export type PanelInput = z.input<typeof PanelInput>;

/** POST /api/hr/interviews/:id: an interviewer's score and notes. */
export const ScoreInput = z.object({
  score: z.coerce.number().int().min(1, "Give a score").max(5),
  recommendation: PanelRecommendation,
  notes: z.string().trim().min(1, "Write your notes from the interview").max(4000),
});
export type ScoreInput = z.input<typeof ScoreInput>;

export const Interview = z.object({
  id: z.string(),
  applicationId: z.string(),
  candidate: z.string(),
  vacancyId: z.string(),
  jobTitle: z.string(),
  entityName: z.string(),
  interviewOn: z.string().nullable(),
  score: z.number().nullable(),
  recommendation: PanelRecommendation.nullable(),
  notes: z.string(),
  submittedAt: z.string().nullable(),
  hasCv: z.boolean(),
  /** The role's description and requirements, to interview against. */
  description: z.string(),
  requirements: z.string(),
});
export type Interview = z.infer<typeof Interview>;

/** GET /api/hr/interviews: the interviews this person is on the panel for. */
export const MyInterviews = z.object({ interviews: z.array(Interview) });
export type MyInterviews = z.infer<typeof MyInterviews>;

/** GET /careers/api/:company: a company's public careers page. */
export const CareersPage = z.object({
  companyId: z.string(),
  company: z.string(),
  roles: z.array(z.object({ id: z.string(), jobTitle: z.string(), category: z.string(), location: z.string(), closesOn: z.string().nullable(), summary: z.string() })),
});
export type CareersPage = z.infer<typeof CareersPage>;

/** GET /careers/api/:company/:id: one advert on the careers page. */
export const CareersRole = z.object({
  companyId: z.string(),
  company: z.string(),
  id: z.string(),
  jobTitle: z.string(),
  category: z.string(),
  location: z.string(),
  closesOn: z.string().nullable(),
  summary: z.string(),
  duties: z.string(),
  requirements: z.string(),
  howToApply: z.string(),
});
export type CareersRole = z.infer<typeof CareersRole>;

/**
 * POST /careers/api/:company/:id/apply, sent as a form with the CV as the `cv` file. `website` is
 * a hidden field people never fill: anything in it marks the form as sent by a robot.
 */
export const CareersApplication = z.object({
  firstName: z.string().trim().min(1, "Give your first name").max(60),
  lastName: z.string().trim().min(1, "Give your last name").max(60),
  email: z.string().trim().email("That email does not look right").max(160),
  phone: z.string().trim().min(6, "Give a phone number we can reach you on").max(30),
  note: text(2000),
  consent: z.literal(true, { message: "Agree to how your details are used to apply" }),
  website: z.string().max(200).optional().default(""),
});
export type CareersApplication = z.input<typeof CareersApplication>;

/** What the careers page says once the application is in. */
export const CareersApplied = z.object({ ok: z.literal(true), message: z.string() });
export type CareersApplied = z.infer<typeof CareersApplied>;

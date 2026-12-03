// What Centra's server and screens agree on: each endpoint's request and answer, defined once.
// The server checks requests against these schemas; the screens get their types from them and
// check answers while developing. See docs/UPGRADE-PLAN.md.
import { z } from "zod";
import { EmployeeDetails, EmployeeList, EmployeeRecord, EmploymentChange, HrOptions, MyRecord, NewEmployee } from "./hr";

export * from "./hr";

export const Role = z.enum(["viewer", "staff", "approver", "finance", "admin"]);
export type Role = z.infer<typeof Role>;

export const ModuleId = z.enum(["finance", "hr", "procurement"]);
export type ModuleId = z.infer<typeof ModuleId>;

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
  modules: z.record(ModuleId, z.boolean()).optional(),
  hr: z.string().nullable().optional(),
  procurement: z.string().nullable().optional(),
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
    sessionEndsAt: z.string().optional(),
    receiptReading: z.boolean().optional(),
    lineManager: Person.nullable().optional(),
    reportsCount: z.number().optional(),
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

/** One item on the Tracker: a request or document and whose step it is. */
export const TrackerItem = z
  .object({
    id: z.string(),
    number: z.string().nullable().optional(),
    title: z.string(),
    unitName: z.string().optional().default(""),
    open: z.boolean(),
    actionable: z.boolean(),
    nextStep: z.string(),
    daysWaiting: z.number(),
    link: z.string(),
  })
  .passthrough();
export type TrackerItem = z.infer<typeof TrackerItem>;

/** GET /api/tracker */
export const Tracker = z.object({ items: z.array(TrackerItem) }).passthrough();

/** Every error answer from the server. */
export const ApiError = z.object({ error: z.string() }).passthrough();

/** The endpoints the screens may call, with the schema of each answer. */
export const endpoints = {
  "GET /auth/me": { response: SessionCheck },
  "GET /api/me": { response: Me },
  "GET /api/notifications": { response: Notifications },
  "GET /api/tracker": { response: Tracker },
  "POST /api/notifications/read": { body: MarkRead, response: Notifications },
  "GET /api/hr/options": { response: HrOptions },
  "GET /api/hr/me": { response: MyRecord },
  "GET /api/hr/people": { response: EmployeeList },
  "POST /api/hr/people": { body: NewEmployee, response: EmployeeRecord },
  "GET /api/hr/people/:id": { response: EmployeeRecord },
  "PUT /api/hr/people/:id": { body: EmployeeDetails, response: EmployeeRecord },
  "POST /api/hr/people/:id/employment": { body: EmploymentChange, response: EmployeeRecord },
} as const;
export type Endpoint = keyof typeof endpoints;

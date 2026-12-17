// Departments and teams: a company's Service Units and Component Units (GET /api/departments).
import { z } from "zod";

export const UnitType = z.enum(["service", "component", "team"]);
export type UnitType = z.infer<typeof UnitType>;

const PersonRef = z.object({ email: z.string(), name: z.string(), title: z.string() });

export const DepartmentMember = PersonRef.extend({
  /** Placed by their HR job record, so it is changed there and not here. */
  fromRecord: z.boolean(),
});
export type DepartmentMember = z.infer<typeof DepartmentMember>;

export const Department = z.object({
  id: z.string(),
  /** The department a team belongs to; null for a department. */
  parentId: z.string().nullable(),
  type: UnitType,
  name: z.string(),
  headEmail: z.string().nullable(),
  headName: z.string().nullable(),
  members: z.array(DepartmentMember),
});
export type Department = z.infer<typeof Department>;

/** An old component "company" that can be turned into a department. */
export const MergeCandidate = z.object({
  id: z.string(),
  name: z.string(),
  /** What will move, by plain name, only the ones with something in them. */
  moves: z.array(z.object({ label: z.string(), count: z.number() })),
  people: z.number(),
  /** Each person with a role on it, and what they already hold on the company. */
  roles: z.array(z.object({ email: z.string(), name: z.string(), onPart: z.string(), onCompany: z.string().nullable() })),
});
export type MergeCandidate = z.infer<typeof MergeCandidate>;

export const CompanyDepartments = z.object({
  id: z.string(),
  name: z.string(),
  canEdit: z.boolean(),
  canConvert: z.boolean(),
  /** The company's Managing Director, who leads every unit that has no head of its own. */
  leader: PersonRef.nullable(),
  departments: z.array(Department),
  /** People who can be placed in this company's departments. */
  people: z.array(PersonRef),
  mergeable: z.array(MergeCandidate),
});
export type CompanyDepartments = z.infer<typeof CompanyDepartments>;

export const DepartmentsView = z.object({ companies: z.array(CompanyDepartments) });
export type DepartmentsView = z.infer<typeof DepartmentsView>;

export const NewDepartment = z.object({
  entityId: z.string().min(1),
  type: UnitType,
  name: z.string().trim().min(1, "Give it a name").max(80),
  parentId: z.string().optional(),
});
export const DepartmentEdit = z.object({
  name: z.string().trim().min(1, "Give it a name").max(80).optional(),
  headEmail: z.string().nullable().optional(),
  active: z.boolean().optional(),
});
export const DepartmentMemberAdd = z.object({ email: z.string().min(3) });

const Saved = z.object({ id: z.string() });

export const departmentEndpoints = {
  "GET /api/departments": { response: DepartmentsView },
  "POST /api/departments": { body: NewDepartment, response: Saved },
  "POST /api/departments/standard": { body: z.object({ entityId: z.string() }), response: z.object({ made: z.number() }) },
  "PATCH /api/departments/:id": { body: DepartmentEdit, response: Saved },
  "POST /api/departments/:id/members": { body: DepartmentMemberAdd, response: Saved },
  "DELETE /api/departments/:id/members/:email": { response: Saved },
  "POST /api/departments/convert/:unitId": { body: z.object({ keep: z.array(z.string()) }), response: z.object({ departmentId: z.string(), moved: z.number(), people: z.number() }) },
} as const;

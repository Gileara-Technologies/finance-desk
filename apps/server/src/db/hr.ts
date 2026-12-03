// Drizzle's view of the HR tables (migrations/0028_hr_people.sql). The SQL migrations stay the
// source of truth for the database; this file gives typed queries over the same tables.
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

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
  active: integer("active").notNull(),
});

export const reportingLines = sqliteTable("reporting_lines", {
  id: text("id").primaryKey(),
  emailNorm: text("email_norm").notNull(),
  managerNorm: text("manager_norm").notNull(),
  line: text("line").notNull(),
  startsOn: text("starts_on").notNull(),
  endsOn: text("ends_on"),
});

export const users = sqliteTable("users", {
  emailNorm: text("email_norm").primaryKey(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  active: integer("active").notNull(),
});

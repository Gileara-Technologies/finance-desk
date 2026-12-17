// Centra Projects (Package 6 migration):
// Projects, departments with per-department workflows, individual / department / cross-department
// tasks, multi-user assignments, comments, R2 attachments, immutable activity timelines, and dashboard KPIs.
import { z } from "zod";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-10");
const optionalDate = z.union([date, z.literal(""), z.null()]).optional();
const text = (max: number) => z.string().trim().max(max);

// ---- Enums & Labels ----

export const PmProjectStatus = z.enum(["PLANNING", "ACTIVE", "ON_HOLD", "COMPLETED", "ARCHIVED"]);
export type PmProjectStatus = z.infer<typeof PmProjectStatus>;
export const PM_PROJECT_STATUS_LABEL: Record<PmProjectStatus, string> = {
  PLANNING: "Planning",
  ACTIVE: "Active",
  ON_HOLD: "On hold",
  COMPLETED: "Completed",
  ARCHIVED: "Archived",
};

export const PmTaskCategory = z.enum(["INDIVIDUAL", "DEPARTMENT", "CROSS_DEPARTMENT"]);
export type PmTaskCategory = z.infer<typeof PmTaskCategory>;
export const PM_TASK_CATEGORY_LABEL: Record<PmTaskCategory, string> = {
  INDIVIDUAL: "Individual",
  DEPARTMENT: "Department",
  CROSS_DEPARTMENT: "Cross-department",
};

export const PmTaskVisibility = z.enum(["PUBLIC", "DEPARTMENT", "PRIVATE"]);
export type PmTaskVisibility = z.infer<typeof PmTaskVisibility>;
export const PM_TASK_VISIBILITY_LABEL: Record<PmTaskVisibility, string> = {
  PUBLIC: "Public",
  DEPARTMENT: "Department",
  PRIVATE: "Private",
};

export const PmTaskStatus = z.enum([
  "BACKLOG",
  "NEW",
  "TODO",
  "IN_PROGRESS",
  "IN_REVIEW",
  "TESTING",
  "BUSINESS_ACCEPTANCE",
  "COMPLETED",
  "BLOCKED",
  "CLOSED",
]);
export type PmTaskStatus = z.infer<typeof PmTaskStatus>;
export const PM_TASK_STATUS_LABEL: Record<PmTaskStatus, string> = {
  BACKLOG: "Backlog",
  NEW: "New",
  TODO: "To do",
  IN_PROGRESS: "In progress",
  IN_REVIEW: "In review",
  TESTING: "Testing",
  BUSINESS_ACCEPTANCE: "Business acceptance",
  COMPLETED: "Completed",
  BLOCKED: "Blocked",
  CLOSED: "Cancelled",
};

export const PmTaskPriority = z.enum(["P0", "P1", "P2", "P3"]);
export type PmTaskPriority = z.infer<typeof PmTaskPriority>;
export const PM_TASK_PRIORITY_LABEL: Record<PmTaskPriority, string> = {
  P0: "P0 · Critical",
  P1: "P1 · High",
  P2: "P2 · Normal",
  P3: "P3 · Low",
};

export const PmAssignmentStatus = z.enum(["TODO", "IN_PROGRESS", "COMPLETED", "BLOCKED"]);
export type PmAssignmentStatus = z.infer<typeof PmAssignmentStatus>;
export const PM_ASSIGNMENT_STATUS_LABEL: Record<PmAssignmentStatus, string> = {
  TODO: "To do",
  IN_PROGRESS: "In progress",
  COMPLETED: "Completed",
  BLOCKED: "Blocked",
};

export const PmRecurrenceRule = z.enum(["none", "weekly", "biweekly", "monthly", "quarterly"]);
export type PmRecurrenceRule = z.infer<typeof PmRecurrenceRule>;
export const PM_RECURRENCE_RULE_LABEL: Record<PmRecurrenceRule, string> = {
  none: "Does not repeat",
  weekly: "Weekly",
  biweekly: "Every 2 weeks",
  monthly: "Monthly",
  quarterly: "Quarterly",
};

// ---- Workflow Stages ----

export const PmWorkflowStage = z.object({
  id: PmTaskStatus,
  label: text(60).min(1, "Enter a stage label"),
});
export type PmWorkflowStage = z.infer<typeof PmWorkflowStage>;

export const DEFAULT_PM_WORKFLOW_STAGES: PmWorkflowStage[] = [
  { id: "BACKLOG", label: "Backlog" },
  { id: "TODO", label: "To do" },
  { id: "IN_PROGRESS", label: "In progress" },
  { id: "IN_REVIEW", label: "In review" },
  { id: "TESTING", label: "Testing" },
  { id: "BLOCKED", label: "Blocked" },
  { id: "COMPLETED", label: "Completed" },
];

export const DEV_PM_WORKFLOW_STAGES: PmWorkflowStage[] = [
  { id: "BACKLOG", label: "Backlog" },
  { id: "NEW", label: "New" },
  { id: "IN_PROGRESS", label: "In progress" },
  { id: "TESTING", label: "Testing" },
  { id: "BUSINESS_ACCEPTANCE", label: "Business acceptance" },
  { id: "BLOCKED", label: "Blocked" },
  { id: "COMPLETED", label: "Completed" },
];

// ---- Shared Person Reference ----

export const PmPerson = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  title: z.string().optional().default(""),
  avatarUrl: z.string().nullable().optional(),
  relationship: z.string().optional(),
  canAssign: z.boolean().optional(),
});
export type PmPerson = z.infer<typeof PmPerson>;

// ---- Departments ----

export const PmDepartment = z.object({
  id: z.string(),
  entityId: z.string(),
  name: z.string(),
  headUserId: z.string().nullable(),
  headName: z.string().optional(),
  workflowStatuses: z.array(PmWorkflowStage),
  memberIds: z.array(z.string()).optional(),
  members: z.array(PmPerson).optional(),
  memberCount: z.number().int().optional(),
  openTaskCount: z.number().int().optional(),
  createdAt: z.string(),
});
export type PmDepartment = z.infer<typeof PmDepartment>;

export const PmDepartmentInput = z.object({
  entityId: z.string().min(1, "Choose the company"),
  name: text(120).min(1, "Enter the department name"),
  headUserId: z.string().nullable().optional(),
  memberIds: z.array(z.string().min(1)).optional().default([]),
  workflowStatuses: z.array(PmWorkflowStage).min(2).max(12).optional(),
});
export type PmDepartmentInput = z.input<typeof PmDepartmentInput>;

export const PmDepartmentUpdateInput = z.object({
  name: text(120).min(1, "Enter the department name").optional(),
  headUserId: z.string().nullable().optional(),
  memberIds: z.array(z.string().min(1)).optional(),
});
export type PmDepartmentUpdateInput = z.input<typeof PmDepartmentUpdateInput>;

export const PmDepartmentWorkflowInput = z.object({
  workflowStatuses: z.array(PmWorkflowStage).min(2, "Add at least two workflow stages").max(12),
});
export type PmDepartmentWorkflowInput = z.input<typeof PmDepartmentWorkflowInput>;

export const PmDepartmentMemberInput = z.object({
  userId: z.string().min(1, "Choose a team member"),
});
export type PmDepartmentMemberInput = z.input<typeof PmDepartmentMemberInput>;

export const PmDepartmentList = z.object({ departments: z.array(PmDepartment) });
export type PmDepartmentList = z.infer<typeof PmDepartmentList>;

// ---- Projects ----

export const PmProjectActivity = z.object({
  id: z.string(),
  projectId: z.string(),
  actorUserId: z.string().nullable(),
  actorName: z.string().optional(),
  action: z.string(),
  detail: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
});
export type PmProjectActivity = z.infer<typeof PmProjectActivity>;

export const PmProject = z.object({
  id: z.string(),
  entityId: z.string(),
  name: z.string(),
  description: z.string(),
  managerUserId: z.string(),
  managerName: z.string().optional(),
  status: PmProjectStatus,
  startDate: z.string().nullable(),
  dueDate: z.string().nullable(),
  memberIds: z.array(z.string()).optional(),
  members: z.array(PmPerson).optional(),
  taskCount: z.number().int().optional(),
  completedTaskCount: z.number().int().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PmProject = z.infer<typeof PmProject>;

export const PmProjectInput = z.object({
  entityId: z.string().min(1, "Choose the company"),
  name: text(160).min(1, "Enter the project name"),
  description: text(4000).optional().default(""),
  managerUserId: z.string().min(1).optional(),
  status: PmProjectStatus.optional().default("ACTIVE"),
  startDate: optionalDate,
  dueDate: optionalDate,
  memberIds: z.array(z.string().min(1)).optional().default([]),
});
export type PmProjectInput = z.input<typeof PmProjectInput>;

export const PmProjectUpdateInput = z.object({
  name: text(160).min(1, "Enter the project name").optional(),
  description: text(4000).optional(),
  managerUserId: z.string().min(1).optional(),
  status: PmProjectStatus.optional(),
  startDate: optionalDate,
  dueDate: optionalDate,
  memberIds: z.array(z.string().min(1)).optional(),
});
export type PmProjectUpdateInput = z.input<typeof PmProjectUpdateInput>;

export const PmProjectDetail = z.object({
  project: PmProject,
  activity: z.array(PmProjectActivity),
});
export type PmProjectDetail = z.infer<typeof PmProjectDetail>;

export const PmProjectList = z.object({ projects: z.array(PmProject) });
export type PmProjectList = z.infer<typeof PmProjectList>;

// ---- Tasks, Assignments, Comments, Attachments & Activity ----

export const PmTaskAssignee = z.object({
  assignmentId: z.string(),
  id: z.string(),
  email: z.string().optional(),
  name: z.string(),
  avatarUrl: z.string().nullable().optional(),
  responsibility: z.string(),
  status: PmAssignmentStatus,
  assignedById: z.string().optional(),
  assignedAt: z.string(),
});
export type PmTaskAssignee = z.infer<typeof PmTaskAssignee>;

export const PmTaskComment = z.object({
  id: z.string(),
  taskId: z.string(),
  authorUserId: z.string(),
  authorName: z.string().optional(),
  body: z.string(),
  createdAt: z.string(),
});
export type PmTaskComment = z.infer<typeof PmTaskComment>;

export const PmTaskActivity = z.object({
  id: z.string(),
  taskId: z.string(),
  actorUserId: z.string().nullable(),
  actorName: z.string().optional(),
  action: z.string(),
  detail: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
});
export type PmTaskActivity = z.infer<typeof PmTaskActivity>;

export const PmTaskAttachment = z.object({
  id: z.string(),
  taskId: z.string(),
  entityId: z.string(),
  addedById: z.string(),
  addedByName: z.string().optional(),
  originalName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  createdAt: z.string(),
});
export type PmTaskAttachment = z.infer<typeof PmTaskAttachment>;

export const PmSubtask = z.object({
  id: z.string(),
  taskId: z.string(),
  title: z.string(),
  done: z.boolean(),
  position: z.number().int(),
  createdBy: z.string(),
  completedBy: z.string().nullable(),
  completedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type PmSubtask = z.infer<typeof PmSubtask>;

export const CreatePmSubtaskInput = z.object({
  title: text(240).min(1, "Enter a subtask title"),
  position: z.number().int().min(0).optional(),
});
export type CreatePmSubtaskInput = z.input<typeof CreatePmSubtaskInput>;

export const UpdatePmSubtaskInput = z.object({
  title: text(240).min(1, "Enter a subtask title").optional(),
  done: z.boolean().optional(),
  position: z.number().int().min(0).optional(),
});
export type UpdatePmSubtaskInput = z.input<typeof UpdatePmSubtaskInput>;

export const PmTaskDependency = z.object({
  dependsOnTaskId: z.string(),
  title: z.string(),
  status: PmTaskStatus,
  priority: PmTaskPriority,
  dueDate: z.string().nullable(),
});
export type PmTaskDependency = z.infer<typeof PmTaskDependency>;

export const CreatePmDependencyInput = z.object({
  dependsOnTaskId: z.string().min(1, "Choose a blocking task"),
});
export type CreatePmDependencyInput = z.input<typeof CreatePmDependencyInput>;

export const PmTask = z.object({
  id: z.string(),
  entityId: z.string(),
  title: z.string(),
  description: z.string(),
  category: PmTaskCategory,
  visibility: PmTaskVisibility,
  status: PmTaskStatus,
  priority: PmTaskPriority,
  creatorUserId: z.string(),
  creatorName: z.string().optional(),
  departmentId: z.string().nullable(),
  departmentName: z.string().nullable().optional(),
  participatingDepartmentIds: z.array(z.string()).optional(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable().optional(),
  primaryAssigneeId: z.string().nullable(),
  startDate: z.string().nullable(),
  dueDate: z.string().nullable(),
  labels: z.array(z.string()),
  recurrenceRule: PmRecurrenceRule,
  recurrenceParentId: z.string().nullable(),
  completedAt: z.string().nullable(),
  closedAt: z.string().nullable(),
  closedById: z.string().nullable(),
  closureReason: z.string().nullable(),
  assignees: z.array(PmTaskAssignee),
  commentCount: z.number().int().optional(),
  attachmentCount: z.number().int().optional(),
  subtaskCount: z.number().int().optional(),
  subtaskDoneCount: z.number().int().optional(),
  blockerCount: z.number().int().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PmTask = z.infer<typeof PmTask>;

export const PmTaskResponsibilityInput = z.object({
  userId: z.string().min(1),
  responsibility: text(300).optional().default(""),
});
export type PmTaskResponsibilityInput = z.input<typeof PmTaskResponsibilityInput>;

export const PmTaskInput = z.object({
  entityId: z.string().min(1, "Choose the company"),
  title: text(240).min(1, "Enter a task title"),
  description: text(10000).optional().default(""),
  category: PmTaskCategory.optional().default("INDIVIDUAL"),
  visibility: PmTaskVisibility.optional().default("PUBLIC"),
  status: PmTaskStatus.optional().default("TODO"),
  priority: PmTaskPriority.optional().default("P2"),
  departmentId: z.string().nullable().optional(),
  departmentIds: z.array(z.string().min(1)).optional().default([]),
  projectId: z.string().nullable().optional(),
  assigneeIds: z.array(z.string().min(1)).optional().default([]),
  responsibilities: z.array(PmTaskResponsibilityInput).optional().default([]),
  startDate: optionalDate,
  dueDate: optionalDate,
  labels: z.array(text(40).min(1)).max(20).optional().default([]),
  recurrenceRule: PmRecurrenceRule.optional().default("none"),
});
export type PmTaskInput = z.input<typeof PmTaskInput>;

export const PmTaskUpdateInput = z.object({
  title: text(240).min(1, "Enter a task title").optional(),
  description: text(10000).optional(),
  visibility: PmTaskVisibility.optional(),
  status: PmTaskStatus.optional(),
  priority: PmTaskPriority.optional(),
  projectId: z.string().nullable().optional(),
  startDate: optionalDate,
  dueDate: optionalDate,
  labels: z.array(text(40).min(1)).max(20).optional(),
  recurrenceRule: PmRecurrenceRule.optional(),
});
export type PmTaskUpdateInput = z.input<typeof PmTaskUpdateInput>;

export const PmTaskCloseInput = z.object({
  reason: text(2000).min(1, "Provide a cancellation reason"),
});
export type PmTaskCloseInput = z.input<typeof PmTaskCloseInput>;

export const PmTaskAssignmentInput = z.object({
  assigneeIds: z.array(z.string().min(1)).min(1, "Choose at least one assignee"),
  responsibilities: z.array(PmTaskResponsibilityInput).optional().default([]),
});
export type PmTaskAssignmentInput = z.input<typeof PmTaskAssignmentInput>;

export const PmTaskAssignmentUpdateInput = z.object({
  status: PmAssignmentStatus,
});
export type PmTaskAssignmentUpdateInput = z.input<typeof PmTaskAssignmentUpdateInput>;

export const PmTaskCommentInput = z.object({
  body: text(10000).min(1, "Enter a comment"),
});
export type PmTaskCommentInput = z.input<typeof PmTaskCommentInput>;

export const PmTaskDetail = z.object({
  task: PmTask,
  comments: z.array(PmTaskComment),
  activity: z.array(PmTaskActivity),
  attachments: z.array(PmTaskAttachment),
  subtasks: z.array(PmSubtask),
  dependencies: z.array(PmTaskDependency),
  workflowStatuses: z.array(PmWorkflowStage),
  canEdit: z.boolean(),
  canClose: z.boolean(),
  canDelete: z.boolean(),
  canReopen: z.boolean(),
});
export type PmTaskDetail = z.infer<typeof PmTaskDetail>;

export const PmTaskList = z.object({ tasks: z.array(PmTask) });
export type PmTaskList = z.infer<typeof PmTaskList>;

// ---- Options & Dashboard KPIs ----

export const PmOptions = z.object({
  units: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      path: z.array(z.string()),
      legalId: z.string(),
      role: z.string(),
      team: z.boolean(),
    }),
  ),
  departments: z.array(PmDepartment),
  projects: z.array(PmProject),
  people: z.array(PmPerson),
  canManage: z.boolean(),
  canLead: z.boolean(),
  canDelete: z.boolean(),
});
export type PmOptions = z.infer<typeof PmOptions>;

export const PmDashboardKpis = z.object({
  open: z.number().int(),
  assigned: z.number().int(),
  completed: z.number().int(),
  overdue: z.number().int(),
  blocked: z.number().int(),
  activeProjects: z.number().int(),
  departments: z.number().int(),
  archived: z.number().int(),
});
export type PmDashboardKpis = z.infer<typeof PmDashboardKpis>;

export const PmDepartmentSummary = z.object({
  departmentId: z.string(),
  name: z.string(),
  openCount: z.number().int(),
  completedCount: z.number().int(),
  overdueCount: z.number().int(),
  memberCount: z.number().int(),
});
export type PmDepartmentSummary = z.infer<typeof PmDepartmentSummary>;

export const PmDashboard = z.object({
  entityId: z.string(),
  kpis: PmDashboardKpis,
  tasksByStatus: z.record(z.string(), z.number().int()),
  tasksByPriority: z.record(z.string(), z.number().int()),
  recentTasks: z.array(PmTask),
  upcomingDue: z.array(PmTask),
  managedReportsTasks: z.array(PmTask),
  activeProjects: z.array(PmProject),
  departmentSummary: z.array(PmDepartmentSummary),
});
export type PmDashboard = z.infer<typeof PmDashboard>;

// ---- Product Feedback ----

export const PmFeedbackCategory = z.enum(["bug", "feature", "ux", "other"]);
export type PmFeedbackCategory = z.infer<typeof PmFeedbackCategory>;
export const PM_FEEDBACK_CATEGORY_LABEL: Record<PmFeedbackCategory, string> = {
  bug: "Bug report",
  feature: "Feature request",
  ux: "UX / clarity",
  other: "Other",
};

export const PmFeedbackStatus = z.enum(["open", "triaged", "resolved", "closed"]);
export type PmFeedbackStatus = z.infer<typeof PmFeedbackStatus>;
export const PM_FEEDBACK_STATUS_LABEL: Record<PmFeedbackStatus, string> = {
  open: "Open",
  triaged: "Triaged",
  resolved: "Resolved",
  closed: "Closed",
};

export const PmFeedback = z.object({
  id: z.string(),
  entityId: z.string(),
  category: PmFeedbackCategory,
  title: z.string(),
  description: z.string(),
  pagePath: z.string(),
  status: PmFeedbackStatus,
  submittedBy: z.string(),
  submittedByName: z.string().optional(),
  resolvedBy: z.string().nullable(),
  resolvedByName: z.string().nullable().optional(),
  resolutionNote: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PmFeedback = z.infer<typeof PmFeedback>;

export const CreatePmFeedbackInput = z.object({
  entityId: z.string().min(1).optional(),
  category: PmFeedbackCategory.optional().default("feature"),
  title: text(160).min(3, "Enter a short title (at least 3 characters)"),
  description: text(4000).min(10, "Describe your feedback in at least 10 characters"),
  pagePath: text(200).optional().default(""),
});
export type CreatePmFeedbackInput = z.input<typeof CreatePmFeedbackInput>;

export const UpdatePmFeedbackInput = z.object({
  status: PmFeedbackStatus,
  resolutionNote: text(2000).nullable().optional(),
});
export type UpdatePmFeedbackInput = z.input<typeof UpdatePmFeedbackInput>;

export const PmFeedbackList = z.object({
  items: z.array(PmFeedback),
  canManage: z.boolean(),
});
export type PmFeedbackList = z.infer<typeof PmFeedbackList>;

// ---- Endpoints Registry ----

/** Someone the signed-in person line-manages, with what helps decide who to give work to. */
export const PmMyPerson = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  title: z.string(),
  /** direct: reports to you. indirect: further down your line. functional: dotted line. department: in a department or team you head. */
  relationship: z.enum(["direct", "indirect", "functional", "department"]),
  openTasks: z.number(),
  overdueTasks: z.number(),
  /** Approved leave that covers today: its last day. */
  onLeaveUntil: z.string().nullable(),
  /** The next approved leave starting within two weeks. */
  nextLeaveFrom: z.string().nullable(),
});
export type PmMyPerson = z.infer<typeof PmMyPerson>;
export const PmMyPeople = z.object({ people: z.array(PmMyPerson) });

export const projectsEndpoints = {
  "GET /api/projects/options": { response: PmOptions },
  "GET /api/projects/dashboard": { response: PmDashboard },

  "GET /api/projects/departments": { response: PmDepartmentList },
  "GET /api/projects/my-people": { response: PmMyPeople },
  "POST /api/projects/departments": { body: PmDepartmentInput, response: PmDepartment },
  "GET /api/projects/departments/:id": { response: PmDepartment },
  "PUT /api/projects/departments/:id": { body: PmDepartmentUpdateInput, response: PmDepartment },
  "PUT /api/projects/departments/:id/workflow": { body: PmDepartmentWorkflowInput, response: PmDepartment },
  "POST /api/projects/departments/:id/members": { body: PmDepartmentMemberInput, response: PmDepartment },
  "DELETE /api/projects/departments/:id/members/:userId": { response: PmDepartment },

  "GET /api/projects/projects": { response: PmProjectList },
  "POST /api/projects/projects": { body: PmProjectInput, response: PmProject },
  "GET /api/projects/projects/:id": { response: PmProjectDetail },
  "PUT /api/projects/projects/:id": { body: PmProjectUpdateInput, response: PmProject },

  "GET /api/projects/tasks": { response: PmTaskList },
  "POST /api/projects/tasks": { body: PmTaskInput, response: PmTask },
  "GET /api/projects/tasks/:id": { response: PmTaskDetail },
  "PUT /api/projects/tasks/:id": { body: PmTaskUpdateInput, response: PmTask },
  "DELETE /api/projects/tasks/:id": { response: z.object({ deleted: z.string() }) },
  "POST /api/projects/tasks/:id/close": { body: PmTaskCloseInput, response: PmTask },
  "POST /api/projects/tasks/:id/reopen": { response: PmTask },

  "POST /api/projects/tasks/:id/assignments": { body: PmTaskAssignmentInput, response: z.object({ assignees: z.array(PmTaskAssignee) }) },
  "PUT /api/projects/tasks/:id/assignments/:assignmentId": { body: PmTaskAssignmentUpdateInput, response: PmTaskAssignee },

  "POST /api/projects/tasks/:id/comments": { body: PmTaskCommentInput, response: PmTaskComment },

  "POST /api/projects/tasks/:id/attachments": { response: PmTaskAttachment },
  "DELETE /api/projects/tasks/:id/attachments/:attachmentId": { response: z.object({ deleted: z.string() }) },

  "POST /api/projects/tasks/:id/subtasks": { body: CreatePmSubtaskInput, response: PmSubtask },
  "PATCH /api/projects/tasks/:id/subtasks/:subtaskId": { body: UpdatePmSubtaskInput, response: PmSubtask },
  "DELETE /api/projects/tasks/:id/subtasks/:subtaskId": { response: z.object({ deleted: z.string() }) },

  "POST /api/projects/tasks/:id/dependencies": { body: CreatePmDependencyInput, response: PmTaskDependency },
  "DELETE /api/projects/tasks/:id/dependencies/:dependsOnId": { response: z.object({ deleted: z.string() }) },

  "GET /api/projects/feedback": { response: PmFeedbackList },
  "POST /api/projects/feedback": { body: CreatePmFeedbackInput, response: PmFeedback },
  "PATCH /api/projects/feedback/:id": { body: UpdatePmFeedbackInput, response: PmFeedback },
} as const;

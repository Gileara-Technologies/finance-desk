// Centra Projects: Tasks, My Tasks, Archive, Workflow Transitions, Close/Reopen, Assignments & Comments.
import {
  CreatePmDependencyInput,
  CreatePmSubtaskInput,
  DEFAULT_PM_WORKFLOW_STAGES,
  PmTaskAssignmentInput,
  PmTaskAssignmentUpdateInput,
  PmTaskCloseInput,
  PmTaskCommentInput,
  PmTaskInput,
  PmTaskUpdateInput,
  UpdatePmSubtaskInput,
  type PmAssignmentStatus,
  type PmRecurrenceRule,
  type PmSubtask,
  type PmTask,
  type PmTaskActivity,
  type PmTaskAssignee,
  type PmTaskAttachment,
  type PmTaskComment,
  type PmTaskDependency,
  type PmTaskDetail,
  type PmTaskList,
  type PmTaskPriority,
  type PmTaskStatus,
  type PmWorkflowStage,
} from "@finance-desk/contracts";
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import { Hono, type Context } from "hono";
import { logActivity } from "../activity";
import type { Env } from "../env";
import { valid, type AppEnv } from "../hono";
import { json, nowIso } from "../http";
import { ctxWaitUntil, dispatchIntegrationEvent } from "../integrations";
import {
  actorDepartmentIds,
  assertScopedUsers,
  canAssignToUser,
  canCloseOrDeleteTask,
  canEditTask,
  canManageTaskAssignees,
  canReopenTask,
  canSeeTask,
  cleanOptionalDate,
  escapeLike,
  getReportingAuthority,
  hydrateTasks,
  isTaskArchived,
  parseDetailJson,
  parseWorkflowStatuses,
  pmScope,
  recordAssignmentActivity,
  recordTaskActivity,
  resolvePeopleMap,
  sameUser,
  sendTaskAssignedEmail,
  shiftRecurrenceDate,
  validateDepartmentAssignees,
  validateWorkflowStatus,
  type PmScope,
  type ReportingAuthority,
  type TaskRow,
} from "./helpers";

export const tasksApi = new Hono<AppEnv>();

interface AssignmentRow {
  id: string;
  task_id: string;
  user_id: string;
  responsibility: string;
  status: PmAssignmentStatus;
  assigned_by_id: string;
  created_at: string;
}

interface CommentRow {
  id: string;
  task_id: string;
  author_user_id: string;
  body: string;
  created_at: string;
}

interface TaskActivityRow {
  id: string;
  task_id: string;
  actor_user_id: string | null;
  action: string;
  detail: string;
  created_at: string;
}

interface AttachmentRow {
  id: string;
  task_id: string;
  entity_id: string;
  added_by_id: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  r2_key: string;
  created_at: string;
}

interface SubtaskRow {
  id: string;
  task_id: string;
  title: string;
  done: number;
  position: number;
  created_by: string;
  completed_by: string | null;
  completed_at: string | null;
  created_at: string;
}

interface DependencyRow {
  depends_on_task_id: string;
  title: string;
  status: PmTaskStatus;
  priority: PmTaskPriority;
  due_date: string | null;
}

function mapSubtaskRow(row: SubtaskRow): PmSubtask {
  return {
    id: row.id,
    taskId: row.task_id,
    title: row.title,
    done: Boolean(row.done),
    position: row.position,
    createdBy: normaliseEmail(row.created_by),
    completedBy: row.completed_by ? normaliseEmail(row.completed_by) : null,
    completedAt: row.completed_at,
    createdAt: row.created_at,
  };
}

/** Load a task by ID and enforce strict entity + visibility access (throws 404 if hidden). */
export async function loadVisibleTask(
  c: Context<AppEnv>,
  taskId: string,
): Promise<{
  scope: PmScope;
  row: TaskRow;
  assignments: AssignmentRow[];
  participatingDeptIds: string[];
  headDeptIds: Set<string>;
  allDeptIds: Set<string>;
  assignedUserNorms: Set<string>;
  authority: ReportingAuthority;
}> {
  const row = await c.get("ctx").env.DB.prepare("SELECT * FROM pm_tasks WHERE id = ?")
    .bind(taskId)
    .first<TaskRow>();
  if (!row) throw new InvoiceError("Task not found", 404);

  const scope = await pmScope(c, row.entity_id);
  const [deptInfo, assignRes, partRes, authority] = await Promise.all([
    actorDepartmentIds(scope.env, scope.entityId, scope.actorNorm),
    scope.env.DB.prepare("SELECT * FROM pm_task_assignments WHERE task_id = ? ORDER BY created_at")
      .bind(taskId)
      .all<AssignmentRow>(),
    scope.env.DB.prepare("SELECT department_id FROM pm_task_departments WHERE task_id = ?")
      .bind(taskId)
      .all<{ department_id: string }>(),
    getReportingAuthority(scope.env, scope.tree, scope.actorNorm, scope.entityId),
  ]);

  const assignments = assignRes.results;
  const participatingDeptIds = partRes.results.map((r) => r.department_id);
  const assignedUserNorms = new Set(assignments.map((a) => normaliseEmail(a.user_id)));
  const assignedTaskIds = assignedUserNorms.has(scope.actorNorm) ? new Set([taskId]) : new Set<string>();

  const visible = canSeeTask(
    {
      id: row.id,
      visibility: row.visibility,
      creatorUserId: row.creator_user_id,
      departmentId: row.department_id,
      participatingDepartmentIds: participatingDeptIds,
      assigneeUserIds: [...assignedUserNorms],
    },
    scope.actorNorm,
    deptInfo.allDeptIds,
    assignedTaskIds,
    authority.managedUserNorms,
  );
  if (!visible) throw new InvoiceError("Task not found", 404);

  return {
    scope,
    row,
    assignments,
    participatingDeptIds,
    headDeptIds: deptInfo.headDeptIds,
    allDeptIds: deptInfo.allDeptIds,
    assignedUserNorms,
    authority,
  };
}

async function workflowForTask(env: Env, departmentId: string | null): Promise<PmWorkflowStage[]> {
  if (!departmentId) return [...DEFAULT_PM_WORKFLOW_STAGES];
  const dept = await env.DB.prepare("SELECT workflow_statuses FROM pm_departments WHERE id = ?")
    .bind(departmentId)
    .first<{ workflow_statuses: string }>();
  return parseWorkflowStatuses(dept?.workflow_statuses);
}

/** Shared visible task list query with SQLite LIKE escaping and strict visibility enforcement. */
async function queryVisibleTasks(
  scope: PmScope,
  opts: {
    status?: string;
    priority?: string;
    category?: string;
    departmentId?: string;
    projectId?: string;
    assigneeId?: string;
    search?: string;
    mineOnly?: boolean;
    includeClosed?: boolean;
    archiveOnly?: boolean;
    allCompletedAndClosed?: boolean;
  } = {},
): Promise<PmTask[]> {
  const [deptInfo, assignedRes, authority] = await Promise.all([
    actorDepartmentIds(scope.env, scope.entityId, scope.actorNorm),
    scope.env.DB.prepare(
      `SELECT a.task_id
       FROM pm_task_assignments a
       JOIN pm_tasks t ON t.id = a.task_id
       WHERE t.entity_id = ? AND a.user_id = ?`,
    )
      .bind(scope.entityId, scope.actorNorm)
      .all<{ task_id: string }>(),
    getReportingAuthority(scope.env, scope.tree, scope.actorNorm, scope.entityId),
  ]);
  const assignedTaskIds = new Set(assignedRes.results.map((r) => r.task_id));

  const clauses = ["t.entity_id = ?"];
  const params: unknown[] = [scope.entityId];

  if (opts.status) {
    clauses.push("t.status = ?");
    params.push(opts.status);
  }
  if (opts.priority) {
    clauses.push("t.priority = ?");
    params.push(opts.priority);
  }
  if (opts.category) {
    clauses.push("t.category = ?");
    params.push(opts.category);
  }
  if (opts.projectId) {
    clauses.push("t.project_id = ?");
    params.push(opts.projectId);
  }
  if (opts.departmentId) {
    clauses.push(
      "(t.department_id = ? OR EXISTS (SELECT 1 FROM pm_task_departments td WHERE td.task_id = t.id AND td.department_id = ?))",
    );
    params.push(opts.departmentId, opts.departmentId);
  }
  if (opts.mineOnly) {
    clauses.push(
      "EXISTS (SELECT 1 FROM pm_task_assignments a WHERE a.task_id = t.id AND a.user_id = ?)",
    );
    params.push(scope.actorNorm);
  } else if (opts.assigneeId) {
    clauses.push(
      "EXISTS (SELECT 1 FROM pm_task_assignments a WHERE a.task_id = t.id AND a.user_id = ?)",
    );
    params.push(normaliseEmail(opts.assigneeId));
  }
  if (opts.search) {
    const like = `%${escapeLike(opts.search)}%`;
    clauses.push("(t.title LIKE ? ESCAPE '\\' OR t.description LIKE ? ESCAPE '\\')");
    params.push(like, like);
  }
  if (opts.allCompletedAndClosed) {
    clauses.push("t.status IN ('COMPLETED', 'CLOSED')");
  }

  const orderBy = opts.allCompletedAndClosed || opts.archiveOnly
    ? "COALESCE(t.closed_at, t.completed_at, t.updated_at) DESC"
    : "t.updated_at DESC";

  const { results } = await scope.env.DB.prepare(
    `SELECT t.* FROM pm_tasks t WHERE ${clauses.join(" AND ")} ORDER BY ${orderBy} LIMIT 500`,
  )
    .bind(...params)
    .all<TaskRow>();

  const candidateIds = results.map((r) => r.id);
  const participatingByTask = new Map<string, string[]>();
  const assigneesByTask = new Map<string, string[]>();
  for (let i = 0; i < candidateIds.length; i += 80) {
    const chunk = candidateIds.slice(i, i + 80);
    const marks = chunk.map(() => "?").join(",");
    const [partRes, assignChunkRes] = await Promise.all([
      scope.env.DB.prepare(
        `SELECT task_id, department_id FROM pm_task_departments WHERE task_id IN (${marks})`,
      )
        .bind(...chunk)
        .all<{ task_id: string; department_id: string }>(),
      authority.managedUserNorms.size
        ? scope.env.DB.prepare(
            `SELECT task_id, user_id FROM pm_task_assignments WHERE task_id IN (${marks})`,
          )
            .bind(...chunk)
            .all<{ task_id: string; user_id: string }>()
        : Promise.resolve({ results: [] as { task_id: string; user_id: string }[] }),
    ]);
    for (const p of partRes.results) {
      const list = participatingByTask.get(p.task_id) ?? [];
      list.push(p.department_id);
      participatingByTask.set(p.task_id, list);
    }
    for (const a of assignChunkRes.results) {
      const list = assigneesByTask.get(a.task_id) ?? [];
      list.push(a.user_id);
      assigneesByTask.set(a.task_id, list);
    }
  }

  const nowMs = Date.now();
  let filtered = results.filter((t) =>
    canSeeTask(
      {
        id: t.id,
        visibility: t.visibility,
        creatorUserId: t.creator_user_id,
        departmentId: t.department_id,
        participatingDepartmentIds: participatingByTask.get(t.id) ?? [],
        assigneeUserIds: assigneesByTask.get(t.id) ?? [],
      },
      scope.actorNorm,
      deptInfo.allDeptIds,
      assignedTaskIds,
      authority.managedUserNorms,
    ),
  );

  if (!opts.status && !opts.allCompletedAndClosed) {
    if (opts.archiveOnly) {
      filtered = filtered.filter((t) =>
        isTaskArchived({ status: t.status, completedAt: t.completed_at, updatedAt: t.updated_at }, nowMs),
      );
    } else if (!opts.includeClosed) {
      filtered = filtered.filter(
        (t) =>
          t.status !== "CLOSED" &&
          !isTaskArchived({ status: t.status, completedAt: t.completed_at, updatedAt: t.updated_at }, nowMs),
      );
    }
  }

  return hydrateTasks(scope.env, filtered.slice(0, 200));
}

// ---- My Tasks & Archive Convenience Endpoints ----

tasksApi.get("/my-tasks", async (c) => {
  const scope = await pmScope(c);
  const includeClosed = ["1", "true"].includes((c.req.query("includeClosed") || "").toLowerCase());
  const tasks = await queryVisibleTasks(scope, {
    mineOnly: true,
    status: (c.req.query("status") || "").trim() || undefined,
    priority: (c.req.query("priority") || "").trim() || undefined,
    search: (c.req.query("search") || "").trim() || undefined,
    includeClosed,
  });
  const payload: PmTaskList = { tasks };
  return json(payload);
});

tasksApi.get("/archive", async (c) => {
  const scope = await pmScope(c);
  const tasks = await queryVisibleTasks(scope, {
    allCompletedAndClosed: true,
    departmentId: (c.req.query("departmentId") || "").trim() || undefined,
    projectId: (c.req.query("projectId") || "").trim() || undefined,
    search: (c.req.query("search") || "").trim() || undefined,
  });
  const payload: PmTaskList = { tasks };
  return json(payload);
});

// ---- Tasks List & Create ----

tasksApi.get("/tasks", async (c) => {
  const scope = await pmScope(c);
  const includeClosed = ["1", "true"].includes((c.req.query("includeClosed") || "").toLowerCase());
  const archiveOnly = ["1", "true"].includes(
    (c.req.query("archive") || c.req.query("archiveOnly") || "").toLowerCase(),
  );
  const mineOnly = ["1", "true"].includes((c.req.query("mine") || "").toLowerCase());

  const tasks = await queryVisibleTasks(scope, {
    status: (c.req.query("status") || "").trim() || undefined,
    priority: (c.req.query("priority") || "").trim() || undefined,
    category: (c.req.query("category") || "").trim() || undefined,
    departmentId: (c.req.query("departmentId") || "").trim() || undefined,
    projectId: (c.req.query("projectId") || "").trim() || undefined,
    assigneeId: (c.req.query("assigneeId") || "").trim() || undefined,
    search: (c.req.query("search") || "").trim() || undefined,
    mineOnly,
    includeClosed,
    archiveOnly,
  });

  const payload: PmTaskList = { tasks };
  return json(payload);
});

tasksApi.post("/tasks", async (c) => {
  const input = await valid(c.get("ctx").request, PmTaskInput);
  const scope = await pmScope(c, input.entityId);

  const startDate = cleanOptionalDate(input.startDate) ?? null;
  const dueDate = cleanOptionalDate(input.dueDate) ?? null;
  if (startDate && dueDate && dueDate < startDate) {
    throw new InvoiceError("Due date cannot be earlier than start date", 400);
  }

  const departmentId = input.departmentId?.trim() || null;
  const participatingInput = [...new Set(input.departmentIds.map((d) => d.trim()).filter(Boolean))];

  // Category & visibility invariants (matching Package 6 rules).
  if (input.category === "DEPARTMENT") {
    if (!departmentId) throw new InvoiceError("Choose a department for a department task", 400);
    if (input.visibility !== "DEPARTMENT") {
      throw new InvoiceError("Department tasks must be visible to their department", 400);
    }
    if (participatingInput.some((d) => d !== departmentId)) {
      throw new InvoiceError("Only cross-department tasks can include multiple participating departments", 400);
    }
  } else if (input.category === "INDIVIDUAL") {
    if (departmentId || participatingInput.length) {
      throw new InvoiceError("Individual tasks cannot be assigned to a department", 400);
    }
    if (input.visibility === "DEPARTMENT") {
      throw new InvoiceError("Individual tasks cannot use department visibility", 400);
    }
  } else if (input.category === "CROSS_DEPARTMENT") {
    if (!["DEPARTMENT", "PUBLIC"].includes(input.visibility)) {
      throw new InvoiceError("Cross-department work must be visible to participating teams or everyone", 400);
    }
  }

  const allDeptIds = [...new Set([...(departmentId ? [departmentId] : []), ...participatingInput])];
  if (input.category === "CROSS_DEPARTMENT" && allDeptIds.length < 2) {
    throw new InvoiceError("A cross-department task needs at least two participating departments", 400);
  }
  if (input.visibility === "DEPARTMENT" && !allDeptIds.length) {
    throw new InvoiceError("Choose at least one department for department visibility", 400);
  }

  // Verify all referenced departments belong to scope.entityId.
  let primaryDeptWorkflow: PmWorkflowStage[] = [...DEFAULT_PM_WORKFLOW_STAGES];
  let primaryDeptHead: string | null = null;
  let primaryDeptMembers: string[] = [];

  if (allDeptIds.length) {
    const { results: foundDepts } = await scope.env.DB.prepare(
      `SELECT id, entity_id, head_user_id, workflow_statuses
       FROM pm_departments WHERE id IN (${allDeptIds.map(() => "?").join(",")})`,
    )
      .bind(...allDeptIds)
      .all<{ id: string; entity_id: string; head_user_id: string | null; workflow_statuses: string }>();

    if (foundDepts.length !== allDeptIds.length || foundDepts.some((d) => d.entity_id !== scope.entityId)) {
      throw new InvoiceError("One or more selected departments are unavailable in this company", 400);
    }

    if (departmentId) {
      const primaryDept = foundDepts.find((d) => d.id === departmentId)!;
      primaryDeptWorkflow = parseWorkflowStatuses(primaryDept.workflow_statuses);
      primaryDeptHead = primaryDept.head_user_id;

      const { results: members } = await scope.env.DB.prepare(
        "SELECT user_id FROM pm_department_members WHERE department_id = ?",
      )
        .bind(departmentId)
        .all<{ user_id: string }>();
      primaryDeptMembers = members.map((m) => normaliseEmail(m.user_id));

      if (input.category === "DEPARTMENT") {
        const isMemberOrHead =
          primaryDeptMembers.includes(scope.actorNorm) || sameUser(primaryDeptHead, scope.actorNorm);
        if (!isMemberOrHead && !scope.isManager) {
          throw new InvoiceError(
            "Only department members, the department head, or Projects managers can create department tasks",
            403,
          );
        }
      }
    }
  }

  // Validate initial workflow status.
  validateWorkflowStatus({
    nextStatus: input.status,
    workflowStatuses: primaryDeptWorkflow,
    hasDepartment: Boolean(departmentId),
    isPrivileged: scope.isManager,
  });

  // Verify project access if linked.
  const projectId = input.projectId?.trim() || null;
  if (projectId) {
    const [proj, member] = await Promise.all([
      scope.env.DB.prepare("SELECT id, entity_id, manager_user_id FROM pm_projects WHERE id = ?")
        .bind(projectId)
        .first<{ id: string; entity_id: string; manager_user_id: string }>(),
      scope.env.DB.prepare("SELECT 1 AS x FROM pm_project_members WHERE project_id = ? AND user_id = ?")
        .bind(projectId, scope.actorNorm)
        .first<{ x: number }>(),
    ]);
    if (!proj || proj.entity_id !== scope.entityId) {
      throw new InvoiceError("Selected project does not exist in this company", 404);
    }
    if (!member && !sameUser(proj.manager_user_id, scope.actorNorm) && !scope.isManager) {
      throw new InvoiceError("Join the project before linking a task to it", 403);
    }
  }

  // Collect & validate assignees + responsibilities.
  const respMap = new Map<string, string>();
  for (const r of input.responsibilities) {
    respMap.set(normaliseEmail(r.userId), r.responsibility.trim().slice(0, 300));
  }
  const assigneeNorms = [
    ...new Set([...input.assigneeIds.map(normaliseEmail), ...respMap.keys()]),
  ];

  const assigneePeople = assigneeNorms.length
    ? await assertScopedUsers(scope, assigneeNorms, "assignee")
    : [];

  if (input.category === "DEPARTMENT" && departmentId && assigneeNorms.length) {
    if (!validateDepartmentAssignees(assigneeNorms, primaryDeptMembers, primaryDeptHead)) {
      throw new InvoiceError("Department tasks can only be assigned to members of that department", 403);
    }
  }

  if (assigneeNorms.length) {
    const authority = await getReportingAuthority(scope.env, scope.tree, scope.actorNorm, scope.entityId);
    for (const targetNorm of assigneeNorms) {
      if (!canAssignToUser(targetNorm, scope.actorNorm, authority, scope)) {
        throw new InvoiceError(
          "You can only assign tasks to yourself, your operational or functional direct reports, your team or component members, or with the Projects manager or admin role",
          403,
        );
      }
    }
  }

  const taskId = crypto.randomUUID();
  const now = nowIso();
  const completedAt = input.status === "COMPLETED" ? now : null;
  const primaryAssigneeId = assigneeNorms[0] ?? null;

  const stmts: D1PreparedStatement[] = [
    scope.env.DB.prepare(
      `INSERT INTO pm_tasks (
         id, entity_id, title, description, category, visibility, status, priority,
         creator_user_id, department_id, project_id, primary_assignee_id,
         start_date, due_date, labels, recurrence_rule, completed_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      taskId,
      scope.entityId,
      input.title,
      input.description,
      input.category,
      input.visibility,
      input.status,
      input.priority,
      scope.actorNorm,
      departmentId,
      projectId,
      primaryAssigneeId,
      startDate,
      dueDate,
      JSON.stringify(input.labels),
      input.recurrenceRule,
      completedAt,
      now,
      now,
    ),
  ];

  for (const deptId of allDeptIds) {
    stmts.push(
      scope.env.DB.prepare("INSERT OR IGNORE INTO pm_task_departments (task_id, department_id) VALUES (?, ?)").bind(
        taskId,
        deptId,
      ),
    );
  }

  for (const uid of assigneeNorms) {
    const assignmentId = crypto.randomUUID();
    stmts.push(
      scope.env.DB.prepare(
        `INSERT INTO pm_task_assignments (id, task_id, user_id, responsibility, status, assigned_by_id, created_at)
         VALUES (?, ?, ?, ?, 'TODO', ?, ?)`,
      ).bind(assignmentId, taskId, uid, respMap.get(uid) ?? "", scope.actorNorm, now),
    );
    stmts.push(
      scope.env.DB.prepare(
        `INSERT INTO pm_assignment_activity (id, assignment_id, actor_user_id, from_status, to_status, created_at)
         VALUES (?, ?, ?, NULL, 'TODO', ?)`,
      ).bind(crypto.randomUUID(), assignmentId, scope.actorNorm, now),
    );
  }

  await scope.env.DB.batch(stmts);

  await recordTaskActivity(scope.env, taskId, scope.actorNorm, "task.created", {
    title: input.title,
    category: input.category,
    status: input.status,
    priority: input.priority,
    assigneeCount: assigneeNorms.length,
  });

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "projects",
    recordId: taskId,
    action: "task.created",
    summary: `Created task "${input.title}"`,
    actor: scope.actor,
  });

  // Notify newly assigned users.
  const actorMap = await resolvePeopleMap(scope.env, [scope.actorNorm]);
  const actorName = actorMap.get(scope.actorNorm)?.name ?? scope.actor;
  await Promise.all(
    assigneePeople.map((person) =>
      sendTaskAssignedEmail(
        scope.env,
        person.email,
        { id: taskId, entityId: scope.entityId, title: input.title, priority: input.priority, dueDate },
        { assignedByEmail: scope.actor, assignedByName: actorName, responsibility: respMap.get(person.id) },
      ),
    ),
  );

  if (assigneePeople.length > 0) {
    const companyName = scope.tree.byId.get(scope.entityId)?.name ?? scope.entityId;
    const assigneeNames = assigneePeople.map((p) => p.name || p.email).join(", ");
    await dispatchIntegrationEvent(
      scope.env,
      {
        entityId: scope.entityId,
        event: "projects.task_assigned",
        title: `Task assigned: ${input.title}`,
        description: `**${actorName}** created and assigned **${input.title}** to **${assigneeNames}**.`,
        fields: [
          { name: "Assignees", value: assigneeNames, inline: true },
          { name: "Priority", value: input.priority, inline: true },
          { name: "Due Date", value: dueDate || "No due date", inline: true },
          { name: "Company", value: companyName, inline: true },
        ],
        url: "/next/projects",
      },
      ctxWaitUntil(c),
    );
  }

  const created = (await scope.env.DB.prepare("SELECT * FROM pm_tasks WHERE id = ?").bind(taskId).first<TaskRow>())!;
  const [hydrated] = await hydrateTasks(scope.env, [created]);
  return json(hydrated, 201);
});

// ---- Task Detail ----

tasksApi.get("/tasks/:id", async (c) => {
  const taskId = c.req.param("id");
  const { scope, row, headDeptIds, assignedUserNorms, authority } = await loadVisibleTask(c, taskId);

  const [hydratedList, commentsRes, activityRes, attachmentsRes, subtasksRes, dependenciesRes, workflowStatuses] =
    await Promise.all([
      hydrateTasks(scope.env, [row]),
      scope.env.DB.prepare("SELECT * FROM pm_task_comments WHERE task_id = ? ORDER BY created_at ASC LIMIT 200")
        .bind(taskId)
        .all<CommentRow>(),
      scope.env.DB.prepare("SELECT * FROM pm_task_activity WHERE task_id = ? ORDER BY created_at DESC LIMIT 100")
        .bind(taskId)
        .all<TaskActivityRow>(),
      scope.env.DB.prepare("SELECT * FROM pm_task_attachments WHERE task_id = ? ORDER BY created_at ASC")
        .bind(taskId)
        .all<AttachmentRow>(),
      scope.env.DB.prepare(
        "SELECT * FROM pm_task_subtasks WHERE task_id = ? ORDER BY position ASC, created_at ASC",
      )
        .bind(taskId)
        .all<SubtaskRow>(),
      scope.env.DB.prepare(
        `SELECT d.depends_on_task_id, t.title, t.status, t.priority, t.due_date
         FROM pm_task_dependencies d
         JOIN pm_tasks t ON t.id = d.depends_on_task_id
         WHERE d.task_id = ?
         ORDER BY d.created_at ASC`,
      )
        .bind(taskId)
        .all<DependencyRow>(),
      workflowForTask(scope.env, row.department_id),
    ]);

  const userIds: string[] = [
    ...commentsRes.results.map((x) => x.author_user_id),
    ...(activityRes.results.map((x) => x.actor_user_id).filter(Boolean) as string[]),
    ...attachmentsRes.results.map((x) => x.added_by_id),
  ];
  const peopleMap = await resolvePeopleMap(scope.env, userIds);

  const comments: PmTaskComment[] = commentsRes.results.map((cm) => {
    const norm = normaliseEmail(cm.author_user_id);
    return {
      id: cm.id,
      taskId: cm.task_id,
      authorUserId: norm,
      authorName: peopleMap.get(norm)?.name ?? cm.author_user_id,
      body: cm.body,
      createdAt: cm.created_at,
    };
  });

  const activity: PmTaskActivity[] = activityRes.results.map((ac) => {
    const norm = ac.actor_user_id ? normaliseEmail(ac.actor_user_id) : null;
    return {
      id: ac.id,
      taskId: ac.task_id,
      actorUserId: norm,
      actorName: norm ? (peopleMap.get(norm)?.name ?? norm) : "System",
      action: ac.action,
      detail: parseDetailJson(ac.detail),
      createdAt: ac.created_at,
    };
  });

  const attachments: PmTaskAttachment[] = attachmentsRes.results.map((at) => {
    const norm = normaliseEmail(at.added_by_id);
    return {
      id: at.id,
      taskId: at.task_id,
      entityId: at.entity_id,
      addedById: norm,
      addedByName: peopleMap.get(norm)?.name ?? at.added_by_id,
      originalName: at.original_name,
      mimeType: at.mime_type,
      sizeBytes: at.size_bytes,
      createdAt: at.created_at,
    };
  });

  const taskTarget = { creatorUserId: row.creator_user_id, departmentId: row.department_id };
  const canCloseOrDel = canCloseOrDeleteTask(
    taskTarget,
    scope.actorNorm,
    scope,
    assignedUserNorms,
    authority.managedUserNorms,
  );

  const subtasks: PmSubtask[] = subtasksRes.results.map(mapSubtaskRow);
  const dependencies: PmTaskDependency[] = dependenciesRes.results.map((d) => ({
    dependsOnTaskId: d.depends_on_task_id,
    title: d.title,
    status: d.status,
    priority: d.priority,
    dueDate: d.due_date,
  }));

  const payload: PmTaskDetail = {
    task: hydratedList[0],
    comments,
    activity,
    attachments,
    subtasks,
    dependencies,
    workflowStatuses,
    canEdit:
      row.status !== "CLOSED" &&
      canEditTask(taskTarget, scope.actorNorm, headDeptIds, assignedUserNorms, scope, authority.managedUserNorms),
    canClose: canCloseOrDel && row.status !== "CLOSED" && row.status !== "COMPLETED",
    canDelete: canCloseOrDel,
    canReopen: canReopenTask(scope) && (row.status === "CLOSED" || row.status === "COMPLETED"),
  };

  return json(payload);
});

// ---- Task Update ----

async function handleUpdateTask(c: Context<AppEnv>) {
  const taskId = c.req.param("id") || "";
  const { scope, row, assignments, headDeptIds, assignedUserNorms, participatingDeptIds, authority } =
    await loadVisibleTask(c, taskId);

  if (row.status === "CLOSED") {
    throw new InvoiceError("Closed tasks cannot be updated. Reopen the task first.", 409);
  }

  const taskTarget = { creatorUserId: row.creator_user_id, departmentId: row.department_id };
  if (!canEditTask(taskTarget, scope.actorNorm, headDeptIds, assignedUserNorms, scope, authority.managedUserNorms)) {
    throw new InvoiceError("You do not have permission to update this task", 403);
  }

  const input = await valid(c.get("ctx").request, PmTaskUpdateInput);

  const editingDetails =
    input.title !== undefined ||
    input.description !== undefined ||
    input.visibility !== undefined ||
    input.projectId !== undefined ||
    input.startDate !== undefined ||
    input.dueDate !== undefined ||
    input.labels !== undefined ||
    input.recurrenceRule !== undefined;

  const managesAssignee = [...assignedUserNorms].some((u) => authority.managedUserNorms.has(u));
  if (editingDetails && !sameUser(row.creator_user_id, scope.actorNorm) && !scope.isManager && !managesAssignee) {
    throw new InvoiceError("Only the task creator, line manager, or a Projects manager can edit task details", 403);
  }

  if (!editingDetails && input.status === undefined && input.priority === undefined) {
    throw new InvoiceError("Provide task details, a status, or a priority to update", 400);
  }

  // Validate status against department workflow or generic transitions.
  if (input.status !== undefined) {
    const workflowStatuses = await workflowForTask(scope.env, row.department_id);
    validateWorkflowStatus({
      currentStatus: row.status,
      nextStatus: input.status,
      workflowStatuses,
      hasDepartment: Boolean(row.department_id),
      isPrivileged: scope.isManager,
    });
  }

  // Validate visibility invariants if visibility is changing.
  const nextVisibility = input.visibility !== undefined ? input.visibility : row.visibility;
  if (input.visibility !== undefined) {
    if (row.category === "DEPARTMENT" && nextVisibility !== "DEPARTMENT") {
      throw new InvoiceError("Department tasks must stay visible to their department", 400);
    }
    if (row.category === "CROSS_DEPARTMENT" && !["DEPARTMENT", "PUBLIC"].includes(nextVisibility)) {
      throw new InvoiceError("Cross-department tasks must be visible to participating teams or everyone", 400);
    }
    if (
      nextVisibility === "DEPARTMENT" &&
      !row.department_id &&
      participatingDeptIds.length === 0
    ) {
      throw new InvoiceError("Department visibility requires at least one department", 400);
    }
  }

  const nextStart = input.startDate !== undefined ? (cleanOptionalDate(input.startDate) ?? null) : row.start_date;
  const nextDue = input.dueDate !== undefined ? (cleanOptionalDate(input.dueDate) ?? null) : row.due_date;
  if (nextStart && nextDue && nextDue < nextStart) {
    throw new InvoiceError("Due date cannot be earlier than start date", 400);
  }

  let nextProjectId = row.project_id;
  if (input.projectId !== undefined) {
    nextProjectId = input.projectId ? input.projectId.trim() : null;
    if (nextProjectId) {
      const proj = await scope.env.DB.prepare("SELECT id, entity_id FROM pm_projects WHERE id = ?")
        .bind(nextProjectId)
        .first<{ id: string; entity_id: string }>();
      if (!proj || proj.entity_id !== scope.entityId) {
        throw new InvoiceError("Selected project does not exist in this company", 404);
      }
    }
  }

  const nextTitle = input.title !== undefined ? input.title : row.title;
  const nextDescription = input.description !== undefined ? input.description : row.description;
  const nextStatus = input.status !== undefined ? input.status : row.status;
  const nextPriority = input.priority !== undefined ? input.priority : row.priority;
  const nextLabels = input.labels !== undefined ? JSON.stringify(input.labels) : row.labels;
  const currentRecurrenceRule = (row.recurrence_rule || "none") as PmRecurrenceRule;
  const nextRecurrenceRule: PmRecurrenceRule =
    input.recurrenceRule !== undefined ? input.recurrenceRule : currentRecurrenceRule;

  const now = nowIso();
  let nextCompletedAt = row.completed_at;
  if (nextStatus === "COMPLETED" && row.status !== "COMPLETED") {
    nextCompletedAt = now;
  } else if (nextStatus !== "COMPLETED" && row.status === "COMPLETED") {
    nextCompletedAt = null;
  }

  await scope.env.DB.prepare(
    `UPDATE pm_tasks
     SET title = ?, description = ?, visibility = ?, status = ?, priority = ?,
         project_id = ?, start_date = ?, due_date = ?, labels = ?, recurrence_rule = ?,
         completed_at = ?, updated_at = ?
     WHERE id = ?`,
  )
    .bind(
      nextTitle,
      nextDescription,
      nextVisibility,
      nextStatus,
      nextPriority,
      nextProjectId,
      nextStart,
      nextDue,
      nextLabels,
      nextRecurrenceRule,
      nextCompletedAt,
      now,
      taskId,
    )
    .run();

  const changes: Record<string, unknown> = {};
  if (nextTitle !== row.title) changes.title = { from: row.title, to: nextTitle };
  if (nextStatus !== row.status) changes.status = { from: row.status, to: nextStatus };
  if (nextPriority !== row.priority) changes.priority = { from: row.priority, to: nextPriority };
  if (nextVisibility !== row.visibility) changes.visibility = { from: row.visibility, to: nextVisibility };
  if (nextProjectId !== row.project_id) changes.projectId = { from: row.project_id, to: nextProjectId };
  if (nextDue !== row.due_date) changes.dueDate = { from: row.due_date, to: nextDue };
  if (nextRecurrenceRule !== currentRecurrenceRule) {
    changes.recurrenceRule = { from: currentRecurrenceRule, to: nextRecurrenceRule };
  }

  await recordTaskActivity(scope.env, taskId, scope.actorNorm, "task.updated", changes);

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "projects",
    recordId: taskId,
    action: nextStatus !== row.status ? `task.status.${nextStatus.toLowerCase()}` : "task.updated",
    summary:
      nextStatus !== row.status
        ? `Moved task "${nextTitle}" from ${row.status} to ${nextStatus}`
        : `Updated task "${nextTitle}"`,
    actor: scope.actor,
  });

  // Auto-spawn next occurrence for recurring tasks when transitioning into COMPLETED.
  if (nextStatus === "COMPLETED" && row.status !== "COMPLETED" && nextRecurrenceRule !== "none") {
    const existingChild = await scope.env.DB.prepare(
      "SELECT id FROM pm_tasks WHERE recurrence_parent_id = ? LIMIT 1",
    )
      .bind(taskId)
      .first<{ id: string }>();

    if (!existingChild) {
      const [workflowStatuses, existingSubtasksRes] = await Promise.all([
        workflowForTask(scope.env, row.department_id),
        scope.env.DB.prepare(
          "SELECT title, position FROM pm_task_subtasks WHERE task_id = ? ORDER BY position ASC, created_at ASC",
        )
          .bind(taskId)
          .all<{ title: string; position: number }>(),
      ]);

      const stageIds = workflowStatuses.map((s) => s.id);
      const initialStatus: PmTaskStatus = stageIds.includes("TODO")
        ? "TODO"
        : (stageIds.find((s) => s !== "BACKLOG" && s !== "COMPLETED" && s !== "CLOSED") ??
          stageIds.find((s) => s !== "COMPLETED" && s !== "CLOSED") ??
          "TODO");

      const spawnStart = shiftRecurrenceDate(nextStart, nextRecurrenceRule);
      const spawnDue = shiftRecurrenceDate(nextDue, nextRecurrenceRule);
      const spawnedTaskId = crypto.randomUUID();
      const spawnNow = nowIso();

      const spawnStmts: D1PreparedStatement[] = [
        scope.env.DB.prepare(
          `INSERT INTO pm_tasks (
             id, entity_id, title, description, category, visibility, status, priority,
             creator_user_id, department_id, project_id, primary_assignee_id,
             start_date, due_date, labels, recurrence_rule, recurrence_parent_id,
             completed_at, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
        ).bind(
          spawnedTaskId,
          scope.entityId,
          nextTitle,
          nextDescription,
          row.category,
          nextVisibility,
          initialStatus,
          nextPriority,
          row.creator_user_id,
          row.department_id,
          nextProjectId,
          row.primary_assignee_id,
          spawnStart,
          spawnDue,
          nextLabels,
          nextRecurrenceRule,
          taskId,
          spawnNow,
          spawnNow,
        ),
      ];

      for (const deptId of participatingDeptIds) {
        spawnStmts.push(
          scope.env.DB.prepare("INSERT OR IGNORE INTO pm_task_departments (task_id, department_id) VALUES (?, ?)").bind(
            spawnedTaskId,
            deptId,
          ),
        );
      }

      for (const a of assignments) {
        const assignmentId = crypto.randomUUID();
        spawnStmts.push(
          scope.env.DB.prepare(
            `INSERT INTO pm_task_assignments (id, task_id, user_id, responsibility, status, assigned_by_id, created_at)
             VALUES (?, ?, ?, ?, 'TODO', ?, ?)`,
          ).bind(assignmentId, spawnedTaskId, a.user_id, a.responsibility, scope.actorNorm, spawnNow),
        );
        spawnStmts.push(
          scope.env.DB.prepare(
            `INSERT INTO pm_assignment_activity (id, assignment_id, actor_user_id, from_status, to_status, created_at)
             VALUES (?, ?, ?, NULL, 'TODO', ?)`,
          ).bind(crypto.randomUUID(), assignmentId, scope.actorNorm, spawnNow),
        );
      }

      for (const st of existingSubtasksRes.results) {
        spawnStmts.push(
          scope.env.DB.prepare(
            `INSERT INTO pm_task_subtasks (id, task_id, title, done, position, created_by, completed_by, completed_at, created_at)
             VALUES (?, ?, ?, 0, ?, ?, NULL, NULL, ?)`,
          ).bind(crypto.randomUUID(), spawnedTaskId, st.title, st.position, scope.actorNorm, spawnNow),
        );
      }

      await scope.env.DB.batch(spawnStmts);

      await Promise.all([
        recordTaskActivity(scope.env, taskId, scope.actorNorm, "TASK_RECURRENCE_SPAWNED", {
          spawnedTaskId,
          recurrenceRule: nextRecurrenceRule,
          startDate: spawnStart,
          dueDate: spawnDue,
        }),
        recordTaskActivity(scope.env, spawnedTaskId, scope.actorNorm, "TASK_RECURRENCE_SPAWNED", {
          parentTaskId: taskId,
          recurrenceRule: nextRecurrenceRule,
          startDate: spawnStart,
          dueDate: spawnDue,
        }),
      ]);
    }
  }

  const updated = (await scope.env.DB.prepare("SELECT * FROM pm_tasks WHERE id = ?").bind(taskId).first<TaskRow>())!;
  const [hydrated] = await hydrateTasks(scope.env, [updated]);
  return json(hydrated);
}

tasksApi.put("/tasks/:id", handleUpdateTask);
tasksApi.patch("/tasks/:id", handleUpdateTask);

// ---- Task Delete ----

tasksApi.delete("/tasks/:id", async (c) => {
  const taskId = c.req.param("id");
  const { scope, row, assignedUserNorms, authority } = await loadVisibleTask(c, taskId);

  if (
    !canCloseOrDeleteTask(
      { creatorUserId: row.creator_user_id },
      scope.actorNorm,
      scope,
      assignedUserNorms,
      authority.managedUserNorms,
    )
  ) {
    throw new InvoiceError("Only the task creator, line manager, or a Projects manager can delete this task", 403);
  }

  // Clean up R2 attachment objects first if storage is configured.
  const { results: attachRows } = await scope.env.DB.prepare(
    "SELECT r2_key FROM pm_task_attachments WHERE task_id = ?",
  )
    .bind(taskId)
    .all<{ r2_key: string }>();

  if (attachRows.length && scope.env.FILES) {
    await Promise.all(
      attachRows.map((a) => scope.env.FILES!.delete(a.r2_key).catch(() => undefined)),
    );
  }

  await recordTaskActivity(scope.env, taskId, scope.actorNorm, "task.deleted", {
    title: row.title,
    status: row.status,
  });

  await scope.env.DB.prepare("DELETE FROM pm_tasks WHERE id = ?").bind(taskId).run();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "projects",
    recordId: taskId,
    action: "task.deleted",
    summary: `Deleted task "${row.title}"`,
    actor: scope.actor,
  });

  return json({ deleted: taskId });
});

// ---- Task Close (Cancel) & Reopen ----

tasksApi.post("/tasks/:id/close", async (c) => {
  const taskId = c.req.param("id");
  const input = await valid(c.get("ctx").request, PmTaskCloseInput);
  const { scope, row, assignedUserNorms, authority } = await loadVisibleTask(c, taskId);

  if (
    !canCloseOrDeleteTask(
      { creatorUserId: row.creator_user_id },
      scope.actorNorm,
      scope,
      assignedUserNorms,
      authority.managedUserNorms,
    )
  ) {
    throw new InvoiceError("Only the task creator, line manager, or a Projects manager can close this task", 403);
  }
  if (row.status === "COMPLETED") {
    throw new InvoiceError("Completed tasks cannot be cancelled", 409);
  }
  if (row.status === "CLOSED") {
    throw new InvoiceError("This task is already closed", 409);
  }

  const now = nowIso();
  await scope.env.DB.prepare(
    `UPDATE pm_tasks
     SET status = 'CLOSED', closed_at = ?, closed_by_id = ?, closure_reason = ?, updated_at = ?
     WHERE id = ?`,
  )
    .bind(now, scope.actorNorm, input.reason, now, taskId)
    .run();

  await recordTaskActivity(scope.env, taskId, scope.actorNorm, "task.closed", {
    fromStatus: row.status,
    reason: input.reason,
  });

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "projects",
    recordId: taskId,
    action: "task.closed",
    summary: `Closed task "${row.title}"`,
    actor: scope.actor,
  });

  const updated = (await scope.env.DB.prepare("SELECT * FROM pm_tasks WHERE id = ?").bind(taskId).first<TaskRow>())!;
  const [hydrated] = await hydrateTasks(scope.env, [updated]);
  return json(hydrated);
});

tasksApi.post("/tasks/:id/reopen", async (c) => {
  const taskId = c.req.param("id");
  const { scope, row } = await loadVisibleTask(c, taskId);

  if (!canReopenTask(scope)) {
    throw new InvoiceError("Reopening tasks requires the Projects manager or admin role", 403);
  }
  if (row.status !== "CLOSED" && row.status !== "COMPLETED") {
    throw new InvoiceError("Only closed or completed tasks can be reopened", 409);
  }

  const workflow = await workflowForTask(scope.env, row.department_id);
  const stageIds = workflow.map((s) => s.id);
  const reopenStatus: PmTaskStatus = stageIds.includes("TODO")
    ? "TODO"
    : (stageIds.find((s) => s !== "COMPLETED" && s !== "CLOSED") ?? "TODO");

  const now = nowIso();
  await scope.env.DB.prepare(
    `UPDATE pm_tasks
     SET status = ?, completed_at = NULL, closed_at = NULL, closed_by_id = NULL, closure_reason = NULL, updated_at = ?
     WHERE id = ?`,
  )
    .bind(reopenStatus, now, taskId)
    .run();

  await recordTaskActivity(scope.env, taskId, scope.actorNorm, "task.reopened", {
    fromStatus: row.status,
    toStatus: reopenStatus,
  });

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "projects",
    recordId: taskId,
    action: "task.reopened",
    summary: `Reopened task "${row.title}"`,
    actor: scope.actor,
  });

  const updated = (await scope.env.DB.prepare("SELECT * FROM pm_tasks WHERE id = ?").bind(taskId).first<TaskRow>())!;
  const [hydrated] = await hydrateTasks(scope.env, [updated]);
  return json(hydrated);
});

// ---- Task Assignments ----

tasksApi.post("/tasks/:id/assignments", async (c) => {
  const taskId = c.req.param("id");
  const input = await valid(c.get("ctx").request, PmTaskAssignmentInput);
  const { scope, row, assignments, headDeptIds, assignedUserNorms, authority } = await loadVisibleTask(c, taskId);

  if (row.status === "CLOSED") {
    throw new InvoiceError("Closed tasks cannot be reassigned. Reopen the task first.", 409);
  }

  if (
    !canManageTaskAssignees(
      { creatorUserId: row.creator_user_id, departmentId: row.department_id },
      scope.actorNorm,
      headDeptIds,
      scope,
      assignedUserNorms,
      authority.managedUserNorms,
    )
  ) {
    throw new InvoiceError("Only the task creator, department head, line manager, or Projects manager can change assignees", 403);
  }

  const respMap = new Map<string, string>();
  for (const r of input.responsibilities) {
    respMap.set(normaliseEmail(r.userId), r.responsibility.trim().slice(0, 300));
  }
  const assigneeNorms = [...new Set([...input.assigneeIds.map(normaliseEmail), ...respMap.keys()])];
  const people = await assertScopedUsers(scope, assigneeNorms, "assignee");

  if (row.category === "DEPARTMENT" && row.department_id) {
    const [deptRow, membersRes] = await Promise.all([
      scope.env.DB.prepare("SELECT head_user_id FROM pm_departments WHERE id = ?")
        .bind(row.department_id)
        .first<{ head_user_id: string | null }>(),
      scope.env.DB.prepare("SELECT user_id FROM pm_department_members WHERE department_id = ?")
        .bind(row.department_id)
        .all<{ user_id: string }>(),
    ]);
    if (
      !validateDepartmentAssignees(
        assigneeNorms,
        membersRes.results.map((m) => m.user_id),
        deptRow?.head_user_id ?? null,
      )
    ) {
      throw new InvoiceError("Department tasks can only be assigned to members of that department", 403);
    }
  }

  for (const targetNorm of assigneeNorms) {
    if (!canAssignToUser(targetNorm, scope.actorNorm, authority, scope)) {
      throw new InvoiceError(
        "You can only assign tasks to yourself, your operational or functional direct reports, your team or component members, or with the Projects manager or admin role",
        403,
      );
    }
  }

  const existingByUser = new Map(assignments.map((a) => [normaliseEmail(a.user_id), a]));
  const now = nowIso();
  const stmts: D1PreparedStatement[] = [];
  const newlyAddedNorms: string[] = [];

  for (const uid of assigneeNorms) {
    const existing = existingByUser.get(uid);
    const resp = respMap.get(uid);
    if (existing) {
      if (resp !== undefined && resp !== existing.responsibility) {
        stmts.push(
          scope.env.DB.prepare("UPDATE pm_task_assignments SET responsibility = ? WHERE id = ?").bind(
            resp,
            existing.id,
          ),
        );
      }
    } else {
      const assignmentId = crypto.randomUUID();
      newlyAddedNorms.push(uid);
      stmts.push(
        scope.env.DB.prepare(
          `INSERT INTO pm_task_assignments (id, task_id, user_id, responsibility, status, assigned_by_id, created_at)
           VALUES (?, ?, ?, ?, 'TODO', ?, ?)`,
        ).bind(assignmentId, taskId, uid, resp ?? "", scope.actorNorm, now),
      );
      stmts.push(
        scope.env.DB.prepare(
          `INSERT INTO pm_assignment_activity (id, assignment_id, actor_user_id, from_status, to_status, created_at)
           VALUES (?, ?, ?, NULL, 'TODO', ?)`,
        ).bind(crypto.randomUUID(), assignmentId, scope.actorNorm, now),
      );
    }
  }

  const nextPrimary = row.primary_assignee_id ?? assigneeNorms[0] ?? null;
  stmts.push(
    scope.env.DB.prepare("UPDATE pm_tasks SET primary_assignee_id = ?, updated_at = ? WHERE id = ?").bind(
      nextPrimary,
      now,
      taskId,
    ),
  );

  if (stmts.length) await scope.env.DB.batch(stmts);

  await recordTaskActivity(scope.env, taskId, scope.actorNorm, "task.assigned", {
    added: newlyAddedNorms,
    totalUpdated: assigneeNorms.length,
  });

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "projects",
    recordId: taskId,
    action: "task.assigned",
    summary: `Updated assignees on task "${row.title}"`,
    actor: scope.actor,
  });

  if (newlyAddedNorms.length) {
    const newlySet = new Set(newlyAddedNorms);
    const actorMap = await resolvePeopleMap(scope.env, [scope.actorNorm]);
    const actorName = actorMap.get(scope.actorNorm)?.name ?? scope.actor;
    const newlyAddedPeople = people.filter((p) => newlySet.has(p.id));
    await Promise.all(
      newlyAddedPeople.map((person) =>
        sendTaskAssignedEmail(
          scope.env,
          person.email,
          { id: taskId, entityId: scope.entityId, title: row.title, priority: row.priority, dueDate: row.due_date },
          { assignedByEmail: scope.actor, assignedByName: actorName, responsibility: respMap.get(person.id) },
        ),
      ),
    );

    if (newlyAddedPeople.length > 0) {
      const companyName = scope.tree.byId.get(scope.entityId)?.name ?? scope.entityId;
      const assigneeNames = newlyAddedPeople.map((p) => p.name || p.email).join(", ");
      await dispatchIntegrationEvent(
        scope.env,
        {
          entityId: scope.entityId,
          event: "projects.task_assigned",
          title: `Task assigned: ${row.title}`,
          description: `**${actorName}** assigned **${row.title}** to **${assigneeNames}**.`,
          fields: [
            { name: "Assignees", value: assigneeNames, inline: true },
            { name: "Priority", value: row.priority, inline: true },
            { name: "Due Date", value: row.due_date || "No due date", inline: true },
            { name: "Company", value: companyName, inline: true },
          ],
          url: "/next/projects",
        },
        ctxWaitUntil(c),
      );
    }
  }

  const refreshed = (await scope.env.DB.prepare("SELECT * FROM pm_tasks WHERE id = ?").bind(taskId).first<TaskRow>())!;
  const [hydrated] = await hydrateTasks(scope.env, [refreshed]);
  return json({ assignees: hydrated.assignees });
});

async function handleUpdateAssignment(c: Context<AppEnv>) {
  const taskId = c.req.param("id") || "";
  const assignmentId = c.req.param("assignmentId") || "";
  const input = await valid(c.get("ctx").request, PmTaskAssignmentUpdateInput);
  const { scope, row, assignments, headDeptIds, authority } = await loadVisibleTask(c, taskId);

  if (row.status === "CLOSED") {
    throw new InvoiceError("Closed tasks cannot be updated. Reopen the task first.", 409);
  }

  const assignment = assignments.find((a) => a.id === assignmentId);
  if (!assignment) throw new InvoiceError("Assignment not found", 404);

  const canUpdate =
    sameUser(assignment.user_id, scope.actorNorm) ||
    sameUser(row.creator_user_id, scope.actorNorm) ||
    (row.department_id && headDeptIds.has(row.department_id)) ||
    authority.managedUserNorms.has(normaliseEmail(assignment.user_id)) ||
    scope.isManager;

  if (!canUpdate) {
    throw new InvoiceError("You do not have permission to update this assignment", 403);
  }

  const now = nowIso();
  await scope.env.DB.batch([
    scope.env.DB.prepare("UPDATE pm_task_assignments SET status = ? WHERE id = ?").bind(
      input.status,
      assignmentId,
    ),
    scope.env.DB.prepare("UPDATE pm_tasks SET updated_at = ? WHERE id = ?").bind(now, taskId),
  ]);

  await recordAssignmentActivity(scope.env, assignmentId, scope.actorNorm, assignment.status, input.status);
  await recordTaskActivity(scope.env, taskId, scope.actorNorm, "assignment.status_updated", {
    assignmentId,
    userId: assignment.user_id,
    fromStatus: assignment.status,
    toStatus: input.status,
  });

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "projects",
    recordId: taskId,
    action: "assignment.updated",
    summary: `Updated assignment status on "${row.title}" to ${input.status}`,
    actor: scope.actor,
  });

  const peopleMap = await resolvePeopleMap(scope.env, [assignment.user_id]);
  const norm = normaliseEmail(assignment.user_id);
  const person = peopleMap.get(norm);

  const payload: PmTaskAssignee = {
    assignmentId: assignment.id,
    id: norm,
    email: person?.email ?? assignment.user_id,
    name: person?.name ?? assignment.user_id,
    avatarUrl: person?.avatarUrl ?? null,
    responsibility: assignment.responsibility,
    status: input.status,
    assignedById: assignment.assigned_by_id,
    assignedAt: assignment.created_at,
  };

  return json(payload);
}

tasksApi.put("/tasks/:id/assignments/:assignmentId", handleUpdateAssignment);
tasksApi.patch("/tasks/:id/assignments/:assignmentId", handleUpdateAssignment);

tasksApi.delete("/tasks/:id/assignments/:assignmentId", async (c) => {
  const taskId = c.req.param("id");
  const assignmentId = c.req.param("assignmentId");
  const { scope, row, assignments, headDeptIds, assignedUserNorms, authority } = await loadVisibleTask(c, taskId);

  if (row.status === "CLOSED") {
    throw new InvoiceError("Closed tasks cannot be modified. Reopen the task first.", 409);
  }

  if (
    !canManageTaskAssignees(
      { creatorUserId: row.creator_user_id, departmentId: row.department_id },
      scope.actorNorm,
      headDeptIds,
      scope,
      assignedUserNorms,
      authority.managedUserNorms,
    )
  ) {
    throw new InvoiceError("Only the task creator, department head, line manager, or Projects manager can remove assignees", 403);
  }

  const assignment = assignments.find((a) => a.id === assignmentId);
  if (!assignment) throw new InvoiceError("Assignment not found", 404);

  const remaining = assignments.filter((a) => a.id !== assignmentId);
  const nextPrimary = sameUser(row.primary_assignee_id, assignment.user_id)
    ? (remaining[0]?.user_id ?? null)
    : row.primary_assignee_id;

  await scope.env.DB.batch([
    scope.env.DB.prepare("DELETE FROM pm_task_assignments WHERE id = ?").bind(assignmentId),
    scope.env.DB.prepare("UPDATE pm_tasks SET primary_assignee_id = ?, updated_at = ? WHERE id = ?").bind(
      nextPrimary,
      nowIso(),
      taskId,
    ),
  ]);

  await recordTaskActivity(scope.env, taskId, scope.actorNorm, "assignment.removed", {
    assignmentId,
    userId: assignment.user_id,
  });

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "projects",
    recordId: taskId,
    action: "assignment.removed",
    summary: `Removed assignee ${assignment.user_id} from task "${row.title}"`,
    actor: scope.actor,
  });

  return json({ deleted: assignmentId });
});

// ---- Task Comments ----

tasksApi.get("/tasks/:id/comments", async (c) => {
  const taskId = c.req.param("id");
  const { scope } = await loadVisibleTask(c, taskId);

  const { results } = await scope.env.DB.prepare(
    "SELECT * FROM pm_task_comments WHERE task_id = ? ORDER BY created_at ASC LIMIT 200",
  )
    .bind(taskId)
    .all<CommentRow>();

  const peopleMap = await resolvePeopleMap(
    scope.env,
    results.map((r) => r.author_user_id),
  );

  const comments: PmTaskComment[] = results.map((cm) => {
    const norm = normaliseEmail(cm.author_user_id);
    return {
      id: cm.id,
      taskId: cm.task_id,
      authorUserId: norm,
      authorName: peopleMap.get(norm)?.name ?? cm.author_user_id,
      body: cm.body,
      createdAt: cm.created_at,
    };
  });

  return json({ comments });
});

tasksApi.post("/tasks/:id/comments", async (c) => {
  const taskId = c.req.param("id");
  const input = await valid(c.get("ctx").request, PmTaskCommentInput);
  const { scope, row } = await loadVisibleTask(c, taskId);

  const id = crypto.randomUUID();
  const now = nowIso();

  await scope.env.DB.batch([
    scope.env.DB.prepare(
      "INSERT INTO pm_task_comments (id, task_id, author_user_id, body, created_at) VALUES (?, ?, ?, ?, ?)",
    ).bind(id, taskId, scope.actorNorm, input.body, now),
    scope.env.DB.prepare("UPDATE pm_tasks SET updated_at = ? WHERE id = ?").bind(now, taskId),
  ]);

  await recordTaskActivity(scope.env, taskId, scope.actorNorm, "task.commented", {
    commentId: id,
  });

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "projects",
    recordId: taskId,
    action: "task.commented",
    summary: `Commented on task "${row.title}"`,
    actor: scope.actor,
  });

  const peopleMap = await resolvePeopleMap(scope.env, [scope.actorNorm]);
  const payload: PmTaskComment = {
    id,
    taskId,
    authorUserId: scope.actorNorm,
    authorName: peopleMap.get(scope.actorNorm)?.name ?? scope.actor,
    body: input.body,
    createdAt: now,
  };

  return json(payload, 201);
});

// ---- Task Subtasks / Checklists ----

tasksApi.post("/tasks/:id/subtasks", async (c) => {
  const taskId = c.req.param("id");
  const input = await valid(c.get("ctx").request, CreatePmSubtaskInput);
  const { scope, row, headDeptIds, assignedUserNorms, authority } = await loadVisibleTask(c, taskId);

  if (row.status === "CLOSED") {
    throw new InvoiceError("Closed tasks cannot be modified. Reopen the task first.", 409);
  }
  if (
    !canEditTask(
      { creatorUserId: row.creator_user_id, departmentId: row.department_id },
      scope.actorNorm,
      headDeptIds,
      assignedUserNorms,
      scope,
      authority.managedUserNorms,
    )
  ) {
    throw new InvoiceError("You do not have permission to add subtasks to this task", 403);
  }

  let position = input.position;
  if (position === undefined) {
    const posRow = await scope.env.DB.prepare(
      "SELECT COALESCE(MAX(position), -1) + 1 AS next_pos FROM pm_task_subtasks WHERE task_id = ?",
    )
      .bind(taskId)
      .first<{ next_pos: number }>();
    position = posRow?.next_pos ?? 0;
  }

  const id = crypto.randomUUID();
  const now = nowIso();

  await scope.env.DB.batch([
    scope.env.DB.prepare(
      `INSERT INTO pm_task_subtasks (id, task_id, title, done, position, created_by, completed_by, completed_at, created_at)
       VALUES (?, ?, ?, 0, ?, ?, NULL, NULL, ?)`,
    ).bind(id, taskId, input.title, position, scope.actorNorm, now),
    scope.env.DB.prepare("UPDATE pm_tasks SET updated_at = ? WHERE id = ?").bind(now, taskId),
  ]);

  await recordTaskActivity(scope.env, taskId, scope.actorNorm, "subtask.created", {
    subtaskId: id,
    title: input.title,
  });

  const payload: PmSubtask = {
    id,
    taskId,
    title: input.title,
    done: false,
    position,
    createdBy: scope.actorNorm,
    completedBy: null,
    completedAt: null,
    createdAt: now,
  };
  return json(payload, 201);
});

async function handleUpdateSubtask(c: Context<AppEnv>) {
  const taskId = c.req.param("id") || "";
  const subtaskId = c.req.param("subtaskId") || "";
  const input = await valid(c.get("ctx").request, UpdatePmSubtaskInput);
  const { scope, row, headDeptIds, assignedUserNorms, authority } = await loadVisibleTask(c, taskId);

  if (row.status === "CLOSED") {
    throw new InvoiceError("Closed tasks cannot be modified. Reopen the task first.", 409);
  }
  if (
    !canEditTask(
      { creatorUserId: row.creator_user_id, departmentId: row.department_id },
      scope.actorNorm,
      headDeptIds,
      assignedUserNorms,
      scope,
      authority.managedUserNorms,
    )
  ) {
    throw new InvoiceError("You do not have permission to update subtasks on this task", 403);
  }

  const existing = await scope.env.DB.prepare(
    "SELECT * FROM pm_task_subtasks WHERE id = ? AND task_id = ?",
  )
    .bind(subtaskId, taskId)
    .first<SubtaskRow>();
  if (!existing) throw new InvoiceError("Subtask not found", 404);

  const now = nowIso();
  const nextTitle = input.title !== undefined ? input.title : existing.title;
  const nextPosition = input.position !== undefined ? input.position : existing.position;
  const nextDone = input.done !== undefined ? (input.done ? 1 : 0) : existing.done;

  let nextCompletedBy = existing.completed_by;
  let nextCompletedAt = existing.completed_at;
  if (input.done !== undefined) {
    if (input.done && !existing.done) {
      nextCompletedBy = scope.actorNorm;
      nextCompletedAt = now;
    } else if (!input.done && existing.done) {
      nextCompletedBy = null;
      nextCompletedAt = null;
    }
  }

  await scope.env.DB.batch([
    scope.env.DB.prepare(
      `UPDATE pm_task_subtasks
       SET title = ?, done = ?, position = ?, completed_by = ?, completed_at = ?
       WHERE id = ? AND task_id = ?`,
    ).bind(nextTitle, nextDone, nextPosition, nextCompletedBy, nextCompletedAt, subtaskId, taskId),
    scope.env.DB.prepare("UPDATE pm_tasks SET updated_at = ? WHERE id = ?").bind(now, taskId),
  ]);

  const action =
    input.done !== undefined && nextDone !== existing.done
      ? nextDone
        ? "subtask.completed"
        : "subtask.reopened"
      : "subtask.updated";
  await recordTaskActivity(scope.env, taskId, scope.actorNorm, action, {
    subtaskId,
    title: nextTitle,
    done: Boolean(nextDone),
  });

  const updated = (await scope.env.DB.prepare("SELECT * FROM pm_task_subtasks WHERE id = ?")
    .bind(subtaskId)
    .first<SubtaskRow>())!;
  return json(mapSubtaskRow(updated));
}

tasksApi.patch("/tasks/:id/subtasks/:subtaskId", handleUpdateSubtask);
tasksApi.put("/tasks/:id/subtasks/:subtaskId", handleUpdateSubtask);

tasksApi.delete("/tasks/:id/subtasks/:subtaskId", async (c) => {
  const taskId = c.req.param("id");
  const subtaskId = c.req.param("subtaskId");
  const { scope, row, headDeptIds, assignedUserNorms, authority } = await loadVisibleTask(c, taskId);

  if (row.status === "CLOSED") {
    throw new InvoiceError("Closed tasks cannot be modified. Reopen the task first.", 409);
  }
  if (
    !canEditTask(
      { creatorUserId: row.creator_user_id, departmentId: row.department_id },
      scope.actorNorm,
      headDeptIds,
      assignedUserNorms,
      scope,
      authority.managedUserNorms,
    )
  ) {
    throw new InvoiceError("You do not have permission to delete subtasks on this task", 403);
  }

  const existing = await scope.env.DB.prepare(
    "SELECT id, title FROM pm_task_subtasks WHERE id = ? AND task_id = ?",
  )
    .bind(subtaskId, taskId)
    .first<{ id: string; title: string }>();
  if (!existing) throw new InvoiceError("Subtask not found", 404);

  await scope.env.DB.batch([
    scope.env.DB.prepare("DELETE FROM pm_task_subtasks WHERE id = ? AND task_id = ?").bind(subtaskId, taskId),
    scope.env.DB.prepare("UPDATE pm_tasks SET updated_at = ? WHERE id = ?").bind(nowIso(), taskId),
  ]);

  await recordTaskActivity(scope.env, taskId, scope.actorNorm, "subtask.deleted", {
    subtaskId,
    title: existing.title,
  });

  return json({ deleted: subtaskId });
});

// ---- Task Dependencies (with Circular Dependency Detection) ----

tasksApi.post("/tasks/:id/dependencies", async (c) => {
  const taskId = c.req.param("id");
  const input = await valid(c.get("ctx").request, CreatePmDependencyInput);
  const { scope, row, headDeptIds, assignedUserNorms, authority } = await loadVisibleTask(c, taskId);

  if (row.status === "CLOSED") {
    throw new InvoiceError("Closed tasks cannot be modified. Reopen the task first.", 409);
  }
  if (
    !canEditTask(
      { creatorUserId: row.creator_user_id, departmentId: row.department_id },
      scope.actorNorm,
      headDeptIds,
      assignedUserNorms,
      scope,
      authority.managedUserNorms,
    )
  ) {
    throw new InvoiceError("You do not have permission to manage dependencies on this task", 403);
  }

  const dependsOnId = input.dependsOnTaskId.trim();
  if (dependsOnId === taskId) {
    throw new InvoiceError("A task cannot depend on itself", 400);
  }

  const target = await scope.env.DB.prepare(
    "SELECT id, entity_id, title, status, priority, due_date FROM pm_tasks WHERE id = ?",
  )
    .bind(dependsOnId)
    .first<{
      id: string;
      entity_id: string;
      title: string;
      status: PmTaskStatus;
      priority: PmTaskPriority;
      due_date: string | null;
    }>();
  if (!target || target.entity_id !== scope.entityId) {
    throw new InvoiceError("Blocking task not found in this company", 404);
  }

  const existing = await scope.env.DB.prepare(
    "SELECT 1 AS x FROM pm_task_dependencies WHERE task_id = ? AND depends_on_task_id = ?",
  )
    .bind(taskId, dependsOnId)
    .first<{ x: number }>();
  if (existing) {
    throw new InvoiceError("This dependency already exists", 409);
  }

  // Cycle detection via BFS: adding taskId -> dependsOnId creates a cycle iff taskId is reachable from dependsOnId.
  const { results: edges } = await scope.env.DB.prepare(
    `SELECT d.task_id, d.depends_on_task_id
     FROM pm_task_dependencies d
     JOIN pm_tasks t ON t.id = d.task_id
     WHERE t.entity_id = ?`,
  )
    .bind(scope.entityId)
    .all<{ task_id: string; depends_on_task_id: string }>();

  const adj = new Map<string, string[]>();
  for (const e of edges) {
    const list = adj.get(e.task_id) ?? [];
    list.push(e.depends_on_task_id);
    adj.set(e.task_id, list);
  }

  const visited = new Set<string>([dependsOnId]);
  const queue: string[] = [dependsOnId];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const next of adj.get(cur) ?? []) {
      if (next === taskId) {
        throw new InvoiceError("Circular dependency detected", 400);
      }
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }

  const now = nowIso();
  await scope.env.DB.batch([
    scope.env.DB.prepare(
      "INSERT INTO pm_task_dependencies (task_id, depends_on_task_id, created_by, created_at) VALUES (?, ?, ?, ?)",
    ).bind(taskId, dependsOnId, scope.actorNorm, now),
    scope.env.DB.prepare("UPDATE pm_tasks SET updated_at = ? WHERE id = ?").bind(now, taskId),
  ]);

  await recordTaskActivity(scope.env, taskId, scope.actorNorm, "dependency.added", {
    dependsOnTaskId: target.id,
    title: target.title,
  });

  const payload: PmTaskDependency = {
    dependsOnTaskId: target.id,
    title: target.title,
    status: target.status,
    priority: target.priority,
    dueDate: target.due_date,
  };
  return json(payload, 201);
});

tasksApi.delete("/tasks/:id/dependencies/:dependsOnId", async (c) => {
  const taskId = c.req.param("id");
  const dependsOnId = c.req.param("dependsOnId");
  const { scope, row, headDeptIds, assignedUserNorms, authority } = await loadVisibleTask(c, taskId);

  if (row.status === "CLOSED") {
    throw new InvoiceError("Closed tasks cannot be modified. Reopen the task first.", 409);
  }
  if (
    !canEditTask(
      { creatorUserId: row.creator_user_id, departmentId: row.department_id },
      scope.actorNorm,
      headDeptIds,
      assignedUserNorms,
      scope,
      authority.managedUserNorms,
    )
  ) {
    throw new InvoiceError("You do not have permission to manage dependencies on this task", 403);
  }

  const existing = await scope.env.DB.prepare(
    "SELECT 1 AS x FROM pm_task_dependencies WHERE task_id = ? AND depends_on_task_id = ?",
  )
    .bind(taskId, dependsOnId)
    .first<{ x: number }>();
  if (!existing) throw new InvoiceError("Dependency not found", 404);

  await scope.env.DB.batch([
    scope.env.DB.prepare("DELETE FROM pm_task_dependencies WHERE task_id = ? AND depends_on_task_id = ?").bind(
      taskId,
      dependsOnId,
    ),
    scope.env.DB.prepare("UPDATE pm_tasks SET updated_at = ? WHERE id = ?").bind(nowIso(), taskId),
  ]);

  await recordTaskActivity(scope.env, taskId, scope.actorNorm, "dependency.removed", {
    dependsOnTaskId: dependsOnId,
  });

  return json({ deleted: dependsOnId });
});

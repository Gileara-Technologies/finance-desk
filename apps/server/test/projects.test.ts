// Centra Projects (Package 6 migration):
// Departments & custom per-department workflows, Projects CRUD & Dashboard KPIs,
// Individual / Department / Cross-department tasks, visibility enforcement,
// multi-assignee responsibilities & per-assignee status tracking, comments,
// R2 attachment upload/download/delete, cancellation & manager-only reopen,
// archive view, entity isolation, disabled module gate, DB immutability triggers,
// and Finance cost-centre `/api/projects` compatibility.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};

const ENTITY = "gileara";
const UNIT = "gileara-technologies";
const OTHER_ENTITY = "fortitier";

const pmManager = "pm.manager@gmail.com";
const pmLead = "pm.lead@gmail.com";
const engHead = "eng.head@gmail.com";
const engStaff = "eng.staff@gmail.com";
const opsHead = "ops.head@gmail.com";
const opsStaff = "ops.staff@gmail.com";
const outsiderStaff = "outside.staff@gmail.com";
const financeUser = "pm.finance@gmail.com";
const otherEntityUser = "fort.manager@gmail.com";

const norm = (email: string) => email.replace(/\./g, "").replace("@gmailcom", "@gmail.com");

async function call(
  method: string,
  path: string,
  opts: { as?: string; body?: unknown; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...opts.headers };
  if (opts.as) headers.Authorization = `Bearer ${tokens[opts.as]}`;
  const res = await mf.dispatchFetch(`http://localhost${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* plain text */
  }
  return { status: res.status, data, headers: res.headers };
}

async function seedUser(
  email: string,
  pmRole: "staff" | "lead" | "manager" | "admin",
  unit = ENTITY,
  financeRole = "staff",
) {
  await db
    .prepare("INSERT INTO users (email_norm, email, name, created_at) VALUES (?, ?, ?, 'now') ON CONFLICT DO NOTHING")
    .bind(norm(email), email, email.split("@")[0])
    .run();
  await db
    .prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?) ON CONFLICT DO NOTHING")
    .bind(norm(email), unit, financeRole)
    .run();
  await db
    .prepare(
      "INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at) VALUES (?, ?, 'projects', ?, 'test', 'now') ON CONFLICT(email_norm, entity_id, module) DO UPDATE SET role = excluded.role",
    )
    .bind(norm(email), unit, pmRole)
    .run();
  tokens[email] = (await call("POST", "/auth/dev", { body: { email } })).data.token;
}

const today = new Date().toISOString().slice(0, 10);
const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
const nextWeek = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);

let deptEng = "";
let deptOps = "";
let projectAlpha = "";
let deptTaskId = "";
let crossTaskId = "";
let privateTaskId = "";
let publicTaskId = "";
let trackedAssignmentId = "";

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-projects-${Date.now()}` },
    r2Buckets: ["FILES"],
    bindings: { DEV_AUTH: "1", APP_URL: "https://centra.example.test" },
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8")
      .split(/;\s*$/m)
      .map((s) => s.replace(/--.*$/gm, "").trim())
      .filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }

  await seedUser(pmManager, "manager", ENTITY, "approver");
  await seedUser(pmLead, "lead", ENTITY, "staff");
  await seedUser(engHead, "staff", UNIT, "staff");
  await seedUser(engStaff, "staff", UNIT, "staff");
  await seedUser(opsHead, "staff", ENTITY, "staff");
  await seedUser(opsStaff, "staff", ENTITY, "staff");
  await seedUser(outsiderStaff, "staff", ENTITY, "staff");
  await seedUser(financeUser, "staff", ENTITY, "finance");
  await seedUser(otherEntityUser, "manager", OTHER_ENTITY, "admin");
}, 180_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("departments CRUD, team members & custom department workflow", () => {
  it("creates, updates, deletes departments and manages department members with role checks", async () => {
    // Staff cannot create departments
    const denied = await call("POST", "/api/projects/departments", {
      as: engStaff,
      body: { entityId: ENTITY, name: "Unauthorized Dept" },
    });
    expect(denied.status).toBe(403);

    // Manager creates Engineering department with head & member
    const eng = await call("POST", "/api/projects/departments", {
      as: pmManager,
      body: {
        entityId: ENTITY,
        name: "Engineering",
        headUserId: engHead,
        memberIds: [engStaff],
      },
    });
    expect(eng.status).toBe(201);
    expect(eng.data).toMatchObject({
      entityId: ENTITY,
      name: "Engineering",
      headUserId: norm(engHead),
      memberCount: 2, // head auto-included + engStaff
    });
    deptEng = eng.data.id;

    // Duplicate department name rejected with 409
    const dup = await call("POST", "/api/projects/departments", {
      as: pmManager,
      body: { entityId: ENTITY, name: "engineering" },
    });
    expect(dup.status).toBe(409);

    // Create Operations department
    const ops = await call("POST", "/api/projects/departments", {
      as: pmManager,
      body: {
        entityId: ENTITY,
        name: "Operations",
        headUserId: opsHead,
        memberIds: [opsStaff],
      },
    });
    expect(ops.status).toBe(201);
    deptOps = ops.data.id;

    // Create & delete a scratch department
    const scratch = await call("POST", "/api/projects/departments", {
      as: pmManager,
      body: { entityId: ENTITY, name: "Scratch Dept" },
    });
    expect(scratch.status).toBe(201);
    const del = await call("DELETE", `/api/projects/departments/${scratch.data.id}`, { as: pmManager });
    expect(del.status).toBe(200);
    expect(del.data).toEqual({ deleted: scratch.data.id });

    // Department head can add and remove members; non-head staff cannot
    const badAdd = await call("POST", `/api/projects/departments/${deptEng}/members`, {
      as: engStaff,
      body: { userId: pmLead },
    });
    expect(badAdd.status).toBe(403);

    const added = await call("POST", `/api/projects/departments/${deptEng}/members`, {
      as: engHead,
      body: { userId: pmLead },
    });
    expect(added.status).toBe(200);
    expect(added.data.memberIds).toContain(norm(pmLead));

    const removed = await call(
      "DELETE",
      `/api/projects/departments/${deptEng}/members/${encodeURIComponent(pmLead)}`,
      { as: engHead },
    );
    expect(removed.status).toBe(200);
    expect(removed.data.memberIds).not.toContain(norm(pmLead));

    // Update department name
    const renamed = await call("PUT", `/api/projects/departments/${deptEng}`, {
      as: pmManager,
      body: { name: "Platform Engineering" },
    });
    expect(renamed.status).toBe(200);
    expect(renamed.data.name).toBe("Platform Engineering");

    // List departments
    const list = await call("GET", `/api/projects/departments?entityId=${ENTITY}`, { as: engStaff });
    expect(list.status).toBe(200);
    expect(list.data.departments.map((d: any) => d.id)).toEqual(expect.arrayContaining([deptEng, deptOps]));
  });

  it("updates custom department workflow and enforces stages on task status transitions", async () => {
    // Reject CLOSED in workflow stages
    const badClosed = await call("PUT", `/api/projects/departments/${deptEng}/workflow`, {
      as: engHead,
      body: {
        workflowStatuses: [
          { id: "NEW", label: "New" },
          { id: "CLOSED", label: "Cancelled" },
        ],
      },
    });
    expect(badClosed.status).toBe(400);

    // Reject duplicate stages
    const badDup = await call("PUT", `/api/projects/departments/${deptEng}/workflow`, {
      as: engHead,
      body: {
        workflowStatuses: [
          { id: "NEW", label: "New" },
          { id: "NEW", label: "Also New" },
        ],
      },
    });
    expect(badDup.status).toBe(400);

    // Non-head staff cannot update workflow
    const staffDenied = await call("PUT", `/api/projects/departments/${deptEng}/workflow`, {
      as: engStaff,
      body: {
        workflowStatuses: [
          { id: "BACKLOG", label: "Backlog" },
          { id: "NEW", label: "New" },
          { id: "IN_PROGRESS", label: "In progress" },
          { id: "TESTING", label: "QA Testing" },
          { id: "BUSINESS_ACCEPTANCE", label: "UAT" },
          { id: "COMPLETED", label: "Done" },
        ],
      },
    });
    expect(staffDenied.status).toBe(403);

    // Department head sets custom workflow (note: TODO and IN_REVIEW are intentionally absent)
    const wf = await call("PUT", `/api/projects/departments/${deptEng}/workflow`, {
      as: engHead,
      body: {
        workflowStatuses: [
          { id: "BACKLOG", label: "Backlog" },
          { id: "NEW", label: "New" },
          { id: "IN_PROGRESS", label: "In progress" },
          { id: "TESTING", label: "QA Testing" },
          { id: "BUSINESS_ACCEPTANCE", label: "UAT" },
          { id: "BLOCKED", label: "Blocked" },
          { id: "COMPLETED", label: "Done" },
        ],
      },
    });
    expect(wf.status).toBe(200);
    expect(wf.data.workflowStatuses.map((s: any) => s.id)).toEqual([
      "BACKLOG",
      "NEW",
      "IN_PROGRESS",
      "TESTING",
      "BUSINESS_ACCEPTANCE",
      "BLOCKED",
      "COMPLETED",
    ]);

    // Creating a department task with status TODO (not in custom workflow) fails with 400
    const badStatus = await call("POST", "/api/projects/tasks", {
      as: engHead,
      body: {
        entityId: ENTITY,
        title: "Invalid workflow stage task",
        category: "DEPARTMENT",
        visibility: "DEPARTMENT",
        departmentId: deptEng,
        status: "TODO",
      },
    });
    expect(badStatus.status).toBe(400);

    // Creating with status NEW succeeds
    const created = await call("POST", "/api/projects/tasks", {
      as: engHead,
      body: {
        entityId: ENTITY,
        title: "Build CI pipeline",
        category: "DEPARTMENT",
        visibility: "DEPARTMENT",
        departmentId: deptEng,
        status: "NEW",
        priority: "P1",
        assigneeIds: [engStaff],
        dueDate: yesterday, // overdue for dashboard KPI check
      },
    });
    expect(created.status).toBe(201);
    expect(created.data.status).toBe("NEW");
    deptTaskId = created.data.id;

    // Transition to IN_REVIEW (not in custom workflow) fails with 400
    const badTransition = await call("PUT", `/api/projects/tasks/${deptTaskId}`, {
      as: engStaff,
      body: { status: "IN_REVIEW" },
    });
    expect(badTransition.status).toBe(400);

    // Transition to BUSINESS_ACCEPTANCE (valid in custom workflow) succeeds
    const okTransition = await call("PUT", `/api/projects/tasks/${deptTaskId}`, {
      as: engStaff,
      body: { status: "BUSINESS_ACCEPTANCE" },
    });
    expect(okTransition.status).toBe(200);
    expect(okTransition.data.status).toBe("BUSINESS_ACCEPTANCE");
  });
});

describe("projects CRUD, members & options/directory", () => {
  it("creates, reads, updates projects with immutable activity trail and enforces roles", async () => {
    // Staff cannot create projects
    const denied = await call("POST", "/api/projects/projects", {
      as: engStaff,
      body: { entityId: ENTITY, name: "Blocked Project" },
    });
    expect(denied.status).toBe(403);

    // Invalid date range rejected
    const badDates = await call("POST", "/api/projects/projects", {
      as: pmLead,
      body: {
        entityId: ENTITY,
        name: "Backwards Dates",
        startDate: nextWeek,
        dueDate: yesterday,
      },
    });
    expect(badDates.status).toBe(400);

    // Lead creates a project with members
    const proj = await call("POST", "/api/projects/projects", {
      as: pmLead,
      body: {
        entityId: ENTITY,
        name: "Q4 Platform Migration",
        description: "Migrate core services to Cloudflare Workers",
        status: "ACTIVE",
        startDate: today,
        dueDate: nextWeek,
        memberIds: [engHead, engStaff, opsHead],
      },
    });
    expect(proj.status).toBe(201);
    expect(proj.data).toMatchObject({
      name: "Q4 Platform Migration",
      status: "ACTIVE",
      managerUserId: norm(pmLead),
    });
    expect(proj.data.memberIds).toEqual(expect.arrayContaining([norm(pmLead), norm(engHead), norm(engStaff), norm(opsHead)]));
    projectAlpha = proj.data.id;

    // Non-manager non-project-manager cannot update project
    const updDenied = await call("PUT", `/api/projects/projects/${projectAlpha}`, {
      as: engStaff,
      body: { name: "Hijacked" },
    });
    expect(updDenied.status).toBe(403);

    // Project manager updates description & status
    const updated = await call("PUT", `/api/projects/projects/${projectAlpha}`, {
      as: pmLead,
      body: { description: "Updated scope for Workers + D1" },
    });
    expect(updated.status).toBe(200);
    expect(updated.data.description).toBe("Updated scope for Workers + D1");

    // Project detail includes immutable activity log
    const detail = await call("GET", `/api/projects/projects/${projectAlpha}`, { as: engStaff });
    expect(detail.status).toBe(200);
    expect(detail.data.project.id).toBe(projectAlpha);
    expect(detail.data.activity.map((a: any) => a.action)).toEqual(
      expect.arrayContaining(["project.created", "project.updated"]),
    );

    // List with search filter
    const list = await call("GET", `/api/projects/projects?entityId=${ENTITY}&search=Migration`, { as: engStaff });
    expect(list.status).toBe(200);
    expect(list.data.projects.some((p: any) => p.id === projectAlpha)).toBe(true);

    // Options and directory endpoints
    const opts = await call("GET", `/api/projects/options?entityId=${ENTITY}`, { as: pmManager });
    expect(opts.status).toBe(200);
    expect(opts.data).toMatchObject({ canManage: true, canLead: true, canDelete: true });
    expect(opts.data.departments.length).toBeGreaterThanOrEqual(2);
    expect(opts.data.projects.length).toBeGreaterThanOrEqual(1);

    const dir = await call("GET", `/api/projects/directory?entityId=${ENTITY}&search=eng`, { as: pmManager });
    expect(dir.status).toBe(200);
    expect(dir.data.people.some((p: any) => p.id === norm(engHead))).toBe(true);
  });
});

describe("tasks: categories, visibility, multi-assignee tracking, comments, R2 attachments, close/reopen, delete & archive", () => {
  it("enforces category invariants for INDIVIDUAL, DEPARTMENT (non-member rejection), and CROSS_DEPARTMENT (2+ depts)", async () => {
    // INDIVIDUAL cannot specify a department or DEPARTMENT visibility
    expect(
      (
        await call("POST", "/api/projects/tasks", {
          as: engStaff,
          body: {
            entityId: ENTITY,
            title: "Bad individual",
            category: "INDIVIDUAL",
            visibility: "PUBLIC",
            departmentId: deptEng,
          },
        })
      ).status,
    ).toBe(400);

    expect(
      (
        await call("POST", "/api/projects/tasks", {
          as: engStaff,
          body: {
            entityId: ENTITY,
            title: "Bad individual visibility",
            category: "INDIVIDUAL",
            visibility: "DEPARTMENT",
          },
        })
      ).status,
    ).toBe(400);

    // DEPARTMENT task rejects non-member assignee with 403
    const nonMemberAssign = await call("POST", "/api/projects/tasks", {
      as: engHead,
      body: {
        entityId: ENTITY,
        title: "Eng task assigned to outsider",
        category: "DEPARTMENT",
        visibility: "DEPARTMENT",
        departmentId: deptEng,
        status: "NEW",
        assigneeIds: [opsStaff],
      },
    });
    expect(nonMemberAssign.status).toBe(403);
    expect(nonMemberAssign.data.error).toContain("members of that department");

    // DEPARTMENT task rejects non-member creator with 403
    const nonMemberCreate = await call("POST", "/api/projects/tasks", {
      as: opsStaff,
      body: {
        entityId: ENTITY,
        title: "Ops trying to create in Eng",
        category: "DEPARTMENT",
        visibility: "DEPARTMENT",
        departmentId: deptEng,
        status: "NEW",
      },
    });
    expect(nonMemberCreate.status).toBe(403);

    // CROSS_DEPARTMENT requires at least 2 departments
    const oneDeptCross = await call("POST", "/api/projects/tasks", {
      as: engHead,
      body: {
        entityId: ENTITY,
        title: "Only one dept",
        category: "CROSS_DEPARTMENT",
        visibility: "DEPARTMENT",
        departmentIds: [deptEng],
      },
    });
    expect(oneDeptCross.status).toBe(400);

    // CROSS_DEPARTMENT rejects PRIVATE visibility
    const privateCross = await call("POST", "/api/projects/tasks", {
      as: engHead,
      body: {
        entityId: ENTITY,
        title: "Private cross",
        category: "CROSS_DEPARTMENT",
        visibility: "PRIVATE",
        departmentIds: [deptEng, deptOps],
      },
    });
    expect(privateCross.status).toBe(400);

    // Valid CROSS_DEPARTMENT task with 2 departments & multiple assignees with responsibilities
    const cross = await call("POST", "/api/projects/tasks", {
      as: pmManager,
      body: {
        entityId: ENTITY,
        title: "Roll out billing webhook",
        description: "Coordinate deploy and runbook across Eng and Ops",
        category: "CROSS_DEPARTMENT",
        visibility: "DEPARTMENT",
        departmentIds: [deptEng, deptOps],
        projectId: projectAlpha,
        priority: "P0",
        status: "TODO",
        dueDate: nextWeek,
        responsibilities: [
          { userId: engStaff, responsibility: "Implement webhook signature check" },
          { userId: opsStaff, responsibility: "Configure production alerts" },
        ],
      },
    });
    expect(cross.status).toBe(201);
    expect(cross.data.participatingDepartmentIds).toEqual(expect.arrayContaining([deptEng, deptOps]));
    expect(cross.data.assignees).toHaveLength(2);
    crossTaskId = cross.data.id;
    trackedAssignmentId = cross.data.assignees.find((a: any) => a.id === norm(engStaff)).assignmentId;
  });

  it("enforces PUBLIC vs DEPARTMENT vs PRIVATE task visibility", async () => {
    // Create PRIVATE individual task by engStaff (unassigned)
    const priv = await call("POST", "/api/projects/tasks", {
      as: engStaff,
      body: {
        entityId: ENTITY,
        title: "Personal architecture scratchpad",
        category: "INDIVIDUAL",
        visibility: "PRIVATE",
        status: "TODO",
      },
    });
    expect(priv.status).toBe(201);
    privateTaskId = priv.data.id;

    // Create PUBLIC individual task by engStaff
    const pub = await call("POST", "/api/projects/tasks", {
      as: engStaff,
      body: {
        entityId: ENTITY,
        title: "Company-wide demo checklist",
        category: "INDIVIDUAL",
        visibility: "PUBLIC",
        status: "BLOCKED",
        projectId: projectAlpha,
      },
    });
    expect(pub.status).toBe(201);
    publicTaskId = pub.data.id;

    // PUBLIC: outsiderStaff can see it
    expect((await call("GET", `/api/projects/tasks/${publicTaskId}`, { as: outsiderStaff })).status).toBe(200);

    // DEPARTMENT (deptTaskId in Engineering): engStaff sees it; opsStaff and outsiderStaff get 404
    expect((await call("GET", `/api/projects/tasks/${deptTaskId}`, { as: engStaff })).status).toBe(200);
    expect((await call("GET", `/api/projects/tasks/${deptTaskId}`, { as: opsStaff })).status).toBe(404);
    expect((await call("GET", `/api/projects/tasks/${deptTaskId}`, { as: outsiderStaff })).status).toBe(404);

    // CROSS_DEPARTMENT (visibility DEPARTMENT, Eng + Ops): both engStaff and opsStaff see it; outsiderStaff gets 404
    expect((await call("GET", `/api/projects/tasks/${crossTaskId}`, { as: opsStaff })).status).toBe(200);
    expect((await call("GET", `/api/projects/tasks/${crossTaskId}`, { as: outsiderStaff })).status).toBe(404);

    // PRIVATE: creator sees it; outsider and even pmManager get 404
    expect((await call("GET", `/api/projects/tasks/${privateTaskId}`, { as: engStaff })).status).toBe(200);
    expect((await call("GET", `/api/projects/tasks/${privateTaskId}`, { as: outsiderStaff })).status).toBe(404);
    expect((await call("GET", `/api/projects/tasks/${privateTaskId}`, { as: pmManager })).status).toBe(404);
  });

  it("tracks multi-assignee responsibilities, per-assignee status updates, my-tasks, and comments", async () => {
    // engStaff updates their own assignment status to IN_PROGRESS -> COMPLETED
    const upd1 = await call("PUT", `/api/projects/tasks/${crossTaskId}/assignments/${trackedAssignmentId}`, {
      as: engStaff,
      body: { status: "IN_PROGRESS" },
    });
    expect(upd1.status).toBe(200);
    expect(upd1.data).toMatchObject({ assignmentId: trackedAssignmentId, status: "IN_PROGRESS" });

    // opsStaff cannot update engStaff's assignment
    const denied = await call("PUT", `/api/projects/tasks/${crossTaskId}/assignments/${trackedAssignmentId}`, {
      as: opsStaff,
      body: { status: "COMPLETED" },
    });
    expect(denied.status).toBe(403);

    // Creator adds pmLead with a responsibility via POST /assignments
    const addAssignee = await call("POST", `/api/projects/tasks/${crossTaskId}/assignments`, {
      as: pmManager,
      body: {
        assigneeIds: [pmLead],
        responsibilities: [{ userId: pmLead, responsibility: "Sign off launch readiness" }],
      },
    });
    expect(addAssignee.status).toBe(200);
    expect(addAssignee.data.assignees).toHaveLength(3);
    const leadAssignId = addAssignee.data.assignees.find((a: any) => a.id === norm(pmLead)).assignmentId;

    // Remove pmLead assignment
    const remAssignee = await call("DELETE", `/api/projects/tasks/${crossTaskId}/assignments/${leadAssignId}`, {
      as: pmManager,
    });
    expect(remAssignee.status).toBe(200);
    expect(remAssignee.data).toEqual({ deleted: leadAssignId });

    // /my-tasks returns tasks assigned to engStaff
    const mine = await call("GET", `/api/projects/my-tasks?entityId=${ENTITY}`, { as: engStaff });
    expect(mine.status).toBe(200);
    expect(mine.data.tasks.map((t: any) => t.id)).toEqual(expect.arrayContaining([deptTaskId, crossTaskId]));

    // Post & read comment
    const comment = await call("POST", `/api/projects/tasks/${crossTaskId}/comments`, {
      as: opsStaff,
      body: { body: "Alerting rules staged in Grafana." },
    });
    expect(comment.status).toBe(201);
    expect(comment.data).toMatchObject({ authorUserId: norm(opsStaff), body: "Alerting rules staged in Grafana." });

    const detail = await call("GET", `/api/projects/tasks/${crossTaskId}`, { as: engHead });
    expect(detail.status).toBe(200);
    expect(detail.data.comments).toHaveLength(1);
    expect(detail.data.task.commentCount).toBe(1);
  });

  it("uploads, downloads, and deletes R2 task attachments with magic-byte validation", async () => {
    const uploadMultipart = async (as: string, file: File) => {
      const form = new FormData();
      form.append("file", file);
      const encoded = new Request("http://form.test", { method: "POST", body: form });
      return mf.dispatchFetch(`http://localhost/api/projects/tasks/${crossTaskId}/attachments`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokens[as]}`,
          "Content-Type": encoded.headers.get("Content-Type") ?? "",
        },
        body: new Uint8Array(await encoded.arrayBuffer()),
      });
    };

    // Reject spoofed PDF (wrong magic bytes)
    const badRes = await uploadMultipart(
      engStaff,
      new File([new TextEncoder().encode("not a pdf")], "fake.pdf", { type: "application/pdf" }),
    );
    expect(badRes.status).toBe(400);

    // Upload valid PDF
    const pdfBytes = new TextEncoder().encode("%PDF-1.4\n%Centra test attachment\n");
    const upRes = await uploadMultipart(
      engStaff,
      new File([pdfBytes], "runbook.pdf", { type: "application/pdf" }),
    );
    expect(upRes.status).toBe(201);
    const uploaded = (await upRes.json()) as any;
    expect(uploaded).toMatchObject({
      taskId: crossTaskId,
      originalName: "runbook.pdf",
      mimeType: "application/pdf",
      sizeBytes: pdfBytes.length,
    });

    // Download attachment & verify bytes + sandboxed headers
    const dlRes = await mf.dispatchFetch(
      `http://localhost/api/projects/tasks/${crossTaskId}/attachments/${uploaded.id}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${tokens[opsStaff]}` },
      },
    );
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers.get("Content-Type")).toBe("application/pdf");
    expect(await dlRes.text()).toBe("%PDF-1.4\n%Centra test attachment\n");

    // Unrelated user (opsStaff, neither uploader nor creator nor manager) cannot delete it
    const delDenied = await call(
      "DELETE",
      `/api/projects/tasks/${crossTaskId}/attachments/${uploaded.id}`,
      { as: opsStaff },
    );
    expect(delDenied.status).toBe(403);

    // Uploader deletes attachment
    const delOk = await call(
      "DELETE",
      `/api/projects/tasks/${crossTaskId}/attachments/${uploaded.id}`,
      { as: engStaff },
    );
    expect(delOk.status).toBe(200);
    expect(delOk.data).toEqual({ deleted: uploaded.id });

    // Downloading deleted attachment returns 404
    const dlGone = await call(
      "GET",
      `/api/projects/tasks/${crossTaskId}/attachments/${uploaded.id}`,
      { as: engStaff },
    );
    expect(dlGone.status).toBe(404);
  });

  it("supports cancellation (CLOSED with reason), manager-only reopen, archive view, and privileged delete", async () => {
    // Non-creator staff cannot close
    const closeDenied = await call("POST", `/api/projects/tasks/${publicTaskId}/close`, {
      as: outsiderStaff,
      body: { reason: "Unauthorized close" },
    });
    expect(closeDenied.status).toBe(403);

    // Creator closes with reason
    const closed = await call("POST", `/api/projects/tasks/${publicTaskId}/close`, {
      as: engStaff,
      body: { reason: "Superseded by Q1 plan" },
    });
    expect(closed.status).toBe(200);
    expect(closed.data).toMatchObject({
      status: "CLOSED",
      closedById: norm(engStaff),
      closureReason: "Superseded by Q1 plan",
    });

    // Updating a closed task is rejected with 409
    const editClosed = await call("PUT", `/api/projects/tasks/${publicTaskId}`, {
      as: engStaff,
      body: { priority: "P0" },
    });
    expect(editClosed.status).toBe(409);

    // Archive endpoint includes the closed task
    const archive = await call("GET", `/api/projects/archive?entityId=${ENTITY}`, { as: engStaff });
    expect(archive.status).toBe(200);
    expect(archive.data.tasks.some((t: any) => t.id === publicTaskId && t.status === "CLOSED")).toBe(true);

    // Also verify 36h+ completed task shows up in ?archive=1
    const oldCompleted = await call("POST", "/api/projects/tasks", {
      as: engStaff,
      body: {
        entityId: ENTITY,
        title: "Aged completed task",
        category: "INDIVIDUAL",
        visibility: "PUBLIC",
        status: "COMPLETED",
      },
    });
    expect(oldCompleted.status).toBe(201);
    const fortyEightHoursAgo = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
    await db
      .prepare("UPDATE pm_tasks SET completed_at = ?, updated_at = ? WHERE id = ?")
      .bind(fortyEightHoursAgo, fortyEightHoursAgo, oldCompleted.data.id)
      .run();

    const archiveFiltered = await call("GET", `/api/projects/tasks?entityId=${ENTITY}&archive=1`, { as: engStaff });
    expect(archiveFiltered.status).toBe(200);
    expect(archiveFiltered.data.tasks.some((t: any) => t.id === oldCompleted.data.id)).toBe(true);

    // Reopen is manager-only: creator (staff) gets 403
    const reopenDenied = await call("POST", `/api/projects/tasks/${publicTaskId}/reopen`, { as: engStaff });
    expect(reopenDenied.status).toBe(403);

    // Manager reopens closed task
    const reopened = await call("POST", `/api/projects/tasks/${publicTaskId}/reopen`, { as: pmManager });
    expect(reopened.status).toBe(200);
    expect(reopened.data).toMatchObject({ status: "TODO", closedAt: null, closureReason: null });

    // Dashboard KPIs reflect open, assigned, completed, overdue, activeProjects, departments, archived
    const dash = await call("GET", `/api/projects/dashboard?entityId=${ENTITY}`, { as: engStaff });
    expect(dash.status).toBe(200);
    expect(dash.data.kpis.open).toBeGreaterThanOrEqual(3);
    expect(dash.data.kpis.assigned).toBeGreaterThanOrEqual(2);
    expect(dash.data.kpis.completed).toBeGreaterThanOrEqual(1);
    expect(dash.data.kpis.overdue).toBeGreaterThanOrEqual(1);
    expect(dash.data.kpis.activeProjects).toBeGreaterThanOrEqual(1);
    expect(dash.data.kpis.departments).toBeGreaterThanOrEqual(2);
    expect(dash.data.kpis.archived).toBeGreaterThanOrEqual(1);

    // Privileged delete: non-creator non-manager gets 403; manager deletes cleanly
    const delDenied = await call("DELETE", `/api/projects/tasks/${privateTaskId}`, { as: outsiderStaff });
    expect(delDenied.status).toBe(404); // hidden due to PRIVATE visibility

    const delPubDenied = await call("DELETE", `/api/projects/tasks/${publicTaskId}`, { as: outsiderStaff });
    expect(delPubDenied.status).toBe(403);

    const delPubOk = await call("DELETE", `/api/projects/tasks/${publicTaskId}`, { as: pmManager });
    expect(delPubOk.status).toBe(200);
    expect(delPubOk.data).toEqual({ deleted: publicTaskId });
    expect((await call("GET", `/api/projects/tasks/${publicTaskId}`, { as: pmManager })).status).toBe(404);
  });
});

describe("security & compliance: entity isolation, module gate, immutability triggers & Finance cost-centre compatibility", () => {
  it("enforces strict entity isolation between companies", async () => {
    // fortitier manager cannot list gileara departments, projects, or tasks
    expect((await call("GET", `/api/projects/departments?entityId=${ENTITY}`, { as: otherEntityUser })).status).toBe(403);
    expect((await call("GET", `/api/projects/projects/${projectAlpha}`, { as: otherEntityUser })).status).toBe(403);
    expect((await call("GET", `/api/projects/tasks/${crossTaskId}`, { as: otherEntityUser })).status).toBe(403);

    // gileara task creator cannot assign a fortitier user to a gileara task
    const crossEntityAssign = await call("POST", `/api/projects/tasks/${crossTaskId}/assignments`, {
      as: pmManager,
      body: { assigneeIds: [otherEntityUser] },
    });
    expect(crossEntityAssign.status).toBe(400);
  });

  it("enforces DB immutability triggers (RAISE(ABORT)) on pm_project_activity, pm_task_activity & pm_assignment_activity", async () => {
    const projAct = await db.prepare("SELECT id FROM pm_project_activity LIMIT 1").first<{ id: string }>();
    const taskAct = await db.prepare("SELECT id FROM pm_task_activity LIMIT 1").first<{ id: string }>();
    const assignAct = await db.prepare("SELECT id FROM pm_assignment_activity LIMIT 1").first<{ id: string }>();
    expect(projAct?.id).toBeTruthy();
    expect(taskAct?.id).toBeTruthy();
    expect(assignAct?.id).toBeTruthy();

    await expect(
      db.prepare("UPDATE pm_project_activity SET action = 'tampered' WHERE id = ?").bind(projAct!.id).run(),
    ).rejects.toThrow(/immutable/i);
    await expect(
      db.prepare("DELETE FROM pm_project_activity WHERE id = ?").bind(projAct!.id).run(),
    ).rejects.toThrow(/immutable/i);

    await expect(
      db.prepare("UPDATE pm_task_activity SET action = 'tampered' WHERE id = ?").bind(taskAct!.id).run(),
    ).rejects.toThrow(/immutable/i);
    await expect(
      db.prepare("DELETE FROM pm_task_activity WHERE id = ?").bind(taskAct!.id).run(),
    ).rejects.toThrow(/immutable/i);

    await expect(
      db.prepare("UPDATE pm_assignment_activity SET to_status = 'BLOCKED' WHERE id = ?").bind(assignAct!.id).run(),
    ).rejects.toThrow(/immutable/i);
    await expect(
      db.prepare("DELETE FROM pm_assignment_activity WHERE id = ?").bind(assignAct!.id).run(),
    ).rejects.toThrow(/immutable/i);
  });

  it("gates Centra Projects when disabled in entity_modules while preserving Finance cost-centre /api/projects compatibility", async () => {
    // Finance cost-centre endpoints work with Centra Projects enabled
    const seedStd = await call("POST", "/api/projects/standard", {
      as: financeUser,
      headers: { "X-Unit": ENTITY },
    });
    expect(seedStd.status).toBe(200);

    const createdCc = await call("POST", "/api/projects", {
      as: financeUser,
      headers: { "X-Unit": ENTITY },
      body: { code: "CC-901", name: "R&D Cost Centre", kind: "cost_centre" },
    });
    expect(createdCc.status).toBe(201);
    const ccId = createdCc.data.id;

    const updatedCc = await call("PUT", `/api/projects/${ccId}`, {
      as: financeUser,
      headers: { "X-Unit": ENTITY },
      body: { code: "CC-901", name: "R&D Engineering Cost Centre", kind: "cost_centre" },
    });
    expect(updatedCc.status).toBe(200);
    expect(updatedCc.data.name).toBe("R&D Engineering Cost Centre");

    const listedCc = await call("GET", "/api/projects", {
      as: financeUser,
      headers: { "X-Unit": ENTITY },
    });
    expect(listedCc.status).toBe(200);
    expect(listedCc.data.projects.some((p: any) => p.id === ccId)).toBe(true);

    // Disable the Centra Projects module for ENTITY
    await db
      .prepare(
        "INSERT INTO entity_modules (entity_id, module, enabled, updated_by, updated_at) VALUES (?, 'projects', 0, 'test', 'now') ON CONFLICT(entity_id, module) DO UPDATE SET enabled = 0",
      )
      .bind(ENTITY)
      .run();

    try {
      // All Centra Projects endpoints must return 403
      const blockedDash = await call("GET", `/api/projects/dashboard?entityId=${ENTITY}`, { as: pmManager });
      expect(blockedDash.status).toBe(403);
      expect(blockedDash.data.error).toContain("switched off");

      const blockedTasks = await call("GET", `/api/projects/tasks?entityId=${ENTITY}`, { as: pmManager });
      expect(blockedTasks.status).toBe(403);

      const blockedDepts = await call("GET", `/api/projects/departments?entityId=${ENTITY}`, { as: pmManager });
      expect(blockedDepts.status).toBe(403);

      // Finance cost-centre /api/projects MUST STILL WORK even with Centra Projects switched off!
      const stillWorks = await call("GET", "/api/projects", {
        as: financeUser,
        headers: { "X-Unit": ENTITY },
      });
      expect(stillWorks.status).toBe(200);
      expect(stillWorks.data.projects.some((p: any) => p.id === ccId)).toBe(true);
    } finally {
      await db.prepare("DELETE FROM entity_modules WHERE entity_id = ? AND module = 'projects'").bind(ENTITY).run();
    }
  });
});

describe("Centra line-management & office hierarchy authority", () => {
  const HOLDING = "afh";
  const bodChair = "bod.chair@gmail.com";
  const gilearaMd = "gileara.md@gmail.com";
  const compManager = "tech.comp.mgr@gmail.com";
  const unitStaffUser = "tech.unit.staff@gmail.com";
  const afhHrHead = "afh.hr.head@gmail.com";
  const subHrOfficer = "gileara.hr.officer@gmail.com";
  const peerStaffA = "peer.staff.a@gmail.com";
  const peerStaffB = "peer.staff.b@gmail.com";

  async function seedOfficeHolder(officeId: string, kind: string, title: string, entityId: string, email: string) {
    await db
      .prepare("INSERT OR IGNORE INTO offices (id, kind, title, entity_id, sort) VALUES (?, ?, ?, ?, 10)")
      .bind(officeId, kind, title, entityId)
      .run();
    await db
      .prepare(
        "INSERT INTO office_holders (id, office_id, email_norm, starts_on, ends_on, created_by, created_at) VALUES (?, ?, ?, ?, NULL, 'test', 'now')",
      )
      .bind(crypto.randomUUID(), officeId, norm(email), yesterday)
      .run();
  }

  async function seedReportingLine(employeeEmail: string, managerEmail: string, line: "operational" | "functional") {
    await db
      .prepare(
        "INSERT INTO reporting_lines (id, email_norm, manager_norm, line, function_name, starts_on, ends_on, reason, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, 'test', 'test', 'now')",
      )
      .bind(
        crypto.randomUUID(),
        norm(employeeEmail),
        norm(managerEmail),
        line,
        line === "functional" ? "Subsidiary operations" : "Group HR",
        yesterday,
      )
      .run();
  }

  beforeAll(async () => {
    await seedUser(bodChair, "staff", HOLDING, "staff");
    await seedUser(gilearaMd, "staff", ENTITY, "staff");
    await seedUser(compManager, "staff", UNIT, "staff");
    await seedUser(unitStaffUser, "staff", UNIT, "staff");
    await seedUser(afhHrHead, "staff", HOLDING, "staff");
    await seedUser(subHrOfficer, "staff", ENTITY, "staff");
    await seedUser(peerStaffA, "staff", ENTITY, "staff");
    await seedUser(peerStaffB, "staff", ENTITY, "staff");

    await seedOfficeHolder(`board_chair@${HOLDING}`, "board_chair", "Board Chairperson", HOLDING, bodChair);
    await seedOfficeHolder(`company_md@${ENTITY}`, "company_md", "Company MD", ENTITY, gilearaMd);
    await seedOfficeHolder(`component_manager@${UNIT}`, "component_manager", "Component Manager", UNIT, compManager);
    await seedOfficeHolder(`head_hr@${HOLDING}`, "head_hr", "Head of HR", HOLDING, afhHrHead);

    // Dual-line reporting for subsidiary internal-category staff (HR officer in Gileara):
    // operational line -> AFH Head of HR; functional line -> Gileara Company MD.
    await seedReportingLine(subHrOfficer, afhHrHead, "operational");
    await seedReportingLine(subHrOfficer, gilearaMd, "functional");
  });

  it("enforces B.O.D. -> MD -> Component Manager -> Unit staff assignment chain and enriches directory/options", async () => {
    // 1. B.O.D. (board_chair) assigns to Company MD
    const bodToMd = await call("POST", "/api/projects/tasks", {
      as: bodChair,
      body: {
        entityId: ENTITY,
        title: "Board directive for Gileara MD",
        category: "INDIVIDUAL",
        visibility: "PRIVATE",
        assigneeIds: [gilearaMd],
      },
    });
    expect(bodToMd.status).toBe(201);
    expect(bodToMd.data.assignees.map((a: any) => a.id)).toContain(norm(gilearaMd));

    // 2. Company MD assigns to Component Manager
    const mdToComp = await call("POST", "/api/projects/tasks", {
      as: gilearaMd,
      body: {
        entityId: ENTITY,
        title: "Quarterly component delivery target",
        category: "INDIVIDUAL",
        visibility: "PRIVATE",
        assigneeIds: [compManager],
      },
    });
    expect(mdToComp.status).toBe(201);
    expect(mdToComp.data.assignees.map((a: any) => a.id)).toContain(norm(compManager));

    // 3. Component Manager assigns to Unit staff under their component
    const compToStaff = await call("POST", "/api/projects/tasks", {
      as: compManager,
      body: {
        entityId: ENTITY,
        title: "Ship telemetry agent",
        category: "INDIVIDUAL",
        visibility: "PRIVATE",
        assigneeIds: [unitStaffUser],
      },
    });
    expect(compToStaff.status).toBe(201);
    expect(compToStaff.data.assignees.map((a: any) => a.id)).toContain(norm(unitStaffUser));

    // Upward assignment blocked: Component Manager cannot assign to Company MD; MD cannot assign to Board Chair
    const compToMdDenied = await call("POST", "/api/projects/tasks", {
      as: compManager,
      body: {
        entityId: ENTITY,
        title: "Unauthorized upward assign",
        category: "INDIVIDUAL",
        visibility: "PRIVATE",
        assigneeIds: [gilearaMd],
      },
    });
    expect(compToMdDenied.status).toBe(403);

    const mdToBodDenied = await call("POST", "/api/projects/tasks", {
      as: gilearaMd,
      body: {
        entityId: ENTITY,
        title: "Unauthorized upward assign to BOD",
        category: "INDIVIDUAL",
        visibility: "PRIVATE",
        assigneeIds: [bodChair],
      },
    });
    expect(mdToBodDenied.status).toBe(403);

    // Higher managers in the office chain can see the unit staff's PRIVATE task
    expect((await call("GET", `/api/projects/tasks/${compToStaff.data.id}`, { as: gilearaMd })).status).toBe(200);
    expect((await call("GET", `/api/projects/tasks/${compToStaff.data.id}`, { as: bodChair })).status).toBe(200);

    // Directory & Options enrich people with relationship & canAssign
    const compDir = await call("GET", `/api/projects/directory?entityId=${ENTITY}`, { as: compManager });
    expect(compDir.status).toBe(200);
    const selfEntry = compDir.data.people.find((p: any) => p.id === norm(compManager));
    const unitStaffEntry = compDir.data.people.find((p: any) => p.id === norm(unitStaffUser));
    const mdEntry = compDir.data.people.find((p: any) => p.id === norm(gilearaMd));
    expect(selfEntry).toMatchObject({ relationship: "self", canAssign: true });
    expect(unitStaffEntry).toMatchObject({ relationship: "office_report", canAssign: true });
    expect(mdEntry).toMatchObject({ relationship: "company", canAssign: false });

    const afhOpts = await call("GET", `/api/projects/options?entityId=${ENTITY}`, { as: afhHrHead });
    expect(afhOpts.status).toBe(200);
    const hrOfficerEntry = afhOpts.data.people.find((p: any) => p.id === norm(subHrOfficer));
    expect(hrOfficerEntry).toMatchObject({ relationship: "operational_report", canAssign: true });

    const mdOpts = await call("GET", `/api/projects/options?entityId=${ENTITY}`, { as: gilearaMd });
    expect(mdOpts.status).toBe(200);
    const hrFunctionalEntry = mdOpts.data.people.find((p: any) => p.id === norm(subHrOfficer));
    expect(hrFunctionalEntry).toMatchObject({ relationship: "functional_report", canAssign: true });
  });

  it("lets both AFH operational manager and subsidiary MD assign, view, edit, and close tasks for dual-line internal staff", async () => {
    // AFH operational manager (Head of HR) assigns a PRIVATE task to subsidiary HR officer
    const opTask = await call("POST", "/api/projects/tasks", {
      as: afhHrHead,
      body: {
        entityId: ENTITY,
        title: "Group HR policy rollout",
        category: "INDIVIDUAL",
        visibility: "PRIVATE",
        assigneeIds: [subHrOfficer],
      },
    });
    expect(opTask.status).toBe(201);

    // Subsidiary MD (functional manager + company_md) assigns a PRIVATE task to the same HR officer
    const fnTask = await call("POST", "/api/projects/tasks", {
      as: gilearaMd,
      body: {
        entityId: ENTITY,
        title: "Gileara onboarding checklist",
        category: "INDIVIDUAL",
        visibility: "PRIVATE",
        assigneeIds: [subHrOfficer],
      },
    });
    expect(fnTask.status).toBe(201);

    // Both managers can view BOTH tasks via GET /tasks/:id and GET /tasks
    expect((await call("GET", `/api/projects/tasks/${opTask.data.id}`, { as: gilearaMd })).status).toBe(200);
    expect((await call("GET", `/api/projects/tasks/${fnTask.data.id}`, { as: afhHrHead })).status).toBe(200);

    const mdList = await call("GET", `/api/projects/tasks?entityId=${ENTITY}`, { as: gilearaMd });
    expect(mdList.status).toBe(200);
    expect(mdList.data.tasks.map((t: any) => t.id)).toEqual(expect.arrayContaining([opTask.data.id, fnTask.data.id]));

    const afhList = await call("GET", `/api/projects/tasks?entityId=${ENTITY}`, { as: afhHrHead });
    expect(afhList.status).toBe(200);
    expect(afhList.data.tasks.map((t: any) => t.id)).toEqual(expect.arrayContaining([opTask.data.id, fnTask.data.id]));

    // Operational manager can PATCH and close the functional manager's task for their shared report
    const patchRes = await call("PATCH", `/api/projects/tasks/${fnTask.data.id}`, {
      as: afhHrHead,
      body: { priority: "P1", status: "IN_PROGRESS" },
    });
    expect(patchRes.status).toBe(200);
    expect(patchRes.data).toMatchObject({ priority: "P1", status: "IN_PROGRESS" });

    const closeRes = await call("POST", `/api/projects/tasks/${opTask.data.id}/close`, {
      as: gilearaMd,
      body: { reason: "Superseded by consolidated policy" },
    });
    expect(closeRes.status).toBe(200);
    expect(closeRes.data.status).toBe("CLOSED");

    // Unrelated peer cannot see the PRIVATE task
    expect((await call("GET", `/api/projects/tasks/${fnTask.data.id}`, { as: peerStaffA })).status).toBe(404);
  });

  it("blocks a plain peer staff user from assigning tasks to someone they do not manage (403)", async () => {
    // Peer cannot create a task assigned to another peer
    const createDenied = await call("POST", "/api/projects/tasks", {
      as: peerStaffA,
      body: {
        entityId: ENTITY,
        title: "Unauthorized peer delegation",
        category: "INDIVIDUAL",
        visibility: "PUBLIC",
        assigneeIds: [peerStaffB],
      },
    });
    expect(createDenied.status).toBe(403);

    // Peer CAN create a task assigned to themselves
    const selfTask = await call("POST", "/api/projects/tasks", {
      as: peerStaffA,
      body: {
        entityId: ENTITY,
        title: "Own work item",
        category: "INDIVIDUAL",
        visibility: "PUBLIC",
        assigneeIds: [peerStaffA],
      },
    });
    expect(selfTask.status).toBe(201);

    // Peer CANNOT add another unmanaged peer via POST /tasks/:id/assignments
    const addDenied = await call("POST", `/api/projects/tasks/${selfTask.data.id}/assignments`, {
      as: peerStaffA,
      body: { assigneeIds: [peerStaffB] },
    });
    expect(addDenied.status).toBe(403);
  });

  it("populates managedReportsTasks on GET /dashboard for operational, functional, and office managers", async () => {
    // Active task assigned to dual-line report subHrOfficer
    const reportTask = await call("POST", "/api/projects/tasks", {
      as: afhHrHead,
      body: {
        entityId: ENTITY,
        title: "Quarterly HR compliance audit",
        category: "INDIVIDUAL",
        visibility: "PRIVATE",
        status: "IN_PROGRESS",
        assigneeIds: [subHrOfficer],
        dueDate: yesterday,
      },
    });
    expect(reportTask.status).toBe(201);

    // Active task assigned directly to gilearaMd (must be excluded from gilearaMd's managedReportsTasks)
    const mdOwnTask = await call("POST", "/api/projects/tasks", {
      as: gilearaMd,
      body: {
        entityId: ENTITY,
        title: "MD board deck prep",
        category: "INDIVIDUAL",
        visibility: "PRIVATE",
        status: "TODO",
        assigneeIds: [gilearaMd],
      },
    });
    expect(mdOwnTask.status).toBe(201);

    // Completed task assigned to subHrOfficer (must be excluded because status is COMPLETED)
    const completedReportTask = await call("POST", "/api/projects/tasks", {
      as: afhHrHead,
      body: {
        entityId: ENTITY,
        title: "Completed HR filing",
        category: "INDIVIDUAL",
        visibility: "PRIVATE",
        status: "COMPLETED",
        assigneeIds: [subHrOfficer],
      },
    });
    expect(completedReportTask.status).toBe(201);

    // Operational manager (afhHrHead) sees subHrOfficer's active task in managedReportsTasks
    const afhDash = await call("GET", `/api/projects/dashboard?entityId=${ENTITY}`, { as: afhHrHead });
    expect(afhDash.status).toBe(200);
    const afhReportIds = afhDash.data.managedReportsTasks.map((t: any) => t.id);
    expect(afhReportIds).toContain(reportTask.data.id);
    expect(afhReportIds).not.toContain(completedReportTask.data.id);

    // Functional + company_md manager (gilearaMd) sees subHrOfficer's active task, not their own task
    const mdDash = await call("GET", `/api/projects/dashboard?entityId=${ENTITY}`, { as: gilearaMd });
    expect(mdDash.status).toBe(200);
    const mdReportIds = mdDash.data.managedReportsTasks.map((t: any) => t.id);
    expect(mdReportIds).toContain(reportTask.data.id);
    expect(mdReportIds).not.toContain(mdOwnTask.data.id);
    expect(mdReportIds).not.toContain(completedReportTask.data.id);
  });
});

describe("Centra Projects v1.0 upgrades: subtasks, dependencies & recurring tasks", () => {
  it("supports subtasks CRUD, hydrated counts, and activity logging", async () => {
    const taskRes = await call("POST", "/api/projects/tasks", {
      as: pmManager,
      body: {
        entityId: ENTITY,
        title: "Release readiness checklist",
        category: "INDIVIDUAL",
        visibility: "PUBLIC",
        status: "TODO",
        assigneeIds: [engStaff],
      },
    });
    expect(taskRes.status).toBe(201);
    const taskId = taskRes.data.id;
    expect(taskRes.data).toMatchObject({ subtaskCount: 0, subtaskDoneCount: 0, blockerCount: 0, recurrenceRule: "none" });

    // Create 2 subtasks
    const st1 = await call("POST", `/api/projects/tasks/${taskId}/subtasks`, {
      as: engStaff,
      body: { title: "Run database migrations" },
    });
    expect(st1.status).toBe(201);
    expect(st1.data).toMatchObject({ taskId, title: "Run database migrations", done: false, position: 0 });

    const st2 = await call("POST", `/api/projects/tasks/${taskId}/subtasks`, {
      as: engStaff,
      body: { title: "Verify health endpoint" },
    });
    expect(st2.status).toBe(201);
    expect(st2.data).toMatchObject({ taskId, title: "Verify health endpoint", done: false, position: 1 });

    // Toggle st1 done
    const toggled = await call("PATCH", `/api/projects/tasks/${taskId}/subtasks/${st1.data.id}`, {
      as: engStaff,
      body: { done: true },
    });
    expect(toggled.status).toBe(200);
    expect(toggled.data.done).toBe(true);
    expect(toggled.data.completedBy).toBe(norm(engStaff));
    expect(toggled.data.completedAt).toBeTruthy();

    // Detail view includes subtasks & updated counts + activity
    const detail = await call("GET", `/api/projects/tasks/${taskId}`, { as: engStaff });
    expect(detail.status).toBe(200);
    expect(detail.data.subtasks).toHaveLength(2);
    expect(detail.data.task).toMatchObject({ subtaskCount: 2, subtaskDoneCount: 1 });
    expect(detail.data.activity.map((a: any) => a.action)).toEqual(
      expect.arrayContaining(["subtask.created", "subtask.completed"]),
    );

    // Delete st2
    const del = await call("DELETE", `/api/projects/tasks/${taskId}/subtasks/${st2.data.id}`, { as: engStaff });
    expect(del.status).toBe(200);
    expect(del.data).toEqual({ deleted: st2.data.id });

    const afterDel = await call("GET", `/api/projects/tasks/${taskId}`, { as: engStaff });
    expect(afterDel.data.subtasks).toHaveLength(1);
    expect(afterDel.data.task).toMatchObject({ subtaskCount: 1, subtaskDoneCount: 1 });
  });

  it("supports task dependencies, hydrated blockerCount, and blocks self & circular dependencies with 400", async () => {
    const [resA, resB, resC] = await Promise.all([
      call("POST", "/api/projects/tasks", {
        as: pmManager,
        body: { entityId: ENTITY, title: "Dep Task A", category: "INDIVIDUAL", visibility: "PUBLIC", status: "TODO" },
      }),
      call("POST", "/api/projects/tasks", {
        as: pmManager,
        body: { entityId: ENTITY, title: "Dep Task B", category: "INDIVIDUAL", visibility: "PUBLIC", status: "TODO" },
      }),
      call("POST", "/api/projects/tasks", {
        as: pmManager,
        body: { entityId: ENTITY, title: "Dep Task C", category: "INDIVIDUAL", visibility: "PUBLIC", status: "TODO" },
      }),
    ]);
    const idA = resA.data.id;
    const idB = resB.data.id;
    const idC = resC.data.id;

    // Self-dependency rejected
    const selfDep = await call("POST", `/api/projects/tasks/${idA}/dependencies`, {
      as: pmManager,
      body: { dependsOnTaskId: idA },
    });
    expect(selfDep.status).toBe(400);

    // A depends on B
    const depAB = await call("POST", `/api/projects/tasks/${idA}/dependencies`, {
      as: pmManager,
      body: { dependsOnTaskId: idB },
    });
    expect(depAB.status).toBe(201);
    expect(depAB.data).toMatchObject({ dependsOnTaskId: idB, title: "Dep Task B", status: "TODO" });

    // B depends on C
    const depBC = await call("POST", `/api/projects/tasks/${idB}/dependencies`, {
      as: pmManager,
      body: { dependsOnTaskId: idC },
    });
    expect(depBC.status).toBe(201);

    // 2-node cycle B -> A rejected with 400 "Circular dependency detected"
    const cycleBA = await call("POST", `/api/projects/tasks/${idB}/dependencies`, {
      as: pmManager,
      body: { dependsOnTaskId: idA },
    });
    expect(cycleBA.status).toBe(400);
    expect(cycleBA.data.error).toContain("Circular dependency detected");

    // 3-node cycle C -> A rejected with 400 "Circular dependency detected"
    const cycleCA = await call("POST", `/api/projects/tasks/${idC}/dependencies`, {
      as: pmManager,
      body: { dependsOnTaskId: idA },
    });
    expect(cycleCA.status).toBe(400);
    expect(cycleCA.data.error).toContain("Circular dependency detected");

    // Detail view & blockerCount reflect dependency
    const detailA = await call("GET", `/api/projects/tasks/${idA}`, { as: pmManager });
    expect(detailA.status).toBe(200);
    expect(detailA.data.task.blockerCount).toBe(1);
    expect(detailA.data.dependencies).toHaveLength(1);
    expect(detailA.data.dependencies[0].dependsOnTaskId).toBe(idB);

    // Remove dependency A -> B
    const delAB = await call("DELETE", `/api/projects/tasks/${idA}/dependencies/${idB}`, { as: pmManager });
    expect(delAB.status).toBe(200);
    expect(delAB.data).toEqual({ deleted: idB });

    const detailAfter = await call("GET", `/api/projects/tasks/${idA}`, { as: pmManager });
    expect(detailAfter.data.task.blockerCount).toBe(0);
    expect(detailAfter.data.dependencies).toHaveLength(0);
  });

  it("auto-spawns the next occurrence when a recurring task transitions to COMPLETED", async () => {
    const created = await call("POST", "/api/projects/tasks", {
      as: pmManager,
      body: {
        entityId: ENTITY,
        title: "Monthly VAT Reconciliation",
        description: "Reconcile monthly VAT filings",
        category: "INDIVIDUAL",
        visibility: "PUBLIC",
        status: "IN_PROGRESS",
        priority: "P1",
        assigneeIds: [engStaff],
        startDate: "2026-01-31",
        dueDate: "2026-02-15",
        recurrenceRule: "monthly",
      },
    });
    expect(created.status).toBe(201);
    const parentId = created.data.id;
    expect(created.data.recurrenceRule).toBe("monthly");

    // Add 2 subtasks and complete the first one
    const st1 = await call("POST", `/api/projects/tasks/${parentId}/subtasks`, {
      as: engStaff,
      body: { title: "Export sales ledger" },
    });
    await call("POST", `/api/projects/tasks/${parentId}/subtasks`, {
      as: engStaff,
      body: { title: "Submit GRA return" },
    });
    await call("PATCH", `/api/projects/tasks/${parentId}/subtasks/${st1.data.id}`, {
      as: engStaff,
      body: { done: true },
    });

    // Transition parent to COMPLETED via PATCH
    const completed = await call("PATCH", `/api/projects/tasks/${parentId}`, {
      as: engStaff,
      body: { status: "COMPLETED" },
    });
    expect(completed.status).toBe(200);
    expect(completed.data.status).toBe("COMPLETED");

    // Verify parent activity logged TASK_RECURRENCE_SPAWNED
    const parentDetail = await call("GET", `/api/projects/tasks/${parentId}`, { as: pmManager });
    expect(parentDetail.status).toBe(200);
    const spawnEvent = parentDetail.data.activity.find((a: any) => a.action === "TASK_RECURRENCE_SPAWNED");
    expect(spawnEvent).toBeTruthy();
    const spawnedId = spawnEvent.detail.spawnedTaskId as string;
    expect(spawnedId).toBeTruthy();

    // Verify spawned child task has shifted dates, TODO status, copied assignees, and unchecked subtasks
    const childDetail = await call("GET", `/api/projects/tasks/${spawnedId}`, { as: pmManager });
    expect(childDetail.status).toBe(200);
    expect(childDetail.data.task).toMatchObject({
      title: "Monthly VAT Reconciliation",
      status: "TODO",
      priority: "P1",
      startDate: "2026-02-28",
      dueDate: "2026-03-15",
      recurrenceRule: "monthly",
      recurrenceParentId: parentId,
      subtaskCount: 2,
      subtaskDoneCount: 0,
    });
    expect(childDetail.data.task.assignees.map((a: any) => a.id)).toContain(norm(engStaff));
    expect(childDetail.data.subtasks).toHaveLength(2);
    expect(childDetail.data.subtasks.every((s: any) => s.done === false)).toBe(true);
  });
});

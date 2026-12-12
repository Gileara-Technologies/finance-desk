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
      as: engHead,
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
      as: engHead,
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
      as: engHead,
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
      as: engHead,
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

// Centra HR's routes, on Hono. Each request body is checked against @finance-desk/contracts.
import { EmployeeDetails, EmploymentChange, NewEmployee } from "@finance-desk/contracts";
import { Hono } from "hono";
import { logActivity } from "../activity";
import { json } from "../http";
import type { AppEnv } from "../hono";
import { valid } from "../hono";
import { addEmployee, changeEmployment, employeeRecord, hrOptions, listEmployees, myRecord, updateEmployee } from "./people";

export const hr = new Hono<AppEnv>();

hr.get("/options", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await hrOptions(env, tree, email));
});

hr.get("/me", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await myRecord(env, tree, email));
});

hr.get("/people", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await listEmployees(env, tree, email, { q: c.req.query("q"), unit: c.req.query("unit"), status: c.req.query("status") }));
});

hr.post("/people", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const saved = await addEmployee(env, tree, email, await valid(request, NewEmployee));
  await logActivity(env, { unitId: saved.current?.entityId ?? null, kind: "hr", recordId: saved.id, action: "employee", summary: `Added ${saved.name} as employee ${saved.id} (${saved.current?.jobTitle ?? ""})`, actor: email });
  return json(saved, 201);
});

hr.get("/people/:id", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await employeeRecord(env, tree, email, c.req.param("id")));
});

hr.put("/people/:id", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const saved = await updateEmployee(env, tree, email, c.req.param("id"), await valid(request, EmployeeDetails));
  await logActivity(env, { unitId: saved.current?.entityId ?? null, kind: "hr", recordId: saved.id, action: "details", summary: `Changed the details of ${saved.name} (${saved.id})`, actor: email });
  return json(saved);
});

hr.post("/people/:id/employment", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const saved = await changeEmployment(env, tree, email, c.req.param("id"), await valid(request, EmploymentChange));
  const latest = saved.history[0];
  await logActivity(env, { unitId: latest?.entityId ?? null, kind: "hr", recordId: saved.id, action: "employment", summary: `Recorded a job change for ${saved.name} from ${latest?.effectiveFrom}: ${latest?.jobTitle}, ${latest?.entityName} (${latest?.reason})`, actor: email });
  return json(saved);
});

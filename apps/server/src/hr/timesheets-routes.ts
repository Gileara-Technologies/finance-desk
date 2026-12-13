// Slice 3: Hono routes for Staff Timesheets & Cross-Subsidiary Internal Billing.
// Mounted by apps/server/src/app.ts at /api/timesheets.
import {
  CreateTimesheetEntry,
  DecideTimesheetInput,
  GenerateRechargeInput,
  SubmitWeekInput,
  TimesheetSettingsInput,
  UpdateRechargeStatusInput,
  UpdateTimesheetEntry,
} from "@finance-desk/contracts";
import { Hono } from "hono";
import { json } from "../http";
import type { AppEnv } from "../hono";
import { valid } from "../hono";
import {
  createTimesheetEntry,
  decideEntry,
  deleteTimesheetEntry,
  generateRecharge,
  getTimesheetSettings,
  listRecharges,
  listTimesheets,
  previewRecharges,
  submitWeek,
  updateRechargeStatus,
  updateTimesheetEntry,
  updateTimesheetSettings,
} from "./timesheets";

export const timesheetsApi = new Hono<AppEnv>();

// ---- Settings ----

timesheetsApi.get("/settings", async (c) => {
  const { env, tree, access } = c.get("ctx");
  const entityId = c.req.query("entityId") || c.req.header("X-Unit") || undefined;
  return json(await getTimesheetSettings(env, tree, access, entityId));
});

timesheetsApi.put("/settings", async (c) => {
  const { env, tree, email, access, request } = c.get("ctx");
  const body = await valid(request, TimesheetSettingsInput);
  return json(await updateTimesheetSettings(env, tree, email, access, body, c.req.header("X-Unit") || undefined));
});

// ---- Internal Recharges (% of Monthly Salary) ----

timesheetsApi.get("/recharges/preview", async (c) => {
  const { env, tree, access } = c.get("ctx");
  return json(await previewRecharges(env, tree, access, c.req.query("month") || undefined));
});

timesheetsApi.get("/recharges", async (c) => {
  const { env, tree, access } = c.get("ctx");
  return json(await listRecharges(env, tree, access, c.req.query("month") || undefined));
});

timesheetsApi.post("/recharges/generate", async (c) => {
  const { env, tree, email, access, request } = c.get("ctx");
  const body = await valid(request, GenerateRechargeInput);
  return json(await generateRecharge(env, tree, email, access, body), 201);
});

timesheetsApi.post("/recharges/:id/status", async (c) => {
  const { env, tree, access, request } = c.get("ctx");
  const body = await valid(request, UpdateRechargeStatusInput);
  return json(await updateRechargeStatus(env, tree, access, c.req.param("id"), body));
});

// ---- Weekly Timesheets ----

timesheetsApi.post("/submit-week", async (c) => {
  const { env, email, request } = c.get("ctx");
  const body = await valid(request, SubmitWeekInput);
  return json(await submitWeek(env, email, body.weekStart));
});

timesheetsApi.get("/", async (c) => {
  const { env, tree, email, access } = c.get("ctx");
  return json(
    await listTimesheets(env, tree, email, access, {
      week: c.req.query("week") || undefined,
      scope: c.req.query("scope") || undefined,
    }),
  );
});

timesheetsApi.post("/", async (c) => {
  const { env, tree, email, access, request } = c.get("ctx");
  const body = await valid(request, CreateTimesheetEntry);
  return json(await createTimesheetEntry(env, tree, email, access, body), 201);
});

timesheetsApi.put("/:id", async (c) => {
  const { env, tree, email, access, request } = c.get("ctx");
  const body = await valid(request, UpdateTimesheetEntry);
  return json(await updateTimesheetEntry(env, tree, email, access, c.req.param("id"), body));
});

timesheetsApi.delete("/:id", async (c) => {
  const { env, email } = c.get("ctx");
  return json(await deleteTimesheetEntry(env, email, c.req.param("id")));
});

timesheetsApi.post("/:id/decide", async (c) => {
  const { env, tree, email, access, request } = c.get("ctx");
  const body = await valid(request, DecideTimesheetInput);
  return json(await decideEntry(env, tree, email, access, c.req.param("id"), body));
});

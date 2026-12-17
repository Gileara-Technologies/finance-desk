// Centra Projects (Package 6 migration) Hono router.
// Mounts all Projects sub-routers under `/api/projects` gated by `requireModule("projects")`.
import { InvoiceError } from "@finance-desk/core";
import { Hono, type MiddlewareHandler } from "hono";
import type { AppEnv } from "../hono";
import { moduleAccessFor, modulesOf, type Module } from "../modules";
import { companyUnits } from "../payables";
import { attachmentsApi } from "./attachments";
import { departmentsApi } from "./departments";
import { feedbackApi } from "./feedback";
import { projectsRouter } from "./projects";
import { tasksApi } from "./tasks";

function requireModule(mod: Module): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const { env, tree, email, request } = c.get("ctx");
    if (mod === "hr" || mod === "procurement" || mod === "inventory" || mod === "projects") {
      const access = await moduleAccessFor(env, tree, email, mod);
      if (!access.size) {
        throw new InvoiceError(`You do not have access to Centra ${mod[0].toUpperCase()}${mod.slice(1)}`, 403);
      }

      const explicitUnit = c.req.query("entityId") || c.req.query("unitId") || request.headers.get("X-Unit") || "";
      if (explicitUnit && tree.byId.has(explicitUnit)) {
        const mods = await modulesOf(env, tree, explicitUnit);
        if (!mods[mod]) {
          throw new InvoiceError(`Centra ${mod[0].toUpperCase()}${mod.slice(1)} is switched off for this company`, 403);
        }
      } else {
        const legalIds = [...new Set([...access.keys()].map((id) => companyUnits(tree, id).legalId))];
        let anyEnabled = false;
        for (const id of legalIds) {
          const mods = await modulesOf(env, tree, id);
          if (mods[mod]) {
            anyEnabled = true;
            break;
          }
        }
        if (!anyEnabled) {
          throw new InvoiceError(`Centra ${mod[0].toUpperCase()}${mod.slice(1)} is switched off for your companies`, 403);
        }
      }
    }
    await next();
  };
}

export const projectsApi = new Hono<AppEnv>();

// Gate only Centra Projects sub-paths so Finance cost-centre routes
// (`/api/projects`, `/api/projects/standard`, `/api/projects/:id`) pass through untouched.
const gate = requireModule("projects");
for (const path of [
  "/options",
  "/dashboard",
  "/directory",
  "/my-people",
  "/departments",
  "/departments/*",
  "/projects",
  "/projects/*",
  "/tasks",
  "/tasks/*",
  "/my-tasks",
  "/archive",
  "/feedback",
  "/feedback/*",
]) {
  projectsApi.use(path, gate);
}

projectsApi.route("/", departmentsApi);
projectsApi.route("/", projectsRouter);
projectsApi.route("/", tasksApi);
projectsApi.route("/", attachmentsApi);
projectsApi.route("/", feedbackApi);

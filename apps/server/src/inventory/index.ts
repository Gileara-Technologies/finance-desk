// Centra Inventory (0.19) Hono router (docs/INVENTORY-0.19-PLAN.md).
// Mounts all Inventory sub-routers under `/api/inventory` gated by `requireModule("inventory")`.
import { InvoiceError } from "@finance-desk/core";
import { Hono, type MiddlewareHandler } from "hono";
import type { AppEnv } from "../hono";
import { moduleAccessFor, modulesOf, type Module } from "../modules";
import { companyUnits } from "../payables";
import { assetsApi } from "./assets";
import { catalog } from "./catalog";
import { dashboard } from "./dashboard";
import { grn } from "./grn";
import { ledger } from "./ledger";
import { requisitionsApi } from "./requisitions";
import { stocktakesApi } from "./stocktakes";
import { transfersApi } from "./transfers";

function requireModule(mod: Module): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const { env, tree, email, request } = c.get("ctx");
    if (mod === "hr" || mod === "procurement" || mod === "inventory") {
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

export const inventoryApi = new Hono<AppEnv>();

inventoryApi.use("*", requireModule("inventory"));

inventoryApi.route("/", dashboard);
inventoryApi.route("/", catalog);
inventoryApi.route("/", ledger);
inventoryApi.route("/", grn);
inventoryApi.route("/", requisitionsApi);
inventoryApi.route("/", transfersApi);
inventoryApi.route("/", stocktakesApi);
inventoryApi.route("/", assetsApi);

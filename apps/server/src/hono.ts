// What every Hono route shares: the app's types and the request-body check.
import { InvoiceError } from "@finance-desk/core";
import type { z } from "zod";
import type { Env } from "./env";
import { body } from "./http";
import type { Role, Tree } from "./units";

export interface Ctx {
  request: Request;
  env: Env;
  email: string;
  sessionId: string;
  sessionEndsAt: string;
  tree: Tree;
  access: Map<string, Role>;
}

export type AppEnv = { Bindings: Env; Variables: { ctx: Ctx } };

/** A request body checked against its contract; a refusal says what was wrong and where. */
export async function valid<T extends z.ZodType>(request: Request, schema: T): Promise<z.output<T>> {
  return validValue(await body(request), schema);
}

/** Any value (a query string, say) checked against its contract, refused in the same words. */
export function validValue<T extends z.ZodType>(value: unknown, schema: T): z.output<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? ` (${issue.path.join(".")})` : "";
    throw new InvoiceError(`That request is not in the expected form${where}: ${issue?.message || "check it"}`);
  }
  return parsed.data;
}

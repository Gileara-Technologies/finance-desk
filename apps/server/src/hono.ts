// What every Hono route shares: the app's types and the request-body check.
import { InvoiceError } from "@finance-desk/core";
import type { z } from "zod";
import type { Env } from "./env";
import { body } from "./http";
import type { Ctx } from "./legacy";

export type AppEnv = { Bindings: Env; Variables: { ctx: Ctx } };

/** A request body checked against its contract; a refusal says what was wrong and where. */
export async function valid<T extends z.ZodType>(request: Request, schema: T): Promise<z.output<T>> {
  const parsed = schema.safeParse(await body(request));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? ` (${issue.path.join(".")})` : "";
    throw new InvoiceError(`That request is not in the expected form${where}: ${issue?.message || "check it"}`);
  }
  return parsed.data;
}

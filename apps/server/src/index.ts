// Centra's Worker: the Hono app answers requests; the scheduled jobs run the nightly and morning work.
import { app } from "./app";
import type { Env } from "./env";
import { scheduled } from "./legacy";

export default {
  fetch: (request: Request, env: Env, ctx: ExecutionContext) => app.fetch(request, env, ctx),
  scheduled,
} satisfies ExportedHandler<Env>;

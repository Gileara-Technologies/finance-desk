// Centra's Worker: the Hono app answers requests; the scheduled jobs run the nightly and morning work.
// Each request's database use is counted (timing.ts): answers carry Server-Timing, slow ones are logged.
import { app } from "./app";
import type { Env } from "./env";
import { scheduled } from "./scheduled";
import { isSlow, maskPath, newStats, serverTiming, timedEnv, withTiming } from "./timing";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const stats = newStats();
    const start = performance.now();
    // Side work (notice emails, push) started during the request runs on after the answer
    // has gone; ctx.waitUntil keeps the Worker alive until it finishes.
    const pending: Promise<unknown>[] = [];
    const reqEnv: Env = { ...timedEnv(env, stats), defer: (work) => pending.push(work) };
    const response = await app.fetch(request, reqEnv, ctx);
    if (pending.length) ctx.waitUntil(Promise.allSettled(pending));
    const total = performance.now() - start;
    // Static files never touch the database; leave their answers as the asset server made them.
    if (!stats.trips) return response;
    if (isSlow(env, stats, total)) {
      const path = maskPath(new URL(request.url).pathname);
      console.log(JSON.stringify({ slow: true, method: request.method, path, status: response.status, ms: Math.round(total), dbMs: Math.round(stats.ms), queries: stats.queries, trips: stats.trips }));
    }
    return withTiming(response, serverTiming(stats, total));
  },
  scheduled,
} satisfies ExportedHandler<Env>;

// How long each request spends waiting on the database, so optimisation works from numbers.
// Every request gets its own counting wrapper around D1. The answer carries a Server-Timing
// header (visible in the browser's network panel), and slow requests are logged.
import type { Env } from "./env";

export interface DbStats {
  /** SQL statements sent (a batch of five counts five). */
  queries: number;
  /** Round trips to D1 (a batch counts one). */
  trips: number;
  /** Time spent waiting on D1, summed; overlapping calls each count their own wait. */
  ms: number;
}

export const newStats = (): DbStats => ({ queries: 0, trips: 0, ms: 0 });

async function timed<T>(stats: DbStats, queries: number, run: () => Promise<T>): Promise<T> {
  const start = performance.now();
  stats.queries += queries;
  stats.trips += 1;
  try {
    return await run();
  } finally {
    stats.ms += performance.now() - start;
  }
}

/** A prepared statement that counts its trip when it runs. Binding keeps the counting. */
class TimedStatement {
  constructor(
    readonly inner: D1PreparedStatement,
    private readonly stats: DbStats,
  ) {}
  bind(...values: unknown[]): TimedStatement {
    return new TimedStatement(this.inner.bind(...values), this.stats);
  }
  first(...args: unknown[]) {
    return timed(this.stats, 1, () => (this.inner.first as (...a: unknown[]) => Promise<unknown>)(...args));
  }
  all() {
    return timed(this.stats, 1, () => this.inner.all());
  }
  run() {
    return timed(this.stats, 1, () => this.inner.run());
  }
  raw(...args: unknown[]) {
    return timed(this.stats, 1, () => (this.inner.raw as (...a: unknown[]) => Promise<unknown>)(...args));
  }
}

const unwrap = (s: D1PreparedStatement): D1PreparedStatement => (s instanceof TimedStatement ? (s as TimedStatement).inner : s);

/** D1 with every statement and batch counted into `stats`. Behaves exactly like D1 otherwise. */
export function timedDb(db: D1Database, stats: DbStats): D1Database {
  const wrapped = {
    prepare: (sql: string) => new TimedStatement(db.prepare(sql), stats) as unknown as D1PreparedStatement,
    batch: (statements: D1PreparedStatement[]) => timed(stats, statements.length, () => db.batch(statements.map(unwrap))),
    exec: (sql: string) => timed(stats, 1, () => db.exec(sql)),
  };
  // Anything else D1 offers (dump, withSession) is passed through untouched.
  return new Proxy(db, { get: (target, key) => (key in wrapped ? wrapped[key as keyof typeof wrapped] : Reflect.get(target, key)) }) as D1Database;
}

/** The same env, with a counting database. */
export const timedEnv = (env: Env, stats: DbStats): Env => ({ ...env, DB: timedDb(env.DB, stats) });

/** Ids, tokens and dates in a path, replaced, so a log line never carries a payment or signing token. */
export function maskPath(path: string): string {
  return path
    .split("/")
    .map((seg) => (seg.length >= 24 || (seg.length >= 8 && /\d/.test(seg)) ? ":id" : seg))
    .join("/");
}

/** "db;desc=\"3 queries in 1 trip\";dur=41.2, app;dur=55.0" */
export function serverTiming(stats: DbStats, totalMs: number): string {
  const trips = `${stats.trips} trip${stats.trips === 1 ? "" : "s"}`;
  return `db;desc="${stats.queries} quer${stats.queries === 1 ? "y" : "ies"} in ${trips}";dur=${stats.ms.toFixed(1)}, app;dur=${totalMs.toFixed(1)}`;
}

/** Slow means past SLOW_REQUEST_MS (default 1000), or so many trips that something loops. */
export function isSlow(env: Env, stats: DbStats, totalMs: number): boolean {
  const limit = Number(env.SLOW_REQUEST_MS);
  return totalMs >= (Number.isFinite(limit) && limit > 0 ? limit : 1000) || stats.trips >= 25;
}

/** The answer with Server-Timing added; fixed-header answers (redirects, files) are copied first. */
export function withTiming(response: Response, value: string): Response {
  try {
    response.headers.set("Server-Timing", value);
    return response;
  } catch {
    const copy = new Response(response.body, response);
    copy.headers.set("Server-Timing", value);
    return copy;
  }
}

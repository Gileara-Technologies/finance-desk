// Request limits. Counters live in the worker's memory, per instance: cheap, and enough to stop a
// runaway script or a stuck page from hammering the server. Sign-in codes keep their own limits
// in the database (auth.ts), which hold across instances.

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
let sweptAt = 0;

/** True when one more request under `key` is allowed: at most `max` per `windowMs`. */
export function allow(key: string, max: number, windowMs: number, now = Date.now()): boolean {
  // Forget old buckets now and then, so memory stays small.
  if (now - sweptAt > 60_000) {
    for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
    sweptAt = now;
  }
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (b.count >= max) return false;
  b.count += 1;
  return true;
}

/** The limits for signed-in requests and public payment pages, per minute. */
export interface Limits {
  reads: number;
  writes: number;
  publicPerIp: number;
}

export function limitsFrom(env: { RATE_READS_PER_MIN?: string; RATE_WRITES_PER_MIN?: string; RATE_PUBLIC_PER_MIN?: string }): Limits {
  const n = (v: string | undefined, d: number) => {
    const x = Number(v);
    return Number.isInteger(x) && x > 0 ? x : d;
  };
  return { reads: n(env.RATE_READS_PER_MIN, 1200), writes: n(env.RATE_WRITES_PER_MIN, 300), publicPerIp: n(env.RATE_PUBLIC_PER_MIN, 60) };
}
